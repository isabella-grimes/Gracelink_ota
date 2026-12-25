/** Reuse the search form's existing fields and popovers. Only whole ages go into a search. */
function choice(label: string, min: number, max: number, value: string, key: string) {
  const row = document.createElement('label');
  row.className = 'stepper';
  row.textContent = label;
  const select = document.createElement('select');
  select.dataset.family = key;
  select.style.width = '5rem';
  select.add(new Option('—', ''));
  for (let n = min; n <= max; n++) select.add(new Option(String(n), String(n)));
  select.value = value;
  row.append(select);
  return row;
}

export function familyForm(form: HTMLFormElement, params: URLSearchParams, ar: boolean) {
  const ages = form.querySelector<HTMLElement>('[data-flight-ages]')!;
  const guests = form.querySelector<HTMLSelectElement>('#s-guests')!;
  const panel = form.querySelector<HTMLElement>('[data-family-pop]')!;
  const fields = panel.querySelector<HTMLElement>('[data-allocation]')!;
  const read = (root: HTMLElement, key: string) => root.querySelector<HTMLSelectElement>(`[data-family="${key}"]`)?.value;
  const prompt = ar ? 'أدخل عمر كل طفل أو رضيع.' : 'Choose an age for every child and infant.';
  const flight = (children: number, infants: number) => {
    const rows = [];
    for (const [key, count, label, min, max] of [
      ['childAges', children, ar ? 'عمر الطفل عند السفر' : 'Child age on departure', 2, 11],
      ['infantAges', infants, ar ? 'عمر الرضيع عند السفر' : 'Infant age on departure', 0, 1],
    ] as const) {
      for (let i = 0; i < count; i++) {
        const id = key + i;
        const value = read(ages, id) ?? params.get(key)?.split(',')[i] ?? '';
        rows.push(choice(label + ' ' + (i + 1), min, max, value, id));
      }
    }
    ages.replaceChildren(...rows);
  };
  function saveFlight(out: URLSearchParams) {
    for (const key of ['childAges', 'infantAges']) {
      const picks = Array.from(ages.querySelectorAll<HTMLSelectElement>(`[data-family^="${key}"]`));
      if (picks.some(p => !p.value)) return prompt;
      if (picks.length) out.set(key, picks.map(p => p.value).join(','));
    }
  }

  const saved = params.get('roomGuests')?.split('|').slice(0, 3).map(r => r.split(':'));
  const number = (s: string | undefined, max: number, fallback: number) =>
    s && /^\d+$/.test(s) && +s <= max ? +s : fallback;
  const rooms = choice(ar ? 'الغرف' : 'Rooms', 1, 3, String(saved?.length || 1), 'rooms');
  panel.insertBefore(rooms, fields);
  function renderRooms() {
    const rows: HTMLElement[] = [];
    const count = number(read(panel, 'rooms'), 3, 0);
    for (let i = 0; i < count; i++) {
      const room = document.createElement('fieldset');
      const title = document.createElement('legend');
      title.textContent = (ar ? 'الغرفة ' : 'Room ') + (i + 1);
      const adult = read(fields, 'a' + i) ?? saved?.[i]?.[0] ?? '2';
      const child = read(fields, 'c' + i) ?? String((saved?.[i]?.length || 1) - 1);
      room.append(title, choice(ar ? 'البالغون' : 'Adults', 1, 9, adult, 'a' + i),
        choice(ar ? 'الأطفال' : 'Children', 0, 8, child, 'c' + i));
      for (let j = 0; j < number(child, 8, 0); j++) {
        const id = i + '-' + j;
        room.append(choice((ar ? 'عمر الطفل عند الوصول ' : 'Age at check-in ') + (j + 1), 0, 17,
          read(fields, id) ?? saved?.[i]?.[j + 1] ?? '', id));
      }
      rows.push(room);
    }
    fields.replaceChildren(...rows);
  }
  function open(show: boolean) {
    panel.hidden = !show;
    guests.setAttribute('aria-expanded', String(show));
  }
  function saveHotel(out: URLSearchParams) {
    if (guests.value !== 'family') { out.set('guests', guests.value); return; }
    const picks = Array.from(panel.querySelectorAll<HTMLSelectElement>('[data-family]'));
    const empty = picks.find(p => !p.value);
    if (empty) { open(true); empty.focus(); return ar ? 'أكمل بيانات الغرف والأعمار.' : 'Complete the rooms and ages.'; }
    const allocation = Array.from(fields.querySelectorAll('fieldset')).map(room => {
      const [adult, , ...children] = Array.from(room.querySelectorAll('select'), s => s.value);
      return [adult, ...children];
    });
    const adults = allocation.reduce((n, r) => n + Number(r[0]), 0);
    const children = allocation.reduce((n, r) => n + r.length - 1, 0);
    if (adults > 9 || children > 8) { open(true); return ar ? 'الحد الأقصى ٩ بالغين و٨ أطفال.' : 'Maximum 9 adults and 8 children.'; }
    out.set('guests', adults + ':' + allocation.length);
    out.set('roomGuests', allocation.map(r => r.join(':')).join('|'));
  }
  if (saved) guests.value = 'family';
  renderRooms();
  guests.addEventListener('keydown', e => {
    if (guests.value === 'family' && e.key === 'Enter') {
      e.preventDefault();
      open(true);
      rooms.querySelector('select')!.focus();
    }
  });
  guests.addEventListener('change', () => open(guests.value === 'family'));
  guests.addEventListener('click', () => { if (guests.value === 'family') open(true); });
  panel.addEventListener('change', e => {
    const key = (e.target as HTMLSelectElement).dataset.family;
    if (key === 'rooms' || key?.startsWith('c')) {
      renderRooms();
      panel.querySelector<HTMLElement>(`[data-family="${key}"]`)?.focus();
    }
  });
  panel.querySelector('[data-family-done]')!.addEventListener('click', () => {
    const error = saveHotel(new URLSearchParams());
    if (!error) { open(false); guests.focus(); }
    else panel.querySelector<HTMLElement>('[data-family-error]')!.textContent = error;
  });
  panel.addEventListener('input', () => { panel.querySelector<HTMLElement>('[data-family-error]')!.textContent = ''; });
  panel.addEventListener('keydown', e => { if (e.key === 'Escape') { open(false); guests.focus(); } });
  document.addEventListener('click', e => { if (!guests.parentElement!.contains(e.target as Node)) open(false); });
  return { flight, saveFlight, saveHotel };
}
