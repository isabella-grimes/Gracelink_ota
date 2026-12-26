/** The PDFs themselves: what is written on them, in both languages, and what must never be. */
import { describe, expect, it } from 'vitest';
import { CompanySchema, normalizeTamreer, visaReport, type InvoiceDoc } from '@gracelink/core';
import { accountingPdf, bookingPdf, invoiceListPdf, invoicePdf, journalPdf, salesPdf, visaReportPdf, type BookingForPdf } from '../src/pdf/documents';
import { Sheet } from '../src/pdf/sheet';
import { pdfText } from './pdf-text';

const company = CompanySchema.parse({ address: '1 Example Street\nLondon', companyNumber: '01234567', vatNumber: 'GB123456789', email: 'hello@example.com' });
const range = { from: '2027-01-01', to: '2027-01-31' };
const invoice: InvoiceDoc = {
  kind: 'invoice', number: 'GLT-2027-000042', issued_on: '2027-01-05', currency: 'GBP', company, customer: { name: 'Zoë Łukasz', email: 'zoe@example.com' }, booking_ref: 'GLABCD1234', supplier_ref: 'X7K2PQ',
  lines: [{ description: 'Air travel: LHR → JED', quantity: 1, amount: 47600, vat: 0 }, { description: 'Booking service fee', quantity: 1, amount: 2400, vat: 400, vat_rate: 20 }],
  total: 50000, vat_total: 400, paid: { method: 'card', amount: 50000, on: '2027-01-05' }, notes: ['A note'], terms: 'Our terms apply.',
};
const flight: BookingForPdf = {
  ref: 'GLABCD1234', category: 'flights', status: 'confirmed', summary: 'LHR → JED', total: { amount_minor: 82440, currency: 'GBP' }, airline_ref: 'X7K2PQ', test_mode: false, created_at: Date.UTC(2027, 0, 5), invoice: { number: 'GLT-2027-000042' },
  offer: { id: '1', category: 'flights', provider_id: 'x', provider_name: 'x', price: 824.4, currency: 'GBP', airline_name: 'Saudia', flight_number: 'SV 118', origin: 'LHR', destination: 'JED', depart_at: '2027-01-13T21:35:00', arrive_at: '2027-01-14T06:50:00', duration: 375, stops: 0, return_depart_at: '2027-01-20T03:15:00', return_arrive_at: '2027-01-20T07:20:00', return_duration: 425, return_stops: 1, cabin: 'economy' },
  passengers: [{ name: 'MRS SARA KHAN', type: 'adult', tickets: ['0652112345678'] }], conditions: ['Refund: not refundable.'],
};
const words = async (p: Promise<Uint8Array>) => { const r = await pdfText(await p); return { ...r, flat: r.text.replace(/\s+/g, ' ') }; };

describe('PDF documents', () => {
  it('writes an invoice with company, customer, lines and totals', async () => {
    const r = await words(invoicePdf(invoice));
    expect(r.title).toBe('Invoice GLT-2027-000042');
    for (const t of ['Invoice', 'GLT-2027-000042', 'Issued 5 January 2027', 'Paid', 'Grace Link Travel & Tourism Company Ltd.', 'Company no. 01234567', 'VAT no. GB123456789', 'Zoë Łukasz', 'Air travel: LHR → JED', '£476.00', '20% included', '£496.00', '£500.00', 'Our terms apply.', 'Page 1 of 1']) expect(r.flat).toContain(t);
    expect(r.text).not.toContain('□');
  });

  it('marks a credit note, and one whose refund failed as void', async () => {
    const cn: InvoiceDoc = { ...invoice, kind: 'credit_note', number: 'GLTCN-2027-000001', credits: invoice.number, paid: null };
    const r = await words(invoicePdf(cn));
    for (const t of ['Credit note', 'Corrects invoice GLT-2027-000042', 'Total credited']) expect(r.flat).toContain(t);
    expect(r.flat).not.toContain('VOID');
    expect((await words(invoicePdf({ ...cn, voided_on: '2027-01-09' }))).flat).toContain('VOID since 9 January 2027: the refund failed');
  });

  it('writes a flight confirmation in English', async () => {
    const r = await words(bookingPdf(flight, company, 'en'));
    for (const t of ['Booking confirmation', 'GLABCD1234', 'Confirmed', 'X7K2PQ', 'Wed, 13 January 2027', '21:35', '06:50 +1', 'London LHR', 'Jeddah JED', '6 h 15 min', 'Direct', '1 stop', 'Saudia SV 118', 'Economy', 'MRS SARA KHAN', '0652112345678', '£824.40', 'Refund: not refundable.']) expect(r.flat).toContain(t);
  });

  it('writes it in Arabic, with letters the font has and names left as they are', async () => {
    const r = await words(bookingPdf(flight, company, 'ar'));
    for (const t of ['GLABCD1234', 'X7K2PQ', '21:35', 'MRS SARA KHAN', '0652112345678', '£824.40', 'Refund: not refundable.']) expect(r.flat).toContain(t);
    expect(r.text).toMatch(/[\u0600-\u06ff\ufb50-\ufeff]/);
    expect(r.flat).not.toMatch(/Booking confirmation|Outbound|Passengers|□|\?/);
  });

  it('puts mixed Arabic and English in the order it is read', async () => {
    const s = await Sheet.create({ title: 't', author: 'a', rtl: true });
    const seen = (line: string, rtl = true) => (s as any).runs(line, false, rtl).map((x: { text: string }) => x.text);
    const flat = seen('رقم الحجز GL12 (مؤكد)').join('');
    expect(flat.indexOf('GL12')).toBeGreaterThan(flat.indexOf('مؤكد')); // the end of the sentence is on the left
    expect(seen('12 King Road', false)).toEqual(['12 King Road']);
    expect((s as any).rtlOf('12 King Road', 'dir')).toBe(false);
    expect((s as any).rtlOf('فندق King', 'dir')).toBe(true);
  });

  it('says on the paper that a cancelled or test booking is not valid', async () => {
    expect((await words(bookingPdf({ ...flight, status: 'cancelled', airline_ref: null }, company, 'en'))).flat).toContain('CANCELLED: not valid for travel');
    const t = (await words(bookingPdf({ ...flight, test_mode: true }, company, 'en'))).flat;
    expect(t).toContain('TEST BOOKING: not valid for travel');
    expect(t).not.toContain('Confirmed');
  });

  it('writes a hotel stay and a tour, and says a tour confirmation is not the ticket', async () => {
    const hotel = await words(bookingPdf({ ...flight, category: 'hotels', invoice: null, paid_to_supplier: true, passengers: [{ name: 'MR ALI KHAN', type: 'guest', tickets: [] }], offer: { ...flight.offer, category: 'hotels', hotel_name: 'Example Hotel', address: '12 King Faisal Road', city: 'Madinah', check_in: '2027-02-01', check_out: '2027-02-05', rooms: 1, guests: 2, room_name: 'Double Room', pay_at_hotel: [{ description: 'City tax', amount: 12.5, currency: 'EUR' }] } }, company, 'en'));
    for (const t of ['Example Hotel', '12 King Faisal Road, Madinah', 'Mon, 1 February 2027', 'Double Room', 'City tax: 12.5 EUR', 'Lead guest', 'taken by our booking partner']) expect(hotel.flat).toContain(t);
    const tour = await words(bookingPdf({ ...flight, category: 'tours', invoice: null, paid_to_supplier: true, passengers: [{ name: 'Zoe Khan', type: 'booker', tickets: [] }], offer: { ...flight.offer, category: 'tours', title: 'Old town walk', tour: { code: 'x', date: '2027-02-01', start_time: '09:00', option: 'a', option_title: 'Morning', pax: [{ band: 'ADULT', count: 2 }], start: [{ name: 'Main gate', text: 'By the clock' }], confirmation: 'instant' } } as any }, company, 'en'));
    for (const t of ['Old town walk', '09:00', 'Morning', '2 × Adult', 'Main gate', 'This is not your ticket']) expect(tour.flat).toContain(t);
    expect(tour.flat).not.toMatch(/viator|airline|E-ticket/i);
  });

  it('carries a long list on over pages with the column names again', async () => {
    const rows = Array.from({ length: 120 }, (_, i) => ({ number: `GLT-2027-${String(i + 1).padStart(6, '0')}`, kind: i === 1 ? 'credit_note' : 'invoice', issued_on: '2027-01-05', customer_name: 'Sara', booking_ref: null, currency: 'GBP', total_minor: 1000, vat_minor: 100, voided_at: i === 2 ? 1 : null }));
    const r = await words(invoiceListPdf(rows, range, company));
    expect(r.pages.length).toBeGreaterThan(2);
    for (const p of r.pages.slice(0, 3)) expect(p).toContain('NUMBER');
    for (const x of rows) expect(r.text).toContain(x.number);
    expect(r.flat).toContain('£1,170.00'); // 118 invoices less one credit note; the void one is left out
    expect(r.flat).not.toContain('Only the newest');
    expect((await words(invoiceListPdf(rows, range, company, 120))).flat).toContain('Only the newest 120 documents are listed');
  });

  it('writes the reports, also when there is nothing in them', async () => {
    const none = { range, checkouts: 0, conversion: null, statuses: [], totals: [], refunds: [], daily: [], routes: [], hotels: [], airlines: [], suppliers: [] };
    expect((await words(salesPdf(none, company))).flat).toContain('No confirmed sales in this period.');
    expect((await words(accountingPdf({ range, accounts: [], profitAndLoss: [], trialBalance: [], vat: [] }, company))).flat).toContain('Nothing was booked in this period.');
    expect((await words(journalPdf([], range, company))).flat).toContain('No entries in this period.');
  });

  it('never fails on odd names, long words or letters no font has', async () => {
    const name = `\u202e${'W'.repeat(300)} 😀 名前 \u0000 <b>x</b>\n محمد`;
    const r = await words(invoicePdf({ ...invoice, customer: { name, email: '' }, lines: [{ ...invoice.lines[0], description: name.repeat(12) }], total: 47600, vat_total: 0 }));
    expect(r.flat).toContain('<b>x</b>');
    expect(r.text).not.toContain('□');
    await expect(bookingPdf({ ...flight, passengers: [], offer: { ...flight.offer, depart_at: 'soon', arrive_at: undefined } }, company, 'ar')).resolves.toBeInstanceOf(Uint8Array);
  });

  it('keeps Arabic letters right in every document, whatever was written before it', async () => {
    // a dotted letter is drawn with the plain one, which must still be known by its own name in the next person's document
    const line = async (name: string) => { const r = await words(invoicePdf({ ...invoice, customer: { name, email: '' } })); expect(r.text).not.toContain('□'); expect(r.flat).toContain([...name].reverse().join('')); };
    await line('ضضض ظظظ غغغ خخخ ششش');
    await line('صصص ططط ععع ححح سسس');
  });

  it('keeps a visa report on one page, also at its longest', async () => {
    const data = { iqamaNumber: '2000000000', visaNumber: '1000000000', fullName: 'A VERY LONG SAMPLE NAME THAT DOES NOT FIT ON ONE LINE OF THE REPORT AT ALL', passportNumber: 'AA0000001', status: { en: 'Active', ar: 'سارية', code: '2' }, type: { en: 'Multiple', ar: 'متعددة', code: '2' }, duration: 180, returnBeforeGre: '2027-01-05', returnBeforeHij: 14480727, insideKingdom: false, issueDateGre: '2026-12-01', issueDateHij: 14480621, birthDateGre: '1990-01-01', birthDateHij: 14100604, iqamaExpiryGre: '2027-01-01', iqamaExpiryHij: 14480723, premium: false };
    const offices = ['United Kingdom', 'Saudi Arabia', 'Third office'].map((en) => ({ name: { en, ar: en }, phones: ['+44 7000 000000', '+44 7000 000001', '+44 7000 000002', '+44 7000 000003'] }));
    const report = visaReport(normalizeTamreer('er', { success: true, permittedToEnter: false, data }), { reference: 'VCSAMPLE0001', at: Date.UTC(2026, 11, 26), test: true, offices, website: 'https://gracelinktravel.com' });
    expect(report.advice).toHaveLength(3);
    const r = await words(visaReportPdf(report));
    expect(r.pages).toHaveLength(1);
    expect(r.title).toBe('Exit/Re-Entry Visa Report VCSAMPLE0001');
    for (const t of ['Not Permitted to Enter', 'TEST DATA', 'VCSAMPLE0001', '1448-07-27', 'before the return-before date', 'not a government document', 'Third office']) expect(r.flat).toContain(t);
    expect(r.text).not.toContain('□');
  });
});
