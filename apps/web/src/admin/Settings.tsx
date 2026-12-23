/** Settings: currency and rates, result ordering, cache, limits, site rebuild hook, own password. */
import { useEffect, useState } from 'preact/hooks';
import { can, post, put, get, type User } from './api';
import { ErrorBox, Field, Num, Select, Text, Toggle, useAsync } from './ui';

export default function Settings({ user }: { user: User }) {
  const [s, setS] = useState<any>(null);
  const [hookSet, setHookSet] = useState(false);
  const [serverRebuild, setServerRebuild] = useState(false);
  const [dirty, setDirty] = useState(false);
  const [msg, setMsg] = useState('');
  const [hook, setHook] = useState('');
  const [pw, setPw] = useState({ current: '', next: '' });
  const a = useAsync<void>();
  const h = useAsync<void>();
  const p = useAsync<void>();
  const manager = can(user, 'manager');
  useEffect(() => { a.run(async () => { const r = await get('/settings'); setS(r.settings); setHookSet(r.deployHookConfigured); setServerRebuild(!!r.serverRebuild); }); }, []);
  const set = (patch: any) => { setS({ ...s, ...patch }); setDirty(true); setMsg(''); };
  if (!s) return <div><header class="ph"><h1>Settings</h1></header><ErrorBox error={a.error} /><p class="muted">Loading…</p></div>;
  const currencies: string[] = s.currencies;

  return (
    <div>
      <header class="ph"><h1>Settings</h1></header>
      <ErrorBox error={a.error} />
      <div class="card stack">
        <h2>Currency</h2>
        <div class="grid g3">
          <Field label="Default currency"><Select value={s.defaultCurrency} options={currencies} onChange={(v) => set({ defaultCurrency: v })} /></Field>
          <Field label="Currencies offered on the site" hint="ISO codes, comma-separated"><Text value={currencies.join(', ')} onInput={(v) => set({ currencies: v.toUpperCase().split(',').map((x) => x.trim()).filter((x) => /^[A-Z]{3}$/.test(x)) })} mono /></Field>
          <Field label="Default origin airport"><Text value={s.defaultOrigin} onInput={(v) => set({ defaultOrigin: v.toUpperCase().slice(0, 3) })} mono /></Field>
        </div>
        <h3>Exchange rates (units per 1 USD)</h3>
        <p class="muted small">Used only to show converted prices; the partner always charges its own price. SAR is pegged at 3.75. <strong>The other default rates are placeholders. Update them, or connect a rates feed.</strong></p>
        <div class="grid g6">
          {[...new Set([...currencies, ...Object.keys(s.rates)])].map((c) => (
            <Field label={c}><input type="number" step="0.0001" min="0" value={s.rates[c] ?? ''} onInput={(e) => { const v = Number((e.target as HTMLInputElement).value); set({ rates: { ...s.rates, [c]: v } }); }} disabled={c === 'USD'} /></Field>
          ))}
        </div>
        <h2>Results</h2>
        <div class="grid g4">
          <Field label="Provider ordering" hint="How offers are ordered before the traveller picks a sort, and which provider wins a duplicate"><Select value={s.providerOrdering} options={[['price', 'Cheapest first'], ['priority', 'Connector priority first']]} onChange={(v) => set({ providerOrdering: v })} /></Field>
          <Field label="Max results per search"><Num value={s.maxResults} min={10} max={1000} onInput={(v) => set({ maxResults: v })} /></Field>
          <Field label="Search cache (seconds)" hint="Merged results of identical searches"><Num value={s.searchCacheSeconds} min={0} max={86400} onInput={(v) => set({ searchCacheSeconds: v })} /></Field>
          <Field label="Overall search timeout (ms)" hint="Slower providers are skipped. Results show as each one answers, so a high limit does not slow the others"><Num value={s.globalTimeoutMs} min={1000} max={30000} onInput={(v) => set({ globalTimeoutMs: v })} /></Field>
        </div>
        <h2>Protection and logs</h2>
        <div class="grid g4">
          <Field label="Public searches per minute per IP"><Num value={s.publicSearchPerMinute} min={5} max={1000} onInput={(v) => set({ publicSearchPerMinute: v })} /></Field>
          <Field label="Log retention (days)"><Num value={s.logRetentionDays} min={1} max={365} onInput={(v) => set({ logRetentionDays: v })} /></Field>
          <Field label="Keep visitors' IP and place (days)" hint="0 = do not record them. Personal data: keep it only as long as you need it."><Num value={s.visitorLogDays} min={0} max={365} onInput={(v) => set({ visitorLogDays: v })} /></Field>
          <Field label="Store response bodies in logs" hint="Truncated and secret-masked"><Toggle checked={s.logResponseBodies} onChange={(v) => set({ logResponseBodies: v })} /></Field>
        </div>
        {manager && (
          <div class="savebar inline"><div class="row">
            <span class={dirty ? 'dirty' : 'muted'}>{dirty ? 'Unsaved changes' : msg || 'Saved'}</span>
            <button class="b primary" disabled={!dirty || a.busy} onClick={() => a.run(async () => { const r = await put('/settings', s); setS(r.settings); setDirty(false); setMsg('Saved'); })}>Save settings</button>
          </div></div>
        )}
      </div>

      <div class="card stack">
        <h2>Site rebuild</h2>
        {serverRebuild ? (<>
          <p class="muted small">Route and destination pages are pre-rendered. This server rebuilds them itself: every day, and when you press the button. A rebuild takes about a minute and the site stays online meanwhile.</p>
          {manager && <div><button class="b ghost" disabled={h.busy} onClick={() => h.run(async () => { const r = await post('/settings/rebuild-site'); alert(r.ok ? 'Rebuild started. Pages update in about a minute.' : `Rebuild failed (${r.status})`); })}>Rebuild site now</button></div>}
        </>) : (<>
        <p class="muted small">Route and destination pages are pre-rendered. Create a deploy hook in Cloudflare Pages (project → Settings → Builds → Deploy hooks) and paste it here so "Rebuild site" can publish content changes. The URL is stored encrypted. Status: <strong>{hookSet ? 'configured' : 'not configured'}</strong>.</p>
        {can(user, 'super_admin') && (
          <div class="row">
            <input class="mono grow" type="password" placeholder="https://api.cloudflare.com/client/v4/pages/webhooks/deploy_hooks/…" value={hook} onInput={(e) => setHook((e.target as HTMLInputElement).value)} />
            <button class="b ghost" disabled={!hook || h.busy} onClick={() => h.run(async () => { await put('/settings/deploy-hook', { url: hook }); setHook(''); setHookSet(true); })}>Save hook</button>
            {hookSet && <button class="b ghost danger" onClick={() => h.run(async () => { await put('/settings/deploy-hook', { url: null }); setHookSet(false); })}>Remove</button>}
          </div>
        )}
        {manager && hookSet && <div><button class="b ghost" disabled={h.busy} onClick={() => h.run(async () => { const r = await post('/settings/rebuild-site'); alert(r.ok ? 'Rebuild started.' : `Deploy hook answered ${r.status}`); })}>Rebuild site now</button></div>}
        </>)}
        <ErrorBox error={h.error} />
      </div>

      <div class="card stack">
        <h2>Your password</h2>
        <div class="grid g3">
          <Field label="Current password"><Text type="password" value={pw.current} onInput={(v) => setPw({ ...pw, current: v })} autocomplete="current-password" /></Field>
          <Field label="New password" hint="At least 12 characters"><Text type="password" value={pw.next} onInput={(v) => setPw({ ...pw, next: v })} autocomplete="new-password" /></Field>
        </div>
        <div><button class="b ghost" disabled={!pw.current || pw.next.length < 12 || p.busy} onClick={() => p.run(async () => { await post('/me/password', { current: pw.current, next: pw.next }); setPw({ current: '', next: '' }); alert('Password changed. Other sessions were signed out.'); })}>Change password</button></div>
        <ErrorBox error={p.error} />
      </div>
    </div>
  );
}
