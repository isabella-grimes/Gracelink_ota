/**
 * Direct selling: what GraceLink sells itself (tickets issued through a booking supplier such as
 * Duffel, paid on gracelinktravel.com), as opposed to affiliate offers that redirect to a partner.
 */
import * as z from 'zod';
import { exponent } from './money';

// ---------------- the offer, as the server keeps it ----------------

/** Public part of a directly bookable offer: safe to send to the browser. */
export interface DirectOfferPublic {
  supplier: string; // e.g. 'duffel'
  expires_at?: string;
  /** passport (or another document) is needed for every passenger */
  documents_required: boolean;
  refundable?: boolean;
  changeable?: boolean;
  /** hotels: cancelling is free until then (ISO time) */
  free_cancel_until?: string;
  /** passenger types the supplier priced, in order: adult | child | infant_without_seat; for hotels one "guest" per room */
  passenger_types: string[];
  test_mode: boolean;
  /** the supplier takes the card payment itself (it is the seller on the card statement) */
  paid_to_supplier?: boolean;
}

/** Server-only part: never leaves the backend (supplier cost, supplier ids). */
export interface DirectOfferPrivate {
  connector_id: string;
  supplier_offer_id: string;
  supplier_amount_minor: number;
  supplier_currency: string;
  /** the supplier's passenger ids, matching passenger_types */
  supplier_passenger_ids: string[];
  markup_minor: number;
  rule_id?: string;
  /** the supplier's lowest allowed public selling price */
  min_sell_minor?: number;
  /** the supplier takes the customer's card itself: this amount is the final price, commission included */
  hosted?: boolean;
}

// ---------------- traveller input ----------------

const NAME = /^[A-Za-z][A-Za-z' -]{0,48}[A-Za-z]$|^[A-Za-z]$/;
const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use YYYY-MM-DD').refine((s) => !Number.isNaN(Date.parse(s + 'T00:00:00Z')), 'Invalid date');

export const PassengerInputSchema = z.object({
  type: z.enum(['adult', 'child', 'infant_without_seat']),
  title: z.enum(['mr', 'ms', 'mrs', 'miss', 'dr']),
  given_name: z.string().trim().regex(NAME, 'Use the Latin letters exactly as in the passport'),
  family_name: z.string().trim().regex(NAME, 'Use the Latin letters exactly as in the passport'),
  gender: z.enum(['m', 'f']),
  born_on: isoDate,
  /** ISO 3166-1 alpha-2, when the supplier needs it */
  nationality: z.string().regex(/^[A-Z]{2}$/, 'Two-letter country code').optional(),
  document: z.object({
    type: z.literal('passport').default('passport'),
    number: z.string().trim().regex(/^[A-Z0-9]{5,20}$/i, 'Passport number: 5–20 letters or digits').transform((s) => s.toUpperCase()),
    issuing_country: z.string().regex(/^[A-Z]{2}$/, 'Two-letter country code'),
    expires_on: isoDate,
  }).optional(),
});
export type PassengerInput = z.infer<typeof PassengerInputSchema>;

/** Hotels: the lead guest of one room. */
export const GuestInputSchema = PassengerInputSchema.pick({ title: true, given_name: true, family_name: true }).extend({ type: z.literal('guest') });
export type GuestInput = z.infer<typeof GuestInputSchema>;

/** Who travels: passengers on a flight, or one lead guest per hotel room. */
export const TravellerInputSchema = z.discriminatedUnion('type', [PassengerInputSchema.extend({ type: z.literal('adult') }), PassengerInputSchema.extend({ type: z.literal('child') }), PassengerInputSchema.extend({ type: z.literal('infant_without_seat') }), GuestInputSchema]);
export type TravellerInput = z.infer<typeof TravellerInputSchema>;
export const isGuest = <T extends { type: string }>(p: T): p is Extract<T, { type: 'guest' }> => p.type === 'guest';

export const ContactInputSchema = z.object({
  email: z.string().trim().toLowerCase().email().max(200),
  /** E.164, e.g. +447350490078 */
  phone: z.string().trim().regex(/^\+[1-9]\d{6,14}$/, 'Phone in international format, e.g. +447350490078'),
});
export type ContactInput = z.infer<typeof ContactInputSchema>;

/** Age in whole years on a given day (for checking passenger types against dates of birth). */
export function ageOn(bornOn: string, on: string): number {
  const b = new Date(bornOn + 'T00:00:00Z'), d = new Date(on + 'T00:00:00Z');
  let age = d.getUTCFullYear() - b.getUTCFullYear();
  if (d.getUTCMonth() < b.getUTCMonth() || (d.getUTCMonth() === b.getUTCMonth() && d.getUTCDate() < b.getUTCDate())) age--;
  return age;
}

/** Problems with the passengers for an offer, as messages for the traveller (empty = fine). */
export function checkPassengers(ps: PassengerInput[], expectedTypes: string[], firstDeparture: string, lastDeparture: string, documentsRequired: boolean, today: string): string[] {
  const errs: string[] = [];
  if (ps.length !== expectedTypes.length) return [`Expected ${expectedTypes.length} passengers`];
  ps.forEach((p, i) => {
    const n = `Passenger ${i + 1}`;
    if (p.type !== expectedTypes[i]) errs.push(`${n}: expected ${expectedTypes[i].replace(/_/g, ' ')}`);
    if (p.born_on > today) errs.push(`${n}: date of birth is in the future`);
    const age = ageOn(p.born_on, firstDeparture);
    if (p.type === 'adult' && age < 12) errs.push(`${n}: adults must be 12 or older on the travel date`);
    if (p.type === 'child' && (age < 2 || age > 11)) errs.push(`${n}: children must be 2–11 on the travel date`);
    if (p.type === 'infant_without_seat' && ageOn(p.born_on, lastDeparture) >= 2) errs.push(`${n}: infants must be under 2 for the whole trip`);
    if (documentsRequired && !p.document) errs.push(`${n}: passport details are required for this flight`);
    if (p.document && p.document.expires_on <= lastDeparture) errs.push(`${n}: the passport must be valid after the last flight`);
  });
  const adults = ps.filter((p) => p.type === 'adult').length;
  if (ps.filter((p) => p.type === 'infant_without_seat').length > adults) errs.push('Each infant must travel with an adult');
  return errs;
}

// ---------------- selling setup (Admin → Selling) ----------------

export const MarkupRuleSchema = z.object({
  id: z.string().regex(/^[a-z0-9_-]{1,40}$/),
  active: z.boolean().default(true),
  label: z.string().max(80).default(''),
  /** empty list = any */
  suppliers: z.array(z.string().max(40)).max(20).default([]),
  airlines: z.array(z.string().regex(/^[A-Z0-9]{2}$/)).max(50).default([]),
  origins: z.array(z.string().regex(/^[A-Z]{3}$/)).max(100).default([]),
  destinations: z.array(z.string().regex(/^[A-Z]{3}$/)).max(100).default([]),
  cabins: z.array(z.enum(['economy', 'premium', 'business', 'first'])).max(4).default([]),
  /** percentage of the supplier price */
  percent: z.number().min(0).max(50).default(0),
  /** fixed amount per booking, in major units of the supplier currency */
  fixed: z.number().min(0).max(10000).default(0),
  /** fixed amount per passenger, in major units */
  perPassenger: z.number().min(0).max(1000).default(0),
  minMarkup: z.number().min(0).max(10000).default(0),
  maxMarkup: z.number().min(0).max(100000).default(0), // 0 = no cap
});
export type MarkupRule = z.infer<typeof MarkupRuleSchema>;

export const VAT_TREATMENTS = ['none', 'margin_inclusive'] as const;

export const CompanySchema = z.object({
  legalName: z.string().max(160).default('Grace Link Travel & Tourism Company Ltd.'),
  tradingName: z.string().max(160).default('GraceLink Travel & Tourism'),
  address: z.string().max(400).default(''),
  country: z.string().regex(/^[A-Z]{2}$/).default('GB'),
  companyNumber: z.string().max(40).default(''),
  vatNumber: z.string().max(40).default(''),
  email: z.string().max(200).default(''),
  phone: z.string().max(60).default('+44 7350 490078'),
  website: z.string().max(200).default('https://gracelinktravel.com'),
  /** ATOL / ABTA / IATA numbers or other licences, printed on invoices */
  licences: z.string().max(300).default(''),
});
export type Company = z.infer<typeof CompanySchema>;

/** A link the site may put in an href: a path on this site, or an https:// URL (never javascript:, data:, //host…). */
export function isSafeLink(u: string): boolean {
  return /^\/(?![\/\\])[^\s]*$/.test(u) || /^https:\/\/[^\s/?#\\]+(?:[/?#][^\s]*)?$/i.test(u);
}

export const SellSetupSchema = z.object({
  /** master switch: show "Book now" on directly bookable offers */
  enabled: z.boolean().default(false),
  company: CompanySchema.prefault({}),
  markupRules: z.array(MarkupRuleSchema).max(200).default([]),
  /** used when no rule matches */
  defaultMarkup: MarkupRuleSchema.omit({ id: true, active: true, label: true, suppliers: true, airlines: true, origins: true, destinations: true, cabins: true }).prefault({}),
  /** round the selling price up to whole units (e.g. £412.37 → £413) */
  roundUp: z.boolean().default(true),
  vat: z.object({
    /**
     * How VAT applies to GraceLink's margin (markup + fees). "none": no VAT is charged (e.g. not
     * VAT-registered, or zero-rated international passenger transport). "margin_inclusive": the
     * margin includes VAT at `rate` (e.g. the Tour Operators' Margin Scheme). Your accountant
     * decides which applies; nothing here is tax advice.
     */
    treatment: z.enum(VAT_TREATMENTS).default('none'),
    rate: z.number().min(0).max(30).default(20),
    /** printed on invoices, e.g. the wording your accountant gives you */
    note: z.string().max(300).default(''),
    /**
     * Show VAT as a separate amount on customer invoices. Leave off for margin-scheme sales,
     * where VAT is usually not shown to the customer (ask your accountant).
     */
    showOnInvoice: z.boolean().default(false),
  }).prefault({}),
  invoices: z.object({
    prefix: z.string().regex(/^[A-Z0-9]{1,8}$/).default('GLT'),
    creditPrefix: z.string().regex(/^[A-Z0-9]{1,8}$/).default('GLTCN'),
    footer: z.string().max(600).default('Thank you for booking with GraceLink Travel.'),
    terms: z.string().max(2000).default(''),
  }).prefault({}),
  checkout: z.object({
    /** where the "Terms and conditions" checkbox links to */
    termsUrl: z.string().trim().max(300).refine(isSafeLink, 'Use a page on this site (e.g. /terms/) or an https:// link').default('/terms/'),
    /** keep passport numbers this many days after the last flight, then erase them */
    passportRetentionDays: z.number().int().min(1).max(3650).default(90),
    /** currencies customers may be charged in (the offer's currency must be one of them) */
    chargeCurrencies: z.array(z.string().regex(/^[A-Z]{3}$/).refine((c) => exponent(c) === 2, 'Only currencies with 2 decimals can be charged')).min(1).default(['GBP', 'USD', 'EUR', 'SAR']),
  }).prefault({}),
  /** base currency of the books (reports are also shown per transaction currency) */
  baseCurrency: z.string().regex(/^[A-Z]{3}$/).default('GBP'),
});
export type SellSetup = z.infer<typeof SellSetupSchema>;

// ---------------- bookings ----------------

export const BOOKING_STATUSES = [
  'awaiting_payment', // checkout created, customer is on the payment page
  'authorized',       // card authorised, not yet charged
  'booking',          // ordering with the supplier
  'confirmed',        // supplier order made and payment captured
  'failed',           // supplier refused; card authorisation released
  'expired',          // customer did not pay in time
  'cancelled',        // cancelled after confirmation (see refunds)
  'needs_attention',  // outcome unknown or partly done: a person must check
] as const;
export type BookingStatus = (typeof BOOKING_STATUSES)[number];

/** Allowed status moves. Every change is a compare-and-set on the current status. */
export const TRANSITIONS: Record<BookingStatus, BookingStatus[]> = {
  awaiting_payment: ['authorized', 'expired', 'failed'],
  authorized: ['booking', 'failed', 'needs_attention'],
  booking: ['confirmed', 'failed', 'needs_attention'],
  confirmed: ['cancelled', 'needs_attention'],
  failed: [],
  expired: ['authorized'], // a late payment after expiry is still handled (and released if the offer is gone)
  cancelled: [],
  needs_attention: ['confirmed', 'failed', 'cancelled'],
};

export function canMove(from: BookingStatus, to: BookingStatus): boolean {
  return TRANSITIONS[from]?.includes(to) ?? false;
}
