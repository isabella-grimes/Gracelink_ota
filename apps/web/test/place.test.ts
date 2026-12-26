import { describe, expect, it } from 'vitest';
import { placeOf, type Box, type Screen } from '../src/scripts/place';

type Sides = [left: number, right: number, top: number, bottom: number];
// real measures of the home page: screen, header, search box, and the heading above it in English and in Arabic
const SCREENS: Array<[name: string, w: number, h: number, header: number, box: Sides, en: Sides, ar: Sides]> = [
  ['small phone', 360, 640, 56, [16, 344, 171, 469], [16, 256, 98, 159], [103, 344, 128, 159]],
  ['phone', 390, 844, 64, [16, 374, 273, 570], [16, 264, 192, 255], [126, 374, 223, 255]],
  ['large phone', 430, 932, 64, [16, 414, 317, 614], [16, 410, 266, 300], [156, 414, 266, 300]],
  ['phone sideways', 844, 390, 46, [16, 828, 119, 271], [16, 351, 84, 113], [608, 828, 84, 113]],
  ['foldable', 673, 841, 64, [16, 657, 273, 567], [16, 502, 215, 256], [338, 657, 215, 256]],
  ['tablet', 768, 1024, 64, [16, 752, 419, 606], [16, 538, 301, 346], [410, 752, 325, 370]],
  ['laptop', 1280, 720, 64, [50, 1230, 265, 455], [50, 766, 130, 191], [760, 1230, 155, 216]],
  ['low laptop', 1366, 650, 64, [93, 1273, 230, 420], [93, 842, 149, 212], [782, 1273, 149, 212]],
  ['full HD', 1920, 1080, 64, [370, 1550, 445, 635], [370, 1124, 307, 370], [1055, 1550, 332, 395]],
  ['ultra-wide', 3440, 1440, 75, [1032, 2408, 609, 829], [1032, 1911, 448, 523], [1831, 2408, 476, 551]],
  ['4K', 3840, 2160, 96, [1036, 2804, 937, 1217], [1036, 2166, 731, 827], [2063, 2804, 767, 863]],
];
const box = ([left, right, top, bottom]: Sides): Box => ({ left, right, top, bottom });

describe('the picture on the home page', () => {
  for (const [name, width, height, header, card, en, ar] of SCREENS) for (const [lang, title] of [['English', en], ['Arabic', ar]] as const) {
    const screen: Screen = { width, height, header, rtl: lang === 'Arabic' };
    const { horizon, moon } = placeOf(screen, box(card), box(title));
    const [left, right, top, bottom] = card;

    it(`${name}, ${lang}: the horizon lies behind the upper half of the search box, which is in the middle of the screen`, () => {
      expect(Math.abs((top + bottom) / 2 - height / 2)).toBeLessThan(height * 0.01);
      expect(horizon).toBeGreaterThan(top);
      expect(horizon).toBeLessThan((top + bottom) / 2);
    });

    it(`${name}, ${lang}: the Moon stands in the sky, clear of the header, the heading and the edges`, () => {
      const { x, y, r } = moon;
      expect(r).toBeGreaterThanOrEqual(18);
      expect(y - r).toBeGreaterThan(header);
      expect(y + r).toBeLessThan(horizon);
      expect(x - r).toBeGreaterThan(left);
      expect(x + r).toBeLessThan(right);
      // on the side where the lines of the heading end
      expect(x > (left + right) / 2).toBe(lang === 'English');
      const away = Math.hypot(Math.max(title[0] - x, 0, x - title[1]), Math.max(title[2] - y, 0, y - title[3]));
      expect(away).toBeGreaterThan(r + 4);
    });

    it(`${name}, ${lang}: it is not behind the edge of the box`, () => {
      expect(moon.y + moon.r < top || moon.y - moon.r > top || moon.r < 20).toBe(true);
    });
  }

  it('puts the Moon above a heading that is as wide as the box', () => {
    const { moon } = placeOf({ width: 1280, height: 720, header: 64, rtl: false }, box([50, 1230, 345, 535]), box([50, 1228, 230, 320]));
    expect(moon.y + moon.r).toBeLessThan(230);
    expect(moon.r).toBeGreaterThan(28);
  });

  it('shows it through the glass, low over the sea, where the sky above the box has no room', () => {
    const { horizon, moon } = placeOf({ width: 320, height: 420, header: 56, rtl: false }, box([16, 304, 120, 417]), box([16, 300, 60, 116]));
    expect(moon.y).toBeGreaterThan(100);
    expect(moon.y + moon.r).toBeLessThan(horizon);
    expect(moon.r).toBeGreaterThan(20);
  });
});
