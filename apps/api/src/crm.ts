/**
 * CRM: the people behind bookings and service requests, in one place, plus contacts staff add.
 *
 * Bookings (started, paid or failed) and visa/service requests are copied in by `syncCrm`: before
 * the CRM is shown, and every 15 minutes. Working from the records themselves, rather than from a
 * hook in each form, means that older records come in too and that a CRM problem can never break a
 * booking. Each booking or request is one deal.
 */
import { sha256Hex } from '@gracelink/core';
import type { AppContext } from './platform';
import { getPrivateSetting, now, setPrivateSetting } from './repo';
import { shortId } from './security';

export const STAGES = ['new', 'contacted', 'quoted', 'won', 'lost'] as const;
export type Stage = (typeof STAGES)[number];

export const emailKey = (s: string | null | undefined) => { const e = (s ?? '').trim().toLowerCase(); return /^[^\s@]+@[^\s@]+$/.test(e) ? e : null; };
/** Digits with the country code; numbers too short to identify anyone are not used for matching. */
export const phoneKey = (s: string | null | undefined) => { const d = (s ?? '').replace(/\D/g, '').replace(/^00/, ''); return d.length >= 9 ? d : null; };

interface Person { name: string; email: string | null; phone: string | null; language: string | null; at: number; source: 'booking' | 'request'; ref: string }

const keyHash = (app: AppContext, key: string) => sha256Hex(`crm|${app.env.IP_HASH_SALT}|${key}`);

/** This person asked to be erased after this record was made. */
async function isErased(app: AppContext, p: Pick<Person, 'email' | 'phone' | 'at'>): Promise<boolean> {
  for (const k of [emailKey(p.email), phoneKey(p.phone)]) {
    if (k && (await app.db.first('SELECT 1 AS x FROM crm_erased WHERE key_hash=? AND at>=?', await keyHash(app, k), p.at))) return true;
  }
  return false;
}

/**
 * Finds the contact by email, else by phone, or adds one. These details come from public forms, where
 * anyone can type anyone's address: existing details are completed but never overwritten, and a phone number
 * alone does not join two people who gave different email addresses.
 */
async function contactFor(app: AppContext, p: Person): Promise<string> {
  const ek = emailKey(p.email), pk = phoneKey(p.phone);
  const seen = await app.db.first<{ country: string | null; city: string | null }>("SELECT country, city FROM visits WHERE detail=? AND kind IN ('checkout','request') ORDER BY id DESC LIMIT 1", p.ref);
  const found = (ek && (await app.db.first<{ id: string }>('SELECT id FROM crm_contacts WHERE email_key=?', ek)))
    || (pk && (await app.db.first<{ id: string }>(`SELECT id FROM crm_contacts WHERE phone_key=? ${ek ? 'AND email_key IS NULL' : ''} ORDER BY created_at LIMIT 1`, pk)));
  if (found) {
    await app.db.run(`UPDATE crm_contacts SET email=COALESCE(email,?), email_key=COALESCE(email_key,?), phone=COALESCE(phone,?), phone_key=COALESCE(phone_key,?), country=COALESCE(country,?), city=COALESCE(city,?),
      last_activity_at=MAX(last_activity_at,?), updated_at=? WHERE id=?`, ek && p.email, ek, p.phone, pk, seen?.country ?? null, seen?.city ?? null, p.at, now(), found.id);
    return found.id;
  }
  const id = shortId('ct');
  await app.db.run('INSERT INTO crm_contacts(id,name,email,email_key,phone,phone_key,country,city,language,source,created_at,updated_at,last_activity_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?) ON CONFLICT(email_key) DO NOTHING',
    id, p.name.slice(0, 120) || 'Unknown', ek && p.email, ek, p.phone, pk, seen?.country ?? null, seen?.city ?? null, p.language, p.source, p.at, now(), p.at);
  // someone else may have added this address a moment ago
  return (ek && (await app.db.first<{ id: string }>('SELECT id FROM crm_contacts WHERE email_key=?', ek))?.id) || id;
}

/** Where a deal stands because of the record behind it. null = up to the team. */
const bookingStage = (s: string): Stage | null => (s === 'confirmed' ? 'won' : s === 'cancelled' ? 'lost' : null);
const requestStage = (s: string): Stage | null => (s === 'done' ? 'won' : s === 'cancelled' ? 'lost' : s === 'contacted' || s === 'in_progress' ? 'contacted' : null);

interface DealInput { source: 'booking' | 'request'; source_id: string; title: string; status: string; stage: Stage | null; value: number | null; currency: string | null }

async function putDeal(app: AppContext, p: Person, d: DealInput): Promise<void> {
  const have = await app.db.first<{ id: string; contact_id: string; stage: Stage; source_status: string }>('SELECT id, contact_id, stage, source_status FROM crm_deals WHERE source=? AND source_id=?', d.source, d.source_id);
  if (have) {
    if (have.source_status === d.status) return;
    // the record moves the deal only when its own status changes, so the team's choice stays otherwise
    const stage = d.stage && !(d.stage === 'contacted' && have.stage !== 'new') ? d.stage : have.stage;
    const closed = stage === 'won' || stage === 'lost';
    await app.db.batch([
      { sql: 'UPDATE crm_deals SET source_status=?, stage=?, value_minor=COALESCE(?,value_minor), currency=COALESCE(?,currency), updated_at=?, closed_at=CASE WHEN ? THEN COALESCE(closed_at,?) ELSE NULL END WHERE id=?', params: [d.status, stage, d.value, d.currency, now(), closed ? 1 : 0, now(), have.id] },
      { sql: 'UPDATE crm_contacts SET last_activity_at=MAX(last_activity_at,?) WHERE id=?', params: [now(), have.contact_id] },
    ]);
    return;
  }
  if (await isErased(app, p)) return;
  const contact = await contactFor(app, p);
  const stage = d.stage ?? 'new';
  await app.db.run('INSERT OR IGNORE INTO crm_deals(id,contact_id,title,stage,value_minor,currency,source,source_id,source_status,created_at,updated_at,closed_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)',
    shortId('dl'), contact, d.title.slice(0, 200), stage, d.value, d.currency, d.source, d.source_id, d.status, p.at, now(), stage === 'won' || stage === 'lost' ? now() : null);
}

/** Per context, not global: a Cloudflare Worker must not wait for another request's work. */
const running = new WeakMap<AppContext, Promise<void>>();

/** Brings bookings and requests that are new or changed since the last run into the CRM. */
export function syncCrm(app: AppContext): Promise<void> {
  let p = running.get(app);
  if (!p) { p = run(app).finally(() => running.delete(app)); running.set(app, p); }
  return p;
}

const BATCH = 200;

async function run(app: AppContext): Promise<void> {
  type Mark = { at: number; id: string };
  const stored = JSON.parse((await getPrivateSetting(app.db, 'crm_sync')) ?? '{}') as { bookings?: Mark; requests?: Mark };
  const start: Mark = { at: 0, id: '' };
  const each = async <T extends { id: string; changed: number }>(kind: 'bookings' | 'requests', sql: string, put: (r: T) => Promise<void>) => {
    // look back a minute, for changes that were being saved during the last run (repeats change nothing)
    let mark: Mark = stored[kind] ? { at: stored[kind]!.at - 60_000, id: '' } : start;
    for (let i = 0; i < 25; i++) { // the rest of a big backlog follows in the next run
      const rows = await app.db.all<T>(sql, mark.at, mark.at, mark.id, BATCH);
      for (const r of rows) await put(r);
      if (!rows.length) return;
      const last = rows[rows.length - 1];
      mark = stored[kind] = { at: last.changed, id: last.id };
      await setPrivateSetting(app.db, 'crm_sync', JSON.stringify(stored));
      if (rows.length < BATCH) return;
    }
  };
  await each<any>('bookings', `SELECT id, ref, status, category, summary, lead_name, email, phone, currency, sell_minor, test_mode, created_at, updated_at AS changed
    FROM bookings WHERE updated_at>? OR (updated_at=? AND id>?) ORDER BY updated_at, id LIMIT ?`, (b) => putDeal(app,
    { name: b.lead_name, email: b.email, phone: b.phone, language: null, at: b.created_at, source: 'booking', ref: b.ref },
    { source: 'booking', source_id: b.id, title: `${b.test_mode ? 'TEST · ' : ''}${b.ref} · ${b.summary}`, status: b.status, stage: bookingStage(b.status), ...(b.test_mode ? { value: null, currency: null } : { value: b.sell_minor, currency: b.currency }) }));
  await each<any>('requests', `SELECT id, reference, status, service_name, name, email, phone, locale, created_at, COALESCE(updated_at,created_at) AS changed
    FROM visa_requests WHERE COALESCE(updated_at,created_at)>? OR (COALESCE(updated_at,created_at)=? AND id>?) ORDER BY changed, id LIMIT ?`, (r) => putDeal(app,
    { name: r.name, email: r.email, phone: r.phone, language: r.locale, at: r.created_at, source: 'request', ref: r.reference },
    { source: 'request', source_id: r.id, title: `${r.reference} · ${r.service_name}`, status: r.status, stage: requestStage(r.status), value: null, currency: null }));
}

/** Removes a person from the CRM and the visitor log lines tied to them, and keeps their old records from bringing them back. */
export async function eraseContact(app: AppContext, contact: { id: string; email_key: string | null; phone_key: string | null }): Promise<void> {
  const keys = [contact.email_key, contact.phone_key].filter((k): k is string => !!k);
  const refs = await app.db.all<{ ref: string }>(`SELECT b.ref AS ref FROM crm_deals d JOIN bookings b ON b.id=d.source_id AND d.source='booking' WHERE d.contact_id=?
    UNION SELECT r.reference FROM crm_deals d JOIN visa_requests r ON r.id=d.source_id AND d.source='request' WHERE d.contact_id=?`, contact.id, contact.id);
  await app.db.batch([
    ...(await Promise.all(keys.map(async (k) => ({ sql: 'INSERT INTO crm_erased(key_hash,at) VALUES(?,?) ON CONFLICT(key_hash) DO UPDATE SET at=excluded.at', params: [await keyHash(app, k), now()] })))),
    ...refs.map((r) => ({ sql: "DELETE FROM visits WHERE detail=? AND kind IN ('checkout','request')", params: [r.ref] })),
    { sql: 'DELETE FROM crm_activities WHERE contact_id=?', params: [contact.id] },
    { sql: 'DELETE FROM crm_deals WHERE contact_id=?', params: [contact.id] },
    { sql: 'DELETE FROM crm_contacts WHERE id=?', params: [contact.id] },
  ]);
}
