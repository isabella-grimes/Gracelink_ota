import { sha256Hex } from '@gracelink/core';
import { CheckoutError } from './booking';
import type { AppContext } from './platform';
import { now } from './repo';
import { encryptSecret, decryptSecret } from './security';

/** How long one attempt may work before another press may take over (its server was probably restarted). */
const WORKING_MS = 3 * 60_000;
/** How long an answer can be given again: as long as a payment page lasts. */
const ANSWER_MS = 31 * 60_000;

/** The booking of an earlier answer can still be paid, or was paid. A refused, closed or run-out one needs a new start. */
export async function stillUsable(app: AppContext, ref: string): Promise<boolean> {
  const b = await app.db.first<{ status: string; expires_at: number }>('SELECT status, expires_at FROM bookings WHERE ref=?', ref);
  if (!b || ['failed', 'expired', 'cancelled'].includes(b.status)) return false;
  return b.status !== 'awaiting_payment' || b.expires_at > now();
}

/**
 * Pressing the button twice, or again after a lost answer, returns the same booking instead of making a second one.
 * Nothing is charged while a checkout is started, so an attempt that failed never blocks the next press.
 */
export async function checkoutAttempt<T extends { ref: string }>(app: AppContext, key: string | undefined, request: unknown, create: () => Promise<T>): Promise<T> {
  if (!key) return create(); // existing API clients
  if (!/^[a-zA-Z0-9_-]{32,96}$/.test(key)) throw new CheckoutError('Invalid checkout key');
  const id = await sha256Hex(key);
  const hash = await sha256Hex(key + JSON.stringify(request));
  const aad = 'checkout:' + id;
  const working = () => new CheckoutError('Checkout is still processing. Please try again shortly.', 503, 'processing');
  const t = now();
  let lease = t + WORKING_MS;
  // a free key, or one whose time has passed
  const reserved = await app.db.run(`INSERT INTO checkout_attempts(key_hash,request_hash,expires_at) VALUES(?,?,?)
    ON CONFLICT(key_hash) DO UPDATE SET request_hash=excluded.request_hash, response_enc=NULL, expires_at=excluded.expires_at WHERE checkout_attempts.expires_at<=?`, id, hash, lease, t);
  if (!reserved.changes) {
    const row = await app.db.first<{ request_hash: string; response_enc: string | null }>('SELECT request_hash,response_enc FROM checkout_attempts WHERE key_hash=?', id);
    if (!row) throw working(); // the other attempt has just failed
    if (row.request_hash !== hash) throw new CheckoutError('Please restart checkout.', 409, 'attempt_changed');
    if (!row.response_enc) throw working();
    const earlier = JSON.parse(await decryptSecret(row.response_enc, app.env.ENCRYPTION_KEY, aad)) as T;
    if (await stillUsable(app, earlier.ref)) return earlier;
    lease = now() + WORKING_MS;
    const mine = await app.db.run('UPDATE checkout_attempts SET response_enc=NULL, expires_at=? WHERE key_hash=? AND response_enc=?', lease, id, row.response_enc);
    if (!mine.changes) throw working();
  }
  // the lease tells this attempt from one that took over
  let result: T;
  try {
    result = await create();
  } catch (e) {
    await app.db.run('DELETE FROM checkout_attempts WHERE key_hash=? AND expires_at=? AND response_enc IS NULL', id, lease);
    throw e;
  }
  const encrypted = await encryptSecret(JSON.stringify(result), app.env.ENCRYPTION_KEY, aad);
  await app.db.run('UPDATE checkout_attempts SET response_enc=?, expires_at=? WHERE key_hash=? AND expires_at=? AND response_enc IS NULL', encrypted, now() + ANSWER_MS, id, lease);
  return result;
}
