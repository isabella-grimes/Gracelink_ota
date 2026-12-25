import type { Db } from './platform';
import { getPrivateSetting, now, setPrivateSetting, type Settings } from './repo';

const DAY = 86400_000;
type Snapshot = { fetched: number; dates: Record<string, string>; rates: Record<string, number> };
const codes = (s: Settings) => [...new Set([...s.currencies, ...Object.keys(s.rates)])]
  .filter(c => c !== 'USD' && /^[A-Z]{3}$/.test(c)).sort();

export function parseRates(data: unknown, wanted: string[], time: number): Snapshot {
  const snapshot: Snapshot = { fetched: time, dates: {}, rates: { USD: 1 } };
  if (!Array.isArray(data)) throw new Error('Expected a list of reference rates');
  for (const item of data) {
    if (!item || item.base !== 'USD' || !wanted.includes(item.quote)) continue;
    const { date, quote, rate } = item;
    const published = Date.parse(date);
    if (typeof date !== 'string' || !Number.isFinite(published) || new Date(published).toISOString().slice(0, 10) !== date ||
        published > time || time - published > 7 * DAY || !Number.isFinite(rate) || rate <= 0 || snapshot.dates[quote]) {
      throw new Error('Invalid or stale reference rate');
    }
    snapshot.rates[quote] = rate;
    snapshot.dates[quote] = date;
  }
  if (!wanted.every(c => snapshot.dates[c])) throw new Error('Incomplete reference rates');
  return snapshot;
}

export async function exchangeStatus(db: Db, settings: Settings, time = now()) {
  const raw = await getPrivateSetting(db, 'exchange_snapshot');
  const last: Snapshot | null = raw ? JSON.parse(raw) : null;
  const active = !!(settings.autoRates && last && time - last.fetched < 3 * DAY &&
    codes(settings).every(c => time - Date.parse(last.dates[c]) <= 7 * DAY));
  return { active, last, rates: active && last ? last.rates : settings.rates };
}

// Refresh off the search path. A partial response can never overwrite a good snapshot.
export async function refreshRates(db: Db, settings: Settings, time = now()) {
  if (!settings.autoRates) return;
  const { active, last } = await exchangeStatus(db, settings, time);
  if (active && last && time - last.fetched < 12 * 3600_000) return;
  const wanted = codes(settings);
  if (!wanted.length) return;
  if (wanted.length > 80) throw new Error('Too many currencies');
  const response = await fetch('https://api.frankfurter.dev/v2/rates?base=USD&quotes=' + wanted.join(','), {
    redirect: 'manual', signal: AbortSignal.timeout(6000),
  });
  if (!response.ok) throw new Error('Reference rate service unavailable');
  const snapshot = parseRates(await response.json(), wanted, time);
  await setPrivateSetting(db, 'exchange_snapshot', JSON.stringify(snapshot));
}
