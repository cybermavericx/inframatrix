import { Suspense, useEffect, useRef, useState, type KeyboardEvent } from 'react';
import { NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { api } from '../lib/api';
import { useAuth } from '../auth/AuthContext';
import { navResourcesForModule } from '../modules/resources';
import Security from '../pages/Security';
import Footer from './Footer';
import { useShortcuts } from '../hooks/useShortcuts';
import { ShortcutsHelp } from './ShortcutsHelp';
import { GettingStarted, TourHint, TourOverlay } from './Tour';
import { LESSONS, WELCOME, markTourDone, markTourSeen, pageTour, tourState, type Tour } from '../lib/tours';
import { getTheme, onThemeChange, setTheme, THEMES, type ThemeChoice } from '../lib/theme';

const LABELS: Record<string, string> = { infra: 'Infra', jobbag: 'JobBag' };
/** Lists that use more of a big screen (everything else keeps the 1280px reading width). */
const WIDE = ['/infra/projects', '/infra/monitoring', '/infra/integrations', '/infra/environments'];

function Swatches({ colours }: { colours: readonly string[] }) {
  return (
    <span className="theme-swatches" aria-hidden="true">
      {colours.map((c, i) => <span key={i} style={{ background: c }} />)}
    </span>
  );
}

/**
 * Top-bar theme menu: lists the colour themes with a preview; picking one applies it at once and is
 * remembered in this browser. Keyboard: ↑/↓/Home/End move, Enter/Space picks, Esc or Tab closes.
 */
function ThemeMenu() {
  const [theme, set] = useState<ThemeChoice>(getTheme());
  const [open, setOpen] = useState(false);
  const wrap = useRef<HTMLDivElement>(null);
  const btn = useRef<HTMLButtonElement>(null);
  const items = useRef<(HTMLButtonElement | null)[]>([]);
  useEffect(() => onThemeChange(set), []);
  useEffect(() => {
    if (!open) return;
    items.current[Math.max(0, THEMES.findIndex((t) => t.id === getTheme()))]?.focus();
    const away = (e: MouseEvent) => { if (!wrap.current?.contains(e.target as Node)) setOpen(false); };
    document.addEventListener('mousedown', away);
    return () => document.removeEventListener('mousedown', away);
  }, [open]);
  const current = THEMES.find((t) => t.id === theme) ?? THEMES[0];
  const close = (refocus: boolean) => { setOpen(false); if (refocus) btn.current?.focus(); };
  const onKey = (e: KeyboardEvent<HTMLUListElement>) => {
    const i = items.current.findIndex((el) => el === document.activeElement);
    const move = (n: number) => { e.preventDefault(); items.current[(n + THEMES.length) % THEMES.length]?.focus(); };
    if (e.key === 'ArrowDown') move(i + 1);
    else if (e.key === 'ArrowUp') move(i - 1);
    else if (e.key === 'Home') move(0);
    else if (e.key === 'End') move(THEMES.length - 1);
    else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close(true); }
    else if (e.key === 'Tab') close(false);
  };
  return (
    <div className="theme-menu" ref={wrap}>
      <button ref={btn} type="button" className="btn btn-ghost btn-sm theme-menu-btn" aria-haspopup="menu" aria-expanded={open}
        aria-label={`Colour theme: ${current.name}`} title="Colour theme" onClick={() => setOpen((o) => !o)}>
        <Swatches colours={current.swatches} /> {current.name}
      </button>
      {open && (
        <ul className="theme-menu-list" role="menu" aria-label="Colour theme" onKeyDown={onKey}>
          {THEMES.map((t, i) => (
            <li key={t.id} role="none">
              {t.id === 'system' && <div className="theme-menu-sep" role="separator" />}
              <button ref={(el) => { items.current[i] = el; }} type="button" role="menuitemradio" aria-checked={t.id === theme}
                className="theme-menu-item" tabIndex={-1} onClick={() => { setTheme(t.id); close(true); }}>
                <Swatches colours={t.swatches} />
                <span className="theme-name">{t.name}</span>
                {t.id === theme && <span className="theme-tick" aria-hidden="true">✓</span>}
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

type MfaPolicy = { mfaEnabled: boolean; mfaRequired: boolean; mfaRequiredBy: string | null };

/**
 * Top-bar Help menu (?): replay the welcome tour, take the tour of the screen you are on, or see the
 * keyboard shortcuts. Keyboard: ↑/↓ move, Enter picks, Esc or Tab closes.
 */
function HelpMenu({ page, onTour, onGuide, onShortcuts }: { page: Tour | null; onTour: (t: Tour) => void; onGuide: () => void; onShortcuts: () => void }) {
  const navigate = useNavigate();
  const [open, setOpen] = useState(false);
  const wrap = useRef<HTMLDivElement>(null);
  const btn = useRef<HTMLButtonElement>(null);
  const items = useRef<(HTMLButtonElement | null)[]>([]);
  const entries: { label: string; run: () => void }[] = [
    { label: 'Getting started (lessons)', run: onGuide },
    { label: 'User guide', run: () => navigate('/guide') },
    ...(page ? [{ label: `Lesson for this page: ${page.name}`, run: () => onTour(page) }] : []),
    { label: 'Keyboard shortcuts (?)', run: onShortcuts },
  ];
  useEffect(() => {
    if (!open) return;
    items.current[0]?.focus();
    const away = (e: MouseEvent) => { if (!wrap.current?.contains(e.target as Node)) setOpen(false); };
    document.addEventListener('mousedown', away);
    return () => document.removeEventListener('mousedown', away);
  }, [open]);
  const onKey = (e: KeyboardEvent<HTMLUListElement>) => {
    const i = items.current.findIndex((el) => el === document.activeElement);
    const move = (n: number) => { e.preventDefault(); items.current[(n + entries.length) % entries.length]?.focus(); };
    if (e.key === 'ArrowDown') move(i + 1);
    else if (e.key === 'ArrowUp') move(i - 1);
    else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); setOpen(false); btn.current?.focus(); }
    else if (e.key === 'Tab') setOpen(false);
  };
  return (
    <div className="help-menu" ref={wrap} data-tour="help">
      <button ref={btn} type="button" className="btn btn-ghost btn-sm" aria-haspopup="menu" aria-expanded={open}
        aria-label="Help" title="Help: tours and keyboard shortcuts" onClick={() => setOpen((o) => !o)}>?</button>
      {open && (
        <ul className="help-menu-list" role="menu" aria-label="Help" onKeyDown={onKey}>
          {entries.map((x, i) => (
            <li key={x.label} role="none">
              <button ref={(el) => { items.current[i] = el; }} type="button" role="menuitem" className="help-menu-item" tabIndex={-1}
                onClick={() => { setOpen(false); btn.current?.focus(); x.run(); }}>{x.label}</button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

export default function Shell() {
  const { user, ability, logout } = useAuth();
  const loc = useLocation();
  const modules = user?.modules ?? [];
  const shortcuts = useShortcuts(modules);
  // "/" and "/dashboard" are the Dashboard: no module tab is active there and no module sidebar shows
  const first = loc.pathname.split('/')[1] || '';
  const seg = first === 'dashboard' ? '' : first;
  const isAdmin = seg === 'admin';
  const activeModule = isAdmin ? '' : seg;
  const canUsers = ability.can('read', 'core.users');
  const sideResources = activeModule
    ? navResourcesForModule(activeModule).filter((r) => ability.can('read', r.resource))
    : [];
  const initial = (user?.email?.[0] ?? '?').toUpperCase();

  // Guided tours: the welcome tour once per user (this browser); a page tour is offered (not forced)
  // the first time that page is opened; the Help menu replays either at any time.
  const uid = user?.id;
  const page = pageTour(loc.pathname);
  const [tour, setTour] = useState<Tour | null>(null);
  const [guide, setGuide] = useState(false);
  // lessons seen / finished (read once from this browser), updated as they are opened and finished
  const [st, setSt] = useState(() => tourState(uid));
  const lessons = LESSONS.filter((l) => !l.can || l.can((a, r) => ability.can(a as never, r as never)));
  const welcomeSeen = st.seen.includes(WELCOME.id);
  useEffect(() => {
    if (!uid || welcomeSeen) return;
    // wait for the first screen to render its parts, then start
    const t = setTimeout(() => setTour((cur) => cur ?? WELCOME), 700);
    return () => clearTimeout(t);
  }, [uid, welcomeSeen]);
  const hint = uid && page && !tour && !guide && welcomeSeen && !st.seen.includes(page.id) && lessons.includes(page) ? page : null;
  const startTour = (t: Tour) => { setGuide(false); markTourSeen(uid, t.id); setSt((x) => ({ ...x, seen: [...x.seen, t.id] })); setTour(t); };
  const endTour = (t: Tour, finished: boolean) => {
    if (finished) { markTourDone(uid, t.id); setSt((x) => ({ seen: [...x.seen, t.id], done: [...x.done, t.id] })); }
    else { markTourSeen(uid, t.id); setSt((x) => ({ ...x, seen: [...x.seen, t.id] })); }
    setTour(null);
    // after the welcome tour, the list of lessons
    if (t.id === WELCOME.id) setGuide(true);
  };

  // Enforcement policy — deliberately a live poll of /auth/mfa/status, not the JWT (which is cached
  // client-side for its whole TTL and would show a stale day-count/status). Loading/undefined never
  // blocks or warns — only an actual "required and not enabled" response does.
  const { data: mfaPolicy } = useQuery({
    queryKey: ['/auth/mfa/status'],
    queryFn: async () => (await api.get('/auth/mfa/status')).data as MfaPolicy,
    staleTime: 60_000,
  });
  const daysLeft = mfaPolicy?.mfaRequiredBy
    ? Math.ceil((new Date(mfaPolicy.mfaRequiredBy).getTime() - Date.now()) / 86400000)
    : null;
  const mfaPending = !!mfaPolicy?.mfaRequired && !mfaPolicy.mfaEnabled;
  const mfaBlocked = mfaPending && daysLeft !== null && daysLeft <= 0;
  const mfaWarn = mfaPending && !mfaBlocked;

  return (
    <div className="app-shell">
      <header className="topbar">
        <NavLink to="/" className="brand" style={{ textDecoration: 'none' }}><span className="brand-mark">I</span> InfraMatrix</NavLink>
        {!mfaBlocked && (
          <nav className="tabs" data-tour="modules">
            <NavLink to="/" end className={({ isActive }) => 'tab' + (isActive ? ' active' : '')}>Dashboard</NavLink>
            {modules.map((m) => (
              <NavLink key={m} to={`/${m}`} className={'tab' + (activeModule === m ? ' active' : '')}>
                {LABELS[m] ?? m}
              </NavLink>
            ))}
          </nav>
        )}
        <div className="spacer" />
        {!mfaBlocked && canUsers && <NavLink to="/admin/users" className={'tab' + (isAdmin ? ' active' : '')}>Users</NavLink>}
        {!mfaBlocked && <NavLink to="/security" data-tour="security" className={({ isActive }) => 'tab' + (isActive ? ' active' : '')}>Security</NavLink>}
        {!mfaBlocked && <HelpMenu page={page && lessons.includes(page) ? page : null} onTour={startTour} onGuide={() => setGuide(true)} onShortcuts={shortcuts.openHelp} />}
        <div data-tour="theme"><ThemeMenu /></div>
        <div className="user-chip"><span className="avatar">{initial}</span></div>
        <button className="btn btn-ghost btn-sm" onClick={logout}>Logout</button>
      </header>

      <div className="layout">
        <aside className="sidebar" data-tour="sidebar">
          <div className="sidebar-title">{mfaBlocked ? 'Security' : isAdmin ? 'Administration' : activeModule ? (LABELS[activeModule] ?? activeModule) : 'Dashboard'}</div>
          {!mfaBlocked && (isAdmin ? (
            <>
              <NavLink to="/admin/users" className={({ isActive }) => 'side-link' + (isActive ? ' active' : '')}>Users</NavLink>
              <NavLink to="/admin/activity" className={({ isActive }) => 'side-link' + (isActive ? ' active' : '')}>Activity Log</NavLink>
            </>
          ) : !activeModule ? (
            // Dashboard: the sidebar lists the user's modules instead of standing empty
            modules.map((m) => (
              <NavLink key={m} to={`/${m}`} className="side-link">{LABELS[m] ?? m}</NavLink>
            ))
          ) : (
            sideResources.map((r) => (
              <NavLink key={r.key} to={`/${r.module}/${r.key}`} className={({ isActive }) => 'side-link' + (isActive ? ' active' : '')}>
                {r.title}
              </NavLink>
            ))
          ))}
        </aside>
        <main data-tour="content" className={'content' + (WIDE.some((p) => loc.pathname.startsWith(p)) ? ' content--wide' : '')}>
          {mfaWarn && (
            <div className="card" style={{ marginBottom: 14, borderLeft: '3px solid var(--dash-amber)' }}>
              <div className="card-body" style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
                <strong>Two-factor authentication is required for your account</strong>
                <span className="muted">— enable it within {daysLeft} day{daysLeft === 1 ? '' : 's'}.</span>
                <NavLink to="/security" className="btn btn-primary btn-sm" style={{ marginLeft: 'auto' }}>Go to Security</NavLink>
              </div>
            </div>
          )}
          {mfaBlocked ? (
            <>
              <div className="card" style={{ marginBottom: 14, borderLeft: '3px solid var(--dash-red)' }}>
                <div className="card-body">
                  <strong className="error-text">Two-factor authentication is now required on your account</strong>
                  <p className="muted" style={{ margin: '6px 0 0' }}>The grace period has ended — enable it below to continue using InfraMatrix.</p>
                </div>
              </div>
              <Security />
            </>
          ) : (
            <Suspense fallback={<div className="muted" style={{ padding: 20 }}>Loading…</div>}>
              <Outlet />
            </Suspense>
          )}
        </main>
      </div>
      <Footer />
      {shortcuts.helpOpen && <ShortcutsHelp goto={shortcuts.goto} onClose={shortcuts.closeHelp} />}
      {tour && !mfaBlocked && <TourOverlay key={tour.id} tour={tour} onClose={(finished) => endTour(tour, finished)} />}
      {guide && !tour && !mfaBlocked && (
        <GettingStarted lessons={lessons} done={st.done} onStart={startTour} onClose={() => setGuide(false)} />
      )}
      {hint && !mfaBlocked && (
        <TourHint tour={hint} onStart={() => startTour(hint)} onDismiss={() => { markTourSeen(uid, hint.id); setSt((x) => ({ ...x, seen: [...x.seen, hint.id] })); }} />
      )}
    </div>
  );
}
