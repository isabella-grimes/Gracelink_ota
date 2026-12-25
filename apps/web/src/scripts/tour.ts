/**
 * The page of a tour that is booked on this site.
 *
 *   details → date and travellers → live times and prices → the operator's questions → places held
 *           → the tour partner's card form → booked, or waiting for the operator
 *
 * The questions come from @gracelink/core/tour, which the server uses to check them again. Card details go
 * into the partner's own frame; this page only passes on the one-time token it returns.
 */
import {
  checkPax, paxTotal, TOUR_LATER, TOUR_MEET, TOUR_NAME, tourAnswers, tourForm, travellerBands,
  type AnswerProblem, type Asked, type GivenAnswer, type GivenAnswers, type PaxProblem, type TourDetails, type TourLanguage, type TourPax, type TourSlot,
} from '@gracelink/core/tour';
import { completeBooking, countryOptions, EMAIL, moneyExact, PHONE, rememberBooking, setErr, termsHref } from './checkout';
import { checkoutHeaders, esc, getJson, localeHref, money, t } from './common';
import { choiceHtml, durationText, en, extrasText, languageName, pointsHtml } from './tour-view';

interface Page { tour: TourDetails; currency: string; from: number; date?: string; adults: number; test_mode: boolean; terms_url: string }
interface Hold { ref: string; token: string; pay: { session_token: string; amount_minor: number; currency: string; valid_until: number } }

const PAY_JS = 'https://checkout-assets.payments.tamg.cloud/stable/v2/payment.js';
let payJs: Promise<any> | null = null;
/** The partner's card form: it must come from their address, and is only loaded where it is needed. */
function loadPayment(): Promise<any> {
  payJs ??= new Promise((resolve, reject) => {
    const el = document.createElement('script');
    const fail = (why: string) => { payJs = null; el.remove(); reject(new Error(why)); };
    el.src = PAY_JS;
    el.onload = () => { const P = (window as any).Payment; if (P?.init) resolve(P); else fail('The card form did not start'); };
    el.onerror = () => fail('The card form could not be loaded');
    document.head.append(el);
  });
  return payJs;
}

const isoToday = () => { const d = new Date(); return new Date(d.getTime() - d.getTimezoneOffset() * 60_000).toISOString().slice(0, 10); };
const plus = (iso: string, days: number) => new Date(Date.parse(iso + 'T00:00:00Z') + days * 86400_000).toISOString().slice(0, 10);

export function initTour() {
  const root = document.querySelector<HTMLElement>('[data-tour]')!;
  const $ = <T extends HTMLElement = HTMLElement>(s: string) => root.querySelector<T>(s)!;
  const params = new URLSearchParams(location.search);
  const s = params.get('s') || '', o = params.get('o') || '';
  const gone = (text?: string) => { $('[data-loading]').hidden = true; $('[data-view]').hidden = true; if (text) $('[data-gone-text]').textContent = text; $('[data-gone]').hidden = false; };
  if (!/^[a-z0-9]{4,40}$/i.test(s) || !/^[a-z0-9]{4,60}$/i.test(o)) { gone(); return; }

  let page: Page, tour: TourDetails;
  let slots: TourSlot[] = [];
  let slot: TourSlot | null = null;
  let asked: { date: string; pax: TourPax[] } | null = null;
  let request = 0;
  /** what has been typed so far, kept while the questions change with the option or the way of travelling */
  const typed = new Map<string, string>();
  const when = $<HTMLFormElement>('[data-when]'), form = $<HTMLFormElement>('[data-form]'), pay = $<HTMLFormElement>('[data-pay]');
  const dateInput = when.querySelector<HTMLInputElement>('[name="date"]')!;
  const counts = new Map<string, number>();
  const message = (text: string | null, kind: 'warn' | 'err' = 'warn') => { const el = $('[data-message]'); el.textContent = text || ''; el.className = `notice ${kind}`; el.hidden = !text; };
  const errorIn = (sel: string, text: string | null) => { const el = $(sel); el.textContent = text || ''; el.hidden = !text; };

  // ---------------- the tour ----------------

  function renderAbout() {
    const list = (title: string, items: string[]) => (items.length ? `<details class="tp-more"><summary>${esc(title)}</summary><ul>${items.map((x) => `<li>${en(x)}</li>`).join('')}</ul></details>` : '');
    const images = tour.images.filter((u) => /^https:\/\//.test(u));
    const group = tour.group.min > 1 ? t('tp.group', { min: tour.group.min, max: tour.group.max }) : t('tp.groupMax', { max: tour.group.max });
    $('[data-head]').innerHTML = `<h1 lang="en" dir="auto">${esc(tour.title)}</h1>
      <p class="tp-facts">${[
        tour.rating ? `<span>★ <strong>${esc(tour.rating.toFixed(1))}</strong>/5${tour.reviews ? ` · ${esc(t('tp.reviews', { n: tour.reviews }))}` : ''} <small>${esc(t('tp.reviewsBy'))}</small></span>` : '',
        durationText(tour.duration) ? `<span>${esc(durationText(tour.duration))}</span>` : '', `<span>${esc(group)}</span>`, tour.confirmation === 'INSTANT' ? `<span>${esc(t('tp.instant'))}</span>` : '',
      ].filter(Boolean).join('')}</p>
      ${images.length ? `<div class="tp-gallery"><img class="tp-photo" data-photo src="${esc(images[0])}" alt="${esc(tour.title)}" width="960" height="540" decoding="async" fetchpriority="high">
        ${images.length > 1 ? `<div class="tp-thumbs" role="group" aria-label="${esc(t('tp.photos'))}">${images.map((u, i) => `<button type="button" data-thumb="${i}" aria-label="${esc(t('tp.photoN', { n: i + 1 }))}"${i ? '' : ' aria-current="true"'}><img src="${esc(u)}" alt="" width="96" height="64" loading="lazy" decoding="async"></button>`).join('')}</div>` : ''}</div>` : ''}`;
    $('[data-head]').addEventListener('click', (ev) => {
      const b = (ev.target as HTMLElement).closest<HTMLElement>('[data-thumb]');
      if (!b) return;
      $<HTMLImageElement>('[data-photo]').src = images[Number(b.dataset.thumb)];
      for (const x of root.querySelectorAll('[data-thumb]')) if (x === b) x.setAttribute('aria-current', 'true'); else x.removeAttribute('aria-current');
    });
    let day = 0;
    const steps = tour.steps.map((x, i) => `${x.day && x.day !== day ? `<h4>${esc(t('tp.day', { n: (day = x.day) }))}</h4>` : ''}<li><strong>${x.title ? en(x.title) : esc(t('tp.stop', { n: i + 1 }))}</strong>${x.passing ? ` <small>${esc(t('tp.passBy'))}</small>` : x.minutes ? ` <small>${esc(durationText({ minutes: x.minutes }))}</small>` : ''}${x.text ? `<br>${en(x.text, 'span', 'tp-text')}` : ''}</li>`).join('');
    const places = [['tp.start', tour.start], ['tp.end', tour.end]] as const;
    $('[data-about]').innerHTML = `<div class="co-card tp-about">
      <h2>${esc(t('tp.about'))}</h2>
      ${en(tour.description, 'p', 'tp-text')}
      ${tour.operator ? `<p class="muted small">${esc(t('tp.operator', { name: tour.operator }))}</p>` : ''}
      ${list(t('tp.included'), tour.included)}${list(t('tp.excluded'), tour.excluded)}
      ${steps ? `<details class="tp-more"><summary>${esc(t('tp.plan'))}</summary><ol class="tp-steps">${steps}</ol></details>` : ''}
      ${places.some(([, p]) => p.length) ? `<details class="tp-more"><summary>${esc(t('tp.start'))}</summary>${places.map(([k, p]) => (p.length ? `<h4>${esc(t(k))}</h4>${pointsHtml(p)}` : '')).join('')}</details>` : ''}
      ${list(t('tp.info'), tour.info)}${list(t('tp.notes'), tour.notes)}${list(t('tp.ticket'), tour.ticket)}
      ${tour.languages.length ? `<details class="tp-more"><summary>${esc(t('tp.languages'))}</summary><p>${esc(tour.languages.map(languageName).join(', '))}</p></details>` : ''}
      <details class="tp-more" open><summary>${esc(t('tp.cancel'))}</summary>${tour.cancellation.text ? en(tour.cancellation.text, 'p', 'tp-text') : ''}
        ${tour.cancellation.weather ? `<p>${esc(t('tp.weather'))}</p>` : ''}${tour.cancellation.travellers ? `<p>${esc(t('tp.minGroup'))}</p>` : ''}</details>
    </div>`;
  }

  function renderBands() {
    // start with the adults of the search, as far as this tour takes them
    if (!counts.size) {
      for (const b of tour.bands) counts.set(b.band, b.min);
      const first = tour.bands.find((b) => b.band === 'ADULT' || b.band === 'TRAVELER') ?? tour.bands[0];
      if (first) counts.set(first.band, Math.max(first.min, Math.min(first.max, tour.group.max, Math.max(1, tour.group.min, page.adults))));
    }
    $('[data-bands]').innerHTML = tour.bands.map((b) => {
      const who = t(`tp.band.${b.band}`), n = counts.get(b.band)!;
      const ages = b.band === 'TRAVELER' ? '' : b.to >= 99 ? t('tp.agesUp', { from: b.from }) : t('tp.ages', { from: b.from, to: b.to });
      return `<div class="tp-band"><span><strong>${esc(who)}</strong>${ages ? `<small>${esc(ages)}</small>` : ''}</span>
        <span class="tp-count"><button type="button" data-less="${b.band}" aria-label="${esc(t('tp.fewer', { who }))}"${n <= b.min ? ' disabled' : ''}>−</button><output aria-label="${esc(who)}">${n}</output><button type="button" data-more="${b.band}" aria-label="${esc(t('tp.moreOf', { who }))}"${n >= b.max ? ' disabled' : ''}>+</button></span></div>`;
    }).join('');
  }

  const people = (): TourPax[] => tour.bands.map((b) => ({ band: b.band, count: counts.get(b.band) ?? 0 })).filter((p) => p.count > 0);

  function paxMessage(p: PaxProblem): string {
    if (p.code === 'group') return t('tp.pax.group', { min: p.min, max: p.max });
    if (p.code === 'band') return t('tp.pax.band', { who: t(`tp.band.${p.band}`), min: p.min, max: p.max });
    return p.code === 'adult' ? t('tp.pax.adult') : t('co.error');
  }

  // ---------------- times and prices ----------------

  const optionOf = (code: string) => tour.options.find((x) => x.code === code);

  function renderTrip() {
    const chosen = slot && asked;
    $('[data-trip]').innerHTML = `<div class="airline">${en(tour.title)}</div>${choiceHtml({ date: asked?.date, start_time: slot?.start_time, option_title: slot ? optionOf(slot.option)?.title : undefined, pax: asked?.pax })}`;
    const from = money(page.from, page.currency);
    $('[data-total]').textContent = chosen ? moneyExact(slot!.amount_minor!, page.currency) : t(tour.per_group ? 'tp.fromGroup' : 'tp.fromPerson', { price: from });
    $('[data-total]').classList.toggle('tp-from', !chosen);
    $('[data-total-label]').textContent = t(chosen ? 'tp.total' : 'tp.price');
    $('[data-all-in]').hidden = !chosen;
    $('[data-jump]').hidden = !!asked;
    const extras = $('[data-extras]');
    extras.textContent = extrasText(slot?.extras); extras.hidden = !slot?.extras?.length;
    $('[data-confirmation]').textContent = tour.confirmation === 'MANUAL' ? t('tp.manual') : tour.confirmation === 'INSTANT_THEN_MANUAL' ? t('tp.maybeManual') : t('tp.instant');
  }

  function renderSlots() {
    const box = $('[data-slots]');
    const codes = tour.options.length ? tour.options.map((x) => x.code) : [''];
    const total = tour.per_group ? t('tp.forGroup') : t('tp.totalFor', { n: paxTotal(asked!.pax) });
    if (!slots.some((x) => x.available && x.amount_minor)) { box.hidden = true; message(t('tp.none')); return; }
    box.innerHTML = `<h2>${esc(t('tp.choose'))}</h2><p class="muted small">${esc(total)}</p>` + codes.map((code) => {
      const mine = slots.map((x, i) => ({ x, i })).filter(({ x }) => x.option === code);
      if (!mine.length) return '';
      const opt = optionOf(code);
      const none = mine.every(({ x }) => !x.available || !x.amount_minor);
      return `<fieldset class="co-pax tp-opt"${none ? ' data-off' : ''}><legend>${opt ? en(opt.title) : esc(t('tp.anyTime'))}</legend>
        ${opt?.description ? en(opt.description, 'p', 'muted small tp-text') : ''}
        ${none ? `<p class="muted">${esc(t(`tp.off.${mine[0].x.reason ?? 'UNKNOWN'}`))}</p>` : `<div class="tp-times">${mine.map(({ x, i }) => {
          const ok = x.available && !!x.amount_minor;
          return `<label class="tp-time"><input type="radio" name="slot" value="${i}"${ok ? '' : ' disabled'}${x === slot ? ' checked' : ''}><span><b dir="ltr">${esc(x.start_time || t('tp.anyTime'))}</b>${ok
            ? `<strong>${x.before_minor && x.before_minor > x.amount_minor! ? `<s>${esc(moneyExact(x.before_minor, page.currency))}</s> ` : ''}${esc(moneyExact(x.amount_minor!, page.currency))}</strong>${x.left !== undefined && x.left <= 10 ? `<small>${esc(t('tp.left', { n: x.left }))}</small>` : ''}`
            : `<small>${esc(t(`tp.off.${x.reason ?? 'UNKNOWN'}`))}</small>`}</span></label>`;
        }).join('')}</div>`}
        ${mine[0].x.extras?.length ? `<p class="muted small">${esc(extrasText(mine[0].x.extras))}</p>` : ''}</fieldset>`;
    }).join('');
    box.hidden = false;
  }

  function choose(next: TourSlot | null, scroll = false) {
    slot = next;
    form.hidden = !slot;
    renderTrip();
    if (!slot) return;
    renderQuestions();
    if (scroll) form.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }

  /** Anything about the date or the group makes the prices on the page old. */
  function forget() { request++; slots = []; asked = null; $('[data-slots]').hidden = true; message(null); choose(null); busy(when, false); }

  function busy(f: HTMLFormElement, on: boolean, text?: string) {
    const b = f.querySelector<HTMLButtonElement>('button[type="submit"]')!;
    b.dataset.label ??= b.textContent!;
    b.disabled = on;
    b.textContent = on && text ? text : b.dataset.label;
  }

  when.addEventListener('submit', async (ev) => {
    ev.preventDefault();
    errorIn('[data-when-error]', null); setErr('tp-date', null); message(null);
    const date = dateInput.value, pax = people();
    if (!date || date < isoToday()) { setErr('tp-date', t('tp.badDate')); dateInput.focus(); return; }
    const problem = checkPax(tour, pax);
    if (problem) { errorIn('[data-when-error]', paxMessage(problem)); return; }
    forget();
    const mine = ++request;
    busy(when, true, t('tp.checking'));
    try {
      const r = await getJson<{ slots: TourSlot[] }>('/checkout/tour/availability', { method: 'POST', body: JSON.stringify({ s, o, date, pax }) });
      if (mine !== request) return;
      slots = r.slots; asked = { date, pax };
      renderSlots(); renderTrip();
      const open = slots.filter((x) => x.available && x.amount_minor);
      if (open.length === 1) { choose(open[0]); renderSlots(); }
      if (open.length) $('[data-slots]').scrollIntoView({ behavior: 'smooth', block: 'start' });
    } catch (e: any) {
      if (mine !== request) return;
      if (e.status === 404 || e.body?.code === 'selling_off' || e.body?.code === 'supplier_off') gone(e.status === 404 ? undefined : t('tp.unavailable'));
      else errorIn('[data-when-error]', e.body?.pax ? paxMessage(e.body.pax) : e.body?.code === 'date' ? t('tp.badDate') : t('co.error'));
    }
    if (mine === request) busy(when, false);
  });
  $('[data-jump]').addEventListener('click', () => { when.scrollIntoView({ behavior: 'smooth', block: 'center' }); $('#tp-when').focus({ preventScroll: true }); });
  when.addEventListener('change', forget);
  when.addEventListener('click', (ev) => {
    const b = (ev.target as HTMLElement).closest<HTMLButtonElement>('[data-less],[data-more]');
    if (!b) return;
    const less = b.dataset.less, band = (less ?? b.dataset.more)!;
    counts.set(band, counts.get(band)! + (less ? -1 : 1));
    renderBands(); errorIn('[data-when-error]', null); forget();
    const again = $<HTMLButtonElement>(`[data-${less ? 'less' : 'more'}="${band}"]`);
    (again.disabled ? $<HTMLButtonElement>(`[data-${less ? 'more' : 'less'}="${band}"]`) : again).focus();
  });
  $('[data-slots]').addEventListener('change', (ev) => { message(null); choose(slots[Number((ev.target as HTMLInputElement).value)], true); });

  // ---------------- the operator's questions ----------------

  const languages = (): TourLanguage[] => { const x = optionOf(slot!.option); return x?.languages.length ? x.languages : tour.options.length ? [] : tour.languages; };
  const label = (a: Asked) => { const own = t(`tp.q.${a.q.id}`); return own === `tp.q.${a.q.id}` ? a.q.label : own; };
  const placeName = (p: { ref: string; name: string }) => (p.ref === TOUR_LATER ? t('tp.later') : p.ref === TOUR_MEET ? t('tp.meet') : p.name);
  const idOf = (question: string, traveller?: number) => `tq-${traveller ?? 'b'}-${question}`;

  function questionHtml(a: Asked, traveller?: number): string {
    const id = idOf(a.q.id, traveller), value = typed.get(id) ?? '', req = a.required ? ' required' : '';
    const select = (options: [string, string][]) => `<select id="${id}"${req}><option value="">${esc(t('tp.pick'))}</option>${options.map(([v, l]) => `<option value="${esc(v)}"${v === value ? ' selected' : ''}>${esc(l)}</option>`).join('')}</select>`;
    const box = (type: string, extra = '') => `<input id="${id}" type="${type}" value="${esc(value)}" maxlength="${a.q.max}"${req}${extra}>`;
    let input: string, after = '';
    if (a.input === 'mode') input = select((a.modes || []).map((m) => [m, t(`tp.mode.${m}`)]));
    else if (a.input === 'pickup') {
      const own = `${id}-own`, places = a.places || [];
      input = places.length ? select([...places.map((p): [string, string] => [p.ref, placeName(p)]), ...(a.custom ? [['OWN', t('tp.own')] as [string, string]] : [])]) : box('text');
      if (places.length && a.custom) after = `<div class="field" data-field="${own}" data-own="${id}"${value === 'OWN' ? '' : ' hidden'}><label for="${own}">${esc(t('tp.ownLabel'))}</label><input id="${own}" value="${esc(typed.get(own) ?? '')}" maxlength="${a.q.max}"><small class="field-err" id="${own}-err" hidden></small></div>`;
    } else if (a.input === 'number') {
      const unit = `${id}-unit`, units = a.q.units || [];
      input = `<span class="tp-num"><input id="${id}" type="text" inputmode="decimal" value="${esc(value)}" maxlength="6" dir="ltr"${req}><select id="${unit}" aria-label="${esc(t('tp.unit'))}">${units.map((u) => `<option${u === typed.get(unit) ? ' selected' : ''}>${esc(u)}</option>`).join('')}</select></span>`;
    } else if (a.input === 'date' || a.input === 'time') {
      const limit = a.q.id === 'DATE_OF_BIRTH' ? ` max="${isoToday()}" min="1900-01-01"` : a.q.id === 'PASSPORT_EXPIRY' ? ` min="${asked!.date}"` : '';
      input = box(a.input, limit);
    } else if (a.q.allowed?.length) input = select(a.q.allowed.map((v) => [v, v]));
    else input = box('text', /^(FULL_NAMES|PASSPORT)_/.test(a.q.id) ? ' dir="ltr" spellcheck="false" autocomplete="off"' : '');
    const wide = a.input === 'pickup' || a.input === 'address' || a.q.id === 'SPECIAL_REQUIREMENTS';
    return `<div class="field${wide ? ' tp-wide' : ''}" data-field="${id}"><label for="${id}">${esc(label(a))}</label>${input}<small class="field-err" id="${id}-err" hidden></small>${a.q.hint ? en(a.q.hint, 'small', 'hint') : ''}</div>${after}`;
  }

  const currentForm = () => tourForm(tour, slot!.option, { arrival: typed.get(idOf('TRANSFER_ARRIVAL_MODE')), departure: typed.get(idOf('TRANSFER_DEPARTURE_MODE')) });

  function renderQuestions() {
    const f = currentForm();
    const langs = languages();
    $('[data-questions]').innerHTML = (f.blocked ? `<p class="notice err">${esc(t('tp.blocked'))}</p>` : '')
      + (langs.length > 1 || f.booking.length ? `<fieldset class="co-pax"><legend>${esc(t('tp.trip'))}</legend><div class="fields co-grid co-contact">
          ${langs.length > 1 ? `<div class="field" data-field="tq-language"><label for="tq-language">${esc(t('tp.language'))}</label><select id="tq-language" required><option value="">${esc(t('tp.pick'))}</option>${langs.map((l, i) => `<option value="${i}"${typed.get('tq-language') === String(i) ? ' selected' : ''}>${esc(languageName(l))}</option>`).join('')}</select><small class="field-err" id="tq-language-err" hidden></small></div>` : ''}
          ${f.booking.map((a) => questionHtml(a)).join('')}</div></fieldset>` : '')
      + (f.traveller.length ? travellerBands(tour, asked!.pax).map((b, i) => `<fieldset class="co-pax"><legend>${esc(t('tp.person', { n: i + 1 }))} · ${esc(t(`tp.one.${b.band}`))}</legend><div class="fields co-grid co-contact">${f.traveller.map((a) => questionHtml(a, i)).join('')}</div></fieldset>`).join('') : '');
    form.querySelector<HTMLButtonElement>('[data-submit]')!.disabled = !!f.blocked;
  }

  form.addEventListener('input', (ev) => {
    const el = ev.target as HTMLInputElement | HTMLSelectElement;
    if (!el.id) return;
    setErr(el.id.replace(/-unit$/, ''), null);
    if (!el.id.startsWith('tq-')) return;
    typed.set(el.id, el.value);
    const own = root.querySelector<HTMLElement>(`[data-own="${el.id}"]`);
    if (own) own.hidden = el.value !== 'OWN';
    if (/TRANSFER_(ARRIVAL|DEPARTURE)_MODE$/.test(el.id)) { const id = el.id; renderQuestions(); document.getElementById(id)?.focus(); }
  });
  // whoever books usually travels too
  for (const [from, to] of [['tp-given', 'FULL_NAMES_FIRST'], ['tp-family', 'FULL_NAMES_LAST']]) {
    document.getElementById(from)!.addEventListener('change', (ev) => {
      const el = document.getElementById(idOf(to, 0)) as HTMLInputElement | null;
      if (el && !el.value) { el.value = (ev.target as HTMLInputElement).value; typed.set(el.id, el.value); }
    });
  }

  function given(): GivenAnswers {
    const f = currentForm();
    const one = (a: Asked, traveller?: number): GivenAnswer | undefined => {
      const id = idOf(a.q.id, traveller);
      const value = ((document.getElementById(id) as HTMLInputElement | null)?.value || '').trim();
      if (a.input === 'pickup') {
        if (value === 'OWN') return { answer: ((document.getElementById(`${id}-own`) as HTMLInputElement).value || '').trim(), unit: 'FREETEXT' };
        return a.places?.length ? { answer: value } : { answer: value, unit: 'FREETEXT' };
      }
      return a.input === 'number' ? { answer: value.replace(',', '.'), unit: (document.getElementById(`${id}-unit`) as HTMLSelectElement).value } : { answer: value };
    };
    const all = (list: Asked[], traveller?: number) => Object.fromEntries(list.map((a) => [a.q.id, one(a, traveller)!]).filter(([, v]) => (v as GivenAnswer).answer)) as Record<string, GivenAnswer>;
    return { booking: all(f.booking), travellers: travellerBands(tour, asked!.pax).map((_, i) => all(f.traveller, i)) };
  }

  function showProblems(problems: AnswerProblem[]) {
    for (const p of problems) {
      const id = idOf(p.question, p.traveller);
      const field = document.getElementById(`${id}-own`) && (document.getElementById(id) as HTMLSelectElement).value === 'OWN' ? `${id}-own` : id;
      setErr(field, t(p.code === 'invalid' && p.question.startsWith('FULL_NAMES_') ? 'tp.err.name' : `tp.err.${p.code}`));
    }
  }

  const value = (name: string) => (form.querySelector<HTMLInputElement>(`[name="${name}"]`)!.value || '').trim().replace(/\s+/g, ' ');

  const attempt = checkoutHeaders();
  form.addEventListener('submit', async (ev) => {
    ev.preventDefault();
    if (!slot || !asked) return;
    errorIn('[data-error]', null);
    for (const el of form.querySelectorAll<HTMLElement>('[data-field]')) setErr(el.dataset.field!, null);
    let ok = true;
    const bad = (id: string, text: string) => { setErr(id, text); ok = false; };
    const booker = { given_name: value('given_name'), family_name: value('family_name') };
    if (!TOUR_NAME.test(booker.given_name)) bad('tp-given', t(booker.given_name ? 'tp.err.name' : 'tp.err.required'));
    if (!TOUR_NAME.test(booker.family_name)) bad('tp-family', t(booker.family_name ? 'tp.err.name' : 'tp.err.required'));
    const email = value('email'), phone = value('phone').replace(/[\s()-]/g, '').replace(/^00/, '+');
    if (!EMAIL.test(email)) bad('tp-email', t('co.err.email'));
    if (!PHONE.test(phone)) bad('tp-phone', t('co.err.phone'));
    const langs = languages();
    const lang = langs.length > 1 ? langs[Number((document.getElementById('tq-language') as HTMLSelectElement).value || NaN)] : langs[0];
    if (langs.length > 1 && !lang) bad('tq-language', t('tp.err.required'));
    const answers = given();
    const { problems } = tourAnswers(tour, slot.option, asked.pax, asked.date, answers);
    if (problems.length) { showProblems(problems); ok = false; }
    const terms = form.querySelector<HTMLInputElement>('[name="accept_terms"]')!;
    if (!ok || !terms.checked) {
      errorIn('[data-error]', ok ? t('tp.terms') : t('co.fix'));
      (form.querySelector<HTMLElement>('[aria-invalid="true"]') ?? terms).focus();
      return;
    }
    const amount = slot.amount_minor!;
    busy(form, true, t('tp.holding'));
    try {
      const payload = JSON.stringify({
        s, o, date: asked.date, pax: asked.pax, option: slot.option, ...(slot.start_time ? { start_time: slot.start_time } : {}), ...(lang ? { language: { type: lang.type, language: lang.language } } : {}),
        expected: { amount_minor: amount, currency: page.currency }, booker, contact: { email, phone }, answers, accept_terms: true, locale: document.documentElement.lang === 'ar' ? 'ar' : 'en',
      });
      const hold = await getJson<Hold>('/checkout/tour/book', { method: 'POST', headers: attempt(payload), body: payload });
      rememberBooking(hold.ref, hold.token);
      payHere(hold, email);
    } catch (e: any) {
      const b = e.body || {};
      if (b.slots) {
        const was = slot;
        slots = b.slots;
        const same = slots.find((x) => x.option === was.option && x.start_time === was.start_time && x.available && x.amount_minor) ?? null;
        choose(same); renderSlots();
        if (same) message(t('tp.priceChanged', { price: moneyExact(same.amount_minor!, page.currency) }));
        else if (slots.some((x) => x.available && x.amount_minor)) message(t('tp.slotGone'));
        $('[data-message]').scrollIntoView({ behavior: 'smooth', block: 'center' });
      } else if (e.status === 404) gone();
      else if (b.code === 'selling_off' || b.code === 'supplier_off') gone(t('tp.unavailable'));
      else if (b.problems) { showProblems(b.problems); errorIn('[data-error]', t('co.fix')); }
      else errorIn('[data-error]', b.code && b.code !== 'invalid' && e.message && [409, 429, 503].includes(e.status) ? e.message : t('co.error'));
    }
    busy(form, false);
  });

  // ---------------- paying ----------------

  let payment: any = null;
  let hold: Hold | null = null;
  let holdEmail = '';
  let clock: number | undefined;
  const payButton = $<HTMLButtonElement>('[data-pay-button]');

  /** The card form in place of the questions; the details and the choice of time stay as they are. */
  async function payHere(h: Hold, email: string) {
    hold = h; holdEmail = email;
    $('[data-slots]').hidden = true; when.hidden = true; form.hidden = true; message(null);
    pay.hidden = false;
    errorIn('[data-card-error]', null);
    $('[data-again]').hidden = true;
    $('[data-card-loading]').hidden = false;
    $('#tour-card').replaceChildren();
    payButton.hidden = false; payButton.disabled = true;
    payButton.textContent = t('tp.pay', { price: moneyExact(h.pay.amount_minor, h.pay.currency) });
    $('[data-held]').textContent = t('tp.held', { time: new Date(h.pay.valid_until).toLocaleTimeString(document.documentElement.lang === 'ar' ? 'ar-SA-u-nu-latn' : 'en-GB', { hour: '2-digit', minute: '2-digit' }) });
    const country = $<HTMLSelectElement>('#tp-country');
    if (!country.options.length) {
      country.innerHTML = `<option value=""></option>${countryOptions()}`;
      country.value = /-([A-Z]{2})$/.exec(navigator.language || '')?.[1] ?? '';
    }
    pay.scrollIntoView({ behavior: 'smooth', block: 'start' });
    clearInterval(clock);
    clock = window.setInterval(() => { if (Date.now() >= h.pay.valid_until) expired(); }, 1000);
    try {
      const Payment = await loadPayment();
      if (hold !== h) return;
      const dark = document.documentElement.dataset.theme === 'dark';
      const css = getComputedStyle(root);
      payment = Payment.init(h.pay.session_token);
      payment.renderCard({
        cardElementContainer: 'tour-card',
        styling: { colorTheme: dark ? 'DARK' : 'LIGHT', variables: { fontSize: '16px', colorPrimaryText: css.color } },
        onFormUpdate: (e: { eventType?: string }) => {
          if (hold !== h) return;
          $('[data-card-loading]').hidden = true;
          if (e?.eventType === 'FORM_OVERDUE' || e?.eventType === 'FORM_ERROR') errorIn('[data-card-error]', t('tp.cardFailed'));
          else if (!paying) payButton.disabled = false;
        },
      });
    } catch (e) {
      console.error(e);
      if (hold !== h) return;
      $('[data-card-loading]').hidden = true;
      errorIn('[data-card-error]', t('tp.cardFailed'));
    }
  }

  let paying = false;
  function closeForm() {
    clearInterval(clock);
    try { payment?.unload?.(); } catch { /* already gone */ }
    payment = null; hold = null;
    $('#tour-card').replaceChildren();
    $('[data-card-loading]').hidden = true;
  }

  /** Only once the old reservation has run out may a new one be made. */
  function expired() {
    if (paying) return;
    closeForm();
    payButton.hidden = true;
    $('[data-held]').textContent = '';
    errorIn('[data-card-error]', t('tp.expired'));
    $('[data-again]').hidden = false;
  }

  function backToDetails(text?: string) {
    closeForm();
    pay.hidden = true; when.hidden = false; form.hidden = false; $('[data-slots]').hidden = false;
    if (text) { errorIn('[data-error]', text); $('[data-error]').scrollIntoView({ behavior: 'smooth', block: 'center' }); } else form.scrollIntoView({ behavior: 'smooth', block: 'end' });
  }
  $('[data-again]').addEventListener('click', () => backToDetails());

  pay.addEventListener('input', (ev) => { const id = (ev.target as HTMLElement).id; if (id) setErr(id, null); });
  pay.addEventListener('submit', async (ev) => {
    ev.preventDefault();
    if (!payment || !hold || paying) return;
    const h = hold;
    errorIn('[data-card-error]', null);
    const country = $<HTMLSelectElement>('#tp-country').value, postalCode = $<HTMLInputElement>('#tp-postcode').value.trim();
    setErr('tp-country', country ? null : t('tp.err.required'));
    setErr('tp-postcode', postalCode ? null : t('tp.err.postcode'));
    if (!country || !postalCode) { (country ? $('#tp-postcode') : $('#tp-country')).focus(); return; }
    paying = true;
    payButton.disabled = true;
    let token: string | undefined;
    try {
      const r = await payment.submitForm({ address: { country, postalCode }, email: holdEmail });
      if (r?.result === 'SUCCESS' && typeof r.paymentToken === 'string') token = r.paymentToken;
    } catch (e) { console.warn('The card form refused the card', (e as { message?: string })?.message ?? ''); }
    const again = (text: string) => { paying = false; payButton.disabled = false; payButton.textContent = t('tp.pay', { price: moneyExact(h.pay.amount_minor, h.pay.currency) }); errorIn('[data-card-error]', text); };
    if (!token) { again(t('tp.cardError')); if (Date.now() >= h.pay.valid_until) expired(); return; }
    payButton.textContent = t('tp.booking');
    clearInterval(clock);
    const done = `${localeHref('/booking/')}?ref=${encodeURIComponent(h.ref)}&paid=1`;
    try {
      const r = await completeBooking(h.ref, h.token, token);
      const j = await r.json().catch(() => ({})) as { code?: string; booking?: { status: string; reason?: string } };
      if (j.code === 'hold_expired') { paying = false; expired(); return; }
      if (r.status === 429) { again(t('co.error')); return; }
      // the card or the operator said no: everything typed is still there for another try
      if (j.booking?.status === 'failed') { paying = false; backToDetails(t('tp.failed', { reason: j.booking.reason || t('co.error') })); return; }
    } catch { /* the answer got lost: the booking page finds out what happened */ }
    location.assign(done);
  });

  // ---------------- start ----------------

  getJson<Page>(`/checkout/tour?s=${encodeURIComponent(s)}&o=${encodeURIComponent(o)}`).then((p) => {
    page = p; tour = p.tour;
    document.title = `${tour.title} | GraceLink Travel`;
    $('[data-loading]').hidden = true;
    dateInput.min = isoToday(); dateInput.max = plus(isoToday(), 730);
    if (p.date && p.date >= dateInput.min && p.date <= dateInput.max) dateInput.value = p.date;
    $('[data-test]').hidden = !p.test_mode;
    const terms = termsHref(p.terms_url);
    if (terms) $<HTMLAnchorElement>('[data-terms-link]').href = terms;
    $('[data-charged]').textContent = t('co.charged', { currency: p.currency });
    renderAbout(); renderBands(); renderTrip();
    $('[data-view]').hidden = false;
  }).catch((e: any) => gone(e.status === 404 ? undefined : e.body?.code === 'not_bookable' || e.status === 409 || e.status === 503 ? t('tp.unavailable') : t('co.error')));
}
