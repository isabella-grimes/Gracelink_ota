/** Visas and general services: global visas, KSA visa services, the General services list, and the requests travellers send. */
import { countryName } from '@gracelink/core/countries';
import { PURPOSE_NAMES, VISA_PURPOSES } from '@gracelink/core/visa-purposes';
import { useEffect, useState } from 'preact/hooks';
import { can, del, get, put, type User } from './api';
import { ListEditor, type FDef } from './Content';
import { SaveBar, useDraft } from './OwnBooking';
import { TamreerTab } from './TamreerCheck';
import { Badge, ErrorBox, Field, Num, Select, Text, Toggle, fmtDate, useAsync } from './ui';

const SERVICE_FIELDS: FDef[] = [
  { k: 'id', label: 'Service ID', t: 'text', hint: 'Lowercase, e.g. exit_reentry_single. Links can preselect it: /visa/?service=ID' },
  { k: 'active', label: 'Shown on the site', t: 'bool' },
  { k: 'name', label: 'Name', t: 'loc' },
  { k: 'description', label: 'Short description', t: 'locarea' },
  { k: 'price_note', label: 'Price note (optional)', t: 'loc', hint: 'Shown as written, e.g. "From SAR 200, government fees extra"' },
  { k: 'ask_duration', label: 'Ask for the visa duration', t: 'bool' },
];
const blankService = () => ({ id: 'service_' + Date.now().toString(36), active: true, name: { en: '', ar: '' }, description: { en: '', ar: '' }, price_note: { en: '', ar: '' }, ask_duration: false });

const VISA_FIELDS: FDef[] = [
  { k: 'id', label: 'ID', t: 'text', hint: 'Lowercase, e.g. france_tourist' },
  { k: 'active', label: 'Shown on the site', t: 'bool' },
  { k: 'destination', label: 'Destination (country code)', t: 'text', hint: 'Two letters, e.g. FR, TR, AE' },
  { k: 'nationalities', label: 'Only for these passports (country codes)', t: 'codes', hint: 'Comma-separated, e.g. PK, IN, BD. Empty = every passport' },
  { k: 'purpose', label: 'Purpose', t: 'select', options: VISA_PURPOSES.map((p) => [p, PURPOSE_NAMES[p].en] as [string, string]) },
  { k: 'name', label: 'Name', t: 'loc', hint: 'e.g. "Tourist visa, 30 days"' },
  { k: 'description', label: 'Short description', t: 'locarea' },
  { k: 'stay', label: 'Length of stay (optional)', t: 'loc' },
  { k: 'processing', label: 'Processing time (optional)', t: 'loc' },
  { k: 'price_note', label: 'Price note (optional)', t: 'loc', hint: 'Shown as written. State what it includes' },
  { k: 'documents', label: 'Documents needed (optional)', t: 'locarea' },
];
const loc = () => ({ en: '', ar: '' });
const blankVisa = () => ({ id: 'visa_' + Date.now().toString(36), active: true, destination: '', nationalities: [], purpose: 'tourist', name: loc(), description: loc(), stay: loc(), processing: loc(), price_note: loc(), documents: loc() });
const GENERAL_FIELDS: FDef[] = [
  { k: 'id', label: 'Service ID', t: 'text' },
  { k: 'active', label: 'Shown on the site', t: 'bool' },
  { k: 'name', label: 'Name', t: 'loc' },
  { k: 'description', label: 'Short description', t: 'locarea' },
  { k: 'opens', label: 'What it opens', t: 'select', options: [['request', 'A request form (sent to your WhatsApp)'], ['ksa_residents', 'The KSA residents page'], ['link', 'A link']] },
  { k: 'link', label: 'Link (only for "A link")', t: 'url', hint: 'https://… or a page of this site, e.g. /visa/apply/' },
  { k: 'price_note', label: 'Price note (optional)', t: 'loc' },
];
const blankGeneral = () => ({ id: 'service_' + Date.now().toString(36), active: true, opens: 'request', link: '', name: loc(), description: loc(), price_note: loc() });
const KINDS: Record<string, string> = { ksa: 'KSA visa', global: 'Global visa', general: 'General service' };

const STATUS: [string, string][] = [['new', 'New'], ['contacted', 'Contacted'], ['in_progress', 'In progress'], ['done', 'Done'], ['cancelled', 'Cancelled']];
const tone = (s: string) => (s === 'done' ? 'ok' : s === 'cancelled' ? 'muted' : s === 'new' ? 'warn' : 'info') as 'ok' | 'muted' | 'info' | 'warn';

/** The travellers of a global visa application: kept encrypted, shown only when asked for (each look is in the audit log). */
function Travellers({ id, count }: { id: string; count: number }) {
  const [list, setList] = useState<any[] | null>(null);
  const a = useAsync<void>();
  if (!list) return <div><button class="b ghost sm" disabled={a.busy} onClick={() => a.run(async () => setList((await get(`/visa-requests/${encodeURIComponent(id)}/travellers`)).travellers))}>Show {count} traveller{count > 1 ? 's' : ''}</button><ErrorBox error={a.error} /></div>;
  return <ul class="small">{list.map((t) => <li><strong>{t.given_name} {t.family_name}</strong><br />Born {t.born_on} · Passport expires {t.passport_expiry}</li>)}</ul>;
}

function Requests({ manager }: { manager: boolean }) {
  const [filter, setFilter] = useState('');
  const [rows, setRows] = useState<any[] | null>(null);
  const [edit, setEdit] = useState<Record<string, { status: string; note: string }>>({});
  const a = useAsync<void>();
  const load = () => a.run(async () => setRows((await get(`/visa-requests${filter ? `?status=${filter}` : ''}`)).requests));
  useEffect(() => { load(); }, [filter]);
  const stopEdit = (id: string) => { const n = { ...edit }; delete n[id]; setEdit(n); };
  const save = (id: string) => a.run(async () => {
    const e = edit[id];
    await put(`/visa-requests/${encodeURIComponent(id)}`, e);
    setRows(rows!.map((r) => (r.id === id ? { ...r, status: e.status, team_note: e.note, updated_at: Date.now() } : r)));
    stopEdit(id);
  });
  const remove = (r: any) => {
    if (!confirm(`Delete request ${r.reference} from ${r.name}? This cannot be undone.`)) return;
    a.run(async () => { await del(`/visa-requests/${encodeURIComponent(r.id)}`); setRows(rows!.filter((x) => x.id !== r.id)); });
  };
  return (
    <div class="stack">
      <p class="muted small">Each request is logged when a traveller sends the form; WhatsApp then opens on their phone with the details and the reference code. Only the last 4 digits of an iqama number are kept here; the full number is in the traveller's WhatsApp message. Birth and passport dates of global visa applications are stored encrypted, are not in the WhatsApp message, and are erased after the trip. Delete requests you no longer need.</p>
      <div class="row">
        <Select value={filter} options={[['', 'All requests'], ...STATUS]} onChange={setFilter} />
        <button class="b ghost sm" onClick={load}>Refresh</button>
      </div>
      <ErrorBox error={a.error} />
      {rows && rows.length === 0 && <p class="muted">No requests yet.</p>}
      {rows && rows.length > 0 && (
        <div class="scroll-x">
          <table class="t">
            <thead><tr><th>Reference</th><th>When</th><th>Service</th><th>Traveller</th><th>Details</th><th>Status</th>{manager && <th></th>}</tr></thead>
            <tbody>{rows.map((r) => {
              const e = edit[r.id];
              return (
                <tr>
                  <td><code>{r.reference}</code><div class="muted small">{r.locale === 'ar' ? 'Arabic' : 'English'}</div></td>
                  <td class="nowrap">{fmtDate(r.created_at)}</td>
                  <td><div class="muted small">{KINDS[r.kind] || r.kind}</div>{r.service_name}{r.duration_months ? <div class="muted small">{r.duration_months} month(s)</div> : null}</td>
                  <td><strong>{r.name}</strong><div class="small"><a href={`tel:${String(r.phone).replace(/[^+\d]/g, '')}`}>{r.phone}</a></div>{r.email && <div class="small"><a href={`mailto:${r.email}`}>{r.email}</a></div>}{r.iqama_masked && <div class="muted small">Iqama {r.iqama_masked}</div>}</td>
                  <td class="small">{[r.nationality && (r.kind === 'global' ? `Passport: ${r.nationality}` : r.nationality), r.destination && `Going to ${countryName(r.destination, 'en')}`, r.travel_date && `Travel ${r.travel_date}${r.departure_date ? ` to ${r.departure_date}` : ''}`].filter(Boolean).join(' · ')}{r.kind === 'global' && (r.has_travellers ? manager && <Travellers id={r.id} count={r.travellers_count} /> : <div class="muted">{r.travellers_count} traveller(s), details erased after the trip</div>)}{r.notes && <div class="muted">{r.notes}</div>}</td>
                  <td>
                    {e ? (
                      <div class="stack">
                        <Select value={e.status} options={STATUS} onChange={(v) => setEdit({ ...edit, [r.id]: { ...e, status: v } })} />
                        <Text value={e.note} placeholder="Team note" onInput={(v) => setEdit({ ...edit, [r.id]: { ...e, note: v } })} />
                      </div>
                    ) : (
                      <>
                        <Badge tone={tone(r.status)}>{STATUS.find(([k]) => k === r.status)?.[1] || r.status}</Badge>
                        {r.team_note && <div class="muted small">{r.team_note}</div>}
                      </>
                    )}
                  </td>
                  {manager && <td class="nowrap">{e
                    ? <><button class="b primary sm" disabled={a.busy} onClick={() => save(r.id)}>Save</button> <button class="b ghost sm" onClick={() => stopEdit(r.id)}>Cancel</button></>
                    : <><button class="b ghost sm" onClick={() => setEdit({ ...edit, [r.id]: { status: r.status, note: r.team_note || '' } })}>Update</button> <button class="b ghost sm danger" onClick={() => remove(r)}>Delete</button></>}</td>}
                </tr>
              );
            })}</tbody>
          </table>
        </div>
      )}
    </div>
  );
}

export default function VisaServices({ user, tab }: { user: User; tab?: string }) {
  const [content, setContent] = useState<any>(null);
  const load = useAsync<void>();
  const manager = can(user, 'manager');
  useEffect(() => { load.run(async () => setContent(await get('/content'))); }, []);
  const setup = useDraft<any>('visa_setup', content?.visa_setup, 'Saved. The visa page uses it straight away.');
  const current = ['global', 'services', 'general', 'check'].includes(tab || '') ? tab! : 'requests';
  const contactWa = content?.contacts?.whatsapp || '';
  const s = setup.draft;

  return (
    <div>
      <header class="ph"><h1>Visa &amp; services</h1></header>
      <p class="muted">What the <strong>Visa</strong> and <strong>General services</strong> buttons in the search box offer: <a href="/visa/apply/" target="_blank" rel="noopener">global visas</a>, <a href="/visa/" target="_blank" rel="noopener">KSA visa services</a> and your own <a href="/services/" target="_blank" rel="noopener">general services</a>. Travellers fill in a form and send it to your WhatsApp with a reference code; your team handles the rest. Changes apply straight away.</p>
      <details class="card small">
        <summary><strong>About Muqeem and Tamreer</strong></summary>
        <p><strong>Checks</strong> run through Tamreer, the API of Muqeem's Visa Validity Portal (vv.muqeem.sa → Direct Integration). Set it up in the <a href="#/visa/check">Muqeem check</a> tab.</p>
        <p><strong>Issuing, extending or cancelling</strong> exit/re-entry and final exit visas are Muqeem operations done by the resident's sponsoring establishment; they are not part of Tamreer. Those requests come to your team through the request form and WhatsApp.</p>
      </details>
      <ErrorBox error={load.error} />
      {s && (
        <div class="card stack">
          <Toggle checked={!!s.enabled} disabled={!manager} label={s.enabled ? 'KSA visa services: on' : 'KSA visa services: off (the page says they are not available online)'} onChange={(v) => setup.change({ ...s, enabled: v })} />
          <Toggle checked={!!s.global.enabled} disabled={!manager} label={s.global.enabled ? 'Global visa applications: on' : 'Global visa applications: off'} onChange={(v) => setup.change({ ...s, global: { ...s.global, enabled: v } })} />
          <div class="grid g2">
            <Field label="WhatsApp number for all requests" hint={contactWa ? `Empty = the contact WhatsApp number (${contactWa})` : 'International format. Required: no contact WhatsApp number is set in Content → Contact details.'}>
              <Text value={s.whatsapp} placeholder={contactWa || '+966 …'} disabled={!manager} onInput={(v) => setup.change({ ...s, whatsapp: v })} />
            </Field>
            <Field label="Official visa check link" hint="Muqeem's public Visa Validity Portal. Empty = hide the box.">
              <Text value={s.officialCheckUrl} mono disabled={!manager} onInput={(v) => setup.change({ ...s, officialCheckUrl: v })} />
            </Field>
          </div>
          <ErrorBox error={setup.a.error} />
          {manager && !['services', 'global', 'general'].includes(current) && <SaveBar dirty={setup.dirty} busy={setup.a.busy} saved={setup.saved} onRevert={setup.revert} onSave={setup.save} />}
        </div>
      )}
      <div class="tabs-a" role="tablist">
        {[['requests', 'Requests'], ['global', `Global visas${s ? ` (${s.global.products.length})` : ''}`], ['services', `KSA services${s ? ` (${s.services.length})` : ''}`], ['general', `General services${s ? ` (${s.general.length})` : ''}`], ['check', 'Muqeem check']].map(([k, l]) => (
          <button role="tab" aria-selected={current === k} class={current === k ? 'on' : ''} onClick={() => { location.hash = `#/visa/${k}`; }}>{l}</button>
        ))}
      </div>
      {current === 'requests' && <div class="card"><Requests manager={manager} /></div>}
      {current === 'check' && s && <TamreerTab manager={manager} setup={setup} services={s.services} />}
      {current === 'global' && s && (
        <div class="card stack">
          <p class="muted small">Travellers can apply for any country. For the visas listed here they see your name, price and processing time and choose one; for every other destination they give the purpose of the trip and your team replies. No visa rules or fees are built in: check each entry against the destination's official source, and keep it up to date.</p>
          <ListEditor fields={VISA_FIELDS} value={s.global.products} onChange={(v) => setup.change({ ...s, global: { ...s.global, products: v } })} blank={blankVisa} label={(x) => [x.destination && countryName(x.destination.toUpperCase(), 'en'), x.name?.en || x.id].filter(Boolean).join(': ')} />
          <Field label="Erase travellers' birth and passport dates after the trip, in days"><Num value={s.global.retentionDays} onInput={(v) => setup.change({ ...s, global: { ...s.global, retentionDays: v } })} /></Field>
          <ErrorBox error={setup.a.error} />
          {manager && <SaveBar dirty={setup.dirty} busy={setup.a.busy} saved={setup.saved} onRevert={setup.revert} onSave={setup.save} />}
        </div>
      )}
      {current === 'general' && s && (
        <div class="card stack">
          <p class="muted small">The services behind the General services button, in the order shown. "Services for KSA residents" opens the KSA visa page; add your own with a request form or a link. With none shown, the button disappears.</p>
          <ListEditor fields={GENERAL_FIELDS} value={s.general} onChange={(v) => setup.change({ ...s, general: v })} blank={blankGeneral} label={(x) => x.name?.en || x.id} />
          <ErrorBox error={setup.a.error} />
          {manager && <SaveBar dirty={setup.dirty} busy={setup.a.busy} saved={setup.saved} onRevert={setup.revert} onSave={setup.save} />}
        </div>
      )}
      {current === 'services' && s && (
        <div class="card stack">
          <p class="muted small">The services travellers can choose, in the order shown. Fees are not built in: add a price note if you want to show one.</p>
          <ListEditor fields={SERVICE_FIELDS} value={s.services} onChange={(v) => setup.change({ ...s, services: v })} blank={blankService} label={(x) => x.name?.en || x.id} />
          <ErrorBox error={setup.a.error} />
          {manager && <SaveBar dirty={setup.dirty} busy={setup.a.busy} saved={setup.saved} onRevert={setup.revert} onSave={setup.save} />}
        </div>
      )}
    </div>
  );
}
