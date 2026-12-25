/**
 * Stripe (card payments for direct sales), called over its REST API with fetch.
 * Customers pay on Stripe Checkout, so card details never touch GraceLink's servers.
 * Payments are authorised first (capture_method=manual) and captured only once the airline
 * has issued the ticket; if booking fails the authorisation is released and nothing is charged.
 * Every POST carries an Idempotency-Key, so a retried call never charges or refunds twice.
 * Keys are stored encrypted (Admin → Payments) and request bodies are not logged (they hold customer emails).
 */
import { safeFetch, stripeForm, type SafeResponse } from '@gracelink/core';
import type { AppContext } from './platform';
import { appSecretHints, getAppSecret } from './app-secrets';
import { allowPrivate, writeProviderLogs } from './search';
import { getPrivateSetting } from './repo';

export const STRIPE_API = 'https://api.stripe.com';
/** Pinned API version, so field names cannot change under us. */
export const STRIPE_VERSION = '2024-06-20';
export const STRIPE_SECRETS = { secretKey: 'stripe_secret_key', webhookSecret: 'stripe_webhook_secret' } as const;

/** Stripe answered with an error: the request was not carried out. */
export class StripeError extends Error {
  constructor(message: string, public status: number, public code?: string) { super(message); }
}
/** No answer (timeout, network, 5xx): the outcome is unknown. */
export class StripeUnknownError extends Error {}

export async function stripeStatus(app: AppContext): Promise<{ secretKey: string | null; webhookSecret: string | null; mode: 'test' | 'live' | null; fullAccess: boolean; ready: boolean }> {
  const h = await appSecretHints(app.db, [STRIPE_SECRETS.secretKey, STRIPE_SECRETS.webhookSecret]);
  const mode = (await getPrivateSetting(app.db, 'stripe_mode')) as 'test' | 'live' | null;
  const kind = await getPrivateSetting(app.db, 'stripe_key_kind');
  const secretKey = h[STRIPE_SECRETS.secretKey], webhookSecret = h[STRIPE_SECRETS.webhookSecret];
  return { secretKey, webhookSecret, mode: secretKey ? mode : null, fullAccess: !!secretKey && kind === 'full', ready: !!secretKey && !!webhookSecret };
}

/** Stripe secret keys start sk_test_ / sk_live_ (restricted keys rk_test_ / rk_live_). */
export function stripeKeyMode(key: string): 'test' | 'live' | null {
  const m = /^(?:sk|rk)_(test|live)_[A-Za-z0-9]{10,}$/.exec(key.trim());
  return m ? (m[1] as 'test' | 'live') : null;
}

function base(app: AppContext): string {
  return app.isDev && app.env.DEV_STRIPE_BASE ? app.env.DEV_STRIPE_BASE.replace(/\/$/, '') : STRIPE_API;
}

export async function stripe<T = any>(app: AppContext, method: 'GET' | 'POST', path: string, params: Record<string, any> = {}, idempotencyKey?: string, testMode?: boolean): Promise<T> {
  const key = await getAppSecret(app, STRIPE_SECRETS.secretKey);
  if (!key) throw new StripeError('Card payments are not set up (Admin → Payments)', 0, 'not_configured');
  if (testMode !== undefined && stripeKeyMode(key) !== (testMode ? 'test' : 'live')) {
    throw new StripeError('Payment and supplier environments differ', 0, 'environment_mismatch');
  }
  const qs = stripeForm(params);
  const url = base(app) + path + (method === 'GET' && qs ? `?${qs}` : '');
  const headers: Record<string, string> = { authorization: `Bearer ${key}`, 'stripe-version': STRIPE_VERSION, accept: 'application/json' };
  if (method === 'POST') headers['content-type'] = 'application/x-www-form-urlencoded';
  if (idempotencyKey) headers['idempotency-key'] = idempotencyKey;
  const started = Date.now();
  let res: SafeResponse | undefined;
  let error: string | undefined;
  try {
    // GETs and idempotent POSTs are safe to retry once
    res = await safeFetch({ url, method, headers, body: method === 'POST' ? qs : undefined }, { timeoutMs: 20000, maxBytes: 1_000_000, retries: method === 'GET' || idempotencyKey ? 1 : 0, maxRedirects: 0, allowPrivate: allowPrivate(app) });
  } catch (e) {
    error = (e as Error).message;
    throw new StripeUnknownError(`Stripe did not answer: ${error}`);
  } finally {
    app.defer(writeProviderLogs(app, null, [{
      connector_id: 'stripe', label: `${method} ${path.replace(/\/(pi|cs|re|ch)_[A-Za-z0-9_]+/g, '/$1_…')}`, method, url: url.replace(/\?.*$/, ''),
      requestHeaders: { 'stripe-version': STRIPE_VERSION, ...(idempotencyKey ? { 'idempotency-key': idempotencyKey } : {}) },
      status: res?.status, ms: res?.ms ?? Date.now() - started, bytes: res?.bytes, error,
    }], false));
  }
  let body: any = null;
  try { body = JSON.parse(res.text); } catch { /* not JSON */ }
  if (res.status >= 500 || res.status === 429) throw new StripeUnknownError(`Stripe HTTP ${res.status}`);
  if (res.status >= 400) throw new StripeError(String(body?.error?.message || `Stripe HTTP ${res.status}`).slice(0, 300), res.status, body?.error?.code || body?.error?.type);
  return body as T;
}

/** What a limited (rk_) key needs, in the Stripe dashboard's words. */
export const STRIPE_PERMISSIONS = ['Checkout Sessions: Write', 'PaymentIntents: Write', 'Charges and Refunds: Write', 'Balance: Read'];

/**
 * Check the saved key. The write checks are requests Stripe can only refuse (they name a payment that
 * does not exist), so nothing is created, charged or refunded: 403 means the permission is missing.
 */
export async function testStripeKey(app: AppContext): Promise<{ livemode: boolean; currencies: string[]; missing: string[] }> {
  const none = 'pi_gracelink_permission_check';
  const denied = async (method: 'GET' | 'POST', path: string, params: Record<string, any> = {}) => {
    try { await stripe(app, method, path, params); return false; }
    catch (e) {
      if (!(e instanceof StripeError) || e.status === 401) throw e;
      return e.status === 403;
    }
  };
  let bal: { available?: { currency: string }[]; livemode?: boolean } | null = null;
  try { bal = await stripe(app, 'GET', '/v1/balance'); }
  catch (e) { if (!(e instanceof StripeError) || e.status !== 403) throw e; }
  const [sessions, intents, refunds] = await Promise.all([
    denied('POST', '/v1/checkout/sessions', { mode: 'gracelink_permission_check' }),
    denied('POST', `/v1/payment_intents/${none}/cancel`),
    denied('POST', '/v1/refunds', { payment_intent: none }),
  ]);
  const missing = STRIPE_PERMISSIONS.filter((_, i) => [sessions, intents, refunds, !bal][i]);
  const livemode = bal ? !!bal.livemode : (await getPrivateSetting(app.db, 'stripe_mode')) === 'live';
  return { livemode, currencies: (bal?.available || []).map((a) => a.currency.toUpperCase()), missing };
}

export interface CheckoutSession { id: string; url: string | null; status: 'open' | 'complete' | 'expired'; payment_status: string; payment_intent: string | null; expires_at: number }
export interface PaymentIntent { id: string; status: string; amount: number; amount_capturable: number; amount_received: number; currency: string; latest_charge: any }

/** The fee Stripe kept for a captured payment, in the currency of the Stripe balance. */
export function stripeFee(pi: PaymentIntent): { amount: number; currency: string } | null {
  const bt = pi?.latest_charge?.balance_transaction;
  if (!bt || typeof bt !== 'object' || typeof bt.fee !== 'number') return null;
  return { amount: bt.fee, currency: String(bt.currency || '').toUpperCase() };
}
