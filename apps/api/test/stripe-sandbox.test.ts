import { afterEach, expect, it, vi } from 'vitest';
import { checkTestPayment } from '../dev/stripe-sandbox';
import { stripe } from '../src/stripe';
import type { AppContext } from '../src/platform';

vi.mock('../src/stripe', () => ({ stripe: vi.fn() }));
const request = vi.mocked(stripe);
const app = {} as AppContext;
afterEach(() => request.mockReset());

it('uses read-only mode by default and stops before writing when test mode cannot be confirmed', async () => {
  request.mockResolvedValueOnce({ livemode: false }).mockResolvedValueOnce({ livemode: true }).mockResolvedValueOnce({});
  expect(await checkTestPayment(app, false)).toContain('PASS');
  expect(await checkTestPayment(app, true)).toContain('BLOCKED');
  expect(await checkTestPayment(app, true)).toContain('BLOCKED');
  expect(request.mock.calls.map(c => c[1])).toEqual(['GET', 'GET', 'GET']);
});

it('only captures and refunds the test intent from this run', async () => {
  const intent = { livemode: false, currency: 'gbp', id: 'pi_example' };
  request.mockResolvedValueOnce({ livemode: false })
    .mockResolvedValueOnce({ ...intent, status: 'requires_capture', amount_capturable: 100 })
    .mockResolvedValueOnce({ ...intent, status: 'succeeded', amount_received: 100 })
    .mockResolvedValueOnce({ payment_intent: intent.id, status: 'succeeded', amount: 100, currency: 'gbp' });
  expect(await checkTestPayment(app, true)).toContain('PASS');
  const calls = request.mock.calls;
  expect(calls.every(c => c[5] === true)).toBe(true);
  expect(calls[1][3]).toMatchObject({ payment_method: 'pm_card_visa', amount: 100, capture_method: 'manual' });
  expect(calls[2][2]).toBe('/v1/payment_intents/pi_example/capture');
  expect(calls[3][3]).toEqual({ payment_intent: intent.id, amount: 100 });
  expect(new Set(calls.slice(1).map(c => c[4])).size).toBe(3);
});

it('stops before capture when the approved amount differs', async () => {
  request.mockResolvedValueOnce({ livemode: false }).mockResolvedValueOnce({
    livemode: false, id: 'pi_example', currency: 'gbp', status: 'requires_capture', amount_capturable: 200,
  });
  expect(await checkTestPayment(app, true)).toContain('FAILED');
  expect(request).toHaveBeenCalledTimes(2);
});
