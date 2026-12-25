/** Writes one example of every PDF into a folder, to look at after a change: npx tsx apps/api/dev/pdf-samples.ts <folder> */
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { CompanySchema, type InvoiceDoc } from '@gracelink/core';
import { accountingPdf, bookingPdf, invoiceListPdf, invoicePdf, journalPdf, salesPdf, type BookingForPdf } from '../src/pdf/documents';

const out = process.argv[2] || 'pdf-samples';
mkdirSync(out, { recursive: true });
const company = CompanySchema.parse({ address: '1 Example Street\nLondon\nE1 1AA', companyNumber: '00000000', vatNumber: 'GB000000000', email: 'hello@example.com' });
const range = { from: '2027-01-01', to: '2027-01-31' };

const invoice: InvoiceDoc = {
  kind: 'invoice', number: 'INV-2027-000012', issued_on: '2027-01-05', currency: 'GBP', company, customer: { name: 'Sara Example', email: 'sara@example.com', phone: '+447000000000' },
  booking_ref: 'GLABCD1234', supplier_ref: 'X7K2PQ', lines: [{ description: 'Air travel: London (LHR) → Jeddah (JED), 13 Jan 2027, return 20 Jan 2027, 2 travellers', quantity: 1, amount: 78240, vat: 0 }, { description: 'GraceLink service', quantity: 1, amount: 4200, vat: 700, vat_rate: 20 }],
  total: 82440, vat_total: 700, paid: { method: 'card', amount: 82440, on: '2027-01-05' }, vat_note: 'Tour Operators’ Margin Scheme.', footer: 'Thank you for booking with GraceLink.', terms: 'Terms: gracelinktravel.com/terms',
};
const flight: BookingForPdf = {
  ref: 'GLABCD1234', category: 'flights', status: 'confirmed', summary: 'LHR → JED', total: { amount_minor: 82440, currency: 'GBP' }, airline_ref: 'X7K2PQ', test_mode: false, created_at: Date.UTC(2027, 0, 5), invoice: { number: 'INV-2027-000012' },
  offer: { id: '1', category: 'flights', provider_id: 'x', provider_name: 'x', price: 824.4, currency: 'GBP', airline: 'SV', airline_name: 'Saudia', flight_number: 'SV118', operated_by: 'Saudia, flyadeal', return_airline: 'BA', return_airline_name: 'British Airways', return_flight_number: 'BA132', origin: 'LHR', destination: 'JED', depart_at: '2027-01-13T21:35:00', arrive_at: '2027-01-14T06:50:00', duration: 375, stops: 0, return_depart_at: '2027-01-20T03:15:00', return_arrive_at: '2027-01-20T07:20:00', return_duration: 425, return_stops: 1, cabin: 'economy', baggage: '1 × 23 kg' },
  passengers: [{ name: 'MRS SARA EXAMPLE', type: 'adult', tickets: ['0652112345678'] }, { name: 'MR OMAR EXAMPLE', type: 'child', tickets: ['0652112345679'] }],
  conditions: ['Changes: allowed for a fee of 75.00 GBP before departure.', 'Refund: not refundable.'],
};
const hotel: BookingForPdf = {
  ...flight, category: 'hotels', airline_ref: '88120455', invoice: null, paid_to_supplier: true, passengers: [{ name: 'MR ALI EXAMPLE', type: 'guest', tickets: [] }],
  offer: { ...flight.offer, category: 'hotels', hotel_name: 'فندق المثال – Example Hotel Madinah', address: '12 King Faisal Road', city: 'Madinah', check_in: '2027-02-01', check_out: '2027-02-05', rooms: 1, guests: 2, room_name: 'Deluxe Double Room (City View)', board: 'Breakfast included', pay_at_hotel: [{ description: 'City tax', amount: 12.5, currency: 'EUR' }] },
  conditions: ['Free cancellation until 29 Jan 2027, 18:00.', 'يُرجى إحضار بطاقة الهوية عند الوصول (إلزامي).'],
};
const line = (account: string, currency = 'GBP') => ({ account, currency, debit: 123400, credit: 100, balance: 123300 });
const files: Record<string, Promise<Uint8Array>> = {
  invoice: invoicePdf(invoice),
  'credit-note': invoicePdf({ ...invoice, kind: 'credit_note', number: 'CN-2027-000003', credits: invoice.number, paid: null, voided_on: '2027-01-09' }),
  'flight-en': bookingPdf(flight, company, 'en'), 'flight-ar': bookingPdf(flight, company, 'ar'),
  'hotel-en': bookingPdf({ ...hotel, test_mode: true }, company, 'en'), 'hotel-ar': bookingPdf({ ...hotel, status: 'cancelled' }, company, 'ar'),
  sales: salesPdf({
    range, checkouts: 41, conversion: 0.56, statuses: [{ status: 'confirmed', n: 23 }, { status: 'needs_attention', n: 1 }], totals: [{ currency: 'GBP', bookings: 23, passengers: 40, sales: 1840050, cost: 1702000, margin: 138050, vat: 23008, fees: 29900 }],
    refunds: [{ currency: 'GBP', n: 1, amount: 41200 }], daily: Array.from({ length: 28 }, (_, i) => ({ day: `2027-01-${String(i + 1).padStart(2, '0')}`, currency: 'GBP', sales: (i * 7919) % 120000 })),
    routes: [{ route: 'LHR-JED', currency: 'GBP', bookings: 9, sales: 700000, margin: 52000 }], hotels: [{ hotel: 'Example Hotel Madinah', currency: 'GBP', bookings: 4, sales: 200000, margin: 20000 }], airlines: [{ airline: 'Saudia', currency: 'GBP', bookings: 9, sales: 700000 }], suppliers: [{ supplier: 'duffel', currency: 'GBP', bookings: 19, sales: 1640050, margin: 118050 }],
  }, company),
  accounting: accountingPdf({ range, accounts: [{ code: '4000', name: 'Ticket sales', type: 'income' }, { code: '5000', name: 'Supplier cost', type: 'expense' }], profitAndLoss: [{ currency: 'GBP', income: [{ account: '4000', amount: 1840050 }], expenses: [{ account: '5000', amount: 1702000 }], totalIncome: 1840050, totalExpenses: 1702000, profit: 138050 }], trialBalance: [line('4000'), line('5000')], vat: [{ currency: 'GBP', charged: 23008, reversed: 100, payable: 22908 }] }, company),
  invoices: invoiceListPdf(Array.from({ length: 60 }, (_, i) => ({ number: `INV-2027-${String(i + 1).padStart(6, '0')}`, kind: i % 9 === 8 ? 'credit_note' : 'invoice', issued_on: '2027-01-05', customer_name: i % 7 === 3 ? 'سارة أحمد' : 'Sara Example', booking_ref: 'GLABCD1234', currency: 'GBP', total_minor: 82440 + i, vat_minor: 700, voided_at: i === 8 ? 1 : null })), range, company),
  journal: journalPdf(Array.from({ length: 80 }, (_, i) => ({ entry_id: String(i >> 1), date: '2027-01-05', memo: `Sale GLABCD${i}`, account: i % 2 ? '4000' : '1200', account_name: i % 2 ? 'Ticket sales' : 'Stripe balance', debit: i % 2 ? 0 : 82440, credit: i % 2 ? 82440 : 0, currency: 'GBP', booking_ref: 'GLABCD1234' })), range, company),
};
for (const [name, pdf] of Object.entries(files)) { const b = await pdf; writeFileSync(join(out, `${name}.pdf`), b); console.log(name, `${Math.round(b.length / 1024)} KB`); }
