/**
 * Checkout for flights and hotels GraceLink sells itself: re-check the price, collect passengers (or one guest per room) and contact,
 * then hand over to Stripe Checkout, or, when LiteAPI takes the payment, show its card form (Stripe Elements, in a
 * frame from Stripe) on this page. Card details never touch this site.
 */
import type { NormalizedOffer, SearchResponse } from '@gracelink/core/schema';
import { checkoutHeaders, api, dateLabel, duration, esc, getJson, localeHref, t, timeOf } from './common';
import { airlineHtml, byHtml, flightsOf, numberHtml, otherBack, stopsText, type Flight } from './pass';
import { cancelBadge, payAtHotel, tc } from './stay';
import { bookedTourHtml } from './tour-view';

interface Quote {
  search_id: string; offer_id: string; category: string; offer: NormalizedOffer; airlines?: SearchResponse['airlines']; sell_minor: number; currency: string; price_changed: boolean;
  passenger_types: string[]; childAges?: number[]; infantAges?: number[]; documents_required: boolean; nationality_required?: boolean; nationalities?: string[]; conditions: string[]; expires_at?: string;
  first_departure: string; last_departure: string; test_mode: boolean; terms_url: string; paid_to_supplier?: boolean;
}

/** A card payment the supplier takes (LiteAPI's Payment SDK). */
interface HostedPay { client_secret: string; publishable_key: string; amount_minor: number; currency: string; quoted_minor: number }

let stripeJs: Promise<any> | null = null;
/** Stripe's own script: it must come from js.stripe.com, and is only loaded where it is needed. */
function loadStripe(): Promise<any> {
  stripeJs ??= new Promise((resolve, reject) => {
    const el = document.createElement('script');
    el.src = 'https://js.stripe.com/v3/';
    el.onload = () => ((window as any).Stripe ? resolve((window as any).Stripe) : reject(new Error('Stripe.js did not start')));
    el.onerror = () => { stripeJs = null; el.remove(); reject(new Error('Stripe.js could not be loaded')); };
    document.head.append(el);
  });
  return stripeJs;
}

/** Tells the server the supplier has the payment. Harmless to repeat: the supplier checks the payment itself. */
export function completeBooking(ref: string, token: string, paymentToken?: string): Promise<Response> {
  return fetch(api('/checkout/complete'), { method: 'POST', keepalive: true, headers: { 'content-type': 'application/json' }, body: JSON.stringify({ ref, token, ...(paymentToken ? { payment_token: paymentToken } : {}) }) });
}

const NAME = /^[A-Za-z][A-Za-z' -]{0,48}[A-Za-z]$|^[A-Za-z]$/;
export const PHONE = /^\+[1-9]\d{6,14}$/;
export const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const PASSPORT = /^[A-Z0-9]{5,20}$/;
// ISO 3166-1 alpha-2 (plus XK, used on Kosovo passports); names come from the browser in the page language
const COUNTRIES = ('AD AE AF AG AI AL AM AO AR AS AT AU AW AZ BA BB BD BE BF BG BH BI BJ BM BN BO BR BS BT BW BY BZ CA CD CF CG CH CI CK CL CM CN CO CR CU CV CW CY CZ '
  + 'DE DJ DK DM DO DZ EC EE EG ER ES ET FI FJ FK FM FO FR GA GB GD GE GG GH GI GL GM GN GQ GR GT GU GW GY HK HN HR HT HU ID IE IL IM IN IQ IR IS IT JE JM JO JP '
  + 'KE KG KH KI KM KN KP KR KW KY KZ LA LB LC LI LK LR LS LT LU LV LY MA MC MD ME MG MH MK ML MM MN MO MR MS MT MU MV MW MX MY MZ NA NC NE NG NI NL NO NP NR NU NZ '
  + 'OM PA PE PF PG PH PK PL PR PS PT PW PY QA RO RS RU RW SA SB SC SD SE SG SH SI SK SL SM SN SO SR SS ST SV SX SY SZ TC TD TG TH TJ TL TM TN TO TR TT TV TW TZ '
  + 'UA UG US UY UZ VA VC VE VG VI VN VU WS XK YE ZA ZM ZW').split(' ');

const $ = <T extends Element = HTMLElement>(s: string, root: ParentNode = document) => root.querySelector<T>(s);

export function moneyExact(minor: number, currency: string): string {
  return new Intl.NumberFormat(document.documentElement.lang === 'ar' ? 'ar-SA-u-nu-latn' : 'en-GB', { style: 'currency', currency, currencyDisplay: 'narrowSymbol', minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(minor / 100);
}

/** Bookings made in this browser: ref → access token (lets the customer reopen the booking page). */
export function rememberBooking(ref: string, token: string) {
  try {
    const all = JSON.parse(localStorage.getItem('gl_bookings') || '{}');
    all[ref] = token;
    localStorage.setItem('gl_bookings', JSON.stringify(all));
  } catch { /* private mode: the customer can still look the booking up by email */ }
}

function legHtml(label: string, f?: Flight) {
  if (!f?.dep) return '';
  return `<div class="co-leg">
    <div class="co-leg-h">${esc(label)} · ${esc(dateLabel(f.dep, { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' }))} ${numberHtml(f.no)}</div>
    <div class="itin">
      <div><div class="t">${esc(timeOf(f.dep))}</div><div class="c">${esc(f.from || '')}</div></div>
      <div class="mid">${esc(duration(f.mins))}<div class="line"></div>${esc(stopsText(f.stops))}${f.via ? ` <bdi>${esc(f.via)}</bdi>` : ''}</div>
      <div style="text-align:end"><div class="t">${esc(timeOf(f.arr))}</div><div class="c">${esc(f.to || '')}</div></div>
    </div>
    ${byHtml(f.by)}
  </div>`;
}

function stayHtml(o: NormalizedOffer) {
  const day = (d?: string) => esc(dateLabel(d || '', { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' }));
  const nights = o.check_in && o.check_out ? Math.max(1, Math.round((Date.parse(o.check_out) - Date.parse(o.check_in)) / 86400000)) : 0;
  const due = payAtHotel(o);
  return `${o.image ? `<img class="co-hotel-img" src="${esc(o.image)}" alt="" width="640" height="300" loading="lazy" onerror="this.remove()">` : ''}
    <div class="airline"><bdi>${esc(o.hotel_name || '')}</bdi>${o.stars ? `<span class="stars" aria-label="${esc(String(o.stars))} stars">${'★'.repeat(Math.min(5, Math.round(o.stars)))}</span>` : ''}</div>
    ${o.address || o.city ? `<p class="muted co-stay-p"><bdi>${esc([o.address, o.city].filter(Boolean).join(', '))}</bdi></p>` : ''}
    <div class="co-leg co-stay"><div><div class="co-leg-h">${esc(t('co.checkin'))}</div>${day(o.check_in)}</div><div><div class="co-leg-h">${esc(t('co.checkout'))}</div>${day(o.check_out)}</div></div>
    <p class="muted co-stay-p">${esc([nights ? t('co.nights', { n: nights }) : '', o.rooms ? t('co.stay', { rooms: o.rooms, guests: o.guests || o.rooms }) : ''].filter(Boolean).join(' · '))}</p>
    ${o.room_name || o.board ? `<p class="co-stay-p"><bdi>${esc([o.room_name, o.board].filter(Boolean).join(' · '))}</bdi></p>` : ''}
    ${cancelBadge(o)}
    ${due ? `<p class="muted co-stay-p">${esc(due)}</p>` : ''}`;
}

export function tripHtml(o: NormalizedOffer, airlines?: SearchResponse['airlines']) {
  if (o.category === 'hotels') return stayHtml(o);
  if (o.category === 'tours') return bookedTourHtml(o as Parameters<typeof bookedTourHtml>[0]);
  const [there, home] = flightsOf(o);
  return `${airlineHtml(airlines, o.airline, o.airline_name)}
    ${legHtml(t('co.outbound'), there)}
    ${home && otherBack(o) ? airlineHtml(airlines, o.return_airline, o.return_airline_name) : ''}
    ${legHtml(t('co.return'), home)}
    ${o.baggage ? `<p class="muted">${esc(t('results.baggage'))}: <bdi>${esc(o.baggage)}</bdi></p>` : ''}`;
}

function field(id: string, label: string, input: string, hint = '') {
  return `<div class="field" data-field="${id}"><label for="${id}">${esc(label)}</label>${input}<small class="field-err" id="${id}-err" hidden></small>${hint ? `<small class="hint">${esc(hint)}</small>` : ''}</div>`;
}

function guestHtml(i: number) {
  const p = `p${i}`;
  const titles = ['mr', 'ms', 'mrs', 'miss', 'dr'].map((v) => `<option value="${v}">${esc(t(`co.title.${v}`))}</option>`).join('');
  return `<fieldset class="co-pax" data-pax="${i}" data-type="guest">
    <legend>${esc(t('co.roomN', { n: i + 1 }))} · ${esc(t('co.type.guest'))}</legend>
    <div class="fields co-grid">
      ${field(`${p}-title`, t('co.title.label'), `<select id="${p}-title" name="title" required>${titles}</select>`)}
      ${field(`${p}-given`, t('co.given'), `<input id="${p}-given" name="given_name" required maxlength="50" autocomplete="${i === 0 ? 'given-name' : 'off'}" dir="ltr" spellcheck="false">`)}
      ${field(`${p}-family`, t('co.family'), `<input id="${p}-family" name="family_name" required maxlength="50" autocomplete="${i === 0 ? 'family-name' : 'off'}" dir="ltr" spellcheck="false">`)}
    </div>
  </fieldset>`;
}

/** The age each child and infant was priced at, in passenger order. */
function pricedAges(q: Quote): (number | undefined)[] {
  let child = 0, infant = 0;
  return q.passenger_types.map((type) => (type === 'child' ? q.childAges?.[child++] : type === 'infant_without_seat' ? q.infantAges?.[infant++] : undefined));
}
const ageOn = (born: string, on: string) => Number(on.slice(0, 4)) - Number(born.slice(0, 4)) - (on.slice(5) < born.slice(5) ? 1 : 0);

function passengerHtml(i: number, type: string, age: number | undefined, docsRequired: boolean, countries: string, nationalities: string | null) {
  if (type === 'guest') return guestHtml(i);
  const p = `p${i}`;
  const today = new Date().toISOString().slice(0, 10);
  const titles = ['mr', 'ms', 'mrs', 'miss', ...(type === 'adult' ? ['dr'] : [])].map((v) => `<option value="${v}">${esc(t(`co.title.${v}`))}</option>`).join('');
  return `<fieldset class="co-pax" data-pax="${i}" data-type="${esc(type)}">
    <legend>${esc(t('co.passengerN', { n: i + 1 }))} · ${esc(t(`co.type.${type}`))}${age === undefined ? '' : ` · ${esc(t('co.agePriced', { n: age }))}`}</legend>
    <div class="fields co-grid">
      ${field(`${p}-title`, t('co.title.label'), `<select id="${p}-title" name="title" required>${titles}</select>`)}
      ${field(`${p}-given`, t('co.given'), `<input id="${p}-given" name="given_name" required maxlength="50" autocomplete="${i === 0 ? 'given-name' : 'off'}" dir="ltr" spellcheck="false" autocapitalize="characters">`)}
      ${field(`${p}-family`, t('co.family'), `<input id="${p}-family" name="family_name" required maxlength="50" autocomplete="${i === 0 ? 'family-name' : 'off'}" dir="ltr" spellcheck="false" autocapitalize="characters">`)}
      ${field(`${p}-gender`, t('co.gender'), `<select id="${p}-gender" name="gender" required><option value="" disabled selected></option><option value="m">${esc(t('co.gender.m'))}</option><option value="f">${esc(t('co.gender.f'))}</option></select>`)}
      ${field(`${p}-born`, t('co.born'), `<input id="${p}-born" name="born_on" type="date" required max="${today}" min="1900-01-01">`)}
      ${nationalities ? field(`${p}-nat`, t('co.nationality'), `<select id="${p}-nat" name="nationality" required><option value=""></option>${nationalities}</select>`) : ''}
    </div>
    <div class="co-doc">
      <div class="co-doc-h">${esc(docsRequired ? t('co.passportH') : t('co.passportOptional'))}</div>
      <div class="fields co-grid">
        ${field(`${p}-pp`, t('co.passport'), `<input id="${p}-pp" name="doc_number" ${docsRequired ? 'required' : ''} maxlength="20" dir="ltr" autocomplete="off" spellcheck="false" autocapitalize="characters">`)}
        ${field(`${p}-ppc`, t('co.passportCountry'), `<select id="${p}-ppc" name="doc_country" ${docsRequired ? 'required' : ''}><option value=""></option>${countries}</select>`)}
        ${field(`${p}-ppe`, t('co.passportExpiry'), `<input id="${p}-ppe" name="doc_expires" type="date" ${docsRequired ? 'required' : ''} min="${today}">`)}
      </div>
    </div>
  </fieldset>`;
}

export function setErr(id: string, msg: string | null) {
  const el = document.getElementById(`${id}-err`);
  const box = document.querySelector(`[data-field="${id}"]`);
  if (!el || !box) return;
  el.hidden = !msg; el.textContent = msg || '';
  box.classList.toggle('invalid', !!msg);
  const input = document.getElementById(id);
  if (input) { if (msg) { input.setAttribute('aria-invalid', 'true'); input.setAttribute('aria-describedby', `${id}-err`); } else input.removeAttribute('aria-invalid'); }
}

/** Countries as <option>s, named and sorted in the language of the page. */
export function countryOptions(only?: string[]): string {
  let dn: Intl.DisplayNames | null = null;
  try { dn = new Intl.DisplayNames([document.documentElement.lang || 'en'], { type: 'region' }); } catch { /* old browser: codes only */ }
  return COUNTRIES.filter((c) => !only?.length || only.includes(c)).map((c) => ({ c, n: (dn?.of(c) as string) || c })).sort((a, b) => a.n.localeCompare(b.n)).map((x) => `<option value="${x.c}">${esc(x.n)}</option>`).join('');
}

/** The terms page set in the admin panel: only a path on this site or an https:// page (the server checks this too). */
export function termsHref(url: string): string | null {
  return /^\/(?![\/\\])\S*$/.test(url) ? localeHref(url) : /^https:\/\/[^\s/?#\\]+(?:[/?#]\S*)?$/i.test(url) ? url : null;
}

export function initCheckout() {
  const root = $('[data-checkout]')!;
  const params = new URLSearchParams(location.search);
  const s = params.get('s') || '', o = params.get('o') || '';
  const show = (sel: string, on = true) => { const el = $(sel, root); if (el) el.hidden = !on; };
  const message = (text: string, kind: 'warn' | 'err' | 'ok' = 'warn') => {
    const el = $('[data-message]', root)!;
    el.textContent = text; el.className = `notice ${kind}`; el.hidden = false;
  };
  if (params.get('cancelled')) message(t('co.cancelled'));
  if (!/^[a-z0-9]{4,40}$/i.test(s) || !/^[a-z0-9]{4,60}$/i.test(o)) { show('[data-loading]', false); show('[data-gone]'); return; }

  let quote: Quote;
  let ages: (number | undefined)[] = [];

  const renderQuote = (q: Quote) => {
    quote = q;
    // the page is written for flights; hotel stays swap in their own wording
    if (q.category === 'hotels') for (const el of root.querySelectorAll<HTMLElement>('[data-tc]')) el.textContent = tc(q.category, el.dataset.tc!);
    $('[data-trip]', root)!.innerHTML = tripHtml(q.offer, q.airlines);
    $('[data-total]', root)!.textContent = moneyExact(q.sell_minor, q.currency);
    $('[data-charged]', root)!.textContent = t('co.charged', { currency: q.currency });
    if (q.paid_to_supplier) {
      loadStripe().catch(() => { /* tried again when the customer pays */ });
      $('[data-pay-note]', root)!.textContent = t('co.payNote.s');
    }
    const cond = $('[data-conditions]', root)!;
    cond.innerHTML = q.conditions.length ? `<h3>${esc(tc(q.category, 'co.conditions'))}</h3><ul>${q.conditions.map((c) => `<li dir="auto">${esc(c)}</li>`).join('')}</ul>` : '';
    show('[data-test]', q.test_mode);
    const exp = $('[data-expires]', root)!;
    exp.hidden = !q.expires_at;
    if (q.expires_at) exp.textContent = t('co.expires', { time: new Date(q.expires_at).toLocaleTimeString(document.documentElement.lang === 'ar' ? 'ar-SA-u-nu-latn' : 'en-GB', { hour: '2-digit', minute: '2-digit' }) });
    const terms = termsHref(q.terms_url);
    if (terms) $<HTMLAnchorElement>('[data-terms-link]', root)!.href = terms;
  };

  const renderForm = (q: Quote) => {
    ages = pricedAges(q);
    $('[data-pax-list]', root)!.innerHTML = q.passenger_types.map((type, i) => passengerHtml(i, type, ages[i], q.documents_required, countryOptions(), q.nationality_required ? countryOptions(q.nationalities) : null)).join('');
    show('[data-form]');
  };

  getJson<{ quote: Quote }>(`/checkout/quote?s=${encodeURIComponent(s)}&o=${encodeURIComponent(o)}`)
    .then(({ quote: q }) => {
      show('[data-loading]', false);
      renderQuote(q);
      renderForm(q);
      show('[data-summary]');
      if (q.price_changed) message(tc(q.category, 'co.priceChanged', { price: moneyExact(q.sell_minor, q.currency) }));
    })
    .catch((e: any) => {
      show('[data-loading]', false);
      if (e.status === 503) { message(t('co.unavailable'), 'err'); return; }
      show('[data-gone]');
    });

  const form = $<HTMLFormElement>('[data-form]', root)!;
  const read = (fs: Element, name: string) => (fs.querySelector<HTMLInputElement | HTMLSelectElement>(`[name="${name}"]`)?.value || '').trim();

  function collect(): { body: unknown; ok: boolean } {
    let ok = true;
    const bad = (id: string, msg: string) => { setErr(id, msg); ok = false; };
    const passengers = [...form.querySelectorAll('[data-pax]')].map((fs) => {
      const i = Number(fs.getAttribute('data-pax'));
      const p = `p${i}`;
      ['title', 'given', 'family', 'gender', 'born', 'pp', 'ppc', 'ppe'].forEach((k) => setErr(`${p}-${k}`, null));
      const given = read(fs, 'given_name').replace(/\s+/g, ' '), family = read(fs, 'family_name').replace(/\s+/g, ' ');
      if (!given) bad(`${p}-given`, t('co.err.required')); else if (!NAME.test(given)) bad(`${p}-given`, t('co.err.name'));
      if (!family) bad(`${p}-family`, t('co.err.required')); else if (!NAME.test(family)) bad(`${p}-family`, t('co.err.name'));
      if (fs.getAttribute('data-type') === 'guest') return { type: 'guest', title: read(fs, 'title'), given_name: given, family_name: family };
      setErr(`${p}-nat`, null);
      const nationality = read(fs, 'nationality');
      if (quote.nationality_required && !nationality) bad(`${p}-nat`, t('co.err.required'));
      const gender = read(fs, 'gender'); if (!gender) bad(`${p}-gender`, t('co.err.required'));
      const born = read(fs, 'born_on'); if (!born) bad(`${p}-born`, t('co.err.required')); else if (ages[i] !== undefined && ageOn(born, quote.first_departure) !== ages[i]) bad(`${p}-born`, t('co.err.age', { n: ages[i]! }));
      const number = read(fs, 'doc_number').toUpperCase().replace(/\s+/g, ''), country = read(fs, 'doc_country'), expires = read(fs, 'doc_expires');
      const anyDoc = !!(number || country || expires);
      if (quote.documents_required || anyDoc) {
        if (!number) bad(`${p}-pp`, t('co.err.required')); else if (!PASSPORT.test(number)) bad(`${p}-pp`, t('co.err.passport'));
        if (!country) bad(`${p}-ppc`, t('co.err.required'));
        if (!expires) bad(`${p}-ppe`, t('co.err.required'));
      }
      return {
        type: fs.getAttribute('data-type'), title: read(fs, 'title'), given_name: given, family_name: family, gender, born_on: born, ...(nationality ? { nationality } : {}),
        ...(anyDoc ? { document: { type: 'passport', number, issuing_country: country, expires_on: expires } } : {}),
      };
    });
    setErr('co-email', null); setErr('co-phone', null);
    const email = read(form, 'email'), phone = read(form, 'phone').replace(/[\s()-]/g, '').replace(/^00/, '+');
    if (!EMAIL.test(email)) bad('co-email', t('co.err.email'));
    if (!PHONE.test(phone)) bad('co-phone', t('co.err.phone'));
    return { ok, body: { s, o, expected: { amount_minor: quote.sell_minor, currency: quote.currency }, passengers, contact: { email, phone }, accept_terms: (form.querySelector<HTMLInputElement>('[name="accept_terms"]')!).checked, locale: document.documentElement.lang === 'ar' ? 'ar' : 'en' } };
  }

  // an error goes away as soon as its field is changed
  form.addEventListener('input', (ev) => { const id = (ev.target as HTMLElement).id; if (id) setErr(id, null); });

  const errBox = $('[data-error]', root)!;

  /** The card form, in place of the traveller form. The booking is made once Stripe has the payment. */
  async function payHere(pay: HostedPay, ref: string, token: string) {
    const Stripe = await loadStripe();
    const ar = document.documentElement.lang === 'ar';
    const stripe = Stripe(pay.publishable_key, { locale: ar ? 'ar' : 'en-GB' });
    const elements = stripe.elements({ clientSecret: pay.client_secret, appearance: { theme: document.documentElement.dataset.theme === 'dark' ? 'night' : 'stripe', variables: { borderRadius: '10px' } } });
    const price = moneyExact(pay.amount_minor, pay.currency);
    $('[data-total]', root)!.textContent = price;
    if (pay.amount_minor !== pay.quoted_minor) message(t('co.payTotal.s', { price })); // the supplier's payment fee
    form.hidden = true;
    show('[data-hosted]');
    const box = $<HTMLFormElement>('[data-hosted]', root)!;
    elements.create('payment').mount($('[data-card]', box)!);
    const button = $<HTMLButtonElement>('button', box)!, bad = $('[data-card-error]', box)!;
    button.textContent = t('co.payNow', { price });
    box.scrollIntoView({ behavior: 'smooth', block: 'start' });
    const done = `${localeHref('/booking/')}?ref=${encodeURIComponent(ref)}&paid=1`;
    box.addEventListener('submit', async (ev) => {
      ev.preventDefault();
      bad.hidden = true;
      button.disabled = true;
      const { error, paymentIntent } = await stripe.confirmPayment({ elements, redirect: 'if_required', confirmParams: { return_url: location.origin + done } })
        .catch(() => ({ error: { message: t('co.error') } }));
      if (error || !['succeeded', 'requires_capture', 'processing'].includes(paymentIntent?.status)) {
        bad.textContent = error?.message || t('co.error'); bad.hidden = false;
        button.disabled = false;
        return;
      }
      button.textContent = t('co.booking.s');
      // the booking page shows the progress (and repeats this call if it got lost)
      await Promise.race([completeBooking(ref, token).catch(() => null), new Promise((r) => setTimeout(r, 2500))]);
      location.assign(done);
    });
  }
  const submit = $<HTMLButtonElement>('[data-submit]', root)!;
  const attempt = checkoutHeaders();
  form.addEventListener('submit', async (ev) => {
    ev.preventDefault();
    errBox.hidden = true;
    const { ok, body } = collect();
    const terms = form.querySelector<HTMLInputElement>('[name="accept_terms"]')!;
    if (!ok || !terms.checked) {
      errBox.textContent = !ok ? t('co.fix') : tc(quote.category, 'co.terms');
      errBox.hidden = false;
      (form.querySelector('[aria-invalid="true"]') as HTMLElement | null ?? terms).focus();
      return;
    }
    submit.disabled = true;
    const label = submit.textContent;
    submit.textContent = t('co.paying');
    try {
      const payload = JSON.stringify(body);
      const r = await fetch(api('/checkout/book'), { method: 'POST', headers: attempt(payload), body: payload });
      const j = await r.json().catch(() => ({}));
      if (r.ok && j.pay && j.ref && j.token) {
        rememberBooking(j.ref, j.token);
        await payHere(j.pay, j.ref, j.token);
        return;
      }
      if (r.ok && j.url && j.ref && j.token) {
        rememberBooking(j.ref, j.token);
        location.assign(j.url);
        return;
      }
      if (r.status === 409 && j.code === 'price_changed' && j.quote) {
        renderQuote(j.quote);
        message(tc(j.quote.category, 'co.priceChanged', { price: moneyExact(j.quote.sell_minor, j.quote.currency) }));
        $('[data-summary]', root)!.scrollIntoView({ behavior: 'smooth', block: 'start' });
      } else if (r.status === 409 || r.status === 404) {
        show('[data-gone]'); form.hidden = true;
      } else {
        errBox.textContent = j.error && (r.status === 422 || r.status === 400 || r.status === 503 || r.status === 429) ? (j.problems?.join(' · ') || j.error) : t('co.error');
        errBox.hidden = false;
      }
    } catch {
      errBox.textContent = t('co.error'); errBox.hidden = false;
    }
    submit.disabled = false;
    submit.textContent = label;
  });
}
