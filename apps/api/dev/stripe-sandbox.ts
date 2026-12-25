import { randomUUID } from 'node:crypto';
import type { AppContext } from '../src/platform';
import { stripe } from '../src/stripe';

/** Explicit test-only exercise. The Stripe client also enforces test keys on every call. */
export async function checkTestPayment(app: AppContext, exercise: boolean): Promise<string> {
  const balance = await stripe(app, 'GET', '/v1/balance', {}, undefined, true);
  if (balance?.livemode !== false) return 'BLOCKED unverified payment mode';
  if (!exercise) return 'PASS test account read';
  const run = 'gracelink-sandbox-' + randomUUID();
  const post = (path: string, params: Record<string, unknown>, step: string) =>
    stripe(app, 'POST', '/v1/' + path, params, run + '-' + step, true);
  const auth = await post('payment_intents', {
    amount: 100, currency: 'gbp', confirm: true, capture_method: 'manual',
    payment_method_types: ['card'], payment_method: 'pm_card_visa', metadata: { check: run },
  }, 'authorize');
  if (auth?.livemode !== false || !/^pi_[A-Za-z0-9]+$/.test(auth.id) ||
      auth.status !== 'requires_capture' || auth.amount_capturable !== 100 || auth.currency !== 'gbp') {
    return 'FAILED unexpected test authorization';
  }
  const captured = await post('payment_intents/' + auth.id + '/capture', {}, 'capture');
  if (captured?.livemode !== false || captured.id !== auth.id || captured.status !== 'succeeded' ||
      captured.amount_received !== 100 || captured.currency !== 'gbp') return 'FAILED unexpected test capture';
  const refund = await post('refunds', { payment_intent: auth.id, amount: 100 }, 'refund');
  if (refund?.payment_intent !== auth.id || refund.status !== 'succeeded' ||
      refund.amount !== 100 || refund.currency !== 'gbp') return 'INCONCLUSIVE verify test refund in Stripe';
  return 'PASS test authorization, capture and full refund';
}
