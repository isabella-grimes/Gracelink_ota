/**
 * Two-step login: a 6-digit code from an authenticator app (Google or Microsoft Authenticator, 1Password …)
 * after the password. Codes follow RFC 6238 (SHA-1, 6 digits, 30 seconds), which every such app supports.
 *
 * - The secret is encrypted at rest and leaves the server once, to the person setting up their own app.
 * - A code works once: the last step used is remembered, so a code seen over a shoulder is worthless.
 * - Ten recovery codes, each good for one login, cover a lost phone. Only keyed hashes are kept.
 */
import type { AppContext, Db } from './platform';
import { getPrivateSetting, now } from './repo';
import { decryptSecret, encryptSecret, sha256Hex, timingSafeEqual } from './security';

const STEP_SECONDS = 30;
/** Codes of the step before and after also count: phone clocks are a little off. */
const DRIFT = 1;
export const SETUP_MINUTES = 15;
export const RECOVERY_CODES = 10;

const BASE32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
/** Without 0/O and 1/I/L, which look alike on paper. */
const READABLE = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';

export function toBase32(bytes: Uint8Array): string {
  let bits = 0, value = 0, out = '';
  for (const b of bytes) {
    value = (value << 8) | b; bits += 8;
    while (bits >= 5) { bits -= 5; out += BASE32[(value >>> bits) & 31]; }
    value &= (1 << bits) - 1;
  }
  return bits ? out + BASE32[(value << (5 - bits)) & 31] : out;
}

export function fromBase32(s: string): Uint8Array {
  const out: number[] = [];
  let bits = 0, value = 0;
  for (const ch of s) {
    const v = BASE32.indexOf(ch);
    if (v < 0) throw new Error('Not base32');
    value = (value << 5) | v; bits += 5;
    if (bits >= 8) { bits -= 8; out.push((value >>> bits) & 255); }
    value &= (1 << bits) - 1;
  }
  return new Uint8Array(out);
}

export const stepAt = (ms: number) => Math.floor(ms / 1000 / STEP_SECONDS);

/** The 6-digit code of one 30-second step (RFC 4226 / 6238). */
export async function codeAt(secret: string, step: number): Promise<string> {
  const key = await crypto.subtle.importKey('raw', fromBase32(secret) as BufferSource, { name: 'HMAC', hash: 'SHA-1' }, false, ['sign']);
  const counter = new DataView(new ArrayBuffer(8));
  counter.setUint32(0, Math.floor(step / 2 ** 32));
  counter.setUint32(4, step >>> 0);
  const mac = new Uint8Array(await crypto.subtle.sign('HMAC', key, counter.buffer));
  const at = mac[19] & 15;
  const n = ((mac[at] & 127) << 24) | (mac[at + 1] << 16) | (mac[at + 2] << 8) | mac[at + 3];
  return String(n % 1_000_000).padStart(6, '0');
}

/** The step a code belongs to, or null. Every candidate is computed, so the time taken says nothing. */
export async function matchStep(secret: string, code: string, ms: number): Promise<number | null> {
  let hit: number | null = null;
  for (let d = -DRIFT; d <= DRIFT; d++) if (timingSafeEqual(await codeAt(secret, stepAt(ms) + d), code)) hit = stepAt(ms) + d;
  return hit;
}

/** What the QR code holds. The apps show "GraceLink Admin" and the email. */
export const otpauthUri = (email: string, secret: string) =>
  `otpauth://totp/${encodeURIComponent('GraceLink Admin')}:${encodeURIComponent(email)}?secret=${secret}&issuer=${encodeURIComponent('GraceLink Admin')}&algorithm=SHA1&digits=6&period=${STEP_SECONDS}`;

const aad = (userId: string) => `2fa:${userId}`;

export async function startSetup(app: AppContext, userId: string): Promise<string> {
  const secret = toBase32(crypto.getRandomValues(new Uint8Array(20)));
  await app.db.run('UPDATE users SET totp_pending=?, totp_pending_at=? WHERE id=?', await encryptSecret(secret, app.env.ENCRYPTION_KEY, aad(userId)), now(), userId);
  return secret;
}

/** The first code from the new app: switches two-step login on (or over to the new phone). */
export async function finishSetup(app: AppContext, userId: string, code: string): Promise<string[] | 'expired' | 'wrong'> {
  const u = await app.db.first<{ totp_pending: string | null; totp_pending_at: number | null }>('SELECT totp_pending, totp_pending_at FROM users WHERE id=?', userId);
  if (!u?.totp_pending || (u.totp_pending_at ?? 0) < now() - SETUP_MINUTES * 60_000) return 'expired';
  const step = await matchStep(await decryptSecret(u.totp_pending, app.env.ENCRYPTION_KEY, aad(userId)), clean(code), now());
  if (step === null) return 'wrong';
  const done = await app.db.run('UPDATE users SET totp_enc=totp_pending, totp_on_at=?, totp_last_step=?, totp_pending=NULL, totp_pending_at=NULL WHERE id=? AND totp_pending=?', now(), step, userId, u.totp_pending);
  return done.changes === 1 ? newRecoveryCodes(app, userId) : 'expired';
}

async function recoveryHash(app: AppContext, userId: string, code: string): Promise<string> {
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(app.env.ENCRYPTION_KEY), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const mac = new Uint8Array(await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(`recovery:${userId}:${code}`)));
  return [...mac].map((b) => b.toString(16).padStart(2, '0')).join('');
}

/** Ten new codes; the old ones stop working. Shown once, never stored. */
export async function newRecoveryCodes(app: AppContext, userId: string): Promise<string[]> {
  const codes = Array.from({ length: RECOVERY_CODES }, () => readable(10));
  await app.db.batch([
    { sql: 'DELETE FROM recovery_codes WHERE user_id=?', params: [userId] },
    ...(await Promise.all(codes.map(async (c) => ({ sql: 'INSERT INTO recovery_codes(user_id,code_hash) VALUES(?,?)', params: [userId, await recoveryHash(app, userId, c)] })))),
  ]);
  return codes.map((c) => `${c.slice(0, 5)}-${c.slice(5)}`);
}

function readable(length: number): string {
  let out = '';
  while (out.length < length) {
    for (const b of crypto.getRandomValues(new Uint8Array(length * 2))) if (b < 256 - (256 % READABLE.length) && out.length < length) out += READABLE[b % READABLE.length];
  }
  return out;
}

const clean = (code: string) => code.replace(/[\s-]/g, '').toUpperCase();

/** Checks an app code or a recovery code and uses it up. Two requests with the same code: only one gets in. */
export async function useCode(app: AppContext, user: { id: string; totp_enc: string | null }, code: string): Promise<'app' | 'recovery' | null> {
  const c = clean(code);
  if (!user.totp_enc) return null;
  if (/^\d{6}$/.test(c)) {
    const step = await matchStep(await decryptSecret(user.totp_enc, app.env.ENCRYPTION_KEY, aad(user.id)), c, now());
    if (step === null) return null;
    const r = await app.db.run('UPDATE users SET totp_last_step=? WHERE id=? AND totp_enc=? AND COALESCE(totp_last_step,0)<?', step, user.id, user.totp_enc, step);
    return r.changes === 1 ? 'app' : null;
  }
  if (c.length !== 10) return null;
  const r = await app.db.run('UPDATE recovery_codes SET used_at=? WHERE user_id=? AND code_hash=? AND used_at IS NULL', now(), user.id, await recoveryHash(app, user.id, c));
  return r.changes === 1 ? 'recovery' : null;
}

/** Everything about two-step login of one person goes; their next login needs the password only. */
export async function turnOff(db: Db, userId: string) {
  await db.batch([
    { sql: 'UPDATE users SET totp_enc=NULL, totp_on_at=NULL, totp_last_step=NULL, totp_pending=NULL, totp_pending_at=NULL WHERE id=?', params: [userId] },
    { sql: 'DELETE FROM recovery_codes WHERE user_id=?', params: [userId] },
    { sql: 'DELETE FROM login_challenges WHERE user_id=?', params: [userId] },
  ]);
}

/** Admin → Users: everyone has to use two-step login. */
export const isRequired = async (db: Db) => (await getPrivateSetting(db, 'require_two_step')) === '1';

export async function twoStepState(db: Db, userId: string) {
  const u = await db.first<{ on_at: number | null }>('SELECT totp_on_at AS on_at FROM users WHERE id=? AND totp_enc IS NOT NULL', userId);
  const left = u ? (await db.first<{ n: number }>('SELECT COUNT(*) AS n FROM recovery_codes WHERE user_id=? AND used_at IS NULL', userId))?.n ?? 0 : 0;
  return { on: !!u, on_at: u?.on_at ?? null, recovery_left: left, required: await isRequired(db) };
}

// ---------------- between password and code ----------------

export const CHALLENGE_SECONDS = 5 * 60;

export async function openChallenge(db: Db, userId: string, token: string) {
  await db.run('INSERT INTO login_challenges(id_hash,user_id,expires_at) VALUES(?,?,?)', await sha256Hex(token), userId, now() + CHALLENGE_SECONDS * 1000);
}

/**
 * Counts a try before the code is looked at, so many requests at once cannot get more tries than five.
 * False while the account is locked.
 */
export async function takeTry(db: Db, userId: string): Promise<boolean> {
  const t = now();
  const r = await db.run('UPDATE users SET locked_until=CASE WHEN failed_logins>=4 THEN ? ELSE NULL END, failed_logins=failed_logins+1 WHERE id=? AND (locked_until IS NULL OR locked_until<=?)', t + 15 * 60_000, userId, t);
  return r.changes === 1;
}
