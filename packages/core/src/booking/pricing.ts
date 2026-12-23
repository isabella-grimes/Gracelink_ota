/**
 * Selling price = supplier price + GraceLink's markup (from Admin → Selling → Pricing rules).
 * All arithmetic in minor units. VAT, when it applies, is inside the margin (prices shown to
 * travellers always include everything).
 */
import { exponent, fromMinor } from './money';
import type { NormalizedOffer } from '../schema';
import type { MarkupRule, SellSetup } from './types';

export interface PriceContext {
  supplier: string;
  airline?: string;
  origin?: string;
  destination?: string;
  cabin?: string;
  /** passengers on a flight, rooms in a hotel */
  passengers: number;
  /** the supplier's lowest allowed public selling price: never sell below it */
  minSellMinor?: number;
}

export interface SellPrice {
  supplier_minor: number;
  markup_minor: number;
  sell_minor: number;
  /** VAT included in the margin (0 when VAT treatment is "none") */
  vat_minor: number;
  currency: string;
  rule_id?: string;
}

function matches(r: MarkupRule, c: PriceContext): boolean {
  const inList = (list: string[], v?: string) => list.length === 0 || (!!v && list.includes(v));
  return r.active && inList(r.suppliers, c.supplier) && inList(r.airlines, c.airline) && inList(r.origins, c.origin)
    && inList(r.destinations, c.destination) && inList(r.cabins as string[], c.cabin);
}

/** The first active rule that matches, in the order the admin arranged them. */
export function pickRule(setup: SellSetup, c: PriceContext): MarkupRule | null {
  return setup.markupRules.find((r) => matches(r, c)) ?? null;
}

export function priceOffer(setup: SellSetup, supplierMinor: number, currency: string, c: PriceContext): SellPrice {
  const rule = pickRule(setup, c);
  const r = rule ?? { ...setup.defaultMarkup };
  const unit = 10 ** exponent(currency);
  let markup = Math.round((supplierMinor * r.percent) / 100) + Math.round(r.fixed * unit) + Math.round(r.perPassenger * unit) * Math.max(1, c.passengers);
  if (r.minMarkup > 0) markup = Math.max(markup, Math.round(r.minMarkup * unit));
  if (r.maxMarkup > 0) markup = Math.min(markup, Math.round(r.maxMarkup * unit));
  if (c.minSellMinor) markup = Math.max(markup, c.minSellMinor - supplierMinor);
  let sell = supplierMinor + markup;
  if (setup.roundUp && unit > 1) {
    const rounded = Math.ceil(sell / unit) * unit;
    markup += rounded - sell;
    sell = rounded;
  }
  return { supplier_minor: supplierMinor, markup_minor: markup, sell_minor: sell, vat_minor: vatInMargin(setup, markup), currency, rule_id: rule?.id };
}

/** VAT contained in a VAT-inclusive margin: margin × rate / (100 + rate). */
export function vatInMargin(setup: SellSetup, marginMinor: number): number {
  if (setup.vat.treatment !== 'margin_inclusive' || marginMinor <= 0 || setup.vat.rate <= 0) return 0;
  return Math.round((marginMinor * setup.vat.rate) / (100 + setup.vat.rate));
}

/**
 * Turn directly bookable offers (price = supplier price) into GraceLink selling prices.
 * Offers are dropped when direct selling is switched off or the currency cannot be charged, and,
 * with `ownPayments` false (no Stripe account set up), when GraceLink would have to take the card.
 * Offers paid to the supplier already carry their final price, so no markup is added to them.
 */
export function priceDirectOffers(offers: NormalizedOffer[], setup: SellSetup, q: { adults: number; children: number; infants: number; cabin?: string }, ownPayments = true): NormalizedOffer[] {
  const out: NormalizedOffer[] = [];
  for (const o of offers) {
    if (!o.direct || !o._supplier) { out.push(o); continue; }
    if (!setup.enabled || !setup.checkout.chargeCurrencies.includes(o._supplier.supplier_currency)) continue;
    const s = o._supplier;
    if (s.hosted) {
      // the supplier sells at exactly this price, so one below its public minimum cannot be shown
      if (!s.min_sell_minor || s.supplier_amount_minor >= s.min_sell_minor) out.push(o);
      continue;
    }
    if (!ownPayments) continue;
    const p = priceOffer(setup, s.supplier_amount_minor, s.supplier_currency, {
      supplier: o.direct.supplier, airline: o.airline, origin: o.origin, destination: o.destination, cabin: o.cabin ?? q.cabin,
      passengers: s.supplier_passenger_ids.length || q.adults + q.children + q.infants, minSellMinor: s.min_sell_minor,
    });
    out.push({ ...o, price: Number(fromMinor(p.sell_minor, p.currency)), currency: p.currency, _supplier: { ...s, markup_minor: p.markup_minor, rule_id: p.rule_id } });
  }
  return out;
}

/** An offer as it may leave the server: supplier cost and ids removed. */
export function publicOffer<T extends NormalizedOffer>(o: T): Omit<T, '_supplier'> {
  if (!('_supplier' in o)) return o;
  const { _supplier: _, ...rest } = o;
  return rest;
}
