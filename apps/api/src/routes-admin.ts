/** Admin API. Session cookie + CSRF header + role checks on every route. */
import { fitPreview } from './preview';
import { Hono, type Context, type Next } from 'hono';
import { getCookie, setCookie, deleteCookie } from 'hono/cookie';
import * as z from 'zod';
import {
  blankDefinition, isBookingSupplier, maskText, CATEGORIES, NORMALIZED_FIELDS, TRANSFORMS, REQUEST_VARS, GenericConnector, sampleQuery,
  OwnBookingSchema, OwnFaresSchema, PartnerWidgetsSchema, OWN_PROVIDER_ID, OWN_PROVIDER_NAME, VisaSetupSchema, VisaCheckSchema, tamreerUrls,
  type ParsedResponse, type SearchQuery,
} from '@gracelink/core';
import type { AppContext } from './platform';
import {
  audit, buildAdapter, BuiltinDuffelSchema, builtinCategory, BUILTIN_INFO, BUILTINS, CONTENT_KEYS, createConnector, definitionSecrets, getAllContent, getConnector, getContent,
  getPrivateSetting, getSettings, listConnectors, listSecretHints, loadSecrets, now, saveSettings, setContent, setPrivateSetting,
  setSecret, SettingsChange, updateConnectorDefinition, validateConnectorInput, type ConnectorRow, type ContentKey,
} from './repo';
import { allowPrivate, makeContext, rateLimitAllow, writeProviderLogs } from './search';
import { decryptSecret, encryptSecret, hashIp, hashPassword, randomToken, sha256Hex, shortId, timingSafeEqual, verifyPassword, visaTravellersAad } from './security';
import { SearchInput } from './routes-public';
import { exchangeStatus, refreshRates } from './exchange';
import { salesRoutes } from './routes-sales';
import { crmRoutes } from './routes-crm';
import { twoStepRoutes } from './routes-two-step';
import { CHALLENGE_SECONDS, isRequired, openChallenge, takeTry, turnOff, twoStepState, useCode } from './two-step';
import { maskIp } from './visitor';
import { makeReport } from './visa-report';
import { deleteAppSecret, setAppSecret, TAMREER_SECRETS, tamreerCheck, tamreerHints, tamreerReady, tamreerSignIn } from './tamreer';
import { warmPdf } from './pdf';

type Role = 'super_admin' | 'manager' | 'viewer';
interface SessionUser { id: string; email: string; name: string | null; role: Role; csrf: string; sessionHash: string }
type HEnv = { Variables: { app: AppContext; user: SessionUser } };

export const adminRoutes = new Hono<HEnv>();

const SESSION_TTL = 8 * 3600_000;
const IDLE_TTL = 2 * 3600_000;
const cookieName = (app: AppContext) => (app.isDev ? 'gl_admin' : '__Host-gl_admin');
/** password accepted, code still to come */
const stepCookie = (app: AppContext) => (app.isDev ? 'gl_step' : '__Host-gl_step');
const ip = (c: Context) => c.req.header('cf-connecting-ip') || c.req.header('x-forwarded-for')?.split(',')[0].trim() || '0.0.0.0';
const RANK: Record<Role, number> = { viewer: 1, manager: 2, super_admin: 3 };

function issues(e: z.ZodError) { return e.issues.map((i) => `${i.path.join('.')}: ${i.message}`); }

// ---------------- session + CSRF middleware ----------------

async function requireSession(c: Context<HEnv>, next: Next) {
  const app = c.get('app');
  const token = getCookie(c, cookieName(app));
  if (!token) return c.json({ error: 'Not signed in' }, 401);
  const h = await sha256Hex(token);
  const row = await app.db.first<{ user_id: string; csrf_token: string; expires_at: number; last_seen_at: number; email: string; name: string | null; role: Role; disabled: number; two_step: number }>(
    'SELECT s.user_id, s.csrf_token, s.expires_at, s.last_seen_at, u.email, u.name, u.role, u.disabled, u.totp_enc IS NOT NULL AS two_step FROM sessions s JOIN users u ON u.id=s.user_id WHERE s.id_hash=?', h);
  const t = now();
  if (!row || row.disabled || row.expires_at < t || row.last_seen_at + IDLE_TTL < t) {
    if (row) await app.db.run('DELETE FROM sessions WHERE id_hash=?', h);
    deleteCookie(c, cookieName(app), { path: '/', secure: !app.isDev });
    return c.json({ error: 'Session expired' }, 401);
  }
  if (c.req.method !== 'GET' && c.req.method !== 'HEAD') {
    const sent = c.req.header('x-csrf-token') || '';
    if (!timingSafeEqual(sent, row.csrf_token)) return c.json({ error: 'CSRF token missing or invalid' }, 403);
  }
  // two-step login is required and this person has none yet: only setting it up (and signing out) works
  if (!row.two_step && !/^\/api\/admin\/(me|logout|me\/two-step(\/[a-z-]+)?)$/.test(new URL(c.req.url).pathname) && (await isRequired(app.db))) {
    return c.json({ error: 'Set up your authenticator app first', code: 'two_step_setup' }, 403);
  }
  if (t - row.last_seen_at > 60_000) app.defer(app.db.run('UPDATE sessions SET last_seen_at=? WHERE id_hash=?', t, h));
  c.set('user', { id: row.user_id, email: row.email, name: row.name, role: row.role, csrf: row.csrf_token, sessionHash: h });
  await next();
}

const role = (min: Role) => async (c: Context<HEnv>, next: Next) => {
  if (RANK[c.get('user').role] < RANK[min]) return c.json({ error: `Requires ${min} role` }, 403);
  await next();
};

/** Origin check for state-changing requests (defence in depth on top of SameSite=Strict + CSRF token). */
adminRoutes.use('*', async (c, next) => {
  if (c.req.method !== 'GET' && c.req.method !== 'HEAD') {
    const app = c.get('app');
    const origin = c.req.header('origin');
    const allowed = [new URL(c.req.url).origin, ...(app.env.ALLOWED_ORIGINS || '').split(',').map((s) => s.trim()).filter(Boolean), app.env.PUBLIC_SITE_URL?.replace(/\/$/, '')].filter(Boolean);
    if (origin && !allowed.includes(origin)) return c.json({ error: 'Origin not allowed' }, 403);
  }
  c.header('cache-control', 'no-store');
  await next();
});

// ---------------- auth ----------------

async function createSession(c: Context<HEnv>, userId: string) {
  const app = c.get('app');
  const token = randomToken(32);
  const csrf = randomToken(24);
  const t = now();
  await app.db.run('INSERT INTO sessions(id_hash,user_id,csrf_token,created_at,expires_at,last_seen_at,ip,user_agent) VALUES(?,?,?,?,?,?,?,?)',
    await sha256Hex(token), userId, csrf, t, t + SESSION_TTL, t, await hashIp(ip(c), app.env.IP_HASH_SALT), (c.req.header('user-agent') || '').slice(0, 200));
  setCookie(c, cookieName(app), token, { httpOnly: true, secure: !app.isDev, sameSite: 'Strict', path: '/', maxAge: SESSION_TTL / 1000 });
  return csrf;
}

const passwordSchema = z.string().min(12, 'Password must be at least 12 characters').max(200);

/** First-run: create the super admin. Requires SETUP_TOKEN and an empty users table. */
adminRoutes.post('/setup', async (c) => {
  const app = c.get('app');
  const count = await app.db.first<{ n: number }>('SELECT COUNT(*) AS n FROM users');
  if ((count?.n ?? 0) > 0) return c.json({ error: 'Setup already completed' }, 409);
  if (!app.env.SETUP_TOKEN) return c.json({ error: 'SETUP_TOKEN secret is not configured on the backend' }, 503);
  const p = z.object({ setupToken: z.string(), email: z.string().email().max(200), name: z.string().max(100).optional(), password: passwordSchema }).safeParse(await c.req.json().catch(() => ({})));
  if (!p.success) return c.json({ error: 'Invalid input', issues: issues(p.error) }, 400);
  if (!timingSafeEqual(p.data.setupToken, app.env.SETUP_TOKEN)) return c.json({ error: 'Invalid setup token' }, 403);
  const id = shortId('u');
  await app.db.run('INSERT INTO users(id,email,name,password_hash,role,created_at) VALUES(?,?,?,?,?,?)', id, p.data.email.toLowerCase(), p.data.name ?? null, await hashPassword(p.data.password), 'super_admin', now());
  await audit(app.db, { id, email: p.data.email }, 'setup.super_admin_created', 'user', id, null, await hashIp(ip(c), app.env.IP_HASH_SALT));
  return c.json({ ok: true });
});

adminRoutes.get('/setup', async (c) => {
  const count = await c.get('app').db.first<{ n: number }>('SELECT COUNT(*) AS n FROM users');
  return c.json({ needsSetup: (count?.n ?? 0) === 0 });
});

adminRoutes.post('/login', async (c) => {
  const app = c.get('app');
  const ipHash = await hashIp(ip(c), app.env.IP_HASH_SALT);
  if (!(await rateLimitAllow(app, `login:${ipHash}`, 10, 900))) return c.json({ error: 'Too many login attempts. Try again in 15 minutes.' }, 429);
  const p = z.object({ email: z.string().email().max(200), password: z.string().min(1).max(200) }).safeParse(await c.req.json().catch(() => ({})));
  if (!p.success) return c.json({ error: 'Email and password are required' }, 400);
  const u = await app.db.first<{ id: string; email: string; name: string | null; password_hash: string; role: Role; disabled: number; failed_logins: number; locked_until: number | null; totp_enc: string | null }>('SELECT * FROM users WHERE email=?', p.data.email.toLowerCase());
  const t = now();
  if (u?.locked_until && u.locked_until > t) return c.json({ error: 'Account temporarily locked after failed attempts. Try again later.' }, 423);
  const ok = u ? await verifyPassword(p.data.password, u.password_hash) : await verifyPassword(p.data.password, 'pbkdf2$100000$AAAAAAAAAAAAAAAAAAAAAA==$AAAA'); // equalize timing
  if (!u || !ok || u.disabled) {
    if (u) {
      const fails = u.failed_logins + 1;
      await app.db.run('UPDATE users SET failed_logins=?, locked_until=? WHERE id=?', fails, fails >= 5 ? t + 15 * 60_000 : null, u.id);
      await audit(app.db, { id: u.id, email: u.email }, 'auth.login_failed', 'user', u.id, { fails }, ipHash);
    }
    return c.json({ error: 'Invalid email or password' }, 401);
  }
  if (u.totp_enc) {
    // the count of failed tries stays: it is cleared once the code was right too
    const token = randomToken(32);
    await openChallenge(app.db, u.id, token);
    setCookie(c, stepCookie(app), token, { httpOnly: true, secure: !app.isDev, sameSite: 'Strict', path: '/', maxAge: CHALLENGE_SECONDS });
    return c.json({ twoStep: true });
  }
  return welcome(c, u, null);
});

/** Both steps are done (or the person has only a password): the session starts here. */
async function welcome(c: Context<HEnv>, u: { id: string; email: string; name: string | null; role: Role }, second: 'app' | 'recovery' | null) {
  const app = c.get('app');
  await app.db.run('UPDATE users SET failed_logins=0, locked_until=NULL, last_login_at=? WHERE id=?', now(), u.id);
  const csrf = await createSession(c, u.id);
  await audit(app.db, { id: u.id, email: u.email }, 'auth.login', 'user', u.id, second ? { second_step: second } : null, await hashIp(ip(c), app.env.IP_HASH_SALT));
  return c.json({ user: { id: u.id, email: u.email, name: u.name, role: u.role }, csrfToken: csrf, twoStep: await twoStepState(app.db, u.id) });
}

/** The second step: a code from the authenticator app, or a recovery code. */
adminRoutes.post('/login/code', async (c) => {
  const app = c.get('app');
  const ipHash = await hashIp(ip(c), app.env.IP_HASH_SALT);
  if (!(await rateLimitAllow(app, `login2:${ipHash}`, 20, 900))) return c.json({ error: 'Too many login attempts. Try again in 15 minutes.' }, 429);
  const p = z.object({ code: z.string().min(6).max(20) }).safeParse(await c.req.json().catch(() => ({})));
  const token = getCookie(c, stepCookie(app));
  const over = () => { deleteCookie(c, stepCookie(app), { path: '/', secure: !app.isDev }); return c.json({ error: 'This took too long. Sign in again.', code: 'start_again' }, 401); };
  if (!token) return over();
  const h = await sha256Hex(token);
  const u = await app.db.first<{ id: string; email: string; name: string | null; role: Role; disabled: number; totp_enc: string | null }>(
    'SELECT u.id, u.email, u.name, u.role, u.disabled, u.totp_enc FROM login_challenges l JOIN users u ON u.id=l.user_id WHERE l.id_hash=? AND l.expires_at>?', h, now());
  if (!u || u.disabled || !u.totp_enc) return over();
  if (!p.success) return c.json({ error: 'Enter the 6-digit code from your app' }, 400);
  if (!(await takeTry(app.db, u.id))) return c.json({ error: 'Account temporarily locked after failed attempts. Try again later.' }, 423);
  const how = await useCode(app, u, p.data.code);
  if (!how) {
    await audit(app.db, { id: u.id, email: u.email }, 'auth.code_failed', 'user', u.id, null, ipHash);
    return c.json({ error: 'The code is wrong or was already used. Wait for the next one.' }, 401);
  }
  await app.db.run('DELETE FROM login_challenges WHERE id_hash=?', h);
  deleteCookie(c, stepCookie(app), { path: '/', secure: !app.isDev });
  return welcome(c, u, how);
});

adminRoutes.use('/*', async (c, next) => {
  const p = new URL(c.req.url).pathname;
  if (/^\/api\/admin\/(login|login\/code|setup)$/.test(p)) return next();
  return requireSession(c, next);
});

adminRoutes.post('/logout', async (c) => {
  const app = c.get('app');
  await app.db.run('DELETE FROM sessions WHERE id_hash=?', c.get('user').sessionHash);
  deleteCookie(c, cookieName(app), { path: '/', secure: !app.isDev });
  return c.json({ ok: true });
});

adminRoutes.get('/me', async (c) => {
  const u = c.get('user');
  return c.json({ user: { id: u.id, email: u.email, name: u.name, role: u.role }, csrfToken: u.csrf, twoStep: await twoStepState(c.get('app').db, u.id) });
});

adminRoutes.post('/me/password', async (c) => {
  const app = c.get('app');
  const u = c.get('user');
  const p = z.object({ current: z.string(), next: passwordSchema }).safeParse(await c.req.json().catch(() => ({})));
  if (!p.success) return c.json({ error: 'Invalid input', issues: issues(p.error) }, 400);
  const row = await app.db.first<{ password_hash: string }>('SELECT password_hash FROM users WHERE id=?', u.id);
  if (!row || !(await verifyPassword(p.data.current, row.password_hash))) return c.json({ error: 'Current password is wrong' }, 400);
  await app.db.run('UPDATE users SET password_hash=? WHERE id=?', await hashPassword(p.data.next), u.id);
  await app.db.run('DELETE FROM sessions WHERE user_id=? AND id_hash<>?', u.id, u.sessionHash);
  await app.db.run('DELETE FROM login_challenges WHERE user_id=?', u.id);
  await audit(app.db, u, 'auth.password_changed', 'user', u.id, null);
  return c.json({ ok: true });
});

// ---------------- metadata for the wizard ----------------

adminRoutes.get('/meta', (c) => c.json({
  categories: CATEGORIES,
  fields: NORMALIZED_FIELDS,
  transforms: TRANSFORMS,
  variables: REQUEST_VARS,
  deeplinkVariables: ['deeplink', 'provider_offer_id', 'sub_id', 'click_id', 'marker', 'affiliate_id', 'price', 'currency', 'airline', 'flight_number', 'depart_at', 'hotel_name', 'title', 'origin', 'destination', 'depart_date', 'return_date', 'adults', 'locale'],
  blank: blankDefinition('flights'),
  blankHotels: blankDefinition('hotels'),
  duffelDefaults: BuiltinDuffelSchema.parse({}),
}));

// ---------------- connectors ----------------

function publicConnector(row: ConnectorRow, secretHints?: { name: string; hint: string; updated_at: number }[], siteOrigin?: string) {
  return {
    id: row.id, kind: row.kind, builtin: row.builtin, name: row.name, category: row.category, enabled: !!row.enabled,
    version: row.version, priority: row.priority, health: { status: row.health_status, message: row.health_message, checkedAt: row.health_checked_at },
    definition: JSON.parse(row.definition), createdAt: row.created_at, updatedAt: row.updated_at,
    postbackUrl: siteOrigin ? `${siteOrigin}/api/postback/${row.id}/${row.postback_token}` : undefined,
    secrets: secretHints,
  };
}

adminRoutes.get('/connectors', async (c) => {
  const app = c.get('app');
  const rows = await listConnectors(app.db);
  const since = now() - 24 * 3600_000;
  const stats = await app.db.all<{ connector_id: string; calls: number; errors: number; avg_ms: number }>(
    'SELECT connector_id, COUNT(*) AS calls, SUM(CASE WHEN error IS NOT NULL OR status>=400 THEN 1 ELSE 0 END) AS errors, AVG(duration_ms) AS avg_ms FROM provider_logs WHERE created_at>? GROUP BY connector_id', since);
  const byId = Object.fromEntries(stats.map((s) => [s.connector_id, s]));
  const saved = await app.db.all<{ connector_id: string; name: string; hint: string; updated_at: number }>('SELECT connector_id, name, hint, updated_at FROM secrets ORDER BY name');
  const hints = (id: string) => saved.filter((s) => s.connector_id === id).map(({ name, hint, updated_at }) => ({ name, hint, updated_at }));
  return c.json({ connectors: rows.map((r) => ({ ...publicConnector(r, hints(r.id)), stats24h: byId[r.id] ?? { calls: 0, errors: 0, avg_ms: null } })) });
});

adminRoutes.get('/connectors/:id', async (c) => {
  const app = c.get('app');
  const row = await getConnector(app.db, c.req.param('id')!);
  if (!row) return c.json({ error: 'Not found' }, 404);
  const origin = app.env.PUBLIC_SITE_URL?.replace(/\/$/, '') || new URL(c.req.url).origin;
  return c.json({ connector: publicConnector(row, await listSecretHints(app.db, row.id), RANK[c.get('user').role] >= RANK.manager ? origin : undefined) });
});

const CreateInput = z.object({
  kind: z.enum(['generic', 'builtin']).default('generic'),
  builtin: z.enum(BUILTINS).nullable().optional(),
  definition: z.unknown(),
  note: z.string().max(200).optional(),
});

adminRoutes.post('/connectors', role('manager'), async (c) => {
  const app = c.get('app');
  const p = CreateInput.safeParse(await c.req.json().catch(() => ({})));
  if (!p.success) return c.json({ error: 'Invalid input', issues: issues(p.error) }, 400);
  const v = validateConnectorInput(p.data.kind, p.data.builtin ?? null, p.data.definition, allowPrivate(app));
  if (!v.ok) return c.json({ error: 'Connector definition is invalid', issues: v.errors }, 400);
  const id = shortId(p.data.kind === 'builtin' ? BUILTIN_INFO[p.data.builtin!].prefix : 'cn');
  const row = await createConnector(app.db, { id, kind: p.data.kind, builtin: p.data.builtin ?? null, definition: v.definition, userId: c.get('user').id, note: p.data.note });
  await audit(app.db, c.get('user'), 'connector.created', 'connector', id, { name: row.name, kind: row.kind }, null);
  return c.json({ connector: publicConnector(row, []) }, 201);
});

adminRoutes.put('/connectors/:id', role('manager'), async (c) => {
  const app = c.get('app');
  const row = await getConnector(app.db, c.req.param('id')!);
  if (!row) return c.json({ error: 'Not found' }, 404);
  const p = z.object({ definition: z.unknown(), note: z.string().max(200).optional(), baseVersion: z.number().int().optional() }).safeParse(await c.req.json().catch(() => ({})));
  if (!p.success) return c.json({ error: 'Invalid input' }, 400);
  if (p.data.baseVersion !== undefined && p.data.baseVersion !== row.version) return c.json({ error: `Connector was changed by someone else (now version ${row.version}). Reload and re-apply your edits.` }, 409);
  const v = validateConnectorInput(row.kind, row.builtin, p.data.definition, allowPrivate(app));
  if (!v.ok) return c.json({ error: 'Connector definition is invalid', issues: v.errors }, 400);
  const updated = await updateConnectorDefinition(app.db, row, v.definition, c.get('user').id, p.data.note);
  await audit(app.db, c.get('user'), 'connector.updated', 'connector', row.id, { version: updated.version, note: p.data.note }, null);
  return c.json({ connector: publicConnector(updated, await listSecretHints(app.db, row.id)) });
});

adminRoutes.post('/connectors/:id/enabled', role('manager'), async (c) => {
  const app = c.get('app');
  const row = await getConnector(app.db, c.req.param('id')!);
  if (!row) return c.json({ error: 'Not found' }, 404);
  const p = z.object({ enabled: z.boolean() }).safeParse(await c.req.json().catch(() => ({})));
  if (!p.success) return c.json({ error: 'enabled (boolean) is required' }, 400);
  if (p.data.enabled) {
    const missing = definitionSecrets(JSON.parse(row.definition));
    const have = new Set((await listSecretHints(app.db, row.id)).map((s) => s.name));
    const absent = missing.filter((m) => !have.has(m));
    if (absent.length) return c.json({ error: `Set these secrets before enabling: ${absent.join(', ')}` }, 400);
  }
  await app.db.run('UPDATE connectors SET enabled=?, updated_at=? WHERE id=?', p.data.enabled ? 1 : 0, now(), row.id);
  await audit(app.db, c.get('user'), p.data.enabled ? 'connector.enabled' : 'connector.disabled', 'connector', row.id, null);
  return c.json({ ok: true });
});

adminRoutes.delete('/connectors/:id', role('super_admin'), async (c) => {
  const app = c.get('app');
  const row = await getConnector(app.db, c.req.param('id')!);
  if (!row) return c.json({ error: 'Not found' }, 404);
  await app.db.batch([
    { sql: 'DELETE FROM secrets WHERE connector_id=?', params: [row.id] },
    { sql: 'DELETE FROM connector_versions WHERE connector_id=?', params: [row.id] },
    { sql: 'DELETE FROM connectors WHERE id=?', params: [row.id] },
  ]);
  await audit(app.db, c.get('user'), 'connector.deleted', 'connector', row.id, { name: row.name }, null);
  return c.json({ ok: true });
});

adminRoutes.post('/connectors/:id/postback-token', role('manager'), async (c) => {
  const app = c.get('app');
  const row = await getConnector(app.db, c.req.param('id')!);
  if (!row) return c.json({ error: 'Not found' }, 404);
  await app.db.run('UPDATE connectors SET postback_token=? WHERE id=?', randomToken(24), row.id);
  await audit(app.db, c.get('user'), 'connector.postback_token_rotated', 'connector', row.id, null);
  return c.json({ ok: true });
});

// secrets: write-only. Values are encrypted and never returned.
adminRoutes.put('/connectors/:id/secrets/:name', role('manager'), async (c) => {
  const app = c.get('app');
  const row = await getConnector(app.db, c.req.param('id')!);
  if (!row) return c.json({ error: 'Not found' }, 404);
  const name = c.req.param('name')!;
  if (!definitionSecrets(JSON.parse(row.definition)).includes(name)) return c.json({ error: `Secret "${name}" is not declared in the connector definition` }, 400);
  const p = z.object({ value: z.string().min(1).max(8000) }).safeParse(await c.req.json().catch(() => ({})));
  if (!p.success) return c.json({ error: 'value is required' }, 400);
  await setSecret(app, row.id, name, p.data.value, c.get('user').id);
  await audit(app.db, c.get('user'), 'secret.set', 'connector', row.id, { secret: name }, null);
  return c.json({ secrets: await listSecretHints(app.db, row.id) });
});

adminRoutes.delete('/connectors/:id/secrets/:name', role('manager'), async (c) => {
  const app = c.get('app');
  await app.db.run('DELETE FROM secrets WHERE connector_id=? AND name=?', c.req.param('id')!, c.req.param('name')!);
  await audit(app.db, c.get('user'), 'secret.deleted', 'connector', c.req.param('id')!, { secret: c.req.param('name')! }, null);
  return c.json({ secrets: await listSecretHints(app.db, c.req.param('id')!) });
});

// versions + rollback
adminRoutes.get('/connectors/:id/versions', async (c) => {
  const rows = await c.get('app').db.all<{ version: number; note: string | null; created_by: string | null; created_at: number; definition: string; email: string | null }>(
    'SELECT v.version, v.note, v.created_by, v.created_at, v.definition, u.email FROM connector_versions v LEFT JOIN users u ON u.id=v.created_by WHERE v.connector_id=? ORDER BY v.version DESC LIMIT 100', c.req.param('id')!);
  return c.json({ versions: rows.map((r) => ({ ...r, definition: JSON.parse(r.definition) })) });
});

adminRoutes.post('/connectors/:id/rollback', role('manager'), async (c) => {
  const app = c.get('app');
  const row = await getConnector(app.db, c.req.param('id')!);
  if (!row) return c.json({ error: 'Not found' }, 404);
  const p = z.object({ version: z.number().int() }).safeParse(await c.req.json().catch(() => ({})));
  if (!p.success) return c.json({ error: 'version is required' }, 400);
  const v = await app.db.first<{ definition: string }>('SELECT definition FROM connector_versions WHERE connector_id=? AND version=?', row.id, p.data.version);
  if (!v) return c.json({ error: 'Version not found' }, 404);
  const check = validateConnectorInput(row.kind, row.builtin, JSON.parse(v.definition), allowPrivate(app));
  if (!check.ok) return c.json({ error: 'That version no longer validates', issues: check.errors }, 400);
  const updated = await updateConnectorDefinition(app.db, row, check.definition, c.get('user').id, `rollback to v${p.data.version}`);
  await audit(app.db, c.get('user'), 'connector.rolled_back', 'connector', row.id, { to: p.data.version, newVersion: updated.version }, null);
  return c.json({ connector: publicConnector(updated) });
});

// export / import (definitions only — never secret values)
adminRoutes.get('/connectors/:id/export', async (c) => {
  const app = c.get('app');
  const row = await getConnector(app.db, c.req.param('id')!);
  if (!row) return c.json({ error: 'Not found' }, 404);
  await audit(app.db, c.get('user'), 'connector.exported', 'connector', row.id, null);
  c.header('content-disposition', `attachment; filename="gracelink-connector-${row.name.replace(/[^a-z0-9]+/gi, '-').toLowerCase()}.json"`);
  return c.json({ format: 'gracelink-connector', formatVersion: 1, kind: row.kind, builtin: row.builtin, exportedAt: new Date().toISOString(), definition: JSON.parse(row.definition) });
});

adminRoutes.post('/connectors/import', role('manager'), async (c) => {
  const app = c.get('app');
  const p = z.object({ format: z.literal('gracelink-connector'), formatVersion: z.literal(1), kind: z.enum(['generic', 'builtin']), builtin: z.enum(BUILTINS).nullable().optional(), definition: z.unknown() })
    .safeParse(await c.req.json().catch(() => ({})));
  if (!p.success) return c.json({ error: 'Not a GraceLink connector export file', issues: issues(p.error) }, 400);
  const v = validateConnectorInput(p.data.kind, p.data.builtin ?? null, p.data.definition, allowPrivate(app));
  if (!v.ok) return c.json({ error: 'Imported definition is invalid', issues: v.errors }, 400);
  const id = shortId(p.data.kind === 'builtin' ? BUILTIN_INFO[p.data.builtin!].prefix : 'cn');
  const row = await createConnector(app.db, { id, kind: p.data.kind, builtin: p.data.builtin ?? null, definition: v.definition, userId: c.get('user').id, note: 'imported' });
  await audit(app.db, c.get('user'), 'connector.imported', 'connector', id, { name: row.name }, null);
  return c.json({ connector: publicConnector(row, []) }, 201);
});

/**
 * Test request: run a search with a (possibly unsaved) definition and return the masked raw
 * exchange(s) next to the mapped result. Saved secrets are used; draft values can be supplied
 * for this request only (they are not stored).
 */
adminRoutes.post('/connectors/test', role('manager'), async (c) => {
  const app = c.get('app');
  const p = z.object({
    connectorId: z.string().optional(),
    kind: z.enum(['generic', 'builtin']).default('generic'),
    builtin: z.enum(BUILTINS).nullable().optional(),
    definition: z.unknown(),
    query: z.unknown().optional(),
    secretOverrides: z.record(z.string(), z.string().max(8000)).default({}),
    mode: z.enum(['search', 'health']).default('search'),
  }).safeParse(await c.req.json().catch(() => ({})));
  if (!p.success) return c.json({ error: 'Invalid input', issues: issues(p.error) }, 400);
  const v = validateConnectorInput(p.data.kind, p.data.builtin ?? null, p.data.definition, allowPrivate(app));
  if (!v.ok) return c.json({ error: 'Connector definition is invalid', issues: v.errors }, 400);
  const id = p.data.connectorId || 'draft';
  if (!(await rateLimitAllow(app, `test:${c.get('user').id}`, 30, 60))) return c.json({ error: 'Too many test requests, wait a minute' }, 429);
  const row = { id, kind: p.data.kind, builtin: p.data.builtin ?? null, definition: JSON.stringify(v.definition) } as ConnectorRow;
  const adapter = buildAdapter(row, v.definition, app.env);
  const saved = p.data.connectorId ? await loadSecrets(app, p.data.connectorId) : {};
  const secrets = { ...saved, ...Object.fromEntries(Object.entries(p.data.secretOverrides).filter(([, val]) => val !== '')) };
  const ctx = makeContext(app, adapter, secrets, { captureBodies: true });
  const category = p.data.kind === 'builtin' ? builtinCategory(p.data.builtin ?? null) : (v.definition as any).category;
  let q: SearchQuery = sampleQuery(category);
  if (p.data.query) {
    const qp = SearchInput.safeParse({ ...(p.data.query as object), category });
    if (!qp.success) return c.json({ error: 'Invalid sample query', issues: issues(qp.error) }, 400);
    q = { ...qp.data, currency: qp.data.currency || 'GBP', country: undefined } as SearchQuery;
  }
  const started = Date.now();
  let result: any = { ok: true };
  try {
    if (p.data.mode === 'health') {
      result.health = await adapter.healthCheck(ctx);
      result.ok = result.health.ok;
    } else {
      const raw = await adapter.search(q, ctx);
      const n = adapter.normalize(raw, q);
      const previews = adapter instanceof GenericConnector ? (raw.payloads as ParsedResponse[]).map((pp) => ({ format: pp.format, data: pp.preview })) : raw.payloads.map((pp) => ({ format: 'json', data: pp }));
      const fitted = previews.map((pp) => fitPreview(pp.data, Math.floor(600_000 / previews.length)));
      const small = previews.map((pp, i) => ({ format: pp.format, data: fitted[i].data }));
      result = { ok: true, offers: n.offers.slice(0, 50), offerCount: n.offers.length, warnings: n.warnings, providerError: n.providerError, previews: JSON.parse(maskText(JSON.stringify(small), secrets) || '[]'), previewCut: fitted.some((f) => f.cut) };
      // booking suppliers (Duffel, LiteAPI) sell on GraceLink checkout, so there is no partner link to build
      if (isBookingSupplier(adapter)) result.bookedOnCheckout = true;
      else if (n.offers[0]) {
        try { result.sampleDeepLink = maskText(await adapter.buildDeepLink(n.offers[0], { subId: 'gl_test_subid', clickId: 'c_test', query: q }, ctx), secrets); }
        catch (e) { result.deepLinkError = (e as Error).message; }
      }
    }
  } catch (e) {
    result = { ok: false, error: maskText((e as Error).message, secrets) };
  }
  result.ms = Date.now() - started;
  result.exchanges = ctx.exchanges;
  result.query = q;
  if (p.data.connectorId) app.defer(writeProviderLogs(app, null, ctx.exchanges.map((x) => ({ ...x, label: 'test: ' + x.label, connector_id: id }))));
  return c.json(result);
});

adminRoutes.post('/connectors/:id/health', role('manager'), async (c) => {
  const app = c.get('app');
  const row = await getConnector(app.db, c.req.param('id')!);
  if (!row) return c.json({ error: 'Not found' }, 404);
  const r = await runHealthCheck(app, row);
  return c.json(r);
});

export async function runHealthCheck(app: AppContext, row: ConnectorRow) {
  const adapter = buildAdapter(row, undefined, app.env);
  const ctx = makeContext(app, adapter, await loadSecrets(app, row.id));
  const h = await adapter.healthCheck(ctx);
  const status = !h.ok ? 'down' : h.ms > 5000 ? 'degraded' : 'healthy';
  await app.db.run('UPDATE connectors SET health_status=?, health_message=?, health_checked_at=? WHERE id=?', status, h.message.slice(0, 300), now(), row.id);
  await writeProviderLogs(app, null, ctx.exchanges.map((x) => ({ ...x, label: 'health: ' + x.label, connector_id: row.id })));
  return { status, ...h };
}

// ---------------- analytics ----------------

const RangeQ = z.object({
  from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  to: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  connector: z.string().max(40).optional(),
  route: z.string().max(60).optional(),
});

adminRoutes.get('/analytics', async (c) => {
  const app = c.get('app');
  const p = RangeQ.safeParse(c.req.query());
  if (!p.success) return c.json({ error: 'Invalid range' }, 400);
  const to = p.data.to ? Date.parse(p.data.to + 'T23:59:59Z') : now();
  const from = p.data.from ? Date.parse(p.data.from + 'T00:00:00Z') : to - 30 * 86400_000;
  const route = p.data.route?.toUpperCase();
  const cf = p.data.connector;
  const day = "strftime('%Y-%m-%d', created_at/1000, 'unixepoch')";
  const sWhere = `created_at BETWEEN ? AND ?${route ? ' AND route=?' : ''}`;
  const sArgs = [from, to, ...(route ? [route] : [])];
  const kWhere = `channel='partner' AND created_at BETWEEN ? AND ?${route ? ' AND route=?' : ''}${cf ? ' AND connector_id=?' : ''}`;
  const kArgs = [from, to, ...(route ? [route] : []), ...(cf ? [cf] : [])];
  const wWhere = kWhere.replace("channel='partner'", "channel='whatsapp'");
  const vWhere = `v.created_at BETWEEN ? AND ?${cf ? ' AND v.connector_id=?' : ''}${route ? ' AND k.route=?' : ''}`;
  const vArgs = [from, to, ...(cf ? [cf] : []), ...(route ? [route] : [])];
  const [searches, clicks, failed, conv, byConnector, convByConnector, byRoute, convByRoute, dailyS, dailyK, dailyV, perf, wa, waByConnector, waIssued, visa, vchecks] = await Promise.all([
    app.db.first<{ n: number }>(`SELECT COUNT(*) AS n FROM searches WHERE ${sWhere}`, ...sArgs),
    app.db.first<{ n: number }>(`SELECT COUNT(*) AS n FROM clicks WHERE status='redirected' AND ${kWhere}`, ...kArgs),
    app.db.first<{ n: number }>(`SELECT COUNT(*) AS n FROM clicks WHERE status='failed' AND ${kWhere}`, ...kArgs),
    app.db.first<{ n: number; commission: number; confirmed: number; amount: number }>(`SELECT COUNT(*) AS n, COALESCE(SUM(CASE WHEN v.status<>'cancelled' THEN v.commission END),0) AS commission, COALESCE(SUM(CASE WHEN v.status='confirmed' THEN v.commission END),0) AS confirmed, COALESCE(SUM(CASE WHEN v.status<>'cancelled' THEN v.amount END),0) AS amount FROM conversions v LEFT JOIN clicks k ON k.id=v.click_id WHERE ${vWhere}`, ...vArgs),
    app.db.all<{ connector_id: string; clicks: number }>(`SELECT connector_id, COUNT(*) AS clicks FROM clicks WHERE status='redirected' AND ${kWhere} GROUP BY connector_id`, ...kArgs),
    app.db.all<{ connector_id: string; conversions: number; commission: number }>(`SELECT v.connector_id, COUNT(*) AS conversions, COALESCE(SUM(CASE WHEN v.status<>'cancelled' THEN v.commission END),0) AS commission FROM conversions v LEFT JOIN clicks k ON k.id=v.click_id WHERE ${vWhere} GROUP BY v.connector_id`, ...vArgs),
    app.db.all<{ route: string; searches: number }>(`SELECT route, COUNT(*) AS searches FROM searches WHERE ${sWhere} AND route IS NOT NULL AND route<>'' GROUP BY route ORDER BY searches DESC LIMIT 25`, ...sArgs),
    app.db.all<{ route: string; clicks: number }>(`SELECT route, COUNT(*) AS clicks FROM clicks WHERE status='redirected' AND ${kWhere} GROUP BY route`, ...kArgs),
    app.db.all<{ d: string; n: number }>(`SELECT ${day} AS d, COUNT(*) AS n FROM searches WHERE ${sWhere} GROUP BY d ORDER BY d`, ...sArgs),
    app.db.all<{ d: string; n: number }>(`SELECT ${day} AS d, COUNT(*) AS n FROM clicks WHERE status='redirected' AND ${kWhere} GROUP BY d ORDER BY d`, ...kArgs),
    app.db.all<{ d: string; n: number; commission: number }>(`SELECT strftime('%Y-%m-%d', v.created_at/1000, 'unixepoch') AS d, COUNT(*) AS n, COALESCE(SUM(v.commission),0) AS commission FROM conversions v LEFT JOIN clicks k ON k.id=v.click_id WHERE ${vWhere} GROUP BY d ORDER BY d`, ...vArgs),
    app.db.all<{ connector_id: string; calls: number; errors: number; avg_ms: number; slow: number }>(`SELECT connector_id, COUNT(*) AS calls, SUM(CASE WHEN error IS NOT NULL OR status>=400 THEN 1 ELSE 0 END) AS errors, AVG(duration_ms) AS avg_ms, SUM(CASE WHEN duration_ms>3000 THEN 1 ELSE 0 END) AS slow FROM provider_logs WHERE created_at BETWEEN ? AND ?${cf ? ' AND connector_id=?' : ''} GROUP BY connector_id`, from, to, ...(cf ? [cf] : [])),
    app.db.first<{ n: number }>(`SELECT COUNT(*) AS n FROM clicks WHERE status='redirected' AND ${wWhere}`, ...kArgs),
    app.db.all<{ connector_id: string; n: number }>(`SELECT connector_id, COUNT(*) AS n FROM clicks WHERE status='redirected' AND ${wWhere} GROUP BY connector_id`, ...kArgs),
    app.db.first<{ n: number }>(`SELECT COUNT(*) AS n FROM clicks WHERE lead_status='issued' AND ${wWhere}`, ...kArgs),
    app.db.first<{ n: number }>('SELECT COUNT(*) AS n FROM visa_requests WHERE created_at BETWEEN ? AND ?', from, to),
    app.db.first<{ n: number }>('SELECT COUNT(*) AS n FROM visa_checks WHERE http_status IS NOT NULL AND created_at BETWEEN ? AND ?', from, to),
  ]);
  const names: Record<string, string> = { [OWN_PROVIDER_ID]: `${OWN_PROVIDER_NAME} (own fares)`, ...Object.fromEntries((await app.db.all<{ id: string; name: string }>('SELECT id,name FROM connectors')).map((r) => [r.id, r.name])) };
  const ids = new Set([...byConnector.map((x) => x.connector_id), ...convByConnector.map((x) => x.connector_id), ...perf.map((x) => x.connector_id), ...waByConnector.map((x) => x.connector_id)]);
  const connectors = [...ids].map((id) => {
    const k = byConnector.find((x) => x.connector_id === id)?.clicks ?? 0;
    const v = convByConnector.find((x) => x.connector_id === id);
    const pf = perf.find((x) => x.connector_id === id);
    return { id, name: names[id] ?? `${id} (deleted)`, deleted: !names[id], clicks: k, conversions: v?.conversions ?? 0, commission: v?.commission ?? 0, conversionRate: k ? (v?.conversions ?? 0) / k : 0, whatsapp: waByConnector.find((x) => x.connector_id === id)?.n ?? 0, calls: pf?.calls ?? 0, errors: pf?.errors ?? 0, avgMs: pf ? Math.round(pf.avg_ms) : null, slow: pf?.slow ?? 0 };
  }).sort((a, b) => (b.clicks + b.whatsapp) - (a.clicks + a.whatsapp));
  const routes = byRoute.map((r) => {
    const k = convByRoute.find((x) => x.route === r.route)?.clicks ?? 0;
    return { route: r.route, searches: r.searches, clicks: k, ctr: r.searches ? k / r.searches : 0 };
  });
  const days: { date: string; searches: number; clicks: number; conversions: number; commission: number }[] = [];
  for (let t = Date.parse(new Date(from).toISOString().slice(0, 10)); t <= to; t += 86400_000) {
    const d = new Date(t).toISOString().slice(0, 10);
    const v = dailyV.find((x) => x.d === d);
    days.push({ date: d, searches: dailyS.find((x) => x.d === d)?.n ?? 0, clicks: dailyK.find((x) => x.d === d)?.n ?? 0, conversions: v?.n ?? 0, commission: v?.commission ?? 0 });
  }
  const s = searches?.n ?? 0;
  const k = clicks?.n ?? 0;
  return c.json({
    range: { from: new Date(from).toISOString().slice(0, 10), to: new Date(to).toISOString().slice(0, 10) },
    totals: { searches: s, clicks: k, ctr: s ? k / s : 0, failedRedirects: failed?.n ?? 0, conversions: conv?.n ?? 0, commission: conv?.commission ?? 0, confirmedCommission: conv?.confirmed ?? 0, bookingValue: conv?.amount ?? 0, whatsappRequests: wa?.n ?? 0, whatsappIssued: waIssued?.n ?? 0, visaRequests: visa?.n ?? 0, visaChecks: vchecks?.n ?? 0 },
    connectors, routes, days,
    note: 'Commission is summed as reported by partners (mixed currencies are not converted).',
  });
});

adminRoutes.get('/conversions', async (c) => {
  const rows = await c.get('app').db.all('SELECT v.*, k.route, k.search_id FROM conversions v LEFT JOIN clicks k ON k.id=v.click_id ORDER BY v.created_at DESC LIMIT 200');
  return c.json({ conversions: rows });
});

adminRoutes.get('/clicks', async (c) => {
  const p = z.object({
    status: z.enum(['redirected', 'failed']).optional(),
    channel: z.enum(['partner', 'whatsapp']).optional(),
    lead: z.enum(['new', 'contacted', 'issued', 'cancelled']).optional(),
  }).safeParse(c.req.query());
  if (!p.success) return c.json({ error: 'Invalid query' }, 400);
  const where: string[] = [];
  const args: unknown[] = [];
  if (p.data.status) { where.push('status=?'); args.push(p.data.status); }
  if (p.data.channel) { where.push('channel=?'); args.push(p.data.channel); }
  if (p.data.lead) { where.push('lead_status=?'); args.push(p.data.lead); }
  const rows = await c.get('app').db.all<Record<string, unknown>>(`SELECT id, sub_id, search_id, connector_id, category, route, price, currency, display_price, display_currency, target_host, status, error, country, locale, created_at, channel, details, lead_status, lead_note, lead_updated_at, ip, region, city FROM clicks ${where.length ? 'WHERE ' + where.join(' AND ') : ''} ORDER BY created_at DESC LIMIT 200`, ...args);
  return c.json({ clicks: rows.map((r) => ({ ...r, ip: c.get('user').role === 'viewer' ? maskIp(r.ip as string | null) : r.ip, details: r.details ? safeJson(String(r.details)) : null, reference: r.channel === 'whatsapp' ? String(r.sub_id).toUpperCase() : null })) });
});

function safeJson(s: string): unknown {
  try { return JSON.parse(s); } catch { return null; }
}

// ---------------- visa requests ----------------

const VISA_STATUSES = ['new', 'contacted', 'in_progress', 'done', 'cancelled'] as const;

adminRoutes.get('/visa-requests', async (c) => {
  const p = z.object({ status: z.enum(VISA_STATUSES).optional() }).safeParse(c.req.query());
  if (!p.success) return c.json({ error: 'Invalid query' }, 400);
  const rows = await c.get('app').db.all(`SELECT id, reference, service_id, service_name, name, phone, iqama_masked, nationality, duration_months, travel_date, notes, locale, status, team_note, created_at, updated_at, kind, destination, departure_date, email, travellers_count, travellers_enc IS NOT NULL AS has_travellers FROM visa_requests ${p.data.status ? 'WHERE status=?' : ''} ORDER BY created_at DESC LIMIT 300`, ...(p.data.status ? [p.data.status] : []));
  return c.json({ requests: rows });
});

adminRoutes.put('/visa-requests/:id', role('manager'), async (c) => {
  const app = c.get('app');
  const id = c.req.param('id')!;
  const p = z.object({ status: z.enum(VISA_STATUSES), note: z.string().max(1000).default('') }).safeParse(await c.req.json().catch(() => undefined));
  if (!p.success) return c.json({ error: 'Invalid update', issues: issues(p.error) }, 400);
  const r = await app.db.run('UPDATE visa_requests SET status=?, team_note=?, updated_at=? WHERE id=?', p.data.status, p.data.note || null, now(), id);
  if (!r.changes) return c.json({ error: 'Request not found' }, 404);
  await audit(app.db, c.get('user'), 'visa_request.updated', 'visa_request', id, { status: p.data.status });
  return c.json({ ok: true });
});

/** The travellers on a global visa application (names, birth dates, passport expiry dates). Each look is logged. */
adminRoutes.get('/visa-requests/:id/travellers', role('manager'), async (c) => {
  const app = c.get('app');
  const id = c.req.param('id')!;
  const r = await app.db.first<{ travellers_enc: string | null }>('SELECT travellers_enc FROM visa_requests WHERE id=?', id);
  if (!r?.travellers_enc) return c.json({ error: r ? 'The travellers\' details have been erased' : 'Request not found' }, 404);
  await audit(app.db, c.get('user'), 'visa_request.travellers_viewed', 'visa_request', id, null);
  c.header('cache-control', 'no-store');
  return c.json({ travellers: JSON.parse(await decryptSecret(r.travellers_enc, app.env.ENCRYPTION_KEY, visaTravellersAad(id))) });
});

/** Personal data: delete a request once it is no longer needed. */
adminRoutes.delete('/visa-requests/:id', role('manager'), async (c) => {
  const app = c.get('app');
  const id = c.req.param('id')!;
  const r = await app.db.run('DELETE FROM visa_requests WHERE id=?', id);
  if (!r.changes) return c.json({ error: 'Request not found' }, 404);
  await audit(app.db, c.get('user'), 'visa_request.deleted', 'visa_request', id, null);
  return c.json({ ok: true });
});

// ---------------- Tamreer (Muqeem visa checks) ----------------

async function tamreerSettings(app: AppContext) {
  const p = VisaSetupSchema.safeParse(await getContent(app.db, 'visa_setup'));
  return (p.success ? p.data : VisaSetupSchema.parse({})).tamreer;
}

adminRoutes.get('/tamreer', async (c) => {
  const app = c.get('app');
  const s = await tamreerSettings(app);
  const today = new Date(); today.setUTCHours(0, 0, 0, 0);
  const n = await app.db.first<{ n: number }>("SELECT COUNT(*) AS n FROM visa_checks WHERE created_at>=? AND http_status IS NOT NULL", today.getTime());
  return c.json({ settings: s, secrets: await tamreerHints(app.db), urls: tamreerUrls(s), checksToday: n?.n ?? 0 });
});

/** Write-only: App ID and App Key are encrypted and never returned. Empty string removes one. */
adminRoutes.put('/tamreer/secrets', role('manager'), async (c) => {
  const app = c.get('app');
  const p = z.object({ appId: z.string().trim().max(200).optional(), appKey: z.string().trim().max(500).optional() }).safeParse(await c.req.json().catch(() => undefined));
  if (!p.success || (p.data.appId === undefined && p.data.appKey === undefined)) return c.json({ error: 'Send appId and/or appKey' }, 400);
  const user = c.get('user');
  const changed: string[] = [];
  for (const [field, name] of [['appId', TAMREER_SECRETS.appId], ['appKey', TAMREER_SECRETS.appKey]] as const) {
    const v = p.data[field];
    if (v === undefined) continue;
    if (v === '') await deleteAppSecret(app.db, name); else await setAppSecret(app, name, v, user.id);
    changed.push(`${name}${v === '' ? ' (removed)' : ''}`);
  }
  await audit(app.db, user, 'secret.set', 'tamreer', 'tamreer', { secrets: changed });
  return c.json({ ok: true, secrets: await tamreerHints(app.db) });
});

/** Sign in only (no visa check), to confirm the App ID and App Key. */
adminRoutes.post('/tamreer/test', role('manager'), async (c) => {
  const app = c.get('app');
  const s = await tamreerSettings(app);
  const r = await tamreerSignIn(app, s, true);
  await audit(app.db, c.get('user'), 'tamreer.sign_in_test', 'tamreer', 'tamreer', { environment: s.environment, ok: r.ok });
  if (!r.ok) return c.json({ ok: false, error: r.error.message, http: r.error.http ?? null });
  return c.json({ ok: true, environment: s.environment, tokenValidHours: Math.round(r.expiresInMs / 360_000) / 10 });
});

/** Sent when a colleague starts on the check form, so that the check itself is quick. */
adminRoutes.post('/tamreer/ready', role('manager'), async (c) => {
  const app = c.get('app');
  const s = await tamreerSettings(app);
  if (s.enabled) { app.defer(tamreerReady(app, s)); app.defer(warmPdf()); }
  return c.body(null, 204);
});

/** A staff check: the full answer, including name and passport, for the team helping a customer. */
adminRoutes.post('/tamreer/check', role('manager'), async (c) => {
  const app = c.get('app');
  const s = await tamreerSettings(app);
  if (!s.enabled) return c.json({ error: 'Switch Tamreer checks on first' }, 400);
  const p = VisaCheckSchema.safeParse(await c.req.json().catch(() => undefined));
  if (!p.success) return c.json({ error: 'Please check the details', issues: issues(p.error) }, 400);
  const out = await tamreerCheck(app, s, p.data, { source: 'staff', userId: c.get('user').id });
  if (!out.ok) return c.json({ ok: false, error: out.error.message }, out.error.kind === 'invalid' ? 400 : out.error.kind === 'limit' ? 429 : 502);
  return c.json({ ok: true, result: out.result, ...(await makeReport(app, out, s.environment)) });
});

adminRoutes.get('/tamreer/checks', async (c) => {
  const rows = await c.get('app').db.all('SELECT id, source, kind, base, number_masked, cross_check_by, environment, http_status, found, permitted, status_code, status_en, error, transaction_id, duration_ms, created_at FROM visa_checks ORDER BY created_at DESC LIMIT 300');
  return c.json({ checks: rows });
});

/** The team records what happened to a WhatsApp booking request. */
adminRoutes.put('/clicks/:id/lead', role('manager'), async (c) => {
  const app = c.get('app');
  const id = c.req.param('id')!;
  const p = z.object({ status: z.enum(['new', 'contacted', 'issued', 'cancelled']), note: z.string().max(1000).default('') }).safeParse(await c.req.json().catch(() => undefined));
  if (!p.success) return c.json({ error: 'Invalid lead update', issues: issues(p.error) }, 400);
  const row = await app.db.first<{ id: string }>("SELECT id FROM clicks WHERE id=? AND channel='whatsapp'", id);
  if (!row) return c.json({ error: 'Request not found' }, 404);
  await app.db.run('UPDATE clicks SET lead_status=?, lead_note=?, lead_updated_at=? WHERE id=?', p.data.status, p.data.note || null, now(), id);
  await audit(app.db, c.get('user'), 'lead.updated', 'click', id, { status: p.data.status });
  return c.json({ ok: true });
});

// ---------------- logs ----------------

adminRoutes.get('/logs', async (c) => {
  const app = c.get('app');
  const p = z.object({ connector: z.string().max(40).optional(), filter: z.enum(['all', 'errors', 'slow']).default('all'), before: z.coerce.number().int().optional(), limit: z.coerce.number().int().min(1).max(200).default(50) }).safeParse(c.req.query());
  if (!p.success) return c.json({ error: 'Invalid query' }, 400);
  const where: string[] = [];
  const args: unknown[] = [];
  if (p.data.connector) { where.push('connector_id=?'); args.push(p.data.connector); }
  if (p.data.filter === 'errors') where.push('(error IS NOT NULL OR status>=400)');
  if (p.data.filter === 'slow') where.push('duration_ms>3000');
  if (p.data.before) { where.push('id<?'); args.push(p.data.before); }
  const rows = await app.db.all(`SELECT * FROM provider_logs ${where.length ? 'WHERE ' + where.join(' AND ') : ''} ORDER BY id DESC LIMIT ?`, ...args, p.data.limit);
  return c.json({ logs: rows });
});

adminRoutes.get('/audit', role('manager'), async (c) => {
  const before = Number(c.req.query('before') || 0);
  const rows = await c.get('app').db.all(`SELECT * FROM audit_log ${before ? 'WHERE id<?' : ''} ORDER BY id DESC LIMIT 100`, ...(before ? [before] : []));
  return c.json({ audit: rows });
});

// ---------------- content (CMS) ----------------

const ContentValidators: Partial<Record<ContentKey, z.ZodTypeAny>> = {
  popular_routes: z.array(z.object({ origin: z.string().regex(/^[A-Z]{3}$/), destination: z.string().regex(/^[A-Z]{3}$/) })).max(60),
  widgets: PartnerWidgetsSchema,
};

const localized = z.object({ en: z.string().max(2000).default(''), ar: z.string().max(2000).default('') });
ContentValidators.banners = z.array(z.object({ id: z.string().max(40), title: localized, subtitle: localized, flash: localized.optional(), active: z.boolean().default(true) })).max(20);
ContentValidators.destinations = z.array(z.object({ code: z.string().regex(/^[A-Z]{3}$/), name: localized, country: z.string().max(2), intro: localized })).max(200);
ContentValidators.landing_pages = z.array(z.object({ origin: z.string().regex(/^[A-Z]{3}$/), destination: z.string().regex(/^[A-Z]{3}$/), title: localized, description: localized, body: localized.optional() })).max(500);
ContentValidators.translations = z.object({ en: z.record(z.string().max(100), z.string().max(2000)).default({}), ar: z.record(z.string().max(100), z.string().max(2000)).default({}) });
ContentValidators.contacts = z.object({ brand: z.string().max(100), whatsapp: z.string().max(30).optional(), offices: z.array(z.object({ id: z.string().max(20), name: localized, company: z.string().max(150), phones: z.array(z.string().regex(/^\+?[0-9 ()-]{6,24}$/)).max(6), email: z.string().max(200).default(''), address: z.string().max(400).default('') })).max(10) });
ContentValidators.own_booking = OwnBookingSchema;
ContentValidators.own_fares = OwnFaresSchema;
ContentValidators.visa_setup = VisaSetupSchema.superRefine((v, ctx) => {
  const ids = v.services.map((x) => x.id);
  if (new Set(ids).size !== ids.length) ctx.addIssue({ code: 'custom', path: ['services'], message: 'Each service needs a different ID' });
  for (const [path, list] of [[['global', 'products'], v.global.products], [['general'], v.general]] as [string[], { id: string; active: boolean; name: { en: string } }[]][]) {
    if (new Set(list.map((x) => x.id)).size !== list.length) ctx.addIssue({ code: 'custom', path, message: 'Each entry needs a different ID' });
    list.forEach((x, i) => { if (x.active && !x.name.en.trim()) ctx.addIssue({ code: 'custom', path: [...path, i, 'name'], message: 'Add the English name' }); });
  }
  v.general.forEach((g, i) => { if (g.opens === 'link' && !g.link) ctx.addIssue({ code: 'custom', path: ['general', i, 'link'], message: 'Add the link this service opens' }); });
});
ContentValidators.seo = z.object({ siteName: z.string().max(100), defaultTitle: localized, defaultDescription: localized });

adminRoutes.get('/content', async (c) => {
  const all = await getAllContent(c.get('app').db);
  // a setup saved by an earlier version gets the settings added since
  const visa = VisaSetupSchema.safeParse(all.visa_setup);
  return c.json(visa.success ? { ...all, visa_setup: visa.data } : all);
});

adminRoutes.put('/content/:key', role('manager'), async (c) => {
  const app = c.get('app');
  const key = c.req.param('key')! as ContentKey;
  if (!(CONTENT_KEYS as readonly string[]).includes(key)) return c.json({ error: 'Unknown content key' }, 404);
  const body = await c.req.json().catch(() => undefined);
  const validator = ContentValidators[key];
  const p = validator ? validator.safeParse(body?.value) : { success: true, data: body?.value } as const;
  if (!p.success) return c.json({ error: 'Invalid content', issues: issues((p as any).error) }, 400);
  await setContent(app.db, key, p.data, c.get('user').id);
  await audit(app.db, c.get('user'), 'content.updated', 'content', key, null);
  return c.json({ ok: true, value: p.data });
});

// ---------------- settings ----------------

adminRoutes.get('/settings', async (c) => {
  const app = c.get('app');
  const settings = await getSettings(app.db);
  return c.json({ settings, exchange: await exchangeStatus(app.db, settings), deployHookConfigured: !!(await getPrivateSetting(app.db, 'deploy_hook')), serverRebuild: !!app.rebuildSite });
});

adminRoutes.put('/settings', role('manager'), async (c) => {
  const app = c.get('app');
  const p = SettingsChange.safeParse(await c.req.json().catch(() => ({})));
  if (!p.success) return c.json({ error: 'Invalid settings', issues: issues(p.error) }, 400);
  if (p.data.currencies && p.data.rates) for (const cur of p.data.currencies) if (!p.data.rates[cur]) return c.json({ error: `Missing exchange rate for ${cur}` }, 400);
  const s = await saveSettings(app.db, p.data);
  await audit(app.db, c.get('user'), 'settings.updated', 'settings', null, p.data);
  if (s.autoRates) {
    try { await refreshRates(app.db, s); } catch { console.error('Exchange rate refresh failed'); }
  }
  return c.json({ settings: s, exchange: await exchangeStatus(app.db, s) });
});

/** Cloudflare Pages deploy hook (rebuild pre-rendered pages after content changes). Stored encrypted. */
adminRoutes.put('/settings/deploy-hook', role('super_admin'), async (c) => {
  const app = c.get('app');
  const p = z.object({ url: z.string().url().refine((u) => u.startsWith('https://api.cloudflare.com/'), 'Must be a Cloudflare Pages deploy hook URL').nullable() }).safeParse(await c.req.json().catch(() => ({})));
  if (!p.success) return c.json({ error: 'Invalid deploy hook', issues: issues(p.error) }, 400);
  await setPrivateSetting(app.db, 'deploy_hook', p.data.url ? await encryptSecret(p.data.url, app.env.ENCRYPTION_KEY, 'deploy_hook') : null);
  await audit(app.db, c.get('user'), p.data.url ? 'settings.deploy_hook_set' : 'settings.deploy_hook_removed', 'settings', null, null);
  return c.json({ ok: true });
});

adminRoutes.post('/settings/rebuild-site', role('manager'), async (c) => {
  const app = c.get('app');
  if (app.rebuildSite) {
    // self-hosted: the server builds the site itself (about a minute); answer right away
    app.defer(app.rebuildSite().then((r) => { if (!r.ok) console.error('site rebuild failed:', r.message); }));
    await audit(app.db, c.get('user'), 'site.rebuild_triggered', 'settings', null, { where: 'server' });
    return c.json({ ok: true, status: 202 });
  }
  const enc = await getPrivateSetting(app.db, 'deploy_hook');
  if (!enc) return c.json({ error: 'No deploy hook configured (Settings → Site rebuild)' }, 400);
  const url = await decryptSecret(enc, app.env.ENCRYPTION_KEY, 'deploy_hook');
  const r = await fetch(url, { method: 'POST' });
  await audit(app.db, c.get('user'), 'site.rebuild_triggered', 'settings', null, { status: r.status });
  return c.json({ ok: r.ok, status: r.status });
});

// ---------------- users ----------------

adminRoutes.get('/users', role('super_admin'), async (c) => {
  const rows = await c.get('app').db.all('SELECT id, email, name, role, disabled, created_at, last_login_at, locked_until, totp_enc IS NOT NULL AS two_step FROM users ORDER BY created_at');
  return c.json({ users: rows, two_step_required: await isRequired(c.get('app').db) });
});

adminRoutes.post('/users', role('super_admin'), async (c) => {
  const app = c.get('app');
  const p = z.object({ email: z.string().email().max(200), name: z.string().max(100).optional(), role: z.enum(['super_admin', 'manager', 'viewer']), password: passwordSchema }).safeParse(await c.req.json().catch(() => ({})));
  if (!p.success) return c.json({ error: 'Invalid input', issues: issues(p.error) }, 400);
  if (await app.db.first('SELECT id FROM users WHERE email=?', p.data.email.toLowerCase())) return c.json({ error: 'A user with that email exists' }, 409);
  const id = shortId('u');
  await app.db.run('INSERT INTO users(id,email,name,password_hash,role,created_at) VALUES(?,?,?,?,?,?)', id, p.data.email.toLowerCase(), p.data.name ?? null, await hashPassword(p.data.password), p.data.role, now());
  await audit(app.db, c.get('user'), 'user.created', 'user', id, { email: p.data.email, role: p.data.role });
  return c.json({ ok: true, id }, 201);
});

adminRoutes.put('/users/:id', role('super_admin'), async (c) => {
  const app = c.get('app');
  const id = c.req.param('id')!;
  const p = z.object({ role: z.enum(['super_admin', 'manager', 'viewer']).optional(), disabled: z.boolean().optional(), password: passwordSchema.optional(), name: z.string().max(100).optional(), reset_two_step: z.literal(true).optional() }).safeParse(await c.req.json().catch(() => ({})));
  if (!p.success) return c.json({ error: 'Invalid input', issues: issues(p.error) }, 400);
  // your own login changes only with your password (and code): a session left open is not enough
  if (id === c.get('user').id && (p.data.password || p.data.reset_two_step)) return c.json({ error: 'Change your own password and authenticator app under My account' }, 400);
  if (id === c.get('user').id && (p.data.role && p.data.role !== 'super_admin' || p.data.disabled)) return c.json({ error: 'You cannot demote or disable yourself' }, 400);
  const sets: string[] = [];
  const args: unknown[] = [];
  if (p.data.role) { sets.push('role=?'); args.push(p.data.role); }
  if (p.data.disabled !== undefined) { sets.push('disabled=?'); args.push(p.data.disabled ? 1 : 0); }
  if (p.data.name !== undefined) { sets.push('name=?'); args.push(p.data.name); }
  if (p.data.password) { sets.push('password_hash=?', 'failed_logins=0', 'locked_until=NULL'); args.push(await hashPassword(p.data.password)); }
  if (!sets.length && !p.data.reset_two_step) return c.json({ ok: true });
  if (sets.length) await app.db.run(`UPDATE users SET ${sets.join(', ')} WHERE id=?`, ...args, id);
  if (p.data.reset_two_step) await turnOff(app.db, id);
  if (p.data.disabled || p.data.password || p.data.role || p.data.reset_two_step) {
    await app.db.run('DELETE FROM sessions WHERE user_id=?', id);
    await app.db.run('DELETE FROM login_challenges WHERE user_id=?', id);
  }
  await audit(app.db, c.get('user'), 'user.updated', 'user', id, { role: p.data.role, disabled: p.data.disabled, passwordReset: !!p.data.password, ...(p.data.reset_two_step ? { twoStepReset: true } : {}) });
  return c.json({ ok: true });
});

// ---------------- direct selling (bookings, payments, invoices, accounting) ----------------
adminRoutes.route('/', twoStepRoutes);
adminRoutes.route('/', salesRoutes);
adminRoutes.route('/', crmRoutes);
