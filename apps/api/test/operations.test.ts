import { expect, it, vi } from 'vitest';
import { NodeDb } from '../dev/node-db';
import { smtpBinding } from '../server/mail';
import { checkOperations } from '../src/operations';
import { checkoutAttempt } from '../src/checkout-attempt';
import { MemoryCache, type AppContext, type Env } from '../src/platform';

function context(): AppContext {
  return { db: new NodeDb(), cache: new MemoryCache(), isDev: false, defer: () => {},
    env: { ENCRYPTION_KEY: Buffer.alloc(32, 8).toString('base64'), OPS_EMAIL: 'ops@example.org',
      EMAIL_FROM: 'test@example.org', EMAIL: { send: vi.fn() } } as unknown as Env };
}

it('ignores absent SMTP settings and rejects incomplete credentials', () => {
  expect(smtpBinding({})).toBeUndefined();
  expect(() => smtpBinding({ SMTP_HOST: 'example.org', EMAIL_FROM: 'test@example.org', SMTP_USER: 'test' })).toThrow();
});

it('does not alert on a healthy server', async () => {
  const app = context();
  await checkOperations(app);
  expect(app.env.EMAIL?.send).not.toHaveBeenCalled();
});

it('reserves a checkout before calling the supplier and blocks uncertain retries', async () => {
  const app = context();
  const create = vi.fn(async () => { throw new Error('offline'); });
  const attempt = () => checkoutAttempt(app, 'b'.repeat(48), { s: 'demo' }, create);
  await expect(attempt()).rejects.toThrow('offline');
  await expect(attempt()).rejects.toMatchObject({ code: 'processing' });
  expect(create).toHaveBeenCalledTimes(1);
});
