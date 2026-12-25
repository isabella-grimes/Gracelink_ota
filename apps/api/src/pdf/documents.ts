/** The PDFs people download: invoice, credit note, booking confirmation (English or Arabic) and the reports in the admin. */
import { formatMoney, type Account, type BookedTour, type Company, type InvoiceDoc, type NormalizedOffer, type ProfitAndLoss, type TrialBalanceRow, type VisaReport } from '@gracelink/core';
import { FALLBACK_PLACES } from '@gracelink/core/places';
import type { Color } from 'pdf-lib';
import { INK, LINE, ltr, MUTED, NAVY, PAPER, rtl, Sheet, TONES, type Cell, type Column } from './sheet';

export type PdfLang = 'en' | 'ar';

const contactLine = (c: Company) => [c.tradingName, c.email, c.phone, c.website.replace(/^https?:\/\//, '')].filter(Boolean).join('  ·  ');

/** "2027-01-05" as people in the UK write it. */
const ukDate = (iso: string) => { const at = Date.parse(`${iso.slice(0, 10)}T00:00:00Z`); return Number.isNaN(at) ? iso : new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' }).format(at); };

/** Logo on one side, what this is on the other. */
function head(s: Sheet, title: string, lines: [string, 'strong' | 'soft'][], tag?: { text: string; tone: 'ok' | 'warn' | 'bad' }) {
  const top = s.y;
  s.logo(40);
  let y = top - 4;
  y += s.put(title, s.width / 2, y, s.width / 2, { size: 19, bold: true, color: NAVY, align: 'end' });
  for (const [t, kind] of lines) y += s.put(t, s.width / 2, y, s.width / 2, { size: kind === 'strong' ? 11 : 9.5, bold: kind === 'strong', color: kind === 'strong' ? INK : MUTED, align: 'end' });
  if (tag) y += 4 + s.tag(tag.text, tag.tone, y + 4);
  s.y = Math.max(top + 40, y) + 12;
  s.rule(s.y, NAVY, 1.4);
  s.y += 14;
}

/** Two blocks side by side, each a small title and lines (the first one bold). */
function pair(s: Sheet, a: { h: string; lines: string[] }, b: { h: string; lines: string[] }) {
  const w = s.width / 2 - 10;
  s.need(80);
  const col = (x: { h: string; lines: string[] }, at: number) => {
    let y = s.y + s.put(x.h, at, s.y, w, { size: 8.5, color: MUTED }) + 1;
    x.lines.filter(Boolean).forEach((l, i) => { y += s.put(l, at, y, w, { size: 10, bold: i === 0, auto: 'dir' }); });
    return y;
  };
  s.y = Math.max(col(a, 0), col(b, s.width / 2 + 10)) + 14;
}

/** Totals at the far side: label and amount, the last one large. */
function totals(s: Sheet, rows: { label: string; value: string; grand?: boolean; soft?: boolean }[]) {
  const w = Math.min(270, s.width), at = s.width - w;
  s.need(rows.length * 20 + 10);
  for (const r of rows) {
    if (r.grand) { s.rule(s.y + 2, NAVY, 1.2, at, w); s.y += 7; }
    const size = r.grand ? 12.5 : r.soft ? 8.5 : 10;
    const h = s.put(r.label, at, s.y, w * 0.62, { size, bold: r.grand, color: r.grand ? INK : MUTED });
    s.put(r.value, at + w * 0.5, s.y, w * 0.5, { size, bold: r.grand, color: r.soft ? MUTED : INK, align: 'end' });
    s.y += h + 3;
  }
  s.y += 8;
}

// ---------------- invoice and credit note (always in English: the UK company's legal document) ----------------

export async function invoicePdf(d: InvoiceDoc): Promise<Uint8Array> {
  const c = d.company, credit = d.kind === 'credit_note', name = credit ? 'Credit note' : 'Invoice';
  const m = (minor: number) => formatMoney(minor, d.currency);
  const s = await Sheet.create({ title: `${name} ${d.number}`, author: c.tradingName, footer: contactLine(c) });
  head(s, name, [[d.number, 'strong'], [`Issued ${ukDate(d.issued_on)}`, 'soft'], ...(d.credits ? [[`Corrects invoice ${d.credits}`, 'soft'] as [string, 'soft']] : [])],
    d.test ? { text: 'TEST: not a real sale', tone: 'bad' } : d.voided_on ? { text: `VOID since ${ukDate(d.voided_on)}: the refund failed`, tone: 'bad' } : credit ? undefined : d.paid ? { text: 'Paid', tone: 'ok' } : undefined);
  pair(s, { h: 'From', lines: [c.legalName, ...c.address.split('\n'), c.companyNumber && `Company no. ${c.companyNumber}`, c.vatNumber && `VAT no. ${c.vatNumber}`, c.licences].filter(Boolean) as string[] },
    { h: 'Billed to', lines: [d.customer.name, d.customer.email, d.customer.phone ?? ''] });
  pair(s, { h: 'Booking', lines: [d.booking_ref] }, { h: d.supplier_ref ? 'Supplier reference' : '', lines: [d.supplier_ref ?? ''] });
  s.table([{ label: 'Description', w: 6 }, { label: 'Qty', w: 0.9, align: 'end' }, { label: 'VAT', w: 2, align: 'end' }, { label: 'Amount', w: 2, align: 'end' }],
    d.lines.map((l) => [l.description, String(l.quantity), l.vat ? { t: m(l.vat), sub: l.vat_rate != null ? `${l.vat_rate}% included` : undefined } : '–', m(l.amount)]));
  totals(s, [
    { label: 'Total excluding VAT', value: m(d.total - d.vat_total) }, { label: 'VAT', value: m(d.vat_total) },
    { label: credit ? 'Total credited' : 'Total', value: m(d.total), grand: true },
    ...(d.paid ? [{ label: `Paid by ${d.paid.method} on ${ukDate(d.paid.on)}`, value: m(d.paid.amount), soft: true }] : []),
  ]);
  for (const t of [d.vat_note, ...(d.notes ?? []), d.footer, d.terms]) if (t) s.para(t, { size: 8.5, color: MUTED });
  return s.save();
}

// ---------------- booking confirmation ----------------

/** What the booking page shows (booking.ts, publicBooking). */
export interface BookingForPdf {
  ref: string; category?: string; status: string; summary: string; offer: NormalizedOffer & { tour?: BookedTour }; total: { amount_minor: number; currency: string };
  airline_ref: string | null; passengers: { name: string; type: string; tickets: string[] }[]; conditions: string[]; test_mode: boolean; created_at: number;
  invoice: { number: string } | null; paid_to_supplier?: boolean; pickup?: string;
}

const WORDS = {
  en: {
    title: 'Booking confirmation', confirmed: 'Confirmed', cancelled: 'CANCELLED: not valid for travel', test: 'TEST BOOKING: not valid for travel', booked: 'Booked on', ref: 'GraceLink booking reference',
    ref_flights: 'Airline booking reference', ref_hotels: 'Hotel confirmation number', ref_tours: 'Booking number at the tour partner',
    use_flights: 'Check in with the airline using this reference and your passport.', use_hotels: 'Show this confirmation and your passport or ID when you check in.',
    use_tours: 'This is not your ticket. Your ticket comes in a separate email from our tour partner: take that one with you.',
    outbound: 'Outbound', back: 'Return', direct: 'Direct', stop: '1 stop', stops: '{n} stops', hm: '{h} h {m} min', baggage: 'Baggage', cabin: 'Cabin',
    economy: 'Economy', premium: 'Premium economy', premium_economy: 'Premium economy', business: 'Business', first: 'First', localTimes: 'All times are local.', operated: 'Operated by',
    in: 'Check-in', out: 'Check-out', nights: 'Nights', rooms: 'Rooms', guests: 'Guests', room: 'Room', board: 'Board', address: 'Address', due: 'To pay at the hotel',
    date: 'Date', time: 'Start time', option: 'Option', pax: 'Travellers', pickup: 'Pickup', meet: 'Meeting point', operator: 'Tour operator',
    who_flights: 'Passengers', who_hotels: 'Guests', who_tours: 'Booked by', name: 'Name', type: 'Type', ticket: 'E-ticket number',
    adult: 'Adult', child: 'Child', infant_without_seat: 'Infant on lap', guest: 'Lead guest', booker: 'Booker',
    paid: 'Total paid', invoice: 'Invoice', partner: 'The card payment was taken by our booking partner.', rules_flights: 'Fare rules', rules_hotels: 'Booking conditions', rules_tours: 'Booking conditions',
    help: 'Need help? Contact us with your booking reference.', page: 'Page {n} of {m}',
    ADULT: 'Adult', CHILD: 'Child', INFANT: 'Infant', YOUTH: 'Youth', SENIOR: 'Senior', TRAVELER: 'Traveller',
  },
  ar: {
    title: 'تأكيد الحجز', confirmed: 'مؤكد', cancelled: 'ملغى: غير صالح للسفر', test: 'حجز تجريبي: غير صالح للسفر', booked: 'تاريخ الحجز', ref: 'رقم حجز جريس لينك',
    ref_flights: 'مرجع الحجز لدى شركة الطيران', ref_hotels: 'رقم تأكيد الفندق', ref_tours: 'رقم الحجز لدى شريك الجولات',
    use_flights: 'سجّل وصولك لدى شركة الطيران بهذا المرجع وجواز سفرك.', use_hotels: 'أظهر هذا التأكيد مع جواز السفر أو الهوية عند تسجيل الوصول.',
    use_tours: 'هذه الورقة ليست تذكرتك. تصلك التذكرة في رسالة منفصلة من شريك الجولات لدينا، فاصطحبها معك.',
    outbound: 'الذهاب', back: 'العودة', direct: 'مباشر', stop: 'توقف واحد', stops: 'عدد التوقفات: {n}', hm: '{h} س {m} د', baggage: 'الأمتعة', cabin: 'الدرجة',
    economy: 'السياحية', premium: 'السياحية الممتازة', premium_economy: 'السياحية الممتازة', business: 'رجال الأعمال', first: 'الأولى', localTimes: 'جميع الأوقات بالتوقيت المحلي.', operated: 'تُشغّلها',
    in: 'تسجيل الوصول', out: 'تسجيل المغادرة', nights: 'الليالي', rooms: 'الغرف', guests: 'الضيوف', room: 'الغرفة', board: 'الوجبات', address: 'العنوان', due: 'يُدفع في الفندق',
    date: 'التاريخ', time: 'وقت البدء', option: 'الخيار', pax: 'المسافرون', pickup: 'مكان الاصطحاب', meet: 'نقطة اللقاء', operator: 'منظّم الجولة',
    who_flights: 'المسافرون', who_hotels: 'الضيوف', who_tours: 'صاحب الحجز', name: 'الاسم', type: 'الفئة', ticket: 'رقم التذكرة الإلكترونية',
    adult: 'بالغ', child: 'طفل', infant_without_seat: 'رضيع في الحضن', guest: 'الضيف الرئيسي', booker: 'صاحب الحجز',
    paid: 'إجمالي المدفوع', invoice: 'الفاتورة', partner: 'استلم شريك الحجز لدينا مبلغ البطاقة.', rules_flights: 'شروط السعر', rules_hotels: 'شروط الحجز', rules_tours: 'شروط الحجز',
    help: 'هل تحتاج إلى مساعدة؟ تواصل معنا واذكر رقم حجزك.', page: 'صفحة {n} من {m}',
    ADULT: 'بالغ', CHILD: 'طفل', INFANT: 'رضيع', YOUTH: 'شاب', SENIOR: 'كبير السن', TRAVELER: 'مسافر',
  },
} as const;

export async function bookingPdf(b: BookingForPdf, company: Company, lang: PdfLang): Promise<Uint8Array> {
  const w = WORDS[lang] as Record<string, string>, ar = lang === 'ar', o = b.offer;
  const kind = b.category === 'hotels' || b.category === 'tours' ? b.category : 'flights';
  const v = (x: string) => (ar ? ltr(x) : x);
  const day = (iso?: string) => {
    const at = Date.parse(`${(iso || '').slice(0, 10)}T00:00:00Z`);
    return Number.isNaN(at) ? '' : new Intl.DateTimeFormat(ar ? 'ar-u-ca-gregory-nu-latn' : 'en-GB', { weekday: 'short', day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' }).format(at);
  };
  const money = (minor: number, cur: string) => v(formatMoney(minor, cur));
  const s = await Sheet.create({ title: `${WORDS.en.title} ${b.ref}`, author: company.tradingName, rtl: ar, footer: ar ? ltr(contactLine(company)) : contactLine(company), pageText: w.page });

  head(s, w.title, [[v(b.ref), 'strong'], [`${w.booked} ${day(new Date(b.created_at).toISOString())}`, 'soft']],
    b.status === 'cancelled' ? { text: w.cancelled, tone: 'bad' } : b.test_mode ? { text: w.test, tone: 'bad' } : { text: w.confirmed, tone: 'ok' });

  if (b.airline_ref) {
    s.box(0, s.y, s.width, 60, PAPER);
    s.put(w[`ref_${kind}`], 14, s.y + 9, s.width - 28, { size: 9, color: MUTED });
    s.put(v(b.airline_ref), 14, s.y + 21, s.width - 28, { size: 20, bold: true, color: NAVY });
    s.y += 68;
  }
  s.para(w[`use_${kind}`], { size: 9.5, color: MUTED, gap: 4 });

  if (kind === 'flights') flight(s, o, w, day, v);
  else {
    s.heading(kind === 'hotels' ? o.hotel_name || b.summary : o.title || b.summary);
    facts(s, kind === 'hotels' ? hotelFacts(o, w, day) : tourFacts(o, b.pickup, w, day, v));
  }

  if (b.passengers.length) {
    s.heading(w[`who_${kind}`]);
    const tickets = b.passengers.some((p) => p.tickets.length);
    s.table([{ label: w.name, w: 4 }, { label: w.type, w: 2 }, ...(tickets ? [{ label: w.ticket, w: 3 }] : [])],
      b.passengers.map((p) => [{ t: p.name, bold: true }, w[p.type] ?? p.type, ...(tickets ? [p.tickets.join('\n') || '–'] : [])]));
  }

  totals(s, [{ label: w.paid, value: money(b.total.amount_minor, b.total.currency), grand: true }, ...(b.invoice ? [{ label: w.invoice, value: v(b.invoice.number), soft: true }] : [])]);
  if (b.paid_to_supplier) s.para(w.partner, { size: 9, color: MUTED });
  if (b.conditions.length) {
    s.heading(w[`rules_${kind}`]);
    for (const c of b.conditions) s.para(`•  ${c}`, { size: 9, auto: true, gap: 2 });
    s.y += 6;
  }
  s.heading(w.help, company.licences ? 68 : 48);
  s.para([company.phone, company.email, company.website.replace(/^https?:\/\//, '')].filter(Boolean).map(v).join('   ·   '), { size: 10 });
  if (company.licences) s.para(company.licences, { size: 8.5, color: MUTED });
  return s.save();
}

type Words = Record<string, string>;

function flight(s: Sheet, o: NormalizedOffer, w: Words, day: (iso?: string) => string, v: (x: string) => string) {
  const city = (code?: string) => { const p = FALLBACK_PLACES.find((x) => x.code === code); return p ? (s.o.rtl ? p.city.ar : p.city.en) : ''; };
  const time = (iso?: string) => (iso && iso.length >= 16 ? v(iso.slice(11, 16)) : '');
  const leg = (name: string, f: { airline?: string; no?: string; by?: string }, dep?: string, arr?: string, from = '', to = '', mins?: number, stops?: number) => {
    if (!dep) return;
    s.need(120);
    const line = s.y + 10; // the airline and its flight number at the other end of the heading's line
    s.heading(`${name}  ·  ${day(dep)}`);
    const flown = [f.airline, f.no].filter(Boolean).map((x) => v(x!)).join('  ');
    if (flown) s.y = Math.max(s.y, line + 5 + s.put(flown, s.width * 0.48, line, s.width * 0.52, { size: 10, bold: true, align: 'end' }));
    const h = 66, top = s.y, third = s.width / 3;
    s.box(0, top, s.width, h, PAPER);
    const end = (at: number, t: string, code: string, align: 'start' | 'end') => {
      s.put(t, at, top + 8, third - 14, { size: 17, bold: true, align });
      s.put([city(code), v(code)].filter(Boolean).join('  '), at, top + 36, third - 14, { size: 10, color: MUTED, align });
    };
    end(14, time(dep), from, 'start');
    const later = arr ? Math.round((Date.parse(`${arr.slice(0, 10)}T00:00Z`) - Date.parse(`${dep.slice(0, 10)}T00:00Z`)) / 86400_000) : 0;
    end(2 * third, `${time(arr)}${later > 0 ? ` ${v(`+${later}`)}` : ''}`, to, 'end');
    const mid = { size: 9, color: MUTED, align: 'center' } as const;
    if (mins) s.put(w.hm.replace('{h}', String(Math.floor(mins / 60))).replace('{m}', String(mins % 60)), third, top + 11, third, mid);
    s.rule(top + 31, MUTED, 0.8, third + 14, third - 28);
    if (stops != null) s.put(stops === 0 ? w.direct : stops === 1 ? w.stop : w.stops.replace('{n}', String(stops)), third, top + 36, third, mid);
    s.y += h + 8;
    if (f.by) s.para(`${w.operated} ${v(f.by)}`, { size: 9, color: MUTED, gap: 1 });
  };
  const airline = o.airline_name || o.airline;
  leg(w.outbound, { airline, no: o.flight_number, by: o.operated_by }, o.depart_at, o.arrive_at, o.origin, o.destination, o.duration, o.stops);
  // bookings made before the way back had its own number say nothing about it
  const home = o.return_airline ? o.return_airline_name || o.return_airline : o.return_flight_number ? airline : undefined;
  leg(w.back, { airline: home, no: o.return_flight_number, by: o.return_operated_by }, o.return_depart_at, o.return_arrive_at, o.destination, o.origin, o.return_duration, o.return_stops);
  const line = [o.cabin ? `${w.cabin}: ${w[o.cabin] ?? v(o.cabin)}` : '', o.baggage ? `${w.baggage}: ${v(o.baggage)}` : ''].filter(Boolean).join('   ·   ');
  if (line) s.para(line, { size: 10, gap: 1 });
  s.para(w.localTimes, { size: 8.5, color: MUTED });
}

function hotelFacts(o: NormalizedOffer, w: Words, day: (iso?: string) => string): [string, string][] {
  const nights = o.check_in && o.check_out ? Math.max(1, Math.round((Date.parse(o.check_out) - Date.parse(o.check_in)) / 86400_000)) : 0;
  return [
    [w.address, [o.address, o.city].filter(Boolean).join(', ')], [w.in, day(o.check_in)], [w.out, day(o.check_out)], [w.nights, nights ? String(nights) : ''],
    [w.rooms, o.rooms ? String(o.rooms) : ''], [w.guests, o.guests ? String(o.guests) : ''], [w.room, o.room_name ?? ''], [w.board, o.board ?? ''],
    [w.due, (o.pay_at_hotel ?? []).map((x) => `${x.description}: ${x.amount} ${x.currency}`).join('\n')],
  ];
}

function tourFacts(o: BookingForPdf['offer'], pickup: string | undefined, w: Words, day: (iso?: string) => string, v: (x: string) => string): [string, string][] {
  const t = o.tour;
  return [
    [w.date, day(t?.date)], [w.time, t?.start_time ? v(t.start_time) : ''], [w.option, t?.option_title ?? ''], [w.pax, (t?.pax ?? []).filter((p) => p.count > 0).map((p) => `${p.count} × ${w[p.band] ?? p.band}`).join(', ')],
    [w.pickup, pickup ?? ''], [w.meet, pickup ? '' : (t?.start ?? []).map((p) => [p.name, p.text].filter(Boolean).join('\n')).join('\n')], [w.operator, t?.operator ?? ''],
  ];
}

/** Label and value lines; empty ones are left out. */
function facts(s: Sheet, rows: [string, string][]) {
  const lw = 130;
  for (const [label, value] of rows) {
    if (!value) continue;
    s.need(Math.min(200, s.wrap(value, s.width - lw, { size: 10, auto: 'dir' }).length * 14.2) + 8);
    const h = Math.max(s.put(label, 0, s.y, lw - 10, { size: 9.5, color: MUTED }), s.put(value, lw, s.y, s.width - lw, { size: 10, auto: 'dir' }));
    s.y += h + 3; s.rule(s.y, LINE, 0.5); s.y += 4;
  }
  s.y += 4;
}

// ---------------- reports for the office ----------------

export interface Period { from: string; to: string }
const n = (minor: number, cur: string) => formatMoney(minor, cur);
const num = (label: string, w = 2): Column => ({ label, w, align: 'end' });

async function report(company: Company, title: string, r: Period, landscape = false): Promise<Sheet> {
  const s = await Sheet.create({ title: `${title} ${r.from} to ${r.to}`, author: company.tradingName, landscape, footer: `${company.legalName}  ·  made on ${new Date().toISOString().slice(0, 16).replace('T', ' ')} UTC` });
  head(s, title, [[`${ukDate(r.from)} to ${ukDate(r.to)}`, 'strong'], [company.legalName, 'soft']]);
  return s;
}

/** The answer of /sales/summary. */
export interface SalesSummary {
  range: Period; checkouts: number; conversion: number | null; statuses: { status: string; n: number }[];
  totals: { currency: string; bookings: number; passengers: number; sales: number; cost: number; margin: number; vat: number; fees: number | null }[];
  refunds: { currency: string; n: number; amount: number }[]; daily: { day: string; currency: string; sales: number }[];
  routes: { route: string; currency: string; bookings: number; sales: number; margin: number }[]; hotels: { hotel: string; currency: string; bookings: number; sales: number; margin: number }[];
  airlines: { airline: string; currency: string; bookings: number; sales: number }[]; suppliers: { supplier: string; currency: string; bookings: number; sales: number; margin: number }[];
}

export async function salesPdf(d: SalesSummary, company: Company): Promise<Uint8Array> {
  const s = await report(company, 'Sales report', d.range);
  if (!d.totals.length) s.para('No confirmed sales in this period.', { color: MUTED });
  for (const t of d.totals) {
    const refund = d.refunds.find((r) => r.currency === t.currency), c = t.currency;
    s.heading(`Sales in ${c}`);
    s.table([{ label: 'Measure', w: 5 }, num('Amount', 3)], [
      [{ t: 'Sales', sub: `${t.bookings} booking${t.bookings === 1 ? '' : 's'}, ${t.passengers} traveller${t.passengers === 1 ? '' : 's'}` }, n(t.sales, c)], ['Supplier cost', n(t.cost, c)],
      [{ t: 'Gross margin', sub: t.sales ? `${((t.margin / t.sales) * 100).toFixed(1)}% of sales` : undefined, bold: true }, { t: n(t.margin, c), bold: true }],
      ['VAT in margin', n(t.vat, c)], ['Card fees', t.fees == null ? '—' : n(t.fees, c)], [{ t: 'Net margin', sub: 'margin less VAT and card fees', bold: true }, { t: t.fees == null ? '—' : n(t.margin - t.vat - t.fees, c), bold: true }],
      [{ t: 'Refunds', sub: `${refund?.n ?? 0} refund${refund?.n === 1 ? '' : 's'}` }, n(refund?.amount ?? 0, c)],
    ]);
    const days = new Map(d.daily.filter((x) => x.currency === c).map((x) => [x.day, x.sales]));
    const all: number[] = [];
    for (let at = Date.parse(d.range.from), end = Date.parse(d.range.to); at <= end && all.length < 400; at += 86400_000) all.push(days.get(new Date(at).toISOString().slice(0, 10)) ?? 0);
    if (all.length > 1) { s.need(140); s.para(`Sales per day (${c})`, { size: 9.5, bold: true, gap: 2 }); s.bars(all, 80, d.range.from, d.range.to, `Highest day: ${n(Math.max(...all), c)}`); }
  }
  s.heading('Checkouts');
  s.para(`${d.checkouts} started${d.conversion == null ? '' : `, ${(d.conversion * 100).toFixed(1)}% confirmed`}. ${d.statuses.map((x) => `${x.status.replace(/_/g, ' ')}: ${x.n}`).join(', ')}`, { size: 9.5 });
  if (d.routes.length) { s.heading('Top routes'); s.table([{ label: 'Route', w: 4 }, num('Bookings', 1.6), num('Sales'), num('Margin')], d.routes.map((x) => [x.route ?? '–', String(x.bookings), n(x.sales, x.currency), n(x.margin, x.currency)])); }
  if (d.hotels.length) { s.heading('Top hotels'); s.table([{ label: 'Hotel', w: 4 }, num('Bookings', 1.6), num('Sales'), num('Margin')], d.hotels.map((x) => [x.hotel ?? '–', String(x.bookings), n(x.sales, x.currency), n(x.margin, x.currency)])); }
  if (d.airlines.length) { s.heading('Airlines'); s.table([{ label: 'Airline', w: 4 }, num('Bookings', 1.6), num('Sales')], d.airlines.map((x) => [x.airline ?? '–', String(x.bookings), n(x.sales, x.currency)])); }
  if (d.suppliers.length) { s.heading('Suppliers'); s.table([{ label: 'Supplier', w: 4 }, num('Bookings', 1.6), num('Sales'), num('Margin')], d.suppliers.map((x) => [x.supplier, String(x.bookings), n(x.sales, x.currency), n(x.margin, x.currency)])); }
  return s.save();
}

export async function accountingPdf(d: { range: Period; accounts: Account[]; profitAndLoss: ProfitAndLoss[]; trialBalance: TrialBalanceRow[]; vat: { currency: string; charged: number; reversed: number; payable: number }[] }, company: Company): Promise<Uint8Array> {
  const s = await report(company, 'Accounting report', d.range);
  const name = (code: string) => `${code}  ${d.accounts.find((a) => a.code === code)?.name ?? ''}`;
  if (!d.profitAndLoss.length && !d.trialBalance.length) s.para('Nothing was booked in this period.', { color: MUTED });
  for (const p of d.profitAndLoss) {
    const c = p.currency, bold = (label: string, v: number): Cell[] => [{ t: label, bold: true }, { t: n(v, c), bold: true }];
    s.heading(`Profit and loss (${c})`);
    s.table([{ label: 'Account', w: 5 }, num('Amount', 2)], [
      ...p.income.map((x): Cell[] => [name(x.account), n(x.amount, c)]), bold('Total income', p.totalIncome),
      ...p.expenses.map((x): Cell[] => [name(x.account), n(x.amount, c)]), bold('Total expenses', p.totalExpenses), bold(p.profit < 0 ? 'Loss' : 'Profit', p.profit),
    ]);
  }
  if (d.vat.length) { s.heading('VAT'); s.table([{ label: 'Currency', w: 2 }, num('Charged'), num('Reversed'), num('Payable')], d.vat.map((x) => [x.currency, n(x.charged, x.currency), n(x.reversed, x.currency), { t: n(x.payable, x.currency), bold: true }])); }
  if (d.trialBalance.length) {
    s.heading(`Trial balance on ${ukDate(d.range.to)}`);
    const cur = [...new Set(d.trialBalance.map((x) => x.currency))];
    s.table([{ label: 'Account', w: 5 }, num('Debit'), num('Credit'), num('Balance')], cur.flatMap((c) => {
      const rows = d.trialBalance.filter((x) => x.currency === c), sum = (k: 'debit' | 'credit' | 'balance') => rows.reduce((a, x) => a + x[k], 0);
      return [...rows.map((x): Cell[] => [name(x.account), n(x.debit, c), n(x.credit, c), n(x.balance, c)]), [`Total ${c}`, n(sum('debit'), c), n(sum('credit'), c), n(sum('balance'), c)].map((t): Cell => ({ t, bold: true }))];
    }));
  }
  return s.save();
}

export interface InvoiceRow { number: string; kind: string; issued_on: string; customer_name: string; booking_ref: string | null; currency: string; total_minor: number; vat_minor: number; voided_at: number | null }

/** Said on the paper itself, so nobody takes a cut list for the whole period. */
const cut = (s: Sheet, n: number, limit: number, what: string) => { if (n >= limit) s.para(`Only the newest ${limit.toLocaleString('en-GB')} ${what} are listed. Choose a shorter period to see all of them.`, { size: 9.5, bold: true, color: TONES.bad[1] }); };

export async function invoiceListPdf(rows: InvoiceRow[], r: Period, company: Company, limit = Infinity): Promise<Uint8Array> {
  const s = await report(company, 'Invoices and credit notes', r);
  cut(s, rows.length, limit, 'documents');
  const sums = new Map<string, { total: number; vat: number }>();
  const signed = rows.map((x) => ({ ...x, sign: x.kind === 'credit_note' ? -1 : 1 }));
  for (const x of signed) if (!x.voided_at) { const t = sums.get(x.currency) ?? { total: 0, vat: 0 }; t.total += x.sign * x.total_minor; t.vat += x.sign * x.vat_minor; sums.set(x.currency, t); }
  s.table([{ label: 'Number', w: 2.5 }, { label: 'Issued', w: 1.6 }, { label: 'Customer', w: 3 }, { label: 'Booking', w: 1.9 }, num('Total', 2), num('VAT', 1.6)],
    signed.map((x) => [{ t: x.number, sub: x.voided_at ? 'void' : x.kind === 'credit_note' ? 'credit note' : undefined }, x.issued_on, x.customer_name, x.booking_ref ?? '–', n(x.sign * x.total_minor, x.currency), n(x.sign * x.vat_minor, x.currency)]),
    { size: 8.5, empty: 'No invoices in this period.' });
  if (sums.size) totals(s, [...sums].flatMap(([c, t]) => [{ label: `Net invoiced (${c})`, value: n(t.total, c), grand: true }, { label: 'VAT shown', value: n(t.vat, c), soft: true }]));
  return s.save();
}

export interface JournalRow { date: string; memo: string; account: string; account_name: string | null; debit: number; credit: number; currency: string; booking_ref: string | null; entry_id: string }

export async function journalPdf(rows: JournalRow[], r: Period, company: Company, limit = Infinity): Promise<Uint8Array> {
  const s = await report(company, 'Journal', r, true);
  cut(s, rows.length, limit, 'lines');
  let last = '';
  s.table([{ label: 'Date', w: 1.3 }, { label: 'Description', w: 4.4 }, { label: 'Booking', w: 1.6 }, { label: 'Account', w: 3.4 }, num('Debit', 1.7), num('Credit', 1.7)],
    rows.map((x) => { const first = x.entry_id !== last; last = x.entry_id; return [first ? x.date : '', first ? x.memo : '', first ? x.booking_ref ?? '' : '', `${x.account}  ${x.account_name ?? ''}`, x.debit ? n(x.debit, x.currency) : '', x.credit ? n(x.credit, x.currency) : '']; }),
    { size: 8, empty: 'No entries in this period.' });
  return s.save();
}

// ---------------- visa report (one page, English and Arabic side by side) ----------------

/** The same sheet as the preview on the site (apps/web/src/scripts/visa-report.ts). */
export async function visaReportPdf(r: VisaReport): Promise<Uint8Array> {
  const s = await Sheet.create({ title: `${r.title.en} ${r.reference}`, author: 'GraceLink Travel & Tourism', framed: true });
  const both = (w: { en: string; ar: string }) => (w.en === w.ar ? w.en : `${w.en}  /  ${rtl(w.ar)}`);

  s.logo(42);
  const top = s.y, half = s.width / 2;
  let y = top;
  y += s.put(r.title.en, half, y, half, { size: 14.5, bold: true, color: NAVY, align: 'end' });
  y += s.put(r.title.ar, half, y, half, { size: 12.5, bold: true, color: NAVY, align: 'end', auto: 'dir' });
  s.y = Math.max(y, top + 42) + 9;
  s.rule(s.y, NAVY, 1.4);
  s.y += 9;
  s.put(`Reference: ${r.reference}`, 0, s.y, half, { size: 9, color: MUTED });
  s.put(r.checked.en, half, s.y, half, { size: 9, color: MUTED, align: 'end' });
  s.y += 13;
  s.put(rtl(r.checked.ar), 0, s.y, s.width, { size: 9, color: MUTED, align: 'end' });
  s.y += 18;

  if (r.test) {
    s.box(0, s.y, s.width, 22, TONES.bad[0]);
    s.put(both(r.test), 0, s.y + 4, s.width, { size: 10, bold: true, color: TONES.bad[1], align: 'center' });
    s.y += 28;
  }

  const tone = TONES[r.permitted === true ? 'ok' : r.permitted === false ? 'bad' : 'warn'];
  s.box(0, s.y, s.width, 42, tone[0]);
  s.sign(r.permitted === true ? 'yes' : r.permitted === false ? 'no' : 'unknown', 14, s.y + 11, 20, tone[1]);
  s.put(r.verdict.en, 42, s.y + 9, half, { size: 16, bold: true, color: tone[1] });
  s.put(r.verdict.ar, half, s.y + 9, half - 14, { size: 16, bold: true, color: tone[1], align: 'end', auto: 'dir' });
  s.y += 50;

  // the same words in both languages, side by side
  const col = half - 10;
  const pairOf = (w: { en: string; ar: string }, st: { size: number; color: Color; bold?: boolean }, at = 0) =>
    Math.max(s.put(w.en, at, s.y, col - at, st), s.put(w.ar, half + 10, s.y, col - at, { ...st, align: 'end', auto: 'dir' }));
  for (const a of r.advice) {
    const color = TONES[a.tone][1];
    s.box(0, s.y + 4, 4.5, 4.5, color, undefined, 2.2);
    s.box(s.width - 4.5, s.y + 4, 4.5, 4.5, color, undefined, 2.2);
    s.y += pairOf(a.text, { size: 9, color: INK, bold: true }, 11) + 2.5;
  }
  if (r.advice.length) s.y += 6;

  // who made it, at the foot of the sheet; the rows share the room that is left
  const lines = r.offices.map((o) => `${o.name.en}: ${o.phones.join(', ')}`);
  const foot = s.height - 42 - 18 - lines.length * 12;
  const small = { size: 8, color: MUTED };
  const notesH = r.notes.reduce((h, n) => h + 3 + Math.max(s.wrap(n.en, col, small).length, s.wrap(n.ar, col, { ...small, auto: 'dir' }).length) * 8 * 1.42, 0);

  // label, value, the same label in Arabic
  const side = s.width * 0.27, mid = s.width - 2 * side, size = 9.6;
  const textH = r.rows.reduce((h, row) => h + s.wrap(both(row.value), mid - 12, { size, bold: true, auto: 'dir' }).length * size * 1.42, 0);
  const pad = Math.max(1.2, Math.min(4.6, (foot - s.y - notesH - 18 - textH) / (2 * r.rows.length)));
  r.rows.forEach((row, i) => {
    const h = s.wrap(both(row.value), mid - 12, { size, bold: true, auto: 'dir' }).length * size * 1.42 + 2 * pad;
    if (i % 2 === 0) s.box(0, s.y, s.width, h, PAPER, undefined, 3);
    s.put(row.label.en, 8, s.y + pad, side - 8, { size, color: MUTED });
    s.put(both(row.value), side + 6, s.y + pad, mid - 12, { size, bold: true, align: 'center', auto: 'dir' });
    s.put(row.label.ar, s.width - side, s.y + pad, side - 8, { size, color: MUTED, align: 'end', auto: 'dir' });
    s.y += h;
  });
  s.y += 10;
  for (const n of r.notes) s.y += pairOf(n, small) + 3;

  s.y = Math.max(s.y + 4, foot);
  s.rule(s.y, LINE, 0.8);
  s.y += 7;
  s.put('GraceLink Travel & Tourism', 0, s.y, half, { size: 9, bold: true, color: NAVY });
  s.put(r.website, half, s.y, half, { size: 9, bold: true, color: NAVY, align: 'end' });
  lines.forEach((l, i) => s.put(l, 0, s.y + 13 + i * 12, s.width, { size: 8.6, color: INK }));
  return s.save();
}
