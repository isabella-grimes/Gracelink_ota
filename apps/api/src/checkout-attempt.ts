import { sha256Hex } from '@gracelink/core';
import { CheckoutError } from './booking';
import type { AppContext } from './platform';
import { now } from './repo';
import { encryptSecret, decryptSecret } from './security';

// A retry after a lost HTTP response must return the same reference and access token.
// Reserve before supplier calls. Keep uncertain outcomes locked until expiry.
export async function checkoutAttempt<T>(app: AppContext, key: string | undefined, request: unknown, create: () => Promise<T>): Promise<T> {
  if (!key) return create(); // existing API clients
  if (!/^[a-zA-Z0-9_-]{32,96}$/.test(key)) throw new CheckoutError('Invalid checkout key');
  const id = await sha256Hex(key);
  const hash = await sha256Hex(key + JSON.stringify(request));
  const aad = 'checkout:' + id;
  const reserved = await app.db.run('INSERT OR IGNORE INTO checkout_attempts(key_hash,request_hash,expires_at) VALUES(?,?,?)', id, hash, now() + 31 * 60_000);
  if (!reserved.changes) {
    const row = await app.db.first<{ request_hash: string; response_enc: string | null; expires_at: number }>(
      'SELECT request_hash,response_enc,expires_at FROM checkout_attempts WHERE key_hash=?', id);
    if (!row || row.request_hash !== hash || row.expires_at <= now()) throw new CheckoutError('Please restart checkout.', 409, 'attempt_changed');
    if (!row.response_enc) throw new CheckoutError('Checkout is still processing. Please try again shortly.', 503, 'processing');
    return JSON.parse(await decryptSecret(row.response_enc, app.env.ENCRYPTION_KEY, aad));
  }
  let result: T;
  try {
    result = await create();
  } catch (e) {
    if (e instanceof CheckoutError && e.status < 500) await app.db.run('DELETE FROM checkout_attempts WHERE key_hash=?', id);
    throw e;
  }
  const encrypted = await encryptSecret(JSON.stringify(result), app.env.ENCRYPTION_KEY, aad);
  await app.db.run('UPDATE checkout_attempts SET response_enc=? WHERE key_hash=?', encrypted, id);
  return result;
}
