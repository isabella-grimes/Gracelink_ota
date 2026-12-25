import { afterEach, describe, expect, it, vi } from 'vitest';
import type { SearchQuery } from '@gracelink/core';
import { NodeDb } from '../dev/node-db';
import { exchangeStatus, parseRates, refreshRates } from '../src/exchange';
import { SettingsSchema } from '../src/repo';
import { SearchInput } from '../src/routes-public';
import { queryKey } from '../src/search';

describe('family search', () => {
  const q: SearchQuery = { category: 'flights', origin: 'JED', destination: 'DAC', departDate: '2099-06-10',
    adults: 1, children: 1, infants: 1, childAges: [8], infantAges: [0], currency: 'GBP', locale: 'en' };
  it('requires exact ages for each traveller, including babies under one', () => {
    expect(SearchInput.parse(q)).toMatchObject(q);
    for (const change of [{ childAges: [] }, { infantAges: undefined }, { childAges: [12] },
      { infantAges: [2] }, { childAges: [5, 6] }, { adults: 8 }, { infants: 2, infantAges: [0, 1] }]) {
      expect(SearchInput.safeParse({ ...q, ...change }).success).toBe(false);
    }
    expect(queryKey(q)).not.toBe(queryKey({ ...q, childAges: [6] }));
    expect(queryKey(q)).not.toBe(queryKey({ ...q, infantAges: [1] }));
  });
  it('checks hotel totals against each room and isolates rates by allocation', () => {
    const h: SearchQuery = { category: 'hotels', location: 'Dubai', departDate: q.departDate, returnDate: '2099-06-12',
      currency: 'GBP', locale: 'en', rooms: 2, adults: 3, children: 2, infants: 0,
      roomGuests: [{ adults: 1, children: [0, 17] }, { adults: 2, children: [] }] };
    expect(SearchInput.parse(h)).toMatchObject(h);
    for (const change of [{ rooms: 1 }, { adults: 4 }, { children: 1 }, { roomGuests: undefined },
      { roomGuests: [{ adults: 3, children: [4] }, { adults: 0, children: [2] }] }]) {
      expect(SearchInput.safeParse({ ...h, ...change }).success).toBe(false);
    }
    expect(queryKey(h)).not.toBe(queryKey({ ...h, roomGuests: h.roomGuests!.slice().reverse() }));
  });
});

describe('automatic display rates', () => {
  const time = Date.parse('2026-12-24T10:00:00Z'), hour = 3600000;
  const row = { date: '2026-12-23', base: 'USD', quote: 'GBP', rate: 0.78 };
  const settings = SettingsSchema.parse({ currencies: ['USD', 'GBP'], rates: { USD: 1, GBP: 0.7 }, autoRates: true });
  afterEach(() => vi.unstubAllGlobals());
  it('rejects incomplete, duplicate, stale and invalid feed data', () => {
    for (const rows of [[], [row, row], [{ ...row, date: '2026-12-12' }], [{ ...row, date: '2026-12-25' }],
      [{ ...row, rate: -1 }], [{ ...row, rate: '1' }], [{ ...row, base: 'EUR' }]]) {
      expect(() => parseRates(rows, ['GBP'], time)).toThrow();
    }
  });
  it('keeps the last complete refresh, expires it and respects manual override', async () => {
    const db = new NodeDb();
    const feed = vi.fn().mockResolvedValueOnce(Response.json([row])).mockResolvedValueOnce(Response.json([]));
    vi.stubGlobal('fetch', feed);
    const manual = { ...settings, autoRates: false };
    try {
      await refreshRates(db, manual, time);
      expect(feed).not.toHaveBeenCalled();
      await refreshRates(db, settings, time);
      await refreshRates(db, settings, time + hour);
      expect(feed).toHaveBeenCalledTimes(1);
      expect(feed.mock.calls[0][1].redirect).toBe('manual'); // Cloudflare Workers refuse 'error'
      await expect(refreshRates(db, settings, time + 12 * hour)).rejects.toThrow();
      expect((await exchangeStatus(db, settings, time + 13 * hour)).rates.GBP).toBe(0.78);
      expect((await exchangeStatus(db, manual, time + hour)).rates.GBP).toBe(0.7);
      expect((await exchangeStatus(db, settings, time + 72 * hour)).rates.GBP).toBe(0.7);
      expect((await exchangeStatus(db, { ...settings, currencies: ['EUR'] }, time)).active).toBe(false);
    } finally { db.raw.close(); }
  });
});
