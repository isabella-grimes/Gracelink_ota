import { describe, expect, it } from 'vitest';
import { takeTurns, type Kind } from '../src/scripts/sky-turns';

const PAUSE = [7, 16] as const, STEP = 1 / 30;
/** Plays `seconds` of sky, each airliner or flock staying for `stay` seconds; returns who came, when, and when they were gone. */
function play(seconds: number, stay: number, may: (t: number) => Record<Kind, boolean>, random?: () => number) {
  const turn = takeTurns(2, PAUSE, random), seen: Array<{ who: Kind; from: number; to: number }> = [];
  let left = 0;
  for (let t = 0; t < seconds; t += STEP) {
    if (left > 0 && (left -= STEP) <= 0) seen[seen.length - 1].to = t;
    const who = turn(STEP, left > 0, may(t));
    if (who) { expect(left).toBeLessThanOrEqual(0); seen.push({ who, from: t, to: Infinity }); left = stay; }
  }
  return seen;
}

describe('airliners and birds take turns in the sky', () => {
  it('never share it: each comes after the other has gone and a pause', () => {
    const seen = play(1800, 20, () => ({ plane: true, birds: true }));
    expect(seen.length).toBeGreaterThan(45);
    for (let i = 1; i < seen.length; i++) {
      const gap = seen[i].from - seen[i - 1].to;
      expect(gap).toBeGreaterThanOrEqual(PAUSE[0] - 0.1);
      expect(gap).toBeLessThanOrEqual(PAUSE[1] + 0.1);
      expect(seen[i].who).not.toBe(seen[i - 1].who);
    }
  });
  it('starts with an airliner soon after the page opens', () => {
    const [first] = play(10, 5, () => ({ plane: true, birds: true }));
    expect(first.who).toBe('plane');
    expect(first.from).toBeCloseTo(2, 0);
  });
  it('leaves the birds out in heavy rain, and everything in fog', () => {
    expect(new Set(play(600, 20, () => ({ plane: true, birds: false })).map((s) => s.who))).toEqual(new Set(['plane']));
    expect(play(600, 20, () => ({ plane: false, birds: false }))).toEqual([]);
  });
  it('goes on as soon as the fog lifts', () => {
    const seen = play(130, 20, (t) => ({ plane: t > 100, birds: t > 100 }));
    expect(seen[0].from).toBeCloseTo(100, 0);
  });
});
