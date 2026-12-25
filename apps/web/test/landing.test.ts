import { describe, expect, it } from 'vitest';
import { restOf, seaHeight, type Screen } from '../src/scripts/landing';

// real measures of the home page: screen, header, search box (left, right, height), footer
const SCREENS: Array<[name: string, w: number, h: number, header: number, left: number, right: number, box: number, footer: number]> = [
  ['small phone', 360, 640, 56, 16, 344, 297, 260],
  ['phone', 390, 844, 64, 16, 374, 297, 260],
  ['large phone', 430, 932, 64, 16, 414, 297, 245],
  ['phone sideways', 844, 390, 46, 16, 828, 152, 126],
  ['foldable', 673, 841, 64, 16, 657, 294, 299],
  ['tablet', 768, 1024, 64, 16, 752, 186, 276],
  ['laptop', 1280, 720, 64, 50, 1230, 190, 190],
  ['low laptop', 1366, 650, 64, 93, 1273, 190, 180],
  ['full HD', 1920, 1080, 64, 370, 1550, 190, 180],
  ['ultra-wide', 3440, 1440, 75, 1030, 2410, 222, 211],
  ['4K', 3840, 2160, 96, 1035, 2805, 285, 270],
];

describe('the end of the home page', () => {
  for (const [name, width, height, header, left, right, box, footer] of SCREENS) {
    const screen: Screen = { width, height, header, rtl: false };
    const sea = seaHeight(screen, box, footer), end = height - footer - sea - box;
    const rest = restOf(screen, { left, right, height: box }, end);

    it(`${name}: the whole search box is on the screen`, () => {
      expect(end).toBeGreaterThanOrEqual(header);
      expect(end + box + sea + footer).toBeCloseTo(height, 0);
    });

    it(`${name}: the Moon stands in the sky that can be seen, clear of the header and the horizon`, () => {
      const y = rest.top + rest.moon.y;
      expect(rest.moon.r).toBeGreaterThanOrEqual(20);
      expect(y - rest.moon.r).toBeGreaterThan(header);
      expect(y + rest.moon.r).toBeLessThan(rest.top + rest.horizon);
      expect(rest.moon.x + rest.moon.r).toBeLessThan(right);
      expect(rest.moon.x).toBeGreaterThan((left + right) / 2);
    });

    it(`${name}: in Arabic it stands on the other side`, () => {
      const other = restOf({ ...screen, rtl: true }, { left, right, height: box }, end).moon;
      expect(other.x - left).toBeCloseTo(right - rest.moon.x, 5);
      expect([other.y, other.r]).toEqual([rest.moon.y, rest.moon.r]);
    });
  }

  it('is measured with the box just under the header where more follows than the screen can hold', () => {
    const screen: Screen = { width: 390, height: 844, header: 64, rtl: false };
    expect(restOf(screen, { left: 16, right: 374, height: 297 }, -300).top).toBe(84);
    expect(seaHeight(screen, 297, 600)).toBe(20);
  });
});
