/**
 * The partners section (components/PartnersTrain.astro) moves like a train, from right to left, and goes round for ever.
 *
 * - Every card is moved by itself: once it has left on the left it joins again at the right-hand end. Nothing is copied and
 *   no card changes its place in the page, because a widget would start all over again if its frame were moved there.
 * - Mouse: the train stops under the pointer and the widget there can be used at once; it is dragged by the cards' names, the
 *   gaps and the pictures. Touch: swipe to move the train; a tap on a widget stops the train and opens that widget for use,
 *   until something else is touched. A frame keeps every touch to itself, so a clear cover lies over it until then.
 * - The widgets are heavy, so each loads only when its card is about to be seen.
 * - Nothing moves while the section is off the screen, and not at all by itself with "reduced motion" switched on.
 */
const SPEED = 42;               // pixels a second
const EDGE = 16, REST = 5000; // arrows: distance of the card from the edge, in pixels, and how long the train then waits, in ms
const HEIGHT = { least: 320, most: 520 };

export function initTrain(root: HTMLElement): void {
  const track = root.querySelector<HTMLElement>('[data-track]')!;
  const cars = [...track.querySelectorAll<HTMLElement>('[data-car]')].map((el) => ({ el, home: 0, wide: 0, body: el.querySelector<HTMLElement>('[data-script]'), frame: null as HTMLIFrameElement | null }));
  const play = root.querySelector<HTMLButtonElement>('[data-play]')!;
  root.classList.add('moving');
  root.querySelector<HTMLElement>('.train-ctl')!.hidden = false;

  let gone = 0;                 // how far the train has travelled, in pixels
  let round = 1, widest = 0;    // length of one round, and of the longest card
  let speed = 0;                // now; eases towards the wanted speed
  let paused = matchMedia('(prefers-reduced-motion: reduce)').matches;
  let over = false, seen = false, glide = 0;                       // glide: distance still to go after an arrow was pressed
  let drag: { x: number; from: number; far: number; at: number; id: number; car: HTMLElement | null } | null = null;
  let using: HTMLElement | null = null;                            // the card whose widget is being used
  let raf = 0, last = 0;
  let rest = 0, resting: ReturnType<typeof setTimeout> | undefined; // standing still until then, after an arrow was pressed

  const showState = () => {
    root.classList.toggle('paused', paused);
    play.setAttribute('aria-label', (paused ? play.dataset.playLabel : play.dataset.pauseLabel)!);
  };

  const measure = () => {
    for (const c of cars) { c.home = c.el.offsetLeft; c.wide = c.el.offsetWidth; }
    const gap = parseFloat(getComputedStyle(track).columnGap) || 0, end = cars[cars.length - 1];
    widest = Math.max(...cars.map((c) => c.wide)) + gap;
    round = Math.max(end.home + end.wide + gap - cars[0].home, track.clientWidth + widest);
    place();
  };
  const place = () => {
    const width = track.clientWidth;
    for (const c of cars) {
      const at = ((((c.home - gone + widest) % round) + round) % round) - widest;
      c.el.style.transform = `translate3d(${(at - c.home).toFixed(1)}px,0,0)`;
      const near = at < width + 500 && at + c.wide > -200;
      if (near && seen && c.body && !c.frame) load(c);
      // a card outside the picture must not catch the Tab key
      c.el.style.visibility = at < width && at + c.wide > 0 ? '' : 'hidden';
    }
  };

  const load = (c: (typeof cars)[number]) => {
    const f = (c.frame = document.createElement('iframe'));
    f.title = c.body!.dataset.name!;
    f.setAttribute('sandbox', 'allow-scripts allow-popups allow-popups-to-escape-sandbox allow-forms');
    f.src = `/partner-widget/#${encodeURIComponent(c.body!.dataset.script!)}`;
    c.body!.prepend(f);
  };
  const heights = new Map<Window, number>();
  addEventListener('message', (m) => {
    const c = cars.find((x) => x.frame && x.frame.contentWindow === m.source);
    if (!c || m.data?.gl !== 'partner') return;
    if (m.data.failed) { c.el.remove(); cars.splice(cars.indexOf(c), 1); if (cars.length) measure(); else root.remove(); return; }
    if (typeof m.data.height !== 'number') return;
    heights.set(m.source as Window, m.data.height);
    track.style.setProperty('--car', `${Math.min(HEIGHT.most, Math.max(HEIGHT.least, ...heights.values())).toFixed(0)}px`);
  });

  const use = (car: HTMLElement | null) => {
    if (using === car) return;
    using?.classList.remove('in-use');
    (using = car)?.classList.add('in-use');
    if (!car) { kick(); return; }
    // bring the whole card into view
    const r = car.getBoundingClientRect(), t = track.getBoundingClientRect(), room = Math.max(12, (t.width - r.width) / 2);
    glide = r.left < t.left + 12 ? r.left - t.left - Math.min(room, 24) : r.right > t.right - 12 ? r.right - t.right + Math.min(room, 24) : 0;
    kick();
  };

  const tick = (now: number) => {
    raf = 0;
    if (!seen) { last = 0; return; }
    const dt = last ? Math.min(0.05, (now - last) / 1000) : 1 / 60;
    last = now;
    const wanted = paused || over || using || now < rest ? 0 : SPEED;
    if (!drag) {
      speed += (wanted - speed) * (1 - Math.exp(-dt / 0.35));
      if (Math.abs(speed - wanted) < 0.4) speed = wanted;
      const step = glide * (1 - Math.exp(-dt / 0.14));
      glide = Math.abs(glide) < 0.5 ? 0 : glide - step;
      gone += speed * dt + step;
    }
    place();
    if (drag || speed || glide || wanted) raf = requestAnimationFrame(tick); else last = 0;
  };
  const kick = () => { if (!raf && seen) raf = requestAnimationFrame(tick); };

  // ---------- mouse and touch ----------
  track.addEventListener('pointerdown', (e) => {
    if (e.button) return;
    const car = (e.target as HTMLElement).closest<HTMLElement>('[data-car]');
    if (car && car === using) return;
    use(null);
    rest = 0;
    drag = { x: e.clientX, from: gone, far: 0, at: performance.now(), id: e.pointerId, car };
    speed = glide = 0;
    kick();
  });
  track.addEventListener('pointermove', (e) => {
    if (!drag || e.pointerId !== drag.id) return;
    const moved = drag.x - e.clientX, now = performance.now(), to = drag.from + moved;
    drag.far = Math.max(drag.far, Math.abs(moved));
    // only a real drag takes the pointer over, so a click on a picture still opens it
    if (drag.far > 6 && !track.hasPointerCapture(e.pointerId)) { track.setPointerCapture(e.pointerId); root.classList.add('dragging'); }
    const v = (to - gone) / Math.max(0.004, (now - drag.at) / 1000);
    speed = speed * 0.6 + Math.max(-2500, Math.min(2500, v)) * 0.4;
    drag.at = now;
    gone = to;
  });
  const release = (e: PointerEvent) => {
    if (!drag || e.pointerId !== drag.id) return;
    const { far, car, at } = drag;
    drag = null;
    root.classList.remove('dragging');
    if (performance.now() - at > 90) speed = 0; // held still before letting go: no swing
    if (e.type === 'pointerup' && far <= 6 && e.pointerType !== 'mouse' && car?.querySelector('[data-script]')) use(car);
    if (far > 6) track.dataset.dragged = '1';
    kick();
  };
  track.addEventListener('pointerup', release);
  track.addEventListener('pointercancel', release);
  // letting go of a dragged picture is not a click on it
  track.addEventListener('click', (e) => { if (track.dataset.dragged) { delete track.dataset.dragged; e.preventDefault(); e.stopPropagation(); } }, true);
  track.addEventListener('dragstart', (e) => e.preventDefault());

  track.addEventListener('pointerenter', (e) => { delete track.dataset.dragged; if (e.pointerType === 'mouse') { over = true; root.classList.add('mouse'); } });
  track.addEventListener('pointerleave', (e) => { if (e.pointerType === 'mouse') { over = false; root.classList.remove('mouse'); kick(); } });
  track.addEventListener('wheel', (e) => { if (Math.abs(e.deltaX) <= Math.abs(e.deltaY)) return; e.preventDefault(); gone += e.deltaX; kick(); }, { passive: false });

  // a click or the Tab key inside a widget: the page only notices that the frame now has the focus
  addEventListener('blur', () => setTimeout(() => { const f = document.activeElement; if (f instanceof HTMLIFrameElement && track.contains(f)) use(f.closest<HTMLElement>('[data-car]')); }));
  addEventListener('pointerdown', (e) => { if (using && !using.contains(e.target as Node)) use(null); });
  track.addEventListener('focusin', (e) => { const car = (e.target as HTMLElement).closest<HTMLElement>('[data-car]'); if (car && (e.target as HTMLElement).matches(':focus-visible')) use(car); });
  track.addEventListener('focusout', () => setTimeout(() => { if (using && !using.contains(document.activeElement)) use(null); }));
  // the browser may scroll the row itself to show a focused card; the cards' own movement already does that
  track.addEventListener('scroll', () => { track.scrollLeft = 0; });

  // ---------- buttons ----------
  // the next (or previous) card comes to stand whole at the left edge, and the train rests a moment there
  const by = (dir: 1 | -1) => {
    use(null);
    const ways = cars.map((c) => {
      const way = (((c.home - gone - glide - EDGE) % round) + round) % round; // on to this card, going forward
      return dir > 0 ? (way > 8 ? way : way + round) : (way < round - 8 ? way - round : way - 2 * round);
    });
    if (!ways.length) return;
    glide += dir > 0 ? Math.min(...ways) : Math.max(...ways);
    rest = performance.now() + REST;
    clearTimeout(resting);
    resting = setTimeout(kick, REST + 20);
    kick();
  };
  root.querySelector('[data-next]')!.addEventListener('click', () => by(1));
  root.querySelector('[data-back]')!.addEventListener('click', () => by(-1));
  play.addEventListener('click', () => { paused = !paused; use(null); showState(); kick(); });
  showState();

  new ResizeObserver(measure).observe(track);
  new IntersectionObserver((es) => { seen = es[es.length - 1].isIntersecting; last = 0; if (seen) { place(); kick(); } }, { rootMargin: '250px 0px' }).observe(root);
}
