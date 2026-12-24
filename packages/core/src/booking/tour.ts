/**
 * Tours booked on GraceLink's own page: what a tour looks like, who may travel, and which questions
 * the operator needs answered. Plain functions without dependencies: the page uses them to build its
 * form and the server uses the same ones to check it again.
 *
 * The question rules follow Viator's documentation ("Booking questions", conditional questions table).
 */

export const TOUR_BANDS = ['ADULT', 'SENIOR', 'YOUTH', 'CHILD', 'INFANT', 'TRAVELER'] as const;
export type TourBandId = (typeof TOUR_BANDS)[number];
export interface TourBand { band: TourBandId; from: number; to: number; min: number; max: number }
export interface TourPax { band: TourBandId; count: number }

export interface TourLanguage { type: 'GUIDE' | 'AUDIO' | 'WRITTEN'; language: string; legacy?: string }
export type TourPlaceKind = 'AIRPORT' | 'HOTEL' | 'PORT' | 'LOCATION' | 'OTHER';
export interface TourPlace { ref: string; name: string; kind: TourPlaceKind }
export interface TourPickup {
  offered: boolean;
  /** travellers may write their own address */
  custom: boolean;
  places: TourPlace[];
  /** kinds of place the operator listed without a name we may show, so they cannot be chosen here */
  hidden?: TourPlaceKind[];
}
export interface TourOption { code: string; title: string; description?: string; languages: TourLanguage[]; pickup: TourPickup }

export type TourQuestionType = 'STRING' | 'NUMBER_AND_UNIT' | 'LOCATION_REF_OR_FREE_TEXT' | 'DATE' | 'TIME';
export interface TourQuestion {
  id: string;
  type: TourQuestionType;
  per: 'booking' | 'traveller';
  label: string;
  hint?: string;
  units?: string[];
  allowed?: string[];
  required: 'MANDATORY' | 'CONDITIONAL' | 'OPTIONAL';
  max: number;
}

export interface TourPoint { text?: string; name?: string; map?: string }
export interface TourStep { day?: number; title?: string; text: string; minutes?: number; passing?: boolean }
export interface TourDuration { minutes?: number; max?: number; text?: string }

/** A tour as the page shows it. Text comes from the operator, in English. */
export interface TourDetails {
  code: string;
  title: string;
  description: string;
  images: string[];
  duration: TourDuration;
  included: string[];
  excluded: string[];
  info: string[];
  steps: TourStep[];
  start: TourPoint[];
  end: TourPoint[];
  /** where and how the ticket is exchanged, and pickup notes */
  notes: string[];
  languages: TourLanguage[];
  cancellation: { text: string; weather: boolean; travellers: boolean };
  ticket: string[];
  confirmation: 'INSTANT' | 'MANUAL' | 'INSTANT_THEN_MANUAL';
  operator?: string;
  rating?: number;
  reviews?: number;
  /** one price for the whole group instead of one for each person */
  per_group: boolean;
  bands: TourBand[];
  group: { min: number; max: number };
  needs_adult: boolean;
  /** empty when the tour has no variants */
  options: TourOption[];
  pickup: TourPickup;
  questions: TourQuestion[];
}

export const TOUR_MEET = 'MEET_AT_DEPARTURE_POINT';
export const TOUR_LATER = 'CONTACT_SUPPLIER_LATER';

// ---------------- who travels ----------------

export const paxTotal = (pax: TourPax[]): number => pax.reduce((a, p) => a + p.count, 0);

export type PaxProblem =
  | { code: 'group'; min: number; max: number }
  | { code: 'band'; band: TourBandId; min: number; max: number }
  | { code: 'adult' }
  | { code: 'unknown_band' };

/** The first reason these travellers cannot book this tour, or null. */
export function checkPax(t: Pick<TourDetails, 'bands' | 'group' | 'needs_adult'>, pax: TourPax[]): PaxProblem | null {
  if (new Set(pax.map((p) => p.band)).size !== pax.length || pax.some((p) => !Number.isInteger(p.count) || p.count < 0 || !t.bands.some((b) => b.band === p.band))) return { code: 'unknown_band' };
  const total = paxTotal(pax);
  if (total < Math.max(1, t.group.min) || total > t.group.max) return { code: 'group', min: Math.max(1, t.group.min), max: t.group.max };
  for (const b of t.bands) {
    const n = pax.find((p) => p.band === b.band)?.count ?? 0;
    if (n < b.min || n > b.max) return { code: 'band', band: b.band, min: b.min, max: b.max };
  }
  const has = (band: TourBandId) => pax.some((p) => p.band === band && p.count > 0);
  // group-priced tours have one kind of traveller, so there is no adult to look for
  if (t.needs_adult && !has('ADULT') && !has('SENIOR') && !has('TRAVELER')) return { code: 'adult' };
  return null;
}

/** One entry for each person, in the order of the tour's age groups. */
export function travellerBands(t: Pick<TourDetails, 'bands'>, pax: TourPax[]): TourBand[] {
  return t.bands.flatMap((b) => Array.from({ length: pax.find((p) => p.band === b.band)?.count ?? 0 }, () => b));
}

// ---------------- questions ----------------

export type TravelMode = 'AIR' | 'RAIL' | 'SEA' | 'OTHER';
const ARRIVAL: Record<TravelMode, string[]> = {
  AIR: ['TRANSFER_AIR_ARRIVAL_AIRLINE', 'TRANSFER_AIR_ARRIVAL_FLIGHT_NO', 'TRANSFER_ARRIVAL_TIME', 'TRANSFER_ARRIVAL_DROP_OFF', 'PICKUP_POINT'],
  RAIL: ['TRANSFER_RAIL_ARRIVAL_LINE', 'TRANSFER_RAIL_ARRIVAL_STATION', 'TRANSFER_ARRIVAL_TIME', 'TRANSFER_ARRIVAL_DROP_OFF'],
  SEA: ['TRANSFER_PORT_ARRIVAL_TIME', 'TRANSFER_PORT_CRUISE_SHIP', 'TRANSFER_ARRIVAL_DROP_OFF', 'PICKUP_POINT'],
  OTHER: ['PICKUP_POINT'],
};
const DEPARTURE: Record<TravelMode, string[]> = {
  AIR: ['TRANSFER_AIR_DEPARTURE_AIRLINE', 'TRANSFER_AIR_DEPARTURE_FLIGHT_NO', 'TRANSFER_DEPARTURE_DATE', 'TRANSFER_DEPARTURE_TIME', 'TRANSFER_DEPARTURE_PICKUP'],
  RAIL: ['TRANSFER_RAIL_DEPARTURE_LINE', 'TRANSFER_RAIL_DEPARTURE_STATION', 'TRANSFER_DEPARTURE_DATE', 'TRANSFER_DEPARTURE_TIME', 'TRANSFER_DEPARTURE_PICKUP'],
  SEA: ['TRANSFER_PORT_CRUISE_SHIP', 'TRANSFER_DEPARTURE_DATE', 'TRANSFER_PORT_DEPARTURE_TIME', 'TRANSFER_DEPARTURE_PICKUP'],
  OTHER: [],
};
/** a way of arriving or leaving is possible when the tour asks its own questions */
const ARRIVAL_SIGN: Record<string, string[]> = { AIR: ['TRANSFER_AIR_ARRIVAL_AIRLINE', 'TRANSFER_AIR_ARRIVAL_FLIGHT_NO'], RAIL: ['TRANSFER_RAIL_ARRIVAL_LINE', 'TRANSFER_RAIL_ARRIVAL_STATION'], SEA: ['TRANSFER_PORT_ARRIVAL_TIME'] };
const DEPARTURE_SIGN: Record<string, string[]> = { AIR: ['TRANSFER_AIR_DEPARTURE_AIRLINE', 'TRANSFER_AIR_DEPARTURE_FLIGHT_NO'], RAIL: ['TRANSFER_RAIL_DEPARTURE_LINE', 'TRANSFER_RAIL_DEPARTURE_STATION'], SEA: ['TRANSFER_PORT_DEPARTURE_TIME'] };
const CONDITIONAL = new Set([...Object.values(ARRIVAL), ...Object.values(DEPARTURE)].flat());
const PLACES_FOR: Record<TravelMode, TourPlaceKind[]> = { AIR: ['AIRPORT'], SEA: ['PORT'], RAIL: [], OTHER: ['HOTEL', 'LOCATION', 'OTHER'] };
/** answered from the choices already made, never asked */
const NEVER_ASKED = new Set(['AGEBAND']);

export interface Asked {
  q: TourQuestion;
  required: boolean;
  input: 'text' | 'date' | 'time' | 'number' | 'mode' | 'pickup' | 'address';
  /** mode: the ways that apply */
  modes?: TravelMode[];
  /** pickup: the places to choose from */
  places?: TourPlace[];
  /** pickup: an address of one's own is allowed */
  custom?: boolean;
}
export interface TourForm {
  booking: Asked[];
  /** asked once for every person */
  traveller: Asked[];
  /** answers that follow from the option, sent without asking */
  fixed: TourAnswer[];
  arrival?: TravelMode;
  departure?: TravelMode;
  /** the operator needs a pickup place, but this tour offers none that can be shown: it cannot be booked here */
  blocked?: boolean;
}
export interface TourAnswer { question: string; answer: string; unit?: string; travelerNum?: number }

const inputFor = (q: TourQuestion): Asked['input'] => {
  if (q.id === 'TRANSFER_ARRIVAL_MODE' || q.id === 'TRANSFER_DEPARTURE_MODE') return 'mode';
  if (q.id === 'PICKUP_POINT') return 'pickup';
  if (q.type === 'LOCATION_REF_OR_FREE_TEXT') return 'address';
  // the names of rail companies are listed as times, and the boarding time as a text
  if (/_LINE$/.test(q.id)) return 'text';
  if (q.type === 'TIME' || /_TIME$/.test(q.id)) return 'time';
  if (q.type === 'DATE') return 'date';
  return q.type === 'NUMBER_AND_UNIT' ? 'number' : 'text';
};

/** The questions to ask for one option of a tour, given how the travellers say they arrive and leave. */
export function tourForm(t: Pick<TourDetails, 'questions' | 'pickup' | 'options'>, optionCode: string, chosen: { arrival?: string; departure?: string } = {}): TourForm {
  const option = t.options.find((o) => o.code === optionCode);
  const pickup = option?.pickup ?? t.pickup;
  const by = new Map(t.questions.map((q) => [q.id, q]));
  const has = (id: string) => by.has(id);
  const form: TourForm = { booking: [], traveller: [], fixed: [] };
  const ask = (id: string, required: boolean, extra: Partial<Asked> = {}) => {
    const q = by.get(id);
    if (q && !form.booking.some((a) => a.q.id === id)) form.booking.push({ q, required, input: inputFor(q), ...extra });
  };

  if (!pickup.offered) {
    // meeting point only: nothing about arriving or leaving is asked, but the operator's system wants these answered
    for (const id of ['TRANSFER_ARRIVAL_MODE', 'TRANSFER_DEPARTURE_MODE']) if (has(id)) form.fixed.push({ question: id, answer: 'OTHER' });
    if (has('PICKUP_POINT')) form.fixed.push({ question: 'PICKUP_POINT', answer: TOUR_MEET, unit: 'LOCATION_REFERENCE' });
  } else {
    const placesFor = (mode?: TravelMode) => (mode ? pickup.places.filter((p) => PLACES_FOR[mode].includes(p.kind)) : pickup.places);
    const canPickup = (mode?: TravelMode) => pickup.custom || placesFor(mode).length > 0;
    const pickupExtra = (mode?: TravelMode): Partial<Asked> => {
      const places = placesFor(mode);
      return { places: places.length || !mode ? places : [], custom: pickup.custom };
    };
    const signs = (map: Record<string, string[]>) => (['AIR', 'RAIL', 'SEA'] as const).filter((m) => map[m].some(has));
    const pick = (modes: TravelMode[], want?: string): TravelMode | undefined => (modes.length === 1 ? modes[0] : modes.find((m) => m === want));

    const arriveBy = has('TRANSFER_ARRIVAL_MODE'), leaveBy = has('TRANSFER_DEPARTURE_MODE');
    // a pickup is needed, but every place for it is one we cannot name
    const stuck = (mode: TravelMode) => has('PICKUP_POINT') && !canPickup(mode) && !!pickup.hidden?.some((k) => PLACES_FOR[mode].includes(k));
    const signed = signs(ARRIVAL_SIGN);
    const arrivals: TravelMode[] = arriveBy ? signed.filter((m) => !stuck(m)) : [...signed];
    const other = arriveBy && !stuck('OTHER') && (!signed.length || (has('PICKUP_POINT') && canPickup('OTHER')));
    if (other) arrivals.push('OTHER');
    if (arriveBy && !arrivals.length) form.blocked = true;
    else if (arriveBy) {
      form.arrival = pick(arrivals, chosen.arrival);
      if (arrivals.length > 1) ask('TRANSFER_ARRIVAL_MODE', true, { modes: arrivals });
      else form.fixed.push({ question: 'TRANSFER_ARRIVAL_MODE', answer: arrivals[0] });
      for (const id of form.arrival ? ARRIVAL[form.arrival] : []) {
        if (id === 'PICKUP_POINT') { if (canPickup(form.arrival)) ask(id, true, pickupExtra(form.arrival)); }
        // an airport or port transfer without pickup there has no drop-off to state either
        else if (id !== 'TRANSFER_ARRIVAL_DROP_OFF' || form.arrival === 'RAIL' || canPickup(form.arrival)) ask(id, true);
      }
    } else {
      // one way only: the operator's questions say which, and all of them must be answered
      const only = arrivals.length === 1 ? arrivals[0] : undefined;
      for (const id of new Set(Object.values(ARRIVAL).flat())) {
        if (id === 'TRANSFER_PORT_CRUISE_SHIP' && leaveBy && only !== 'SEA') continue; // decided by the departure below
        if (id !== 'PICKUP_POINT') ask(id, true);
      }
      if (has('PICKUP_POINT')) {
        const fits = only ? placesFor(only).length > 0 : false;
        ask('PICKUP_POINT', true, pickupExtra(fits ? only : undefined));
      }
    }

    if (leaveBy) {
      const departures: TravelMode[] = signs(DEPARTURE_SIGN);
      if (other || !departures.length) departures.push('OTHER');
      form.departure = pick(departures, chosen.departure);
      if (departures.length > 1) ask('TRANSFER_DEPARTURE_MODE', true, { modes: departures });
      else form.fixed.push({ question: 'TRANSFER_DEPARTURE_MODE', answer: departures[0] });
      for (const id of form.departure ? DEPARTURE[form.departure] : []) ask(id, true);
    } else for (const id of new Set(Object.values(DEPARTURE).flat())) if (id !== 'TRANSFER_PORT_CRUISE_SHIP') ask(id, true);
  }

  for (const q of t.questions) {
    if (NEVER_ASKED.has(q.id) || CONDITIONAL.has(q.id) || q.id === 'TRANSFER_ARRIVAL_MODE' || q.id === 'TRANSFER_DEPARTURE_MODE') continue;
    const a: Asked = { q, required: q.required !== 'OPTIONAL', input: inputFor(q) };
    if (q.per === 'traveller') form.traveller.push(a); else form.booking.push(a);
  }
  if (form.booking.some((a) => a.input === 'pickup' && !a.custom && !a.places?.length)) form.blocked = true;
  return form;
}

// ---------------- checking the answers ----------------

export interface GivenAnswer { answer: string; unit?: string }
export interface GivenAnswers { booking: Record<string, GivenAnswer>; travellers: Record<string, GivenAnswer>[] }
export interface AnswerProblem {
  question: string;
  /** which person, from 0; missing for the booking as a whole */
  traveller?: number;
  code: 'required' | 'invalid' | 'too_long' | 'emoji' | 'range' | 'age' | 'expired' | 'choice';
}

const EMOJI = /[\p{Extended_Pictographic}\u{1F1E6}-\u{1F1FF}\u{FE0F}\u{200D}]/u;
/** a name as printed in a passport or on a card: Latin letters, accents included */
export const TOUR_NAME = /^\p{Script=Latin}[\p{Script=Latin}\p{M}' .-]{0,49}$/u;
const RANGE: Record<string, [number, number]> = { cm: [30, 260], ft: [1, 8.6], kg: [1, 400], lbs: [2, 900] };
const isDate = (s: string) => /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(s + 'T00:00:00Z')) && new Date(s + 'T00:00:00Z').toISOString().slice(0, 10) === s;

function yearsOn(born: string, on: string): number {
  const years = Number(on.slice(0, 4)) - Number(born.slice(0, 4));
  return on.slice(5) < born.slice(5) ? years - 1 : years;
}

function checkOne(a: Asked, given: GivenAnswer | undefined, ctx: { date: string; band?: TourBand }): { ok?: { answer: string; unit?: string }; problem?: AnswerProblem['code'] } {
  const answer = String(given?.answer ?? '').replace(/[\u0000-\u001f\u007f]+/g, ' ').replace(/\s+/g, ' ').trim();
  if (!answer) return a.required ? { problem: 'required' } : {};
  if (EMOJI.test(answer)) return { problem: 'emoji' };
  if (answer.length > a.q.max) return { problem: 'too_long' };
  switch (a.input) {
    case 'mode': return a.modes?.includes(answer as TravelMode) ? { ok: { answer } } : { problem: 'choice' };
    case 'pickup': {
      if (given?.unit === 'FREETEXT') return a.custom && answer.length >= 3 ? { ok: { answer, unit: 'FREETEXT' } } : { problem: 'invalid' };
      return a.places?.some((p) => p.ref === answer) ? { ok: { answer, unit: 'LOCATION_REFERENCE' } } : { problem: 'choice' };
    }
    case 'address': return answer.length >= 3 ? { ok: { answer, unit: 'FREETEXT' } } : { problem: 'invalid' };
    case 'time': return /^([01]\d|2[0-3]):[0-5]\d$/.test(answer) ? { ok: { answer } } : { problem: 'invalid' };
    case 'number': {
      const unit = given?.unit ?? '';
      if (!a.q.units?.includes(unit) || !/^\d{1,3}(\.\d{1,2})?$/.test(answer)) return { problem: 'invalid' };
      const r = RANGE[unit], n = Number(answer);
      return !r || (n >= r[0] && n <= r[1]) ? { ok: { answer, unit } } : { problem: 'range' };
    }
    case 'date': {
      if (!isDate(answer)) return { problem: 'invalid' };
      if (a.q.id === 'DATE_OF_BIRTH') {
        const age = yearsOn(answer, ctx.date);
        if (age < 0 || age > 120) return { problem: 'invalid' };
        return ctx.band && ctx.band.band !== 'TRAVELER' && (age < ctx.band.from || age > ctx.band.to) ? { problem: 'age' } : { ok: { answer } };
      }
      if (a.q.id === 'PASSPORT_EXPIRY') return answer > ctx.date ? { ok: { answer } } : { problem: 'expired' };
      return { ok: { answer } };
    }
    default:
      if (a.q.id.startsWith('FULL_NAMES_') && !TOUR_NAME.test(answer)) return { problem: 'invalid' };
      if (a.q.allowed?.length && !a.q.allowed.includes(answer)) return { problem: 'choice' };
      return { ok: { answer } };
  }
}

/**
 * The answers as the operator's system wants them, or what is still wrong. Anything that was not asked
 * is ignored, so a page cannot slip in answers of its own.
 */
export function tourAnswers(t: TourDetails, optionCode: string, pax: TourPax[], date: string, given: GivenAnswers): { answers: TourAnswer[]; problems: AnswerProblem[] } {
  const form = tourForm(t, optionCode, { arrival: given.booking.TRANSFER_ARRIVAL_MODE?.answer, departure: given.booking.TRANSFER_DEPARTURE_MODE?.answer });
  const answers: TourAnswer[] = [...form.fixed];
  const problems: AnswerProblem[] = [];
  if (form.blocked) problems.push({ question: 'PICKUP_POINT', code: 'choice' });
  for (const a of form.booking) {
    const r = checkOne(a, given.booking[a.q.id], { date });
    if (r.problem) problems.push({ question: a.q.id, code: r.problem });
    else if (r.ok) answers.push({ question: a.q.id, ...r.ok });
  }
  travellerBands(t, pax).forEach((band, i) => {
    if (t.questions.some((q) => q.id === 'AGEBAND')) answers.push({ question: 'AGEBAND', answer: band.band, travelerNum: i + 1 });
    for (const a of form.traveller) {
      const r = checkOne(a, given.travellers[i]?.[a.q.id], { date, band });
      if (r.problem) problems.push({ question: a.q.id, traveller: i, code: r.problem });
      else if (r.ok) answers.push({ question: a.q.id, ...r.ok, travelerNum: i + 1 });
    }
  });
  return { answers, problems };
}

/** Answers staff may read back: never passport details, birth dates, height or weight. */
export const isPrivateAnswer = (question: string): boolean => /^(PASSPORT_|DATE_OF_BIRTH$|HEIGHT$|WEIGHT$)/.test(question);

// ---------------- availability and the booked tour ----------------

export interface TourSlot {
  option: string;
  start_time?: string;
  available: boolean;
  /** places left, when the operator says so */
  left?: number;
  reason?: 'NOT_OPERATING' | 'SOLD_OUT' | 'PAST_BOOKING_CUTOFF' | 'TRAVELER_MISMATCH' | 'UNKNOWN';
  amount_minor?: number;
  /** the price without today's discount */
  before_minor?: number;
  /** paid to the operator on the day, on top of the price */
  extras?: { name: string; amount: number; currency: string }[];
}

/** What was booked, kept with the booking and shown on its page. */
export interface BookedTour {
  code: string;
  date: string;
  start_time?: string;
  option: string;
  option_title?: string;
  pax: TourPax[];
  language?: { type: string; language: string };
  start?: TourPoint[];
  extras?: { name: string; amount: number; currency: string }[];
  ticket?: string[];
  operator?: string;
  confirmation: TourDetails['confirmation'];
}
