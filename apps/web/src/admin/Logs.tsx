/** Logs: provider request/response logs (secrets masked), errors, slow providers, clicks, failed redirects, conversions, visitors (IP address and place). */
import { useEffect, useState } from 'preact/hooks';
import { get } from './api';
import { Badge, ErrorBox, Select, fmtDate, useAsync } from './ui';

type View = 'visitors' | 'provider' | 'clicks' | 'failed' | 'conversions';

const placeName = (v: any) => [v.city, v.region !== v.city ? v.region : null, v.country].filter(Boolean).join(', ');
const VISITS: [string, string][] = [['', 'Everything'], ['page', 'Pages'], ['search', 'Searches'], ['click', 'Clicks to partners'], ['checkout', 'Checkouts'], ['request', 'Requests']];

function Visitors() {
  const [kind, setKind] = useState('');
  const [q, setQ] = useState('');
  const [rows, setRows] = useState<any[] | null>(null);
  const [more, setMore] = useState(false);
  const [day, setDay] = useState<any>(null);
  const a = useAsync<void>();
  const load = (before?: number) => a.run(async () => {
    const p = new URLSearchParams();
    if (kind) p.set('kind', kind);
    if (q.trim()) p.set('q', q.trim());
    if (before) p.set('before', String(before));
    const r = await get('/visits?' + p);
    setRows(before ? [...(rows ?? []), ...r.visits] : r.visits);
    setMore(r.more); setDay(r.last24h);
  });
  useEffect(() => { const t = setTimeout(() => load(), q ? 300 : 0); return () => clearTimeout(t); }, [kind, q]);
  return (
    <div class="stack">
      {day && <p class="row wrap"><strong>{day.visitors}</strong> {day.visitors === 1 ? 'visitor' : 'visitors'} in the last 24 hours {day.countries.map((c: any) => <Badge>{c.country || 'Unknown'} {c.visitors}</Badge>)}</p>}
      <div class="filters-row">
        <label>Show <Select value={kind} options={VISITS} onChange={setKind} /></label>
        <label>Search <input type="search" value={q} placeholder="IP address, city, country code, page or reference" onInput={(e) => setQ((e.target as HTMLInputElement).value)} /></label>
        <button class="b ghost sm" onClick={() => load()}>Refresh</button>
      </div>
      <ErrorBox error={a.error} />
      <div class="card flush">
        <table class="t compact">
          <thead><tr><th>Time</th><th>IP address</th><th>Place</th><th>What</th><th>Came from</th><th>Device</th></tr></thead>
          <tbody>
            {rows?.length === 0 && <tr><td colSpan={6} class="muted">No visits recorded.</td></tr>}
            {rows?.map((v) => (
              <tr>
                <td class="nowrap">{fmtDate(v.created_at)}</td>
                <td class="mono small">{v.ip || '—'}</td>
                <td>{placeName(v) || <span class="muted">Not known</span>}</td>
                <td><Badge tone={v.kind === 'checkout' || v.kind === 'request' ? 'ok' : v.kind === 'page' ? 'muted' : 'info'}>{v.kind}</Badge> {v.detail || <code class="trunc">{v.path}</code>}</td>
                <td>{v.referrer || '—'}</td>
                <td class="small">{v.device}{v.locale === 'ar' ? ' · Arabic' : ''}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {more && rows && <div><button class="b ghost" disabled={a.busy} onClick={() => load(rows[rows.length - 1].id)}>Load older</button></div>}
      <p class="muted small">Places are worked out from the IP address and are approximate: a VPN or a mobile network can show another city. Known bots are left out. IP addresses are personal data, so entries are deleted after the time set in <a href="#/settings">Settings</a>; viewers see shortened addresses. Place data: <a href="https://db-ip.com" target="_blank" rel="noopener">IP Geolocation by DB-IP</a>.</p>
    </div>
  );
}

function ProviderLogs({ connectors }: { connectors: any[] }) {
  const [filter, setFilter] = useState<'all' | 'errors' | 'slow'>('all');
  const [connector, setConnector] = useState('');
  const [rows, setRows] = useState<any[]>([]);
  const [more, setMore] = useState(false);
  const a = useAsync<void>();
  const load = (before?: number) => a.run(async () => {
    const q = new URLSearchParams({ filter, limit: '50' });
    if (connector) q.set('connector', connector);
    if (before) q.set('before', String(before));
    const r = (await get('/logs?' + q)).logs;
    setRows(before ? [...rows, ...r] : r);
    setMore(r.length === 50);
  });
  useEffect(() => { load(); }, [filter, connector]);
  const names = Object.fromEntries(connectors.map((c) => [c.id, c.name]));
  return (
    <div class="stack">
      <div class="filters-row">
        <label>Show <Select value={filter} options={[['all', 'All requests'], ['errors', 'Errors only'], ['slow', 'Slow (> 3 s)']]} onChange={setFilter} /></label>
        <label>Connector <select value={connector} onChange={(e) => setConnector((e.target as HTMLSelectElement).value)}><option value="">All</option>{connectors.map((c) => <option value={c.id}>{c.name}</option>)}</select></label>
        <button class="b ghost sm" onClick={() => load()}>Refresh</button>
      </div>
      <ErrorBox error={a.error} />
      <div class="card flush">
        <table class="t compact">
          <thead><tr><th>Time</th><th>Connector</th><th>Request</th><th class="n">Status</th><th class="n">ms</th><th class="n">Bytes</th></tr></thead>
          <tbody>
            {rows.length === 0 && <tr><td colSpan={6} class="muted">No log entries.</td></tr>}
            {rows.map((r) => {
              const bad = r.error || r.status >= 400;
              return (
                <tr>
                  <td class="nowrap">{fmtDate(r.created_at)}</td>
                  <td>{names[r.connector_id] || r.connector_id}</td>
                  <td>
                    <details>
                      <summary><span class="muted">{r.label}</span> <strong>{r.method}</strong> <code class="trunc">{r.url}</code></summary>
                      {r.error && <div class="err">{r.error}</div>}
                      <pre>{(() => { try { return Object.entries(JSON.parse(r.request_headers || '{}')).map(([k, v]) => `${k}: ${v}`).join('\n'); } catch { return r.request_headers; } })()}{r.request_body ? '\n\n' + r.request_body : ''}</pre>
                      {r.response_snippet && <pre class="resp">{r.response_snippet}</pre>}
                    </details>
                  </td>
                  <td class="n">{bad ? <Badge tone="bad">{r.status || 'ERR'}</Badge> : r.status}</td>
                  <td class="n">{r.duration_ms > 3000 ? <Badge tone="warn">{r.duration_ms}</Badge> : r.duration_ms}</td>
                  <td class="n">{r.response_bytes?.toLocaleString() ?? '—'}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      {more && <div><button class="b ghost" disabled={a.busy} onClick={() => load(rows[rows.length - 1].id)}>Load older</button></div>}
      <p class="muted small">Secrets are masked before logs are written. Retention is set in Settings.</p>
    </div>
  );
}

function Clicks({ status, connectors }: { status?: string; connectors: any[] }) {
  const [rows, setRows] = useState<any[] | null>(null);
  const a = useAsync<void>();
  useEffect(() => { a.run(async () => setRows((await get('/clicks' + (status ? `?status=${status}` : ''))).clicks)); }, [status]);
  const names = Object.fromEntries(connectors.map((c) => [c.id, c.name]));
  return (
    <div class="stack">
      <ErrorBox error={a.error} />
      <div class="card flush">
        <table class="t compact">
          <thead><tr><th>Time</th><th>Sub-ID</th><th>Connector</th><th>Route</th><th class="n">Price</th><th>Target</th><th>Visitor</th><th>Status</th></tr></thead>
          <tbody>
            {rows?.length === 0 && <tr><td colSpan={8} class="muted">{status === 'failed' ? 'No failed redirects.' : 'No clicks yet.'}</td></tr>}
            {rows?.map((r) => (
              <tr>
                <td class="nowrap">{fmtDate(r.created_at)}</td>
                <td><code>{r.sub_id}</code></td>
                <td>{names[r.connector_id] || r.connector_id}</td>
                <td>{r.route || '—'}</td>
                <td class="n">{r.price != null ? `${r.price} ${r.currency || ''}` : '—'}</td>
                <td>{r.target_host || '—'}</td>
                <td>{placeName(r) || '—'}{r.ip && <div class="mono muted small">{r.ip}</div>}</td>
                <td>{r.status === 'failed' ? <><Badge tone="bad">failed</Badge> <span class="small">{r.error}</span></> : <Badge tone="ok">redirected</Badge>}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

function Conversions({ connectors }: { connectors: any[] }) {
  const [rows, setRows] = useState<any[] | null>(null);
  const a = useAsync<void>();
  useEffect(() => { a.run(async () => setRows((await get('/conversions')).conversions)); }, []);
  const names = Object.fromEntries(connectors.map((c) => [c.id, c.name]));
  return (
    <div class="stack">
      <ErrorBox error={a.error} />
      <div class="card flush">
        <table class="t compact">
          <thead><tr><th>Received</th><th>Connector</th><th>Order</th><th>Sub-ID</th><th>Matched click</th><th class="n">Amount</th><th class="n">Commission</th><th>Status</th></tr></thead>
          <tbody>
            {rows?.length === 0 && <tr><td colSpan={8} class="muted">No postbacks received yet.</td></tr>}
            {rows?.map((r) => (
              <tr>
                <td class="nowrap">{fmtDate(r.created_at)}</td>
                <td>{names[r.connector_id] || r.connector_id}</td>
                <td><code>{r.external_id || '—'}</code></td>
                <td><code>{r.sub_id || '—'}</code></td>
                <td>{r.click_id ? <span>{r.route || 'yes'}</span> : <Badge tone="warn">unmatched</Badge>}</td>
                <td class="n">{r.amount ?? '—'} {r.currency || ''}</td>
                <td class="n">{r.commission ?? '—'} {r.currency || ''}</td>
                <td><Badge tone={r.status === 'confirmed' ? 'ok' : r.status === 'cancelled' ? 'bad' : 'muted'}>{r.status}</Badge></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

export default function Logs({ tab }: { tab?: string }) {
  const [view, setView] = useState<View>(tab === 'visitors' ? 'visitors' : 'provider');
  const [connectors, setConnectors] = useState<any[]>([]);
  useEffect(() => { get('/connectors').then((r) => setConnectors(r.connectors)).catch(() => {}); }, []);
  return (
    <div>
      <header class="ph"><h1>Logs</h1></header>
      <div class="tabs-a" role="tablist">
        {([['visitors', 'Visitors'], ['provider', 'Provider requests'], ['clicks', 'Outbound clicks'], ['failed', 'Failed redirects'], ['conversions', 'Conversions (postbacks)']] as [View, string][]).map(([k, l]) => (
          <button role="tab" aria-selected={view === k} class={view === k ? 'on' : ''} onClick={() => setView(k)}>{l}</button>
        ))}
      </div>
      {view === 'visitors' && <Visitors />}
      {view === 'provider' && <ProviderLogs connectors={connectors} />}
      {view === 'clicks' && <Clicks connectors={connectors} />}
      {view === 'failed' && <Clicks status="failed" connectors={connectors} />}
      {view === 'conversions' && <Conversions connectors={connectors} />}
    </div>
  );
}
