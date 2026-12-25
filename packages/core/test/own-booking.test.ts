import { describe, expect, it } from 'vitest';
import {
  applyOwnRules, dedupeKey, matchRule, mergeOffers, OwnBookingSchema, OwnFareSchema, OwnFaresAdapter, ownFareOffers, samePlace, whatsappMessage, whatsappUrl,
  type NormalizedOffer, type SearchQuery,
} from '../src';

const q: SearchQuery = { category: 'flights', tripType: 'round', origin: 'RUH', destination: 'LON', departDate: '2027-03-10', returnDate: '2027-03-17', adults: 2, children: 1, infants: 1, currency: 'SAR', locale: 'en', country: 'SA', cabin: 'economy' };
const fare = OwnFareSchema.parse({
  id: 'ruh-lhr-sv', airline: 'SV', airline_name: 'Saudia', flight_number: '119', origin: 'RUH', destination: 'LHR', trip: 'round',
  from: '2027-03-01', to: '2027-03-31', depart_time: '02:10', arrive_time: '06:40', return_depart_time: '22:00', return_arrive_time: '07:30',
  price_adult: 2000, price_child: 1500, currency: 'SAR', baggage: '2 × 23 kg', note: { en: 'Ticketed within 24h', ar: 'إصدار خلال ٢٤ ساعة' },
});

describe('own fares', () => {
  it('validates fares', () => {
    expect(OwnFareSchema.safeParse({ ...fare, from: '2027-04-01', to: '2027-03-01' }).success).toBe(false);
    expect(OwnFareSchema.safeParse({ ...fare, airline: 'Saudia' }).success).toBe(false);
    expect(OwnFareSchema.safeParse({ ...fare, depart_time: '25:00' }).success).toBe(false);
  });

  it('matches by city code, date window, trip type and cabin, and prices every traveller', () => {
    const [o] = ownFareOffers([fare], q);
    expect(o).toBeTruthy();
    expect(o.provider_id).toBe('gracelink');
    expect(o.price).toBe(2000 * 2 + 1500); // infant price empty = not added
    expect(o.flight_number).toBe('SV119');
    const both = ownFareOffers([{ ...fare, flight_number: 'sv 119', return_flight_number: '120' }], q)[0];
    expect(both).toMatchObject({ flight_number: 'SV119', return_flight_number: 'SV120' });
    expect(whatsappMessage(both, q, 'R1')).toContain('Saudia SV119 / SV120');
    expect(ownFareOffers([{ ...fare, trip: 'oneway', return_flight_number: '120' }], { ...q, tripType: 'oneway', returnDate: undefined })[0].flight_number).toBe('SV119');
    expect(o.depart_at).toBe('2027-03-10T02:10');
    expect(o.arrive_at).toBe('2027-03-10T06:40');
    expect(o.duration).toBe(270);
    expect(o.return_depart_at).toBe('2027-03-17T22:00');
    expect(o.return_arrive_at).toBe('2027-03-18T07:30'); // arrives next day
    expect(o.own_booking).toEqual({ kind: 'own_fare', note: 'Ticketed within 24h' });
    expect(o.baggage).toBe('2 × 23 kg');
    expect(ownFareOffers([fare], { ...q, locale: 'ar' })[0].own_booking?.note).toBe('إصدار خلال ٢٤ ساعة');
    expect(ownFareOffers([fare], { ...q, destination: 'LHR' })).toHaveLength(1);
    expect(ownFareOffers([fare], { ...q, destination: 'LGW' })).toHaveLength(0); // other London airport
    expect(ownFareOffers([fare], { ...q, departDate: '2027-04-01' })).toHaveLength(0);
    expect(ownFareOffers([fare], { ...q, tripType: 'oneway', returnDate: undefined })).toHaveLength(0);
    expect(ownFareOffers([fare], { ...q, cabin: 'business' })).toHaveLength(0);
    expect(ownFareOffers([{ ...fare, active: false }], q)).toHaveLength(0);
  });

  it('serves fares through the ProviderAdapter interface and never builds a partner link', async () => {
    const a = new OwnFaresAdapter([fare]);
    expect(a.normalize(await a.search(), q).offers).toHaveLength(1);
    await expect(a.buildDeepLink()).rejects.toThrow(/WhatsApp/);
    expect((await a.healthCheck()).ok).toBe(true);
  });

  it('keeps own fares apart when merging with a partner offer for the same flight', () => {
    const [own] = ownFareOffers([fare], q);
    const partner: NormalizedOffer = { ...own, id: 'p1', provider_id: 'partner', provider_name: 'Example Flights', own_booking: undefined, price: 3000 };
    expect(dedupeKey(own)).not.toBe(dedupeKey(partner));
    const merged = mergeOffers([[own], [partner]], { displayCurrency: 'SAR', rates: {}, priority: {}, ordering: 'price' });
    expect(merged).toHaveLength(2);
  });
});

describe('rules', () => {
  const partner = (airline: string, origin: string, destination: string): NormalizedOffer => ({ id: airline + origin, category: 'flights', provider_id: 'tp', provider_name: 'Example Flights', price: 1000, currency: 'SAR', airline, origin, destination });
  const cfg = OwnBookingSchema.parse({ enabled: true, whatsapp: '+966 55 043 0050', rules: [{ id: 'r1', airlines: ['SV'], origins: ['RUH', 'JED'], destinations: [] , note: 'Saudia from KSA' }] });

  it('matches airline and places, with empty lists meaning any', () => {
    expect(matchRule(partner('SV', 'RUH', 'LHR'), q, cfg.rules)?.id).toBe('r1');
    expect(matchRule(partner('TK', 'RUH', 'LHR'), q, cfg.rules)).toBeNull();
    expect(matchRule(partner('SV', 'DMM', 'LHR'), { ...q, origin: 'DMM' }, cfg.rules)).toBeNull();
    expect(matchRule(partner('SV', 'RUH', 'LHR'), q, [{ ...cfg.rules[0], active: false }])).toBeNull();
    expect(samePlace('LON', 'LGW')).toBe(true);
    expect(samePlace('LHR', 'LGW')).toBe(false);
  });

  it('flags matching partner offers only when switched on', () => {
    const offers = [partner('SV', 'RUH', 'LHR'), partner('TK', 'RUH', 'LHR')];
    const out = applyOwnRules(offers, q, cfg);
    expect(out[0].own_booking).toEqual({ kind: 'rule', note: 'Saudia from KSA' });
    expect(out[1].own_booking).toBeUndefined();
    expect(offers[0].own_booking).toBeUndefined(); // input not mutated
    expect(applyOwnRules(offers, q, { ...cfg, enabled: false })[0].own_booking).toBeUndefined();
  });
});

describe('WhatsApp hand-off', () => {
  it('builds a wa.me link with the pre-filled message', () => {
    const url = whatsappUrl('+966 55 043 0050', 'Hi\nthere');
    expect(url).toBe('https://wa.me/966550430050?text=Hi%0Athere');
    expect(() => whatsappUrl('', 'x')).toThrow();
  });

  it('writes the flight, travellers, price and reference in the traveller language', () => {
    const [o] = ownFareOffers([fare], q);
    const en = whatsappMessage({ ...o, display_price: 5500, display_currency: 'SAR' }, q, 'GLABC123');
    expect(en).toContain('RUH → LHR · Saudia SV119');
    expect(en).toContain('2 adult(s), 1 child(ren), 1 infant(s)');
    expect(en).toContain('SAR 5,500');
    expect(en).toContain('Baggage: 2 × 23 kg');
    expect(en).toContain('Reference: GLABC123');
    expect(en).not.toContain('Seen on');
    const ar = whatsappMessage({ ...o, own_booking: { kind: 'rule' }, provider_name: 'Example Flights' }, { ...q, locale: 'ar' }, 'GLX');
    expect(ar).toContain('رقم المرجع: GLX');
    expect(ar).toContain('المصدر: Example Flights');
    expect(ar).toContain('الدرجة: السياحية');
    expect(en).toContain('Cabin: Economy');
  });
});
