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
 * An offer that cannot be paid on the site (direct selling is off, its currency cannot be charged, or,
 * with `ownPayments` false, there is no Stripe account to take the card) is booked with the team on
 * WhatsApp when `whatsapp` is true, and left out otherwise. A supplier's test offers are never sent to
 * the team: their prices are not real.
 * Offers paid to the supplier already carry their final price, so no markup is added to them.
 */
export function priceDirectOffers(offers: NormalizedOffer[], setup: SellSetup, q: { adults: number; children: number; infants: number; cabin?: string }, ownPayments: boolean | 'test' | 'live' = true, whatsapp = false): NormalizedOffer[] {
  const out: NormalizedOffer[] = [];
  for (const o of offers) {
    if (!o.direct || !o._supplier) { out.push(o); continue; }
    const s = o._supplier;
    const online = setup.enabled && setup.checkout.chargeCurrencies.includes(s.supplier_currency) && (s.hosted || ownPayments === true || ownPayments === (o.direct.test_mode ? 'test' : 'live'));
    // a tour's price only counts for a chosen date and group, so there is nothing to hand to the team
    if (!online && (!whatsapp || o.direct.test_mode || o.category === 'tours')) continue;
    let priced: NormalizedOffer;
    if (s.hosted) {
      // the supplier sells at exactly this price, so one below its public minimum cannot be shown
      if (s.min_sell_minor && s.supplier_amount_minor < s.min_sell_minor) continue;
      priced = o;
    } else {
      const p = priceOffer(setup, s.supplier_amount_minor, s.supplier_currency, {
        supplier: o.direct.supplier, airline: o.airline, origin: o.origin, destination: o.destination, cabin: o.cabin ?? q.cabin,
        passengers: s.supplier_passenger_ids.length || q.adults + q.children + q.infants, minSellMinor: s.min_sell_minor,
      });
      priced = { ...o, price: Number(fromMinor(p.sell_minor, p.currency)), currency: p.currency, _supplier: { ...s, markup_minor: p.markup_minor, rule_id: p.rule_id } };
    }
    out.push(online ? priced : forTeam(priced));
  }
  return out;
}

/** The same offer, booked with the team on WhatsApp instead of on the site. */
function forTeam({ direct, ...o }: NormalizedOffer): NormalizedOffer {
  return {
    ...o,
    own_booking: {
      kind: 'team',
      ...(direct?.refundable !== undefined ? { refundable: direct.refundable } : {}),
      ...(direct?.free_cancel_until ? { free_cancel_until: direct.free_cancel_until } : {}),
    },
  };
}

/** An offer as it may leave the server: supplier cost and ids removed. */
export function publicOffer<T extends NormalizedOffer>(o: T): Omit<T, '_supplier'> {
  if (!('_supplier' in o)) return o;
  const { _supplier: _, ...rest } = o;
  return rest;
}
