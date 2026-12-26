/**
 * How the home page's picture is put together, for the sky (home-sky.ts) and the sea (coast.ts): the horizon lies behind
 * the glass search box in the middle of the screen, and at night the Moon stands in what is free of the sky, between
 * the menu bar, the heading and the box. All of it follows from the page's own layout (global.css), so it fits every
 * screen, from a small phone to a wide monitor, in both languages. Everything is in CSS pixels, from the top left corner
 * of the page. Tested in test/place.test.ts.
 */
const BEHIND = 0.42;   // the horizon lies behind the search box, this share of its height from the top
const CLEAR = 14;      // px between the Moon and what is next to it, at least
const SMALLEST = 20;   // px, the radius from which a Moon in the free sky is worth it

export interface Screen { width: number; height: number; header: number; rtl: boolean }
export interface Box { left: number; right: number; top: number; bottom: number }
/** The horizon; and the Moon: its middle and its radius. */
export interface Place { horizon: number; moon: { x: number; y: number; r: number } }

/** (the document's height, not the window's: that one changes as a phone's address bar comes and goes) */
export function screenNow(): Screen {
  const doc = document.documentElement;
  return { width: doc.clientWidth, height: doc.clientHeight, header: document.querySelector<HTMLElement>('.site-header')?.offsetHeight ?? 64, rtl: doc.dir === 'rtl' };
}

/** `title` is the heading above the search box, as wide as its text. */
export function placeOf(screen: Screen, box: Box, title: Box): Place {
  const { header, rtl } = screen, horizon = box.top + (box.bottom - box.top) * BEHIND;
  // the Moon is on the side where the lines of the heading end, `x` px in from the box's edge
  const spot = (free: { width: number; top: number; bottom: number }, most: number) => {
    const r = Math.min(Math.max(28, 0.05 * Math.min(screen.width, screen.height)), most * (free.bottom - free.top), free.width / 2 - CLEAR);
    return { r, x: Math.min(free.width / 2, Math.max(r + CLEAR, 0.08 * (box.right - box.left))), y: (free.top + free.bottom) / 2 };
  };
  const beside = spot({ width: rtl ? title.left - box.left : box.right - title.right, top: header, bottom: box.top }, 0.42);
  const above = spot({ width: box.right - box.left, top: header, bottom: title.top }, 0.42);
  let best = beside.r >= above.r ? beside : above;
  // no room there: seen through the glass, low over the sea, where the rows of buttons have ended
  if (best.r < SMALLEST) best = spot({ width: box.right - box.left, top: header, bottom: horizon }, 0.36);
  return { horizon, moon: { x: rtl ? box.left + best.x : box.right - best.x, y: best.y, r: best.r } };
}

const on = (r: DOMRect): Box => ({ left: r.left + scrollX, right: r.right + scrollX, top: r.top + scrollY, bottom: r.bottom + scrollY });

/** The home page as it is laid out now. */
export function placeNow(): { screen: Screen; box: Box; place: Place } | null {
  const card = document.querySelector<HTMLElement>('.home-top .search-card'), title = document.querySelector<HTMLElement>('.home-top h1');
  if (!card || !title) return null;
  const text = document.createRange();
  text.selectNodeContents(title);
  const screen = screenNow(), box = on(card.getBoundingClientRect());
  return { screen, box, place: placeOf(screen, box, on(text.getBoundingClientRect())) };
}
