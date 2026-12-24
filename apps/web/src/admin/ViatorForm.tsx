/** Settings for the built-in Viator adapter: tours booked and paid on this site ("Full Access + Booking Affiliate"). */
import { useEffect, useState } from 'preact/hooks';
import { can, del, get, post, put, type User } from './api';
import { Badge, ErrorBox, Field, HealthBadge, Num, Select, Text, Toggle, fmtDate, useAsync } from './ui';
import { SampleForm, TestResult, defaultSample, sampleToQuery } from './TestPanel';

const STEPS: { title: string; body: any }[] = [
  { title: 'Ask Viator for "Full Access + Booking Affiliate"', body: <>Write to <a href="mailto:affiliateapi@tripadvisor.com">affiliateapi@tripadvisor.com</a> or your account manager. A normal affiliate account has Basic Access, which cannot book. Tell them you use the iframe payment form (<code>VIATOR_FORM</code>) and your website address.</> },
  { title: 'Test with the sandbox key', body: <>Save the key below, keep <em>Sandbox</em> selected, press <em>Health check</em>, then switch it on. Make a full test booking on your site with a <a href="https://docs.stripe.com/testing" target="_blank" rel="noopener noreferrer">Stripe test card</a>, and cancel it under Bookings.</> },
  { title: 'Pass Viator\'s certification', body: <>Viator checks your site and your bookings with two forms (<a href="https://partnerresources.viator.com/travel-commerce/certification/" target="_blank" rel="noopener noreferrer">back end and front end</a>). It also needs a PCI self-assessment (SAQ A) from your company every year.</> },
  { title: 'Go live', body: <>Save the live key, select <em>Live</em> and save. Make one low-cost real booking first. Then switch off the affiliate Viator connection under Partner APIs, so each tour is offered once.</> },
];

export default function ViatorForm({ conn, user, onSaved }: { conn: any; user: User; onSaved: () => void }) {
  const [cfg, setCfg] = useState<any>(JSON.parse(JSON.stringify(conn.definition)));
  const [dirty, setDirty] = useState(false);
  const [key, setKey] = useState('');
  const [selling, setSelling] = useState<any>(null);
  const [affiliate, setAffiliate] = useState<any>(null);
  const [sample, setSample] = useState({ ...defaultSample('tours'), location: 'London' });
  const [result, setResult] = useState<any>(null);
  const [secrets, setSecrets] = useState<any[]>(conn.secrets || []);
  const save = useAsync<void>();
  const test = useAsync<void>();
  const misc = useAsync<void>();
  const manager = can(user, 'manager');
  const set = (patch: any) => { setCfg({ ...cfg, ...patch }); setDirty(true); };
  const hint = secrets.find((s) => s.name === 'api_key');
  const body = (extra: object) => ({ connectorId: conn.id, kind: 'builtin', builtin: conn.builtin, definition: cfg, ...extra });
  useEffect(() => {
    get('/selling').then(setSelling).catch(() => { /* the notice is optional */ });
    get('/connectors').then((r) => setAffiliate(r.connectors.find((c: any) => c.kind === 'generic' && c.enabled && /\bviator\.com$/.test((() => { try { return new URL(c.definition.baseUrl).hostname; } catch { return ''; } })())) ?? null)).catch(() => { /* the hint is optional */ });
  }, []);

  return (
    <div class="editor">
      <header class="ph">
        <div>
          <a href="#/suppliers" class="muted small">← Booking suppliers</a>
          <h1>{cfg.name} <Badge tone="info">built-in</Badge> {conn.definition.environment === 'live' ? <Badge tone="ok">Live</Badge> : <Badge tone="warn">Sandbox</Badge>}</h1>
          <div class="row wrap small"><HealthBadge status={conn.health.status} /><span class="muted">{conn.health.message}</span><span class="muted">v{conn.version}</span></div>
        </div>
        {manager && (
          <div class="row">
            <Toggle checked={conn.enabled} label={conn.enabled ? 'Enabled' : 'Disabled'} disabled={misc.busy || dirty || (!conn.enabled && !hint)} onChange={(v) => misc.run(async () => { await post(`/connectors/${conn.id}/enabled`, { enabled: v }); onSaved(); })} />
            <button class="b ghost sm" disabled={misc.busy || !hint} onClick={() => misc.run(async () => { await post(`/connectors/${conn.id}/health`); onSaved(); })}>Health check</button>
          </div>
        )}
      </header>
      {conn.enabled && selling && !selling.setup.enabled && <div class="warn-box" role="status" style="margin-bottom:.8rem"><strong>Customers cannot see these tours yet.</strong> Switch online booking on under <a href="#/selling">Selling &amp; pricing</a>.</div>}
      {conn.enabled && conn.definition.environment === 'sandbox' && selling?.setup.enabled && <div class="warn-box" role="status" style="margin-bottom:.8rem"><strong>Customers see test tours.</strong> Sandbox bookings look real on your site, but nothing is booked. Do this on a test site, or switch it off again after your test.</div>}
      {conn.enabled && affiliate && <div class="warn-box" role="status" style="margin-bottom:.8rem">The affiliate connection <a href={`#/connectors/${affiliate.id}`}>{affiliate.name}</a> is on as well. Switch it off once customers can book here, so they do not see the same tours sold in two ways.</div>}
      <ErrorBox error={misc.error} />

      <div class="card info">
        <h3>How it works</h3>
        <ul>
          <li>Tours appear in results with a <strong>See dates and book</strong> button. The customer picks the date, the travellers and a time, answers the operator's questions and pays on your site.</li>
          <li><strong>Viator takes the card</strong> in its own form, sends the ticket by email, looks after the customer and pays refunds. You earn the commission; you need no Stripe account of your own for this.</li>
          <li>Prices are Viator's: your markup under Selling setup is not added.</li>
          <li>Some operators confirm each booking themselves. The booking then waits, up to 72 hours, and finishes on its own.</li>
        </ul>
        <h3>Steps to go live</h3>
        <ol>{STEPS.map((s) => <li><strong>{s.title}.</strong> {s.body}</li>)}</ol>
      </div>

      <div class="card stack">
        <h3>Account</h3>
        <Field label="API key (secret)" hint="Viator partner account → Account → API key. The sandbox and the live site have different keys. Stored encrypted; never shown again.">
          <div class="row wrap">
            <span class="w140">{hint ? <span title={`updated ${fmtDate(hint.updated_at)}`}>{hint.hint}</span> : <span class="muted">not set</span>}</span>
            <input type="password" autocomplete="new-password" placeholder="xxxxxxxx-xxxx-…" value={key} onInput={(e) => setKey((e.target as HTMLInputElement).value)} disabled={!manager} />
            {manager && <button class="b ghost sm" disabled={!key.trim() || misc.busy} onClick={() => misc.run(async () => { const r = await put(`/connectors/${conn.id}/secrets/api_key`, { value: key.trim() }); setSecrets(r.secrets); setKey(''); })}>Save key</button>}
            {manager && hint && <button class="b ghost sm danger" disabled={misc.busy} onClick={() => confirm('Delete the stored API key? Tours stop appearing until a new one is saved, and open bookings cannot be checked.') && misc.run(async () => { const r = await del(`/connectors/${conn.id}/secrets/api_key`); setSecrets(r.secrets); })}>Delete</button>}
          </div>
        </Field>
        <div class="grid g3">
          <Field label="Environment" hint={cfg.environment === 'live' ? 'Real bookings and real card payments. Needs the live key.' : 'Test bookings only. Needs the sandbox key.'}><Select value={cfg.environment} options={[['sandbox', 'Sandbox (testing)'], ['live', 'Live']]} onChange={(v) => { if (v !== 'live' || confirm('Switch to live? Customers then make real bookings and their cards are charged. The live key must be saved.')) set({ environment: v }); }} /></Field>
          <Field label="Display name" hint="Only in this admin panel"><Text value={cfg.name} onInput={(v) => set({ name: v })} /></Field>
          <Field label="Seller name in results" hint="Viator does not allow its own name on partner pages"><Text value={cfg.sellerName} onInput={(v) => set({ sellerName: v })} /></Field>
          <Field label="Fallback currency" hint="When the traveller's currency is not GBP, USD or EUR (for example SAR)"><Select value={cfg.fallbackCurrency} options={['GBP', 'USD', 'EUR']} onChange={(v) => set({ fallbackCurrency: v })} /></Field>
          <Field label="Tours per search"><Num value={cfg.resultLimit} min={1} max={50} onInput={(v) => set({ resultLimit: v })} /></Field>
        </div>
        <h3>Limits</h3>
        <div class="grid g4">
          <Field label="Search timeout, ms"><Num value={cfg.timeoutMs} min={3000} max={30000} onInput={(v) => set({ timeoutMs: v })} /></Field>
          <Field label="Cache seconds" hint="Prices are re-checked before booking either way"><Num value={cfg.cacheSeconds} min={0} max={3600} onInput={(v) => set({ cacheSeconds: v })} /></Field>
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
        <p class="muted small">Searches Viator with the saved key and the settings above (saved or not). Nothing is booked.</p>
        <SampleForm value={sample} onChange={setSample} category="tours" />
        <div class="row">
          <button class="b primary" disabled={test.busy || !manager || !hint} onClick={() => test.run(async () => setResult(await post('/connectors/test', body({ query: sampleToQuery(sample, 'tours') }))))}>{test.busy ? 'Requesting…' : 'Test request'}</button>
          <button class="b ghost" disabled={test.busy || !manager || !hint} onClick={() => test.run(async () => setResult(await post('/connectors/test', body({ mode: 'health' }))))}>Test health check</button>
          {!hint && <span class="muted small">Save an API key first.</span>}
        </div>
        <ErrorBox error={test.error} />
        <TestResult result={result} category="tours" />
      </div>
    </div>
  );
}
