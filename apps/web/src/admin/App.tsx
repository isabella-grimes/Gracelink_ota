/** GraceLink admin panel (client-only SPA). Hash routing keeps it a single static page. */
import { useEffect, useState } from 'preact/hooks';
import { can, get, post, setCsrf, type User } from './api';
import { ErrorBox, Field, Text, useAsync } from './ui';
import Dashboard from './Dashboard';
import Connectors from './Connectors';
import HotelApis from './HotelApis';
import Partners from './Partners';
import ConnectorEditor from './ConnectorEditor';
import Content from './Content';
import OwnBooking from './OwnBooking';
import VisaServices from './VisaServices';
import Settings from './Settings';
import { logoMarkSvg, pauseLogoMarks } from '../lib/logo-mark';
import Logs from './Logs';
import Crm from './Crm';
import Users from './Users';
import { Accounting, BookingDetail, Bookings, Invoices, SalesOverview } from './Sales';
import { Payments, Selling, Suppliers } from './Selling';
import { Icon } from './icons';

function useHash() {
  const [hash, setHash] = useState(location.hash.slice(1) || '/dashboard');
  useEffect(() => {
    const on = () => { setHash(location.hash.slice(1) || '/dashboard'); window.scrollTo(0, 0); };
    window.addEventListener('hashchange', on);
    return () => window.removeEventListener('hashchange', on);
  }, []);
  return hash;
}

function Login({ onLogin }: { onLogin: (u: User) => void }) {
  const [needsSetup, setNeedsSetup] = useState<boolean | null>(null);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [setupToken, setSetupToken] = useState('');
  const a = useAsync<void>();
  useEffect(() => { get('/setup').then((r) => setNeedsSetup(r.needsSetup)).catch(() => setNeedsSetup(false)); }, []);
  useEffect(() => pauseLogoMarks(), []);
  const submit = (e: Event) => {
    e.preventDefault();
    a.run(async () => {
      if (needsSetup) await post('/setup', { setupToken, email, password });
      const r = await post('/login', { email, password });
      setCsrf(r.csrfToken);
      onLogin(r.user);
    });
  };
  return (
    <div class="login">
      <form class="card" onSubmit={submit}>
        <div class="login-logo">
          <span dangerouslySetInnerHTML={{ __html: logoMarkSvg('blue', 'glm-login') }} />
          <img src="/brand/wordmark-blue-tag.webp" width="480" height="123" alt="GraceLink Travel & Tourism" />
        </div>
        <div class="brand-a">Admin</div>
        <h1>{needsSetup ? 'Create the super admin' : 'Sign in'}</h1>
        {needsSetup && <p class="muted">First run. Enter the setup token: on your own server it was printed at the end of the install, and is <code>SETUP_TOKEN</code> in <code>deploy/server/.env</code> (show it with <code>sudo grep SETUP_TOKEN deploy/server/.env</code>). On Cloudflare it is the <code>SETUP_TOKEN</code> secret you set.</p>}
        {needsSetup && <Field label="Setup token"><Text type="password" value={setupToken} onInput={setSetupToken} /></Field>}
        <Field label="Email"><Text type="email" value={email} onInput={setEmail} autocomplete="username" /></Field>
        <Field label="Password" hint={needsSetup ? 'At least 12 characters' : undefined}><Text type="password" value={password} onInput={setPassword} autocomplete={needsSetup ? 'new-password' : 'current-password'} /></Field>
        <ErrorBox error={a.error} />
        <button class="b primary" disabled={a.busy}>{a.busy ? '…' : needsSetup ? 'Create & sign in' : 'Sign in'}</button>
      </form>
    </div>
  );
}

type NavItem = { path: string; label: string; icon: string; min?: 'manager' | 'super_admin' };
const NAV: { group: string; items: NavItem[] }[] = [
  { group: 'Customers', items: [
    { path: '/crm', label: 'CRM', icon: 'crm' },
  ] },
  { group: 'Sales', items: [
    { path: '/sales', label: 'Sales overview', icon: 'sales' },
    { path: '/bookings', label: 'Bookings', icon: 'bookings' },
    { path: '/invoices', label: 'Invoices', icon: 'invoices' },
    { path: '/accounting', label: 'Accounting', icon: 'accounting' },
  ] },
  { group: 'Selling setup', items: [
    { path: '/selling', label: 'Selling & pricing', icon: 'selling' },
    { path: '/payments', label: 'Payments', icon: 'payments' },
    { path: '/suppliers', label: 'Booking suppliers', icon: 'suppliers' },
  ] },
  { group: 'Search & partners', items: [
    { path: '/dashboard', label: 'Revenue & analytics', icon: 'analytics' },
    { path: '/partners', label: 'Partner APIs', icon: 'partners' },
    { path: '/connectors', label: 'All connectors', icon: 'connectors' },
    { path: '/hotels', label: 'Hotel APIs', icon: 'hotels' },
    { path: '/own', label: 'GraceLink fares', icon: 'own' },
    { path: '/visa', label: 'Visa & services', icon: 'visa' },
  ] },
  { group: 'Site', items: [
    { path: '/content', label: 'Content', icon: 'content' },
    { path: '/settings', label: 'Settings', icon: 'settings' },
  ] },
  { group: 'System', items: [
    { path: '/logs', label: 'Logs', icon: 'logs' },
    { path: '/users', label: 'Users & audit', icon: 'users', min: 'manager' },
  ] },
];

export default function App() {
  const [user, setUser] = useState<User | null>(null);
  const [checked, setChecked] = useState(false);
  const hash = useHash();
  const [menu, setMenu] = useState(false);
  useEffect(() => setMenu(false), [hash]);
  useEffect(() => {
    get('/me').then((r) => { setCsrf(r.csrfToken); setUser(r.user); }).catch(() => setUser(null)).finally(() => setChecked(true));
    const out = () => setUser(null);
    window.addEventListener('gl:logout', out);
    return () => window.removeEventListener('gl:logout', out);
  }, []);
  useEffect(() => { if (user) pauseLogoMarks(); }, [user]);
  if (!checked) return <div class="login"><p class="muted">Loading…</p></div>;
  if (!user) return <Login onLogin={setUser} />;

  const [path, qs = ''] = hash.split('?');
  const query = new URLSearchParams(qs);
  const [, section, id, sub] = path.split('/');
  let page;
  switch (section) {
    case 'sales': page = <SalesOverview />; break;
    case 'bookings': page = id ? <BookingDetail key={id} id={id} user={user} /> : <Bookings key={qs} query={query} />; break;
    case 'invoices': page = <Invoices />; break;
    case 'accounting': page = <Accounting key={(id || '') + qs} tab={id} user={user} query={query} />; break;
    case 'selling': page = <Selling tab={id} user={user} />; break;
    case 'payments': page = <Payments user={user} />; break;
    case 'suppliers': page = <Suppliers />; break;
    case 'connectors': page = id ? <ConnectorEditor key={id} id={id} user={user} tab={sub} /> : <Connectors user={user} />; break;
    case 'partners': page = <Partners key={id || ''} user={user} open={id} />; break;
    case 'hotels': page = <HotelApis user={user} />; break;
    case 'visa': page = <VisaServices user={user} tab={id} />; break;
    case 'own': page = <OwnBooking user={user} tab={id} />; break;
    case 'content': page = <Content user={user} tab={id} />; break;
    case 'settings': page = <Settings user={user} />; break;
    case 'logs': page = <Logs key={id || ''} tab={id} />; break;
    case 'crm': page = <Crm id={id} user={user} />; break;
    case 'users': page = <Users user={user} />; break;
    default: page = <Dashboard />;
  }
  const current = '/' + (id === 'new-hotels' ? 'hotels' : section || 'dashboard');
  return (
    <div class={'shell' + (menu ? ' menu-open' : '')}>
      <header class="topbar">
        <button class="b ghost menu-btn" aria-expanded={menu} aria-controls="admin-nav" onClick={() => setMenu(!menu)}><Icon name={menu ? 'close' : 'menu'} /> <span>Menu</span></button>
        <img src="/brand/wordmark-gold.webp" width="480" height="90" alt="GraceLink Travel & Tourism" />
      </header>
      <aside class="side" id="admin-nav">
        <div class="brand-a brand-side">
          <span dangerouslySetInnerHTML={{ __html: logoMarkSvg('gold', 'glm-side') }} />
          <img src="/brand/wordmark-gold.webp" width="480" height="90" alt="GraceLink Travel & Tourism" />
        </div>
        <nav aria-label="Admin">
          {NAV.map((g) => {
            const items = g.items.filter((n) => !n.min || can(user, n.min));
            return items.length > 0 && (
              <div class="nav-group">
                <div class="nav-h">{g.group}</div>
                {items.map((n) => (
                  <a href={'#' + n.path} class={current === n.path ? 'on' : ''} aria-current={current === n.path ? 'page' : undefined}><Icon name={n.icon} /> <span>{n.label}</span></a>
                ))}
              </div>
            );
          })}
        </nav>
        <div class="me">
          <div class="me-name">{user.name || user.email}</div>
          <div class="muted">{user.role.replace('_', ' ')}</div>
          <div class="row">
            <button class="b ghost sm" onClick={async () => { await post('/logout').catch(() => {}); setUser(null); }}>Sign out</button>
            <a class="b ghost sm" href="/" target="_blank" rel="noopener">View site <Icon name="external" size={14} /></a>
          </div>
        </div>
      </aside>
      <main class="main">{page}</main>
    </div>
  );
}
