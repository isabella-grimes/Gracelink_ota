import { describe, expect, it, vi } from 'vitest';
import { NodeDb } from '../dev/node-db';
import { smtpBinding } from '../server/mail';
import { checkOperations } from '../src/operations';
import { CheckoutError } from '../src/booking';
import { checkoutAttempt } from '../src/checkout-attempt';
import { MemoryCache, type AppContext, type Env } from '../src/platform';

function context(): AppContext {
  return { db: new NodeDb(), cache: new MemoryCache(), isDev: false, defer: () => {},
    env: { ENCRYPTION_KEY: Buffer.alloc(32, 8).toString('base64'), OPS_EMAIL: 'ops@example.org',
      EMAIL_FROM: 'test@example.org', EMAIL: { send: vi.fn() } } as unknown as Env };
}

it('switches emails off, with a message, when the SMTP settings are missing or incomplete', () => {
  const log = vi.spyOn(console, 'error').mockImplementation(() => {});
  expect(smtpBinding({})).toBeUndefined();
  expect(log).not.toHaveBeenCalled();
  for (const vars of [{ EMAIL_FROM: 'test@example.org', SMTP_USER: 'test' }, { SMTP_USER: 'a', SMTP_PASSWORD: 'b' }, { EMAIL_FROM: 'test@example.org', SMTP_PORT: 'x' }]) {
    expect(smtpBinding({ SMTP_HOST: 'example.org', ...vars })).toBeUndefined();
  }
  expect(log).toHaveBeenCalledTimes(3);
  expect(smtpBinding({ SMTP_HOST: 'example.org', EMAIL_FROM: 'test@example.org', SMTP_USER: 'a', SMTP_PASSWORD: 'b' })).toBeDefined();
  log.mockRestore();
});

it('does not alert on a healthy server', async () => {
  const app = context();
  await checkOperations(app);
  expect(app.env.EMAIL?.send).not.toHaveBeenCalled();
});

const booking = (app: AppContext, ref: string, status = 'awaiting_payment', expires = Date.now() + 60_000) => app.db.run(
  `INSERT INTO bookings(id,ref,status,category,connector_id,supplier,search_id,offer_id,supplier_offer_id,offer,summary,passenger_count,lead_name,email,phone,currency,sell_minor,supplier_minor,supplier_currency,markup_minor,vat_minor,access_hash,expires_at,created_at,updated_at)
   VALUES(?,?,?,'flights','c','duffel','s','o','x','{}','Trip',1,'A B','a@example.org','1','GBP',1,1,'GBP',0,0,'h',?,?,?)`, 'bk' + ref, ref, status, expires, Date.now(), Date.now());

describe('starting a checkout', () => {
  const KEY = 'b'.repeat(48), form = { s: 'demo' };
  it('runs once for two presses at the same time, and gives the same answer afterwards', async () => {
    const app = context(); await booking(app, 'ONE');
    let done = (_: { ref: string }) => {};
    const create = vi.fn(() => new Promise<{ ref: string }>((r) => { done = r; }));
    const first = checkoutAttempt(app, KEY, form, create);
    await vi.waitFor(() => expect(create).toHaveBeenCalled());
    await expect(checkoutAttempt(app, KEY, form, create)).rejects.toMatchObject({ code: 'processing' });
    done({ ref: 'ONE' });
    expect(await first).toEqual({ ref: 'ONE' });
    expect(await checkoutAttempt(app, KEY, form, create)).toEqual({ ref: 'ONE' });
    expect(create).toHaveBeenCalledTimes(1);
    await expect(checkoutAttempt(app, KEY, { s: 'other' }, create)).rejects.toMatchObject({ code: 'attempt_changed' });
  });
  it('can be tried again at once after any failure', async () => {
    const app = context(); await booking(app, 'TWO');
    const create = vi.fn(async () => ({ ref: 'TWO' })).mockRejectedValueOnce(new Error('offline')).mockRejectedValueOnce(new CheckoutError('later', 503, 'supplier_unavailable'));
    await expect(checkoutAttempt(app, KEY, form, create)).rejects.toThrow('offline');
    await expect(checkoutAttempt(app, KEY, form, create)).rejects.toMatchObject({ code: 'supplier_unavailable' });
    expect(await checkoutAttempt(app, KEY, form, create)).toEqual({ ref: 'TWO' });
  });
  it('starts a new booking when the earlier one was refused or ran out, but not when it was paid', async () => {
    const app = context();
    for (const [ref, status, expires] of [['OLD1', 'failed'], ['OLD2', 'expired'], ['OLD3', 'awaiting_payment', Date.now() - 1], ['PAID', 'confirmed', Date.now() - 1]] as const) await booking(app, ref, status, expires);
    const create = vi.fn();
    for (const ref of ['OLD1', 'OLD2', 'OLD3', 'PAID']) create.mockResolvedValueOnce({ ref });
    for (const ref of ['OLD1', 'OLD2', 'OLD3', 'PAID', 'PAID']) expect(await checkoutAttempt(app, KEY, form, create)).toEqual({ ref });
    expect(create).toHaveBeenCalledTimes(4);
  });
  it('is taken over when the server stopped half way', async () => {
    const app = context(); await booking(app, 'NEW');
    void checkoutAttempt(app, KEY, form, () => new Promise<{ ref: string }>(() => {}));
    await vi.waitFor(async () => expect(await app.db.first('SELECT 1 FROM checkout_attempts')).toBeTruthy());
    await app.db.run('UPDATE checkout_attempts SET expires_at=?', Date.now() - 1);
    expect(await checkoutAttempt(app, KEY, form, async () => ({ ref: 'NEW' }))).toEqual({ ref: 'NEW' });
  });
});

it('reports an email that cannot be delivered once, with the booking', async () => {
  const log = vi.spyOn(console, 'error').mockImplementation(() => {});
  const app = context(), send = app.env.EMAIL!.send as ReturnType<typeof vi.fn>;
  await booking(app, 'GLMAIL', 'confirmed');
  const stuck = () => app.db.run("INSERT INTO mail_retries(booking_id,kind,attempts,due_at) VALUES('bkGLMAIL','confirmed',4,0)");
  await stuck();
  send.mockRejectedValueOnce(new Error('offline'));
  await expect(checkOperations(app)).rejects.toThrow('offline'); // not reported yet: kept for the next hour
  await app.db.run('DELETE FROM rate_counters'); (app as any).cache = new MemoryCache();
  await checkOperations(app);
  expect(send.mock.calls[1][0].text).toContain('GLMAIL');
  await app.db.run('DELETE FROM rate_counters'); (app as any).cache = new MemoryCache();
  await checkOperations(app);
  expect(send).toHaveBeenCalledTimes(2);
  log.mockRestore();
});
