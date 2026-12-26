import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
// @ts-expect-error plain JavaScript, as Astro's own settings file loads it
import { addPreloads, staticImports } from '../preload-scripts.mjs';
import { buildQuery, handOver, startSearch, takeOver } from '../src/scripts/search-query';

describe('loading the scripts of a page in one go', () => {
  const files: Record<string, string> = {
    'page.js': 'import{a as e,$ as t}from"./common.js";import n from"./deep.js";import"./effect.js";const x=()=>import("./later.js");',
    'deep.js': 'import * as c from "./common.js";\nimport { b } from \'./deeper.js\';export default 1',
    'deeper.js': 'export const b="import x from \'nothing\'"', 'common.js': '', 'effect.js': '', 'later.js': '',
  };
  it('finds what a script needs before it can run', () => {
    expect(staticImports(files['page.js'])).toEqual(['common.js', 'deep.js', 'effect.js']);
    expect(staticImports(files['deeper.js'])).toEqual([]);
  });
  it('names every file once, before anything else is fetched, and none that is loaded on demand', () => {
    const html = '<head><title>x</title><link rel="stylesheet" href="/_astro/a.css"></head><body><script type="module" src="/_astro/page.js"></script></body>';
    const out = addPreloads(html, (f: string) => files[f]);
    expect([...out.matchAll(/modulepreload" href="\/_astro\/([\w.]+)"/g)].map((m: RegExpMatchArray) => m[1])).toEqual(['common.js', 'deep.js', 'deeper.js', 'effect.js']);
    expect(out.indexOf('modulepreload')).toBeLessThan(out.indexOf('stylesheet'));
    expect(out.replace(/<link rel="modulepreload"[^>]*>/g, '')).toBe(html);
    expect(addPreloads('<head></head><p>no scripts</p>', () => undefined)).toBe('<head></head><p>no scripts</p>');
  });
});

describe('a search from the address of its results page', () => {
  beforeEach(() => { vi.stubGlobal('window', { GL: { dict: {}, locale: 'en', apiBase: '/api' } }); vi.stubGlobal('localStorage', { getItem: () => 'EUR' }); });
  afterEach(() => { vi.unstubAllGlobals(); });
  const q = (s: string) => buildQuery(new URLSearchParams(s));
  it('reads flights, multi-city trips and hotels', () => {
    expect(q('category=flights&trip=round&from=LHR&to=JED&depart=2027-03-01&return=2027-03-09&adults=2&children=1&cabin=business')).toEqual({
      category: 'flights', locale: 'en', currency: 'EUR', tripType: 'round', origin: 'LHR', destination: 'JED', departDate: '2027-03-01', returnDate: '2027-03-09', adults: 2, children: 1, infants: 0, cabin: 'business',
    });
    expect(q('trip=oneway&from=LHR&to=JED&depart=2027-03-01&return=2027-03-09')).not.toHaveProperty('returnDate');
    expect(q('trip=multi&legs=LHR-JED-20270301,JED-DXB-20270309').legs).toEqual([{ origin: 'LHR', destination: 'JED', date: '2027-03-01' }, { origin: 'JED', destination: 'DXB', date: '2027-03-09' }]);
    expect(q('category=hotels&location=Dubai&dest=DXB&checkin=2027-03-01&checkout=2027-03-04&guests=3:2')).toMatchObject({ location: 'Dubai', destination: 'DXB', departDate: '2027-03-01', returnDate: '2027-03-04', adults: 3, rooms: 2 });
  });
  it('asks the server for exactly the search that the results page will ask for, and never stands in the way', () => {
    const p = new URLSearchParams('category=hotels&location=Dubai&checkin=2027-03-01&checkout=2027-03-04');
    const fetch = vi.fn((_url: string, _init: RequestInit) => Promise.reject(new Error('offline')));
    vi.stubGlobal('fetch', fetch);
    startSearch(p);
    expect(fetch.mock.calls[0][0]).toBe('/api/search/start');
    expect(fetch.mock.calls[0][1]).toMatchObject({ method: 'POST', keepalive: true });
    expect(JSON.parse(String(fetch.mock.calls[0][1].body))).toEqual(buildQuery(p));
    vi.stubGlobal('fetch', () => { throw new Error('blocked'); });
    expect(() => startSearch(p)).not.toThrow();
  });
});

describe('results that go along from the take-off to the results page', () => {
  let kept: Record<string, string> = {};
  const storage = { getItem: (k: string) => kept[k] ?? null, setItem: (k: string, v: string) => { kept[k] = v; }, removeItem: (k: string) => { delete kept[k]; } };
  beforeEach(() => { kept = {}; vi.stubGlobal('sessionStorage', storage); });
  afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });
  const query = { category: 'flights', origin: 'LHR', destination: 'JED', adults: 1 }, result = { search_id: 's1', offers: [{ id: 'a' }] };

  it('are there for the same search, once', () => {
    handOver(query, result, true);
    expect(takeOver({ ...query })).toEqual({ result, done: true });
    expect(takeOver(query)).toBeUndefined(); // the page was opened again: it searches again
  });
  it('are not used for another search, nor when they are old', () => {
    handOver(query, result, true);
    expect(takeOver({ ...query, adults: 2 })).toBeUndefined();
    vi.useFakeTimers();
    handOver(query, result, false);
    vi.advanceTimersByTime(119_000);
    expect(takeOver(query)).toEqual({ result, done: false });
    handOver(query, result, false);
    vi.advanceTimersByTime(121_000);
    expect(takeOver(query)).toBeUndefined();
  });
  it('may be nothing yet, and then that was not all', () => {
    handOver(query, undefined, true);
    expect(takeOver(query)).toEqual({ result: undefined, done: false });
  });
  it('never stand in the way', () => {
    vi.stubGlobal('sessionStorage', { getItem() { throw new Error('blocked'); }, setItem() { throw new Error('full'); }, removeItem() { throw new Error('blocked'); } });
    expect(() => handOver(query, result, true)).not.toThrow();
    expect(takeOver(query)).toBeUndefined();
    vi.stubGlobal('sessionStorage', { ...storage, getItem: () => 'not JSON' });
    expect(takeOver(query)).toBeUndefined();
  });
});
