/**
 * Invoices and credit notes. An invoice is a frozen copy (JSON) made when a booking is confirmed;
 * it is never edited afterwards. Corrections and refunds are credit notes that refer to it.
 * The HTML rendering is print-ready (A4) and needs no script, so "Print → Save as PDF" gives a PDF.
 */
import { formatMoney } from './money';
import type { Company } from './types';

export interface InvoiceLine {
  description: string;
  quantity: number;
  /** minor units, VAT included */
  amount: number;
  /** VAT included in amount (minor units) */
  vat: number;
  vat_rate?: number;
}

export interface InvoiceDoc {
  kind: 'invoice' | 'credit_note';
  number: string;
  issued_on: string; // YYYY-MM-DD
  currency: string;
  company: Company;
  customer: { name: string; email: string; phone?: string };
  booking_ref: string;
  supplier_ref?: string; // airline booking reference (PNR)
  /** the invoice a credit note corrects */
  credits?: string;
  /** a credit note whose refund failed: the number stays used, the document no longer counts */
  voided_on?: string;
  /** made while a supplier or Stripe was in test mode: no real sale */
  test?: boolean;
  lines: InvoiceLine[];
  total: number;
  vat_total: number;
  paid: { method: string; amount: number; on: string } | null;
  notes?: string[];
  vat_note?: string;
  footer?: string;
  terms?: string;
}

export function invoiceNumber(prefix: string, year: number, seq: number): string {
  return `${prefix}-${year}-${String(seq).padStart(6, '0')}`;
}

/** Sanity checks before an invoice is stored: lines add up, VAT within amounts. */
export function checkInvoice(d: InvoiceDoc): void {
  const sum = d.lines.reduce((a, l) => a + l.amount, 0);
  const vat = d.lines.reduce((a, l) => a + l.vat, 0);
  if (sum !== d.total) throw new Error(`Invoice lines (${sum}) do not add up to the total (${d.total})`);
  if (vat !== d.vat_total) throw new Error('Invoice VAT lines do not add up');
  if (d.lines.some((l) => l.vat < 0 || l.vat > Math.abs(l.amount))) throw new Error('Invalid VAT on an invoice line');
}

const esc = (s: unknown) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
const nl2br = (s: string) => esc(s).replace(/\n/g, '<br>');

/** A complete, self-contained HTML document for the invoice (no scripts, no external requests). */
export function renderInvoiceHtml(d: InvoiceDoc): string {
  const m = (minor: number) => esc(formatMoney(minor, d.currency));
  const title = d.kind === 'credit_note' ? 'Credit note' : 'Invoice';
  const c = d.company;
  const net = d.total - d.vat_total;
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="robots" content="noindex"><title>${esc(title)} ${esc(d.number)}</title>
<style>
@page{size:A4;margin:16mm}
*{box-sizing:border-box}body{font:14px/1.45 system-ui,-apple-system,"Segoe UI",Roboto,Arial,sans-serif;color:#141a2e;margin:0;background:#f4f5f8}
.doc{max-width:820px;margin:24px auto;background:#fff;padding:40px 44px;border-radius:12px;box-shadow:0 2px 18px rgba(14,23,53,.08)}
header{display:flex;justify-content:space-between;gap:24px;align-items:flex-start;border-bottom:2px solid #0e1735;padding-bottom:18px}
h1{font-size:26px;margin:0 0 6px;letter-spacing:.02em}.muted{color:#5d6578}.small{font-size:12px}
.brand{font-weight:800;font-size:18px;color:#0e1735}.gold{color:#b68a2c}
.grid{display:grid;grid-template-columns:1fr 1fr;gap:24px;margin:22px 0}
table{width:100%;border-collapse:collapse;margin-top:8px}th,td{text-align:left;padding:10px 8px;border-bottom:1px solid #e6e8ef;vertical-align:top}
th{font-size:11px;text-transform:uppercase;letter-spacing:.06em;color:#5d6578}td.n,th.n{text-align:right;white-space:nowrap}
.totals{margin-left:auto;width:320px;margin-top:14px}.totals div{display:flex;justify-content:space-between;padding:5px 0}
.totals .grand{border-top:2px solid #0e1735;font-weight:800;font-size:17px;padding-top:9px}
.tag{display:inline-block;padding:3px 10px;border-radius:99px;background:#e9f6ee;color:#156b3f;font-weight:700;font-size:12px}
.tag.cn{background:#fdf0e6;color:#8a4b12}.tag.void{background:#fde8e8;color:#9b1c1c}
footer{margin-top:30px;border-top:1px solid #e6e8ef;padding-top:14px}
.print{text-align:center;color:#5d6578;font-size:12px;margin:0 0 24px}
@media print{body{background:#fff}.doc{box-shadow:none;margin:0;padding:0;max-width:none}.print{display:none}}
</style></head><body><main class="doc">
<header>
  <div><div class="brand">${esc(c.tradingName)}</div><div class="muted small">${esc(c.legalName)}</div>
    <div class="small">${nl2br(c.address)}</div>
    ${c.companyNumber ? `<div class="small">Company no. ${esc(c.companyNumber)}</div>` : ''}
    ${c.vatNumber ? `<div class="small">VAT no. ${esc(c.vatNumber)}</div>` : ''}
    ${c.licences ? `<div class="small">${esc(c.licences)}</div>` : ''}
  </div>
  <div style="text-align:right"><h1>${esc(title)}</h1>
    <div><strong>${esc(d.number)}</strong></div><div class="muted">Issued ${esc(d.issued_on)}</div>
    ${d.credits ? `<div class="muted">Corrects invoice ${esc(d.credits)}</div>` : ''}
    ${d.test ? '<div style="margin-top:8px"><span class="tag void">TEST: not a real sale</span></div>' : ''}
    <div style="margin-top:8px">${d.voided_on ? `<span class="tag void">VOID since ${esc(d.voided_on)}: the refund failed</span>` : d.kind === 'credit_note' ? '<span class="tag cn">Credit note</span>' : d.paid ? '<span class="tag">Paid</span>' : ''}</div>
  </div>
</header>
<section class="grid">
  <div><div class="muted small">Billed to</div><strong>${esc(d.customer.name)}</strong><div>${esc(d.customer.email)}</div>${d.customer.phone ? `<div>${esc(d.customer.phone)}</div>` : ''}</div>
  <div><div class="muted small">Booking</div><strong>${esc(d.booking_ref)}</strong>${d.supplier_ref ? `<div>Airline reference: <strong>${esc(d.supplier_ref)}</strong></div>` : ''}</div>
</section>
<table><thead><tr><th>Description</th><th class="n">Qty</th><th class="n">VAT</th><th class="n">Amount</th></tr></thead><tbody>
${d.lines.map((l) => `<tr><td>${nl2br(l.description)}</td><td class="n">${l.quantity}</td><td class="n">${l.vat ? m(l.vat) + (l.vat_rate != null ? ` <span class="muted small">(${l.vat_rate}% incl.)</span>` : '') : '—'}</td><td class="n">${m(l.amount)}</td></tr>`).join('')}
</tbody></table>
<div class="totals">
  <div><span class="muted">Total excluding VAT</span><span>${m(net)}</span></div>
  <div><span class="muted">VAT</span><span>${m(d.vat_total)}</span></div>
  <div class="grand"><span>${d.kind === 'credit_note' ? 'Total credited' : 'Total'}</span><span>${m(d.total)} ${esc(d.currency)}</span></div>
  ${d.paid ? `<div class="muted small"><span>Paid by ${esc(d.paid.method)} on ${esc(d.paid.on)}</span><span>${m(d.paid.amount)}</span></div>` : ''}
</div>
${d.vat_note ? `<p class="small muted">${esc(d.vat_note)}</p>` : ''}
${(d.notes || []).map((n) => `<p class="small">${nl2br(n)}</p>`).join('')}
<footer class="small muted">${d.footer ? `<p>${nl2br(d.footer)}</p>` : ''}${d.terms ? `<p>${nl2br(d.terms)}</p>` : ''}
<p>${esc(c.tradingName)}${c.email ? ' · ' + esc(c.email) : ''}${c.phone ? ' · ' + esc(c.phone) : ''}${c.website ? ' · ' + esc(c.website) : ''}</p></footer>
</main><p class="print"><a href="pdf">Download PDF</a></p></body></html>`;
}
