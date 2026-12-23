/** Settings for the two built-in LiteAPI adapters (flights and hotels, direct booking supplier). */
import { useEffect, useState } from 'preact/hooks';
import { can, del, get, post, put, type User } from './api';
import { Badge, ErrorBox, Field, HealthBadge, Num, Select, Text, Toggle, fmtDate, useAsync } from './ui';
import { NotSoldNotice } from './Selling';
import { SampleForm, TestResult, defaultSample, sampleToQuery } from './TestPanel';

const PAYMENTS: [string, string][] = [['ACC_CREDIT_CARD', 'Card saved in your LiteAPI account'], ['CREDIT', 'LiteAPI credit line (contract)'], ['TRANSACTION_ID', 'The customer pays LiteAPI (Payment SDK)']];

export default function LiteApiForm({ conn, user, onSaved }: { conn: any; meta: any; user: User; onSaved: () => void }) {
  const hotels = conn.builtin === 'liteapi_hotels';
  const category = hotels ? 'hotels' : 'flights';
  const product = hotels ? 'hotels' : 'flights';
  const [cfg, setCfg] = useState<any>(JSON.parse(JSON.stringify(conn.definition)));
  const [dirty, setDirty] = useState(false);
  const [key, setKey] = useState('');
  const [both, setBoth] = useState(true);
  const [other, setOther] = useState<any>(null);
  const [selling, setSelling] = useState<any>(null);
  const [sample, setSample] = useState(defaultSample(category));
  const [result, setResult] = useState<any>(null);
  const [secrets, setSecrets] = useState<any[]>(conn.secrets || []);
  const save = useAsync<void>();
  const test = useAsync<void>();
  const misc = useAsync<void>();
  const manager = can(user, 'manager');
  const hosted = cfg.paymentMethod === 'TRANSACTION_ID';
  const set = (patch: any) => { setCfg({ ...cfg, ...patch }); setDirty(true); };
  const hint = secrets.find((s) => s.name === 'api_key');
  const body = (extra: object) => ({ connectorId: conn.id, kind: 'builtin', builtin: conn.builtin, definition: cfg, ...extra });
  useEffect(() => {
    get('/selling').then((r) => { setSelling(r); setOther(r.suppliers.find((s: any) => s.id === 'liteapi')?.connectors.find((c: any) => c.category !== category) ?? null); }).catch(() => { /* the second switch is optional */ });
  }, []);
  const saveKey = () => misc.run(async () => {
    const value = key.trim();
    const r = await put(`/connectors/${conn.id}/secrets/api_key`, { value });
    setSecrets(r.secrets);
    if (both && other) await put(`/connectors/${other.id}/secrets/api_key`, { value });
    setKey('');
  });

  return (
    <div class="editor">
      <header class="ph">
        <div>
          <a href="#/suppliers" class="muted small">← Booking suppliers</a>
          <h1>{cfg.name} <Badge tone="info">built-in</Badge></h1>
          <div class="row wrap small"><HealthBadge status={conn.health.status} /><span class="muted">{conn.health.message}</span><span class="muted">v{conn.version}</span>{other && <a href={`#/connectors/${other.id}`}>LiteAPI {other.category} →</a>}</div>
        </div>
        {manager && (
          <div class="row">
            <Toggle checked={conn.enabled} label={conn.enabled ? 'Enabled' : 'Disabled'} disabled={misc.busy || dirty || (!conn.enabled && !hint)} onChange={(v) => misc.run(async () => { await post(`/connectors/${conn.id}/enabled`, { enabled: v }); onSaved(); })} />
            <button class="b ghost sm" disabled={misc.busy || !hint} onClick={() => misc.run(async () => { await post(`/connectors/${conn.id}/health`); onSaved(); })}>Health check</button>
          </div>
        )}
      </header>
      <NotSoldNotice d={selling} enabled={!!conn.enabled} hosted={conn.definition.paymentMethod === 'TRANSACTION_ID'} what={`LiteAPI ${product}`} />
      <ErrorBox error={misc.error} />

      <div class="card info">
        <h3>How LiteAPI {product} work with GraceLink</h3>
        <ul>
          <li>When enabled, LiteAPI {product} appear in results with a <strong>Book now</strong> button. There are two ways to be paid; choose one under <em>Who takes the customer's card</em>.</li>
          <li><strong>You take the card:</strong> the customer pays you through your own Stripe account, and LiteAPI then charges the card or credit line on your LiteAPI account. You set the markup and issue the invoice.</li>
          <li><strong>LiteAPI takes the card:</strong> the customer pays LiteAPI on your checkout page, and LiteAPI pays you a commission. You need no Stripe account of your own.</li>
          <li>A key starting <code>sand_</code> or <code>sandbox_</code> is the sandbox: nothing is booked or charged. Use it until the whole flow works for you.</li>
          {hotels
            ? <li>For real rooms: a <code>prod_</code> key{hosted ? ' and the live Payment SDK key' : ' and a payment card saved in the LiteAPI dashboard, or a credit line'}. Make one low-cost live booking first.</li>
            : <li>For real tickets: a <code>prod_</code> key, flights activated on your LiteAPI account{hosted ? ', and the live Payment SDK key' : ', and a payment card saved in the LiteAPI dashboard, or a credit line'}. Make one low-cost live booking first.</li>}
          {hosted
            ? <li>Prices are final: your markup under Selling setup is not added to them. You earn the commission set below; LiteAPI pays it out {hotels ? 'after the guest has checked out' : 'on its own schedule'}.</li>
            : <li>LiteAPI prices are requested without LiteAPI's margin. Your markup, fees and VAT are set under <a href="#/selling/pricing">Selling setup → Pricing</a>, not here.</li>}
          {hotels && <li>Searches with children are skipped for now: hotels price children by age, which the search form does not ask for.</li>}
        </ul>
      </div>

      <div class="card stack">
        <h3>Account</h3>
        <Field label="Private key (secret)" hint="LiteAPI dashboard → API keys → Private key. Stored encrypted; never shown again. The “Secure auth public key” there is not needed.">
          <div class="row wrap">
            <span class="w140">{hint ? <span title={`updated ${fmtDate(hint.updated_at)}`}>{hint.hint}</span> : <span class="muted">not set</span>}</span>
            <input type="password" autocomplete="new-password" placeholder="sand_… or prod_…" value={key} onInput={(e) => setKey((e.target as HTMLInputElement).value)} disabled={!manager} />
            {manager && <button class="b ghost sm" disabled={!key.trim() || misc.busy} onClick={saveKey}>Save key</button>}
            {manager && hint && <button class="b ghost sm danger" onClick={() => confirm(`Delete the stored API key? LiteAPI ${product} stop appearing until a new one is saved.`) && misc.run(async () => { const r = await del(`/connectors/${conn.id}/secrets/api_key`); setSecrets(r.secrets); })}>Delete</button>}
          </div>
        </Field>
        {manager && other && <label class="chk" style="text-transform:none"><input type="checkbox" checked={both} onChange={(e) => setBoth((e.target as HTMLInputElement).checked)} /> Save the same key for LiteAPI {other.category} too</label>}
        <div class="grid g3">
          <Field label="Display name"><Text value={cfg.name} onInput={(v) => set({ name: v })} /></Field>
          <Field label="Seller name in results" hint="Shown to customers as who sells it"><Text value={cfg.sellerName} onInput={(v) => set({ sellerName: v })} /></Field>
          <Field label="Who takes the customer's card" hint={hosted ? undefined : 'You do. LiteAPI is then paid with this; sandbox keys always use a simulated card.'}><Select value={cfg.paymentMethod} options={PAYMENTS} onChange={(v) => set({ paymentMethod: v })} /></Field>
          {hosted && <>
            <Field label="Payment SDK key" hint="LiteAPI dashboard → API keys → Payment SDK keys. pk_live_… with a prod_ key, pk_test_… with a sandbox key. This one is public by design."><Text mono value={cfg.publishableKey} placeholder="pk_live_…" onInput={(v) => set({ publishableKey: v.trim() })} /></Field>
            <Field label="Your commission, %" hint={hotels ? 'Added to the net rate. Empty = the margin set in your LiteAPI dashboard. Hotels whose price is then below their public minimum are not shown.' : 'Empty = your LiteAPI dashboard setting. LiteAPI ignores this unless flight margins are switched on for your account.'}><input type="number" min={0} max={100} step={0.5} value={cfg.marginPercent ?? ''} onInput={(e) => { const v = (e.target as HTMLInputElement).value; set({ marginPercent: v === '' ? null : Number(v) }); }} /></Field>
          </>}
          <Field label="Fallback currency" hint="When the traveller's currency is not GBP, USD, EUR or SAR"><Select value={cfg.fallbackCurrency} options={['GBP', 'USD', 'EUR', 'SAR']} onChange={(v) => set({ fallbackCurrency: v })} /></Field>
          {hotels ? <>
            <Field label="Hotels per search"><Num value={cfg.hotelLimit} min={1} max={300} onInput={(v) => set({ hotelLimit: v })} /></Field>
            <Field label="Default guest nationality" hint="2 letters; used when the visitor's country is unknown"><Text mono value={cfg.guestNationality} onInput={(v) => set({ guestNationality: v.toUpperCase().slice(0, 2) })} /></Field>
          </> : <>
            <Field label="Most stops"><Select value={String(cfg.maxStops)} options={[['0', 'Direct only'], ['1', 'Up to 1 stop'], ['2', 'Up to 2 stops']]} onChange={(v) => set({ maxStops: Number(v) })} /></Field>
            <Field label="Results per search"><Num value={cfg.offerLimit} min={1} max={200} onInput={(v) => set({ offerLimit: v })} /></Field>
            <Field label="Country of sale" hint="2 letters"><Text mono value={cfg.pointOfSale} onInput={(v) => set({ pointOfSale: v.toUpperCase().slice(0, 2) })} /></Field>
            <Field label="Child age sent to LiteAPI" hint="Children are priced at this age (2–11)"><Num value={cfg.childAge} min={2} max={11} onInput={(v) => set({ childAge: v })} /></Field>
            <Field label="Infant age sent to LiteAPI" hint="0 or 1"><Num value={cfg.infantAge} min={0} max={1} onInput={(v) => set({ infantAge: v })} /></Field>
            {!hosted && <Field label="Flight payment mode" hint="Leave on automatic unless LiteAPI support tells you which one your account needs"><Select value={cfg.prebookMode} options={[['auto', 'Automatic'], ['sdk', 'usePaymentSdk = true'], ['bypass', 'usePaymentSdk = false']]} onChange={(v) => set({ prebookMode: v })} /></Field>}
          </>}
        </div>
        {hotels && <Toggle checked={cfg.respectSuggestedPrice} disabled={!manager} onChange={(v) => set({ respectSuggestedPrice: v })} label="Never sell below LiteAPI's suggested selling price" />}
        <h3>Limits</h3>
        <div class="grid g4">
          {hotels && <Field label="LiteAPI search time, seconds" hint="LiteAPI answers with the rates it has by then"><Num value={cfg.supplierTimeoutSec} min={2} max={25} onInput={(v) => set({ supplierTimeoutSec: v })} /></Field>}
          <Field label="Search timeout, ms" hint={hotels ? 'Must be higher than the search time' : 'Live flight searches can take over 11 seconds'}><Num value={cfg.timeoutMs} min={3000} max={30000} onInput={(v) => set({ timeoutMs: v })} /></Field>
          <Field label="Cache seconds" hint="Prices are re-checked at checkout either way"><Num value={cfg.cacheSeconds} min={0} max={1200} onInput={(v) => set({ cacheSeconds: v })} /></Field>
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
        <p class="muted small">Searches LiteAPI with the saved key and the settings above (saved or not). Nothing is booked. {hosted ? 'Prices here are what the customer pays, your commission included.' : 'Prices here are your cost, before markup.'}</p>
        <SampleForm value={sample} onChange={setSample} category={category} />
        <div class="row">
          <button class="b primary" disabled={test.busy || !manager || !hint} onClick={() => test.run(async () => setResult(await post('/connectors/test', body({ query: sampleToQuery(sample, category) }))))}>{test.busy ? 'Requesting…' : 'Test request'}</button>
          <button class="b ghost" disabled={test.busy || !manager || !hint} onClick={() => test.run(async () => setResult(await post('/connectors/test', body({ mode: 'health' }))))}>Test health check</button>
          {!hint && <span class="muted small">Save an API key first.</span>}
        </div>
        <ErrorBox error={test.error} />
        <TestResult result={result} category={category} />
      </div>
    </div>
  );
}
