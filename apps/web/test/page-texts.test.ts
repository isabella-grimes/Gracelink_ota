import { describe, expect, it } from 'vitest';
import { DICTS } from '../src/lib/i18n';
import { allPages, browserSource, keysIn, pageFiles, pageOf, textsFor } from '../src/lib/page-texts';

const all = DICTS.en as Record<string, string>;
const route = (page: string) => page.replace('../pages', '').replace(/\.astro$/, '').replace(/\/index$/, '') || '/';
const sitePages = allPages().filter((p) => pageFiles(p).includes('../layouts/Base.astro'));

describe('the texts a page gives its scripts', () => {
  it('finds the file of every page from its route', () => {
    expect(sitePages.length).toBeGreaterThan(20);
    for (const p of sitePages) expect(pageOf(route(p)), p).toBe(p);
    expect(pageOf('/no/such/page')).toBeUndefined();
    expect(textsFor('/no/such/page', all)).toEqual(all); // unknown: rather too many than one missing
  });

  it('has every text that a script of the page asks for', () => {
    for (const p of sitePages) {
      const texts = textsFor(route(p), all);
      for (const f of pageFiles(p)) {
        for (const [, key, end] of browserSource(f).matchAll(/\btc?\((?:[\w.!]+,\s*)?['"`]([\w.]+)(['"`]|\$\{)/g)) {
          if (end !== '${' && !key.endsWith('.')) expect(texts[key], `${f} asks for ${key}`).toBe(all[key]);
          expect(Object.keys(texts).some((k) => k.startsWith(key)), `${f} asks for ${key}…`).toBe(true);
        }
      }
    }
  });

  it('leaves out what no script of the page uses', () => {
    const size = (r: string) => JSON.stringify(textsFor(r, all)).length, whole = JSON.stringify(all).length;
    expect(size('/terms')).toBeLessThan(whole * 0.05);
    for (const r of ['/', '/search', '/checkout', '/visa', '/visa/apply', '/services']) expect(size(r), r).toBeLessThan(whole * 0.5);
    expect(textsFor('/search', all)['tp.loading']).toBeUndefined();
    expect(textsFor('/tour', all)['tp.total']).toBe(all['tp.total']);
  });

  it('knows keys that are put together while running, and their variants', () => {
    expect(keysIn("t(`time.${x}`); t('tab.' + c); t('co.title')")).toEqual(['time.*', 'tab.*', 'co.title']);
    expect(textsFor('/checkout', all)['co.payNote.s']).toBe(all['co.payNote.s']);
    expect(textsFor('/booking', all)['bk.status.failed.s']).toBe(all['bk.status.failed.s']);
  });
});
