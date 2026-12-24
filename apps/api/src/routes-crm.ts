/** Admin: CRM (contacts, deals, tasks) and the visitor log. Mounted inside adminRoutes: session, CSRF and origin checks already ran. */
import { Hono, type Context, type Next } from 'hono';
import * as z from 'zod';
import type { AppContext } from './platform';
import { emailKey, eraseContact, phoneKey, STAGES, syncCrm } from './crm';
import { audit, now } from './repo';
import { shortId } from './security';
import { maskIp } from './visitor';

type Role = 'super_admin' | 'manager' | 'viewer';
type HEnv = { Variables: { app: AppContext; user: { id: string; email: string; role: Role } } };
const RANK: Record<Role, number> = { viewer: 1, manager: 2, super_admin: 3 };
const role = (min: Role) => async (c: Context<HEnv>, next: Next) => {
  if (RANK[c.get('user').role] < RANK[min]) return c.json({ error: `Requires ${min} role` }, 403);
  await next();
};
const body = async (c: Context) => c.req.json().catch(() => ({}));
const id = (c: Context, k = 'id'): string => c.req.param(k) ?? '';
const invalid = (c: Context, e: z.ZodError, what: string) => c.json({ error: what, issues: e.issues.map((i) => `${i.path.join('.')}: ${i.message}`) }, 400);
const like = (q: string) => `%${q.replace(/[\\%_]/g, (m) => '\\' + m)}%`;
const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine((d) => !isNaN(Date.parse(d)), 'invalid date');

export const crmRoutes = new Hono<HEnv>();

const Contact = z.object({
  name: z.string().trim().min(1, 'Enter a name').max(120),
  email: z.string().trim().max(200).refine((s) => !s || !!emailKey(s), 'Not an email address').nullish().transform((s) => s || null),
  phone: z.string().trim().max(40).regex(/^[+\d\s().-]*$/, 'Digits, spaces and + only').nullish().transform((s) => s || null),
  country: z.string().trim().toUpperCase().regex(/^([A-Z]{2})?$/, 'Two letters, e.g. GB').nullish().transform((s) => s || null),
  city: z.string().trim().max(80).nullish().transform((s) => s || null),
  language: z.enum(['en', 'ar']).nullish().transform((s) => s ?? null),
  tags: z.array(z.string().trim().min(1).max(30)).max(20).default([]).transform((t) => [...new Set(t)]),
  owner_id: z.string().max(40).nullish().transform((s) => s || null),
  marketing_consent: z.boolean().default(false),
});

const COLS = `c.id, c.name, c.email, c.phone, c.country, c.city, c.language, c.source, c.tags, c.owner_id, c.marketing_consent, c.created_at, c.last_activity_at,
  (SELECT email FROM users u WHERE u.id=c.owner_id) AS owner,
  (SELECT COUNT(*) FROM crm_deals d WHERE d.contact_id=c.id) AS deals,
  (SELECT COUNT(*) FROM crm_deals d WHERE d.contact_id=c.id AND d.stage IN ('new','contacted','quoted')) AS open_deals`;
const shape = (r: any) => ({ ...r, tags: JSON.parse(r.tags || '[]'), marketing_consent: !!r.marketing_consent });

const today = () => new Date().toISOString().slice(0, 10);

/** Numbers for the top of the page, tasks that are due, and who can own a contact. */
crmRoutes.get('/crm', async (c) => {
  const app = c.get('app');
  await syncCrm(app);
  const month = now() - 30 * 86400_000;
  const [contacts, stages, money, tasks, owners] = await Promise.all([
    app.db.first<{ n: number; fresh: number }>('SELECT COUNT(*) AS n, COALESCE(SUM(created_at>=?),0) AS fresh FROM crm_contacts', month),
    app.db.all<{ stage: string; n: number }>('SELECT stage, COUNT(*) AS n FROM crm_deals GROUP BY stage'),
    app.db.all<{ currency: string; total: number }>("SELECT currency, SUM(value_minor) AS total FROM crm_deals WHERE stage='won' AND value_minor IS NOT NULL AND closed_at>=? GROUP BY currency", month),
    app.db.all("SELECT a.id, a.text, a.due_on, a.contact_id, c.name AS contact FROM crm_activities a JOIN crm_contacts c ON c.id=a.contact_id WHERE a.kind='task' AND a.done_at IS NULL ORDER BY a.due_on LIMIT 100"),
    app.db.all('SELECT id, email, name FROM users WHERE disabled=0 ORDER BY email'),
  ]);
  return c.json({ contacts: contacts?.n ?? 0, newContacts: contacts?.fresh ?? 0, stages: Object.fromEntries(STAGES.map((s) => [s, stages.find((x) => x.stage === s)?.n ?? 0])), won30: money, tasks, owners, today: today() });
});

crmRoutes.get('/crm/contacts', async (c) => {
  const app = c.get('app');
  const p = z.object({ q: z.string().trim().max(80).default(''), tag: z.string().max(30).optional(), page: z.coerce.number().int().min(1).max(10000).default(1), format: z.enum(['csv']).optional() }).safeParse(c.req.query());
  if (!p.success) return invalid(c, p.error, 'Invalid query');
  await syncCrm(app);
  const where: string[] = [];
  const args: unknown[] = [];
  if (p.data.q) {
    const l = like(p.data.q), digits = p.data.q.replace(/\D/g, '');
    where.push(`(c.name LIKE ? ESCAPE '\\' OR c.email LIKE ? ESCAPE '\\' OR c.city LIKE ? ESCAPE '\\'${digits.length >= 4 ? ' OR c.phone_key LIKE ?' : ''} OR EXISTS (SELECT 1 FROM crm_deals d WHERE d.contact_id=c.id AND d.title LIKE ? ESCAPE '\\'))`);
    args.push(l, l, l, ...(digits.length >= 4 ? [`%${digits}%`] : []), l);
  }
  if (p.data.tag) { where.push('EXISTS (SELECT 1 FROM json_each(c.tags) t WHERE t.value=?)'); args.push(p.data.tag); }
  const from = `FROM crm_contacts c ${where.length ? 'WHERE ' + where.join(' AND ') : ''} ORDER BY c.last_activity_at DESC`;
  if (p.data.format === 'csv') {
    if (RANK[c.get('user').role] < RANK.manager) return c.json({ error: 'Requires manager role' }, 403);
    const rows = (await app.db.all<any>(`SELECT ${COLS} ${from} LIMIT 20000`, ...args)).map(shape);
    await audit(app.db, c.get('user'), 'crm.exported', 'crm', 'contacts', { rows: rows.length }, null);
    // a cell starting with = + - @ would run as a formula in a spreadsheet
    const esc = (v: unknown) => { let s = String(v ?? ''); if (/^[=+\-@\t\r]/.test(s)) s = "'" + s; return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
    const line = (x: any) => [x.name, x.email, x.phone, x.country, x.city, x.language, x.tags.join('; '), x.owner, x.marketing_consent ? 'yes' : 'no', x.source, x.deals, new Date(x.created_at).toISOString().slice(0, 10), new Date(x.last_activity_at).toISOString().slice(0, 10)].map(esc).join(',');
    c.header('content-type', 'text/csv; charset=utf-8');
    c.header('content-disposition', `attachment; filename="gracelink-contacts-${today()}.csv"`);
    return c.body(['Name,Email,Phone,Country,City,Language,Tags,Owner,Marketing consent,Source,Deals,Added,Last activity', ...rows.map(line)].join('\r\n') + '\r\n');
  }
  const rows = await app.db.all<any>(`SELECT ${COLS} ${from} LIMIT 51 OFFSET ?`, ...args, (p.data.page - 1) * 50);
  const tags = await app.db.all<{ tag: string }>('SELECT DISTINCT t.value AS tag FROM crm_contacts c, json_each(c.tags) t ORDER BY 1 LIMIT 100');
  return c.json({ contacts: rows.slice(0, 50).map(shape), more: rows.length > 50, page: p.data.page, tags: tags.map((t) => t.tag) });
});

async function ownerOk(app: AppContext, owner: string | null) {
  return !owner || !!(await app.db.first('SELECT 1 AS x FROM users WHERE id=? AND disabled=0', owner));
}

/** Another contact with this email address (one person, one contact). */
async function taken(app: AppContext, email: string | null, except = '') {
  const k = emailKey(email);
  return k ? app.db.first<{ id: string; name: string }>('SELECT id, name FROM crm_contacts WHERE email_key=? AND id<>?', k, except) : null;
}

crmRoutes.post('/crm/contacts', role('manager'), async (c) => {
  const app = c.get('app'), user = c.get('user');
  const p = Contact.safeParse(await body(c));
  if (!p.success) return invalid(c, p.error, 'Check the contact details');
  const d = p.data;
  const dup = await taken(app, d.email);
  if (dup) return c.json({ error: `${dup.name} already has this email address`, id: dup.id }, 409);
  if (!(await ownerOk(app, d.owner_id))) return c.json({ error: 'Unknown owner' }, 400);
  const cid = shortId('ct'), t = now();
  await app.db.run('INSERT INTO crm_contacts(id,name,email,email_key,phone,phone_key,country,city,language,source,tags,owner_id,marketing_consent,created_at,updated_at,last_activity_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)',
    cid, d.name, d.email, emailKey(d.email), d.phone, phoneKey(d.phone), d.country, d.city, d.language, 'manual', JSON.stringify(d.tags), d.owner_id, d.marketing_consent ? 1 : 0, t, t, t);
  await audit(app.db, user, 'crm.contact_created', 'contact', cid, null, null);
  return c.json({ id: cid }, 201);
});

crmRoutes.get('/crm/contacts/:id', async (c) => {
  const app = c.get('app');
  await syncCrm(app);
  const row = await app.db.first<any>(`SELECT ${COLS} FROM crm_contacts c WHERE c.id=?`, id(c));
  if (!row) return c.json({ error: 'Not found' }, 404);
  const [deals, activities, visits] = await Promise.all([
    app.db.all('SELECT id, title, stage, value_minor, currency, source, source_id, source_status, created_at, closed_at FROM crm_deals WHERE contact_id=? ORDER BY created_at DESC LIMIT 200', row.id),
    app.db.all('SELECT id, deal_id, kind, text, due_on, done_at, created_by, created_at FROM crm_activities WHERE contact_id=? ORDER BY created_at DESC LIMIT 300', row.id),
    // where this person was when they booked or sent a request (only while the visitor log keeps it)
    app.db.all<any>(`SELECT v.created_at, v.kind, v.ip, v.country, v.region, v.city, v.device, v.detail FROM visits v WHERE v.kind IN ('checkout','request') AND v.detail IN (
      SELECT b.ref FROM crm_deals d JOIN bookings b ON b.id=d.source_id AND d.source='booking' WHERE d.contact_id=?
      UNION SELECT r.reference FROM crm_deals d JOIN visa_requests r ON r.id=d.source_id AND d.source='request' WHERE d.contact_id=?) ORDER BY v.id DESC LIMIT 20`, row.id, row.id),
  ]);
  const full = RANK[c.get('user').role] >= RANK.manager;
  return c.json({ contact: shape(row), deals, activities, visits: visits.map((v) => ({ ...v, ip: full ? v.ip : maskIp(v.ip) })) });
});

crmRoutes.put('/crm/contacts/:id', role('manager'), async (c) => {
  const app = c.get('app');
  const p = Contact.safeParse(await body(c));
  if (!p.success) return invalid(c, p.error, 'Check the contact details');
  const d = p.data;
  const dup = await taken(app, d.email, id(c));
  if (dup) return c.json({ error: `${dup.name} already has this email address`, id: dup.id }, 409);
  if (!(await ownerOk(app, d.owner_id))) return c.json({ error: 'Unknown owner' }, 400);
  const r = await app.db.run('UPDATE crm_contacts SET name=?, email=?, email_key=?, phone=?, phone_key=?, country=?, city=?, language=?, tags=?, owner_id=?, marketing_consent=?, updated_at=? WHERE id=?',
    d.name, d.email, emailKey(d.email), d.phone, phoneKey(d.phone), d.country, d.city, d.language, JSON.stringify(d.tags), d.owner_id, d.marketing_consent ? 1 : 0, now(), id(c));
  if (!r.changes) return c.json({ error: 'Not found' }, 404);
  await audit(app.db, c.get('user'), 'crm.contact_updated', 'contact', id(c), { marketing_consent: d.marketing_consent }, null);
  return c.json({ ok: true });
});

/** Erases the person from the CRM (a GDPR request). Bookings and invoices stay: the law requires those records. */
crmRoutes.delete('/crm/contacts/:id', role('manager'), async (c) => {
  const app = c.get('app');
  const row = await app.db.first<{ id: string; email_key: string | null; phone_key: string | null }>('SELECT id, email_key, phone_key FROM crm_contacts WHERE id=?', id(c));
  if (!row) return c.json({ error: 'Not found' }, 404);
  await eraseContact(app, row);
  await audit(app.db, c.get('user'), 'crm.contact_erased', 'contact', row.id, null, null);
  return c.json({ ok: true });
});

const Activity = z.object({
  kind: z.enum(['note', 'call', 'email', 'whatsapp', 'meeting', 'task']),
  text: z.string().trim().min(1, 'Write something').max(2000),
  due_on: day.nullish(),
}).refine((a) => a.kind !== 'task' || !!a.due_on, { message: 'A task needs a date', path: ['due_on'] });

crmRoutes.post('/crm/contacts/:id/activities', role('manager'), async (c) => {
  const app = c.get('app');
  const p = Activity.safeParse(await body(c));
  if (!p.success) return invalid(c, p.error, 'Check the entry');
  if (!(await app.db.first('SELECT 1 AS x FROM crm_contacts WHERE id=?', id(c)))) return c.json({ error: 'Not found' }, 404);
  const t = now();
  await app.db.batch([
    { sql: 'INSERT INTO crm_activities(id,contact_id,kind,text,due_on,created_by,created_at) VALUES(?,?,?,?,?,?,?)', params: [shortId('ac'), id(c), p.data.kind, p.data.text, p.data.kind === 'task' ? p.data.due_on : null, c.get('user').email, t] },
    { sql: 'UPDATE crm_contacts SET last_activity_at=? WHERE id=?', params: [t, id(c)] },
  ]);
  return c.json({ ok: true }, 201);
});

crmRoutes.put('/crm/tasks/:id', role('manager'), async (c) => {
  const p = z.object({ done: z.boolean() }).safeParse(await body(c));
  if (!p.success) return c.json({ error: 'Invalid input' }, 400);
  const r = await c.get('app').db.run("UPDATE crm_activities SET done_at=? WHERE id=? AND kind='task'", p.data.done ? now() : null, id(c));
  return r.changes ? c.json({ ok: true }) : c.json({ error: 'Not found' }, 404);
});

const Deal = z.object({
  title: z.string().trim().min(1, 'Enter a title').max(200),
  stage: z.enum(STAGES).default('new'),
  value_minor: z.number().int().min(0).max(1e11).nullish().transform((v) => v ?? null),
  currency: z.string().regex(/^[A-Z]{3}$/).nullish().transform((v) => v ?? null),
}).refine((d) => d.value_minor == null || !!d.currency, { message: 'Choose a currency', path: ['currency'] });

crmRoutes.get('/crm/deals', async (c) => {
  const app = c.get('app');
  await syncCrm(app);
  // every open deal that fits on a board, and the latest closed ones
  const rows = (await Promise.all(STAGES.map((s) => app.db.all(`SELECT d.id, d.title, d.stage, d.value_minor, d.currency, d.source, d.source_id, d.source_status, d.created_at, d.updated_at, d.contact_id, c.name AS contact
    FROM crm_deals d JOIN crm_contacts c ON c.id=d.contact_id WHERE d.stage=? ORDER BY d.updated_at DESC LIMIT ?`, s, s === 'won' || s === 'lost' ? 30 : 200)))).flat();
  return c.json({ deals: rows });
});

crmRoutes.post('/crm/contacts/:id/deals', role('manager'), async (c) => {
  const app = c.get('app');
  const p = Deal.safeParse(await body(c));
  if (!p.success) return invalid(c, p.error, 'Check the deal');
  if (!(await app.db.first('SELECT 1 AS x FROM crm_contacts WHERE id=?', id(c)))) return c.json({ error: 'Not found' }, 404);
  const t = now(), did = shortId('dl'), closed = p.data.stage === 'won' || p.data.stage === 'lost';
  await app.db.batch([
    { sql: 'INSERT INTO crm_deals(id,contact_id,title,stage,value_minor,currency,source,created_at,updated_at,closed_at) VALUES(?,?,?,?,?,?,?,?,?,?)', params: [did, id(c), p.data.title, p.data.stage, p.data.value_minor, p.data.currency, 'manual', t, t, closed ? t : null] },
    { sql: 'UPDATE crm_contacts SET last_activity_at=? WHERE id=?', params: [t, id(c)] },
  ]);
  return c.json({ id: did }, 201);
});

crmRoutes.put('/crm/deals/:id', role('manager'), async (c) => {
  const app = c.get('app'), user = c.get('user');
  const p = z.object({ stage: z.enum(STAGES) }).safeParse(await body(c));
  if (!p.success) return c.json({ error: 'Unknown stage' }, 400);
  const d = await app.db.first<{ id: string; stage: string; contact_id: string; title: string }>('SELECT id, stage, contact_id, title FROM crm_deals WHERE id=?', id(c));
  if (!d) return c.json({ error: 'Not found' }, 404);
  if (d.stage === p.data.stage) return c.json({ ok: true });
  const t = now(), closed = p.data.stage === 'won' || p.data.stage === 'lost';
  await app.db.batch([
    { sql: 'UPDATE crm_deals SET stage=?, updated_at=?, closed_at=? WHERE id=?', params: [p.data.stage, t, closed ? t : null, d.id] },
    { sql: 'INSERT INTO crm_activities(id,contact_id,deal_id,kind,text,created_by,created_at) VALUES(?,?,?,?,?,?,?)', params: [shortId('ac'), d.contact_id, d.id, 'system', `${d.title}: ${d.stage} → ${p.data.stage}`, user.email, t] },
    { sql: 'UPDATE crm_contacts SET last_activity_at=? WHERE id=?', params: [t, d.contact_id] },
  ]);
  return c.json({ ok: true });
});

// ---------------- visitor log ----------------

crmRoutes.get('/visits', async (c) => {
  const app = c.get('app');
  const p = z.object({ kind: z.enum(['page', 'search', 'click', 'checkout', 'request']).optional(), q: z.string().trim().max(60).default(''), before: z.coerce.number().int().optional() }).safeParse(c.req.query());
  if (!p.success) return invalid(c, p.error, 'Invalid query');
  const full = RANK[c.get('user').role] >= RANK.manager;
  const where: string[] = [];
  const args: unknown[] = [];
  if (p.data.kind) { where.push('kind=?'); args.push(p.data.kind); }
  if (p.data.before) { where.push('id<?'); args.push(p.data.before); }
  if (p.data.q) {
    const l = like(p.data.q);
    // viewers only see part of an address, so they cannot search by it either
    where.push(`(city LIKE ? ESCAPE '\\' OR region LIKE ? ESCAPE '\\' OR country=? OR detail LIKE ? ESCAPE '\\' OR path LIKE ? ESCAPE '\\'${full ? " OR ip LIKE ? ESCAPE '\\'" : ''})`);
    args.push(l, l, p.data.q.toUpperCase(), l, l, ...(full ? [l] : []));
  }
  const day = now() - 86400_000;
  const [rows, sum, places] = await Promise.all([
    app.db.all<any>(`SELECT * FROM visits ${where.length ? 'WHERE ' + where.join(' AND ') : ''} ORDER BY id DESC LIMIT 101`, ...args),
    app.db.first<{ visitors: number; n: number }>('SELECT COUNT(DISTINCT ip) AS visitors, COUNT(*) AS n FROM visits WHERE created_at>=?', day),
    app.db.all<{ country: string | null; visitors: number }>('SELECT country, COUNT(DISTINCT ip) AS visitors FROM visits WHERE created_at>=? GROUP BY country ORDER BY visitors DESC LIMIT 8', day),
  ]);
  return c.json({ visits: rows.slice(0, 100).map((v) => ({ ...v, ip: full ? v.ip : maskIp(v.ip) })), more: rows.length > 100, last24h: { visitors: sum?.visitors ?? 0, entries: sum?.n ?? 0, countries: places } });
});
