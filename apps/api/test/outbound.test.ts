/** The self-hosted server's own connections: opened ahead, used once, and never to a private address. */
import { createServer, type Server } from 'node:http';
import type { AddressInfo, Socket } from 'node:net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { request } from 'undici';
import { outbound } from '../server/outbound';

let server: Server, port = 0;
const opened: Socket[] = [];
const soon = (ms = 60) => new Promise((r) => setTimeout(r, ms));
const local = (_h: string, o: any, done: any) => (o?.all ? done(null, [{ address: '127.0.0.1', family: 4 }]) : done(null, '127.0.0.1', 4));

beforeAll(async () => {
  server = createServer((req, res) => res.end(req.url));
  server.on('connection', (s) => opened.push(s));
  await new Promise<void>((r) => { server.listen(0, '127.0.0.1', r); });
  port = (server.address() as AddressInfo).port;
});
afterAll(() => { server.closeAllConnections(); server.close(); });

describe('connections to partners', () => {
  const ask = async (net: ReturnType<typeof outbound>, path: string) => (await request(`http://partner.example:${port}${path}`, { dispatcher: net.agent })).body.text();

  it('gives a request the connection that was opened ahead', async () => {
    const net = outbound(local);
    opened.length = 0;
    net.preconnect(`http://partner.example:${port}/check`);
    net.preconnect(`http://partner.example:${port}/check`);
    await soon();
    expect(opened).toHaveLength(1);
    expect(await ask(net, '/a')).toBe('/a');
    await soon();
    expect(await ask(net, '/b')).toBe('/b'); // and the pool keeps it
    expect(opened).toHaveLength(1);
    await net.agent.close();
  });

  it('opens a new one when the other side has closed it meanwhile', async () => {
    const net = outbound(local);
    opened.length = 0;
    net.preconnect(`http://partner.example:${port}/`);
    await soon();
    opened.forEach((s) => s.destroy());
    await soon();
    expect(await ask(net, '/again')).toBe('/again');
    expect(opened).toHaveLength(2);
    await net.agent.close();
  });

  it('never connects to this server or its network, ahead or not', async () => {
    const net = outbound();
    opened.length = 0;
    net.preconnect(`http://localhost:${port}/`);
    await soon();
    await expect(request(`http://localhost:${port}/`, { dispatcher: net.agent })).rejects.toThrow('private or reserved address');
    expect(opened).toHaveLength(0);
    await net.agent.close();
  });
});
