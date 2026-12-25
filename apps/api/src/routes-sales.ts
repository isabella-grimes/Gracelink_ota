/**
 * Admin: direct selling. Bookings (and the actions staff take on them), payments setup, selling
 * setup, invoices, accounting (chart of accounts, journal, reports) and sales reports.
 * Mounted inside adminRoutes, so the session, CSRF and origin checks already ran.
 */
import { Hono, type Context, type Next } from 'hono';
import * as z from 'zod';
import {
  fromMinor, isPrivateAnswer, journalCsv, profitAndLoss, renderInvoiceHtml, SellSetupSchema, SUPPLIER_CATALOG, toMinor, trialBalance, vatReport,
  type Account, type JournalEntry, type LedgerLine,
} from '@gracelink/core';
import type { AppContext } from './platform';
import { deleteAppSecret, setAppSecret } from './app-secrets';
import {
  advanceBooking, attachOrderAndCapture, bookingEvent, CheckoutError, completeHosted, confirmSupplierCancel, getBooking, hasConfirmation, loadInvoiceDoc, postJournal, publicBooking, quoteSupplierCancel,
  refundCustomer, resolveWithSupplier, refundedSoFar, releaseAuthorization, sendBookingEmail, syncSupplierOrder, type BookingRow, type StoredTour,
} from './booking';
import { loadOwnBooking } from './search';
import { bookingDisputes, moneyAlerts } from './disputes';
import { audit, listConnectors, now, setPrivateSetting } from './repo';
import type { InvoiceRow, SalesSummary } from './pdf/documents';
import { decryptSecret } from './security';
import { pdfDocs, sendPdf } from './pdf';
import { getSellSetup, saveSellSetup, supplierTakesCards } from './selling';
import { STRIPE_PERMISSIONS, STRIPE_SECRETS, stripeKeyMode, stripeStatus, testStripeKey } from './stripe';

type Role = 'super_admin' | 'manager' | 'viewer';
interface SessionUser { id: string; email: string; role: Role }
type HEnv = { Variables: { app: AppContext; user: SessionUser } };
const RANK: Record<Role, number> = { viewer: 1, manager: 2, super_admin: 3 };
const role = (min: Role) => async (c: Context<HEnv>, next: Next) => {
  if (RANK[c.get('user').role] < RANK[min]) return c.json({ error: `Requires ${min} role` }, 403);
  await next();
};
const issues = (e: z.ZodError) => e.issues.map((i) => `${i.path.join('.')}: ${i.message}`);
const param = (c: Context, k: string): string => c.req.param(k) ?? '';
const body = async (c: Context) => c.req.json().catch(() => ({}));
function fail(c: Context, e: unknown) {
  if (e instanceof CheckoutError) return c.json({ error: e.message, code: e.code }, e.status);
  console.error('sales admin error', e);
  return c.json({ error: (e as Error).message || 'Internal error' }, 500);
}

export const salesRoutes = new Hono<HEnv>();

const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
function range(c: Context, days = 30) {
  const to = day.safeParse(c.req.query('to')).success ? c.req.query('to')! : new Date().toISOString().slice(0, 10);
  const from = day.safeParse(c.req.query('from')).success ? c.req.query('from')! : new Date(Date.parse(to) - (days - 1) * 86400_000).toISOString().slice(0, 10);
  return { from, to, fromMs: Date.parse(from + 'T00:00:00Z'), toMs: Date.parse(to + 'T00:00:00Z') + 86400_000 };
}

// ---------------- payments (Stripe) ----------------

const STRIPE_EVENTS = [
  'checkout.session.completed', 'checkout.session.expired', 'checkout.session.async_payment_succeeded',
  'refund.created', 'refund.updated', 'refund.failed', 'charge.dispute.created', 'charge.dispute.updated', 'charge.dispute.closed',
];

function webhookUrl(app: AppContext, c: Context) {
  return `${(app.env.PUBLIC_SITE_URL || new URL(c.req.url).origin).replace(/\/$/, '')}/api/payments/stripe/webhook`;
}

salesRoutes.get('/payments', async (c) => {
  const app = c.get('app');
  return c.json({ stripe: await stripeStatus(app), webhookUrl: webhookUrl(app, c), permissions: STRIPE_PERMISSIONS, events: STRIPE_EVENTS });
});

salesRoutes.put('/payments/stripe', role('super_admin'), async (c) => {
  const app = c.get('app');
  const p = z.object({ secretKey: z.string().trim().max(300).optional(), webhookSecret: z.string().trim().max(300).optional() }).safeParse(await body(c));
  if (!p.success) return c.json({ error: 'Invalid input' }, 400);
  const user = c.get('user');
  if (p.data.secretKey) {
    const mode = stripeKeyMode(p.data.secretKey);
    if (!mode) return c.json({ error: 'That does not look like a Stripe secret key (rk_test_… or rk_live_…, or a full-access sk_… key)' }, 400);
    await setAppSecret(app, STRIPE_SECRETS.secretKey, p.data.secretKey, user.id);
    await setPrivateSetting(app.db, 'stripe_mode', mode);
    await setPrivateSetting(app.db, 'stripe_key_kind', p.data.secretKey.startsWith('sk_') ? 'full' : 'limited');
    await audit(app.db, user, 'payments.stripe_key_set', 'payments', 'stripe', { mode }, null);
  }
  if (p.data.webhookSecret) {
    if (!/^whsec_[A-Za-z0-9+/=_-]{10,}$/.test(p.data.webhookSecret)) return c.json({ error: 'The webhook signing secret starts with whsec_' }, 400);
    await setAppSecret(app, STRIPE_SECRETS.webhookSecret, p.data.webhookSecret, user.id);
    await audit(app.db, user, 'payments.stripe_webhook_secret_set', 'payments', 'stripe', null, null);
  }
  return c.json({ stripe: await stripeStatus(app) });
});

salesRoutes.delete('/payments/stripe/:name', role('super_admin'), async (c) => {
  const app = c.get('app');
  const name = param(c, 'name') === 'webhookSecret' ? STRIPE_SECRETS.webhookSecret : param(c, 'name') === 'secretKey' ? STRIPE_SECRETS.secretKey : null;
  if (!name) return c.json({ error: 'Unknown secret' }, 404);
  await deleteAppSecret(app.db, name);
  await audit(app.db, c.get('user'), 'payments.stripe_secret_deleted', 'payments', name, null, null);
  return c.json({ stripe: await stripeStatus(app) });
});

salesRoutes.post('/payments/stripe/test', role('manager'), async (c) => {
  const app = c.get('app');
  try {
    const t = await testStripeKey(app);
    return c.json({ ok: !t.missing.length, ...t, ...(t.missing.length ? { error: `The key works, but it is missing these permissions: ${t.missing.join(', ')}. Edit the key in Stripe, then test again.` } : {}) });
  } catch (e) { return c.json({ ok: false, error: (e as Error).message }); }
});

// ---------------- selling setup ----------------

salesRoutes.get('/selling', async (c) => {
  const app = c.get('app');
  const connectors = (await listConnectors(app.db)).filter((r) => r.kind === 'builtin');
  return c.json({
    setup: await getSellSetup(app.db),
    suppliers: SUPPLIER_CATALOG.map((s) => ({ ...s, connectors: connectors.filter((r) => (s.builtins ?? [s.id]).includes(r.builtin ?? '')).map((r) => ({ id: r.id, name: r.name, category: r.category, enabled: !!r.enabled, health: r.health_status, health_message: r.health_message })) })),
    stripe: await stripeStatus(app), supplierPay: await supplierTakesCards(app), whatsapp: !!(await loadOwnBooking(app)).whatsapp,
  });
});

salesRoutes.put('/selling', role('manager'), async (c) => {
  const app = c.get('app');
  const p = SellSetupSchema.safeParse(await body(c));
  if (!p.success) return c.json({ error: 'Invalid selling setup', issues: issues(p.error) }, 400);
  const ids = p.data.markupRules.map((r) => r.id);
  if (new Set(ids).size !== ids.length) return c.json({ error: 'Pricing rule ids must be unique' }, 400);
  if (p.data.vat.treatment !== 'none' && p.data.vat.showOnInvoice && !p.data.company.vatNumber.trim()) return c.json({ error: 'Add the company VAT registration number before showing VAT on invoices' }, 400);
  if (p.data.enabled && !(await stripeStatus(app)).ready && !(await supplierTakesCards(app))) return c.json({ error: 'Set up card payments (Admin → Payments), or let customers pay the supplier (Booking suppliers → LiteAPI or Viator), before switching online booking on' }, 400);
  await saveSellSetup(app.db, p.data);
  await audit(app.db, c.get('user'), 'selling.updated', 'settings', 'selling', { enabled: p.data.enabled, rules: p.data.markupRules.length, vat: p.data.vat.treatment }, null);
  return c.json({ setup: p.data });
});

// ---------------- bookings ----------------

const BOOKING_LIST_COLS = 'pay_mode, id, ref, status, category, supplier, test_mode, summary, lead_name, email, currency, sell_minor, supplier_minor, markup_minor, fee_minor, supplier_ref, error, created_at, confirmed_at';

salesRoutes.get('/bookings', async (c) => {
  const app = c.get('app');
  const r = range(c, 90);
  const where: string[] = ['created_at>=?', 'created_at<?', 'test_mode=?'];
  const params: unknown[] = [r.fromMs, r.toMs, reportMode(c)];
  const status = c.req.query('status');
  if (status && /^[a-z_]{3,30}$/.test(status)) { where.push('status=?'); params.push(status); }
  const q = (c.req.query('q') || '').trim().slice(0, 80);
  if (q) { where.push('(ref LIKE ? OR email LIKE ? OR lead_name LIKE ? OR supplier_ref LIKE ?)'); const like = `%${q.replace(/[%_]/g, '')}%`; params.push(like, like, like, like); }
  const page = Math.max(1, Math.min(1000, Number(c.req.query('page')) || 1));
  const rows = await app.db.all(`SELECT ${BOOKING_LIST_COLS} FROM bookings WHERE ${where.join(' AND ')} ORDER BY created_at DESC LIMIT 51 OFFSET ?`, ...params, (page - 1) * 50);
  const counts = await app.db.all<{ status: string; n: number }>("SELECT status, COUNT(*) AS n FROM bookings WHERE test_mode=? GROUP BY status", reportMode(c));
  return c.json({ bookings: rows.slice(0, 50), more: rows.length > 50, page, counts: Object.fromEntries(counts.map((x) => [x.status, x.n])), alerts: await moneyAlerts(app, reportMode(c)), range: { from: r.from, to: r.to } });
});

async function bookingDetail(app: AppContext, b: BookingRow, role: Role) {
  const [events, payments, invoices, journal, disputes] = await Promise.all([
    app.db.all('SELECT at, actor, type, message FROM booking_events WHERE booking_id=? ORDER BY id', b.id),
    app.db.all('SELECT id, kind, status, amount_minor, currency, provider_ref, fee_minor, reason, created_by, handled_at, created_at FROM payments WHERE booking_id=? ORDER BY created_at', b.id),
    app.db.all('SELECT id, number, kind, issued_on, total_minor, vat_minor, currency, voided_at FROM invoices WHERE booking_id=? ORDER BY created_at', b.id),
    app.db.all(`SELECT e.id, e.date, e.kind, e.memo, l.account, a.name AS account_name, l.debit, l.credit, l.currency FROM journal_entries e JOIN journal_lines l ON l.entry_id=e.id LEFT JOIN accounts a ON a.code=l.account WHERE e.booking_id=? ORDER BY e.created_at, l.line`, b.id),
    bookingDisputes(app, b.id),
  ]);
  let passengers: unknown[] = [];
  let tour: unknown = null;
  if (b.passengers_enc) {
    try {
      const stored = JSON.parse(await decryptSecret(b.passengers_enc, app.env.ENCRYPTION_KEY, `booking:${b.id}`)) as any[] | StoredTour;
      const list = Array.isArray(stored) ? stored : [];
      if (!Array.isArray(stored)) {
        passengers = [{ type: 'booker', name: `${stored.booker.given_name} ${stored.booker.family_name}` }];
        // passport, birth date, height and weight went to the tour operator; nobody here needs to read them
        const readable = (stored.answers ?? []).filter((a) => !isPrivateAnswer(a.question) && a.question !== 'AGEBAND');
        tour = { pax: stored.pax, language: stored.language ?? null, pickup: stored.pickup ?? null, ...(RANK[role] >= RANK.manager ? { answers: readable, hidden_answers: (stored.answers ?? []).filter((a) => isPrivateAnswer(a.question)).length } : {}) };
      } else
      // passport numbers are only ever shown masked; viewers see names only
      passengers = list.map((p) => ({
        type: p.type, name: `${String(p.title || '').toUpperCase()} ${p.given_name} ${p.family_name}`,
        ...(RANK[role] >= RANK.manager ? { born_on: p.born_on || null, gender: p.gender ?? null, nationality: p.nationality ?? null, passport: p.document ? { number: '••••' + String(p.document.number).slice(-4), country: p.document.issuing_country, expires_on: p.document.expires_on } : null } : {}),
      }));
    } catch { passengers = []; }
  }
  const { passengers_enc: _p, access_hash: _a, pay_session: _s, ...rest } = b;
  return {
    ...rest, offer: JSON.parse(b.offer), tickets: b.tickets ? JSON.parse(b.tickets) : [], conditions: b.conditions ? JSON.parse(b.conditions) : [],
    voucher: b.voucher ? JSON.parse(b.voucher) : null, passengers, tour, pii_erased: !!b.pii_purged_at, events, payments, invoices, journal, disputes, refunded_minor: await refundedSoFar(app, b.id),
  };
}

salesRoutes.get('/bookings/:id', async (c) => {
  const app = c.get('app');
  const b = await getBooking(app, param(c, 'id'));
  if (!b) return c.json({ error: 'Not found' }, 404);
  return c.json({ booking: await bookingDetail(app, b, c.get('user').role) });
});

/** Staff actions on a booking. Each is audited and recorded in the booking history. */
salesRoutes.post('/bookings/:id/:action', role('manager'), async (c) => {
  const app = c.get('app');
  const user = c.get('user');
  const b = await getBooking(app, param(c, 'id'));
  if (!b) return c.json({ error: 'Not found' }, 404);
  const action = param(c, 'action');
  const input = await body(c);
  try {
    let result: unknown = null;
    switch (action) {
      case 'advance': result = (b.pay_mode === 'supplier' ? await completeHosted(app, b, user.email) : await advanceBooking(app, b.id, user.email))?.status; break;
      case 'sync': result = await syncSupplierOrder(app, b, user); break;
      case 'cancel-quote': result = await quoteSupplierCancel(app, b); break;
      case 'cancel-confirm': {
        const p = z.object({ quote_id: z.string().regex(/^[A-Za-z0-9_.-]{1,100}$/) }).safeParse(input);
        if (!p.success) return c.json({ error: 'quote_id is required' }, 400);
        result = await confirmSupplierCancel(app, b, p.data.quote_id, user);
        break;
      }
      case 'refund': {
        const p = z.object({ amount: z.string().regex(/^\d{1,9}(\.\d{1,2})?$/), reason: z.string().trim().min(3).max(200), seen: z.number().int().min(0).optional() }).safeParse(input);
        if (!p.success) return c.json({ error: 'Enter an amount (e.g. 120.50) and a reason' }, 400);
        result = await refundCustomer(app, b, toMinor(p.data.amount, b.currency), p.data.reason, user, p.data.seen);
        break;
      }
      case 'attach-order': {
        const p = z.object({ order_id: z.string().trim().max(80) }).safeParse(input);
        if (!p.success) return c.json({ error: 'order_id is required' }, 400);
        result = await attachOrderAndCapture(app, b, p.data.order_id, user);
        break;
      }
      case 'resolve': result = { message: await resolveWithSupplier(app, b, user) }; break;
      case 'release': await releaseAuthorization(app, b, user); break;
      case 'refund-handled': {
        const r = await app.db.run("UPDATE payments SET handled_at=? WHERE booking_id=? AND kind='refund' AND status='failed' AND handled_at IS NULL", now(), b.id);
        if (r.changes) await bookingEvent(app, b.id, user.email, 'payment', 'Failed refund marked as dealt with');
        break;
      }
      case 'resend-email':
        if (b.status !== 'confirmed' && b.status !== 'failed') return c.json({ error: 'Only confirmed or failed bookings have an email to resend' }, 400);
        await sendBookingEmail(app, b, b.status === 'confirmed' ? 'confirmed' : 'failed');
        break;
      case 'note': {
        const p = z.object({ text: z.string().trim().min(1).max(1000) }).safeParse(input);
        if (!p.success) return c.json({ error: 'Write a note' }, 400);
        await bookingEvent(app, b.id, user.email, 'note', p.data.text);
        break;
      }
      default: return c.json({ error: 'Unknown action' }, 404);
    }
    if (action !== 'note' && action !== 'cancel-quote') await audit(app.db, user, `booking.${action}`, 'booking', b.id, { ref: b.ref, ...(action === 'refund' ? { amount: input.amount } : {}) }, null);
    const fresh = (await getBooking(app, b.id))!;
    return c.json({ ok: true, result, booking: await bookingDetail(app, fresh, user.role) });
  } catch (e) { return fail(c, e); }
});

/** The same paper the customer can download. */
salesRoutes.get('/bookings/:id/pdf', async (c) => {
  const app = c.get('app');
  const b = await getBooking(app, param(c, 'id'));
  if (!b) return c.json({ error: 'Not found' }, 404);
  if (!hasConfirmation(b)) return c.json({ error: 'There is a confirmation once the booking is confirmed' }, 409);
  const lang = c.req.query('lang') === 'ar' ? 'ar' : 'en';
  return sendPdf(c, await (await pdfDocs()).bookingPdf(await publicBooking(app, b), (await getSellSetup(app.db)).company, lang), `GraceLink-booking-${b.ref}${lang === 'ar' ? '-ar' : ''}`);
});

// ---------------- invoices ----------------

// Reports default to real money. Sandbox reports require an explicit selection.
const reportMode = (c: Context) => c.req.query('mode') === 'test' ? 1 : 0;
const INVOICE_LIMIT = 1000, JOURNAL_LIMIT = 5000;

salesRoutes.get('/invoices', async (c) => {
  const app = c.get('app');
  const r = range(c, 90);
  const kind = c.req.query('kind');
  const rows = await app.db.all(`SELECT i.id, i.number, i.kind, i.issued_on, i.currency, i.total_minor, i.vat_minor, i.voided_at, i.customer_name, i.customer_email, b.ref AS booking_ref, b.id AS booking_id
    FROM invoices i LEFT JOIN bookings b ON b.id=i.booking_id WHERE COALESCE(b.test_mode,0)=? AND i.issued_on>=? AND i.issued_on<=? ${kind === 'invoice' || kind === 'credit_note' ? 'AND i.kind=?' : ''} ORDER BY i.issued_on DESC, i.number DESC LIMIT ${INVOICE_LIMIT}`,
  ...[reportMode(c), r.from, r.to, ...(kind === 'invoice' || kind === 'credit_note' ? [kind] : [])]);
  if (c.req.query('format') === 'csv') {
    const esc = (v: unknown) => { let s = String(v ?? ''); if (/^[=+\-@\t\r]/.test(s)) s = "'" + s; return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
    const csv = ['Number,Type,Issued,Customer,Email,Booking,Currency,Total,VAT,Status', ...rows.map((x: any) => [x.number, x.kind, x.issued_on, x.customer_name, x.customer_email, x.booking_ref, x.currency, fromMinor(x.total_minor, x.currency), fromMinor(x.vat_minor, x.currency), x.voided_at ? 'void' : ''].map(esc).join(','))].join('\r\n') + '\r\n';
    c.header('content-type', 'text/csv; charset=utf-8');
    c.header('content-disposition', `attachment; filename="gracelink-invoices-${r.from}-to-${r.to}.csv"`);
    return c.body(csv);
  }
  if (c.req.query('format') === 'pdf') return sendPdf(c, await (await pdfDocs()).invoiceListPdf(rows as unknown as InvoiceRow[], r, (await getSellSetup(app.db)).company, INVOICE_LIMIT), `gracelink-invoices-${r.from}-to-${r.to}`);
  return c.json({ invoices: rows, range: { from: r.from, to: r.to } });
});

salesRoutes.get('/invoices/:id/pdf', async (c) => {
  const doc = await loadInvoiceDoc(c.get('app'), param(c, 'id'));
  if (!doc) return c.text('Not found', 404);
  return sendPdf(c, await (await pdfDocs()).invoicePdf(doc), doc.number);
});

salesRoutes.get('/invoices/:id/html', async (c) => {
  const doc = await loadInvoiceDoc(c.get('app'), param(c, 'id'));
  if (!doc) return c.text('Not found', 404);
  c.header('content-security-policy', "default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'self'");
  return c.html(renderInvoiceHtml(doc));
});

// ---------------- accounting ----------------

async function accounts(app: AppContext): Promise<(Account & { archived: number })[]> {
  return (await app.db.all<any>('SELECT code, name, type, system, archived FROM accounts ORDER BY code')).map((a) => ({ ...a, system: !!a.system }));
}

salesRoutes.get('/accounting/accounts', async (c) => c.json({ accounts: await accounts(c.get('app')) }));

salesRoutes.post('/accounting/accounts', role('manager'), async (c) => {
  const app = c.get('app');
  const p = z.object({ code: z.string().regex(/^\d{4}$/, 'Four-digit code'), name: z.string().trim().min(2).max(80), type: z.enum(['asset', 'liability', 'equity', 'income', 'expense']) }).safeParse(await body(c));
  if (!p.success) return c.json({ error: 'Invalid account', issues: issues(p.error) }, 400);
  if (await app.db.first('SELECT 1 AS x FROM accounts WHERE code=?', p.data.code)) return c.json({ error: 'An account with this code exists' }, 409);
  await app.db.run('INSERT INTO accounts(code,name,type,system,created_at) VALUES(?,?,?,0,?)', p.data.code, p.data.name, p.data.type, now());
  await audit(app.db, c.get('user'), 'accounting.account_created', 'account', p.data.code, p.data, null);
  return c.json({ accounts: await accounts(app) }, 201);
});

salesRoutes.put('/accounting/accounts/:code', role('manager'), async (c) => {
  const app = c.get('app');
  const p = z.object({ name: z.string().trim().min(2).max(80).optional(), archived: z.boolean().optional() }).safeParse(await body(c));
  if (!p.success) return c.json({ error: 'Invalid input' }, 400);
  const a = await app.db.first<{ system: number }>('SELECT system FROM accounts WHERE code=?', param(c, 'code'));
  if (!a) return c.json({ error: 'Not found' }, 404);
  if (a.system && p.data.archived) return c.json({ error: 'System accounts are used by automatic entries and cannot be archived' }, 400);
  if (p.data.name) await app.db.run('UPDATE accounts SET name=? WHERE code=?', p.data.name, param(c, 'code'));
  if (p.data.archived !== undefined) await app.db.run('UPDATE accounts SET archived=? WHERE code=?', p.data.archived ? 1 : 0, param(c, 'code'));
  await audit(app.db, c.get('user'), 'accounting.account_updated', 'account', param(c, 'code'), p.data, null);
  return c.json({ accounts: await accounts(app) });
});

async function ledger(app: AppContext, mode: number, from: string, to: string): Promise<LedgerLine[]> {
  return app.db.all<LedgerLine>(`SELECT l.account, l.debit, l.credit, l.currency, l.date FROM journal_lines l
    JOIN journal_entries e ON e.id=l.entry_id LEFT JOIN bookings b ON b.id=e.booking_id
    WHERE COALESCE(b.test_mode,0)=? AND l.date>=? AND l.date<=?`, mode, from, to);
}

salesRoutes.get('/accounting/journal', async (c) => {
  const app = c.get('app');
  const r = range(c, 31);
  const account = c.req.query('account');
  const rows = await app.db.all<any>(`SELECT e.id AS entry_id, e.date, e.kind, e.memo, e.booking_id, e.reverses, e.created_by, l.line, l.account, a.name AS account_name, l.debit, l.credit, l.currency, l.memo AS line_memo, b.ref AS booking_ref
    FROM journal_entries e JOIN journal_lines l ON l.entry_id=e.id LEFT JOIN accounts a ON a.code=l.account LEFT JOIN bookings b ON b.id=e.booking_id
    WHERE COALESCE(b.test_mode,0)=? AND e.date>=? AND e.date<=? ${account && /^\d{4}$/.test(account) ? 'AND e.id IN (SELECT entry_id FROM journal_lines WHERE account=?)' : ''} ORDER BY e.date DESC, e.created_at DESC, e.id, l.line LIMIT ${JOURNAL_LIMIT}`,
  ...[reportMode(c), r.from, r.to, ...(account && /^\d{4}$/.test(account) ? [account] : [])]);
  if (c.req.query('format') === 'csv') {
    c.header('content-type', 'text/csv; charset=utf-8');
    c.header('content-disposition', `attachment; filename="gracelink-journal-${r.from}-to-${r.to}.csv"`);
    return c.body(journalCsv(rows.map((x) => ({ entry_id: x.entry_id, date: x.date, kind: x.kind, memo: x.line_memo ? `${x.memo} – ${x.line_memo}` : x.memo, account: x.account, account_name: x.account_name, debit: x.debit, credit: x.credit, currency: x.currency, reference: x.booking_ref || '' })), fromMinor));
  }
  if (c.req.query('format') === 'pdf') return sendPdf(c, await (await pdfDocs()).journalPdf(rows.map((x) => ({ ...x, memo: x.line_memo ? `${x.memo} – ${x.line_memo}` : x.memo })), r, (await getSellSetup(app.db)).company, JOURNAL_LIMIT), `gracelink-journal-${r.from}-to-${r.to}`);
  const entries = new Map<string, any>();
  for (const x of rows) {
    const e = entries.get(x.entry_id) ?? { id: x.entry_id, date: x.date, kind: x.kind, memo: x.memo, booking_id: x.booking_id, booking_ref: x.booking_ref, reverses: x.reverses, created_by: x.created_by, lines: [] };
    e.lines.push({ account: x.account, account_name: x.account_name, debit: x.debit, credit: x.credit, currency: x.currency, memo: x.line_memo });
    entries.set(x.entry_id, e);
  }
  return c.json({ entries: [...entries.values()], range: { from: r.from, to: r.to } });
});

const ManualEntry = z.object({
  date: day,
  memo: z.string().trim().min(3).max(200),
  lines: z.array(z.object({
    account: z.string().regex(/^\d{4}$/),
    debit: z.string().regex(/^\d{0,9}(\.\d{1,2})?$/).default(''),
    credit: z.string().regex(/^\d{0,9}(\.\d{1,2})?$/).default(''),
    currency: z.string().regex(/^[A-Z]{3}$/),
    memo: z.string().max(120).optional(),
  })).min(2).max(30),
});

salesRoutes.post('/accounting/journal', role('manager'), async (c) => {
  const app = c.get('app');
  const p = ManualEntry.safeParse(await body(c));
  if (!p.success) return c.json({ error: 'Invalid journal entry', issues: issues(p.error) }, 400);
  const accs = new Map((await accounts(app)).map((a) => [a.code, a]));
  for (const l of p.data.lines) {
    const a = accs.get(l.account);
    if (!a || a.archived) return c.json({ error: `Unknown or archived account ${l.account}` }, 400);
  }
  let entry: JournalEntry;
  try {
    entry = { date: p.data.date, kind: 'manual', memo: p.data.memo, lines: p.data.lines.map((l) => ({ account: l.account, debit: l.debit ? toMinor(l.debit, l.currency) : 0, credit: l.credit ? toMinor(l.credit, l.currency) : 0, currency: l.currency, memo: l.memo })) };
    const id = await postJournal(app, entry, null, c.get('user').email);
    await audit(app.db, c.get('user'), 'accounting.entry_posted', 'journal', id, { date: entry.date, memo: entry.memo }, null);
    return c.json({ id }, 201);
  } catch (e) { return c.json({ error: (e as Error).message }, 400); }
});

/** Entries are never edited or deleted: a mistake is corrected by a reversing entry. */
salesRoutes.post('/accounting/journal/:id/reverse', role('manager'), async (c) => {
  const app = c.get('app');
  const id = param(c, 'id');
  const e = await app.db.first<{ id: string; memo: string; kind: string; booking_id: string | null }>('SELECT id, memo, kind, booking_id FROM journal_entries WHERE id=?', id);
  if (!e) return c.json({ error: 'Not found' }, 404);
  // automatic entries follow the booking: correct them with a refund or cancellation instead
  if (e.kind !== 'manual') return c.json({ error: 'Only manual entries can be reversed here. Booking entries change through the booking (refund or cancellation).' }, 400);
  const lines = await app.db.all<{ account: string; debit: number; credit: number; currency: string; memo: string | null }>('SELECT account, debit, credit, currency, memo FROM journal_lines WHERE entry_id=? ORDER BY line', id);
  const date = new Date().toISOString().slice(0, 10);
  const rid = await postJournal(app, { date, kind: 'manual', memo: `Reversal of: ${e.memo}`.slice(0, 200), booking_id: e.booking_id ?? undefined, lines: lines.map((l) => ({ account: l.account, debit: l.credit, credit: l.debit, currency: l.currency, memo: l.memo ?? undefined })) }, `reverse:${id}`, c.get('user').email, id);
  if (!rid) return c.json({ error: 'This entry was already reversed' }, 409);
  await audit(app.db, c.get('user'), 'accounting.entry_reversed', 'journal', id, { reversal: rid }, null);
  return c.json({ id: rid }, 201);
});

salesRoutes.get('/accounting/reports', async (c) => {
  const app = c.get('app');
  const r = range(c, 31);
  const accs = await accounts(app);
  const period = await ledger(app, reportMode(c), r.from, r.to);
  const toDate = await ledger(app, reportMode(c), '0000-01-01', r.to); // balance sheet accounts: everything up to the end date
  const report = { range: { from: r.from, to: r.to }, accounts: accs, profitAndLoss: profitAndLoss(period, accs), trialBalance: trialBalance(toDate), vat: vatReport(period) };
  if (c.req.query('format') === 'pdf') return sendPdf(c, await (await pdfDocs()).accountingPdf(report, (await getSellSetup(app.db)).company), `gracelink-accounts-${r.from}-to-${r.to}`);
  return c.json(report);
});

// ---------------- sales reports ----------------

/** How many bookings are real and how many were made with test keys, for the Live/Test switch. */
salesRoutes.get('/sales/modes', async (c) => {
  const r = await c.get('app').db.first<{ live: number; test: number }>('SELECT COUNT(CASE WHEN test_mode=0 THEN 1 END) AS live, COUNT(CASE WHEN test_mode=1 THEN 1 END) AS test FROM bookings');
  return c.json({ live: r?.live ?? 0, test: r?.test ?? 0 });
});

salesRoutes.get('/sales/summary', async (c) => {
  const app = c.get('app');
  const r = range(c, 30);
  const span = [reportMode(c), r.fromMs, r.toMs];
  const [totals, statuses, daily, routes, airlines, hotels, suppliers, refunds, started] = await Promise.all([
    app.db.all("SELECT currency, COUNT(*) AS bookings, SUM(passenger_count) AS passengers, SUM(sell_minor) AS sales, SUM(supplier_minor) AS cost, SUM(sell_minor - supplier_minor) AS margin, SUM(vat_minor) AS vat, CASE WHEN SUM(CASE WHEN fee_minor>0 AND fee_currency IS NOT currency THEN 1 ELSE 0 END)=0 THEN SUM(COALESCE(fee_minor,0)) END AS fees FROM bookings WHERE test_mode=? AND status IN ('confirmed','cancelled') AND confirmed_at>=? AND confirmed_at<? GROUP BY currency", ...span),
    app.db.all('SELECT status, COUNT(*) AS n FROM bookings WHERE test_mode=? AND created_at>=? AND created_at<? GROUP BY status', ...span),
    app.db.all("SELECT strftime('%Y-%m-%d', confirmed_at/1000, 'unixepoch') AS day, currency, COUNT(*) AS bookings, SUM(sell_minor) AS sales, SUM(sell_minor - supplier_minor) AS margin FROM bookings WHERE test_mode=? AND status IN ('confirmed','cancelled') AND confirmed_at>=? AND confirmed_at<? GROUP BY day, currency ORDER BY day", ...span),
    app.db.all("SELECT json_extract(offer,'$.origin') || '-' || json_extract(offer,'$.destination') AS route, currency, COUNT(*) AS bookings, SUM(sell_minor) AS sales, SUM(sell_minor - supplier_minor) AS margin FROM bookings WHERE test_mode=? AND category='flights' AND status IN ('confirmed','cancelled') AND confirmed_at>=? AND confirmed_at<? GROUP BY route, currency ORDER BY bookings DESC LIMIT 15", ...span),
    app.db.all("SELECT COALESCE(json_extract(offer,'$.airline_name'), json_extract(offer,'$.airline')) AS airline, currency, COUNT(*) AS bookings, SUM(sell_minor) AS sales FROM bookings WHERE test_mode=? AND category='flights' AND status IN ('confirmed','cancelled') AND confirmed_at>=? AND confirmed_at<? GROUP BY airline, currency ORDER BY bookings DESC LIMIT 15", ...span),
    app.db.all("SELECT json_extract(offer,'$.hotel_name') AS hotel, currency, COUNT(*) AS bookings, SUM(sell_minor) AS sales, SUM(sell_minor - supplier_minor) AS margin FROM bookings WHERE test_mode=? AND category='hotels' AND status IN ('confirmed','cancelled') AND confirmed_at>=? AND confirmed_at<? GROUP BY hotel, currency ORDER BY bookings DESC LIMIT 15", ...span),
    app.db.all("SELECT supplier, currency, COUNT(*) AS bookings, SUM(sell_minor) AS sales, SUM(sell_minor - supplier_minor) AS margin FROM bookings WHERE test_mode=? AND status IN ('confirmed','cancelled') AND confirmed_at>=? AND confirmed_at<? GROUP BY supplier, currency", ...span),
    app.db.all("SELECT currency, COUNT(*) AS n, SUM(amount_minor) AS amount FROM payments WHERE booking_id IN (SELECT id FROM bookings WHERE test_mode=?) AND kind='refund' AND status IN ('succeeded','pending') AND created_at>=? AND created_at<? GROUP BY currency", ...span),
    app.db.first<{ n: number }>('SELECT COUNT(*) AS n FROM bookings WHERE test_mode=? AND created_at>=? AND created_at<?', ...span),
  ]);
  const confirmed = (statuses as { status: string; n: number }[]).filter((s) => s.status === 'confirmed' || s.status === 'cancelled').reduce((a, s) => a + s.n, 0);
  const summary = { range: { from: r.from, to: r.to }, totals, statuses, daily, routes, airlines, hotels, suppliers, refunds, checkouts: started?.n ?? 0, conversion: started?.n ? confirmed / started.n : null };
  if (c.req.query('format') === 'pdf') {
    const named = (suppliers as { supplier: string }[]).map((x) => ({ ...x, supplier: SUPPLIER_CATALOG.find((s) => s.id === x.supplier)?.name ?? x.supplier }));
    return sendPdf(c, await (await pdfDocs()).salesPdf({ ...summary, suppliers: named } as unknown as SalesSummary, (await getSellSetup(app.db)).company), `gracelink-sales-${r.from}-to-${r.to}`);
  }
  return c.json({ ...summary, alerts: await moneyAlerts(app, reportMode(c)) });
});
