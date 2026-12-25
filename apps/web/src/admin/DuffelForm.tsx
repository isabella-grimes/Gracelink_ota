/** Settings for the built-in Duffel adapter (direct booking supplier). Same interface as other connectors. */
import { useEffect, useState } from 'preact/hooks';
import { can, del, get, post, put, type User } from './api';
import { Badge, ErrorBox, Field, HealthBadge, Num, Select, Text, Toggle, fmtDate, useAsync } from './ui';
import { NotSoldNotice } from './Selling';
import { SampleForm, TestResult, defaultSample, sampleToQuery } from './TestPanel';

export default function DuffelForm({ conn, user, onSaved }: { conn: any; meta: any; user: User; onSaved: () => void }) {
  const [cfg, setCfg] = useState<any>(JSON.parse(JSON.stringify(conn.definition)));
  const [dirty, setDirty] = useState(false);
  const [token, setToken] = useState('');
  const [sample, setSample] = useState(defaultSample());
  const [result, setResult] = useState<any>(null);
  const [secrets, setSecrets] = useState<any[]>(conn.secrets || []);
  const [selling, setSelling] = useState<any>(null);
  useEffect(() => { get('/selling').then(setSelling).catch(() => { /* only for the notice */ }); }, []);
  const save = useAsync<void>();
  const test = useAsync<void>();
  const misc = useAsync<void>();
  const manager = can(user, 'manager');
  const set = (patch: any) => { setCfg({ ...cfg, ...patch }); setDirty(true); };
  const hint = secrets.find((s) => s.name === 'access_token');
  const body = (extra: object) => ({ connectorId: conn.id, kind: 'builtin', builtin: 'duffel', definition: cfg, ...extra });

  return (
    <div class="editor">
      <header class="ph">
        <div>
          <a href="#/suppliers" class="muted small">← Booking suppliers</a>
          <h1>{cfg.name} <Badge tone="info">built-in</Badge></h1>
          <div class="row wrap small"><HealthBadge status={conn.health.status} /><span class="muted">{conn.health.message}</span><span class="muted">v{conn.version}</span></div>
        </div>
        {manager && (
          <div class="row">
            <Toggle checked={conn.enabled} label={conn.enabled ? 'Enabled' : 'Disabled'} disabled={misc.busy || dirty || (!conn.enabled && !hint)} onChange={(v) => misc.run(async () => { await post(`/connectors/${conn.id}/enabled`, { enabled: v }); onSaved(); })} />
            <button class="b ghost sm" disabled={misc.busy || !hint} onClick={() => misc.run(async () => { await post(`/connectors/${conn.id}/health`); onSaved(); })}>Health check</button>
          </div>
        )}
      </header>
      <NotSoldNotice d={selling} enabled={!!conn.enabled} hosted={false} what="Duffel flights" />
      <ErrorBox error={misc.error} />

      <div class="card info">
        <h3>How Duffel works with GraceLink</h3>
        <ul>
          <li>When enabled, Duffel fares appear in flight results marked "Sold by GraceLink", with a <strong>Book now</strong> button. The customer pays you by card on GraceLink's checkout; GraceLink then orders the ticket with Duffel, paid from your Duffel balance.</li>
          <li>A token starting <code>duffel_test_</code> books test flights only (Duffel Airways and test airlines; nothing is real). Use it until the whole flow works for you.</li>
          <li>For real tickets: a live token, and enough money in your Duffel balance to pay for the tickets you sell.</li>
          <li>Selling prices (markup, fees and VAT) are set under <a href="#/selling/pricing">Selling setup → Pricing</a>, not here.</li>
        </ul>
      </div>

      <div class="card stack">
        <h3>Account</h3>
        <Field label="Access token (secret)" hint="Duffel dashboard → Developers → Access tokens. Stored encrypted; never shown again.">
          <div class="row">
            <span class="w140">{hint ? <span title={`updated ${fmtDate(hint.updated_at)}`}>{hint.hint}</span> : <span class="muted">not set</span>}</span>
            <input type="password" autocomplete="new-password" value={token} onInput={(e) => setToken((e.target as HTMLInputElement).value)} disabled={!manager} />
            {manager && <button class="b ghost sm" disabled={!token || misc.busy} onClick={() => misc.run(async () => { const r = await put(`/connectors/${conn.id}/secrets/access_token`, { value: token.trim() }); setSecrets(r.secrets); setToken(''); })}>Save token</button>}
            {manager && hint && <button class="b ghost sm danger" onClick={() => confirm('Delete the stored access token? Duffel fares stop appearing until a new one is saved.') && misc.run(async () => { const r = await del(`/connectors/${conn.id}/secrets/access_token`); setSecrets(r.secrets); })}>Delete</button>}
          </div>
        </Field>
        <div class="grid g3">
          <Field label="Display name"><Text value={cfg.name} onInput={(v) => set({ name: v })} /></Field>
          <Field label="Seller name in results" hint="Shown to customers as who sells the ticket"><Text value={cfg.sellerName} onInput={(v) => set({ sellerName: v })} /></Field>
          <Field label="Most stops"><Select value={String(cfg.maxConnections)} options={[['0', 'Direct only'], ['1', 'Up to 1 stop'], ['2', 'Up to 2 stops']]} onChange={(v) => set({ maxConnections: Number(v) })} /></Field>
          <Field label="Results per search"><Num value={cfg.offerLimit} min={1} max={200} onInput={(v) => set({ offerLimit: v })} /></Field>
          <Field label="Fallback child age" hint="Internal searches without ages only (2–11)"><Num value={cfg.childAge} min={2} max={11} onInput={(v) => set({ childAge: v })} /></Field>
          <Field label="Fallback infant age" hint="Internal searches without ages only (0 or 1)"><Num value={cfg.infantAge} min={0} max={1} onInput={(v) => set({ infantAge: v })} /></Field>
        </div>
        <h3>Limits</h3>
        <div class="grid g4">
          <Field label="Duffel search time, ms" hint="Duffel answers with the offers it has by then"><Num value={cfg.supplierTimeoutMs} min={2000} max={60000} onInput={(v) => set({ supplierTimeoutMs: v })} /></Field>
          <Field label="Timeout ms" hint="Must be higher than the search time"><Num value={cfg.timeoutMs} min={3000} max={30000} onInput={(v) => set({ timeoutMs: v })} /></Field>
          <Field label="Cache seconds" hint="Fares are re-priced at checkout either way"><Num value={cfg.cacheSeconds} min={0} max={1200} onInput={(v) => set({ cacheSeconds: v })} /></Field>
          <Field label="Priority"><Num value={cfg.priority} min={0} max={100} onInput={(v) => set({ priority: v })} /></Field>
          <Field label="Rate limit (requests / seconds)"><div class="row"><Num value={cfg.rateLimit.requests} min={1} onInput={(v) => set({ rateLimit: { ...cfg.rateLimit, requests: v } })} /><span>/</span><Num value={cfg.rateLimit.perSeconds} min={1} onInput={(v) => set({ rateLimit: { ...cfg.rateLimit, perSeconds: v } })} /></div></Field>
        </div>
        {manager && (
          <div class="savebar inline">
            <ErrorBox error={save.error} />
            <div class="row">
              <span class={dirty ? 'dirty' : 'muted'}>{dirty ? 'Unsaved changes' : `Saved · v${conn.version}`}</span>
              <button class="b primary" disabled={!dirty || save.busy} onClick={() => save.run(async () => { await put(`/connectors/${conn.id}`, { definition: cfg, baseVersion: conn.version }); setDirty(false); onSaved(); })}>Save</button>
            </div>
          </div>
        )}
      </div>

      <div class="card stack">
        <h3>Test request</h3>
        <p class="muted small">Searches Duffel with the saved token and the settings above (saved or not). Nothing is booked.</p>
        <SampleForm value={sample} onChange={setSample} category="flights" />
        <div class="row">
          <button class="b primary" disabled={test.busy || !manager || !hint} onClick={() => test.run(async () => setResult(await post('/connectors/test', body({ query: sampleToQuery(sample, 'flights') }))))}>{test.busy ? 'Requesting…' : 'Test request'}</button>
          <button class="b ghost" disabled={test.busy || !manager || !hint} onClick={() => test.run(async () => setResult(await post('/connectors/test', body({ mode: 'health' }))))}>Test health check</button>
          {!hint && <span class="muted small">Save an access token first.</span>}
        </div>
        <ErrorBox error={test.error} />
        <TestResult result={result} category="flights" />
      </div>
    </div>
  );
}
