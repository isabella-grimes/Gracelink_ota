import { beforeEach, describe, expect, it } from 'vitest';
import { airlineLook, type NormalizedOffer } from '@gracelink/core';
import { DICTS } from '../src/lib/i18n';
import { tripHtml } from '../src/scripts/checkout';
import { passHtml } from '../src/scripts/pass';

const say = (locale: 'en' | 'ar') => { (globalThis as any).window = { GL: { dict: DICTS[locale], locale, apiBase: '' } }; };
beforeEach(() => say('en'));

const offer = (o: Partial<NormalizedOffer> = {}): NormalizedOffer => ({
  id: 'o1', category: 'flights', provider_id: 'p', provider_name: 'P', price: 100, currency: 'GBP',
  airline: 'BA', airline_name: 'British Airways', flight_number: 'BA133', origin: 'LHR', destination: 'JED', cabin: 'economy',
  depart_at: '2027-05-01T21:15:00', arrive_at: '2027-05-02T05:05:00', duration: 350, stops: 0,
  return_depart_at: '2027-05-09T10:30:00', return_arrive_at: '2027-05-09T15:40:00', return_duration: 430, return_stops: 1, return_stop_airports: 'DOH', return_flight_number: 'BA132', ...o,
} as NormalizedOffer);
const details = { airlines: Object.fromEntries(['BA', 'QR', 'OV'].map((c) => [c, airlineLook(c)!])), cities: { LHR: 'London', JED: 'Jeddah', DOH: 'Doha' } };
const pass = (o?: Partial<NormalizedOffer>, d: object = details, notes: string[] = []) => passHtml(offer(o), d, '<div class="side"></div>', notes);
const strips = (html: string) => html.split('class="pass-strip').length - 1;

describe('a flight result as a boarding pass', () => {
  it('wears the colours, the logo and the name of its airline', () => {
    const html = pass();
    expect(html).toContain(`--air:${details.airlines.BA.color};`);
    expect(html).toContain('https://pics.avs.io/240/80/BA.webp');
    expect(html).toContain('<strong>British Airways</strong>');
    expect(strips(html)).toBe(1);
    for (const text of ['London', 'Jeddah', 'BA 133', '21:15', '05:05', '5h 50m', 'Direct', '1 stop in Doha', 'Sat 1 May', 'Sun 2 May', 'Economy']) expect(html).toContain(text);
    expect(html).not.toContain('Boarding'); // nothing is booked yet
  });

  it('gives the way back with another airline its own strip', () => {
    const html = pass({ return_airline: 'QR', return_airline_name: 'Qatar Airways' });
    expect(strips(html)).toBe(2);
    expect(html).toContain(`--air:${details.airlines.QR.color};`);
    expect(strips(pass({ return_airline: 'BA' }))).toBe(1);
  });

  it('shows an airline without a colour or a picture by its name', () => {
    const unknown = pass({ airline: 'ZZ', airline_name: 'Duffel Airways' });
    expect(unknown).not.toContain('--air:');
    expect(unknown).not.toContain('<img');
    expect(unknown).toContain('Duffel Airways');
    const typeset = pass({ airline: 'OV', airline_name: undefined });
    expect(typeset).toContain('SalamAir');
    expect(typeset).not.toContain('<img');
    // an answer without the tables, and an offer without an airline
    expect(pass({}, {})).toContain('British Airways');
    expect(pass({ airline: undefined, airline_name: undefined, title: 'London to Jeddah' })).toContain('London to Jeddah');
  });

  it('says who really flies, for each way', () => {
    expect(pass()).not.toContain('Operated by');
    const html = pass({ operated_by: 'Iberia', return_operated_by: 'BA CityFlyer' });
    expect(html).toContain('Operated by <bdi>Iberia</bdi>');
    expect(html).toContain('Operated by <bdi>BA CityFlyer</bdi>');
    expect(html.indexOf('Iberia')).toBeLessThan(html.indexOf('BA 132'));
  });

  it('leaves out what a partner does not say', () => {
    const none = Object.fromEntries(Object.keys(offer()).filter((k) => !['id', 'category', 'provider_id', 'provider_name', 'price', 'currency'].includes(k)).map((k) => [k, undefined]));
    for (const o of [none, { ...none, airline: 'BA', depart_at: '2027-05-01' }, { depart_at: 'soon', arrive_at: '13:45' }, { depart_at: '2027-13-45T10:00:00' }, { arrive_at: undefined, duration: undefined, stops: undefined }, { stops: 3, stop_airports: 'IST, , DOH,' }]) {
      expect(pass(o as any), JSON.stringify(o)).not.toMatch(/undefined|null|NaN|Invalid/);
    }
    expect(pass({ depart_at: '2027-05-01', arrive_at: undefined, return_depart_at: undefined })).not.toContain('—'); // no time at all
    expect(pass({ arrive_at: undefined })).toContain('—');
  });

  it('never runs what a partner sends', () => {
    const evil = '"><img src=x onerror=alert(1)>';
    const text = Object.fromEntries(['id', 'airline', 'airline_name', 'title', 'flight_number', 'origin', 'destination', 'depart_at', 'arrive_at', 'stop_airports', 'operated_by', 'return_operated_by', 'return_airline', 'return_airline_name', 'return_flight_number', 'return_depart_at', 'return_arrive_at', 'return_stop_airports', 'cabin', 'baggage'].map((k) => [k, evil]));
    const o = { ...text, stops: 1, own_booking: { kind: 'own_fare', note: evil } } as any;
    const d = { airlines: { [evil]: { name: evil, color: evil, ink: evil, accent: evil, logo: true, shift: evil as any } }, cities: { [evil]: evil } };
    const html = pass(o, d, [evil]);
    expect(html.match(/<img /g)).toHaveLength(1); // only the logo
    expect(html.match(/\son\w+="[^"]*"/g)).toEqual([` onerror="this.parentNode.classList.add('no-logo');this.remove()"`]);
    // without the tags that the pass itself writes, no tag is left
    expect(html.replace(/<\/?[a-z]+(\s+[\w:-]+="[^"]*")*\s*\/?>/gi, '')).not.toMatch(/[<>]/);
  });

  it('speaks Arabic', () => {
    say('ar');
    const html = pass({}, { ...details, cities: { LHR: 'لندن', JED: 'جدة', DOH: 'الدوحة' } });
    for (const text of ['المغادرة', 'لندن', 'مباشر', 'توقف واحد في الدوحة']) expect(html).toContain(text);
  });
});

describe('the trip at the checkout and on the booking page', () => {
  const trip = (o?: Partial<NormalizedOffer>, airlines: object | undefined = details.airlines) => tripHtml(offer(o), airlines as any);

  it('looks like the airline on the pass, and gives each flight its number', () => {
    const html = trip({ operated_by: 'Iberia' });
    expect(html).toContain(`--air:${details.airlines.BA.color};`);
    expect(strips(html)).toBe(1);
    for (const text of ['<strong>British Airways</strong>', 'BA 133', 'BA 132', 'Operated by <bdi>Iberia</bdi>', '1 stop <bdi>DOH</bdi>', 'Sat, 1 May 2027', '21:15']) expect(html).toContain(text);
    const other = trip({ return_airline: 'QR', return_airline_name: 'Qatar Airways', return_flight_number: 'QR1183' });
    expect(strips(other)).toBe(2);
    expect(other.indexOf('BA 133')).toBeLessThan(other.indexOf('<strong>Qatar Airways'));
    expect(other.indexOf('<strong>Qatar Airways')).toBeLessThan(other.indexOf('QR 1183'));
  });

  it('shows a one-way trip, and one booked before all this was known', () => {
    expect(trip({ return_depart_at: undefined, return_airline: 'QR' }).split('class="co-leg"')).toHaveLength(2);
    const old = trip({ return_flight_number: undefined, return_stop_airports: undefined }, null as any);
    expect(old).toContain('British Airways');
    expect(old).not.toMatch(/undefined|null|NaN|<img/);
    expect(strips(trip({ airline: undefined, airline_name: undefined }))).toBe(0);
  });

  it('never runs what a supplier sends', () => {
    const evil = '"><img src=x onerror=alert(1)>';
    const html = trip({ airline: evil, airline_name: evil, flight_number: evil, origin: evil, destination: evil, stop_airports: evil, operated_by: evil, return_airline: evil + 1, return_airline_name: evil, return_flight_number: evil, return_operated_by: evil, baggage: evil, stops: evil as any, duration: evil as any });
    expect(html.replace(/<\/?[a-z]+(\s+[\w:-]+="[^"]*")*\s*\/?>/gi, '')).not.toMatch(/[<>]/);
    expect(html).not.toContain('<img');
  });
});
