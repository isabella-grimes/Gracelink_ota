/**
 * The home page's sky (components/Sky.astro), drawn by space-scene.ts: the visitor's own, with the Sun as high as it is
 * there now and the same weather, both from the scripts in Base.astro. When a search starts, the camera takes off from
 * here into space (takeoff.ts).
 *
 * - The page itself comes first: plain colours (global.css) are the sky until the scene has its first picture.
 * - Reduced motion: one still picture, and no flight. Data Saver: the sky without the maps of the Earth, so no flight
 *   either. Without WebGL2 the plain colours stay. In all of these cases Search simply opens the results.
 */
import { placeNow } from './place';
import { currentSky } from './sky';
import { createSpaceScene, type View } from './space-scene';

export async function initSky(stage: HTMLElement): Promise<void> {
  const canvas = stage.querySelector('canvas')!, form = document.querySelector<HTMLFormElement>('.home-top form');
  const still = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const light = !!(navigator as Navigator & { connection?: { saveData?: boolean } }).connection?.saveData;

  const view = (): View => {
    const w = Math.max(1, stage.offsetWidth), h = Math.max(1, stage.offsetHeight), home = placeNow();
    if (!home) return { from: 0.05, to: 1, moon: { x: 0.8, y: 0.2, r: 0.04 } };
    const { screen, place: { horizon, moon } } = home;
    return { from: screen.header / h, to: Math.min(1, horizon / h), moon: { x: moon.x / w, y: moon.y / h, r: moon.r / h } };
  };
  let seen = view();
  const scene = await createSpaceScene(canvas, { sky: currentSky(), view: seen, still, light });
  if (!scene) return;
  stage.classList.add('ready');

  /** Planes and birds keep to the sky above the search box that is on the screen now. */
  const room = () => {
    const h = Math.max(1, stage.offsetHeight), top = (scrollY + 8) / h, box = placeNow()?.box.top ?? h / 2;
    scene.setRoom(Math.min(1, top), Math.min(1, Math.max(top + 0.05, (box + 10) / h)));
  };
  const place = () => {
    if (document.documentElement.classList.contains('aloft')) return;
    const next = view(), flat = (v: View) => [v.from, v.to, ...Object.values(v.moon)], was = flat(seen);
    if (flat(next).some((x, i) => Math.abs(x - was[i]) > 0.002)) scene.setView((seen = next));
    room();
    // once the sea lies over the lower half, that part of the sky need not be drawn
    scene.setCovered(document.documentElement.classList.contains('coast-on'));
  };
  place();
  const sizes = new ResizeObserver(place);
  for (const el of [stage, document.querySelector('.home-top')]) if (el) sizes.observe(el);
  document.querySelector('.coast-canvas')?.addEventListener('transitionend', place);
  addEventListener('gl:landed', place);
  addEventListener('scroll', room, { passive: true });
  new IntersectionObserver((e) => scene.setVisible(e[e.length - 1].isIntersecting)).observe(stage);
  addEventListener('gl:sky', () => scene.setSky(currentSky())); // looked at every minute, and when the place or the weather becomes known
  canvas.addEventListener('space-lost', () => stage.classList.remove('ready'));
  if (still || light || !form || typeof HTMLDialogElement !== 'function') return;

  form.addEventListener('focusin', () => scene.sharpen(), { once: true });
  const { takeOff } = await import('./takeoff');
  form.addEventListener('gl:search', (e) => {
    if (!scene.canClimb() || !stage.classList.contains('ready')) return; // the form opens the results itself
    e.preventDefault();
    takeOff(scene, stage, (e as CustomEvent).detail);
  });
}
