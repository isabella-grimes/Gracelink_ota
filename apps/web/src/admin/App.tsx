/** GraceLink admin panel (client-only SPA). Hash routing keeps it a single static page. */
import { useEffect, useState } from 'preact/hooks';
import { ApiError, can, get, post, setCsrf, type TwoStep, type User } from './api';
import { ErrorBox, Field, Text, useAsync } from './ui';
import { page } from './page';
import { animateLogoMarks, logoMark } from '../lib/logo-mark';
import { Icon } from './icons';
import { CodeField } from './CodeField';

const Dashboard = page(() => import('./Dashboard').then((m) => m.default));
const Connectors = page(() => import('./Connectors').then((m) => m.default));
const HotelApis = page(() => import('./HotelApis').then((m) => m.default));
const Partners = page(() => import('./Partners').then((m) => m.default));
const ConnectorEditor = page(() => import('./ConnectorEditor').then((m) => m.default));
const Content = page(() => import('./Content').then((m) => m.default));
const OwnBooking = page(() => import('./OwnBooking').then((m) => m.default));
const VisaServices = page(() => import('./VisaServices').then((m) => m.default));
const Settings = page(() => import('./Settings').then((m) => m.default));
const Logs = page(() => import('./Logs').then((m) => m.default));
const Crm = page(() => import('./Crm').then((m) => m.default));
const Users = page(() => import('./Users').then((m) => m.default));
const Account = page(() => import('./TwoStep').then((m) => m.default));
const TwoStepSetup = page(() => import('./TwoStep').then((m) => m.TwoStepSetup));
const SalesOverview = page(() => import('./Sales').then((m) => m.SalesOverview));
const Bookings = page(() => import('./Sales').then((m) => m.Bookings));
const BookingDetail = page(() => import('./Sales').then((m) => m.BookingDetail));
const Invoices = page(() => import('./Sales').then((m) => m.Invoices));
const Accounting = page(() => import('./Sales').then((m) => m.Accounting));
const Selling = page(() => import('./Selling').then((m) => m.Selling));
const Payments = page(() => import('./Selling').then((m) => m.Payments));
const Suppliers = page(() => import('./Selling').then((m) => m.Suppliers));

function useHash() {
  const [hash, setHash] = useState(location.hash.slice(1) || '/dashboard');
  useEffect(() => {
    const on = () => { setHash(location.hash.slice(1) || '/dashboard'); window.scrollTo(0, 0); };
    window.addEventListener('hashchange', on);
    return () => window.removeEventListener('hashchange', on);
  }, []);
  return hash;
}

function Login({ onLogin }: { onLogin: (u: User, t: TwoStep) => void }) {
  const [needsSetup, setNeedsSetup] = useState<boolean | null>(null);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [setupToken, setSetupToken] = useState('');
  /** the password was right: now the code */
  const [step, setStep] = useState<'' | 'app' | 'recovery'>('');
  const [code, setCode] = useState('');
  const a = useAsync<void>();
  useEffect(() => { get('/setup').then((r) => setNeedsSetup(r.needsSetup)).catch(() => setNeedsSetup(false)); }, []);
  useEffect(() => animateLogoMarks(), []);
  const submit = (e: Event) => {
    e.preventDefault();
    a.run(async () => {
      if (step) {
        const r = await post('/login/code', { code }).catch((err) => { setCode(''); if ((err as ApiError).code === 'start_again') setStep(''); throw err; });
        setCsrf(r.csrfToken);
        return onLogin(r.user, r.twoStep);
      }
      if (needsSetup) { await post('/setup', { setupToken, email, password }); setNeedsSetup(false); }
      const r = await post('/login', { email, password });
      setPassword('');
      if (r.twoStep === true) { setCode(''); return setStep('app'); }
      setCsrf(r.csrfToken);
      onLogin(r.user, r.twoStep);
    });
  };
  return (
    <div class="login">
      <form class="card" onSubmit={submit}>
        <div class="login-logo">
          <span dangerouslySetInnerHTML={{ __html: logoMark('blue') }} />
          <img src="/brand/wordmark-blue-tag.webp" width="480" height="123" alt="GraceLink Travel & Tourism" />
        </div>
        <div class="brand-a">Admin</div>
        <h1>{step ? 'Enter your code' : needsSetup ? 'Create the super admin' : 'Sign in'}</h1>
        {step && (<>
          <p class="muted">{step === 'app' ? 'Open the authenticator app on your phone and enter the 6 digits for “GraceLink Admin”.' : 'Enter one of the recovery codes you saved. Each works once.'}</p>
          <CodeField key={step} value={code} onInput={setCode} recovery={step === 'recovery'} focus />
          <ErrorBox error={a.error} />
          <button class="b primary" disabled={a.busy || code.replace(/[\s-]/g, '').length < (step === 'app' ? 6 : 10)}>{a.busy ? '…' : 'Sign in'}</button>
          <div class="row between">
            <button type="button" class="linkish" onClick={() => { a.setError(null); setCode(''); setStep(step === 'app' ? 'recovery' : 'app'); }}>{step === 'app' ? 'Use a recovery code' : 'Use my app'}</button>
            <button type="button" class="linkish" onClick={() => { a.setError(null); setStep(''); }}>Back</button>
          </div>
        </>)}
        {!step && (<>
        {needsSetup && <p class="muted">First run. Enter the setup token: on your own server it was printed at the end of the install, and is <code>SETUP_TOKEN</code> in <code>deploy/server/.env</code> (show it with <code>sudo grep SETUP_TOKEN deploy/server/.env</code>). On Cloudflare it is the <code>SETUP_TOKEN</code> secret you set.</p>}
        {needsSetup && <Field label="Setup token"><Text type="password" value={setupToken} onInput={setSetupToken} /></Field>}
        <Field label="Email"><Text type="email" value={email} onInput={setEmail} autocomplete="username" /></Field>
        <Field label="Password" hint={needsSetup ? 'At least 12 characters' : undefined}><Text type="password" value={password} onInput={setPassword} autocomplete={needsSetup ? 'new-password' : 'current-password'} /></Field>
        <ErrorBox error={a.error} />
        <button class="b primary" disabled={a.busy}>{a.busy ? '…' : needsSetup ? 'Create & sign in' : 'Sign in'}</button>
        </>)}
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
  const [twoStep, setTwoStep] = useState<TwoStep>({ on: true, on_at: null, recovery_left: 10, required: false });
  const [later, setLater] = useState(() => sessionStorage.getItem('gl_2fa_later') === '1');
  const hash = useHash();
  const [menu, setMenu] = useState(false);
  useEffect(() => setMenu(false), [hash]);
  useEffect(() => {
    get('/me').then((r) => { setCsrf(r.csrfToken); setTwoStep(r.twoStep); setUser(r.user); }).catch(() => setUser(null)).finally(() => setChecked(true));
    const out = () => setUser(null);
    // a super admin made two-step login a must while this person was signed in
    const must = () => { get('/me').then((r) => setTwoStep(r.twoStep)).catch(() => {}); };
    window.addEventListener('gl:logout', out);
    window.addEventListener('gl:two-step', must);
    return () => { window.removeEventListener('gl:logout', out); window.removeEventListener('gl:two-step', must); };
  }, []);
  useEffect(() => { if (user) animateLogoMarks(); }, [user]);
  if (!checked) return <div class="login"><p class="muted">Loading…</p></div>;
  if (!user) return <Login onLogin={(u, t) => { setTwoStep(t); setUser(u); }} />;
  const signOut = async () => { await post('/logout').catch(() => {}); setUser(null); };
  if (twoStep.required && !twoStep.on) {
    return (
      <div class="login">
        <div class="card wide">
          <h1>Set up your authenticator app</h1>
          <p class="muted">Everyone who works in this admin needs two-step login: a code from an app on your phone after the password.</p>
          <TwoStepSetup user={user} onDone={() => { get('/me').then((r) => setTwoStep(r.twoStep)).catch(() => setUser(null)); }} />
          <div><button type="button" class="linkish" onClick={signOut}>Sign out</button></div>
        </div>
      </div>
    );
  }

  const [path, qs = ''] = hash.split('?');
  const query = new URLSearchParams(qs);
  const [, section, id, sub] = path.split('/');
  let shown;
  switch (section) {
    case 'sales': shown = <SalesOverview />; break;
    case 'bookings': shown = id ? <BookingDetail key={id} id={id} user={user} /> : <Bookings key={qs} query={query} />; break;
    case 'invoices': shown = <Invoices />; break;
    case 'accounting': shown = <Accounting key={(id || '') + qs} tab={id} user={user} query={query} />; break;
    case 'selling': shown = <Selling tab={id} user={user} />; break;
    case 'payments': shown = <Payments user={user} />; break;
    case 'suppliers': shown = <Suppliers />; break;
    case 'connectors': shown = id ? <ConnectorEditor key={id} id={id} user={user} tab={sub} /> : <Connectors user={user} />; break;
    case 'partners': shown = <Partners key={id || ''} user={user} open={id} />; break;
    case 'hotels': shown = <HotelApis user={user} />; break;
    case 'visa': shown = <VisaServices user={user} tab={id} />; break;
    case 'own': shown = <OwnBooking user={user} tab={id} />; break;
    case 'content': shown = <Content user={user} tab={id} />; break;
    case 'settings': shown = <Settings user={user} />; break;
    case 'logs': shown = <Logs key={id || ''} tab={id} />; break;
    case 'crm': shown = <Crm id={id} user={user} />; break;
    case 'users': shown = <Users user={user} />; break;
    case 'account': shown = <Account user={user} state={twoStep} onState={setTwoStep} />; break;
    default: shown = <Dashboard />;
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
          <span dangerouslySetInnerHTML={{ __html: logoMark('gold') }} />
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
            <a class="b ghost sm" href="#/account">My account</a>
            <button class="b ghost sm" onClick={signOut}>Sign out</button>
            <a class="b ghost sm" href="/" target="_blank" rel="noopener">View site <Icon name="external" size={14} /></a>
          </div>
        </div>
      </aside>
      <main class="main">
        {!twoStep.on && !later && section !== 'account' && (
          <div class="card info remind">
            <div><strong>Protect this admin with an authenticator app.</strong> <span class="muted">Anyone with your password can sign in now. It takes a minute to set up.</span></div>
            <div class="row"><a class="b primary sm" href="#/account">Set up</a><button class="b ghost sm" onClick={() => { sessionStorage.setItem('gl_2fa_later', '1'); setLater(true); }}>Later</button></div>
          </div>
        )}
        {shown}
      </main>
    </div>
  );
}
