/** CMS: banners, deals, popular routes, SEO landing pages, destinations, contacts, widgets, translations, SEO defaults. */
import { useEffect, useState } from 'preact/hooks';
import { can, get, post, put, type User } from './api';
import PartnerWidgets from './PartnerWidgets';
import { Area, ErrorBox, Field, Num, Select, Text, Toggle, useAsync } from './ui';

export type FType = 'text' | 'iata' | 'loc' | 'locarea' | 'num' | 'bool' | 'list' | 'codes' | 'select' | 'url' | 'items' | 'date' | 'time';
export interface FDef { k: string; label: string; t: FType; options?: (string | [string, string])[]; hint?: string; sub?: FDef[]; blank?: any }

const loc = { en: '', ar: '' };
const SCHEMAS: Record<string, { title: string; help: string; list: boolean; fields: FDef[]; blank?: () => any }> = {
  banners: { title: 'Homepage banners', help: 'The first active banner sets the hero headline and subtitle (English and Arabic).', list: true,
    fields: [{ k: 'id', label: 'ID', t: 'text' }, { k: 'title', label: 'Title', t: 'loc' }, { k: 'subtitle', label: 'Subtitle', t: 'locarea' }, { k: 'image', label: 'Image URL (optional)', t: 'url' }, { k: 'link', label: 'Link (optional)', t: 'url' }, { k: 'active', label: 'Active', t: 'bool' }],
    blank: () => ({ id: 'b' + Date.now().toString(36), title: { ...loc }, subtitle: { ...loc }, image: '', link: '', active: true }) },
  deals: { title: 'Deals', help: 'Shown on the homepage.', list: true,
    fields: [{ k: 'id', label: 'ID', t: 'text' }, { k: 'origin', label: 'From (IATA)', t: 'iata' }, { k: 'destination', label: 'To (IATA)', t: 'iata' }, { k: 'title', label: 'Title', t: 'loc' }, { k: 'fromPrice', label: 'From price', t: 'num' }, { k: 'currency', label: 'Currency', t: 'iata' }, { k: 'image', label: 'Image URL', t: 'url' }, { k: 'active', label: 'Active', t: 'bool' }],
    blank: () => ({ id: 'd' + Date.now().toString(36), origin: 'RUH', destination: 'DXB', title: { ...loc }, fromPrice: null, currency: 'SAR', image: '', active: true }) },
  popular_routes: { title: 'Popular routes', help: 'Each route gets a pre-rendered SEO page (/flights/ruh-lhr/) and appears in the sitemap.', list: true,
    fields: [{ k: 'origin', label: 'From (IATA)', t: 'iata' }, { k: 'destination', label: 'To (IATA)', t: 'iata' }], blank: () => ({ origin: 'RUH', destination: '' }) },
  landing_pages: { title: 'SEO landing pages', help: 'Custom title, description and copy for a route page. Routes listed here are pre-rendered even if they are not in Popular routes.', list: true,
    fields: [{ k: 'origin', label: 'From (IATA)', t: 'iata' }, { k: 'destination', label: 'To (IATA)', t: 'iata' }, { k: 'title', label: 'Page title', t: 'loc' }, { k: 'description', label: 'Meta description', t: 'locarea' }, { k: 'body', label: 'Body copy', t: 'locarea' }],
    blank: () => ({ origin: 'RUH', destination: '', title: { ...loc }, description: { ...loc }, body: { ...loc } }) },
  destinations: { title: 'Destination pages', help: 'Each destination gets a pre-rendered page (/destinations/lon/).', list: true,
    fields: [{ k: 'code', label: 'City code (IATA)', t: 'iata' }, { k: 'name', label: 'Name', t: 'loc' }, { k: 'country', label: 'Country (ISO-2)', t: 'text' }, { k: 'intro', label: 'Intro', t: 'locarea' }, { k: 'image', label: 'Image URL', t: 'url' }],
    blank: () => ({ code: '', name: { ...loc }, country: '', intro: { ...loc } }) },
  contacts: { title: 'Contact details', help: 'Shown in the footer and contact sections of every page.', list: false,
    fields: [{ k: 'brand', label: 'Brand name', t: 'text' }, { k: 'whatsapp', label: 'WhatsApp number', t: 'text' },
      { k: 'offices', label: 'Offices', t: 'items', blank: { id: '', name: { ...loc }, company: '', phones: [], email: '', address: '' },
        sub: [{ k: 'id', label: 'ID', t: 'text' }, { k: 'name', label: 'Office name', t: 'loc' }, { k: 'company', label: 'Company', t: 'text' }, { k: 'phones', label: 'Phones (comma-separated)', t: 'list' }, { k: 'email', label: 'Email', t: 'text' }, { k: 'address', label: 'Address', t: 'text' }] }] },
  widgets: { title: 'Official partners', help: 'Partner widgets and banners from Travelpayouts, passing by under the search box on the home page. This is the only place where the site uses Travelpayouts.', list: true, fields: [] },
  seo: { title: 'SEO defaults', help: 'Used where a page has no specific title or description.', list: false,
    fields: [{ k: 'siteName', label: 'Site name', t: 'text' }, { k: 'defaultTitle', label: 'Default title', t: 'loc' }, { k: 'defaultDescription', label: 'Default description', t: 'locarea' }] },
};

/** Comma-separated list; keeps the typed text so commas and spaces can be entered. */
function ListInput({ value, onChange, upper }: { value: string[] | undefined; onChange: (v: string[]) => void; upper?: boolean }) {
  const joined = (value || []).join(', ');
  const [raw, setRaw] = useState(joined);
  const parse = (x: string) => x.split(',').map((s) => (upper ? s.trim().toUpperCase() : s.trim())).filter(Boolean);
  useEffect(() => { if (parse(raw).join(', ') !== joined) setRaw(joined); }, [joined]);
  return <Text value={raw} mono={upper} onInput={(x) => { const v = upper ? x.toUpperCase() : x; setRaw(v); onChange(parse(v)); }} />;
}

export function FieldInput({ f, value, onChange }: { f: FDef; value: any; onChange: (v: any) => void }) {
  switch (f.t) {
    case 'loc':
    case 'locarea': {
      const v = value || { en: '', ar: '' };
      const El = f.t === 'loc' ? (p: any) => <Text {...p} /> : (p: any) => <Area rows={3} mono={false} {...p} />;
      return (
        <div class="loc">
          <label><span class="tag">EN</span>{El({ value: v.en, onInput: (x: string) => onChange({ ...v, en: x }) })}</label>
          <label dir="rtl" lang="ar"><span class="tag">AR</span>{El({ value: v.ar, onInput: (x: string) => onChange({ ...v, ar: x }) })}</label>
        </div>
      );
    }
    case 'iata': return <Text value={value} onInput={(x) => onChange(x.toUpperCase().slice(0, 3))} mono />;
    case 'num': return <input type="number" value={value ?? ''} onInput={(e) => { const s = (e.target as HTMLInputElement).value; onChange(s === '' ? null : Number(s)); }} />;
    case 'bool': return <Toggle checked={!!value} onChange={onChange} />;
    case 'list': return <ListInput value={value} onChange={onChange} />;
    case 'codes': return <ListInput value={value} onChange={onChange} upper />;
    case 'date': return <input type="date" value={value || ''} onInput={(e) => onChange((e.target as HTMLInputElement).value)} />;
    case 'time': return <input type="time" value={value || ''} onInput={(e) => onChange((e.target as HTMLInputElement).value)} />;
    case 'select': return <Select value={value} options={f.options!} onChange={onChange} />;
    case 'url': return <Text value={value} onInput={onChange} mono />;
    default: return <Text value={value} onInput={onChange} />;
  }
}

export function ObjEditor({ fields, value, onChange }: { fields: FDef[]; value: any; onChange: (v: any) => void }) {
  return (
    <div class="grid g2">
      {fields.map((f) => f.t === 'items' ? (
        <div class="wide stack">
          <strong>{f.label}</strong>
          <ListEditor fields={f.sub!} value={value[f.k] || []} onChange={(v) => onChange({ ...value, [f.k]: v })} blank={() => JSON.parse(JSON.stringify(f.blank))} />
        </div>
      ) : (
        <Field label={f.label} hint={f.hint} wide={f.t === 'locarea' || f.t === 'loc'}><FieldInput f={f} value={value[f.k]} onChange={(v) => onChange({ ...value, [f.k]: v })} /></Field>
      ))}
    </div>
  );
}

export function ListEditor({ fields, value, onChange, blank, label }: { fields: FDef[]; value: any[]; onChange: (v: any[]) => void; blank: () => any; label?: (it: any) => string }) {
  const move = (i: number, d: number) => { const n = value.slice(); const [x] = n.splice(i, 1); n.splice(i + d, 0, x); onChange(n); };
  const compact = fields.length <= 2;
  return (
    <div class="stack">
      {compact ? (
        <div class="route-list">
          {value.map((it, i) => (
            <div class="row">
              {fields.map((f) => <FieldInput f={f} value={it[f.k]} onChange={(v) => onChange(value.map((x, j) => (j === i ? { ...x, [f.k]: v } : x)))} />)}
              <button class="b ghost sm" aria-label="Remove" onClick={() => onChange(value.filter((_, j) => j !== i))}>✕</button>
            </div>
          ))}
        </div>
      ) : value.map((it, i) => (
        <details class="sub-card" open={value.length <= 2}>
          <summary class="row between">
            <span>{label?.(it) || it.title?.en || it.name?.en || it.id || it.code || `${it.origin || ''}–${it.destination || ''}` || `#${i + 1}`} {it.active === false && <span class="muted">(inactive)</span>}</span>
            <span class="row">
              <button class="b ghost sm" disabled={i === 0} onClick={(e) => { e.preventDefault(); move(i, -1); }} aria-label="Move up">↑</button>
              <button class="b ghost sm" disabled={i === value.length - 1} onClick={(e) => { e.preventDefault(); move(i, 1); }} aria-label="Move down">↓</button>
              <button class="b ghost sm danger" onClick={(e) => { e.preventDefault(); onChange(value.filter((_, j) => j !== i)); }}>Remove</button>
            </span>
          </summary>
          <ObjEditor fields={fields} value={it} onChange={(v) => onChange(value.map((x, j) => (j === i ? v : x)))} />
        </details>
      ))}
      <div><button class="b ghost sm" onClick={() => onChange([...value, blank()])}>+ Add</button></div>
    </div>
  );
}

function Translations({ value, onChange }: { value: any; onChange: (v: any) => void }) {
  const v = value || { en: {}, ar: {} };
  const keys = [...new Set([...Object.keys(v.en || {}), ...Object.keys(v.ar || {})])];
  const [nk, setNk] = useState('');
  const setVal = (lang: 'en' | 'ar', k: string, s: string) => onChange({ ...v, [lang]: { ...v[lang], [k]: s } });
  const remove = (k: string) => { const en = { ...v.en }; const ar = { ...v.ar }; delete en[k]; delete ar[k]; onChange({ en, ar }); };
  return (
    <div class="stack">
      <p class="muted small">Override any interface text by key (for example <code>search.button</code> or <code>home.deals</code>). Keys are listed in apps/web/src/lib/i18n.ts. Empty values fall back to the built-in text.</p>
      <table class="t">
        <thead><tr><th>Key</th><th>English</th><th>العربية</th><th></th></tr></thead>
        <tbody>{keys.map((k) => (
          <tr><td><code>{k}</code></td><td><input value={v.en?.[k] || ''} onInput={(e) => setVal('en', k, (e.target as HTMLInputElement).value)} /></td><td><input dir="rtl" lang="ar" value={v.ar?.[k] || ''} onInput={(e) => setVal('ar', k, (e.target as HTMLInputElement).value)} /></td><td><button class="b ghost sm" onClick={() => remove(k)}>✕</button></td></tr>
        ))}</tbody>
      </table>
      <div class="row"><input class="mono" placeholder="section.key" value={nk} onInput={(e) => setNk((e.target as HTMLInputElement).value)} /><button class="b ghost sm" disabled={!nk} onClick={() => { onChange({ en: { ...v.en, [nk]: '' }, ar: { ...v.ar, [nk]: '' } }); setNk(''); }}>Add key</button></div>
    </div>
  );
}

const KEYS = ['banners', 'widgets', 'deals', 'popular_routes', 'landing_pages', 'destinations', 'contacts', 'translations', 'seo'];
const LABELS: Record<string, string> = { translations: 'Translations', ...Object.fromEntries(Object.entries(SCHEMAS).map(([k, s]) => [k, s.title])) };

export default function Content({ user, tab }: { user: User; tab?: string }) {
  const [all, setAll] = useState<any>(null);
  const [key, setKey] = useState(tab && KEYS.includes(tab) ? tab : 'banners');
  const [draft, setDraft] = useState<any>(null);
  const [dirty, setDirty] = useState(false);
  const [saved, setSaved] = useState('');
  const a = useAsync<void>();
  const rebuild = useAsync<void>();
  const manager = can(user, 'manager');
  useEffect(() => { a.run(async () => setAll(await get('/content'))); }, []);
  useEffect(() => { if (all) { setDraft(JSON.parse(JSON.stringify(all[key] ?? (SCHEMAS[key]?.list ? [] : {})))); setDirty(false); setSaved(''); } }, [all, key]);
  useEffect(() => { if (tab && KEYS.includes(tab)) setKey(tab); }, [tab]);
  const change = (v: any) => { setDraft(v); setDirty(true); setSaved(''); };
  const schema = SCHEMAS[key];

  return (
    <div>
      <header class="ph"><h1>Content</h1>
        {manager && <div class="row"><button class="b ghost" disabled={rebuild.busy} onClick={() => rebuild.run(async () => { const r = await post('/settings/rebuild-site'); setSaved(r.ok ? 'Site rebuild started. Pre-rendered pages update in a few minutes.' : `Deploy hook answered ${r.status}`); })}>Rebuild site</button></div>}
      </header>
      <p class="muted">The public site is pre-rendered for speed and SEO, so saved content goes live after <strong>Rebuild site</strong> (on Cloudflare this needs a Pages deploy hook, set in Settings; a self-hosted server rebuilds by itself).</p>
      <ErrorBox error={rebuild.error} />
      <div class="tabs-a" role="tablist">
        {KEYS.map((k) => <button role="tab" aria-selected={key === k} class={key === k ? 'on' : ''} onClick={() => { if (!dirty || confirm('Discard unsaved changes?')) setKey(k); }}>{LABELS[k]}</button>)}
      </div>
      <ErrorBox error={a.error} />
      {draft !== null && (
        <div class="card stack">
          {schema && <p class="muted small">{schema.help}</p>}
          {key === 'translations' ? <Translations value={draft} onChange={change} />
            : key === 'widgets' ? <PartnerWidgets value={draft} onChange={change} />
            : schema.list ? <ListEditor fields={schema.fields} value={draft} onChange={change} blank={schema.blank!} />
            : <ObjEditor fields={schema.fields} value={draft} onChange={change} />}
          {manager && (
            <div class="savebar inline">
              <div class="row">
                <span class={dirty ? 'dirty' : 'muted'}>{dirty ? 'Unsaved changes' : saved || 'Saved'}</span>
                <button class="b ghost" disabled={!dirty} onClick={() => { setDraft(JSON.parse(JSON.stringify(all[key]))); setDirty(false); }}>Revert</button>
                <button class="b primary" disabled={!dirty || a.busy} onClick={() => a.run(async () => { const r = await put(`/content/${key}`, { value: draft }); setAll({ ...all, [key]: r.value }); setSaved('Saved'); })}>Save</button>
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
