/**
 * Calls to Tamreer (Muqeem's Visa Validity Portal API). The App ID and App Key are kept encrypted
 * in app_secrets and only used here; the sign-in token is cached (encrypted) until shortly before
 * it expires. Each check is billed by Tamreer, so checks are not retried and a daily cap applies.
 * Response bodies hold personal data and are never logged.
 */
import {
  normalizeTamreer, parseTamreerToken, safeFetch, sha256Hex, tamreerBody, tamreerError, tamreerUrls,
  lastFour, type TamreerError, type TamreerResult, type TamreerSettings, type VisaCheckInput,
} from '@gracelink/core';
import type { AppContext, Db } from './platform';
import { decryptSecret, encryptSecret, shortId } from './security';
import { allowPrivate, rateLimitAllow } from './search';
import { now } from './repo';

export const TAMREER_SECRETS = { appId: 'tamreer_app_id', appKey: 'tamreer_app_key' } as const;
const aad = (name: string) => `app:${name}`;

export { deleteAppSecret, setAppSecret } from './app-secrets';

export async function tamreerHints(db: Db): Promise<{ appId: string | null; appKey: string | null }> {
  const rows = await db.all<{ name: string; hint: string }>('SELECT name, hint FROM app_secrets WHERE name IN (?,?)', TAMREER_SECRETS.appId, TAMREER_SECRETS.appKey);
  const h = (n: string) => rows.find((r) => r.name === n)?.hint ?? null;
  return { appId: h(TAMREER_SECRETS.appId), appKey: h(TAMREER_SECRETS.appKey) };
}

export async function hasTamreerCredentials(db: Db): Promise<boolean> {
  const h = await tamreerHints(db);
  return !!(h.appId && h.appKey);
}

async function loadCredentials(app: AppContext): Promise<{ appId: string; appKey: string } | null> {
  const rows = await app.db.all<{ name: string; ciphertext: string }>('SELECT name, ciphertext FROM app_secrets WHERE name IN (?,?)', TAMREER_SECRETS.appId, TAMREER_SECRETS.appKey);
  const get = async (n: string) => { const r = rows.find((x) => x.name === n); return r ? decryptSecret(r.ciphertext, app.env.ENCRYPTION_KEY, aad(n)) : null; };
  const appId = await get(TAMREER_SECRETS.appId);
  const appKey = await get(TAMREER_SECRETS.appKey);
  return appId && appKey ? { appId, appKey } : null;
}

/** Fixed Muqeem hosts; in local development DEV_TAMREER_BASE can point them at the mock server. */
function urls(app: AppContext, s: TamreerSettings) {
  const u = tamreerUrls(s);
  const dev = app.isDev && app.env.DEV_TAMREER_BASE ? app.env.DEV_TAMREER_BASE.replace(/\/$/, '') : null;
  if (!dev) return u;
  const swap = (x: string) => x.replace('https://vv.muqeem.sa', dev);
  return { authenticate: swap(u.authenticate), er: swap(u.er), visit: swap(u.visit) };
}

const TIMEOUT_MS = 12_000;
const MAX_BYTES = 200_000;

async function post(app: AppContext, url: string, body: unknown, token?: string, retries = 0) {
  const headers: Record<string, string> = { 'content-type': 'application/json', accept: 'application/json' };
  if (token) headers.authorization = `Bearer ${token}`;
  const res = await safeFetch({ url, method: 'POST', headers, body: JSON.stringify(body) }, { timeoutMs: TIMEOUT_MS, maxBytes: MAX_BYTES, retries, maxRedirects: 0, allowPrivate: allowPrivate(app) });
  let json: any = null;
  try { json = JSON.parse(res.text); } catch { /* not JSON */ }
  return { status: res.status, json, ms: res.ms };
}

type SignIn = { ok: true; token: string; expiresInMs: number; cached: boolean } | { ok: false; error: TamreerError };

async function tokenCacheKey(authUrl: string, creds: { appId: string; appKey: string }) {
  return `tamreer:tok:${await sha256Hex(`${authUrl}|${creds.appId}|${creds.appKey}`)}`;
}

/** Sign in (or reuse a cached token). `fresh` skips the cache, e.g. after a 401. */
export async function tamreerSignIn(app: AppContext, s: TamreerSettings, fresh = false): Promise<SignIn> {
  const creds = await loadCredentials(app);
  if (!creds) return { ok: false, error: { kind: 'auth', message: 'Add the Tamreer App ID and App Key first.' } };
  const u = urls(app, s);
  const key = await tokenCacheKey(u.authenticate, creds);
  if (!fresh) {
    const hit = await app.cache.get(key);
    if (hit) {
      try {
        const v = JSON.parse(await decryptSecret(hit, app.env.ENCRYPTION_KEY, 'tamreer-token'));
        if (v.exp > Date.now() + 60_000) return { ok: true, token: v.token, expiresInMs: v.exp - Date.now(), cached: true };
      } catch { /* re-sign in */ }
    }
  }
  let r;
  try { r = await post(app, u.authenticate, { appId: creds.appId, appKey: creds.appKey }, undefined, 1); }
  catch (e) { return { ok: false, error: { kind: 'unavailable', message: `Could not reach Tamreer: ${(e as Error).message}`.slice(0, 200) } }; }
  if (r.status !== 200) return { ok: false, error: tamreerError(r.status, r.json) };
  const t = parseTamreerToken(r.json);
  if (!t) return { ok: false, error: { kind: 'unavailable', message: 'Tamreer signed in but returned no token.' } };
  const ttl = Math.floor(Math.min(t.expiresInMs / 1000 - 300, 23 * 3600));
  if (ttl > 60) {
    const blob = await encryptSecret(JSON.stringify({ token: t.token, exp: Date.now() + t.expiresInMs }), app.env.ENCRYPTION_KEY, 'tamreer-token');
    await app.cache.put(key, blob, ttl);
  }
  return { ok: true, token: t.token, expiresInMs: t.expiresInMs, cached: false };
}

/** `id`: the check in the log; in capitals it is the reference on the report. */
export type CheckOutcome = { ok: true; result: TamreerResult; id: string; at: number } | { ok: false; error: TamreerError | { kind: 'limit'; message: string } };

/** Run one check and log it (masked). */
export async function tamreerCheck(app: AppContext, s: TamreerSettings, input: VisaCheckInput, who: { source: 'site' | 'staff'; userId?: string | null; ipHash?: string | null }): Promise<CheckOutcome> {
  const started = Date.now(), id = shortId('vc');
  const log = async (o: { http?: number; result?: TamreerResult; error?: string; tx?: string }) => {
    await app.db.run('INSERT INTO visa_checks(id,source,user_id,kind,base,number_masked,cross_check_by,environment,http_status,found,permitted,status_code,status_en,error,transaction_id,duration_ms,ip_hash,created_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)',
      id, who.source, who.userId ?? null, input.kind, input.base, lastFour(input.number), input.kind === 'er' ? input.crossCheckBy : 'birthDate', s.environment,
      o.http ?? null, o.result ? (o.result.found ? 1 : 0) : null, o.result?.permittedToEnter == null ? null : o.result.permittedToEnter ? 1 : 0,
      o.result?.status?.code || null, o.result?.status?.en?.slice(0, 60) || null, o.error?.slice(0, 300) ?? null, o.tx ?? null, Date.now() - started, who.ipHash ?? null, now());
  };
  if (!(await rateLimitAllow(app, 'tamreer:day', s.dailyLimit, 86400))) {
    const message = `The daily limit of ${s.dailyLimit} checks has been reached.`;
    await log({ error: message });
    return { ok: false, error: { kind: 'limit', message } };
  }
  let auth = await tamreerSignIn(app, s);
  if (!auth.ok) { await log({ error: auth.error.message, http: auth.error.http }); return auth; }
  const url = urls(app, s)[input.kind];
  const body = tamreerBody(input);
  try {
    let r = await post(app, url, body, auth.token);
    if ((r.status === 401 || r.status === 403) && auth.cached) {
      // the cached token was refused: sign in again once and repeat
      auth = await tamreerSignIn(app, s, true);
      if (!auth.ok) { await log({ error: auth.error.message, http: auth.error.http }); return auth; }
      r = await post(app, url, body, auth.token);
    }
    if (r.status !== 200) {
      const error = tamreerError(r.status, r.json);
      await log({ http: r.status, error: error.message, tx: error.transactionId });
      return { ok: false, error };
    }
    const result = normalizeTamreer(input.kind, r.json);
    await log({ http: 200, result, error: result.found ? undefined : result.message ?? 'Not found' });
    return { ok: true, result, id, at: started };
  } catch (e) {
    const message = `Could not reach Tamreer: ${(e as Error).message}`.slice(0, 200);
    await log({ error: message });
    return { ok: false, error: { kind: 'unavailable', message } };
  }
}
