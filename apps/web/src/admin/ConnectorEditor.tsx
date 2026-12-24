/**
 * Connector wizard. Generic connectors: Basics → Auth & secrets → Request → Test & map →
 * Deep link → Limits & postback → Versions. Built-in adapters get their own settings form.
 */
import { useEffect, useMemo, useState } from 'preact/hooks';
import { mapResponse } from '@gracelink/core/mapping';
import { can, del, get, post, put, type User } from './api';
import { Area, Badge, ErrorBox, Field, HealthBadge, Num, Select, Text, Toggle, download, fmtDate, useAsync } from './ui';
import { SampleForm, TestResult, defaultSample, sampleToQuery, type SampleQuery } from './TestPanel';
import { jsonFieldPath, jsonItemsPath, xmlFieldPath, xmlItemsPath } from './paths';
import DuffelForm from './DuffelForm';
import LiteApiForm from './LiteApiForm';
import ViatorForm from './ViatorForm';

const STEPS = [
  ['basics', '1 · Basics'], ['auth', '2 · Auth & secrets'], ['request', '3 · Request'], ['mapping', '4 · Test & map'],
  ['deeplink', '5 · Deep link'], ['limits', '6 · Limits & postback'], ['versions', 'Versions'],
] as const;
type Step = (typeof STEPS)[number][0];

const clone = <T,>(x: T): T => JSON.parse(JSON.stringify(x));
const csv = (a?: string[]) => (a || []).join(', ');
const fromCsv = (s: string) => s.split(',').map((x) => x.trim()).filter(Boolean);

/** Key/value rows for query params, headers and affiliate params. */
function KV({ value, onChange, keyPh = 'name', valPh = 'value or {variable}', disabled }: { value: Record<string, string>; onChange: (v: Record<string, string>) => void; keyPh?: string; valPh?: string; disabled?: boolean }) {
  const rows = Object.entries(value || {});
  const rebuild = (i: number, k: string, v: string) => { const r = rows.slice(); r[i] = [k, v]; onChange(Object.fromEntries(r)); };
  return (
    <div class="kv">
      {rows.map(([k, v], i) => (
        <div class="kv-row">
          <input class="mono" value={k} placeholder={keyPh} disabled={disabled} onInput={(e) => rebuild(i, (e.target as HTMLInputElement).value, v)} />
          <input class="mono" value={v} placeholder={valPh} disabled={disabled} onInput={(e) => rebuild(i, k, (e.target as HTMLInputElement).value)} />
          {!disabled && <button type="button" class="b ghost sm" aria-label="Remove" onClick={() => onChange(Object.fromEntries(rows.filter((_, j) => j !== i)))}>✕</button>}
        </div>
      ))}
      {!disabled && <button type="button" class="b ghost sm" onClick={() => onChange({ ...value, ['' + (rows.some(([k]) => k === '') ? 'param' + rows.length : '')]: '' })}>+ Add</button>}
    </div>
  );
}

function VarChips({ vars, secrets = [] }: { vars: string[]; secrets?: string[] }) {
  const [copied, setCopied] = useState('');
  const copy = (t: string) => { navigator.clipboard?.writeText(t); setCopied(t); setTimeout(() => setCopied(''), 1200); };
  return (
    <div class="chips" aria-label="Template variables (click to copy)">
      {vars.map((v) => <button type="button" class="chip" onClick={() => copy(`{${v}}`)}>{copied === `{${v}}` ? 'copied' : `{${v}}`}</button>)}
      {secrets.map((s) => <button type="button" class="chip secret" onClick={() => copy(`{secret:${s}}`)}>{copied === `{secret:${s}}` ? 'copied' : `{secret:${s}}`}</button>)}
      <span class="muted small">Filters: <code>{'{depart_date|date:DD/MM/YYYY}'}</code> <code>{'{currency|lower}'}</code> <code>{'{x|default:1}'}</code> urlencode json trim int base64</span>
    </div>
  );
}

function authSecretNames(auth: any[]): string[] {
  const out: string[] = [];
  for (const a of auth) for (const k of ['secret', 'usernameSecret', 'passwordSecret', 'clientIdSecret', 'clientSecretSecret', 'keySecret']) if (a[k]) out.push(a[k]);
  return out;
}

const AUTH_TEMPLATES: Record<string, any> = {
  api_key: { type: 'api_key', in: 'header', name: 'X-Api-Key', secret: 'api_key' },
  bearer: { type: 'bearer', secret: 'access_token' },
  basic: { type: 'basic', usernameSecret: 'username', passwordSecret: 'password' },
  oauth2_cc: { type: 'oauth2_cc', tokenUrl: 'https://auth.example.com/oauth/token', clientIdSecret: 'client_id', clientSecretSecret: 'client_secret', clientAuth: 'body' },
  signature: { type: 'signature', mode: 'hmac', algorithm: 'sha256', keySecret: 'signing_key', stringToSign: '{request_method}\n{request_path}\n{timestamp}', encoding: 'hex', in: 'header', name: 'X-Signature' },
};

function AuthEditor({ auth, onChange, disabled }: { auth: any[]; onChange: (a: any[]) => void; disabled?: boolean }) {
  const set = (i: number, patch: any) => onChange(auth.map((a, j) => (j === i ? { ...a, ...patch } : a)));
  return (
    <div class="stack">
      {auth.map((a, i) => (
        <div class="sub-card">
          <div class="row between"><strong>{({ api_key: 'API key', bearer: 'Bearer token', basic: 'Basic auth', oauth2_cc: 'OAuth2 client credentials', signature: 'HMAC / signature' } as any)[a.type] || a.type}</strong>
            {!disabled && <button type="button" class="b ghost sm danger" onClick={() => onChange(auth.filter((_, j) => j !== i))}>Remove</button>}</div>
          <div class="grid g3">
            {a.type === 'api_key' && <>
              <Field label="Send in"><Select value={a.in} options={[['header', 'Header'], ['query', 'Query string']]} onChange={(v) => set(i, { in: v })} /></Field>
              <Field label={a.in === 'header' ? 'Header name' : 'Query parameter'}><Text value={a.name} onInput={(v) => set(i, { name: v })} mono /></Field>
              <Field label="Prefix (optional)" hint='e.g. "Token "'><Text value={a.prefix} onInput={(v) => set(i, { prefix: v || undefined })} mono /></Field>
              <Field label="Secret name"><Text value={a.secret} onInput={(v) => set(i, { secret: v })} mono /></Field>
            </>}
            {a.type === 'bearer' && <Field label="Secret name (token)"><Text value={a.secret} onInput={(v) => set(i, { secret: v })} mono /></Field>}
            {a.type === 'basic' && <>
              <Field label="Username secret"><Text value={a.usernameSecret} onInput={(v) => set(i, { usernameSecret: v })} mono /></Field>
              <Field label="Password secret"><Text value={a.passwordSecret} onInput={(v) => set(i, { passwordSecret: v })} mono /></Field>
            </>}
            {a.type === 'oauth2_cc' && <>
              <Field label="Token URL" wide hint="Tokens are cached until expiry and refreshed automatically (also on a 401)."><Text value={a.tokenUrl} onInput={(v) => set(i, { tokenUrl: v })} mono /></Field>
              <Field label="Client ID secret"><Text value={a.clientIdSecret} onInput={(v) => set(i, { clientIdSecret: v })} mono /></Field>
              <Field label="Client secret secret"><Text value={a.clientSecretSecret} onInput={(v) => set(i, { clientSecretSecret: v })} mono /></Field>
              <Field label="Client auth"><Select value={a.clientAuth} options={[['body', 'In form body'], ['basic', 'HTTP Basic header']]} onChange={(v) => set(i, { clientAuth: v })} /></Field>
              <Field label="Scope"><Text value={a.scope} onInput={(v) => set(i, { scope: v || undefined })} /></Field>
              <Field label="Audience"><Text value={a.audience} onInput={(v) => set(i, { audience: v || undefined })} /></Field>
            </>}
            {a.type === 'signature' && <>
              <Field label="Mode"><Select value={a.mode} options={[['hmac', 'HMAC (keyed)'], ['hash', 'Plain hash of string']]} onChange={(v) => set(i, { mode: v })} /></Field>
              <Field label="Algorithm"><Select value={a.algorithm} options={['sha256', 'sha512', 'sha1', 'md5']} onChange={(v) => set(i, { algorithm: v })} /></Field>
              <Field label="Encoding"><Select value={a.encoding} options={['hex', 'base64']} onChange={(v) => set(i, { encoding: v })} /></Field>
              {a.mode === 'hmac' && <Field label="Key secret"><Text value={a.keySecret} onInput={(v) => set(i, { keySecret: v || undefined })} mono /></Field>}
              <Field label="Send in"><Select value={a.in} options={[['header', 'Header'], ['query', 'Query string']]} onChange={(v) => set(i, { in: v })} /></Field>
              <Field label="Header / param name"><Text value={a.name} onInput={(v) => set(i, { name: v })} mono /></Field>
              <Field label="String to sign" wide hint="Template. Use {timestamp}, {nonce}, {request_method}, {request_path}, {request_body}, {secret:name}."><Area rows={3} value={a.stringToSign} onInput={(v) => set(i, { stringToSign: v })} /></Field>
            </>}
          </div>
        </div>
      ))}
      {!disabled && (
        <div class="row wrap">
          <span class="muted">Add:</span>
          {Object.keys(AUTH_TEMPLATES).map((t) => <button type="button" class="b ghost sm" onClick={() => onChange([...auth, clone(AUTH_TEMPLATES[t])])}>{({ api_key: 'API key', bearer: 'Bearer', basic: 'Basic', oauth2_cc: 'OAuth2 client credentials', signature: 'HMAC / signature' } as any)[t]}</button>)}
        </div>
      )}
      <p class="muted small">Custom headers go in Basics (all requests) or Request (search only); they can reference <code>{'{secret:name}'}</code>.</p>
    </div>
  );
}

function EndpointEditor({ ep, onChange, vars, secrets, withPaging = true, disabled }: { ep: any; onChange: (e: any) => void; vars: string[]; secrets: string[]; withPaging?: boolean; disabled?: boolean }) {
  const set = (patch: any) => onChange({ ...ep, ...patch });
  const pg = ep.pagination || { type: 'none', pageSize: 50, maxPages: 1, startPage: 1 };
  const pl = ep.polling || { enabled: false, searchIdPath: '$.search_id', method: 'GET', path: '/results', query: {}, intervalMs: 1500, maxAttempts: 6, accumulate: false };
  return (
    <div class="stack">
      <div class="grid g4">
        <Field label="Method"><Select value={ep.method} options={['GET', 'POST', 'PUT']} onChange={(v) => set({ method: v, bodyType: v === 'GET' ? 'none' : ep.bodyType })} /></Field>
        <Field label="Path" wide hint="Relative to the base URL; may use variables, e.g. /v1/flights/{origin}"><Text value={ep.path} onInput={(v) => set({ path: v })} mono /></Field>
        <Field label="Body type"><Select value={ep.bodyType} disabled={ep.method === 'GET'} options={[['none', 'None'], ['json', 'JSON'], ['form', 'Form (urlencoded)'], ['xml', 'XML / SOAP'], ['graphql', 'GraphQL']]} onChange={(v) => set({ bodyType: v })} /></Field>
      </div>
      <Field label="Query parameters"><KV value={ep.query} onChange={(v) => set({ query: v })} disabled={disabled} /></Field>
      <Field label="Request headers (this endpoint)"><KV value={ep.headers} onChange={(v) => set({ headers: v })} keyPh="Header-Name" disabled={disabled} /></Field>
      {ep.bodyType === 'graphql' && <>
        <Field label="GraphQL query document" wide><Area rows={8} value={ep.graphqlQuery} onInput={(v) => set({ graphqlQuery: v })} placeholder={'query Search($from: String!) { flights(from: $from) { price } }'} /></Field>
        <Field label="Variables (JSON template)" wide hint='e.g. {"from": "{origin}", "date": "{depart_date}"}'><Area rows={4} value={ep.body} onInput={(v) => set({ body: v || undefined })} /></Field>
      </>}
      {ep.bodyType !== 'none' && ep.bodyType !== 'graphql' && (
        <Field label={`Body template (${ep.bodyType})`} wide hint={ep.bodyType === 'json' ? 'Placeholders are JSON-escaped inside strings; outside strings use {adults} for numbers.' : ep.bodyType === 'xml' ? 'Values are XML-escaped automatically.' : 'key={value}&key2={value2}'}>
          <Area rows={10} value={ep.body} onInput={(v) => set({ body: v || undefined })} />
        </Field>
      )}
      <VarChips vars={vars} secrets={secrets} />
      {withPaging && (
        <div class="grid g2">
          <fieldset>
            <legend>Pagination</legend>
            <div class="grid g2">
              <Field label="Type"><Select value={pg.type} options={[['none', 'None'], ['page', 'Page number {page}'], ['offset', 'Offset {offset}'], ['cursor', 'Cursor {cursor}']]} onChange={(v) => set({ pagination: { ...pg, type: v } })} /></Field>
              <Field label="Page size {page_size}"><Num value={pg.pageSize} min={1} max={500} onInput={(v) => set({ pagination: { ...pg, pageSize: v } })} /></Field>
              <Field label="Max pages"><Num value={pg.maxPages} min={1} max={10} onInput={(v) => set({ pagination: { ...pg, maxPages: v } })} /></Field>
              <Field label="First page"><Select value={String(pg.startPage)} options={['1', '0']} onChange={(v) => set({ pagination: { ...pg, startPage: Number(v) } })} /></Field>
              {pg.type === 'cursor' && <Field label="Next cursor path" wide><Text value={pg.cursorPath} onInput={(v) => set({ pagination: { ...pg, cursorPath: v || undefined } })} mono placeholder="$.meta.next" /></Field>}
            </div>
            <p class="muted small">Put <code>{'{page}'}</code>, <code>{'{offset}'}</code>, <code>{'{page_size}'}</code> or <code>{'{cursor}'}</code> in a query parameter or the body. Paging stops when a page returns fewer items than the page size.</p>
          </fieldset>
          <fieldset>
            <legend>Async search (polling)</legend>
            <Toggle checked={pl.enabled} onChange={(v) => set({ polling: { ...pl, enabled: v } })} label="The first call returns a search ID; poll for results" />
            {pl.enabled && (
              <div class="grid g2">
                <Field label="Search ID path"><Text value={pl.searchIdPath} onInput={(v) => set({ polling: { ...pl, searchIdPath: v } })} mono /></Field>
                <Field label="Poll method"><Select value={pl.method} options={['GET', 'POST']} onChange={(v) => set({ polling: { ...pl, method: v } })} /></Field>
                <Field label="Poll path" wide hint="Use {search_id}"><Text value={pl.path} onInput={(v) => set({ polling: { ...pl, path: v } })} mono /></Field>
                <Field label="Poll query" wide><KV value={pl.query} onChange={(v) => set({ polling: { ...pl, query: v } })} /></Field>
                <Field label="Interval ms"><Num value={pl.intervalMs} min={250} max={10000} onInput={(v) => set({ polling: { ...pl, intervalMs: v } })} /></Field>
                <Field label="Max attempts"><Num value={pl.maxAttempts} min={1} max={20} onInput={(v) => set({ polling: { ...pl, maxAttempts: v } })} /></Field>
                <Field label="Completion path"><Text value={pl.completePath} onInput={(v) => set({ polling: { ...pl, completePath: v || undefined } })} mono placeholder="$.status" /></Field>
                <Field label="Completion value"><Text value={pl.completeValue} onInput={(v) => set({ polling: { ...pl, completeValue: v || undefined } })} mono placeholder="complete" /></Field>
                <Toggle checked={pl.accumulate} onChange={(v) => set({ polling: { ...pl, accumulate: v } })} label="Collect results from every poll" />
              </div>
            )}
          </fieldset>
        </div>
      )}
    </div>
  );
}

function Mapper({ def, setDef, meta, activeField, setActiveField, sampleValues }: { def: any; setDef: (fn: (d: any) => void) => void; meta: any; activeField: string; setActiveField: (k: string) => void; sampleValues: Record<string, unknown> }) {
  const fields = meta.fields.filter((f: any) => (f.categories === 'all' || f.categories.includes(def.category)));
  const m = def.mapping;
  const setField = (k: string, patch: any) => setDef((d) => {
    const cur = { ...(d.mapping.fields[k] || {}), ...patch };
    for (const key of Object.keys(cur)) if (cur[key] === undefined || cur[key] === '' || (Array.isArray(cur[key]) && !cur[key].length)) delete cur[key];
    if (Object.keys(cur).length) d.mapping.fields[k] = cur; else delete d.mapping.fields[k];
  });
  const isXml = m.format === 'xml';
  return (
    <div class="stack">
      <div class="grid g3">
        <Field label="Response format"><Select value={m.format} options={[['auto', 'Auto-detect'], ['json', 'JSON (JSONPath)'], ['xml', 'XML (XPath)']]} onChange={(v) => setDef((d) => { d.mapping.format = v; })} /></Field>
        <Field label="Results list path" hint={isXml ? 'XPath, e.g. //Hotel' : 'JSONPath, e.g. $.data.flights'}><Text value={m.itemsPath} onInput={(v) => setDef((d) => { d.mapping.itemsPath = v; })} mono /></Field>
        <Field label="Error message path (optional)"><Text value={m.errorPath} onInput={(v) => setDef((d) => { d.mapping.errorPath = v || undefined; })} mono placeholder={isXml ? '//Error/@message' : '$.error.message'} /></Field>
      </div>
      {isXml && <Field label="XML namespaces (prefix → URI)"><KV value={m.namespaces || {}} onChange={(v) => setDef((d) => { d.mapping.namespaces = Object.keys(v).length ? v : undefined; })} keyPh="prefix" valPh="http://…" /></Field>}
      <p class="muted small">Paths are relative to one result item. Start with <code>$$</code> (JSON) or <code>/</code> (XPath) to read a value outside the item, e.g. a currency set once per response. To read details kept in a separate list, put an item value in <code>{'{{…}}'}</code> inside a <code>$$</code> path, e.g. <code>{'$$.hotels[?(@.id == {{hotelId}})].name'}</code>. Use the <code>min</code> transform to take the cheapest of several prices. Transforms run in order (comma-separated): {meta.transforms.join(', ')}.</p>
      <div class="map-table" role="table">
        <div class="map-row head" role="row"><span>GraceLink field</span><span>Path</span><span></span><span>Transforms</span><span>Default</span><span>Sample value</span></div>
        {fields.map((f: any) => {
          const fm = m.fields[f.key] || {};
          const sv = sampleValues[f.key];
          return (
            <div class={'map-row' + (activeField === f.key ? ' active' : '')} role="row">
              <span><strong>{f.label}</strong>{f.required && <span class="req" title="required"> *</span>}<br /><code class="muted small">{f.key}</code></span>
              <input class="mono" value={fm.path ?? ''} placeholder={f.key === 'price' ? (isXml ? 'Price/@amount' : '$.price.total') : ''} onInput={(e) => setField(f.key, { path: (e.target as HTMLInputElement).value })} onFocus={() => setActiveField(f.key)} />
              <button type="button" class={'b sm ' + (activeField === f.key ? 'primary' : 'ghost')} title="Pick this field from the response tree" aria-pressed={activeField === f.key} onClick={() => setActiveField(activeField === f.key ? '' : f.key)}>◎</button>
              <input class="mono" list="gl-transforms" value={(fm.transforms || []).join(', ')} placeholder={f.type === 'number' || f.type === 'integer' ? 'e.g. number' : ''} onChange={(e) => setField(f.key, { transforms: fromCsv((e.target as HTMLInputElement).value) })} />
              <input class="mono" value={fm.default ?? ''} placeholder={f.key === 'currency' ? 'USD' : ''} onInput={(e) => setField(f.key, { default: (e.target as HTMLInputElement).value })} />
              <span class={'sample ' + (sv === undefined ? 'muted' : '')} title={sv === undefined ? '' : String(sv)}>{sv === undefined ? '—' : String(sv).slice(0, 60)}</span>
            </div>
          );
        })}
      </div>
      <datalist id="gl-transforms">{meta.transforms.map((t: string) => <option value={t} />)}</datalist>
      <details>
        <summary>Advanced: value templates</summary>
        <p class="muted small">A template builds a field from several item values, e.g. title = <code>{'{$.airline} {$.number}'}</code>. Templates win over paths.</p>
        {fields.map((f: any) => (
          <div class="row"><code class="w140">{f.key}</code><input class="mono grow" value={m.fields[f.key]?.template ?? ''} onInput={(e) => setField(f.key, { template: (e.target as HTMLInputElement).value })} /></div>
        ))}
      </details>
    </div>
  );
}

function Versions({ id, user, onRolledBack }: { id: string; user: User; onRolledBack: () => void }) {
  const [rows, setRows] = useState<any[] | null>(null);
  const a = useAsync<void>();
  const load = () => a.run(async () => setRows((await get(`/connectors/${id}/versions`)).versions));
  useEffect(() => { load(); }, [id]);
  return (
    <div class="stack">
      <ErrorBox error={a.error} />
      <div class="row"><button class="b ghost" onClick={() => a.run(async () => download(`connector-${id}.json`, await get(`/connectors/${id}/export`)))}>Export current version as JSON</button></div>
      {rows && (
        <table class="t">
          <thead><tr><th>Version</th><th>Saved</th><th>By</th><th>Note</th><th></th></tr></thead>
          <tbody>
            {rows.map((v, i) => (
              <tr>
                <td>v{v.version} {i === 0 && <Badge tone="info">current</Badge>}</td>
                <td>{fmtDate(v.created_at)}</td>
                <td>{v.email || '—'}</td>
                <td>{v.note || ''}</td>
                <td class="actions">
                  <button class="b ghost sm" onClick={() => download(`connector-${id}-v${v.version}.json`, { format: 'gracelink-connector', formatVersion: 1, definition: v.definition })}>JSON</button>
                  {i > 0 && can(user, 'manager') && <button class="b ghost sm" disabled={a.busy} onClick={() => confirm(`Restore v${v.version}? This saves it as a new version.`) && a.run(async () => { await post(`/connectors/${id}/rollback`, { version: v.version }); await load(); onRolledBack(); })}>Roll back to this</button>}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </div>
  );
}

export default function ConnectorEditor({ id, user, tab }: { id: string; user: User; tab?: string }) {
  // 'new-hotels', 'new-tours' … open the wizard on that category (from Partner APIs and Hotel APIs)
  const isNew = id === 'new' || id.startsWith('new-');
  const startCategory = id.startsWith('new-') ? id.slice(4) : 'flights';
  const step: Step = (STEPS.find(([k]) => k === tab)?.[0] ?? 'basics') as Step;
  const go = (s: Step) => { location.hash = `#/connectors/${id}/${s}`; };
  const manager = can(user, 'manager');
  const [meta, setMeta] = useState<any>(null);
  const [conn, setConn] = useState<any>(null);
  const [def, setDefState] = useState<any>(null);
  const [dirty, setDirty] = useState(false);
  const [note, setNote] = useState('');
  const [secretVals, setSecretVals] = useState<Record<string, string>>({});
  const [newSecret, setNewSecret] = useState('');
  const [sample, setSample] = useState<SampleQuery>(defaultSample(startCategory));
  const [result, setResult] = useState<any>(null);
  const [activeField, setActiveField] = useState('');
  const load = useAsync<void>();
  const save = useAsync<void>();
  const test = useAsync<void>();
  const misc = useAsync<void>();

  const reload = () => load.run(async () => {
    const m = meta || (await get('/meta'));
    setMeta(m);
    if (isNew) { if (!def) setDefState(clone(startCategory === 'hotels' ? m.blankHotels : { ...m.blank, category: m.categories.includes(startCategory) ? startCategory : 'flights' })); return; }
    const r = await get(`/connectors/${id}`);
    setConn(r.connector);
    setDefState(clone(r.connector.definition));
    setDirty(false);
    setSample(defaultSample(r.connector.category));
  });
  useEffect(() => { reload(); }, [id]);
  useEffect(() => {
    if (!dirty) return;
    const h = (e: BeforeUnloadEvent) => { e.preventDefault(); };
    window.addEventListener('beforeunload', h);
    return () => window.removeEventListener('beforeunload', h);
  }, [dirty]);

  const setDef = (fn: (d: any) => void) => setDefState((cur: any) => { const n = clone(cur); fn(n); return n; });
  const touch = (fn: (d: any) => void) => { setDef(fn); setDirty(true); };

  // client-side remap of the last raw JSON response so mapping edits show instantly
  const live = useMemo(() => {
    if (!result?.previews?.length || !def) return null;
    if (result.previews.some((p: any) => p.format !== 'json') || def.mapping.format === 'xml') return null;
    try {
      const offers: any[] = []; const warnings: string[] = [];
      for (const p of result.previews) { const r = mapResponse({ format: 'json', root: p.data, preview: p.data }, def.mapping); offers.push(...r.offers); warnings.push(...r.warnings); }
      return { offers, warnings };
    } catch (e) { return { offers: [], warnings: [(e as Error).message] }; }
  }, [result, def?.mapping]);

  if (load.error && !def) return <ErrorBox error={load.error} />;
  if (!meta || !def || (!isNew && !conn)) return <p class="muted">Loading…</p>;
  if (conn?.kind === 'builtin' && conn.builtin === 'duffel') return <DuffelForm conn={conn} meta={meta} user={user} onSaved={reload} />;
  if (conn?.kind === 'builtin' && conn.builtin === 'viator') return <ViatorForm key={conn.id} conn={conn} user={user} onSaved={reload} />;
  if (conn?.kind === 'builtin' && (conn.builtin === 'liteapi_flights' || conn.builtin === 'liteapi_hotels')) return <LiteApiForm key={conn.id} conn={conn} meta={meta} user={user} onSaved={reload} />;

  const vars: string[] = meta.variables;
  const secrets: string[] = def.secrets || [];
  const hints: Record<string, any> = Object.fromEntries((conn?.secrets || []).map((s: any) => [s.name, s]));
  const savedSecrets: string[] = conn?.definition?.secrets || [];

  const doSave = () => save.run(async () => {
    const definition = clone(def);
    definition.secrets = [...new Set([...(definition.secrets || []), ...authSecretNames(definition.auth || [])])];
    if (isNew) {
      const r = await post('/connectors', { kind: 'generic', definition, note: note || 'created' });
      setDirty(false);
      location.hash = `#/connectors/${r.connector.id}/auth`;
      return;
    }
    const r = await put(`/connectors/${id}`, { definition, baseVersion: conn.version, note: note || undefined });
    setConn({ ...conn, ...r.connector });
    setDefState(clone(r.connector.definition));
    setDirty(false); setNote('');
  });

  const runTest = (mode: 'search' | 'health' = 'search') => test.run(async () => {
    const definition = clone(def);
    definition.secrets = [...new Set([...(definition.secrets || []), ...authSecretNames(definition.auth || [])])];
    setResult(await post('/connectors/test', { connectorId: isNew ? undefined : id, kind: 'generic', definition, query: sampleToQuery(sample, def.category), secretOverrides: secretVals, mode }));
  });

  const onPick = (path: string, _v: unknown, isArray: boolean) => {
    const xml = def.mapping.format === 'xml' || result?.previews?.[0]?.format === 'xml';
    if (isArray) { touch((d) => { d.mapping.itemsPath = xml ? xmlItemsPath(path) : jsonItemsPath(path); if (xml) d.mapping.format = 'xml'; }); return; }
    if (!activeField) { alert('Choose a GraceLink field first: click ◎ next to it in the mapping table.'); return; }
    const p = xml ? xmlFieldPath(def.mapping.itemsPath, path) : jsonFieldPath(def.mapping.itemsPath, path);
    touch((d) => { d.mapping.fields[activeField] = { ...(d.mapping.fields[activeField] || {}), path: p }; });
    const fields = meta.fields.filter((f: any) => (f.categories === 'all' || f.categories.includes(def.category))).map((f: any) => f.key);
    const next = fields.slice(fields.indexOf(activeField) + 1).find((k: string) => !def.mapping.fields[k]);
    setActiveField(next || '');
  };

  const firstOffer = (live?.offers?.[0] ?? result?.offers?.[0] ?? {}) as Record<string, unknown>;
  const disabled = !manager;

  return (
    <div class="editor">
      <header class="ph">
        <div>
          {def.category === 'hotels' ? <a href="#/hotels" class="muted small">← Hotel APIs</a> : <a href="#/connectors" class="muted small">← Connectors</a>}
          <h1>{isNew ? (startCategory === 'hotels' ? 'New hotel API' : 'New connector') : def.name}</h1>
          {!isNew && <div class="row wrap small"><HealthBadge status={conn.health.status} /><span class="muted">{conn.health.message}</span><span class="muted">v{conn.version}</span>{conn.enabled ? <Badge tone="ok">enabled</Badge> : <Badge>disabled</Badge>}</div>}
        </div>
        {!isNew && manager && (
          <div class="row">
            <Toggle checked={conn.enabled} label={conn.enabled ? 'Enabled' : 'Disabled'} disabled={misc.busy || dirty} onChange={(v) => misc.run(async () => { await post(`/connectors/${id}/enabled`, { enabled: v }); setConn({ ...conn, enabled: v }); })} />
            <button class="b ghost sm" disabled={misc.busy} onClick={() => misc.run(async () => { await post(`/connectors/${id}/health`); await reload(); })}>Health check</button>
          </div>
        )}
      </header>
      <ErrorBox error={misc.error} />
      <nav class="steps" aria-label="Wizard steps">
        {STEPS.filter(([k]) => !(isNew && k === 'versions')).map(([k, label]) => <a href={`#/connectors/${id}/${k}`} class={step === k ? 'on' : ''} aria-current={step === k ? 'step' : undefined}>{label}</a>)}
      </nav>

      <div class="card">
        {step === 'basics' && (
          <div class="stack">
            <div class="grid g3">
              <Field label="Name"><Text value={def.name} onInput={(v) => touch((d) => { d.name = v; })} /></Field>
              <Field label="Category"><Select value={def.category} options={meta.categories} onChange={(v) => { touch((d) => { d.category = v; }); setSample(defaultSample(v)); }} /></Field>
              <Field label="Protocol"><Select value={def.protocol} options={[['rest', 'REST (JSON or XML)'], ['graphql', 'GraphQL'], ['soap', 'SOAP / XML']]} onChange={(v) => touch((d) => {
                d.protocol = v;
                if (v === 'graphql') { d.search.method = 'POST'; d.search.bodyType = 'graphql'; d.mapping.format = 'json'; }
                if (v === 'soap') { d.search.method = 'POST'; d.search.bodyType = 'xml'; d.mapping.format = 'xml'; d.search.body ||= '<?xml version="1.0" encoding="UTF-8"?>\n<soap:Envelope xmlns:soap="http://schemas.xmlsoap.org/soap/envelope/">\n  <soap:Body>\n    <Search><From>{origin}</From><To>{destination}</To><Date>{depart_date}</Date></Search>\n  </soap:Body>\n</soap:Envelope>'; d.search.headers = { 'Content-Type': 'text/xml; charset=utf-8', ...d.search.headers }; }
              })} /></Field>
              <Field label="Environment" hint="Which base URL is used for searches"><Select value={def.environment} options={[['sandbox', 'Sandbox'], ['live', 'Live']]} onChange={(v) => touch((d) => { d.environment = v; })} /></Field>
              <Field label="Sandbox base URL"><Text value={def.baseUrls.sandbox} onInput={(v) => touch((d) => { d.baseUrls.sandbox = v || undefined; })} mono placeholder="https://sandbox.partner.com/api" /></Field>
              <Field label="Live base URL"><Text value={def.baseUrls.live} onInput={(v) => touch((d) => { d.baseUrls.live = v || undefined; })} mono placeholder="https://api.partner.com" /></Field>
            </div>
            <Field label="Description (internal)" wide><Area mono={false} rows={2} value={def.description} onInput={(v) => touch((d) => { d.description = v || undefined; })} /></Field>
            <Field label="Headers sent with every request" hint="e.g. Accept: application/json, or X-Partner: {secret:partner_id}"><KV value={def.headers} onChange={(v) => touch((d) => { d.headers = v; })} keyPh="Header-Name" disabled={disabled} /></Field>
            <p class="muted small">Base URLs must be public HTTPS hosts. Private, loopback and internal addresses are blocked, and redirects are re-checked.</p>
          </div>
        )}

        {step === 'auth' && (
          <div class="stack">
            <AuthEditor auth={def.auth} onChange={(a) => touch((d) => { d.auth = a; d.secrets = [...new Set([...(d.secrets || []), ...authSecretNames(a)])]; })} disabled={disabled} />
            <h3>Secrets</h3>
            <p class="muted small">Values are encrypted at rest (AES-256-GCM), shown masked after saving and never sent to the browser. They can only be saved once the connector itself is saved. Values typed here are also used for "Test request" without being stored.</p>
            <table class="t">
              <thead><tr><th>Name</th><th>Stored</th><th>New value</th><th></th></tr></thead>
              <tbody>
                {secrets.map((s) => (
                  <tr>
                    <td><code>{s}</code></td>
                    <td>{hints[s] ? <span title={`updated ${fmtDate(hints[s].updated_at)}`}>{hints[s].hint}</span> : <span class="muted">not set</span>}</td>
                    <td><input type="password" autocomplete="new-password" value={secretVals[s] || ''} disabled={disabled} onInput={(e) => setSecretVals({ ...secretVals, [s]: (e.target as HTMLInputElement).value })} /></td>
                    <td class="actions">
                      {manager && <button class="b ghost sm" disabled={!secretVals[s] || isNew || !savedSecrets.includes(s) || misc.busy} title={isNew || !savedSecrets.includes(s) ? 'Save the connector first' : ''}
                        onClick={() => misc.run(async () => { const r = await put(`/connectors/${id}/secrets/${s}`, { value: secretVals[s] }); setConn({ ...conn, secrets: r.secrets }); const n = { ...secretVals }; delete n[s]; setSecretVals(n); })}>Save secret</button>}
                      {manager && hints[s] && <button class="b ghost sm danger" onClick={() => confirm(`Delete stored value of ${s}?`) && misc.run(async () => { const r = await del(`/connectors/${id}/secrets/${s}`); setConn({ ...conn, secrets: r.secrets }); })}>Delete</button>}
                      {manager && !authSecretNames(def.auth).includes(s) && <button class="b ghost sm" onClick={() => touch((d) => { d.secrets = d.secrets.filter((x: string) => x !== s); })}>Remove name</button>}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            {manager && (
              <div class="row">
                <input class="mono" placeholder="extra_secret_name" value={newSecret} onInput={(e) => setNewSecret((e.target as HTMLInputElement).value.toLowerCase())} />
                <button class="b ghost sm" disabled={!/^[a-z][a-z0-9_]{0,39}$/.test(newSecret)} onClick={() => { touch((d) => { d.secrets = [...new Set([...(d.secrets || []), newSecret])]; }); setNewSecret(''); }}>Add secret name</button>
                <span class="muted small">for use as <code>{'{secret:name}'}</code> in headers, bodies or signatures</span>
              </div>
            )}
          </div>
        )}

        {step === 'request' && (
          <div class="stack">
            <h3>Search endpoint</h3>
            <EndpointEditor ep={def.search} onChange={(e) => touch((d) => { d.search = e; })} vars={vars} secrets={secrets} disabled={disabled} />
            <Field label="Multi-city"><Select value={def.multiCity} options={[['per_leg', 'Search each leg as a one-way search'], ['unsupported', 'Not supported (skip this connector)']]} onChange={(v) => touch((d) => { d.multiCity = v; })} /></Field>
            <h3>Health check endpoint (optional)</h3>
            <Toggle checked={!!def.health} onChange={(v) => touch((d) => { d.health = v ? { method: 'GET', path: '/', query: {}, headers: {}, bodyType: 'none', pagination: { type: 'none', pageSize: 50, maxPages: 1, startPage: 1 }, polling: { enabled: false } } : undefined; })} label="Use a dedicated lightweight endpoint (otherwise a sample search is run)" />
            {def.health && <EndpointEditor ep={def.health} onChange={(e) => touch((d) => { d.health = e; })} vars={vars} secrets={secrets} withPaging={false} disabled={disabled} />}
          </div>
        )}

        {step === 'mapping' && (
          <div class="stack">
            <h3>Sample search</h3>
            <SampleForm value={sample} onChange={setSample} category={def.category} />
            <div class="row">
              <button class="b primary" disabled={test.busy || !manager} onClick={() => runTest('search')}>{test.busy ? 'Requesting…' : 'Test request'}</button>
              <button class="b ghost" disabled={test.busy || !manager} onClick={() => runTest('health')}>Test health check</button>
              <span class="muted small">Uses the unsaved draft and saved secrets (or the values typed in step 2).</span>
            </div>
            <ErrorBox error={test.error} />
            <TestResult result={result} onPick={manager ? onPick : undefined} category={def.category} mappedOffers={live?.offers}
              liveNote={live ? `Updated live from the raw response as you edit the mapping (${live.offers.length} items). Run the test again to re-request.` : undefined} />
            {live && live.warnings.length > 0 && <details class="warn-box"><summary>{live.warnings.length} warnings in the live preview</summary><ul>{live.warnings.slice(0, 20).map((w) => <li>{w}</li>)}</ul></details>}
            <h3>Response mapping</h3>
            <Mapper def={def} setDef={touch} meta={meta} activeField={activeField} setActiveField={setActiveField} sampleValues={firstOffer} />
          </div>
        )}

        {step === 'deeplink' && (
          <div class="stack">
            <Field label="Deep link URL template" wide hint="Must contain {sub_id} so each click can be matched to commission. {deeplink} is the mapped deep-link field (a full URL or a path).">
              <Area rows={3} value={def.deeplink.template} onInput={(v) => touch((d) => { d.deeplink.template = v; })} />
            </Field>
            <Toggle checked={!!def.deeplink.fixedLinks} disabled={disabled} onChange={(v) => touch((d) => { d.deeplink.fixedLinks = v; if (v) d.deeplink.template = '{deeplink}'; })} label="This partner's links must not be changed (no sub-ID; bookings show only in the partner's own reports)" />
            <VarChips vars={meta.deeplinkVariables} />
            <div class="grid g3">
              <Field label="Affiliate marker {marker}"><Text value={def.deeplink.marker} onInput={(v) => touch((d) => { d.deeplink.marker = v || undefined; })} mono /></Field>
              <Field label="Affiliate ID {affiliate_id}"><Text value={def.deeplink.affiliateId} onInput={(v) => touch((d) => { d.deeplink.affiliateId = v || undefined; })} mono /></Field>
              <Field label="Allowed redirect hosts" hint="Comma-separated. Clicks to any other host are refused (open-redirect protection). Defaults to the template's host."><Text value={csv(def.deeplink.allowedHosts)} onInput={(v) => touch((d) => { d.deeplink.allowedHosts = fromCsv(v); })} mono /></Field>
            </div>
            <Field label="Extra affiliate parameters (usable as {name})"><KV value={def.deeplink.params} onChange={(v) => touch((d) => { d.deeplink.params = v; })} keyPh="param_name" valPh="value" disabled={disabled} /></Field>
            <p class="muted small">The sub-ID is generated per click (<code>{'{sub_id}'}</code>) and logged with the search, route, price and connector. Use the partner's tracking parameter for it (often called label, subid, clickref or sub_id).</p>
            {result?.sampleDeepLink && <p>Last test produced: <code class="break">{result.sampleDeepLink}</code></p>}
          </div>
        )}

        {step === 'limits' && (
          <div class="stack">
            <div class="grid g4">
              <Field label="Rate limit: requests"><Num value={def.limits.rateLimit.requests} min={1} onInput={(v) => touch((d) => { d.limits.rateLimit.requests = v; })} /></Field>
              <Field label="per seconds"><Num value={def.limits.rateLimit.perSeconds} min={1} onInput={(v) => touch((d) => { d.limits.rateLimit.perSeconds = v; })} /></Field>
              <Field label="Timeout ms" hint="Slower calls are skipped, the page still loads"><Num value={def.limits.timeoutMs} min={500} max={30000} onInput={(v) => touch((d) => { d.limits.timeoutMs = v; })} /></Field>
              <Field label="Retries"><Num value={def.limits.retries} min={0} max={3} onInput={(v) => touch((d) => { d.limits.retries = v; })} /></Field>
              <Field label="Cache seconds"><Num value={def.limits.cacheSeconds} min={0} max={86400} onInput={(v) => touch((d) => { d.limits.cacheSeconds = v; })} /></Field>
              <Field label="Priority (0–100)" hint="Higher wins ties and duplicate merges"><Num value={def.limits.priority} min={0} max={100} onInput={(v) => touch((d) => { d.limits.priority = v; })} /></Field>
              <Field label="Max response bytes"><Num value={def.limits.maxResponseBytes} min={10000} max={10000000} onInput={(v) => touch((d) => { d.limits.maxResponseBytes = v; })} /></Field>
            </div>
            <div class="grid g2">
              <Field label="Serves traveller countries" hint="ISO codes, comma-separated. Empty = all."><Text value={csv(def.limits.countries)} onInput={(v) => touch((d) => { d.limits.countries = fromCsv(v.toUpperCase()); })} mono placeholder="SA, AE, GB" /></Field>
              <Field label="Currencies" hint="Empty = all. Otherwise the first is requested when the traveller's isn't served."><Text value={csv(def.limits.currencies)} onInput={(v) => touch((d) => { d.limits.currencies = fromCsv(v.toUpperCase()); })} mono placeholder="SAR, USD" /></Field>
            </div>
            <PostbackEditor value={def.postback} onChange={(p) => touch((d) => { d.postback = p; })} conn={conn} manager={manager} onRotated={reload} disabled={disabled} />
          </div>
        )}

        {step === 'versions' && !isNew && <Versions id={id} user={user} onRolledBack={reload} />}
      </div>

      {manager && step !== 'versions' && (
        <div class="savebar">
          <ErrorBox error={save.error} />
          <div class="row">
            <span class={dirty ? 'dirty' : 'muted'}>{dirty ? 'Unsaved changes' : isNew ? 'Not saved yet' : `Saved · v${conn.version}`}</span>
            <input placeholder="Change note (optional)" value={note} onInput={(e) => setNote((e.target as HTMLInputElement).value)} maxLength={200} />
            {(() => { const i = STEPS.findIndex(([k]) => k === step); const nxt = STEPS[i + 1]; return nxt && nxt[0] !== 'versions' ? <button class="b ghost" onClick={() => go(nxt[0])}>Next: {nxt[1].replace(/^\d · /, '')} →</button> : null; })()}
            <button class="b primary" disabled={save.busy || (!dirty && !isNew)} onClick={doSave}>{save.busy ? 'Saving…' : isNew ? 'Create connector' : 'Save new version'}</button>
          </div>
        </div>
      )}
    </div>
  );
}

export function PostbackEditor({ value, onChange, conn, manager, onRotated, disabled }: { value: any; onChange: (v: any) => void; conn: any; manager: boolean; onRotated: () => void; disabled?: boolean }) {
  const a = useAsync<void>();
  const p = value.params;
  const setP = (k: string, v: string) => onChange({ ...value, params: { ...p, [k]: v } });
  const example = conn?.postbackUrl ? `${conn.postbackUrl}?${p.subId}={sub_id}&${p.orderId}={order_id}&${p.amount}={amount}&${p.commission}={commission}&${p.currency}={currency}&${p.status}={status}` : '';
  return (
    <fieldset>
      <legend>Conversion postback</legend>
      <Toggle checked={value.enabled} onChange={(v) => onChange({ ...value, enabled: v })} label="Accept commission postbacks from this partner" disabled={disabled} />
      {value.enabled && (
        <div class="stack">
          {conn?.postbackUrl ? (
            <>
              <Field label="Postback URL (give this to the partner)" wide hint="GET or POST (form or JSON). The token in the URL authenticates the partner; rotate it if it leaks.">
                <div class="row"><input class="mono grow" readOnly value={conn.postbackUrl} onFocus={(e) => (e.target as HTMLInputElement).select()} />
                  {manager && <button type="button" class="b ghost sm" disabled={a.busy} onClick={() => confirm('Rotate the token? The old URL stops working immediately.') && a.run(async () => { await post(`/connectors/${conn.id}/postback-token`); onRotated(); })}>Rotate token</button>}</div>
              </Field>
              <p class="small muted">Example with the parameter names below: <code class="break">{example}</code></p>
            </>
          ) : <p class="muted small">The postback URL appears after the connector is saved.</p>}
          <ErrorBox error={a.error} />
          <div class="grid g3">
            {[['subId', 'Sub-ID parameter'], ['orderId', 'Order / booking ID'], ['amount', 'Booking amount'], ['commission', 'Commission'], ['currency', 'Currency'], ['status', 'Status']].map(([k, l]) => (
              <Field label={l}><Text value={p[k]} onInput={(v) => setP(k, v)} mono /></Field>
            ))}
          </div>
          <Field label="Status mapping (partner value → pending / confirmed / cancelled)"><KV value={value.statusMap} onChange={(v) => onChange({ ...value, statusMap: v })} keyPh="paid" valPh="confirmed" disabled={disabled} /></Field>
        </div>
      )}
    </fieldset>
  );
}
