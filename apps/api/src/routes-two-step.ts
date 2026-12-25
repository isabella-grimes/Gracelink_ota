/** Admin: a person's own authenticator app, and the rule that everyone needs one. Mounted inside adminRoutes (session, CSRF and origin checks already ran). */
import { Hono, type Context } from 'hono';
import * as z from 'zod';
import type { AppContext } from './platform';
import { audit, setPrivateSetting } from './repo';
import { rateLimitAllow } from './search';
import { verifyPassword } from './security';
import { finishSetup, isRequired, newRecoveryCodes, otpauthUri, startSetup, turnOff, twoStepState, useCode } from './two-step';

interface SessionUser { id: string; email: string; role: 'super_admin' | 'manager' | 'viewer'; sessionHash: string }
type HEnv = { Variables: { app: AppContext; user: SessionUser } };

export const twoStepRoutes = new Hono<HEnv>();

const Proof = z.object({ password: z.string().max(200).default(''), code: z.string().max(20).default('') });

/**
 * A session alone may not change how the person logs in (it could be an unlocked computer):
 * the password is asked again, and a code too once two-step login is on.
 */
async function proven(c: Context<HEnv>, needs: { password: boolean }): Promise<Response | null> {
  const app = c.get('app');
  const me = c.get('user');
  if (!(await rateLimitAllow(app, `prove:${me.id}`, 8, 900))) return c.json({ error: 'Too many tries. Wait 15 minutes.' }, 429);
  const p = Proof.safeParse(await c.req.json().catch(() => ({})));
  if (!p.success) return c.json({ error: 'Invalid input' }, 400);
  const u = await app.db.first<{ id: string; password_hash: string; totp_enc: string | null }>('SELECT id, password_hash, totp_enc FROM users WHERE id=?', me.id);
  if (!u) return c.json({ error: 'Not found' }, 404);
  if (needs.password && !(await verifyPassword(p.data.password, u.password_hash))) return c.json({ error: 'The password is wrong' }, 400);
  if (u.totp_enc && !(await useCode(app, u, p.data.code))) return c.json({ error: 'The code is wrong or was already used. Wait for the next one.' }, 400);
  return null;
}

twoStepRoutes.get('/me/two-step', async (c) => c.json(await twoStepState(c.get('app').db, c.get('user').id)));

/** Set-up, step 1 (also: moving to a new phone). The secret is shown to its owner only now. */
twoStepRoutes.post('/me/two-step/start', async (c) => {
  const no = await proven(c, { password: true });
  if (no) return no;
  const u = c.get('user');
  const secret = await startSetup(c.get('app'), u.id);
  return c.json({ secret, uri: otpauthUri(u.email, secret) });
});

/** Set-up, step 2: the app's first code. */
twoStepRoutes.post('/me/two-step/confirm', async (c) => {
  const app = c.get('app');
  const u = c.get('user');
  if (!(await rateLimitAllow(app, `prove:${u.id}`, 8, 900))) return c.json({ error: 'Too many tries. Wait 15 minutes.' }, 429);
  const p = Proof.safeParse(await c.req.json().catch(() => ({})));
  const r = await finishSetup(app, u.id, p.success ? p.data.code : '');
  if (r === 'expired') return c.json({ error: 'The set-up took too long. Start again.' }, 409);
  if (r === 'wrong') return c.json({ error: "That code does not match. Check that the phone's time is set automatically, then enter the newest code." }, 400);
  await app.db.run('DELETE FROM sessions WHERE user_id=? AND id_hash<>?', u.id, u.sessionHash);
  await app.db.run('DELETE FROM login_challenges WHERE user_id=?', u.id);
  await audit(app.db, u, 'auth.two_step_on', 'user', u.id, null);
  return c.json({ recovery_codes: r });
});

twoStepRoutes.post('/me/two-step/recovery-codes', async (c) => {
  const app = c.get('app');
  const u = c.get('user');
  if (!(await twoStepState(app.db, u.id)).on) return c.json({ error: 'Two-step login is off' }, 409);
  const no = await proven(c, { password: false });
  if (no) return no;
  const codes = await newRecoveryCodes(app, u.id);
  await audit(app.db, u, 'auth.recovery_codes_renewed', 'user', u.id, null);
  return c.json({ recovery_codes: codes });
});

twoStepRoutes.post('/me/two-step/off', async (c) => {
  const app = c.get('app');
  const u = c.get('user');
  if (await isRequired(app.db)) return c.json({ error: 'Two-step login is required for everyone. A super admin can change that under Users & audit.' }, 409);
  const no = await proven(c, { password: true });
  if (no) return no;
  await turnOff(app.db, u.id);
  await audit(app.db, u, 'auth.two_step_off', 'user', u.id, null);
  return c.json({ ok: true });
});

twoStepRoutes.put('/two-step/required', async (c) => {
  const app = c.get('app');
  const u = c.get('user');
  if (u.role !== 'super_admin') return c.json({ error: 'Requires super_admin role' }, 403);
  const p = z.object({ required: z.boolean() }).safeParse(await c.req.json().catch(() => ({})));
  if (!p.success) return c.json({ error: 'Invalid input' }, 400);
  if (p.data.required && !(await twoStepState(app.db, u.id)).on) return c.json({ error: 'Turn on two-step login for yourself first' }, 409);
  await setPrivateSetting(app.db, 'require_two_step', p.data.required ? '1' : null);
  await audit(app.db, u, 'auth.two_step_required', 'settings', null, { required: p.data.required });
  return c.json({ required: p.data.required });
});
