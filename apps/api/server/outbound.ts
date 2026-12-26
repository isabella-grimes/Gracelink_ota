/**
 * This server's own connections to partners. Every address is checked again at the moment of connecting, so a name
 * that leads to a private or internal address is refused even if its DNS changed after the first check. A connection
 * can also be opened ahead: a request that is about to come then does not wait for the handshake.
 */
import { lookup as dnsLookup, type LookupAddress } from 'node:dns';
import type { Socket } from 'node:net';
import { Agent, buildConnector } from 'undici';
import { isPrivateAddress } from '@gracelink/core';

/** how long a connection opened ahead waits for its request */
const SPARE_MS = 25_000;

function publicOnly(hostname: string, options: any, callback: any) {
  dnsLookup(hostname, { ...options, all: true }, (err, addresses) => {
    if (err) return callback(err);
    const list = addresses as unknown as LookupAddress[];
    const bad = list.find((a) => isPrivateAddress(a.address));
    if (bad || !list.length) return callback(Object.assign(new Error(`Refused: ${hostname} resolves to a private or reserved address`), { code: 'ESSRF' }));
    if (options?.all) callback(null, list);
    else callback(null, list[0].address, list[0].family);
  });
}

/** `lookup`: only for tests, which have nothing but private addresses to connect to. */
export function outbound(lookup: typeof publicOnly = publicOnly) {
  const open = buildConnector({ lookup } as buildConnector.BuildOptions);
  const opening = new Set<string>();
  const spare = new Map<string, { socket: Socket; timer: NodeJS.Timeout }>();
  const take = (key: string) => {
    const s = spare.get(key);
    if (!s) return null;
    clearTimeout(s.timer);
    spare.delete(key);
    return s.socket;
  };
  const agent = new Agent({
    // keep provider connections open between searches and the checkout: no new TLS handshake each time
    keepAliveTimeout: 20_000,
    connect(o, done) {
      const s = take(`${o.protocol}//${o.hostname}:${o.port}`);
      if (!s || s.destroyed || !s.readable || !s.writable) return open(o, done);
      queueMicrotask(() => done(null, s)); // undici goes on with the request only when this comes later
      return s; // as `open` does: lets undici give up on it
    },
  });
  return {
    agent,
    preconnect(url: string) {
      const u = new URL(url), key = `${u.protocol}//${u.hostname}:${u.port}`;
      if (spare.has(key) || opening.has(key)) return;
      opening.add(key);
      open({ protocol: u.protocol, hostname: u.hostname, host: u.host, port: u.port }, (err, socket) => {
        opening.delete(key);
        if (err || !socket) return; // the request itself connects, and reports what is wrong
        const timer = setTimeout(() => take(key)?.destroy(), SPARE_MS);
        timer.unref();
        spare.set(key, { socket, timer });
        socket.once('close', () => { if (spare.get(key)?.socket === socket) take(key); });
      });
    },
  };
}
