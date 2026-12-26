/** Tamreer (Muqeem Visa Validity Portal) checks: keys, settings, a staff check and the check log. */
import { useEffect, useRef, useState } from 'preact/hooks';
import { clearReport, showReport } from '../scripts/visa-report';
import '../styles/visa-report.css';
import { BASE, get, post, put } from './api';
import { Badge, ErrorBox, Field, Num, Select, Text, Toggle, fmtDate, useAsync } from './ui';

export const TAMREER_DEFAULTS = { enabled: false, environment: 'test', testSignIn: 'production', publicCheck: false, publicReport: true, dailyLimit: 200, perVisitorPerHour: 5, followUpService: 'extend_exit_reentry' };

const ER_FIELDS: [string, string][] = [['iqamaNumber', 'Iqama number'], ['visaNumber', 'Exit/re-entry visa number'], ['passportNumber', 'Passport number'], ['birthDate', 'Birth date (YYYY-MM-DD)'], ['iqamaExpiryDate', 'Iqama expiry date (YYYY-MM-DD)'], ['visaExpiryDate', 'Visa expiry date (YYYY-MM-DD)']];

function Keys({ manager }: { manager: boolean }) {
  const [info, setInfo] = useState<any>(null);
  const [appId, setAppId] = useState('');
  const [appKey, setAppKey] = useState('');
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const a = useAsync<void>();
  useEffect(() => { a.run(async () => setInfo(await get('/tamreer'))); }, []);
  const save = () => a.run(async () => {
    const body: Record<string, string> = {};
    if (appId.trim()) body.appId = appId.trim();
    if (appKey.trim()) body.appKey = appKey.trim();
    const r = await put('/tamreer/secrets', body);
    setInfo({ ...info, secrets: r.secrets });
    setAppId(''); setAppKey('');
    setMsg({ ok: true, text: 'Saved and encrypted. Press "Test sign-in" to check them.' });
  });
  const test = () => a.run(async () => {
    const r = await post('/tamreer/test');
    setMsg(r.ok ? { ok: true, text: `Signed in to Tamreer (${r.environment}). The sign-in is reused for about ${r.tokenValidHours} hours.` } : { ok: false, text: `Sign-in failed: ${r.error}${r.http ? ` (HTTP ${r.http})` : ''}` });
  });
  const sec = info?.secrets;
  return (
    <div class="card stack">
      <h3>App ID and App Key</h3>
      <p class="muted small">From vv.muqeem.sa → Direct Integration (API) → your application. They are encrypted, shown only masked, and never sent to the website. Today: {info?.checksToday ?? '…'} check(s).</p>
      <div class="grid g2">
        <Field label="App ID" hint={sec?.appId ? `Saved: ${sec.appId}` : 'Not saved'}><Text value={appId} placeholder={sec?.appId ? 'Type to replace' : 'e.g. Ja2…'} disabled={!manager} mono onInput={setAppId} /></Field>
        <Field label="App Key" hint={sec?.appKey ? `Saved: ${sec.appKey}` : 'Not saved'}><Text type="password" value={appKey} placeholder={sec?.appKey ? 'Type to replace' : ''} disabled={!manager} mono autocomplete="new-password" onInput={setAppKey} /></Field>
      </div>
      {manager && <div class="row">
        <button class="b primary" disabled={a.busy || (!appId.trim() && !appKey.trim())} onClick={save}>Save keys</button>
        <button class="b ghost" disabled={a.busy || !sec?.appId || !sec?.appKey} onClick={test}>Test sign-in</button>
      </div>}
      {msg && <p class={msg.ok ? 'okmsg' : 'err'}>{msg.text}</p>}
      <ErrorBox error={a.error} />
      {info?.urls && <p class="muted small">Checks go to <code>{info.urls.er.replace('/er/check', '/…')}</code>; sign-in at <code>{info.urls.authenticate}</code>.</p>}
    </div>
  );
}

function Report({ data }: { data: Parameters<typeof showReport>[1] }) {
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = box.current!;
    showReport(el, data, { lang: 'en', url: BASE.replace(/\/admin$/, '/visa/report') });
    return () => clearReport(el);
  }, [data]);
  return <div ref={box} />;
}

function StaffCheck({ enabled }: { enabled: boolean }) {
  const [f, setF] = useState({ kind: 'er', base: 'iqamaNumber', number: '', crossCheckBy: 'passportNumber', crossValue: '', birthDate: '' });
  const [res, setRes] = useState<any>(null);
  const a = useAsync<void>();
  const set = (p: Partial<typeof f>) => setF({ ...f, ...p });
  const run = () => a.run(async () => {
    setRes(null);
    const body = f.kind === 'er' ? { kind: 'er', base: f.base, number: f.number.trim(), crossCheckBy: f.crossCheckBy, crossValue: f.crossValue.trim() } : { kind: 'visit', base: f.base, number: f.number.trim(), birthDate: f.birthDate.trim() };
    setRes(await post('/tamreer/check', body));
  });
  const r = res;
  // the server signs in and has the connection open by the time the button is pressed
  const readyAt = useRef(0);
  const ready = () => { if (enabled && Date.now() - readyAt.current > 20_000) { readyAt.current = Date.now(); post('/tamreer/ready').catch(() => { /* the check works without it */ }); } };
  return (
    <div class="card stack" onFocusCapture={ready}>
      <h3>Check a visa for a customer</h3>
      <p class="muted small">The full answer comes with a report to download (PDF) or print for the customer. Each check is billed by Tamreer and counts towards the daily limit. Use only for customers who asked you to.</p>
      {!enabled && <p class="muted">Switch Tamreer checks on (above) and save first.</p>}
      <div class="grid g3">
        <Field label="Visa"><Select value={f.kind} options={[['er', 'Resident: exit/re-entry'], ['visit', 'Visitor: visit visa']]} onChange={(v) => set({ kind: v, base: v === 'er' ? 'iqamaNumber' : 'visaNumber', crossCheckBy: 'passportNumber' })} /></Field>
        <Field label="Search by"><Select value={f.base} options={f.kind === 'er' ? [['iqamaNumber', 'Iqama number'], ['visaNumber', 'Exit/re-entry visa number']] : [['visaNumber', 'Visit visa number'], ['borderID', 'Border number']]} onChange={(v) => set({ base: v, crossCheckBy: v === f.crossCheckBy ? 'passportNumber' : f.crossCheckBy })} /></Field>
        <Field label="Number"><Text value={f.number} mono onInput={(v) => set({ number: v })} /></Field>
        {f.kind === 'er' ? <>
          <Field label="Match with"><Select value={f.crossCheckBy} options={ER_FIELDS.filter(([k]) => k !== f.base)} onChange={(v) => set({ crossCheckBy: v, crossValue: '' })} /></Field>
          <Field label="Value"><Text value={f.crossValue} mono placeholder={/Date$/.test(f.crossCheckBy) ? 'YYYY-MM-DD' : ''} onInput={(v) => set({ crossValue: v })} /></Field>
        </> : <Field label="Birth date"><Text value={f.birthDate} mono placeholder="YYYY-MM-DD" onInput={(v) => set({ birthDate: v })} /></Field>}
      </div>
      <div class="row"><button class="b primary" disabled={a.busy || !enabled || !f.number.trim()} onClick={run}>{a.busy ? 'Checking…' : 'Check'}</button></div>
      <ErrorBox error={a.error} />
      {r && !r.report && <p><Badge tone="muted">Not found</Badge> {r.result?.message || 'No matching visa.'}</p>}
      {r?.report && <Report data={r} />}
    </div>
  );
}

function CheckLog() {
  const [rows, setRows] = useState<any[] | null>(null);
  const a = useAsync<void>();
  const load = () => a.run(async () => setRows((await get('/tamreer/checks')).checks));
  useEffect(() => { load(); }, []);
  return (
    <div class="card stack">
      <div class="row"><h3>Check log</h3><button class="b ghost sm" onClick={load}>Refresh</button></div>
      <p class="muted small">Only the last 4 digits are kept; no names, passports or birth dates. Rows without an HTTP status were stopped before calling Tamreer (not billed).</p>
      <ErrorBox error={a.error} />
      {rows && rows.length === 0 && <p class="muted">No checks yet.</p>}
      {rows && rows.length > 0 && <div class="scroll-x"><table class="t">
        <thead><tr><th>When</th><th>By</th><th>Visa</th><th>Number</th><th>Result</th><th>HTTP</th><th>ms</th></tr></thead>
        <tbody>{rows.map((r) => (
          <tr>
            <td class="nowrap">{fmtDate(r.created_at)}</td>
            <td>{r.source === 'site' ? 'Website' : 'Staff'}<div class="muted small">{r.environment}</div></td>
            <td>{r.kind === 'er' ? 'Exit/re-entry' : 'Visit'}<div class="muted small">{r.base}{r.cross_check_by ? ` + ${r.cross_check_by}` : ''}</div></td>
            <td><code>{r.number_masked}</code>{r.found === 1 && <div class="muted small">Report {r.id.toUpperCase()}</div>}</td>
            <td>{r.error ? <span class="small">{r.found === 0 ? <Badge tone="muted">Not found</Badge> : <Badge tone="bad">Error</Badge>} {r.error}{r.transaction_id ? <div class="muted">Tx {r.transaction_id}</div> : null}</span>
              : r.permitted === 1 ? <Badge tone="ok">Can enter</Badge> : <Badge tone="warn">Cannot enter</Badge>}{r.status_en && <div class="muted small">{r.status_en}</div>}</td>
            <td>{r.http_status ?? '—'}</td>
            <td>{r.duration_ms}</td>
          </tr>
        ))}</tbody>
      </table></div>}
    </div>
  );
}

export function TamreerTab({ manager, setup, services }: { manager: boolean; setup: any; services: { id: string; name: { en: string } }[] }) {
  const s = setup.draft;
  const t = { ...TAMREER_DEFAULTS, ...(s.tamreer || {}) };
  const change = (p: Partial<typeof t>) => setup.change({ ...s, tamreer: { ...t, ...p } });
  const savedOn = !!(setup.draft && (setup as any).draft.tamreer?.enabled) && !setup.dirty;
  return (
    <div class="stack">
      <div class="card stack">
        <p class="muted small">Tamreer is the API of Muqeem's Visa Validity Portal. It answers whether a resident's exit/re-entry visa or a visitor's visit visa lets the person enter Saudi Arabia. It does not issue or extend visas: those requests still go to your team. Fees are charged by Tamreer per check from your prepaid package.</p>
        <Toggle checked={t.enabled} disabled={!manager} label={t.enabled ? 'On: staff can run checks' : 'Off: no checks are sent to Tamreer'} onChange={(v) => change({ enabled: v })} />
        <Toggle checked={t.publicCheck} disabled={!manager} label={t.publicCheck ? 'Website visitors can check a visa on the visa page' : 'Checks only from this admin panel'} onChange={(v) => change({ publicCheck: v })} />
        {t.publicCheck && <Toggle checked={t.publicReport} disabled={!manager} label={t.publicReport ? 'Visitors see every detail and can download or print the report' : 'Visitors see only the decision, status, type and dates (no name, passport or birth date, no report)'} onChange={(v) => change({ publicReport: v })} />}
        {t.publicCheck && <p class="muted small">A visitor has to give two matching details of the visa first. One number can be checked 6 times a day. Check that your Tamreer terms allow offering checks to the public.</p>}
        <div class="grid g3">
          <Field label="Environment" hint="Test uses Tamreer's mocked data (see the guide's test data); live uses real visas."><Select value={t.environment} options={[['test', 'Test'], ['production', 'Live (production)']]} disabled={!manager} onChange={(v) => change({ environment: v })} /></Field>
          <Field label="Daily limit (all checks)" hint="Protects your prepaid balance. Resets at midnight UTC."><Num value={t.dailyLimit} min={1} max={100000} onInput={(v) => change({ dailyLimit: v })} /></Field>
          <Field label="Checks per visitor per hour"><Num value={t.perVisitorPerHour} min={1} max={50} onInput={(v) => change({ perVisitorPerHour: v })} /></Field>
          <Field label="After a check, offer" hint="The request form opens with this service chosen."><Select value={t.followUpService} options={[['', 'Nothing'], ...services.map((x) => [x.id, x.name.en || x.id] as [string, string])]} disabled={!manager} onChange={(v) => change({ followUpService: v })} /></Field>
          {t.environment === 'test' && <Field label="Test: sign in on" hint="Only Tamreer's production sign-in answered publicly when this was built. Switch if the test sign-in works for you."><Select value={t.testSignIn} options={[['production', 'Production host (default)'], ['test', 'Test host']]} disabled={!manager} onChange={(v) => change({ testSignIn: v })} /></Field>}
        </div>
        {setup.dirty && <p class="muted small">Save the changes (button above) to apply them.</p>}
      </div>
      <Keys manager={manager} />
      {manager && <StaffCheck enabled={savedOn} />}
      <CheckLog />
    </div>
  );
}
