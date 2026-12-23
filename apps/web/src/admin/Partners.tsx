/**
 * Partner APIs: every referral partner in one place. Ready-made ones are connected right here (key, affiliate
 * ID, test, switch on); all others lead to what they need first, or to the no-code wizard. What is
 * created is an ordinary connector, so it can be edited, versioned and logged like any other.
 */
import { useEffect, useRef, useState } from 'preact/hooks';
import { can, get, post, put, type User } from './api';
import { Badge, ErrorBox, Field, HealthBadge, Select, Text, Toggle, useAsync } from './ui';
import { PARTNERS, type Partner } from './partner-list';

export const CATEGORY_NAMES: Record<string, string> = { flights: 'Flights', hotels: 'Hotels', cars: 'Car hire', tours: 'Tours', transfers: 'Transfers', insurance: 'Insurance', esim: 'eSIM', other: 'Other' };
const HOST = /^(?=.{4,253}$)([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/;
/** "https://hotels.example.com/en" → "hotels.example.com" */
const hostOf = (v: string) => v.trim().toLowerCase().replace(/^https?:\/\//, '').replace(/[/?#].*$/, '');
const secretsOf = (c: any): string[] => (c.kind === 'builtin' ? ['api_token'] : c.definition.secrets || []);

/** The saved connector that belongs to this partner, if any. */
function connectorOf(p: Partner, list: any[]): any {
  if (p.builtin) return list.find((c) => c.builtin === p.builtin);
  if (!p.host) return undefined;
  return list.find((c) => { try { return new URL(c.definition.baseUrls?.live).hostname === p.host; } catch { return false; } });
}

function Connect({ partner, conn, onDone, onCancel }: { partner: Partner; conn: any; onDone: (message: string) => void; onCancel: () => void }) {
  const [values, setValues] = useState<Record<string, string>>({ environment: 'live', ...(conn && partner.current?.(conn.definition)) });
  const a = useAsync<void>();
  const fields = partner.fields || [];
  const ready = fields.every((f) => (f.kind === 'host' ? HOST.test(hostOf(values[f.key] || '')) : (values[f.key] || '').trim() !== ''));

  const connect = (e: Event) => {
    e.preventDefault();
    a.run(async () => {
      const v = Object.fromEntries(fields.map((f) => [f.key, f.kind === 'host' ? hostOf(values[f.key]) : values[f.key].trim()]));
      // one connector per partner: a second try after a failed step carries on with the same one
      const base = conn?.definition ?? partner.file.definition;
      const definition = partner.apply ? partner.apply(base, v) : base;
      const saved = conn
        ? (await put(`/connectors/${conn.id}`, { definition, baseVersion: conn.version, note: 'connected from Partner APIs' })).connector
        : (await post('/connectors/import', { ...partner.file, definition })).connector;
      for (const f of fields) if (f.kind === 'secret') await put(`/connectors/${saved.id}/secrets/${f.key}`, { value: v[f.key] });
      const health = await post(`/connectors/${saved.id}/health`);
      onDone(health.ok === false ? `${partner.name} is saved, but the test failed: ${health.message || 'no answer'}. Check the key. The full answer is under Logs.` : '');
    });
  };

  return (
    <form class="stack connect" onSubmit={connect}>
      {fields.map((f) => (
        <Field label={f.label} hint={f.hint}>
          {f.kind === 'environment'
            ? <Select value={values.environment} options={[['live', 'Live'], ['sandbox', 'Test']]} onChange={(v) => setValues({ ...values, environment: v })} />
            : <Text type={f.kind === 'secret' ? 'password' : 'text'} autocomplete={f.kind === 'secret' ? 'new-password' : 'off'} mono value={values[f.key]} onInput={(v) => setValues({ ...values, [f.key]: v })} />}
        </Field>
      ))}
      <ErrorBox error={a.error} />
      <div class="row">
        <button class="b primary" disabled={!ready || a.busy}>{a.busy ? 'Connecting…' : 'Save and test'}</button>
        <button type="button" class="b ghost" disabled={a.busy} onClick={onCancel}>Cancel</button>
      </div>
      <p class="muted small">Keys are encrypted and never shown again in full. Nothing changes on the site until you switch the partner on.</p>
    </form>
  );
}

export default function Partners({ user, open }: { user: User; open?: string }) {
  const [list, setList] = useState<any[] | null>(null);
  const [cat, setCat] = useState('');
  const [form, setForm] = useState(open || '');
  const [message, setMessage] = useState('');
  const a = useAsync<void>();
  const fileRef = useRef<HTMLInputElement>(null);
  const manager = can(user, 'manager');
  const fetchList = async () => setList((await get('/connectors')).connectors);
  useEffect(() => { a.run(fetchList); }, []);
  useEffect(() => { if (open && list) document.getElementById(`partner-${open}`)?.scrollIntoView({ block: 'center' }); }, [open, !!list]);

  const toggle = (c: any, on: boolean) => a.run(async () => { setMessage(''); await post(`/connectors/${c.id}/enabled`, { enabled: on }); await fetchList(); });
  const importFile = (f: File) => a.run(async () => {
    let json: unknown;
    try { json = JSON.parse(await f.text()); } catch { throw new Error('That file is not valid JSON'); }
    location.hash = `#/connectors/${(await post('/connectors/import', json)).connector.id}/auth`;
  });

  const shown = PARTNERS.filter((p) => !cat || p.categories.includes(cat));
  const groups: [string, string, Partner[]][] = [
    ['Ready to connect', 'Everything is set up. Enter your key and switch it on.', shown.filter((p) => p.status === 'ready')],
    ['Ask for access first', 'These partners choose who may use their API. Apply on their site; the connection is made once they accept you.', shown.filter((p) => p.status === 'approval')],
    ['Through Travelpayouts', 'Referral links and widgets, no separate API needed.', shown.filter((p) => p.status === 'via')],
  ];

  return (
    <div class="partners">
      <header class="ph"><h1>Partner APIs</h1>{manager && <a class="b ghost" href={`#/connectors/new-${cat || 'flights'}/basics`}>+ Any other API</a>}</header>
      <p class="muted">Connect the travel sites that pay you a commission. Every partner that is switched on is searched at the same time, and the results are merged.</p>
      <div class="chips cat-chips" role="group" aria-label="Show partners for">
        <button type="button" class={'chip' + (cat ? '' : ' on')} aria-pressed={!cat} onClick={() => setCat('')}>All</button>
        {Object.entries(CATEGORY_NAMES).map(([k, n]) => <button type="button" class={'chip' + (cat === k ? ' on' : '')} aria-pressed={cat === k} onClick={() => setCat(k)}>{n}</button>)}
      </div>
      <ErrorBox error={a.error} />
      {message && <p class="warn-box" role="status">{message}</p>}
      {!list && !a.error && <p class="muted">Loading…</p>}

      {list && groups.map(([title, intro, items]) => items.length > 0 && (
        <section>
          <h2>{title}</h2>
          <p class="muted small">{intro}</p>
          <div class="option-grid">
            {items.map((p) => {
              const conn = connectorOf(p, list);
              const saved = new Set((conn?.secrets || []).map((s: any) => s.name));
              const connected = !!conn && secretsOf(conn).every((s) => saved.has(s)) && Object.values(p.current?.(conn.definition) || {}).every(Boolean);
              return (
                <div class="card option" id={`partner-${p.key}`}>
                  <div class="row between">
                    <strong>{p.name}</strong>
                    {p.status === 'ready' && (!connected ? <Badge tone="info">Ready-made</Badge> : conn.health.status === 'down' ? <Badge tone="bad">Test failed</Badge> : conn.enabled ? <Badge tone="ok">On</Badge> : <Badge tone="warn">Connected, off</Badge>)}
                    {p.status === 'approval' && <Badge tone="warn">Needs approval</Badge>}
                    {p.status === 'via' && <Badge>Links & widgets</Badge>}
                  </div>
                  <div class="muted small">{p.categories.map((c) => CATEGORY_NAMES[c]).join(' · ')}</div>
                  <p class="small">{p.about}</p>
                  <p class="small"><strong>Access:</strong> {p.access}</p>
                  {p.notes && <ul class="small muted">{p.notes.map((n) => <li>{n}</li>)}</ul>}
                  <div class="row wrap small">{p.links.map(([label, url]) => <a href={url} target="_blank" rel="noopener noreferrer">{label} ↗</a>)}</div>
                  {p.status === 'ready' && connected && (
                    <div class="row wrap partner-state">
                      <Toggle checked={conn.enabled} disabled={!manager || a.busy} onChange={(v) => toggle(conn, v)} label={conn.enabled ? 'On the site' : 'Off'} />
                      <span title={conn.health.message || ''}><HealthBadge status={conn.health.status} /></span>
                    </div>
                  )}
                  {p.status === 'ready' && manager && (form === p.key
                    ? <Connect partner={p} conn={conn} onCancel={() => setForm('')} onDone={(m) => a.run(async () => { setForm(''); setMessage(m); await fetchList(); })} />
                    : (
                      <div class="row wrap foot">
                        <button class={'b ' + (connected ? 'ghost sm' : 'primary')} disabled={a.busy} onClick={() => { setMessage(''); setForm(p.key); }}>{connected ? 'Change key' : 'Connect'}</button>
                        {conn && (connected || !p.builtin) && <a class="b ghost sm" href={`#/connectors/${conn.id}`}>Settings</a>}
                      </div>
                    ))}
                  {p.key === 'tp-brands' && <a class="b ghost sm foot" href="#/content">Open widgets</a>}
                </div>
              );
            })}
          </div>
        </section>
      ))}

      {list && manager && (
        <section>
          <h2>Another partner</h2>
          <div class="option-grid">
            <div class="card option">
              <strong>Any other API</strong>
              <p class="small">Connect a partner that is not listed, without code: their address, your key, the search request, and which value is the price, the name and the booking link.</p>
              <div class="chips">{Object.entries(CATEGORY_NAMES).map(([k, n]) => (!cat || cat === k) && <a class="chip" href={`#/connectors/new-${k}/basics`}>{n}</a>)}</div>
            </div>
            <div class="card option">
              <strong>Import a connector file</strong>
              <p class="small">A file exported from another GraceLink panel, or prepared for you by a developer. Keys are never in these files; you add them after importing.</p>
              <input ref={fileRef} type="file" accept="application/json,.json" hidden onChange={(e) => { const f = (e.target as HTMLInputElement).files?.[0]; if (f) importFile(f); (e.target as HTMLInputElement).value = ''; }} />
              <button class="b" disabled={a.busy} onClick={() => fileRef.current?.click()}>Choose file…</button>
            </div>
            <div class="card option">
              <strong>Selling it yourself</strong>
              <p class="small">Duffel (flights) and LiteAPI (flights and hotels) are booking suppliers: you sell and the customer pays you, instead of being sent to a partner.</p>
              <a class="b" href="#/suppliers">Booking suppliers</a>
            </div>
          </div>
        </section>
      )}
    </div>
  );
}
