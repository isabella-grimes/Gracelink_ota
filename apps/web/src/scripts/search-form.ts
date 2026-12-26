/** Search form: category tabs, visa and general services, autocomplete combobox, travellers popover, multi-city legs, validation. */
import { exactCountry, findCountries } from '@gracelink/core/countries';
import { addDays, esc, getJson, isoDate, locale, localeHref, t } from './common';
import { familyForm } from './family';
import { startSearch } from './search-query';
import { serviceHref, type VisaInfo } from './services';

type Place = { code: string; name: string; city?: string; country?: string; type: string };

const debounce = <A extends unknown[]>(fn: (...a: A) => void, ms: number) => {
  let h: ReturnType<typeof setTimeout>;
  return (...a: A) => { clearTimeout(h); h = setTimeout(() => fn(...a), ms); };
};

/** `data-ac`: place (cities and airports), city, or country. */
export function attachAutocomplete(field: HTMLElement) {
  if (field.dataset.acBound) return;
  field.dataset.acBound = '1';
  const input = field.querySelector<HTMLInputElement>('[data-ac-input]')!;
  const code = field.querySelector<HTMLInputElement>('[data-ac-code]')!;
  const cityOnly = field.dataset.ac === 'city', country = field.dataset.ac === 'country';
  const list = document.createElement('ul');
  list.className = 'ac-list';
  list.setAttribute('role', 'listbox');
  list.id = 'ac-' + Math.random().toString(36).slice(2, 8);
  list.hidden = true;
  input.setAttribute('aria-controls', list.id);
  field.appendChild(list);
  let items: Place[] = [];
  let active = -1;

  const close = () => { list.hidden = true; input.setAttribute('aria-expanded', 'false'); active = -1; };
  const choose = (p: Place) => {
    input.value = country ? p.name : cityOnly ? (p.city || p.name) : `${p.name} (${p.code})`;
    code.value = p.code;
    if (cityOnly) input.dataset.city = p.city || p.name;
    close();
    input.dispatchEvent(new Event('gl:chosen', { bubbles: true }));
  };
  const render = () => {
    list.innerHTML = '';
    items.forEach((p, i) => {
      const li = document.createElement('li');
      li.setAttribute('role', 'option');
      li.id = `${list.id}-${i}`;
      li.setAttribute('aria-selected', String(i === active));
      li.innerHTML = `<span class="code"></span><span><span class="name"></span> <span class="sub"></span></span>`;
      li.querySelector('.code')!.textContent = p.code;
      li.querySelector('.name')!.textContent = p.name;
      li.querySelector('.sub')!.textContent = [p.type === 'airport' ? p.city : '', p.country].filter(Boolean).join(', ');
      li.addEventListener('mousedown', (e) => { e.preventDefault(); choose(p); });
      list.appendChild(li);
    });
    list.hidden = items.length === 0;
    input.setAttribute('aria-expanded', String(!list.hidden));
    input.setAttribute('aria-activedescendant', active >= 0 ? `${list.id}-${active}` : '');
  };
  const countries = (q: string) => {
    items = findCountries(q, locale()).map((c) => ({ ...c, type: 'country' }));
    active = items.length ? 0 : -1;
    render();
  };
  const lookup = debounce(async (q: string) => {
    if (q.length < 2) { items = []; render(); return; }
    try {
      const r = await getJson<{ places: Place[] }>(`/places?q=${encodeURIComponent(q)}&locale=${locale()}${cityOnly ? '&types=city' : ''}`);
      if (input.value.trim() !== q) return;
      items = r.places;
      active = items.length ? 0 : -1;
      render();
    } catch { items = []; render(); }
  }, 180);
  input.addEventListener('input', () => {
    if (country) { code.value = exactCountry(input.value, locale()); countries(input.value); return; }
    code.value = /^[A-Za-z]{3}$/.test(input.value.trim()) ? input.value.trim().toUpperCase() : '';
    lookup(input.value.trim());
  });
  input.addEventListener('keydown', (e) => {
    if (list.hidden) return;
    if (e.key === 'ArrowDown') { active = Math.min(items.length - 1, active + 1); render(); e.preventDefault(); }
    else if (e.key === 'ArrowUp') { active = Math.max(0, active - 1); render(); e.preventDefault(); }
    else if (e.key === 'Enter' && active >= 0) { choose(items[active]); e.preventDefault(); }
    else if (e.key === 'Escape') close();
  });
  input.addEventListener('blur', () => setTimeout(close, 120));
  input.addEventListener('focus', () => input.select());
}

export function initSearchForm() {
  const form = document.querySelector<HTMLFormElement>('[data-search-form]');
  if (!form) return;
  const $ = <T extends Element = HTMLElement>(s: string) => form.querySelector<T>(s)!;
  const $$ = <T extends Element = HTMLElement>(s: string) => [...form.querySelectorAll<T>(s)];
  const params = new URLSearchParams(location.search);
  const today = isoDate(new Date());
  const err = $('[data-form-error]');

  /** the home page's flashing titles (components/FlashTitles.astro) stand above the button in use */
  const flash = form.querySelector('[data-flash]');
  const placeFlash = () => { if (flash) $$('.search-btn').find((b) => !b.closest('[hidden]'))?.before(flash); };

  // ---- tabs: flights, hotels, cars and tours always; other categories once they have an enabled connector ----
  const catInput = $<HTMLInputElement>('input[name="category"]');
  const setCat = (cat: string) => {
    catInput.value = cat;
    for (const b of $$<HTMLButtonElement>('[data-cat]')) b.setAttribute('aria-selected', String(b.dataset.cat === cat));
    $('[data-panel="flights"]').hidden = cat !== 'flights';
    $('[data-panel="visa"]').hidden = cat !== 'visa';
    $('[data-panel="general"]').hidden = cat !== 'general';
    $('[data-panel="stay"]').hidden = ['flights', 'visa', 'general'].includes(cat);
    err.hidden = true;
    const [loc, din, dout] = cat === 'hotels' ? ['form.destination', 'form.checkin', 'form.checkout']
      : cat === 'cars' ? ['form.pickupCity', 'form.pickupDate', 'form.dropoffDate']
      : cat === 'tours' ? ['form.destination', 'form.startDate', 'form.endDate']
      : ['form.destination', 'form.depart', 'form.return'];
    $('[data-lbl-loc]').textContent = t(loc);
    $('[data-lbl-in]').textContent = t(din);
    $('[data-lbl-out]').textContent = t(dout);
    // hotels ask for guests and rooms, tours for travellers, cars for neither
    $('[data-guests]').hidden = cat !== 'hotels';
    $('[data-tour-pax]').hidden = cat !== 'tours';
    placeFlash();
  };
  for (const b of $$<HTMLButtonElement>('[data-cat]')) b.addEventListener('click', () => setCat(b.dataset.cat!));
  getJson<{ categories: string[] }>('/categories').then((r) => {
    for (const b of $$<HTMLButtonElement>('[data-cat]')) b.hidden = !b.dataset.always && !r.categories.includes(b.dataset.cat!);
  }).catch(() => { /* the always-on tabs only */ });

  // ---- visas and general services ----
  const setVisa = (which: string) => {
    for (const b of $$<HTMLButtonElement>('[data-visa]')) b.setAttribute('aria-pressed', String(b.dataset.visa === which));
    for (const el of $$('[data-visa-panel]')) el.hidden = el.dataset.visaPanel !== which;
    placeFlash();
  };
  for (const b of $$<HTMLButtonElement>('[data-visa]')) b.addEventListener('click', () => setVisa(b.dataset.visa!));
  const visaDate = $<HTMLInputElement>('[data-visa-arrival]');
  visaDate.min = today;
  visaDate.value = addDays(today, 30);
  const tile = (href: string, name: { en: string; ar: string }, text: { en: string; ar: string }) =>
    `<a class="svc-tile" href="${esc(href)}"><strong>${esc(name[locale()] || name.en)}</strong><small>${esc(text[locale()] || text.en)}</small></a>`;
  getJson<VisaInfo>('/visa').then((v) => {
    if (!v.global.enabled) { $('[data-visa="global"]').hidden = true; setVisa('ksa'); }
    if (v.enabled && v.services.length) $('[data-visa-panel="ksa"]').innerHTML = v.services.map((s) => tile(`${localeHref('/visa/')}?service=${encodeURIComponent(s.id)}`, s.name, s.description)).join('');
    if (v.general.length) $('[data-general]').innerHTML = v.general.map((s) => tile(serviceHref(s), s.name, s.description)).join('');
    else $('[data-cat="general"]').hidden = true;
  }).catch(() => { /* the built-in links stay */ });

  // ---- trip type ----
  const tripInput = $<HTMLInputElement>('input[name="trip"]');
  const setTrip = (trip: string) => {
    tripInput.value = trip;
    for (const b of $$<HTMLButtonElement>('[data-trip]')) b.setAttribute('aria-pressed', String(b.dataset.trip === trip));
    $('[data-simple]').hidden = trip === 'multi';
    $('[data-legs]').hidden = trip !== 'multi';
    $('[data-return]').hidden = trip === 'oneway';
    if (trip === 'multi' && !$$('[data-leg-list] .leg').length) { addLeg(); addLeg(); }
    placeFlash();
  };
  for (const b of $$<HTMLButtonElement>('[data-trip]')) b.addEventListener('click', () => setTrip(b.dataset.trip!));

  // ---- autocomplete ----
  for (const f of $$('[data-ac]')) attachAutocomplete(f);
  $('[data-swap]').addEventListener('click', () => {
    const [a, b] = $$('[data-simple] [data-ac]');
    const ai = a.querySelector<HTMLInputElement>('[data-ac-input]')!, bi = b.querySelector<HTMLInputElement>('[data-ac-input]')!;
    const ac = a.querySelector<HTMLInputElement>('[data-ac-code]')!, bc = b.querySelector<HTMLInputElement>('[data-ac-code]')!;
    [ai.value, bi.value] = [bi.value, ai.value];
    [ac.value, bc.value] = [bc.value, ac.value];
  });

  // ---- multi-city legs ----
  const legList = $('[data-leg-list]');
  const tpl = $<HTMLTemplateElement>('[data-leg-template]');
  function addLeg(prefill?: { origin: string; destination: string; date: string }) {
    if (legList.children.length >= 6) return;
    const node = tpl.content.firstElementChild!.cloneNode(true) as HTMLElement;
    legList.appendChild(node);
    node.querySelectorAll<HTMLElement>('[data-ac]').forEach(attachAutocomplete);
    const date = node.querySelector<HTMLInputElement>('[data-leg-date]')!;
    date.min = today;
    const prev = legList.children[legList.children.length - 2] as HTMLElement | undefined;
    if (prefill) {
      node.querySelector<HTMLInputElement>('[data-leg-from]')!.value = prefill.origin;
      node.querySelectorAll<HTMLInputElement>('[data-ac-input]')[0].value = prefill.origin;
      node.querySelector<HTMLInputElement>('[data-leg-to]')!.value = prefill.destination;
      node.querySelectorAll<HTMLInputElement>('[data-ac-input]')[1].value = prefill.destination;
      date.value = prefill.date;
    } else if (prev) {
      const to = prev.querySelector<HTMLInputElement>('[data-leg-to]')!;
      node.querySelector<HTMLInputElement>('[data-leg-from]')!.value = to.value;
      node.querySelectorAll<HTMLInputElement>('[data-ac-input]')[0].value = prev.querySelectorAll<HTMLInputElement>('[data-ac-input]')[1].value;
      const pd = prev.querySelector<HTMLInputElement>('[data-leg-date]')!.value;
      if (pd) date.value = addDays(pd, 4);
    }
    node.querySelector('[data-leg-remove]')!.addEventListener('click', () => { if (legList.children.length > 2) node.remove(); });
  }
  $('[data-leg-add]').addEventListener('click', () => addLeg());

  // ---- travellers popover ----
  const counts: Record<string, number> = { adults: 1, children: 0, infants: 0 };
  const paxBtn = $<HTMLButtonElement>('[data-pax-toggle]');
  const pop = $('[data-pax-pop]');
  const cabin = $<HTMLSelectElement>('select[name="cabin"]');
  const family = familyForm(form, params, locale() === 'ar');
  const renderPax = () => {
    family.flight(counts.children, counts.infants);
    for (const k of Object.keys(counts)) {
      $(`[data-count="${k}"]`).textContent = String(counts[k]);
      $<HTMLInputElement>(`input[name="${k}"]`).value = String(counts[k]);
    }
    for (const b of $$<HTMLButtonElement>('[data-step]')) {
      const [k, d] = b.dataset.step!.split(':');
      const total = counts.adults + counts.children + counts.infants;
      const next = counts[k] + Number(d);
      b.disabled = next < (k === 'adults' ? 1 : 0) || (Number(d) > 0 && total >= 9) || (k === 'infants' && next > Math.min(4, counts.adults));
    }
    const n = counts.adults + counts.children + counts.infants;
    paxBtn.textContent = `${n} · ${cabin.options[cabin.selectedIndex].text}`;
  };
  for (const b of $$<HTMLButtonElement>('[data-step]')) b.addEventListener('click', () => {
    const [k, d] = b.dataset.step!.split(':');
    counts[k] += Number(d);
    if (counts.infants > counts.adults) counts.infants = counts.adults;
    renderPax();
  });
  const togglePop = (open: boolean) => { pop.hidden = !open; paxBtn.setAttribute('aria-expanded', String(open)); };
  paxBtn.addEventListener('click', () => togglePop(pop.hidden));
  $('[data-pax-done]').addEventListener('click', () => { togglePop(false); paxBtn.focus(); });
  cabin.addEventListener('change', renderPax);
  document.addEventListener('click', (e) => { if (!pop.hidden && !$('[data-pax]').contains(e.target as Node)) togglePop(false); });
  pop.addEventListener('keydown', (e) => { if (e.key === 'Escape') { togglePop(false); paxBtn.focus(); } });

  // ---- dates ----
  const depart = $<HTMLInputElement>('input[name="depart"]');
  const ret = $<HTMLInputElement>('input[name="return"]');
  const cin = $<HTMLInputElement>('input[name="checkin"]');
  const cout = $<HTMLInputElement>('input[name="checkout"]');
  for (const d of [depart, ret, cin, cout]) d.min = today;
  depart.addEventListener('change', () => { ret.min = depart.value; if (ret.value && ret.value < depart.value) ret.value = addDays(depart.value, 7); });
  cin.addEventListener('change', () => { cout.min = addDays(cin.value, 1); if (!cout.value || cout.value <= cin.value) cout.value = addDays(cin.value, 3); });

  // ---- prefill (results page / landing pages) ----
  const p = (k: string) => params.get(k) || '';
  const fromCode = p('from') || form.querySelector<HTMLInputElement>('input[name="from"]')!.value;
  const toCode = p('to') || form.querySelector<HTMLInputElement>('input[name="to"]')!.value;
  if (fromCode) { $<HTMLInputElement>('input[name="from"]').value = fromCode; $<HTMLInputElement>('#f-from').value = fromCode; }
  if (toCode) { $<HTMLInputElement>('input[name="to"]').value = toCode; $<HTMLInputElement>('#f-to').value = toCode; }
  depart.value = p('depart') || addDays(today, 21);
  ret.value = p('return') || addDays(depart.value, 7);
  cin.value = p('checkin') || addDays(today, 21);
  cout.value = p('checkout') || addDays(cin.value, 3);
  for (const k of Object.keys(counts)) if (p(k)) counts[k] = Math.max(k === 'adults' ? 1 : 0, Math.min(9, Number(p(k)) || 0));
  if (p('cabin')) cabin.value = p('cabin');
  if (p('location')) { $<HTMLInputElement>('#s-loc').value = p('location'); $<HTMLInputElement>('input[name="dest"]').value = p('dest'); }
  if (p('guests') && !p('roomGuests')) {
    $<HTMLSelectElement>('select[name="guests"]').value = p('guests');
    $<HTMLSelectElement>('select[name="pax"]').value = p('guests').split(':')[0];
  }
  if (p('flex') === '1') $<HTMLInputElement>('input[name="flex"]').checked = true;
  renderPax();
  setCat(p('category') || 'flights');
  if (p('trip') === 'multi' && p('legs')) {
    p('legs').split(',').forEach((l) => { const [o, d, dt] = l.split('-'); if (o && d && dt) addLeg({ origin: o, destination: d, date: `${dt.slice(0, 4)}-${dt.slice(4, 6)}-${dt.slice(6, 8)}` }); });
  }
  setTrip(p('trip') || 'round');

  // ---- submit ----
  form.addEventListener('input', () => { err.hidden = true; });
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    err.hidden = true;
    const cat = catInput.value;
    const out = new URLSearchParams({ category: cat });
    let places: string[]; // as they are shown
    const placeIn = (input: HTMLInputElement) => input.value.replace(/\s*\([A-Z]{3}\)\s*$/, '').trim();
    const fail = (m: string) => { err.textContent = m; err.hidden = false; return; };
    if (cat === 'general') return;
    if (cat === 'visa') {
      const passport = $<HTMLInputElement>('[data-visa-passport]').value, destination = $<HTMLInputElement>('[data-visa-destination]').value;
      if (!passport) return fail(t('va.e.passport'));
      if (!destination) return fail(t('va.e.destination'));
      if (passport === destination) return fail(t('va.e.same'));
      if (!visaDate.value || visaDate.value < today) return fail(t('va.e.arrival'));
      location.href = `${localeHref('/visa/apply/')}?${new URLSearchParams({ passport, destination, arrival: visaDate.value, travellers: $<HTMLSelectElement>('[data-visa-travellers]').value })}`;
      return;
    }
    if (cat === 'flights') {
      const trip = tripInput.value;
      out.set('trip', trip);
      if (trip === 'multi') {
        const legs = [...legList.querySelectorAll('.leg')].map((n) => ({
          o: n.querySelector<HTMLInputElement>('[data-leg-from]')!.value, d: n.querySelector<HTMLInputElement>('[data-leg-to]')!.value, dt: n.querySelector<HTMLInputElement>('[data-leg-date]')!.value,
        }));
        if (legs.some((l) => !/^[A-Z]{3}$/.test(l.o) || !/^[A-Z]{3}$/.test(l.d) || !l.dt)) return fail(locale() === 'ar' ? 'يرجى اختيار المطارات والتواريخ لكل رحلة.' : 'Please choose airports and a date for every flight.');
        out.set('legs', legs.map((l) => `${l.o}-${l.d}-${l.dt.replace(/-/g, '')}`).join(','));
        const names = [...legList.querySelectorAll<HTMLInputElement>('.leg [data-ac-input]')].map(placeIn);
        places = names.filter((_, i) => !i || i % 2 || legs[i / 2].o !== legs[i / 2 - 1].d); // London → Jeddah → Dubai
      } else {
        const from = $<HTMLInputElement>('input[name="from"]').value, to = $<HTMLInputElement>('input[name="to"]').value;
        if (!/^[A-Z]{3}$/.test(from) || !/^[A-Z]{3}$/.test(to)) return fail(locale() === 'ar' ? 'يرجى اختيار مدينة أو مطار المغادرة والوصول من القائمة.' : 'Please pick your departure and arrival city or airport from the list.');
        if (from === to) return fail(locale() === 'ar' ? 'المغادرة والوصول متطابقان.' : 'Origin and destination are the same.');
        out.set('from', from); out.set('to', to); out.set('depart', depart.value);
        if (trip === 'round') out.set('return', ret.value);
        places = [placeIn($<HTMLInputElement>('#f-from')), placeIn($<HTMLInputElement>('#f-to'))];
      }
      for (const k of Object.keys(counts)) out.set(k, String(counts[k]));
      const ageError = family.saveFlight(out);
      if (ageError) { togglePop(true); return fail(ageError); }
      out.set('cabin', cabin.value);
      if ($<HTMLInputElement>('input[name="flex"]').checked) out.set('flex', '1');
    } else {
      const loc = $<HTMLInputElement>('#s-loc');
      const name = (loc.dataset.city || loc.value).trim();
      if (name.length < 2) return fail(locale() === 'ar' ? 'يرجى إدخال الوجهة.' : 'Please enter a destination.');
      out.set('location', name);
      places = [name];
      const dest = $<HTMLInputElement>('input[name="dest"]').value;
      if (dest) out.set('dest', dest);
      out.set('checkin', cin.value); out.set('checkout', cout.value);
      if (cat === 'hotels') {
        const issue = family.saveHotel(out);
        if (issue) return fail(issue);
      }
      else if (cat === 'tours') out.set('guests', `${$<HTMLSelectElement>('select[name="pax"]').value}:1`);
    }
    const href = form.getAttribute('action') + '?' + out.toString();
    // on the home page the camera takes off while all partners are asked, and then the results open (takeoff.ts)
    if (!form.dispatchEvent(new CustomEvent('gl:search', { cancelable: true, detail: { params: out, href, places } }))) return;
    startSearch(out);
    location.href = href;
  });
}
