import { describe, expect, it } from 'vitest';
import { checkPax, isPrivateAnswer, tourAnswers, tourForm, travellerBands, TOUR_LATER, TOUR_MEET, type TourDetails, type TourPickup, type TourQuestion } from '../src/booking/tour';

const q = (id: string, o: Partial<TourQuestion> = {}): TourQuestion => ({ id, type: 'STRING', per: 'booking', label: id, required: 'CONDITIONAL', max: 255, ...o });
const ALL: Record<string, TourQuestion> = Object.fromEntries([
  q('DATE_OF_BIRTH', { type: 'DATE', per: 'traveller', required: 'MANDATORY' }), q('WEIGHT', { type: 'NUMBER_AND_UNIT', per: 'traveller', required: 'MANDATORY', units: ['kg', 'lbs'] }), q('PASSPORT_EXPIRY', { type: 'DATE', per: 'traveller', required: 'MANDATORY' }),
  q('FULL_NAMES_FIRST', { per: 'traveller', required: 'MANDATORY', max: 50 }), q('AGEBAND', { per: 'traveller', required: 'MANDATORY' }), q('SPECIAL_REQUIREMENTS', { required: 'OPTIONAL', max: 1000 }), q('DISEMBARKATION_TIME', { type: 'TIME', required: 'MANDATORY' }),
  q('TRANSFER_ARRIVAL_MODE', { required: 'MANDATORY', allowed: ['AIR', 'RAIL', 'SEA', 'OTHER'] }), q('TRANSFER_DEPARTURE_MODE', { required: 'MANDATORY', allowed: ['AIR', 'RAIL', 'SEA'] }), q('PICKUP_POINT', { type: 'LOCATION_REF_OR_FREE_TEXT', max: 1000 }),
  q('TRANSFER_AIR_ARRIVAL_AIRLINE'), q('TRANSFER_AIR_ARRIVAL_FLIGHT_NO'), q('TRANSFER_ARRIVAL_TIME', { type: 'TIME' }), q('TRANSFER_ARRIVAL_DROP_OFF', { type: 'LOCATION_REF_OR_FREE_TEXT' }), q('TRANSFER_RAIL_ARRIVAL_LINE', { type: 'TIME' }), q('TRANSFER_RAIL_ARRIVAL_STATION'),
  q('TRANSFER_PORT_ARRIVAL_TIME'), q('TRANSFER_PORT_CRUISE_SHIP'), q('TRANSFER_AIR_DEPARTURE_AIRLINE'), q('TRANSFER_AIR_DEPARTURE_FLIGHT_NO'), q('TRANSFER_DEPARTURE_DATE', { type: 'DATE' }), q('TRANSFER_DEPARTURE_TIME', { type: 'TIME' }),
  q('TRANSFER_DEPARTURE_PICKUP', { type: 'LOCATION_REF_OR_FREE_TEXT' }), q('TRANSFER_PORT_DEPARTURE_TIME'),
].map((x) => [x.id, x]));
const place = (ref: string, kind: any) => ({ ref, kind, name: ref });
const pickup = (o: Partial<TourPickup> = {}): TourPickup => ({ offered: true, custom: false, places: [place('air', 'AIRPORT'), place('hotel', 'HOTEL')], ...o });
const tour = (ids: string[], p: TourPickup, o: Partial<TourDetails> = {}) => ({ questions: ids.map((i) => ALL[i]), pickup: p, options: [], bands: [{ band: 'CHILD', from: 4, to: 12, min: 0, max: 4 }, { band: 'ADULT', from: 13, to: 99, min: 0, max: 6 }], group: { min: 1, max: 6 }, needs_adult: true, ...o }) as unknown as TourDetails;
const ids = (f: ReturnType<typeof tourForm>) => f.booking.map((a) => a.q.id);
const AIR_IN = ['TRANSFER_AIR_ARRIVAL_AIRLINE', 'TRANSFER_AIR_ARRIVAL_FLIGHT_NO', 'TRANSFER_ARRIVAL_TIME', 'TRANSFER_ARRIVAL_DROP_OFF'];

describe('who may travel on a tour', () => {
  const t = tour([], pickup());
  it('follows the group size, the age groups and the need for an adult', () => {
    expect(checkPax(t, [{ band: 'ADULT', count: 2 }, { band: 'CHILD', count: 1 }])).toBeNull();
    expect(checkPax(t, [{ band: 'ADULT', count: 0 }])).toEqual({ code: 'group', min: 1, max: 6 });
    expect(checkPax(t, [{ band: 'ADULT', count: 6 }, { band: 'CHILD', count: 1 }])).toEqual({ code: 'group', min: 1, max: 6 });
    expect(checkPax(t, [{ band: 'ADULT', count: 1 }, { band: 'CHILD', count: 5 }])).toEqual({ code: 'band', band: 'CHILD', min: 0, max: 4 });
    expect(checkPax(t, [{ band: 'CHILD', count: 2 }])).toEqual({ code: 'adult' });
    for (const bad of [[{ band: 'SENIOR', count: 1 }], [{ band: 'ADULT', count: 1.5 }], [{ band: 'ADULT', count: -1 }], [{ band: 'ADULT', count: 1 }, { band: 'ADULT', count: 1 }]]) expect(checkPax(t, bad as any)).toEqual({ code: 'unknown_band' });
    expect(travellerBands(t, [{ band: 'ADULT', count: 2 }, { band: 'CHILD', count: 1 }]).map((b) => b.band)).toEqual(['CHILD', 'ADULT', 'ADULT']);
  });
});

describe('which questions a tour asks', () => {
  it('asks how people arrive only when there is a choice, then only what belongs to it', () => {
    const t = tour(['TRANSFER_ARRIVAL_MODE', ...AIR_IN, 'TRANSFER_PORT_ARRIVAL_TIME', 'TRANSFER_PORT_CRUISE_SHIP', 'PICKUP_POINT', 'SPECIAL_REQUIREMENTS'], pickup());
    const first = tourForm(t, '');
    expect(first.booking.map((a) => [a.q.id, a.required])).toEqual([['TRANSFER_ARRIVAL_MODE', true], ['SPECIAL_REQUIREMENTS', false]]);
    expect(first.booking[0].modes).toEqual(['AIR', 'SEA', 'OTHER']);
    const air = tourForm(t, '', { arrival: 'AIR' });
    expect(ids(air)).toEqual(['TRANSFER_ARRIVAL_MODE', ...AIR_IN, 'PICKUP_POINT', 'SPECIAL_REQUIREMENTS']);
    expect(air.booking.find((a) => a.input === 'pickup')!.places!.map((p) => p.ref)).toEqual(['air']);
    // no pickup at a port here: no pickup question, and no drop-off either
    expect(ids(tourForm(t, '', { arrival: 'SEA' }))).toEqual(['TRANSFER_ARRIVAL_MODE', 'TRANSFER_PORT_ARRIVAL_TIME', 'TRANSFER_PORT_CRUISE_SHIP', 'SPECIAL_REQUIREMENTS']);
    expect(tourForm(t, '', { arrival: 'OTHER' }).booking.find((a) => a.input === 'pickup')!.places!.map((p) => p.ref)).toEqual(['hotel']);
    expect(tourForm(t, '', { arrival: 'BALLOON' }).arrival).toBeUndefined();
  });

  it('answers a single way of arriving by itself', () => {
    const f = tourForm(tour(['TRANSFER_ARRIVAL_MODE', ...AIR_IN, 'PICKUP_POINT'], pickup({ places: [place('air', 'AIRPORT')] })), '');
    expect(f.fixed).toEqual([{ question: 'TRANSFER_ARRIVAL_MODE', answer: 'AIR' }]);
    expect(ids(f)).toEqual([...AIR_IN, 'PICKUP_POINT']);
  });

  it('asks everything when the tour does not ask how people travel', () => {
    const f = tourForm(tour([...AIR_IN, 'PICKUP_POINT', 'DISEMBARKATION_TIME'], pickup()), '');
    expect(ids(f)).toEqual([...AIR_IN, 'PICKUP_POINT', 'DISEMBARKATION_TIME']);
    expect(f.booking.every((a) => a.required)).toBe(true);
  });

  it('asks for the way back, and for the ship only once', () => {
    const t = tour(['TRANSFER_ARRIVAL_MODE', 'TRANSFER_DEPARTURE_MODE', 'TRANSFER_PORT_ARRIVAL_TIME', 'TRANSFER_PORT_CRUISE_SHIP', 'TRANSFER_ARRIVAL_DROP_OFF', 'TRANSFER_PORT_DEPARTURE_TIME', 'TRANSFER_DEPARTURE_DATE', 'TRANSFER_DEPARTURE_PICKUP'], pickup({ custom: true, places: [] }));
    const f = tourForm(t, '');
    expect(f.fixed).toEqual([{ question: 'TRANSFER_ARRIVAL_MODE', answer: 'SEA' }, { question: 'TRANSFER_DEPARTURE_MODE', answer: 'SEA' }]);
    expect(ids(f).filter((i) => i === 'TRANSFER_PORT_CRUISE_SHIP')).toHaveLength(1);
    expect(ids(f)).toContain('TRANSFER_DEPARTURE_PICKUP');
  });

  it('asks nothing about arriving when everybody meets at the start, but still answers the operator', () => {
    const t = tour(['TRANSFER_ARRIVAL_MODE', 'TRANSFER_DEPARTURE_MODE', ...AIR_IN, 'PICKUP_POINT', 'SPECIAL_REQUIREMENTS'], pickup(), { options: [{ code: 'MEET', title: 'Meet', languages: [], pickup: { offered: false, custom: false, places: [] } }] });
    const f = tourForm(t, 'MEET');
    expect(ids(f)).toEqual(['SPECIAL_REQUIREMENTS']);
    expect(f.fixed).toEqual([{ question: 'TRANSFER_ARRIVAL_MODE', answer: 'OTHER' }, { question: 'TRANSFER_DEPARTURE_MODE', answer: 'OTHER' }, { question: 'PICKUP_POINT', answer: TOUR_MEET, unit: 'LOCATION_REFERENCE' }]);
  });

  it('does not sell what it cannot ask: a required pickup whose places have no names', () => {
    expect(tourForm(tour(['PICKUP_POINT'], pickup({ places: [], hidden: ['HOTEL'] })), '').blocked).toBe(true);
    const t = tour(['TRANSFER_ARRIVAL_MODE', ...AIR_IN, 'PICKUP_POINT'], pickup({ places: [], hidden: ['AIRPORT', 'HOTEL'] }));
    expect(tourForm(t, '').blocked).toBe(true);
    expect(tourAnswers(t, '', [{ band: 'ADULT', count: 1 }], '2027-05-01', { booking: {}, travellers: [] }).problems[0]).toEqual({ question: 'PICKUP_POINT', code: 'choice' });
  });
});

describe('checking the answers', () => {
  const pax = [{ band: 'ADULT' as const, count: 1 }, { band: 'CHILD' as const, count: 1 }];
  const t = tour(['DATE_OF_BIRTH', 'WEIGHT', 'PASSPORT_EXPIRY', 'FULL_NAMES_FIRST', 'AGEBAND', 'PICKUP_POINT', 'SPECIAL_REQUIREMENTS', 'DISEMBARKATION_TIME'], pickup({ custom: true, places: [place('hotel', 'HOTEL'), place(TOUR_LATER, 'OTHER')] }));
  const child = { DATE_OF_BIRTH: { answer: '2018-03-01' }, WEIGHT: { answer: '25.5', unit: 'kg' }, PASSPORT_EXPIRY: { answer: '2030-01-01' }, FULL_NAMES_FIRST: { answer: ' Zoë  Anne ' } };
  const adult = { ...child, DATE_OF_BIRTH: { answer: '1990-02-28' }, WEIGHT: { answer: '180', unit: 'lbs' }, FULL_NAMES_FIRST: { answer: 'Seán' } };
  const run = (booking: any, travellers: any[] = [child, adult]) => tourAnswers(t, '', pax, '2027-05-01', { booking, travellers });
  const fine = { PICKUP_POINT: { answer: 'hotel' }, DISEMBARKATION_TIME: { answer: '09:30' } };
  const wrong = (booking: any, travellers?: any[]) => run(booking, travellers).problems.map((p) => `${p.question}${p.traveller === undefined ? '' : p.traveller}:${p.code}`);

  it('hands over exactly what was asked, numbered by traveller', () => {
    const r = run({ ...fine, SPECIAL_REQUIREMENTS: { answer: 'No\nnuts' }, SOMETHING_ELSE: { answer: 'x' } });
    expect(r.problems).toEqual([]);
    expect(r.answers).toEqual([
      { question: 'PICKUP_POINT', answer: 'hotel', unit: 'LOCATION_REFERENCE' }, { question: 'SPECIAL_REQUIREMENTS', answer: 'No nuts' }, { question: 'DISEMBARKATION_TIME', answer: '09:30' },
      { question: 'AGEBAND', answer: 'CHILD', travelerNum: 1 }, { question: 'DATE_OF_BIRTH', answer: '2018-03-01', travelerNum: 1 }, { question: 'WEIGHT', answer: '25.5', unit: 'kg', travelerNum: 1 }, { question: 'PASSPORT_EXPIRY', answer: '2030-01-01', travelerNum: 1 }, { question: 'FULL_NAMES_FIRST', answer: 'Zoë Anne', travelerNum: 1 },
      { question: 'AGEBAND', answer: 'ADULT', travelerNum: 2 }, { question: 'DATE_OF_BIRTH', answer: '1990-02-28', travelerNum: 2 }, { question: 'WEIGHT', answer: '180', unit: 'lbs', travelerNum: 2 }, { question: 'PASSPORT_EXPIRY', answer: '2030-01-01', travelerNum: 2 }, { question: 'FULL_NAMES_FIRST', answer: 'Seán', travelerNum: 2 },
    ]);
  });
  it('takes an address of one\'s own only where the operator allows it', () => {
    expect(run({ ...fine, PICKUP_POINT: { answer: '12 High Street', unit: 'FREETEXT' } }).answers[0]).toEqual({ question: 'PICKUP_POINT', answer: '12 High Street', unit: 'FREETEXT' });
    expect(run({ ...fine, PICKUP_POINT: { answer: TOUR_LATER } }).problems).toEqual([]);
    expect(wrong({ ...fine, PICKUP_POINT: { answer: 'elsewhere' } })).toEqual(['PICKUP_POINT:choice']);
    const set = tour(['PICKUP_POINT'], pickup());
    expect(tourAnswers(set, '', pax, '2027-05-01', { booking: { PICKUP_POINT: { answer: '12 High Street', unit: 'FREETEXT' } }, travellers: [] }).problems[0].code).toBe('invalid');
  });
  it('says what is wrong with an answer', () => {
    expect(wrong({})).toEqual(['PICKUP_POINT:required', 'DISEMBARKATION_TIME:required']);
    expect(wrong({ ...fine, DISEMBARKATION_TIME: { answer: '25:00' } })).toEqual(['DISEMBARKATION_TIME:invalid']);
    expect(wrong({ ...fine, SPECIAL_REQUIREMENTS: { answer: 'Hi 🎉' } })).toEqual(['SPECIAL_REQUIREMENTS:emoji']);
    expect(wrong({ ...fine, SPECIAL_REQUIREMENTS: { answer: 'x'.repeat(1001) } })).toEqual(['SPECIAL_REQUIREMENTS:too_long']);
    expect(wrong(fine, [{ ...child, DATE_OF_BIRTH: { answer: '1990-01-01' } }, { ...adult, DATE_OF_BIRTH: { answer: '2027-02-30' } }])).toEqual(['DATE_OF_BIRTH0:age', 'DATE_OF_BIRTH1:invalid']);
    expect(wrong(fine, [{ ...child, WEIGHT: { answer: '900', unit: 'kg' } }, { ...adult, WEIGHT: { answer: '80', unit: 'stone' } }])).toEqual(['WEIGHT0:range', 'WEIGHT1:invalid']);
    expect(wrong(fine, [{ ...child, PASSPORT_EXPIRY: { answer: '2027-05-01' } }, { ...adult, FULL_NAMES_FIRST: { answer: 'محمد' } }])).toEqual(['PASSPORT_EXPIRY0:expired', 'FULL_NAMES_FIRST1:invalid']);
    expect(wrong(fine, [child]).filter((x) => x.includes('1:required'))).toHaveLength(4);
  });
  it('turns 13 on the day of the tour', () => {
    const on = (born: string) => wrong(fine, [child, { ...adult, DATE_OF_BIRTH: { answer: born } }]);
    expect(on('2014-05-01')).toEqual([]);
    expect(on('2014-05-02')).toEqual(['DATE_OF_BIRTH1:age']);
  });
  it('keeps the most personal answers from being read back', () => {
    expect(['PASSPORT_PASSPORT_NO', 'DATE_OF_BIRTH', 'WEIGHT', 'HEIGHT'].every(isPrivateAnswer)).toBe(true);
    expect(['PICKUP_POINT', 'SPECIAL_REQUIREMENTS', 'FULL_NAMES_FIRST'].some(isPrivateAnswer)).toBe(false);
  });
});
