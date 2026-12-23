/**
 * Booking suppliers: providers GraceLink books through and sells itself (Duffel and LiteAPI today;
 * Amadeus, Sabre and others plug in here once their contracts are signed). A booking supplier is also a
 * normal ProviderAdapter for search, so search, normalise and health check work the same as for
 * every other connector; these extra methods cover re-pricing, ordering and cancelling.
 */
import type { AdapterContext, ProviderAdapter } from '../adapter';
import type { NormalizedOffer } from '../schema';
import type { ContactInput, GuestInput, PassengerInput } from './types';

/** A card payment the supplier takes itself, ready for the customer to pay in the browser. */
export interface HostedPayment {
  prebook_id: string;
  transaction_id: string;
  /** Stripe client secret of this one payment: only for the paying customer's browser; never stored or logged */
  client_secret: string;
  /** the supplier's Stripe publishable key (public) */
  publishable_key: string;
  /** what the customer pays, everything included */
  amount_minor: number;
  currency: string;
  /** GraceLink's commission, when the supplier states it */
  commission_minor: number | null;
}

/** An offer as re-checked with the supplier just before payment. */
export interface SupplierOffer {
  supplier_offer_id: string;
  amount_minor: number;
  currency: string;
  expires_at?: string;
  passenger_ids: string[];
  passenger_types: string[];
  documents_required: boolean;
  /** the supplier needs every passenger's nationality */
  nationality_required?: boolean;
  /** the only nationalities the airline accepts on this fare, when it limits them */
  nationalities?: string[];
  /** the supplier's lowest allowed public selling price */
  min_sell_minor?: number;
  /** the supplier's id for this re-check, needed to order (e.g. a LiteAPI prebook id) */
  session_id?: string;
  refundable?: boolean;
  changeable?: boolean;
  /** short human-readable fare rules, e.g. ["Refundable before departure (fee £50.00)"] */
  conditions: string[];
  /** first and last departure dates (YYYY-MM-DD), for passenger age and passport checks; check-in and check-out for hotels */
  first_departure: string;
  last_departure: string;
  test_mode: boolean;
  /** the supplier takes the customer's card itself: amount_minor is the final price */
  hosted?: boolean;
  /** set when the re-check was asked to prepare that payment too */
  payment?: HostedPayment;
  /** the offer re-normalised (times, airline, stops) */
  offer: NormalizedOffer;
}

export interface SupplierOrderInput {
  supplier_offer_id: string;
  amount_minor: number;
  currency: string;
  passengers: (PassengerInput & { supplier_passenger_id: string })[];
  /** hotels: one lead guest per room (then `passengers` is empty) */
  guests?: (GuestInput & { supplier_passenger_id: string })[];
  /** `session_id` of the offer that was just re-checked */
  session_id?: string;
  contact: ContactInput;
  /** GraceLink booking reference, stored with the supplier order */
  reference: string;
  /** the customer already paid the supplier with this prepared payment */
  paid?: { prebook_id: string; transaction_id: string };
}

export interface SupplierOrder {
  order_id: string;
  /** airline booking reference (PNR), or the hotel's confirmation code */
  booking_reference: string;
  tickets: { number: string; passenger_index: number }[];
  amount_minor: number;
  currency: string;
  cancelled: boolean;
  /** ordered, but the airline or hotel has not confirmed yet: ask again later, never order again */
  pending?: boolean;
  /** refund to GraceLink, when the supplier reports it on a cancelled order */
  refund_minor?: number;
  refund_currency?: string;
  test_mode: boolean;
}

export interface CancelQuote {
  quote_id: string;
  /** the supplier order this quote cancels */
  order_id: string;
  refund_minor: number;
  currency: string;
  /** where the supplier sends the refund: "balance" (prepaid), "account" (GraceLink's card or credit line), "voucher", … */
  refund_to: string;
  expires_at?: string;
  /** the supplier confirms the final refund only once the cancellation is done */
  estimated?: boolean;
  /** the cancellation was requested but the airline has not confirmed it yet */
  pending?: boolean;
}

/** Thrown when a supplier call's outcome is unknown (timeout, network error): never retry blindly. */
export class UnknownOutcomeError extends Error {}

/** Thrown when the supplier refused cleanly (nothing was booked). */
export class SupplierRefusedError extends Error {
  constructor(message: string, public code?: string) { super(message); }
}

export interface BookingSupplier {
  readonly supplier: string;
  /** time allowed for re-pricing and booking calls, when longer than for a search */
  readonly bookingTimeoutMs?: number;
  /** `collect`: also prepare the customer's payment to the supplier, when that is possible at this point */
  getOffer(supplierOfferId: string, ctx: AdapterContext, opts?: { collect?: boolean }): Promise<SupplierOffer>;
  /** Suppliers that take the card themselves but need the travellers first (flights). */
  preparePayment?(input: SupplierOrderInput, ctx: AdapterContext): Promise<HostedPayment>;
  createOrder(input: SupplierOrderInput, ctx: AdapterContext): Promise<SupplierOrder>;
  getOrder(orderId: string, ctx: AdapterContext): Promise<SupplierOrder>;
  /** The order made with GraceLink's reference, if the supplier can look it up (null = none found). */
  findOrder?(reference: string, ctx: AdapterContext): Promise<SupplierOrder | null>;
  quoteCancel(orderId: string, ctx: AdapterContext): Promise<CancelQuote>;
  /** Confirms a cancellation quote, after checking it belongs to `orderId`. */
  confirmCancel(quoteId: string, orderId: string, ctx: AdapterContext): Promise<CancelQuote>;
}

export type BookableAdapter = ProviderAdapter & BookingSupplier;

export function isBookingSupplier(a: ProviderAdapter): a is BookableAdapter {
  return typeof (a as Partial<BookingSupplier>).createOrder === 'function' && typeof (a as Partial<BookingSupplier>).getOffer === 'function';
}

/** Suppliers paid from money GraceLink deposited beforehand; all others charge GraceLink's card or credit line. */
const PREPAID_SUPPLIERS = new Set(['duffel']);
export const isPrepaidSupplier = (supplier: string): boolean => PREPAID_SUPPLIERS.has(supplier);
