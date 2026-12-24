/**
 * My account: password, and two-step login with an authenticator app. The QR code is drawn here in the
 * browser: the app's secret is never sent to a QR service or anywhere else.
 */
import { useState } from 'preact/hooks';
import { encode } from 'uqr';
import { get, post, type TwoStep, type User } from './api';
import { Badge, ErrorBox, Field, fmtDate, Text, useAsync } from './ui';

/** One field for the 6-digit code; phones offer the code from the app by themselves. */
export function CodeField(p: { value: string; onInput: (v: string) => void; recovery?: boolean; focus?: boolean; label?: string }) {
  return (
    <Field label={p.label || (p.recovery ? 'Recovery code' : 'Code from your app')}>
      <input class="code-in mono" value={p.value} autocomplete="one-time-code" inputMode={p.recovery ? 'text' : 'numeric'} maxLength={p.recovery ? 12 : 7} placeholder={p.recovery ? 'XXXXX-XXXXX' : '000000'}
        spellcheck={false} autocapitalize="characters" ref={(el) => { if (el && p.focus && !el.dataset.f) { el.dataset.f = '1'; el.focus(); } }} onInput={(e) => p.onInput((e.target as HTMLInputElement).value)} />
    </Field>
  );
}

function Qr({ text }: { text: string }) {
  const { data, size } = encode(text, { ecc: 'M', border: 4 });
  const d = data.map((row, y) => row.map((on, x) => (on ? `M${x} ${y}h1v1h-1z` : '')).join('')).join('');
  return <svg class="qr" viewBox={`0 0 ${size} ${size}`} shape-rendering="crispEdges" role="img" aria-label="QR code for your authenticator app"><rect width={size} height={size} fill="#fff" /><path d={d} fill="#0e1735" /></svg>;
}

function RecoveryCodes({ codes, email, onDone }: { codes: string[]; email: string; onDone: () => void }) {
  const [saved, setSaved] = useState(false);
  const [copied, setCopied] = useState(false);
  const text = `GraceLink Admin: recovery codes for ${email}\r\nMade on ${new Date().toISOString().slice(0, 10)}. Each code works once, instead of the code from your app.\r\n\r\n${codes.join('\r\n')}\r\n`;
  const download = () => {
    const url = URL.createObjectURL(new Blob([text], { type: 'text/plain' }));
    const a = Object.assign(document.createElement('a'), { href: url, download: 'gracelink-recovery-codes.txt' });
    a.click(); setTimeout(() => URL.revokeObjectURL(url), 1000); setSaved(true);
  };
  return (
    <div class="stack">
      <h3>Save your recovery codes</h3>
      <p class="muted">If you lose your phone, one of these codes lets you in. Each works once. They are shown only now, so keep them somewhere safe, not on the same phone.</p>
      <ol class="rcodes mono">{codes.map((c) => <li>{c}</li>)}</ol>
      <div class="row wrap">
        <button type="button" class="b" onClick={download}>Download</button>
        <button type="button" class="b" onClick={() => navigator.clipboard.writeText(text).then(() => { setCopied(true); setSaved(true); })}>{copied ? 'Copied' : 'Copy'}</button>
      </div>
      <label class="check"><input type="checkbox" checked={saved} onChange={(e) => setSaved((e.target as HTMLInputElement).checked)} /> I have saved these codes</label>
      <div><button type="button" class="b primary" disabled={!saved} onClick={onDone}>Done</button></div>
    </div>
  );
}

/** Password → scan → first code → recovery codes. Also used for moving to a new phone (then the old app's code is asked too). */
export function TwoStepSetup({ user, moving, onDone, onCancel }: { user: User; moving?: boolean; onDone: () => void; onCancel?: () => void }) {
  const [password, setPassword] = useState('');
  const [old, setOld] = useState('');
  const [code, setCode] = useState('');
  const [setup, setSetup] = useState<{ secret: string; uri: string } | null>(null);
  const [codes, setCodes] = useState<string[] | null>(null);
  const a = useAsync<void>();
  if (codes) return <RecoveryCodes codes={codes} email={user.email} onDone={onDone} />;
  if (!setup) {
    return (
      <form class="stack" onSubmit={(e) => { e.preventDefault(); a.run(async () => { setSetup(await post('/me/two-step/start', { password, code: old })); setPassword(''); setOld(''); }); }}>
        <p class="muted">You need an authenticator app on your phone, such as Google Authenticator or Microsoft Authenticator (both free).</p>
        <input type="email" class="sr" autocomplete="username" value={user.email} readOnly tabIndex={-1} aria-hidden="true" />
        <Field label="Your password"><Text type="password" value={password} onInput={setPassword} autocomplete="current-password" /></Field>
        {moving && <CodeField label="Code from your current app (or a recovery code)" recovery value={old} onInput={setOld} />}
        <ErrorBox error={a.error} />
        <div class="row"><button class="b primary" disabled={a.busy || !password || (moving && old.length < 6)}>{a.busy ? '…' : 'Continue'}</button>{onCancel && <button type="button" class="b ghost" onClick={onCancel}>Cancel</button>}</div>
      </form>
    );
  }
  return (
    <form class="stack" onSubmit={(e) => { e.preventDefault(); a.run(async () => { setCodes((await post('/me/two-step/confirm', { code })).recovery_codes); }); }}>
      <div class="qr-row">
        <Qr text={setup.uri} />
        <div class="stack">
          <p><strong>1.</strong> Open your authenticator app, add an account and scan this code.</p>
          <p class="small muted">On this phone already? <a href={setup.uri}>Open it in my app</a>. Cannot scan? Type this key:</p>
          <code class="secret">{setup.secret.match(/.{4}/g)!.join(' ')}</code>
          <p><strong>2.</strong> Enter the 6 digits the app shows for “GraceLink Admin”.</p>
        </div>
      </div>
      <CodeField value={code} onInput={setCode} focus />
      <ErrorBox error={a.error} />
      <div class="row"><button class="b primary" disabled={a.busy || code.replace(/\D/g, '').length !== 6}>{a.busy ? '…' : moving ? 'Switch to this phone' : 'Turn on'}</button>{onCancel && <button type="button" class="b ghost" onClick={onCancel}>Cancel</button>}</div>
    </form>
  );
}

function AuthenticatorCard({ user, state, reload }: { user: User; state: TwoStep; reload: () => Promise<void> }) {
  const [mode, setMode] = useState<'' | 'setup' | 'move' | 'codes' | 'off'>('');
  const [password, setPassword] = useState('');
  const [code, setCode] = useState('');
  const [codes, setCodes] = useState<string[] | null>(null);
  const a = useAsync<void>();
  const open = (m: typeof mode) => { setMode(m); setPassword(''); setCode(''); setCodes(null); a.setError(null); };
  const done = async () => { await reload(); open(''); };
  return (
    <section class="card stack">
      <div class="row between wrap"><h2>Authenticator app</h2>{state.on ? <Badge tone="ok">On</Badge> : mode === '' ? <Badge tone="warn">Off</Badge> : null}</div>
      {mode === '' && !state.on && (<>
        <p class="muted">Two-step login: after your password, you also enter a 6-digit code from an app on your phone. Someone who finds out your password still cannot get in.</p>
        <div><button class="b primary" onClick={() => open('setup')}>Set up</button></div>
      </>)}
      {mode === '' && state.on && (<>
        <p class="muted">On since {fmtDate(state.on_at)}. Your login asks for a code from your app after the password.</p>
        <p class={state.recovery_left < 3 ? 'warn-box' : 'muted'}>{state.recovery_left === 0 ? 'You have no recovery codes left. Make new ones now, or a lost phone locks you out.' : `${state.recovery_left} of 10 recovery codes left.`}</p>
        <div class="row wrap">
          <button class="b" onClick={() => open('move')}>Move to a new phone</button>
          <button class="b" onClick={() => open('codes')}>New recovery codes</button>
          {!state.required && <button class="b ghost danger" onClick={() => open('off')}>Turn off</button>}
        </div>
        {state.required && <p class="muted small">Two-step login is required for everyone, so it cannot be turned off here.</p>}
      </>)}
      {(mode === 'setup' || mode === 'move') && <TwoStepSetup user={user} moving={mode === 'move'} onDone={done} onCancel={() => open('')} />}
      {mode === 'codes' && (codes ? <RecoveryCodes codes={codes} email={user.email} onDone={done} /> : (
        <form class="stack" onSubmit={(e) => { e.preventDefault(); a.run(async () => { setCodes((await post('/me/two-step/recovery-codes', { code })).recovery_codes); }); }}>
          <p class="muted">Your old recovery codes stop working.</p>
          <CodeField value={code} onInput={setCode} focus />
          <ErrorBox error={a.error} />
          <div class="row"><button class="b primary" disabled={a.busy || code.length < 6}>Make new codes</button><button type="button" class="b ghost" onClick={() => open('')}>Cancel</button></div>
        </form>
      ))}
      {mode === 'off' && (
        <form class="stack" onSubmit={(e) => { e.preventDefault(); a.run(async () => { await post('/me/two-step/off', { password, code }); await done(); }); }}>
          <p class="warn-box">After this, your password alone is enough to sign in.</p>
          <Field label="Your password"><Text type="password" value={password} onInput={setPassword} autocomplete="current-password" /></Field>
          <CodeField label="Code from your app (or a recovery code)" recovery value={code} onInput={setCode} />
          <ErrorBox error={a.error} />
          <div class="row"><button class="b danger" disabled={a.busy || !password || code.length < 6}>Turn off two-step login</button><button type="button" class="b ghost" onClick={() => open('')}>Cancel</button></div>
        </form>
      )}
    </section>
  );
}

export default function Account({ user, state, onState }: { user: User; state: TwoStep; onState: (s: TwoStep) => void }) {
  const [pw, setPw] = useState({ current: '', next: '' });
  const [msg, setMsg] = useState('');
  const p = useAsync<void>();
  return (
    <div class="account">
      <header class="ph"><div><h1>My account</h1><p class="muted">{user.name ? `${user.name}, ` : ''}{user.email}</p></div></header>
      <AuthenticatorCard user={user} state={state} reload={async () => onState((await get('/me')).twoStep)} />
      <section class="card">
        <form class="stack" onSubmit={(e) => { e.preventDefault(); setMsg(''); p.run(async () => { await post('/me/password', pw); setPw({ current: '', next: '' }); setMsg('Password changed. Your other devices were signed out.'); }); }}>
          <h2>Password</h2>
          <input type="email" class="sr" autocomplete="username" value={user.email} readOnly tabIndex={-1} aria-hidden="true" />
          <div class="grid g3">
            <Field label="Current password"><Text type="password" value={pw.current} onInput={(v) => setPw({ ...pw, current: v })} autocomplete="current-password" /></Field>
            <Field label="New password" hint="At least 12 characters"><Text type="password" value={pw.next} onInput={(v) => setPw({ ...pw, next: v })} autocomplete="new-password" /></Field>
          </div>
          <ErrorBox error={p.error} />
          {msg && <p role="status">{msg}</p>}
          <div><button class="b" disabled={!pw.current || pw.next.length < 12 || p.busy}>Change password</button></div>
        </form>
      </section>
    </div>
  );
}
