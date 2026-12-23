/**
 * Approximate place of an IP address on GraceLink's own server, from a free database file kept in
 * DATA_DIR: "IP to City Lite" by DB-IP (https://db-ip.com, CC BY 4.0; credited on the site's terms
 * page). Looking an address up happens in this process: visitors' addresses are never sent anywhere.
 *
 * The file (about 60 MB to download, 130 MB on disk and in memory) is fetched in the background at the first
 * start and then once a month. Without it the site works the same, only without locations.
 * GEOIP=off in deploy/server/.env switches it off.
 */
import { createWriteStream } from 'node:fs';
import { readdir, readFile, rename, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { Readable, Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { createGunzip } from 'node:zlib';
import { Reader, type CityResponse } from 'mmdb-lib';
import type { Place } from '../src/visitor';

const FILE = /^dbip-city-lite-(\d{4}-\d{2})\.mmdb$/;
const MAX_BYTES = 600_000_000;
const url = (month: string) => `https://download.db-ip.com/free/dbip-city-lite-${month}.mmdb.gz`;

export function openGeo(file: Buffer): (ip: string) => Place | null {
  const reader = new Reader<CityResponse>(file);
  return (ip) => {
    try {
      const r = reader.get(ip.replace(/^::ffff:(?=\d+\.)/i, ''));
      if (!r) return null;
      const cc = r.country?.iso_code;
      return {
        country: cc && /^[A-Z]{2}$/.test(cc) && cc !== 'ZZ' ? cc : null,
        region: r.subdivisions?.[0]?.names?.en ?? null, city: r.city?.names?.en ?? null,
        lat: r.location?.latitude ?? null, lon: r.location?.longitude ?? null, timezone: r.location?.time_zone ?? null,
      };
    } catch { return null; } // not an IP address
  };
}

async function download(month: string, to: string): Promise<boolean> {
  const res = await fetch(url(month), { signal: AbortSignal.timeout(20 * 60_000) });
  if (!res.ok || !res.body) { await res.body?.cancel(); return false; }
  let seen = 0;
  const limit = new Transform({ transform(chunk, _enc, cb) { seen += chunk.length; cb(seen > MAX_BYTES ? new Error('file is too large') : null, chunk); } });
  await pipeline(Readable.fromWeb(res.body as any), createGunzip(), limit, createWriteStream(to));
  return true;
}

/** Loads the newest file in `dir` and keeps it up to date. `onReady` gets the lookup each time a file is opened. */
export function startGeo(dir: string, onReady: (lookup: (ip: string) => Place | null) => void): void {
  let have = '';
  const open = async (month: string) => {
    onReady(openGeo(await readFile(join(dir, `dbip-city-lite-${month}.mmdb`))));
    have = month;
    console.log(`IP locations: DB-IP City Lite ${month}`);
  };
  const newest = async () => (await readdir(dir)).map((f) => FILE.exec(f)?.[1]).filter((m): m is string => !!m).sort().pop();
  const refresh = async () => {
    const t = new Date();
    const months = [0, 1].map((back) => new Date(Date.UTC(t.getUTCFullYear(), t.getUTCMonth() - back, 1)).toISOString().slice(0, 7));
    for (const month of months) {
      if (have >= month) return;
      const part = join(dir, `dbip-city-lite-${month}.part`), file = join(dir, `dbip-city-lite-${month}.mmdb`);
      try {
        if (!(await download(month, part))) continue; // this month's file is not out yet: try last month's
        openGeo(await readFile(part)); // throws when the file is damaged
        await rename(part, file);
        await open(month);
        for (const f of await readdir(dir)) if (FILE.test(f) && !f.includes(month)) await rm(join(dir, f), { force: true });
        return;
      } finally { await rm(part, { force: true }); }
    }
  };
  const failed = (e: unknown) => console.error('IP locations are not available right now:', (e as Error).message);
  (async () => {
    const m = await newest();
    if (m) await open(m).catch(failed);
    await refresh();
  })().catch(failed);
  setInterval(() => refresh().catch(failed), 24 * 3600_000).unref();
}
