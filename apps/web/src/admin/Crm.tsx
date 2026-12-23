/** CRM: contacts (from bookings, requests and by hand), the deals board and follow-up tasks. */
import { useEffect, useState } from 'preact/hooks';
import { BASE, can, del, get, post, put, type User } from './api';
import { Badge, ErrorBox, Field, Select, Text, Toggle, fmtDate, useAsync } from './ui';
import { money } from './Sales';

const STAGES: [string, string][] = [['new', 'New'], ['contacted', 'Contacted'], ['quoted', 'Quoted'], ['won', 'Won'], ['lost', 'Lost']];
const STAGE = Object.fromEntries(STAGES);
const TONE: Record<string, 'info' | 'warn' | 'ok' | 'muted'> = { new: 'info', contacted: 'warn', quoted: 'warn', won: 'ok', lost: 'muted' };
const KINDS: [string, string][] = [['note', 'Note'], ['call', 'Call'], ['whatsapp', 'WhatsApp'], ['email', 'Email'], ['meeting', 'Meeting'], ['task', 'Follow-up task']];
const KIND = Object.fromEntries([...KINDS, ['system', 'Change']]);
const SOURCE: Record<string, string> = { booking: 'Booking', request: 'Request', manual: 'Added by hand' };
const place = (x: { city?: string | null; region?: string | null; country?: string | null }) => [x.city, x.region !== x.city ? x.region : null, x.country].filter(Boolean).join(', ');
const waLink = (phone: string) => `https://wa.me/${phone.replace(/\D/g, '').replace(/^00/, '')}`;

function Stage({ s }: { s: string }) { return <Badge tone={TONE[s]}>{STAGE[s] || s}</Badge>; }

const blank = { name: '', email: '', phone: '', country: '', city: '', language: '', tags: [] as string[], owner_id: '', marketing_consent: false };

function ContactForm({ value, owners, busy, onSave, onCancel }: { value: any; owners: any[]; busy: boolean; onSave: (v: any) => void; onCancel: () => void }) {
  const [v, setV] = useState({ ...blank, ...Object.fromEntries(Object.entries(value).map(([k, x]) => [k, x ?? ''])) } as typeof blank);
  const [tags, setTags] = useState(v.tags.join(', '));
  const set = (p: Partial<typeof blank>) => setV({ ...v, ...p });
  return (
    <form class="stack" onSubmit={(e) => { e.preventDefault(); onSave({ name: v.name, email: v.email, phone: v.phone, country: v.country, city: v.city, language: v.language || null, owner_id: v.owner_id, marketing_consent: v.marketing_consent, tags: tags.split(',').map((t) => t.trim()).filter(Boolean) }); }}>
      <div class="grid g3">
        <Field label="Name"><Text value={v.name} onInput={(x) => set({ name: x })} /></Field>
        <Field label="Email"><Text type="email" value={v.email} onInput={(x) => set({ email: x })} /></Field>
        <Field label="Phone" hint="With the country code"><Text value={v.phone} onInput={(x) => set({ phone: x })} placeholder="+44 …" /></Field>
        <Field label="City"><Text value={v.city} onInput={(x) => set({ city: x })} /></Field>
        <Field label="Country" hint="2 letters"><Text mono value={v.country} onInput={(x) => set({ country: x.toUpperCase().slice(0, 2) })} /></Field>
        <Field label="Language"><Select value={v.language} options={[['', 'Not known'], ['en', 'English'], ['ar', 'Arabic']]} onChange={(x) => set({ language: x })} /></Field>
        <Field label="Tags" hint="Separate with commas"><Text value={tags} onInput={setTags} placeholder="umrah, vip" /></Field>
        <Field label="Looked after by"><Select value={v.owner_id} options={[['', 'Nobody yet'], ...owners.map((o) => [o.id, o.name || o.email] as [string, string])]} onChange={(x) => set({ owner_id: x })} /></Field>
        <Field label="Marketing messages" hint="Only when the person agreed to them"><Toggle checked={v.marketing_consent} onChange={(x) => set({ marketing_consent: x })} label={v.marketing_consent ? 'Agreed' : 'Not agreed'} /></Field>
      </div>
      <div class="row"><button class="b primary" disabled={busy || !v.name.trim()}>Save contact</button><button type="button" class="b ghost" onClick={onCancel}>Cancel</button></div>
    </form>
  );
}

function Tasks({ tasks, today, manager, reload }: { tasks: any[]; today: string; manager: boolean; reload: () => void }) {
  const a = useAsync<void>();
  return (
    <div class="card">
      <h2>Follow-up tasks {tasks.length > 0 && <Badge tone={tasks.some((t) => t.due_on < today) ? 'bad' : 'info'}>{tasks.length}</Badge>}</h2>
      <ErrorBox error={a.error} />
      {tasks.length === 0 && <p class="muted">Nothing to follow up. Add a task on a contact's page.</p>}
      <ul class="crm-tasks">
        {tasks.map((t) => (
          <li>
            <label class="chk"><input type="checkbox" disabled={!manager || a.busy} onChange={() => a.run(async () => { await put(`/crm/tasks/${t.id}`, { done: true }); reload(); })} aria-label={`Done: ${t.text}`} /></label>
            <div class="grow"><div>{t.text}</div>{t.contact && <a class="small" href={`#/crm/${t.contact_id}`}>{t.contact}</a>}</div>
            <Badge tone={t.due_on < today ? 'bad' : t.due_on === today ? 'warn' : 'muted'}>{t.due_on === today ? 'Today' : t.due_on}</Badge>
          </li>
        ))}
      </ul>
    </div>
  );
}

function Contacts({ home, user, reload }: { home: any; user: User; reload: () => void }) {
  const [q, setQ] = useState('');
  const [tag, setTag] = useState('');
  const [page, setPage] = useState(1);
  const [d, setD] = useState<any>(null);
  const [adding, setAdding] = useState(false);
  const a = useAsync<void>();
  const save = useAsync<void>();
  const manager = can(user, 'manager');
  const params = (x: Record<string, string>) => new URLSearchParams(Object.entries({ q, tag, ...x }).filter(([, v]) => v)).toString();
  useEffect(() => {
    const t = setTimeout(() => a.run(async () => setD(await get('/crm/contacts?' + params({ page: String(page) })))), q ? 250 : 0);
    return () => clearTimeout(t);
  }, [q, tag, page]);
  return (
    <div class="split crm-split">
      <div class="stack">
        <div class="filters-row">
          <label>Search <input type="search" value={q} placeholder="Name, email, phone, city or reference" onInput={(e) => { setPage(1); setQ((e.target as HTMLInputElement).value); }} /></label>
          {d?.tags.length > 0 && <label>Tag <Select value={tag} options={[['', 'All'], ...d.tags.map((t: string) => [t, t] as [string, string])]} onChange={(v) => { setPage(1); setTag(v); }} /></label>}
          {manager && <button class="b primary sm" onClick={() => setAdding(!adding)}>Add contact</button>}
          {manager && <a class="b ghost sm" href={`${BASE}/crm/contacts?${params({ format: 'csv' })}`}>Export CSV</a>}
        </div>
        {adding && <div class="card"><h2>New contact</h2><ErrorBox error={save.error} /><ContactForm value={{}} owners={home.owners} busy={save.busy} onCancel={() => setAdding(false)} onSave={(v) => save.run(async () => { const r = await post('/crm/contacts', v); location.hash = `/crm/${r.id}`; })} /></div>}
        <ErrorBox error={a.error} />
        <div class="card flush">
          <table class="t compact">
            <thead><tr><th>Contact</th><th>Place</th><th>Tags</th><th class="n">Deals</th><th>Last activity</th></tr></thead>
            <tbody>
              {!d && <tr><td colSpan={5} class="muted">Loading…</td></tr>}
              {d?.contacts.length === 0 && <tr><td colSpan={5} class="muted">{q || tag ? 'Nobody matches.' : 'Nobody here yet. People who book or send a request are added automatically.'}</td></tr>}
              {d?.contacts.map((c: any) => (
                <tr>
                  <td><a href={`#/crm/${c.id}`}><strong>{c.name}</strong></a><div class="muted small">{[c.email, c.phone].filter(Boolean).join(' · ')}</div></td>
                  <td>{place(c) || '—'}</td>
                  <td>{c.tags.map((t: string) => <><Badge>{t}</Badge> </>)}</td>
                  <td class="n">{c.open_deals > 0 ? <Badge tone="info">{c.open_deals} open</Badge> : c.deals || '—'}</td>
                  <td class="nowrap">{fmtDate(c.last_activity_at)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {d && (page > 1 || d.more) && <div class="row"><button class="b ghost sm" disabled={page === 1 || a.busy} onClick={() => setPage(page - 1)}>Newer</button><span class="muted small">Page {page}</span><button class="b ghost sm" disabled={!d.more || a.busy} onClick={() => setPage(page + 1)}>Older</button></div>}
      </div>
      <div class="stack"><Tasks tasks={home.tasks} today={home.today} manager={manager} reload={reload} /></div>
    </div>
  );
}

function Board({ user }: { user: User }) {
  const [deals, setDeals] = useState<any[] | null>(null);
  const a = useAsync<void>();
  const load = () => a.run(async () => setDeals((await get('/crm/deals')).deals));
  useEffect(() => { load(); }, []);
  const manager = can(user, 'manager');
  if (!deals) return <><ErrorBox error={a.error} /><p class="muted">Loading…</p></>;
  return (
    <>
      <ErrorBox error={a.error} />
      <p class="muted small">Bookings and requests appear here by themselves. A booking becomes Won when it is confirmed and Lost when it is cancelled; unfinished checkouts stay under New, so the team can follow them up.</p>
      <div class="crm-board">
        {STAGES.map(([s, label]) => {
          const list = deals.filter((d) => d.stage === s);
          return (
            <section aria-label={label}>
              <h3><Stage s={s} /> <span class="muted">{list.length}</span></h3>
              {list.map((d) => (
                <article class="card">
                  <a href={`#/crm/${d.contact_id}`}><strong>{d.contact}</strong></a>
                  <div class="small">{d.title}</div>
                  <div class="row small muted">{d.value_minor != null && <strong>{money(d.value_minor, d.currency)}</strong>}<span>{fmtDate(d.created_at)}</span></div>
                  {manager && <Select value={d.stage} options={STAGES} disabled={a.busy} onChange={(v) => a.run(async () => { await put(`/crm/deals/${d.id}`, { stage: v }); setDeals((await get('/crm/deals')).deals); })} />}
                </article>
              ))}
            </section>
          );
        })}
      </div>
    </>
  );
}

function Contact({ id, user }: { id: string; user: User }) {
  const [d, setD] = useState<any>(null);
  const [home, setHome] = useState<any>(null);
  const [edit, setEdit] = useState(false);
  const [entry, setEntry] = useState({ kind: 'note', text: '', due_on: '' });
  const [deal, setDeal] = useState<{ title: string; value: string; currency: string } | null>(null);
  const a = useAsync<void>();
  const manager = can(user, 'manager');
  const load = async () => { setD(await get(`/crm/contacts/${id}`)); setHome(await get('/crm')); };
  useEffect(() => { a.run(load); }, [id]);
  if (!d || !home) return <div><a href="#/crm">← CRM</a><ErrorBox error={a.error} />{a.busy && <p class="muted">Loading…</p>}</div>;
  const c = d.contact;
  const tasks = d.activities.filter((x: any) => x.kind === 'task' && !x.done_at).sort((x: any, y: any) => (x.due_on < y.due_on ? -1 : 1));
  const history = d.activities.filter((x: any) => x.kind !== 'task' || x.done_at);
  const act = (fn: () => Promise<unknown>) => a.run(async () => { await fn(); await load(); });
  return (
    <div>
      <a href="#/crm">← CRM</a>
      <header class="ph">
        <div>
          <h1>{c.name}</h1>
          <p class="row wrap small">{c.tags.map((t: string) => <Badge>{t}</Badge>)}<span class="muted">{SOURCE[c.source]} · since {fmtDate(c.created_at)}</span></p>
        </div>
        <div class="row wrap">
          {c.phone && <a class="b sm" href={waLink(c.phone)} target="_blank" rel="noopener">WhatsApp</a>}
          {c.phone && <a class="b ghost sm" href={`tel:${c.phone.replace(/[^+\d]/g, '')}`}>Call</a>}
          {c.email && <a class="b ghost sm" href={`mailto:${c.email}`}>Email</a>}
          {manager && <button class="b ghost sm" onClick={() => setEdit(!edit)}>Edit</button>}
        </div>
      </header>
      <ErrorBox error={a.error} />
      {edit && <div class="card" style="margin-bottom:1rem"><ContactForm value={c} owners={home.owners} busy={a.busy} onCancel={() => setEdit(false)} onSave={(v) => act(async () => { await put(`/crm/contacts/${id}`, v); setEdit(false); })} /></div>}
      <div class="split crm-split">
        <div class="stack">
          {manager && (
            <form class="card stack" onSubmit={(e) => { e.preventDefault(); act(async () => { await post(`/crm/contacts/${id}/activities`, { kind: entry.kind, text: entry.text, due_on: entry.kind === 'task' ? entry.due_on : null }); setEntry({ ...entry, text: '', due_on: '' }); }); }}>
              <h2>Add to the history</h2>
              <div class="row wrap">
                <Select value={entry.kind} options={KINDS} onChange={(v) => setEntry({ ...entry, kind: v })} />
                {entry.kind === 'task' && <input type="date" required value={entry.due_on} aria-label="Due on" onInput={(e) => setEntry({ ...entry, due_on: (e.target as HTMLInputElement).value })} />}
              </div>
              <textarea rows={3} maxLength={2000} value={entry.text} aria-label="Text" placeholder={entry.kind === 'task' ? 'What needs doing, e.g. send the Umrah quote' : 'What was said or agreed'} onInput={(e) => setEntry({ ...entry, text: (e.target as HTMLTextAreaElement).value })} />
              <div><button class="b primary" disabled={a.busy || !entry.text.trim()}>Add</button></div>
            </form>
          )}
          <div class="card">
            <h2>History</h2>
            {history.length === 0 && <p class="muted">No notes yet.</p>}
            <ol class="timeline">
              {history.map((x: any) => <li><div class="muted small">{fmtDate(x.created_at)} · {KIND[x.kind]}{x.kind === 'task' ? ' done' : ''} · {x.created_by}</div><div style="white-space:pre-wrap">{x.text}</div></li>)}
            </ol>
          </div>
        </div>
        <div class="stack">
          <div class="card">
            <h2>Details</h2>
            <table class="t facts compact"><tbody>
              <tr><th>Email</th><td>{c.email || '—'}</td></tr>
              <tr><th>Phone</th><td>{c.phone || '—'}</td></tr>
              <tr><th>Place</th><td>{place(c) || '—'}</td></tr>
              <tr><th>Language</th><td>{c.language === 'ar' ? 'Arabic' : c.language === 'en' ? 'English' : '—'}</td></tr>
              <tr><th>Looked after by</th><td>{c.owner || 'Nobody yet'}</td></tr>
              <tr><th>Marketing</th><td>{c.marketing_consent ? 'Agreed' : 'Not agreed'}</td></tr>
            </tbody></table>
          </div>
          <Tasks tasks={tasks} today={home.today} manager={manager} reload={() => a.run(load)} />
          <div class="card stack">
            <h2>Deals</h2>
            {d.deals.length === 0 && <p class="muted">No deals yet.</p>}
            {d.deals.map((x: any) => (
              <div class="crm-deal">
                <div class="grow"><div>{x.source === 'booking' ? <a href={`#/bookings/${x.source_id}`}>{x.title}</a> : x.source === 'request' ? <a href="#/visa">{x.title}</a> : x.title}</div>
                  <div class="muted small">{[x.value_minor != null ? money(x.value_minor, x.currency) : '', x.source_status ? x.source_status.replace(/_/g, ' ') : '', fmtDate(x.created_at)].filter(Boolean).join(' · ')}</div></div>
                {manager ? <Select value={x.stage} options={STAGES} disabled={a.busy} onChange={(v) => act(() => put(`/crm/deals/${x.id}`, { stage: v }))} /> : <Stage s={x.stage} />}
              </div>
            ))}
            {manager && !deal && <div><button class="b sm" onClick={() => setDeal({ title: '', value: '', currency: 'GBP' })}>Add a deal</button></div>}
            {deal && (
              <form class="stack" onSubmit={(e) => { e.preventDefault(); act(async () => { await post(`/crm/contacts/${id}/deals`, { title: deal.title, stage: 'new', ...(deal.value ? { value_minor: Math.round(Number(deal.value) * 100), currency: deal.currency } : {}) }); setDeal(null); }); }}>
                <Field label="What is it about?"><Text value={deal.title} onInput={(v) => setDeal({ ...deal, title: v })} placeholder="Umrah package for 4" /></Field>
                <div class="row"><Field label="Value (optional)"><input inputMode="decimal" pattern="\d{1,9}(\.\d{1,2})?" value={deal.value} onInput={(e) => setDeal({ ...deal, value: (e.target as HTMLInputElement).value })} /></Field><Field label="Currency"><Select value={deal.currency} options={['GBP', 'USD', 'EUR', 'SAR']} onChange={(v) => setDeal({ ...deal, currency: v })} /></Field></div>
                <div class="row"><button class="b primary sm" disabled={a.busy || !deal.title.trim()}>Add deal</button><button type="button" class="b ghost sm" onClick={() => setDeal(null)}>Cancel</button></div>
              </form>
            )}
          </div>
          {d.visits.length > 0 && (
            <div class="card">
              <h2>Where they booked from</h2>
              <table class="t compact"><tbody>{d.visits.map((v: any) => <tr><td class="nowrap">{fmtDate(v.created_at)}<div class="muted small">{v.detail}</div></td><td>{place(v) || 'Place not known'}<div class="muted small"><span class="mono">{v.ip}</span> · {v.device}</div></td></tr>)}</tbody></table>
            </div>
          )}
          {manager && (
            <div class="card">
              <h2>Erase this person</h2>
              <p class="muted small">For when someone asks to be forgotten. Removes the contact with its notes, tasks and deals, and their lines in the visitor log. Bookings and invoices stay, because the law requires those records.</p>
              <button class="b ghost danger sm" disabled={a.busy} onClick={() => confirm(`Erase ${c.name} from the CRM? This cannot be undone.`) && a.run(async () => { await del(`/crm/contacts/${id}`); location.hash = '/crm'; })}>Erase contact</button>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

export default function Crm({ id, user }: { id?: string; user: User }) {
  const [home, setHome] = useState<any>(null);
  const a = useAsync<void>();
  const board = id === 'deals';
  const load = () => a.run(async () => setHome(await get('/crm')));
  useEffect(() => { if (!id || board) load(); }, [id]);
  if (id && !board) return <Contact key={id} id={id} user={user} />;
  if (!home) return <div><header class="ph"><h1>CRM</h1></header><ErrorBox error={a.error} />{a.busy && <p class="muted">Loading…</p>}</div>;
  const s = home.stages;
  return (
    <div>
      <header class="ph"><div><h1>CRM</h1><p class="muted">Everyone who booked or sent a request, plus the people you add.</p></div></header>
      <ErrorBox error={a.error} />
      <div class="kpis">
        <div class="kpi"><span>Contacts</span><strong>{home.contacts.toLocaleString()}</strong><small>{home.newContacts} new in 30 days</small></div>
        <div class="kpi"><span>Open deals</span><strong>{s.new + s.contacted + s.quoted}</strong><small>{s.new} not contacted yet</small></div>
        <div class="kpi"><span>Won in 30 days</span><strong>{home.won30.length ? home.won30.map((w: any) => money(w.total, w.currency)).join(' + ') : '—'}</strong><small>{s.won} won in total</small></div>
        <div class="kpi"><span>Tasks due</span><strong>{home.tasks.filter((t: any) => t.due_on <= home.today).length}</strong><small>{home.tasks.length} open</small></div>
      </div>
      <nav class="tabs-a" aria-label="CRM">
        <a href="#/crm" class={!board ? 'on' : ''} aria-current={!board ? 'page' : undefined}>Contacts</a>
        <a href="#/crm/deals" class={board ? 'on' : ''} aria-current={board ? 'page' : undefined}>Deals</a>
      </nav>
      {board ? <Board user={user} /> : <Contacts home={home} user={user} reload={load} />}
    </div>
  );
}
