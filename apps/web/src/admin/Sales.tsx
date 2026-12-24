/**
 * Direct selling in the admin panel: sales overview, bookings (with the actions staff take),
 * invoices and credit notes, and accounting (reports, journal, chart of accounts).
 */
import type { ComponentChildren } from 'preact';
import { useEffect, useState } from 'preact/hooks';
import { BASE, can, get, post, put, type User } from './api';
import { Badge, ErrorBox, Field, fmtDate, pct, Select, Text, useAsync } from './ui';

// ---------------- helpers ----------------

export const money = (minor: number | null | undefined, currency: string) =>
  minor == null ? '—' : new Intl.NumberFormat('en-GB', { style: 'currency', currency, currencyDisplay: 'narrowSymbol', minimumFractionDigits: 2 }).format(minor / 100);

const today = () => new Date().toISOString().slice(0, 10);
const daysAgo = (n: number) => new Date(Date.now() - n * 86400000).toISOString().slice(0, 10);

export const STATUS: Record<string, { label: string; tone: 'ok' | 'warn' | 'bad' | 'muted' | 'info' }> = {
  awaiting_payment: { label: 'Awaiting payment', tone: 'muted' },
  authorized: { label: 'Card authorised', tone: 'info' },
  booking: { label: 'Booking', tone: 'info' },
  confirmed: { label: 'Confirmed', tone: 'ok' },
  failed: { label: 'Failed', tone: 'bad' },
  expired: { label: 'Expired', tone: 'muted' },
  cancelled: { label: 'Cancelled', tone: 'warn' },
  needs_attention: { label: 'Needs attention', tone: 'bad' },
};
export const StatusBadge = ({ s }: { s: string }) => <Badge tone={STATUS[s]?.tone ?? 'muted'}>{STATUS[s]?.label ?? s}</Badge>;

/** The same figures as a PDF to send or print, or as a CSV for a spreadsheet. */
function Downloads({ path, query, csv }: { path: string; query: string; csv?: boolean }) {
  return (
    <div class="row wrap">
      <a class="b" href={`${BASE}${path}?format=pdf&${query}`}>Download PDF</a>
      {csv && <a class="b" href={`${BASE}${path}?format=csv&${query}`}>Download CSV</a>}
    </div>
  );
}

function Range({ from, to, setFrom, setTo, children }: { from: string; to: string; setFrom: (v: string) => void; setTo: (v: string) => void; children?: ComponentChildren }) {
  const preset = (d: number) => { setFrom(daysAgo(d - 1)); setTo(today()); };
  return (
    <div class="filters-row">
      <label>From <input type="date" value={from} max={to} onChange={(e) => setFrom((e.target as HTMLInputElement).value)} /></label>
      <label>To <input type="date" value={to} min={from} max={today()} onChange={(e) => setTo((e.target as HTMLInputElement).value)} /></label>
      <div class="row wrap presets">
        <button class="b ghost sm" onClick={() => preset(7)}>7 days</button>
        <button class="b ghost sm" onClick={() => preset(30)}>30 days</button>
        <button class="b ghost sm" onClick={() => { const d = new Date(); setFrom(`${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}-01`); setTo(today()); }}>This month</button>
        <button class="b ghost sm" onClick={() => { setFrom(`${new Date().getUTCFullYear()}-01-01`); setTo(today()); }}>This year</button>
      </div>
      {children}
    </div>
  );
}

/** Daily bars for one measure in one currency (single series, one axis). */
function DailyBars({ rows, label, currency }: { rows: { day: string; value: number }[]; label: string; currency: string }) {
  const [hover, setHover] = useState<number | null>(null);
  const W = 520, H = 160, padL = 52, padB = 20, padT = 10;
  const max = Math.max(1, ...rows.map((r) => r.value));
  const nice = (() => { const p = 10 ** Math.floor(Math.log10(max)); const m = max / p; return (m <= 1 ? 1 : m <= 2 ? 2 : m <= 5 ? 5 : 10) * p; })();
  const bw = (W - padL) / Math.max(1, rows.length);
  const barW = Math.max(2, Math.min(22, bw - 2));
  const y = (v: number) => padT + (H - padT - padB) * (1 - v / nice);
  const fmt = (v: number) => money(v, currency).replace(/\.00$/, '');
  const h = hover !== null ? rows[hover] : null;
  return (
    <figure class="chart">
      <figcaption>{label}</figcaption>
      {rows.length === 0 ? <p class="muted">No sales in this period.</p> : (
        <div class="chart-wrap">
          <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label={`${label} per day`} onMouseLeave={() => setHover(null)}>
            {[0, 0.5, 1].map((f) => (
              <g>
                <line x1={padL} x2={W} y1={y(nice * f)} y2={y(nice * f)} class="gridline" />
                <text x={padL - 6} y={y(nice * f) + 4} class="axis" text-anchor="end">{fmt(nice * f)}</text>
              </g>
            ))}
            {rows.map((d, i) => {
              const x = padL + i * bw + (bw - barW) / 2;
              const top = y(d.value), base = H - padB;
              const r = Math.min(4, barW / 2, base - top);
              const path = d.value > 0 ? `M${x},${base} V${top + r} Q${x},${top} ${x + r},${top} H${x + barW - r} Q${x + barW},${top} ${x + barW},${top + r} V${base} Z` : '';
              return (
                <g onMouseEnter={() => setHover(i)}>
                  <rect x={padL + i * bw} y={padT} width={bw} height={H - padT - padB} fill="transparent" />
                  {path && <path d={path} class={'bar' + (hover === i ? ' hot' : '')} />}
                </g>
              );
            })}
            <line x1={padL} x2={W} y1={H - padB} y2={H - padB} class="base" />
            <text x={padL} y={H - 4} class="axis">{rows[0].day.slice(5)}</text>
            {rows.length > 1 && <text x={W} y={H - 4} class="axis" text-anchor="end">{rows[rows.length - 1].day.slice(5)}</text>}
          </svg>
          {h && (() => { const pos = ((padL + hover! * bw + bw / 2) / W) * 100; return <div class="tip" style={{ left: `${pos}%`, transform: `translate(${pos > 75 ? -100 : pos < 25 ? 0 : -50}%, -100%)` }}><strong>{h.day}</strong><br />{label}: {money(h.value, currency)}</div>; })()}
        </div>
      )}
    </figure>
  );
}

/** Fill the gaps so every day in the range has a bar (0 on days without sales). */
function fillDays(from: string, to: string, rows: { day: string; value: number }[]) {
  const m = new Map(rows.map((r) => [r.day, r.value]));
  const out: { day: string; value: number }[] = [];
  for (let t = Date.parse(from + 'T00:00:00Z'); t <= Date.parse(to + 'T00:00:00Z') && out.length < 400; t += 86400000) {
    const d = new Date(t).toISOString().slice(0, 10);
    out.push({ day: d, value: m.get(d) ?? 0 });
  }
  return out;
}

// ---------------- money alerts (chargebacks, failed refunds) ----------------

const DISPUTE: Record<string, { label: string; tone: 'ok' | 'warn' | 'bad' }> = {
  needs_response: { label: 'Reply needed', tone: 'bad' }, warning_needs_response: { label: 'Bank enquiry: reply needed', tone: 'bad' }, appeal_needs_response: { label: 'Appeal: reply needed', tone: 'bad' },
  under_review: { label: 'Bank is deciding', tone: 'warn' }, warning_under_review: { label: 'Bank is deciding', tone: 'warn' }, appeal_under_review: { label: 'Bank is deciding', tone: 'warn' },
  won: { label: 'Won', tone: 'ok' }, lost: { label: 'Lost', tone: 'bad' }, warning_closed: { label: 'Closed, no chargeback', tone: 'ok' }, prevented: { label: 'Prevented', tone: 'ok' },
};
const disputeLabel = (s: string) => DISPUTE[s] ?? { label: s.replace(/_/g, ' '), tone: 'warn' as const };
const stripeLink = (d: any) => `https://dashboard.stripe.com/${d.live ? '' : 'test/'}${d.payment_intent ? `payments/${d.payment_intent}` : 'disputes'}`;

function DisputeLine({ d }: { d: any }) {
  const late = d.due_by && d.due_by < Date.now();
  return (
    <>
      The customer's bank is disputing <strong>{money(d.amount_minor, d.currency)}</strong> ({d.reason.replace(/_/g, ' ')}).{' '}
      {d.due_by ? <strong>{late ? `The deadline passed on ${fmtDate(d.due_by)}.` : `Reply before ${fmtDate(d.due_by)}.`}</strong> : 'Reply as soon as you can.'}{' '}
      <a href={stripeLink(d)} target="_blank" rel="noopener">Send your evidence in Stripe →</a>
    </>
  );
}

function MoneyAlerts({ alerts }: { alerts?: { disputes: any[]; refunds: any[] } }) {
  if (!alerts || (!alerts.disputes.length && !alerts.refunds.length)) return null;
  return (
    <div class="err" role="alert" style="margin-bottom:1rem">
      <strong>Needs you now</strong>
      <ul style="margin:.4rem 0 0;padding-inline-start:1.2rem">
        {alerts.disputes.map((d) => <li>{d.booking_id ? <a class="mono" href={`#/bookings/${d.booking_id}`}>{d.ref}</a> : 'A Stripe payment that is not a booking here'}: <DisputeLine d={d} /></li>)}
        {alerts.refunds.map((r) => <li><a class="mono" href={`#/bookings/${r.booking_id}`}>{r.ref}</a>: a refund of <strong>{money(r.amount_minor, r.currency)}</strong> failed, so the customer has not received it.</li>)}
      </ul>
    </div>
  );
}

// ---------------- sales overview ----------------

export function SalesOverview() {
  const [from, setFrom] = useState(daysAgo(29));
  const [to, setTo] = useState(today());
  const [d, setD] = useState<any>(null);
  const a = useAsync<void>();
  useEffect(() => { a.run(async () => setD(await get(`/sales/summary?from=${from}&to=${to}`))); }, [from, to]);
  const totals: any[] = d?.totals ?? [];
  const currencies = totals.map((x) => x.currency);
  return (
    <div>
      <header class="ph">
        <div><h1>Sales</h1><p class="muted">Flights and hotels GraceLink sold itself (paid by card on the site). Affiliate clicks and commission are under Revenue &amp; analytics.</p></div>
        <div class="row wrap"><Downloads path="/sales/summary" query={`from=${from}&to=${to}`} /><a class="b" href="#/bookings">All bookings →</a></div>
      </header>
      <Range from={from} to={to} setFrom={setFrom} setTo={setTo} />
      <ErrorBox error={a.error} />
      <MoneyAlerts alerts={d?.alerts} />
      {d && (
        <>
          {totals.length === 0 && <div class="card empty"><strong>No confirmed sales in this period.</strong><p class="muted">Bookings appear here once the booking is confirmed and the card is charged. Switch online booking on under <a href="#/selling">Selling &amp; pricing</a>.</p></div>}
          {totals.map((t) => {
            const refund = (d.refunds as any[]).find((r) => r.currency === t.currency);
            return (
              <section class="kpi-group">
                <h2>{t.currency}</h2>
                <div class="kpis">
                  <div class="kpi"><span>Sales</span><strong>{money(t.sales, t.currency)}</strong><small>{t.bookings} bookings · {t.passengers} travellers</small></div>
                  <div class="kpi"><span>Gross margin</span><strong>{money(t.margin, t.currency)}</strong><small>{t.sales ? pct(t.margin / t.sales) : '—'} of sales</small></div>
                  <div class="kpi"><span>VAT in margin</span><strong>{money(t.vat, t.currency)}</strong><small>payable to HMRC</small></div>
                  <div class="kpi"><span>Card fees</span><strong>{money(t.fees, t.currency)}</strong><small>charged by Stripe</small></div>
                  <div class="kpi"><span>Refunds</span><strong>{money(refund?.amount ?? 0, t.currency)}</strong><small>{refund?.n ?? 0} refunds</small></div>
                  <div class="kpi"><span>Net margin</span><strong>{money(t.margin - t.vat - t.fees, t.currency)}</strong><small>margin − VAT − card fees</small></div>
                </div>
              </section>
            );
          })}
          <div class="kpis">
            <div class="kpi"><span>Checkouts started</span><strong>{d.checkouts}</strong><small>in this period</small></div>
            <div class="kpi"><span>Checkout conversion</span><strong>{d.conversion == null ? '—' : pct(d.conversion)}</strong><small>started → confirmed</small></div>
            {(d.statuses as any[]).filter((s) => s.status === 'needs_attention' || s.status === 'failed').map((s) => (
              <a class="kpi link" href={`#/bookings?status=${s.status}`}><span>{STATUS[s.status].label}</span><strong>{s.n}</strong><small>view →</small></a>
            ))}
          </div>
          <div class="charts">
            {currencies.map((cur) => <DailyBars label={`Sales per day (${cur})`} currency={cur} rows={fillDays(d.range.from, d.range.to, (d.daily as any[]).filter((x) => x.currency === cur).map((x) => ({ day: x.day, value: x.sales })))} />)}
          </div>
          <div class="grid g2">
            <div class="card flush">
              <h3 class="pad">Top routes</h3>
              <table class="t"><thead><tr><th>Route</th><th class="n">Bookings</th><th class="n">Sales</th><th class="n">Margin</th></tr></thead>
                <tbody>{(d.routes as any[]).map((r) => <tr><td>{r.route}</td><td class="n">{r.bookings}</td><td class="n">{money(r.sales, r.currency)}</td><td class="n">{money(r.margin, r.currency)}</td></tr>)}
                  {!d.routes.length && <tr><td colSpan={4} class="muted">No data</td></tr>}</tbody></table>
            </div>
            <div class="card flush">
              <h3 class="pad">Top hotels</h3>
              <table class="t"><thead><tr><th>Hotel</th><th class="n">Bookings</th><th class="n">Sales</th><th class="n">Margin</th></tr></thead>
                <tbody>{(d.hotels as any[]).map((r) => <tr><td>{r.hotel}</td><td class="n">{r.bookings}</td><td class="n">{money(r.sales, r.currency)}</td><td class="n">{money(r.margin, r.currency)}</td></tr>)}
                  {!d.hotels.length && <tr><td colSpan={4} class="muted">No data</td></tr>}</tbody></table>
            </div>
            <div class="card flush">
              <h3 class="pad">Airlines and suppliers</h3>
              <table class="t"><thead><tr><th>Airline</th><th class="n">Bookings</th><th class="n">Sales</th></tr></thead>
                <tbody>{(d.airlines as any[]).map((r) => <tr><td>{r.airline}</td><td class="n">{r.bookings}</td><td class="n">{money(r.sales, r.currency)}</td></tr>)}
                  {(d.suppliers as any[]).map((r) => <tr class="muted"><td>Supplier: {r.supplier}</td><td class="n">{r.bookings}</td><td class="n">{money(r.sales, r.currency)}</td></tr>)}
                  {!d.airlines.length && !d.suppliers.length && <tr><td colSpan={3} class="muted">No data</td></tr>}</tbody></table>
            </div>
          </div>
        </>
      )}
    </div>
  );
}

// ---------------- bookings ----------------

export function Bookings({ query }: { query: URLSearchParams }) {
  const [status, setStatus] = useState(query.get('status') || '');
  const [q, setQ] = useState('');
  const [from, setFrom] = useState(daysAgo(89));
  const [to, setTo] = useState(today());
  const [page, setPage] = useState(1);
  const [d, setD] = useState<any>(null);
  const a = useAsync<void>();
  const load = () => a.run(async () => {
    const p = new URLSearchParams({ from, to, page: String(page) });
    if (status) p.set('status', status);
    if (q.trim()) p.set('q', q.trim());
    setD(await get('/bookings?' + p));
  });
  useEffect(() => { load(); }, [status, from, to, page]);
  return (
    <div>
      <header class="ph"><div><h1>Bookings</h1><p class="muted">Every checkout on the site, from payment to ticket or room.</p></div></header>
      <MoneyAlerts alerts={d?.alerts} />
      {d && (
        <div class="seg-tabs" role="tablist">
          <button class={!status ? 'on' : ''} onClick={() => { setStatus(''); setPage(1); }}>All</button>
          {Object.entries(STATUS).map(([k, v]) => (
            <button class={status === k ? 'on' : ''} onClick={() => { setStatus(k); setPage(1); }}>{v.label}{d.counts[k] ? <span class="cnt">{d.counts[k]}</span> : null}</button>
          ))}
        </div>
      )}
      <Range from={from} to={to} setFrom={setFrom} setTo={setTo}>
        <label>Search <input type="search" placeholder="Reference, email, name, airline or hotel ref" value={q} onInput={(e) => setQ((e.target as HTMLInputElement).value)} onKeyDown={(e) => e.key === 'Enter' && load()} size={30} /></label>
        <button class="b ghost sm" onClick={load}>Search</button>
      </Range>
      <ErrorBox error={a.error} />
      <div class="card flush">
        <table class="t">
          <thead><tr><th>Reference</th><th>Status</th><th>Trip</th><th>Customer</th><th class="n">Sale</th><th class="n">Margin</th><th>Created</th></tr></thead>
          <tbody>
            {(d?.bookings ?? []).map((b: any) => (
              <tr class="clickable" onClick={() => { location.hash = `#/bookings/${b.id}`; }}>
                <td><a href={`#/bookings/${b.id}`} class="mono strong">{b.ref}</a>{b.test_mode ? <> <Badge tone="warn">test</Badge></> : null}{b.supplier_ref && <div class="muted small">{b.category === 'hotels' ? 'Hotel ref' : 'PNR'} {b.supplier_ref}</div>}</td>
                <td><StatusBadge s={b.status} />{b.error && <div class="muted small trunc" title={b.error}>{b.error}</div>}</td>
                <td>{b.summary}</td>
                <td>{b.lead_name}<div class="muted small">{b.email}</div></td>
                <td class="n">{money(b.sell_minor, b.currency)}</td>
                <td class="n">{money(b.sell_minor - b.supplier_minor, b.currency)}</td>
                <td class="nowrap">{fmtDate(b.created_at)}</td>
              </tr>
            ))}
            {d && !d.bookings.length && <tr><td colSpan={7} class="muted">No bookings match.</td></tr>}
          </tbody>
        </table>
      </div>
      {d && (d.more || page > 1) && (
        <div class="row">
          <button class="b sm" disabled={page <= 1} onClick={() => setPage(page - 1)}>← Newer</button>
          <span class="muted">Page {page}</span>
          <button class="b sm" disabled={!d.more} onClick={() => setPage(page + 1)}>Older →</button>
        </div>
      )}
    </div>
  );
}

function Act({ label, busy, onClick, tone, confirmText }: { label: string; busy: boolean; onClick: () => void; tone?: 'primary' | 'danger'; confirmText?: string }) {
  return <button class={'b ' + (tone ?? '')} disabled={busy} onClick={() => { if (!confirmText || confirm(confirmText)) onClick(); }}>{label}</button>;
}

/** Where a supplier refund goes, in words. */
const REFUND_TO: Record<string, string> = { customer: 'the customer\'s card, directly', balance: 'your supplier balance', account: 'the card or credit line you pay the supplier with', voucher: 'an airline voucher (not money)' };

export function BookingDetail({ id, user }: { id: string; user: User }) {
  const [b, setB] = useState<any>(null);
  const [cancelQuote, setCancelQuote] = useState<any>(null);
  const [refund, setRefund] = useState({ amount: '', reason: '' });
  const [orderId, setOrderId] = useState('');
  const [note, setNote] = useState('');
  const [msg, setMsg] = useState('');
  const a = useAsync<void>();
  const load = () => a.run(async () => setB((await get(`/bookings/${id}`)).booking));
  useEffect(() => { load(); }, [id]);
  const act = (action: string, body: unknown = {}, done?: (r: any) => void) => a.run(async () => {
    setMsg('');
    const r = await post(`/bookings/${id}/${action}`, body);
    setB(r.booking);
    done?.(r);
  });
  if (!b) return <div><a href="#/bookings">← Bookings</a><ErrorBox error={a.error} />{a.busy && <p class="muted">Loading…</p>}</div>;
  const manager = can(user, 'manager');
  const refundable = b.sell_minor - b.refunded_minor;
  const charge = (b.payments as any[]).find((p) => p.kind === 'charge');
  const hotel = b.category === 'hotels', tour = b.category === 'tours';
  const failedRefunds = (b.payments as any[]).filter((p) => p.kind === 'refund' && p.status === 'failed' && !p.handled_at);
  // the customer paid the supplier: no capture, refund or invoice of our own
  const hosted = b.pay_mode === 'supplier', payee = tour ? 'Viator' : 'LiteAPI';
  const o = b.offer;
  return (
    <div>
      <a href="#/bookings">← Bookings</a>
      <header class="ph">
        <div>
          <h1 class="row wrap"><span class="mono">{b.ref}</span> <StatusBadge s={b.status} /> {b.test_mode ? <Badge tone="warn">Test mode</Badge> : null}</h1>
          <p class="muted">{b.summary} · created {fmtDate(b.created_at)}{b.confirmed_at ? ` · confirmed ${fmtDate(b.confirmed_at)}` : ''}</p>
        </div>
        {b.confirmed_at && ['confirmed', 'cancelled'].includes(b.status) ? (
          <div class="row wrap">
            <a class="b" href={`${BASE}/bookings/${b.id}/pdf`}>Confirmation PDF</a>
            <a class="b" href={`${BASE}/bookings/${b.id}/pdf?lang=ar`}>Confirmation PDF in Arabic</a>
          </div>
        ) : null}
      </header>
      {b.error && <div class={b.status === 'needs_attention' ? 'err' : 'warn-box'} style="margin-bottom:.8rem">{b.error}</div>}
      {(b.disputes as any[]).filter((d) => d.status.endsWith('needs_response')).map((d) => (
        <div class="err" role="alert" style="margin-bottom:.8rem"><DisputeLine d={d} /> Do not refund this payment as well: you could pay twice.</div>
      ))}
      {failedRefunds.map((p) => (
        <div class="err" role="alert" style="margin-bottom:.8rem">
          A refund of <strong>{money(p.amount_minor, p.currency)}</strong> failed: the customer has not received it, and its credit note is void. Refund again below, or pay the customer another way and record that under <a href="#/accounting">Accounting</a>.
          {manager && <div style="margin-top:.5rem"><Act label="Dealt with, hide this" busy={a.busy} confirmText="Has the customer been paid another way?" onClick={() => act('refund-handled')} /></div>}
        </div>
      ))}
      {msg && <p class="okmsg">{msg}</p>}
      <ErrorBox error={a.error} />
      <div class="kpis">
        <div class="kpi"><span>Customer paid</span><strong>{money(b.sell_minor, b.currency)}</strong><small>{charge ? `card ${charge.status}` : 'no payment yet'}</small></div>
        <div class="kpi"><span>Supplier cost</span><strong>{hosted && b.commission_minor == null ? '—' : money(b.supplier_minor, b.supplier_currency)}</strong><small>{b.supplier}{b.supplier_order_id ? ` · ${b.supplier_order_id}` : ''}</small></div>
        {hosted
          ? <div class="kpi"><span>Your commission</span><strong>{b.commission_minor == null ? '—' : money(b.commission_minor, b.currency)}</strong><small>{b.commission_minor == null ? `${payee} did not state it: see its dashboard` : `paid out by ${payee}`}</small></div>
          : <div class="kpi"><span>Margin</span><strong>{money(b.sell_minor - b.supplier_minor, b.currency)}</strong><small>VAT inside {money(b.vat_minor, b.currency)}</small></div>}
        {hosted
          ? <div class="kpi"><span>Card payment</span><strong>{payee}</strong><small>refunded {money(b.refunded_minor, b.currency)}</small></div>
          : <div class="kpi"><span>Card fee</span><strong>{money(b.fee_minor, b.currency)}</strong><small>refunded {money(b.refunded_minor, b.currency)}</small></div>}
      </div>
      <div class="split">
        <div class="stack">
          <div class="card">
            <h2>Trip</h2>
            <table class="t facts compact"><tbody>
              {hotel ? <>
                <tr><th>Hotel</th><td>{o.hotel_name}{o.stars ? ` · ${o.stars}★` : ''}<div class="muted small">{[o.address, o.city].filter(Boolean).join(', ')}</div></td></tr>
                <tr><th>Stay</th><td>{o.check_in} → {o.check_out}</td></tr>
                <tr><th>Room</th><td>{[o.rooms ? `${o.rooms} room(s), ${o.guests || o.rooms} guest(s)` : '', o.room_name, o.board].filter(Boolean).join(' · ')}</td></tr>
              </> : tour ? <>
                <tr><th>Tour</th><td>{o.title}<div class="muted small mono">{o.tour?.code}</div></td></tr>
                <tr><th>Date</th><td>{o.tour?.date}{o.tour?.start_time ? ` · ${o.tour.start_time}` : ''}{o.tour?.option_title ? ` · ${o.tour.option_title}` : ''}</td></tr>
                <tr><th>Travellers</th><td>{((b.tour?.pax ?? o.tour?.pax ?? []) as any[]).map((p) => `${p.count} × ${p.band.toLowerCase()}`).join(', ')}{o.tour?.language ? ` · ${o.tour.language.language} (${o.tour.language.type.toLowerCase()})` : ''}</td></tr>
                {b.tour?.pickup && <tr><th>Pickup</th><td>{b.tour.pickup}</td></tr>}
                {o.tour?.extras?.length > 0 && <tr><th>Paid on the day</th><td>{(o.tour.extras as any[]).map((x) => `${x.name}: ${x.amount} ${x.currency}`).join(', ')}</td></tr>}
                {b.voucher && <tr><th>Ticket</th><td>{b.voucher.restricted ? 'Sent only to the customer\'s email address by Viator. Do not share its link.' : /^https:\/\//.test(b.voucher.url) ? <a href={b.voucher.url} target="_blank" rel="noopener noreferrer">Open ticket ({b.voucher.format})</a> : '—'}</td></tr>}
                {b.status === 'booking' && b.next_check_at && <tr><th>Next check</th><td>{fmtDate(b.next_check_at)} <span class="muted small">The operator may take up to 72 hours to confirm.</span></td></tr>}
              </> : <>
              <tr><th>Airline</th><td>{o.airline_name || o.airline} {o.flight_number}</td></tr>
              <tr><th>Outbound</th><td>{o.origin} → {o.destination} · {o.depart_at?.replace('T', ' ')}{o.stops != null ? ` · ${o.stops === 0 ? 'direct' : o.stops + ' stop(s)'}` : ''}</td></tr>
              {o.return_depart_at && <tr><th>Return</th><td>{o.destination} → {o.origin} · {o.return_depart_at.replace('T', ' ')}</td></tr>}
              {o.baggage && <tr><th>Baggage</th><td>{o.baggage}</td></tr>}
              </>}
              <tr><th>{tour ? 'Viator booking' : hotel ? 'Hotel confirmation' : 'Airline reference'}</th><td class="mono">{b.supplier_ref || '—'}</td></tr>
              <tr><th>{tour ? 'Cancellation' : hotel ? 'Cancellation and hotel rules' : 'Fare rules'}</th><td>{(b.conditions as string[]).join(' · ') || '—'}</td></tr>
            </tbody></table>
          </div>
          <div class="card">
            <h2>{tour ? 'Booked by' : hotel ? 'Guests' : 'Passengers'} {b.pii_erased && <Badge>{tour ? 'answers erased' : 'passport data erased'}</Badge>}</h2>
            <table class="t compact"><thead><tr><th>Name</th><th>Type</th>{manager && !hotel && !tour && <><th>Born</th><th>Nationality</th><th>Passport</th></>}{!hotel && !tour && <th>E-ticket</th>}</tr></thead>
              <tbody>{(b.passengers as any[]).map((p, i) => (
                <tr><td>{p.name}</td><td>{p.type.replace(/_/g, ' ')}</td>{manager && !hotel && !tour && <><td>{p.born_on || '—'}</td><td>{p.nationality || '—'}</td><td class="mono">{p.passport ? `${p.passport.number} · ${p.passport.country} · exp ${p.passport.expires_on}` : '—'}</td></>}
                  {!hotel && !tour && <td class="mono">{(b.tickets as any[]).filter((t) => t.passenger === i).map((t) => t.number).join(', ') || '—'}</td>}</tr>
              ))}</tbody></table>
            {tour && b.tour?.answers?.length > 0 && <><h3>Answers for the operator</h3><table class="t facts compact"><tbody>{(b.tour.answers as any[]).map((x) => <tr><th>{x.question.replace(/^TRANSFER_/, '').replace(/_/g, ' ').toLowerCase()}{x.travelerNum ? ` (traveller ${x.travelerNum})` : ''}</th><td>{x.question === 'PICKUP_POINT' && b.tour.pickup && x.unit !== 'FREETEXT' ? b.tour.pickup : x.answer}{x.unit && !['FREETEXT', 'LOCATION_REFERENCE'].includes(x.unit) ? ` ${x.unit}` : ''}</td></tr>)}</tbody></table></>}
            {tour && b.tour?.hidden_answers > 0 && <p class="muted small">{b.tour.hidden_answers} private answer(s), such as passport details, dates of birth or weight, went to the operator and are not shown here.</p>}
            <p class="muted small">Contact: {b.email} · {b.phone}</p>
          </div>
          <div class="card flush">
            <h3 class="pad">Payments</h3>
            <table class="t compact"><thead><tr><th>Type</th><th>Status</th><th class="n">Amount</th><th>Reference</th><th>When</th></tr></thead>
              <tbody>{(b.payments as any[]).map((p) => <tr><td>{p.kind}</td><td>{p.status}</td><td class="n">{money(p.amount_minor, p.currency)}</td><td class="mono small">{p.provider_ref}{p.reason && <div class="muted">{p.reason}</div>}</td><td class="nowrap">{fmtDate(p.created_at)}</td></tr>)}
                {!b.payments.length && <tr><td colSpan={5} class="muted">No payment yet</td></tr>}</tbody></table>
          </div>
          {b.disputes.length > 0 && (
            <div class="card flush">
              <h3 class="pad">Card disputes (chargebacks)</h3>
              <table class="t compact"><thead><tr><th>Status</th><th>Reason</th><th class="n">Amount</th><th>Reply before</th><th></th></tr></thead>
                <tbody>{(b.disputes as any[]).map((d) => <tr><td><Badge tone={disputeLabel(d.status).tone}>{disputeLabel(d.status).label}</Badge></td><td>{d.reason.replace(/_/g, ' ')}</td><td class="n">{money(d.amount_minor, d.currency)}</td><td class="nowrap">{d.due_by ? fmtDate(d.due_by) : '—'}</td><td><a href={stripeLink(d)} target="_blank" rel="noopener">Open in Stripe</a></td></tr>)}</tbody></table>
              <p class="pad muted small">The books are not changed for a dispute. If you lose it, record the amount and Stripe's fee under <a href="#/accounting">Accounting</a>.</p>
            </div>
          )}
          <div class="card flush">
            <h3 class="pad">Invoices and credit notes</h3>
            <table class="t compact"><tbody>{(b.invoices as any[]).map((i) => <tr><td><a href={`${BASE}/invoices/${i.id}/html`} target="_blank" rel="noopener" class="mono">{i.number}</a> <a class="small" href={`${BASE}/invoices/${i.id}/pdf`} aria-label={`Download ${i.number} as PDF`}>PDF</a></td><td>{i.kind === 'invoice' ? 'Invoice' : 'Credit note'}{i.voided_at ? <> <Badge>Void</Badge></> : null}</td><td>{i.issued_on}</td><td class="n">{money(i.total_minor, i.currency)}</td></tr>)}
              {!b.invoices.length && <tr><td class="muted">{hosted ? `None: the customer paid ${payee}, which is the seller on the card statement.` : 'Issued automatically when the booking is confirmed.'}</td></tr>}</tbody></table>
          </div>
          <div class="card flush">
            <h3 class="pad">Journal entries</h3>
            <table class="t compact"><thead><tr><th>Date</th><th>Type</th><th>Account</th><th class="n">Debit</th><th class="n">Credit</th></tr></thead>
              <tbody>{(b.journal as any[]).map((l) => <tr><td>{l.date}</td><td>{l.kind}</td><td>{l.account} <span class="muted">{l.account_name}</span></td><td class="n">{l.debit ? money(l.debit, l.currency) : ''}</td><td class="n">{l.credit ? money(l.credit, l.currency) : ''}</td></tr>)}
                {!b.journal.length && <tr><td colSpan={5} class="muted">Posted automatically when the booking is confirmed.</td></tr>}</tbody></table>
          </div>
        </div>
        <div class="stack">
          {manager && (
            <div class="card">
              <h2>Actions</h2>
              <div class="stack">
                {(b.status === 'awaiting_payment' || b.status === 'authorized' || b.status === 'expired') && !tour && (
                  <div><Act label="Check payment and continue" busy={a.busy} confirmText={hosted ? 'Ask LiteAPI to book with this payment? If the customer has not paid, the booking is closed as failed.' : undefined} onClick={() => act('advance', {}, () => setMsg(hosted ? 'Checked with LiteAPI.' : 'Checked with Stripe.'))} /><p class="muted small">{hosted ? 'For a customer who says they paid. LiteAPI only books when it has the payment.' : 'Asks Stripe whether the customer paid, then books with the supplier.'}</p></div>
                )}
                {b.supplier_order_id && <div><Act label={tour ? 'Refresh from Viator' : hotel ? 'Refresh from hotel supplier' : 'Refresh from airline'} busy={a.busy} onClick={() => act('sync', {}, () => setMsg('Synced with the supplier.'))} /></div>}
                {b.status === 'needs_attention' && (
                  <fieldset>
                    <legend>Resolve</legend>
                    <p class="muted small">Ask the supplier first. If it cannot tell, look for an order with reference <span class="mono">{b.ref}</span> in the supplier dashboard. {tour ? 'Viator says within minutes whether it knows the booking. If it is not there, close it as not booked: Viator has then not charged the card.' : 'If there is one, attach it and the card is charged. If there is none, release the card hold.'}</p>
                    {(b.supplier_order_id || b.supplier === 'liteapi_hotels' || tour) && <Act label="Ask the supplier and finish" busy={a.busy} tone="primary" confirmText="Ask the supplier about this booking? If it is confirmed there, it is finished here too." onClick={() => act('resolve', {}, (r) => setMsg(r.result?.message || 'Checked with the supplier.'))} />}
                    <div class="row"><input class="grow mono" placeholder="Supplier order or booking id" value={orderId} onInput={(e) => setOrderId((e.target as HTMLInputElement).value)} />
                      <Act label={tour ? 'Attach' : 'Attach and charge'} busy={a.busy || !orderId} tone="primary" confirmText={tour ? 'Attach this Viator booking?' : 'Attach this order and charge the customer\'s card?'} onClick={() => act('attach-order', { order_id: orderId.trim() }, () => setMsg('Order attached.'))} /></div>
                    {!b.supplier_order_id && <Act label={tour ? 'Close as not booked' : 'Release card hold (not booked)'} busy={a.busy} tone="danger" confirmText={tour ? 'Close this booking as not booked? Ask Viator first: if the booking exists there, the customer has paid.' : 'Release the card authorisation and close this booking as failed?'} onClick={() => act('release', {}, () => setMsg(tour ? 'Closed as not booked.' : 'Card hold released.'))} />}
                  </fieldset>
                )}
                {(b.status === 'confirmed' || b.status === 'needs_attention') && b.supplier_order_id && (
                  <fieldset>
                    <legend>{tour ? 'Cancel the tour' : hotel ? 'Cancel the hotel booking' : 'Cancel with the airline'}</legend>
                    {!cancelQuote ? <Act label="Get cancellation quote" busy={a.busy} onClick={() => act('cancel-quote', {}, (r) => setCancelQuote(r.result))} /> : (
                      <>
                        <p>The supplier refunds <strong>{money(cancelQuote.refund_minor, cancelQuote.currency || b.supplier_currency)}</strong> to <strong>{REFUND_TO[cancelQuote.refund_to] || cancelQuote.refund_to || '—'}</strong>{cancelQuote.expires_at ? `, quote valid until ${fmtDate(Date.parse(cancelQuote.expires_at))}` : ''}.</p>
                        <p class="muted small">This cancels the {tour ? 'tour' : hotel ? 'room' : 'tickets'}. {cancelQuote.estimated ? 'The refund is an estimate until the cancellation is done. ' : ''}{hosted ? `${payee} refunds the customer.` : 'Refund the customer separately below.'}</p>
                        <div class="row"><Act label="Confirm cancellation" busy={a.busy} tone="danger" confirmText={`Cancel the ${tour ? 'tour' : hotel ? 'hotel' : 'airline'} booking? This cannot be undone.`} onClick={() => act('cancel-confirm', { quote_id: cancelQuote.quote_id }, (r) => { setCancelQuote(null); setMsg(r.result?.pending ? 'Cancellation requested. The supplier has not confirmed it yet: use Refresh later.' : 'Booking cancelled with the supplier.'); })} />
                          <button class="b ghost" onClick={() => setCancelQuote(null)}>Keep booking</button></div>
                      </>
                    )}
                  </fieldset>
                )}
                {!hosted && charge?.status === 'captured' && refundable > 0 && (
                  <fieldset>
                    <legend>Refund the customer</legend>
                    <div class="row wrap">
                      <Field label={`Amount (max ${money(refundable, b.currency)})`}><input inputMode="decimal" placeholder="0.00" value={refund.amount} onInput={(e) => setRefund({ ...refund, amount: (e.target as HTMLInputElement).value })} /></Field>
                      <Field label="Reason (on the credit note)"><Text value={refund.reason} onInput={(v) => setRefund({ ...refund, reason: v })} /></Field>
                    </div>
                    <div class="row"><Act label="Refund to card" busy={a.busy || !refund.amount || refund.reason.trim().length < 3} tone="primary"
                      confirmText={`Refund ${refund.amount} ${b.currency} to the customer's card? A credit note is issued.`}
                      onClick={() => act('refund', { ...refund, seen: b.refunded_minor }, (r) => { setRefund({ amount: '', reason: '' }); setMsg(`Refunded. Credit note ${r.result.credit_note}.`); })} />
                      <button class="b ghost sm" onClick={() => setRefund({ ...refund, amount: (refundable / 100).toFixed(2) })}>Full amount</button></div>
                  </fieldset>
                )}
                {(b.status === 'confirmed' || b.status === 'failed') && <div><Act label="Resend email to customer" busy={a.busy} onClick={() => act('resend-email', {}, () => setMsg('Email sent (see history).'))} /></div>}
              </div>
            </div>
          )}
          <div class="card">
            <h2>History</h2>
            {manager && (
              <div class="row" style="margin-bottom:.6rem"><input class="grow" placeholder="Add a note for the team" value={note} onInput={(e) => setNote((e.target as HTMLInputElement).value)} />
                <button class="b sm" disabled={!note.trim() || a.busy} onClick={() => act('note', { text: note }, () => setNote(''))}>Add</button></div>
            )}
            <ol class="timeline">
              {[...(b.events as any[])].reverse().map((e) => (
                <li class={'ev-' + e.type}><div class="muted small">{fmtDate(e.at)} · {e.actor}</div><div>{e.message}</div></li>
              ))}
            </ol>
          </div>
        </div>
      </div>
    </div>
  );
}

// ---------------- invoices ----------------

export function Invoices() {
  const [from, setFrom] = useState(daysAgo(89));
  const [to, setTo] = useState(today());
  const [kind, setKind] = useState<'' | 'invoice' | 'credit_note'>('');
  const [d, setD] = useState<any>(null);
  const a = useAsync<void>();
  useEffect(() => { a.run(async () => setD(await get(`/invoices?from=${from}&to=${to}${kind ? `&kind=${kind}` : ''}`))); }, [from, to, kind]);
  const totals = new Map<string, { total: number; vat: number }>();
  for (const i of d?.invoices ?? []) {
    if (i.voided_at) continue;
    const t = totals.get(i.currency) ?? { total: 0, vat: 0 };
    const sign = i.kind === 'credit_note' ? -1 : 1;
    t.total += sign * i.total_minor; t.vat += sign * i.vat_minor;
    totals.set(i.currency, t);
  }
  return (
    <div>
      <header class="ph">
        <div><h1>Invoices</h1><p class="muted">Issued automatically: an invoice when a booking is confirmed, a credit note for each refund. Numbers are sequential with no gaps; documents are never edited.</p></div>
        <Downloads path="/invoices" query={`from=${from}&to=${to}${kind ? `&kind=${kind}` : ''}`} csv />
      </header>
      <Range from={from} to={to} setFrom={setFrom} setTo={setTo}>
        <label>Type <Select value={kind} onChange={setKind} options={[['', 'All'], ['invoice', 'Invoices'], ['credit_note', 'Credit notes']]} /></label>
      </Range>
      <ErrorBox error={a.error} />
      {totals.size > 0 && <div class="kpis">{[...totals].map(([cur, t]) => <div class="kpi"><span>Net invoiced ({cur})</span><strong>{money(t.total, cur)}</strong><small>VAT shown {money(t.vat, cur)}</small></div>)}</div>}
      <div class="card flush">
        <table class="t">
          <thead><tr><th>Number</th><th>Type</th><th>Issued</th><th>Customer</th><th>Booking</th><th class="n">Total</th><th class="n">VAT</th><th></th></tr></thead>
          <tbody>
            {(d?.invoices ?? []).map((i: any) => (
              <tr>
                <td><a class="mono" href={`${BASE}/invoices/${i.id}/html`} target="_blank" rel="noopener">{i.number}</a></td>
                <td>{i.kind === 'invoice' ? 'Invoice' : <Badge tone="warn">Credit note</Badge>}{i.voided_at ? <> <Badge>Void</Badge></> : null}</td>
                <td>{i.issued_on}</td>
                <td>{i.customer_name}<div class="muted small">{i.customer_email}</div></td>
                <td>{i.booking_id ? <a class="mono" href={`#/bookings/${i.booking_id}`}>{i.booking_ref}</a> : '—'}</td>
                <td class="n">{i.kind === 'credit_note' ? '−' : ''}{money(i.total_minor, i.currency)}</td>
                <td class="n">{i.kind === 'credit_note' && i.vat_minor ? '−' : ''}{money(i.vat_minor, i.currency)}</td>
                <td class="n"><a href={`${BASE}/invoices/${i.id}/pdf`} aria-label={`Download ${i.number} as PDF`}>PDF</a></td>
              </tr>
            ))}
            {d && !d.invoices.length && <tr><td colSpan={8} class="muted">No invoices in this period.</td></tr>}
          </tbody>
        </table>
      </div>
    </div>
  );
}

// ---------------- accounting ----------------

function Reports({ from, to, accounts }: { from: string; to: string; accounts: any[] }) {
  const [d, setD] = useState<any>(null);
  const a = useAsync<void>();
  useEffect(() => { a.run(async () => setD(await get(`/accounting/reports?from=${from}&to=${to}`))); }, [from, to]);
  const name = (code: string) => accounts.find((x) => x.code === code)?.name ?? code;
  if (!d) return <ErrorBox error={a.error} />;
  return (
    <div class="stack">
      <Downloads path="/accounting/reports" query={`from=${from}&to=${to}`} />
      <div class="grid g2">
        {(d.profitAndLoss as any[]).map((p) => (
          <div class="card flush">
            <h3 class="pad">Profit and loss · {p.currency} <span class="muted small">{d.range.from} to {d.range.to}</span></h3>
            <table class="t compact">
              <tbody>
                <tr class="sec"><td colSpan={2}>Income</td></tr>
                {p.income.map((r: any) => <tr><td>{r.account} {name(r.account)}</td><td class="n">{money(r.amount, p.currency)}</td></tr>)}
                <tr class="sum"><td>Total income</td><td class="n">{money(p.totalIncome, p.currency)}</td></tr>
                <tr class="sec"><td colSpan={2}>Expenses</td></tr>
                {p.expenses.map((r: any) => <tr><td>{r.account} {name(r.account)}</td><td class="n">{money(r.amount, p.currency)}</td></tr>)}
                <tr class="sum"><td>Total expenses</td><td class="n">{money(p.totalExpenses, p.currency)}</td></tr>
                <tr class="grand"><td>{p.profit >= 0 ? 'Profit' : 'Loss'}</td><td class="n">{money(p.profit, p.currency)}</td></tr>
              </tbody>
            </table>
          </div>
        ))}
        {!d.profitAndLoss.length && <div class="card muted">No income or expenses in this period.</div>}
        <div class="card flush">
          <h3 class="pad">VAT <span class="muted small">{d.range.from} to {d.range.to}</span></h3>
          <table class="t compact"><thead><tr><th>Currency</th><th class="n">Charged</th><th class="n">Refunded</th><th class="n">Payable</th></tr></thead>
            <tbody>{(d.vat as any[]).map((v) => <tr><td>{v.currency}</td><td class="n">{money(v.charged, v.currency)}</td><td class="n">{money(v.reversed, v.currency)}</td><td class="n"><strong>{money(v.payable, v.currency)}</strong></td></tr>)}
              {!d.vat.length && <tr><td colSpan={4} class="muted">No VAT in this period.</td></tr>}</tbody></table>
          <p class="pad muted small">From account 2200. Your accountant files the return; this is the figure from the ledger.</p>
        </div>
      </div>
      <div class="card flush">
        <h3 class="pad">Trial balance · up to {d.range.to}</h3>
        <table class="t compact"><thead><tr><th>Account</th><th>Currency</th><th class="n">Debit</th><th class="n">Credit</th><th class="n">Balance</th></tr></thead>
          <tbody>{(d.trialBalance as any[]).map((r) => <tr><td><a href={`#/accounting/journal?account=${r.account}`}>{r.account}</a> {name(r.account)}</td><td>{r.currency}</td><td class="n">{money(r.debit, r.currency)}</td><td class="n">{money(r.credit, r.currency)}</td><td class="n">{money(r.balance, r.currency)}</td></tr>)}
            {[...new Set((d.trialBalance as any[]).map((r) => r.currency))].map((cur) => {
              const rows = (d.trialBalance as any[]).filter((r) => r.currency === cur);
              const dr = rows.reduce((s, r) => s + r.debit, 0), cr = rows.reduce((s, r) => s + r.credit, 0);
              return <tr class="sum"><td>Total</td><td>{cur}</td><td class="n">{money(dr, cur)}</td><td class="n">{money(cr, cur)}</td><td class="n">{dr === cr ? <Badge tone="ok">balanced</Badge> : <Badge tone="bad">out by {money(dr - cr, cur)}</Badge>}</td></tr>;
            })}
          </tbody></table>
      </div>
    </div>
  );
}

function Journal({ from, to, accounts, account, user }: { from: string; to: string; accounts: any[]; account: string; user: User }) {
  const [d, setD] = useState<any>(null);
  const [acc, setAcc] = useState(account);
  const [entry, setEntry] = useState<{ date: string; memo: string; lines: { account: string; debit: string; credit: string; currency: string }[] } | null>(null);
  const a = useAsync<void>();
  const load = () => a.run(async () => setD(await get(`/accounting/journal?from=${from}&to=${to}${acc ? `&account=${acc}` : ''}`)));
  useEffect(() => { load(); }, [from, to, acc]);
  const active = accounts.filter((x) => !x.archived);
  const newLine = () => ({ account: '', debit: '', credit: '', currency: 'GBP' });
  const sums = entry ? entry.lines.reduce((s, l) => ({ dr: s.dr + (Number(l.debit) || 0), cr: s.cr + (Number(l.credit) || 0) }), { dr: 0, cr: 0 }) : { dr: 0, cr: 0 };
  return (
    <div class="stack">
      <div class="row wrap between">
        <label class="row">Account <select value={acc} onChange={(e) => setAcc((e.target as HTMLSelectElement).value)}><option value="">All accounts</option>{accounts.map((x) => <option value={x.code}>{x.code} {x.name}</option>)}</select></label>
        <div class="row">
          <Downloads path="/accounting/journal" query={`from=${from}&to=${to}${acc ? `&account=${acc}` : ''}`} csv />
          {can(user, 'manager') && !entry && <button class="b primary" onClick={() => setEntry({ date: today(), memo: '', lines: [newLine(), newLine()] })}>New journal entry</button>}
        </div>
      </div>
      {entry && (
        <div class="card">
          <h2>New journal entry</h2>
          <div class="row wrap"><Field label="Date"><input type="date" value={entry.date} onChange={(e) => setEntry({ ...entry, date: (e.target as HTMLInputElement).value })} /></Field>
            <Field label="Description"><Text value={entry.memo} onInput={(v) => setEntry({ ...entry, memo: v })} placeholder="e.g. Office rent, December" /></Field></div>
          <table class="t compact">
            <thead><tr><th>Account</th><th class="n">Debit</th><th class="n">Credit</th><th>Currency</th><th></th></tr></thead>
            <tbody>{entry.lines.map((l, i) => {
              const set = (k: string, v: string) => setEntry({ ...entry, lines: entry.lines.map((x, j) => (j === i ? { ...x, [k]: v } : x)) });
              return (
                <tr>
                  <td><select value={l.account} onChange={(e) => set('account', (e.target as HTMLSelectElement).value)}><option value="">Choose…</option>{active.map((x) => <option value={x.code}>{x.code} {x.name}</option>)}</select></td>
                  <td><input inputMode="decimal" class="n" value={l.debit} onInput={(e) => set('debit', (e.target as HTMLInputElement).value)} /></td>
                  <td><input inputMode="decimal" class="n" value={l.credit} onInput={(e) => set('credit', (e.target as HTMLInputElement).value)} /></td>
                  <td><input class="mono" size={4} maxLength={3} value={l.currency} onInput={(e) => set('currency', (e.target as HTMLInputElement).value.toUpperCase())} /></td>
                  <td>{entry.lines.length > 2 && <button class="b ghost sm" onClick={() => setEntry({ ...entry, lines: entry.lines.filter((_, j) => j !== i) })}>Remove</button>}</td>
                </tr>
              );
            })}
              <tr class="sum"><td>Totals {Math.abs(sums.dr - sums.cr) < 0.005 && sums.dr > 0 ? <Badge tone="ok">balanced</Badge> : <Badge tone="warn">debits must equal credits</Badge>}</td><td class="n">{sums.dr.toFixed(2)}</td><td class="n">{sums.cr.toFixed(2)}</td><td colSpan={2}></td></tr>
            </tbody>
          </table>
          <div class="row" style="margin-top:.6rem">
            <button class="b sm" onClick={() => setEntry({ ...entry, lines: [...entry.lines, newLine()] })}>Add line</button>
            <span class="grow" />
            <button class="b ghost" onClick={() => setEntry(null)}>Cancel</button>
            <button class="b primary" disabled={a.busy} onClick={() => a.run(async () => { await post('/accounting/journal', entry); setEntry(null); await load(); })}>Post entry</button>
          </div>
          <p class="muted small">Posted entries cannot be edited or deleted. To correct a manual entry, reverse it and post a new one. Booking entries change only through the booking (refund or cancellation).</p>
        </div>
      )}
      <ErrorBox error={a.error} />
      <div class="card flush">
        <table class="t compact journal">
          <thead><tr><th>Date</th><th>Description</th><th>Account</th><th class="n">Debit</th><th class="n">Credit</th><th></th></tr></thead>
          {(d?.entries ?? []).map((e: any) => (
            <tbody class="entry">
              {e.lines.map((l: any, i: number) => (
                <tr>
                  {i === 0 && <td rowSpan={e.lines.length} class="nowrap">{e.date}</td>}
                  {i === 0 && <td rowSpan={e.lines.length}>{e.memo}<div class="muted small">{e.kind}{e.booking_ref ? <> · <a href={`#/bookings/${e.booking_id}`}>{e.booking_ref}</a></> : ''}{e.reverses ? ' · reversal' : ''} · {e.created_by}</div></td>}
                  <td>{l.account} {l.account_name}{l.memo && <div class="muted small">{l.memo}</div>}</td>
                  <td class="n">{l.debit ? money(l.debit, l.currency) : ''}</td>
                  <td class="n">{l.credit ? money(l.credit, l.currency) : ''}</td>
                  {i === 0 && <td rowSpan={e.lines.length} class="actions">{can(user, 'manager') && e.kind === 'manual' && !e.reverses && <button class="b ghost sm" disabled={a.busy} onClick={() => { if (confirm('Post a reversing entry dated today?')) a.run(async () => { await post(`/accounting/journal/${e.id}/reverse`); await load(); }); }}>Reverse</button>}</td>}
                </tr>
              ))}
            </tbody>
          ))}
          {d && !d.entries.length && <tbody><tr><td colSpan={6} class="muted">No entries in this period.</td></tr></tbody>}
        </table>
      </div>
    </div>
  );
}

function Accounts({ accounts, reload, user }: { accounts: any[]; reload: () => void; user: User }) {
  const [n, setN] = useState({ code: '', name: '', type: 'expense' });
  const a = useAsync<void>();
  return (
    <div class="stack">
      <div class="card flush">
        <table class="t compact">
          <thead><tr><th>Code</th><th>Name</th><th>Type</th><th></th></tr></thead>
          <tbody>{accounts.map((x) => (
            <tr class={x.archived ? 'muted' : ''}><td class="mono">{x.code}</td><td>{x.name} {x.system && <Badge>system</Badge>} {x.archived ? <Badge>archived</Badge> : null}</td><td>{x.type}</td>
              <td class="actions">{can(user, 'manager') && !x.system && <button class="b ghost sm" disabled={a.busy} onClick={() => a.run(async () => { await put(`/accounting/accounts/${x.code}`, { archived: !x.archived }); reload(); })}>{x.archived ? 'Restore' : 'Archive'}</button>}</td></tr>
          ))}</tbody>
        </table>
      </div>
      {can(user, 'manager') && (
        <div class="card">
          <h2>Add an account</h2>
          <div class="row wrap">
            <Field label="Code (4 digits)"><Text value={n.code} onInput={(v) => setN({ ...n, code: v })} mono /></Field>
            <Field label="Name"><Text value={n.name} onInput={(v) => setN({ ...n, name: v })} /></Field>
            <Field label="Type"><Select value={n.type} onChange={(v) => setN({ ...n, type: v })} options={['asset', 'liability', 'equity', 'income', 'expense']} /></Field>
            <button class="b primary" style="align-self:flex-end" disabled={a.busy} onClick={() => a.run(async () => { await post('/accounting/accounts', n); setN({ code: '', name: '', type: 'expense' }); reload(); })}>Add</button>
          </div>
          <ErrorBox error={a.error} />
        </div>
      )}
    </div>
  );
}

export function Accounting({ tab, user, query }: { tab?: string; user: User; query: URLSearchParams }) {
  const [from, setFrom] = useState(daysAgo(29));
  const [to, setTo] = useState(today());
  const [accounts, setAccounts] = useState<any[]>([]);
  const loadAccounts = () => get('/accounting/accounts').then((r) => setAccounts(r.accounts)).catch(() => {});
  useEffect(() => { loadAccounts(); }, []);
  const t = tab === 'journal' || tab === 'accounts' ? tab : 'reports';
  return (
    <div>
      <header class="ph"><div><h1>Accounting</h1><p class="muted">Double-entry ledger, posted automatically for every sale, supplier cost, card fee and refund. Export to Xero, QuickBooks or a spreadsheet as CSV.</p></div></header>
      <nav class="tabs-a">
        <a class={t === 'reports' ? 'on' : ''} href="#/accounting">Reports</a>
        <a class={t === 'journal' ? 'on' : ''} href="#/accounting/journal">Journal</a>
        <a class={t === 'accounts' ? 'on' : ''} href="#/accounting/accounts">Chart of accounts</a>
      </nav>
      {t !== 'accounts' && <Range from={from} to={to} setFrom={setFrom} setTo={setTo} />}
      {t === 'reports' && <Reports from={from} to={to} accounts={accounts} />}
      {t === 'journal' && <Journal from={from} to={to} accounts={accounts} account={query.get('account') || ''} user={user} />}
      {t === 'accounts' && <Accounts accounts={accounts} reload={loadAccounts} user={user} />}
    </div>
  );
}
