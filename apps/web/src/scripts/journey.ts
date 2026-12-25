/**
 * Home page opening (components/Journey.astro). While the section is pinned, the scroll position
 * moves the space scene (scripts/space-scene.ts): sunrise over the edge of the Earth, the Sun
 * swinging round to light Europe and Arabia, then a dive down through the clouds. After the last chapter
 * comes the landing: the picture stays still and slides up, and the search box, which follows the
 * section, is already there: it starts to rise near the end of the dive, so no empty sky is left to
 * scroll past. Then the pin lets go, and the page ends with the whole box still on the screen (coast.ts). The dive ends in the visitor's own sky: the Sun's height there now (dawn, day,
 * sunset, night) and the weather (clouds, rain, snow, fog, storm), both from the scripts in Base.astro.
 *
 * - the scene starts only after the page's load event, so the still image (the LCP element) and
 *   the rest of the page come first; the still image stays until the scene's first frame is drawn;
 * - no WebGL2: the still image stays, and the captions and landing still follow the scroll;
 * - reduced motion, Data Saver or no IntersectionObserver: the still banner stays, nothing loads
 *   (decided before the first paint by the inline script in Journey.astro).
 */
import { createSpaceScene, type End, type SpaceScene } from './space-scene';
import { atRest } from './landing';
import { currentSky } from './sky';

/** Scroll used by the landing, in screen heights. The story itself takes --screens screens (Journey.astro, global.css). */
const LANDING = 0.25;
/** Where each chapter starts and ends, as a share of the story: the last one, the dive from orbit to the ground, gets half. */
const BOUNDS = [0, 0.25, 0.5, 1];
/** How far the frozen picture slides up at most, as a share of the screen height. It slides less where the search
 *  box is tall (phones), so that the picture still reaches below the box and shows through all of its glass. */
const SLIDE = 0.25;
/** Picture kept below the search box's foot, in pixels (the page background fades in over the last 90). */
const BELOW_BOX = 110;

export function initJourney(root: HTMLElement): void {
  if (!root.classList.contains('is-live')) return;
  const pin = root.querySelector<HTMLElement>('.journey-pin');
  const stage = root.querySelector<HTMLElement>('.journey-stage');
  const canvas = root.querySelector<HTMLCanvasElement>('.journey-canvas');
  if (!pin || !stage || !canvas) { root.classList.remove('is-live'); return; }

  const intro = root.querySelector<HTMLElement>('[data-intro]');
  const caps = [...root.querySelectorAll<HTMLElement>('[data-cap]')];
  const hint = root.querySelector<HTMLElement>('.journey-hint');
  const bar = root.querySelector<HTMLElement>('.journey-progress span');
  let box: HTMLElement | null = null;
  // the block after the section: the search box
  let landing: HTMLElement | null = null;
  for (let el = root.nextElementSibling; el && !landing; el = el.nextElementSibling) if (el instanceof HTMLElement && el.classList.contains('journey-landing')) landing = el;
  box = landing?.querySelector<HTMLElement>('.search-card') ?? null;

  let scene: SpaceScene | null = null;
  let pending = false;
  let visible = true;
  const screens = parseFloat(getComputedStyle(root).getPropertyValue('--screens')) || 4;
  const storyShare = screens / (screens + LANDING);

  const progress = () => {
    const r = root.getBoundingClientRect();
    const run = r.height - pin.offsetHeight;
    return run > 0 ? Math.min(1, Math.max(0, -r.top / run)) : 0;
  };

  /** What can be seen of the picture at the end of the page: `boxAt` is the box's top edge in it, once it has slid up. */
  let end: End | undefined;
  const endNow = (boxAt: number): End => {
    const rest = atRest(box!), h = Math.max(1, pin.offsetHeight), from = Math.max(0, boxAt - rest.top);
    return { from: from / h, to: (boxAt + rest.horizon) / h, moon: { x: rest.moon.x / root.offsetWidth, y: (boxAt + rest.moon.y) / h, r: rest.moon.r / h } };
  };

  /** The part of the picture that shows above the search box now, as shares of its height: where planes and birds can be seen. */
  const viewNow = (): [top: number, bottom: number] => {
    const s = stage.getBoundingClientRect(), below = box ? box.getBoundingClientRect().top + 10 : innerHeight * 0.5;
    const top = (8 - s.top) / Math.max(1, s.height);
    return [Math.max(0, top), Math.min(1, Math.max(top + 0.05, (below - s.top) / Math.max(1, s.height)))];
  };

  const update = () => {
    pending = false;
    const p = progress();
    const story = Math.min(1, p / storyShare); // 0..1 through the chapters
    const land = Math.max(0, (p - storyShare) / (1 - storyShare)); // 0..1 through the landing
    scene?.setProgress(story);

    intro?.classList.toggle('on', story < 0.02);
    hint?.classList.toggle('on', story < 0.02);
    caps.forEach((el, c) => {
      const a = BOUNDS[c] ?? 1, b = BOUNDS[c + 1] ?? 1;
      const local = (story - a) / (b - a);
      el.classList.toggle('on', land === 0 && local > (c === 0 ? 0.12 : 0.06) && local < (c === caps.length - 1 ? 0.85 : 0.88));
    });
    root.classList.toggle('landed', land > 0);
    let slide = SLIDE * pin.offsetHeight;
    if (box) {
      // where the box's foot will be once the landing is over (the pin is then at the top of the screen)
      const r = root.getBoundingClientRect();
      const b = box.getBoundingClientRect(), screenTop = r.top + (r.height - pin.offsetHeight), footAtEnd = b.bottom - screenTop;
      slide = Math.min(slide, Math.max(0, pin.offsetHeight - footAtEnd - BELOW_BOX));
      const next = endNow(b.top - screenTop + slide), was = end;
      if (!was || ([[was.from, next.from], [was.to, next.to], ...(['x', 'y', 'r'] as const).map((k) => [was.moon[k], next.moon[k]])]).some(([a, b]) => Math.abs(a - b) > 0.002)) { end = next; scene?.setEnd(end); }
    }
    // the sea below (scripts/coast.ts) starts where the picture ends once it has slid up
    if (root.dataset.slide !== slide.toFixed(0)) { root.dataset.slide = slide.toFixed(0); root.dispatchEvent(new Event('journey-slide')); }
    stage.style.transform = land > 0 ? `translate3d(0, ${(-slide * land).toFixed(1)}px, 0)` : '';
    if (bar) bar.style.transform = `scaleX(${story})`;
    scene?.setView(...viewNow());
    // the picture shows through behind the glass search box, down to where the slid-up picture ends
    if (landing) landing.style.setProperty('--reveal', `${Math.max(0, stage.getBoundingClientRect().bottom - landing.getBoundingClientRect().top).toFixed(0)}px`);
    // the dark veil that keeps the text readable over space lifts as the camera comes down into the sky
    root.style.setProperty('--veil', (land > 0 ? 0.15 : 1 - 0.65 * Math.min(1, Math.max(0, (story - 0.66) / 0.2))).toFixed(3));
  };
  const schedule = () => { if (!pending && visible) { pending = true; requestAnimationFrame(update); } };

  // the scene waits for the page: after the load event, when the browser is idle
  const start = () => {
    scene = createSpaceScene(canvas, {
      best: new URLSearchParams(location.search).has('space-stills'),
      sky: currentSky(),
      end,
      onReady: () => root.classList.add('ready'),
    });
    if (!scene) return;
    scene.setProgress(Math.min(1, progress() / storyShare), true);
    scene.setVisible(visible);
    scene.setView(...viewNow());
    canvas.addEventListener('space-lost', () => root.classList.remove('ready'));
    // checked every minute, and when the location or the weather becomes known
    addEventListener('gl:sky', () => scene?.setSky(currentSky()));
    (window as Window & { __space?: SpaceScene }).__space = scene; // used by tools/make-space-stills.mjs
  };
  const idle = () => ('requestIdleCallback' in window ? requestIdleCallback(start, { timeout: 1500 }) : setTimeout(start, 200));
  if (document.readyState === 'complete') idle(); else addEventListener('load', idle, { once: true });

  new IntersectionObserver((entries) => {
    visible = entries.some((e) => e.isIntersecting);
    scene?.setVisible(visible);
    if (visible) schedule();
  }).observe(root);

  addEventListener('scroll', schedule, { passive: true });
  addEventListener('resize', schedule, { passive: true });
  new ResizeObserver(schedule).observe(document.body); // the search box and what follows it can change their height
  update();
}
