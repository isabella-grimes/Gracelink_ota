/**
 * GraceLink's own bookings: fares the team issues itself, rules that add a WhatsApp option to
 * matching partner flights, and the WhatsApp requests travellers send.
 */
import { useEffect, useState } from 'preact/hooks';
import { can, get, put, type User } from './api';
import { ListEditor, type FDef } from './Content';
import { Badge, ErrorBox, Field, Select, Text, Toggle, fmtDate, useAsync } from './ui';

const FARE_FIELDS: FDef[] = [
  { k: 'id', label: 'Fare ID', t: 'text', hint: 'Shown to your team in the WhatsApp message' },
  { k: 'active', label: 'Active', t: 'bool' },
  { k: 'airline', label: 'Airline (IATA, 2 characters)', t: 'text' },
  { k: 'airline_name', label: 'Airline name', t: 'text' },
  { k: 'origin', label: 'From (airport or city IATA)', t: 'iata', hint: 'A city code (LON) matches all its airports' },
  { k: 'destination', label: 'To (airport or city IATA)', t: 'iata' },
  { k: 'trip', label: 'Trip', t: 'select', options: ['round', 'oneway'] },
  { k: 'cabin', label: 'Cabin', t: 'select', options: ['economy', 'premium', 'business', 'first'] },
  { k: 'from', label: 'Departures from', t: 'date' },
  { k: 'to', label: 'Departures until', t: 'date' },
  { k: 'flight_number', label: 'Outbound flight number', t: 'text' },
  { k: 'depart_time', label: 'Outbound departs', t: 'time' },
  { k: 'arrive_time', label: 'Outbound arrives', t: 'time', hint: 'Optional' },
  { k: 'duration', label: 'Outbound duration (minutes)', t: 'num', hint: 'Optional; needed for the "fastest" sort' },
  { k: 'stops', label: 'Outbound stops', t: 'num' },
  { k: 'return_flight_number', label: 'Return flight number', t: 'text', hint: 'Round trips only' },
  { k: 'return_depart_time', label: 'Return departs', t: 'time' },
  { k: 'return_arrive_time', label: 'Return arrives', t: 'time' },
  { k: 'return_duration', label: 'Return duration (minutes)', t: 'num' },
  { k: 'return_stops', label: 'Return stops', t: 'num' },
  { k: 'price_adult', label: 'Price per adult', t: 'num', hint: 'Round-trip fares: the round-trip price' },
  { k: 'price_child', label: 'Price per child', t: 'num', hint: 'Empty = adult price' },
  { k: 'price_infant', label: 'Price per infant', t: 'num', hint: 'Empty = not added to the total' },
  { k: 'currency', label: 'Currency', t: 'iata' },
  { k: 'baggage', label: 'Baggage', t: 'text', hint: 'e.g. 2 × 23 kg' },
  { k: 'note', label: 'Note shown to travellers', t: 'loc' },
];

const RULE_FIELDS: FDef[] = [
  { k: 'id', label: 'Rule ID', t: 'text' },
  { k: 'active', label: 'Active', t: 'bool' },
  { k: 'airlines', label: 'Airlines (comma-separated, empty = any)', t: 'codes', hint: 'e.g. SV, XY, F3' },
  { k: 'origins', label: 'From (comma-separated, empty = any)', t: 'codes', hint: 'Airport or city codes, e.g. RUH, JED' },
  { k: 'destinations', label: 'To (comma-separated, empty = any)', t: 'codes' },
  { k: 'note', label: 'Internal note', t: 'text' },
];

const today = () => new Date().toISOString().slice(0, 10);
const blankFare = () => ({
  id: 'f' + Date.now().toString(36), active: true, airline: '', airline_name: '', flight_number: '', origin: 'RUH', destination: '', trip: 'round',
  from: today(), to: new Date(Date.now() + 60 * 86400_000).toISOString().slice(0, 10), depart_time: '09:00', arrive_time: '', duration: null, stops: 0,
  return_flight_number: '', return_depart_time: '', return_arrive_time: '', return_duration: null, return_stops: 0, cabin: 'economy',
  price_adult: null, price_child: null, price_infant: null, currency: 'SAR', baggage: '', note: { en: '', ar: '' },
});
const blankRule = () => ({ id: 'r' + Date.now().toString(36), active: true, airlines: [], origins: [], destinations: [], note: '' });

const LEAD: [string, string][] = [['new', 'New'], ['contacted', 'Contacted'], ['issued', 'Ticket issued'], ['cancelled', 'Cancelled']];
const leadTone = (s: string) => (s === 'issued' ? 'ok' : s === 'cancelled' ? 'muted' : s === 'contacted' ? 'info' : 'warn') as 'ok' | 'muted' | 'info' | 'warn';

export function SaveBar({ dirty, busy, saved, onRevert, onSave }: { dirty: boolean; busy: boolean; saved: string; onRevert: () => void; onSave: () => void }) {
  return (
    <div class="savebar inline">
      <div class="row">
        <span class={dirty ? 'dirty' : 'muted'}>{dirty ? 'Unsaved changes' : saved || 'Saved'}</span>
        <button class="b ghost" disabled={!dirty} onClick={onRevert}>Revert</button>
        <button class="b primary" disabled={!dirty || busy} onClick={onSave}>Save</button>
      </div>
    </div>
  );
}

/** Edits one private content key (own_booking, own_fares, visa_setup) with its own draft and save bar. */
export function useDraft<T>(key: string, initial: T | undefined, savedMessage = 'Saved. Search results use it straight away.') {
  const [base, setBase] = useState<T | undefined>(initial);
  const [draft, setDraft] = useState<T | undefined>(initial);
  const [dirty, setDirty] = useState(false);
  const [saved, setSaved] = useState('');
  const a = useAsync<void>();
  useEffect(() => { setBase(initial); setDraft(initial && JSON.parse(JSON.stringify(initial))); setDirty(false); }, [initial]);
  return {
    draft, dirty, saved, a,
    change: (v: T) => { setDraft(v); setDirty(true); setSaved(''); },
    revert: () => { setDraft(JSON.parse(JSON.stringify(base))); setDirty(false); },
    save: () => a.run(async () => { const r = await put(`/content/${key}`, { value: draft }); setBase(r.value); setDraft(r.value); setDirty(false); setSaved(savedMessage); }),
  };
}

function Requests({ manager }: { manager: boolean }) {
  const [filter, setFilter] = useState('');
  const [rows, setRows] = useState<any[] | null>(null);
  const [edit, setEdit] = useState<Record<string, { status: string; note: string }>>({});
  const a = useAsync<void>();
  const load = () => a.run(async () => setRows((await get(`/clicks?channel=whatsapp${filter ? `&lead=${filter}` : ''}`)).clicks));
  useEffect(() => { load(); }, [filter]);
  const save = (id: string) => a.run(async () => {
    const e = edit[id];
    await put(`/clicks/${encodeURIComponent(id)}/lead`, e);
    setRows(rows!.map((r) => (r.id === id ? { ...r, lead_status: e.status, lead_note: e.note, lead_updated_at: Date.now() } : r)));
    const n = { ...edit }; delete n[id]; setEdit(n);
  });
  return (
    <div class="stack">
      <p class="muted small">Each request is logged when a traveller presses a WhatsApp button, before they send the message. Match the reference code in the WhatsApp chat to the row here, then record what happened.</p>
      <div class="row">
        <Select value={filter} options={[['', 'All requests'], ...LEAD]} onChange={setFilter} />
        <button class="b ghost sm" onClick={load}>Refresh</button>
      </div>
      <ErrorBox error={a.error} />
      {rows && rows.length === 0 && <p class="muted">No WhatsApp requests yet.</p>}
      {rows && rows.length > 0 && (
        <div class="scroll-x">
          <table class="t">
            <thead><tr><th>Reference</th><th>When</th><th>Trip</th><th>Travellers</th><th>Price seen</th><th>Status</th>{manager && <th></th>}</tr></thead>
            <tbody>{rows.map((r) => {
              const d = r.details || {};
              const e = edit[r.id];
              return (
                <tr>
                  <td><code>{r.reference}</code><div class="muted small">{d.kind === 'own_fare' ? 'Own fare' : d.kind === 'team' ? `Booking supplier · ${r.connector_id}` : `Rule · seen on ${d.provider || r.connector_id}`}</div></td>
                  <td class="nowrap">{fmtDate(r.created_at)}</td>
                  <td>
                    {d.category === 'hotels' ? <>
                      <strong>{d.hotel_name || 'Hotel'}</strong>{d.city ? ` · ${d.city}` : ''}
                      <div class="muted small">{d.check_in} → {d.check_out} · {d.rooms ?? 1} room(s){d.room ? ` · ${d.room}` : ''}</div>
                    </> : <>
                    <strong>{d.origin}–{d.destination}</strong> · {d.airline_name || d.airline || ''} {d.flight_number || ''}
                    <div class="muted small">{String(d.depart_at || '').replace('T', ' ').slice(0, 16)}{d.return_at ? ` → ${String(d.return_at).replace('T', ' ').slice(0, 16)}` : ''} · {d.cabin || 'economy'}{d.baggage ? ` · ${d.baggage}` : ''}</div>
                    </>}
                  </td>
                  <td>{d.adults ?? 1}A{d.children ? ` ${d.children}C` : ''}{d.infants ? ` ${d.infants}I` : ''}</td>
                  <td class="nowrap">{d.price != null ? `${Number(d.price).toLocaleString('en-GB', { maximumFractionDigits: 0 })} ${d.currency || ''}` : '—'}{d.cost != null && <div class="muted small">your cost {Number(d.cost).toLocaleString('en-GB', { maximumFractionDigits: 2 })} {d.cost_currency}</div>}</td>
                  <td>
                    {e ? (
                      <div class="stack">
                        <Select value={e.status} options={LEAD} onChange={(v) => setEdit({ ...edit, [r.id]: { ...e, status: v } })} />
                        <Text value={e.note} placeholder="Note (PNR, ticket number…)" onInput={(v) => setEdit({ ...edit, [r.id]: { ...e, note: v } })} />
                      </div>
                    ) : (
                      <>
                        <Badge tone={leadTone(r.lead_status || 'new')}>{LEAD.find(([k]) => k === (r.lead_status || 'new'))?.[1]}</Badge>
                        {r.lead_note && <div class="muted small">{r.lead_note}</div>}
                      </>
                    )}
                  </td>
                  {manager && <td class="nowrap">{e
                    ? <><button class="b primary sm" disabled={a.busy} onClick={() => save(r.id)}>Save</button> <button class="b ghost sm" onClick={() => { const n = { ...edit }; delete n[r.id]; setEdit(n); }}>Cancel</button></>
                    : <button class="b ghost sm" onClick={() => setEdit({ ...edit, [r.id]: { status: r.lead_status || 'new', note: r.lead_note || '' } })}>Update</button>}</td>}
                </tr>
              );
            })}</tbody>
          </table>
        </div>
      )}
    </div>
  );
}

export default function OwnBooking({ user, tab }: { user: User; tab?: string }) {
  const [content, setContent] = useState<any>(null);
  const load = useAsync<void>();
  const manager = can(user, 'manager');
  useEffect(() => { load.run(async () => setContent(await get('/content'))); }, []);
  const setup = useDraft<any>('own_booking', content?.own_booking);
  const fares = useDraft<any[]>('own_fares', content?.own_fares);
  const current = tab === 'fares' || tab === 'rules' ? tab : 'requests';
  const contactWa = content?.contacts?.whatsapp || '';
  const s = setup.draft;

  return (
    <div>
      <header class="ph"><h1>GraceLink fares</h1></header>
      <p class="muted">Flights your team issues itself. Travellers choose a flight on the site and send it to your WhatsApp with a reference code, and your team handles the booking from there. Nothing is booked or paid on the site.</p>
      <ErrorBox error={load.error} />
      {s && (
        <div class="card stack">
          <div class="row between">
            <Toggle checked={!!s.enabled} disabled={!manager} label={s.enabled ? 'On: GraceLink fares and WhatsApp buttons show in flight results' : 'Off: your own fares and rules are hidden. Requests for supplier flights and hotels still arrive below'} onChange={(v) => setup.change({ ...s, enabled: v })} />
          </div>
          <Field label="WhatsApp number for booking requests" hint={contactWa ? `Empty = the contact WhatsApp number (${contactWa})` : 'International format, e.g. +966 55 043 0050. Required: no contact WhatsApp number is set in Content → Contact details.'}>
            <Text value={s.whatsapp} placeholder={contactWa || '+966 …'} disabled={!manager} onInput={(v) => setup.change({ ...s, whatsapp: v })} />
          </Field>
          <ErrorBox error={setup.a.error} />
          {manager && current !== 'rules' && <SaveBar dirty={setup.dirty} busy={setup.a.busy} saved={setup.saved} onRevert={setup.revert} onSave={setup.save} />}
        </div>
      )}
      <div class="tabs-a" role="tablist">
        {[['requests', 'WhatsApp requests'], ['fares', `Own fares${fares.draft ? ` (${fares.draft.length})` : ''}`], ['rules', `Rules${s ? ` (${s.rules.length})` : ''}`]].map(([k, l]) => (
          <button role="tab" aria-selected={current === k} class={current === k ? 'on' : ''} onClick={() => { location.hash = `#/own/${k}`; }}>{l}</button>
        ))}
      </div>
      {current === 'requests' && <div class="card"><Requests manager={manager} /></div>}
      {current === 'fares' && fares.draft && (
        <div class="card stack">
          <p class="muted small">Each active fare appears in flight results on matching searches as an offer from "GraceLink Travel", with a "Book with GraceLink on WhatsApp" button. A fare matches when the route, trip type and cabin match and the departure date is in its window. The total is worked out from the per-traveller prices.</p>
          <ListEditor fields={FARE_FIELDS} value={fares.draft} onChange={fares.change} blank={blankFare}
            label={(f) => `${f.origin || '?'}–${f.destination || '?'} · ${f.airline || '??'} ${f.flight_number || ''} · ${f.price_adult ?? '?'} ${f.currency} · ${f.from} → ${f.to}`} />
          <ErrorBox error={fares.a.error} />
          {manager && <SaveBar dirty={fares.dirty} busy={fares.a.busy} saved={fares.saved} onRevert={fares.revert} onSave={fares.save} />}
        </div>
      )}
      {current === 'rules' && s && (
        <div class="card stack">
          <p class="muted small">Partner results (for example from Aviasales) that match an active rule keep their "Book on [partner]" button and get a second button, "Or book with our team on WhatsApp". All three lists must match; an empty list matches anything. A rule with all three lists empty matches every flight.</p>
          <ListEditor fields={RULE_FIELDS} value={s.rules} onChange={(v) => setup.change({ ...s, rules: v })} blank={blankRule}
            label={(r) => `${r.airlines.join(', ') || 'Any airline'} · ${r.origins.join(', ') || 'anywhere'} → ${r.destinations.join(', ') || 'anywhere'}${r.note ? ` · ${r.note}` : ''}`} />
          <ErrorBox error={setup.a.error} />
          {manager && <SaveBar dirty={setup.dirty} busy={setup.a.busy} saved={setup.saved} onRevert={setup.revert} onSave={setup.save} />}
        </div>
      )}
    </div>
  );
}
