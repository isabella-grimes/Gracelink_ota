/** Two-step login: code maths against the RFC, set-up, login, one use per code, recovery codes, lock, reset, required for all. */
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { randomBytes } from 'node:crypto';
import { createApp } from '../src/app';
import { MemoryCache, type AppContext, type Env } from '../src/platform';
import { NodeDb } from '../dev/node-db';
import { codeAt, fromBase32, matchStep, stepAt, toBase32 } from '../src/two-step';

const db = new NodeDb(':memory:');
const env = { ENCRYPTION_KEY: randomBytes(32).toString('base64'), SETUP_TOKEN: 'setup-123', IP_HASH_SALT: 'salt', PUBLIC_SITE_URL: 'https://www.gracelink.example', ENVIRONMENT: 'production' } as unknown as Env;
const pending: Promise<unknown>[] = [];
const ctx: AppContext = { db, cache: new MemoryCache(), env, defer: (p) => { pending.push(p.catch(() => {})); }, isDev: false };
const app = createApp(() => ctx);
const PW = 'correct horse battery staple';

/** One browser: keeps its cookies and CSRF token. */
class Browser {
  jar = new Map<string, string>(); csrf = '';
  constructor(private ip = '203.0.113.20') {}
  async call(method: string, path: string, body?: unknown) {
    const headers: Record<string, string> = { 'content-type': 'application/json', 'cf-connecting-ip': this.ip, cookie: [...this.jar].map(([k, v]) => `${k}=${v}`).join('; ') };
    if (this.csrf) headers['x-csrf-token'] = this.csrf;
    const r = await app.request('/api/admin' + path, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
    for (const c of r.headers.getSetCookie()) { const [k, v] = c.split(';')[0].split('='); if (v) this.jar.set(k, v); else this.jar.delete(k); }
    const json = (await r.json().catch(() => null)) as any;
    if (json?.csrfToken) this.csrf = json.csrfToken;
    return { status: r.status, json, headers: r.headers };
  }
  login(email = 'owner@gracelink.example', password = PW) { return this.call('POST', '/login', { email, password }); }
}

/** Moves the clock to the next code: a code works only once. */
let clock = Date.now();
const nextCode = () => { clock += 31_000; vi.useFakeTimers({ now: clock, toFake: ['Date'] }); };
const code = (secret: string) => codeAt(secret, stepAt(Date.now()));
afterEach(() => vi.useRealTimers());

const owner = new Browser();
let secret = '';
let recovery: string[] = [];

beforeAll(async () => {
  expect((await owner.call('POST', '/setup', { setupToken: 'setup-123', email: 'owner@gracelink.example', password: PW })).status).toBe(200);
  expect((await owner.login()).json.twoStep).toMatchObject({ on: false, required: false });
});

describe('codes', () => {
  it('match the published examples (RFC 6238, last 6 digits)', async () => {
    const s = toBase32(new TextEncoder().encode('12345678901234567890'));
    expect(s).toBe('GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ');
    expect(new TextDecoder().decode(fromBase32(s))).toBe('12345678901234567890');
    const at = [59, 1111111109, 1111111111, 1234567890, 2000000000, 20000000000];
    expect(await Promise.all(at.map((t) => codeAt(s, stepAt(t * 1000))))).toEqual(['287082', '081804', '050471', '005924', '279037', '353130']);
  });

  it('forgive one step of clock drift, not two', async () => {
    const s = toBase32(randomBytes(20)), t = 1_800_000_000_000;
    for (const [d, ok] of [[-2, false], [-1, true], [0, true], [1, true], [2, false]] as const) expect(await matchStep(s, await codeAt(s, stepAt(t) + d), t) !== null).toBe(ok);
  });
});

describe('two-step login', () => {
  it('needs the password to start, and the first code to switch on', async () => {
    expect((await owner.call('POST', '/me/two-step/start', { password: 'nope' })).status).toBe(400);
    const s = await owner.call('POST', '/me/two-step/start', { password: PW });
    secret = s.json.secret;
    expect(secret).toMatch(/^[A-Z2-7]{32}$/);
    expect(s.json.uri).toBe(`otpauth://totp/GraceLink%20Admin:owner%40gracelink.example?secret=${secret}&issuer=GraceLink%20Admin&algorithm=SHA1&digits=6&period=30`);
    const row = (await db.first<any>('SELECT totp_pending, totp_enc FROM users'))!;
    expect(row.totp_pending).toMatch(/^v1:/); expect(row.totp_pending).not.toContain(secret); expect(row.totp_enc).toBeNull();
    // not on yet: a set-up left half way locks nobody out
    expect((await new Browser().login()).json.csrfToken).toBeTruthy();
    const wrong = String((Number(await code(secret)) + 1) % 1_000_000).padStart(6, '0');
    expect((await owner.call('POST', '/me/two-step/confirm', { code: wrong })).status).toBe(400);
    const other = new Browser(); await other.login();
    const ok = await owner.call('POST', '/me/two-step/confirm', { code: (await code(secret)).replace(/^(...)/, '$1 ') });
    recovery = ok.json.recovery_codes;
    expect(recovery).toHaveLength(10);
    for (const r of recovery) expect(r).toMatch(/^[A-HJKMNP-Z2-9]{5}-[A-HJKMNP-Z2-9]{5}$/);
    expect((await owner.call('GET', '/me')).json.twoStep).toMatchObject({ on: true, recovery_left: 10 });
    expect((await other.call('GET', '/me')).status).toBe(401); // other devices are signed out
    expect(JSON.stringify(await db.all('SELECT * FROM recovery_codes'))).not.toContain(recovery[0].replace('-', ''));
  });

  it('gives no session for the password alone', async () => {
    const b = new Browser();
    const r = await b.login();
    expect(r.status).toBe(200); expect(r.json).toEqual({ twoStep: true });
    expect([...b.jar.keys()]).toEqual(['__Host-gl_step']);
    expect(r.headers.get('set-cookie')).toMatch(/HttpOnly.*SameSite=Strict/i);
    expect((await b.call('GET', '/me')).status).toBe(401);
    expect((await b.call('GET', '/users')).status).toBe(401);
    expect((await new Browser().call('POST', '/login/code', { code: await code(secret) })).json.code).toBe('start_again'); // no password first
  });

  it('lets in with a fresh code, once', async () => {
    nextCode();
    const c = await code(secret), a = new Browser(), b = new Browser();
    await a.login(); await b.login();
    const both = await Promise.all([a.call('POST', '/login/code', { code: c }), b.call('POST', '/login/code', { code: c })]);
    expect(both.map((r) => r.status).sort()).toEqual([200, 401]);
    const winner = both[0].status === 200 ? a : b;
    expect([...winner.jar.keys()]).toEqual(['__Host-gl_admin']);
    expect((await winner.call('GET', '/users')).json.users[0]).toMatchObject({ two_step: 1 });
    expect((await db.first<any>("SELECT details FROM audit_log WHERE action='auth.login' ORDER BY id DESC"))!.details).toContain('app');
  });

  it('takes each recovery code once', async () => {
    const b = new Browser(); await b.login();
    expect((await b.call('POST', '/login/code', { code: recovery[0].toLowerCase() })).status).toBe(200);
    expect((await b.call('GET', '/me')).json.twoStep.recovery_left).toBe(9);
    const again = new Browser(); await again.login();
    expect((await again.call('POST', '/login/code', { code: recovery[0] })).status).toBe(401);
    expect((await again.call('POST', '/login/code', { code: recovery[1] })).status).toBe(200);
  });

  it('forgets the password step after five minutes', async () => {
    const b = new Browser(); await b.login();
    clock = Math.max(clock, Date.now()) + 5 * 60_000 + 1000; vi.useFakeTimers({ now: clock, toFake: ['Date'] });
    expect((await b.call('POST', '/login/code', { code: await code(secret) })).json.code).toBe('start_again');
  });

  it('locks after five wrong codes, also when they come at once or with new logins in between', async () => {
    clock += 20 * 60_000; nextCode();
    const b = new Browser('198.51.100.40'); await b.login();
    const good = await code(secret), bad = good === '000000' ? '111111' : '000000';
    const r = await Promise.all(Array.from({ length: 4 }, () => b.call('POST', '/login/code', { code: bad })));
    expect(r.map((x) => x.status)).toEqual([401, 401, 401, 401]);
    const b2 = new Browser('198.51.100.41'); expect((await b2.login()).json.twoStep).toBe(true); // the password does not reset the count
    expect((await b2.call('POST', '/login/code', { code: bad })).status).toBe(401);
    expect((await b2.call('POST', '/login/code', { code: good })).status).toBe(423);
    expect((await b2.login()).status).toBe(423);
    clock += 15 * 60_000; nextCode();
    const b3 = new Browser('198.51.100.42'); await b3.login();
    expect((await b3.call('POST', '/login/code', { code: await code(secret) })).status).toBe(200);
    expect(await db.first('SELECT failed_logins, locked_until FROM users')).toEqual({ failed_logins: 0, locked_until: null });
  });

  it('asks for password and code before anything about it changes', async () => {
    clock += 20 * 60_000; nextCode();
    const b = new Browser('198.51.100.43'); await b.login(); await b.call('POST', '/login/code', { code: await code(secret) });
    const id = (await b.call('GET', '/me')).json.user.id;
    nextCode();
    expect((await b.call('POST', '/me/two-step/off', { password: PW })).status).toBe(400);
    expect((await b.call('POST', '/me/two-step/off', { code: await code(secret) })).status).toBe(400);
    expect((await b.call('PUT', `/users/${id}`, { reset_two_step: true })).status).toBe(400);
    expect((await b.call('PUT', `/users/${id}`, { password: 'another long password' })).status).toBe(400);
    expect((await b.call('POST', '/me/two-step/recovery-codes', { code: '123' })).status).toBe(400);
    const fresh = await b.call('POST', '/me/two-step/recovery-codes', { code: await code(secret) });
    expect(fresh.json.recovery_codes).toHaveLength(10);
    const old = new Browser('198.51.100.44'); await old.login();
    expect((await old.call('POST', '/login/code', { code: recovery[2] })).status).toBe(401);
    // a new phone: the old one works until the new one is confirmed
    nextCode();
    const s = await b.call('POST', '/me/two-step/start', { password: PW, code: await code(secret) });
    expect(s.status).toBe(200);
    nextCode();
    expect((await b.call('POST', '/me/two-step/confirm', { code: await code(secret) })).status).toBe(400);
    expect((await b.call('POST', '/me/two-step/confirm', { code: await code(s.json.secret) })).status).toBe(200);
    nextCode();
    const l = new Browser('198.51.100.45'); await l.login();
    expect((await l.call('POST', '/login/code', { code: await code(secret) })).status).toBe(401);
    expect((await l.call('POST', '/login/code', { code: await code(s.json.secret) })).status).toBe(200);
    secret = s.json.secret;
  });

  it('can be required for everyone, and reset by a super admin', async () => {
    clock += 20 * 60_000; nextCode();
    const b = new Browser('198.51.100.50'); await b.login(); await b.call('POST', '/login/code', { code: await code(secret) });
    const staff = await b.call('POST', '/users', { email: 'staff@gracelink.example', role: 'manager', password: 'staff password 123' });
    expect(staff.status).toBe(201);
    const m = new Browser('198.51.100.51');
    expect((await m.login('staff@gracelink.example', 'staff password 123')).status).toBe(200);
    expect((await m.call('PUT', '/two-step/required', { required: true })).status).toBe(403);
    expect((await b.call('PUT', '/two-step/required', { required: true })).json).toEqual({ required: true });
    // staff: nothing but setting it up
    for (const p of ['/bookings', '/settings', '/audit', '/me/two-step/../../users']) expect((await m.call('GET', p)).json.code).toBe('two_step_setup');
    expect((await m.call('GET', '/me')).json.twoStep).toMatchObject({ on: false, required: true });
    const s = await m.call('POST', '/me/two-step/start', { password: 'staff password 123' });
    expect((await m.call('POST', '/me/two-step/confirm', { code: await code(s.json.secret) })).status).toBe(200);
    expect((await m.call('GET', '/bookings')).status).toBe(200);
    expect((await m.call('POST', '/me/two-step/off', { password: 'staff password 123' })).status).toBe(409);
    // lost phone: the super admin resets it, which signs the person out
    expect((await m.call('PUT', `/users/${staff.json.id}`, { reset_two_step: true })).status).toBe(403);
    expect((await b.call('PUT', `/users/${staff.json.id}`, { reset_two_step: true })).status).toBe(200);
    expect((await m.call('GET', '/me')).status).toBe(401);
    expect((await new Browser('198.51.100.52').login('staff@gracelink.example', 'staff password 123')).json.twoStep).toMatchObject({ on: false, required: true });
    expect((await b.call('PUT', '/two-step/required', { required: false })).json).toEqual({ required: false });
    nextCode();
    expect((await b.call('POST', '/me/two-step/off', { password: PW, code: await code(secret) })).status).toBe(200);
    expect((await b.call('PUT', '/two-step/required', { required: true })).status).toBe(409); // not without one of your own
    expect(await db.first('SELECT COUNT(*) AS n FROM recovery_codes WHERE user_id=(SELECT id FROM users WHERE role=?)', 'super_admin')).toEqual({ n: 0 });
  });
});
