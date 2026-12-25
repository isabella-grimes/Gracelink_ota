/**
 * How the end of the home page sits on the screen, for the sky (journey.ts) and the sea (coast.ts): where the
 * search box comes to rest, where the horizon lies behind it, and where the Moon stands at night. All of it follows
 * from the page's own layout, so it fits every screen, from a small phone to a wide monitor, in both languages.
 * Everything is in CSS pixels. Tested in test/landing.test.ts.
 */
const BEHIND = 0.42;   // the horizon lies behind the search box, this share of its height from the top
const GAP = 20;        // px between the header and the box when the box only just fits
const OPEN_SKY = 76;   // px above the box from which there is room for the Moon there

export interface Screen { width: number; height: number; header: number; rtl: boolean }

/** (the document's height, not the window's: that one changes as a phone's address bar comes and goes) */
export function screenNow(): Screen {
  const doc = document.documentElement;
  return { width: doc.clientWidth, height: doc.clientHeight, header: document.querySelector<HTMLElement>('.site-header')?.offsetHeight ?? 64, rtl: doc.dir === 'rtl' };
}

/** How tall the sea between the box and the footer is: what leaves the whole box on the screen; from a point on, the sky gets half. */
export function seaHeight(screen: Screen, box: number, footer: number): number {
  const room = screen.height - screen.header - GAP - box - footer;
  return Math.round(Math.min(640, Math.max(20, room > 260 ? 260 + (room - 260) / 2 : room)));
}

export interface Rest {
  /** the box's top edge on the screen, once the page is scrolled to its end */
  top: number;
  /** the horizon, below the box's top edge */
  horizon: number;
  /** how much sky there is then, between the header and the horizon */
  sky: number;
  /** the middle of the Moon, from the left of the screen and below the box's top edge, and its radius */
  moon: { x: number; y: number; r: number };
}

/** `end` is where the box's top edge would be on the screen at the end of the page. */
export function restOf(screen: Screen, box: { left: number; right: number; height: number }, end: number): Rest {
  // (where more follows below the box than the screen can hold, it is the moment the box is just under the header)
  const top = Math.max(screen.header + GAP, end);
  const horizon = box.height * BEHIND, open = top - screen.header, sky = open + horizon;
  // a big Moon, but clear of the header and the horizon: above the box if there is room, else seen through its
  // glass, low over the sea, where the rows of buttons have ended
  const above = open >= OPEN_SKY;
  const r = Math.min(Math.max(28, 0.05 * Math.min(screen.width, screen.height)), above ? 0.42 * open : 0.36 * sky);
  const inside = Math.max(r + 14, 0.08 * (box.right - box.left));
  return { top, horizon, sky, moon: { x: screen.rtl ? box.left + inside : box.right - inside, y: above ? -open / 2 : horizon - sky / 2, r } };
}

export function atRest(box: HTMLElement): Rest {
  const screen = screenNow(), b = box.getBoundingClientRect();
  return restOf(screen, b, b.top + scrollY - (document.documentElement.scrollHeight - screen.height));
}
