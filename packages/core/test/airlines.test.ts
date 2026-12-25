import { describe, expect, it } from 'vitest';
import { airlineCodes, airlineLook, airlineLooks, cityOf, contrast, operatedBy } from '../src';

describe('how the airlines look on the boarding passes', () => {
  it('has readable colours for every airline', () => {
    const codes = airlineCodes();
    expect(codes.length).toBeGreaterThan(700);
    expect(codes).toEqual([...codes].sort()); // one line each: a second line for a code would replace the first
    for (const code of codes) {
      const look = airlineLook(code)!;
      expect(look, code).toMatchObject({ name: expect.stringMatching(/\S/), color: expect.stringMatching(/^#[\da-f]{6}$/), accent: expect.stringMatching(/^#[\da-f]{6}$/), logo: expect.any(Boolean) });
      expect(contrast(look.color, look.ink), `${code} ${look.name}`).toBeGreaterThanOrEqual(4.5);
      expect(Math.abs(look.shift ?? 0), code).toBeLessThan(50);
    }
  });

  it('knows the airlines by their code', () => {
    expect(airlineLook('EK')).toMatchObject({ name: 'Emirates', ink: '#ffffff', logo: true });
    expect(airlineLook('sv')!.name).toBe('Saudia');
    expect(airlineLook('BA')!.color).not.toBe(airlineLook('LH')!.color);
    expect(airlineLook('OV')).toMatchObject({ name: 'SalamAir', logo: false }); // the logo service has another airline's picture
    for (const code of ['ZZ', 'PF', '??', '', undefined]) expect(airlineLook(code), String(code)).toBeUndefined(); // ZZ: Duffel's test airline
  });

  it('gives a page the looks of the airlines it shows, for both ways', () => {
    expect(airlineLooks([{ airline: 'BA', return_airline: 'QR' }, { airline: 'BA' }, { airline: 'ZZ' }, {}])).toEqual({ BA: airlineLook('BA'), QR: airlineLook('QR') });
  });
});

describe('who really flies', () => {
  const ba = { code: 'BA', name: 'British Airways' }, ib = { code: 'IB', name: 'Iberia' };
  it('says nothing when it is the airline of the ticket', () => {
    for (const flights of [[], [ba], [ba, ba], [{ code: 'BA' }], [{ name: 'British Airways' }], [{}], [{ code: 'BA', name: 'BA' }]]) expect(operatedBy(ba, flights), JSON.stringify(flights)).toBeUndefined();
    expect(operatedBy({}, [{}])).toBeUndefined();
  });

  it('names every airline that flies, in order and once', () => {
    expect(operatedBy(ba, [ib])).toBe('Iberia');
    expect(operatedBy(ba, [ba, ib, ib])).toBe('British Airways, Iberia');
    expect(operatedBy(ba, [{ code: 'IB' }])).toBe('Iberia'); // the name from our own list
    expect(operatedBy(ba, [{ code: '9Q9' }])).toBe('9Q9');
    expect(operatedBy(ba, [{ name: 'Sun-Air of Scandinavia' }])).toBe('Sun-Air of Scandinavia'); // no code
  });
});

describe('the city of an airport', () => {
  it('in English and Arabic', () => {
    expect([cityOf('LHR', 'en'), cityOf('LHR', 'ar'), cityOf('jed', 'en'), cityOf('JED', 'ar')]).toEqual(['London', 'لندن', 'Jeddah', 'جدة']);
    expect(cityOf('ZNE', 'en')).toBeTruthy();
    for (const code of ['QQQ', '', undefined]) expect(cityOf(code, 'en')).toBeUndefined();
  });

  it('has a plain name for every airport', async () => {
    const { readFileSync } = await import('node:fs');
    const lines = readFileSync(new URL('../src/cities.ts', import.meta.url), 'utf8').split('\n').filter((l) => /^[A-Z]{3}[ |]/.test(l));
    expect(lines.length).toBeGreaterThan(3000);
    const seen = new Set<string>();
    for (const l of lines) {
      expect(l).toMatch(/^[A-Z]{3}( [A-Z]{3})*\|[^|<>&]+(\|[^|<>&A-Za-z]+)?$/);
      for (const code of l.split('|')[0].split(' ')) { expect(seen.has(code), code).toBe(false); seen.add(code); }
    }
  });
});
