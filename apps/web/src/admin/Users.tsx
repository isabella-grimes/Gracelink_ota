/** Users & roles (super admin) and the audit log (manager+). */
import { useEffect, useState } from 'preact/hooks';
import { can, get, post, put, type User } from './api';
import { Badge, ErrorBox, Field, Select, Text, Toggle, fmtDate, useAsync } from './ui';

const ROLES: [string, string][] = [['viewer', 'Viewer: read-only'], ['manager', 'Manager: connectors, content, settings'], ['super_admin', 'Super admin: everything incl. users']];

function UserAdmin({ me }: { me: User }) {
  const [rows, setRows] = useState<any[] | null>(null);
  const [required, setRequired] = useState(false);
  const [nu, setNu] = useState({ email: '', name: '', role: 'viewer', password: '' });
  const a = useAsync<void>();
  const load = () => a.run(async () => { const r = await get('/users'); setRows(r.users); setRequired(r.two_step_required); });
  useEffect(() => { load(); }, []);
  const update = (id: string, patch: any) => a.run(async () => { await put(`/users/${id}`, patch); await load(); });
  return (
    <section class="card stack">
      <h2>Users</h2>
      <ErrorBox error={a.error} />
      {rows && (
        <div class="sub-card stack">
          <Toggle checked={required} disabled={a.busy} label="Everyone must use an authenticator app" onChange={(v) => a.run(async () => { setRequired((await put('/two-step/required', { required: v })).required); })} />
          <p class="muted small">Whoever has none yet sets it up at the next sign-in and can do nothing else before. Set up your own first, under <a href="#/account">My account</a>.</p>
        </div>
      )}
      <div class="scroll-x"><table class="t users">
        <thead><tr><th>User</th><th>Role</th><th>Last sign-in</th><th>Status</th><th>Authenticator app</th><th></th></tr></thead>
        <tbody>
          {rows?.map((u) => (
            <tr>
              <td><strong>{u.email}</strong><div class="muted small">{u.name || ''}</div></td>
              <td><Select value={u.role} options={ROLES.map(([k]) => k)} disabled={u.id === me.id} onChange={(v) => update(u.id, { role: v })} /></td>
              <td data-l="Last sign-in">{fmtDate(u.last_login_at)}</td>
              <td>{u.disabled ? <Badge tone="bad">disabled</Badge> : u.locked_until && u.locked_until > Date.now() ? <Badge tone="warn">locked</Badge> : <Badge tone="ok">active</Badge>}</td>
              <td data-l="Authenticator app">{u.two_step ? <Badge tone="ok">on</Badge> : <Badge tone="warn">off</Badge>}</td>
              <td class="actions">
                {u.id !== me.id && <button class="b ghost sm" onClick={() => update(u.id, { disabled: !u.disabled })}>{u.disabled ? 'Enable' : 'Disable'}</button>}
                {u.id === me.id ? <a class="b ghost sm" href="#/account">My account</a> : <button class="b ghost sm" onClick={() => { const p = prompt('New password for ' + u.email + ' (at least 12 characters)'); if (p) update(u.id, { password: p }); }}>Reset password</button>}
                {u.id !== me.id && !!u.two_step && <button class="b ghost sm" onClick={() => { if (confirm(`Has ${u.email} lost their phone? This turns their authenticator app off and signs them out. Make sure the request really comes from them.`)) update(u.id, { reset_two_step: true }); }}>Reset authenticator app</button>}
              </td>
            </tr>
          ))}
        </tbody>
      </table></div>
      <h3>Add user</h3>
      <div class="grid g4">
        <Field label="Email"><Text type="email" value={nu.email} onInput={(v) => setNu({ ...nu, email: v })} /></Field>
        <Field label="Name"><Text value={nu.name} onInput={(v) => setNu({ ...nu, name: v })} /></Field>
        <Field label="Role"><Select value={nu.role} options={ROLES} onChange={(v) => setNu({ ...nu, role: v })} /></Field>
        <Field label="Initial password" hint="12+ characters; share it securely"><Text type="password" value={nu.password} onInput={(v) => setNu({ ...nu, password: v })} autocomplete="new-password" /></Field>
      </div>
      <div><button class="b primary" disabled={!nu.email || nu.password.length < 12 || a.busy} onClick={() => a.run(async () => { await post('/users', { ...nu, name: nu.name || undefined }); setNu({ email: '', name: '', role: 'viewer', password: '' }); await load(); })}>Add user</button></div>
    </section>
  );
}

function Audit() {
  const [rows, setRows] = useState<any[]>([]);
  const [more, setMore] = useState(false);
  const a = useAsync<void>();
  const load = (before?: number) => a.run(async () => {
    const r = (await get('/audit' + (before ? `?before=${before}` : ''))).audit;
    setRows(before ? [...rows, ...r] : r); setMore(r.length === 100);
  });
  useEffect(() => { load(); }, []);
  return (
    <section class="card stack">
      <h2>Audit log</h2>
      <p class="muted small">Every change to connectors, secrets, content, settings and users. Secret values are never recorded.</p>
      <ErrorBox error={a.error} />
      <div class="scroll-x"><table class="t compact">
        <thead><tr><th>Time</th><th>User</th><th>Action</th><th>Target</th><th>Details</th></tr></thead>
        <tbody>{rows.map((r) => (
          <tr><td class="nowrap">{fmtDate(r.created_at)}</td><td>{r.user_email || '—'}</td><td><code>{r.action}</code></td><td>{r.target_type ? `${r.target_type}:${r.target_id}` : '—'}</td><td class="mono small trunc" title={r.details || ''}>{r.details || ''}</td></tr>
        ))}</tbody>
      </table></div>
      {more && <div><button class="b ghost" onClick={() => load(rows[rows.length - 1].id)}>Load older</button></div>}
    </section>
  );
}

export default function Users({ user }: { user: User }) {
  return (
    <div>
      <header class="ph"><h1>Users & audit</h1></header>
      {can(user, 'super_admin') && <UserAdmin me={user} />}
      <Audit />
    </div>
  );
}
