import { useMemo, useState, useId } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '../lib/api';
import { useAuth } from '../auth/AuthContext';
import { useToast } from '../components/Toast';
import { CellText } from '../components/CellText';
import { SearchSelect, SmartSelect } from '../components/SearchSelect';
import { usePageTitle } from '../hooks/usePageTitle';
import { Modal } from '../components/Modal';
import { Icon } from '../components/Icon';
import { useConfirm } from '../components/Confirm';
import { SortTh } from '../components/SortTh';
import { useTableSort } from '../lib/sort';
import { GuideLink } from '../components/GuideLink';

/**
 * Infra → Monitoring: uptime, SSL and DNS checks for every environment URL (release 1a).
 * Custom page (like Projects/Notifications): its filters are its own, not CrudPage's.
 * Everything shown comes from /infra/monitoring/*; all text is rendered by React (escaped).
 */

type Site = {
  id: number; environmentId: number; enabled: boolean; url: string | null; envType: string | null;
  projectName: string | null; serverName: string | null; state: string; stateSince: string | null;
  httpStatus: number | null; responseMs: number | null; lastError: string | null; protectedSite: boolean;
  consecutiveFails: number; slowCount: number; baselineMs: number | null; lastCheckedAt: string | null;
  intervalMin: number | null; failsBeforeAlert: number | null; sslDays: number[] | null; pausedUntil: string | null;
  retryIntervalMin: number | null; sslDaysLeft: number | null; sslValid: boolean | null; sslError: string | null;
  sslIssuer: string | null; sslValidTo: string | null; resolvedIps: string | null; dnsState: string | null;
  cdnRecorded: boolean; cdnDetected: boolean; dnsCheckedAt: string | null; finalHost: string | null;
  /** the project's status (Infra → Project statuses); projectMonitored false = Monitoring skips it */
  projectStatus: string | null; projectStatusName: string | null; projectMonitored: boolean;
  /** the open server / Cloudflare outage this site's Down alert is part of */
  group: { id: number; type: string; label: string } | null;
};
type Incident = {
  id: number; type: string; startedAt: string; resolvedAt: string | null; detail: string | null; url: string | null;
  envType: string | null; projectName: string | null; serverName: string | null; alertCount: number;
  ackByName: string | null; ackAt: string | null; groupedUnder: number | null; notifiedAt: string | null;
};
type Settings = {
  intervalMin: number; failsBeforeAlert: number; timeoutSec: number; slowMultiplier: number; sslDays: number[] | null;
  retryIntervalMin: number; repeatHours: number; recoveryAlert: boolean; emailEnabled: boolean; guardPercent: number;
  serverGroupPercent: number; cdnGroupPercent: number;
  cdnIntegrationTypeIds: number[] | null; quietFrom: string | null; quietTo: string | null;
};
type Summary = {
  counts: Record<string, number>; openIncidents: number;
  groups?: { id: number; type: string; serverName: string | null; detail: string | null; startedAt: string }[]; lastRunAt: string | null; running: boolean; stalled: boolean;
};
type Meta = {
  reminderGroups: { id: number; name: string; members: number }[]; integrationTypes: { id: number; name: string }[];
  servers: { id: number; name: string; publicIp: string | null; privateIp: string | null }[]; projects: { id: number; name: string; pocName: string | null }[];
  users: { id: number; name: string }[]; encryptionReady: boolean;
};
type Channel = {
  id: number; name: string; enabled: boolean; ownerUserId: number | null; ownerName: string | null; hint: string;
  lastOkAt: string | null; lastError: string | null; failCount: number;
};
type Route = {
  id: number; scope: string; scopeId: number | null; target: string; targetId: number | null; outagesOnly: boolean;
  enabled: boolean; scopeLabel: string; targetLabel: string; how: string;
};
type Delivery = { id: number; incidentId: number | null; kind: string; ok: boolean; error: string | null; sentAt: string; to: string };

const INTERVALS = [2, 5, 10, 15, 30, 60];
const RETRY_INTERVALS = [1, 2, 5, 10, 15];
const INCIDENT_LABEL: Record<string, string> = {
  DOWN: 'Down', SLOW: 'Slow', SSL_EXPIRING: 'SSL expiring', SSL_INVALID: 'SSL problem', DNS_MISMATCH: 'DNS not our server',
  OFFSITE_REDIRECT: 'Redirects elsewhere', CERT_CHANGED: 'Certificate changed', SERVER_DOWN: 'Server down', CDN_DOWN: 'Cloudflare down', MONITOR_NETWORK: 'Monitor network',
};

function errMsg(e: unknown) {
  const m = (e as { response?: { data?: { message?: string | string[] } } }).response?.data?.message;
  return Array.isArray(m) ? m.join(', ') : (m ?? 'Request failed');
}
const when = (v: string | null | undefined) => (v ? new Date(v).toLocaleString('en-GB', { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' }) : '—');
function ago(v: string | null | undefined) {
  if (!v) return '—';
  const m = Math.round((Date.now() - new Date(v).getTime()) / 60_000);
  if (m < 1) return 'just now';
  if (m < 60) return `${m} min ago`;
  const h = Math.round(m / 60);
  return h < 48 ? `${h} h ago` : `${Math.round(h / 24)} d ago`;
}
function duration(from: string, to: string | null) {
  const m = Math.max(0, Math.round(((to ? new Date(to).getTime() : Date.now()) - new Date(from).getTime()) / 60_000));
  return m < 60 ? `${m} min` : m < 2880 ? `${Math.floor(m / 60)} h ${m % 60} min` : `${Math.floor(m / 1440)} d`;
}
/** Only real web links are clickable — a stored `javascript:` URL must never become an href. */
/** Link for a stored site URL — the same address the monitor checks (api siteUrl): a bare domain opens as
 *  https://; only http(s) URLs become links, so a `javascript:` or other-scheme value stays plain text. */
function safeHref(raw: string | null): string | undefined {
  const u = (raw ?? '').trim();
  if (!u) return undefined;
  if (/^https?:\/\//i.test(u)) return u;
  if (/^[a-z][a-z0-9+.-]*:(?!\d)/i.test(u) || /^[a-z][a-z0-9+.-]*:\/\//i.test(u)) return undefined;
  return `https://${u.replace(/^\/+/, '')}`;
}
/** ISO → value for <input type="datetime-local"> in the viewer's own time zone. */
function toLocalInput(iso: string) {
  const d = new Date(iso);
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`;
}
const paused = (s: Site) => !!s.pausedUntil && new Date(s.pausedUntil) > new Date();

/** Status shown with icon + word (never colour alone). */
/** the project's status says "don't monitor" (e.g. Archived): not checked, never alerts */
const projectOff = (s: Site) => s.enabled && (s.state === 'PROJECT_OFF' || s.projectMonitored === false);
/** a site whose checks run (SSL/DNS problems only count for these) */
const checked = (s: Site) => s.enabled && !projectOff(s);
function statusOf(s: Site): { key: string; label: string; cls: string } {
  if (!s.enabled) return { key: 'disabled', label: '○ Not monitored', cls: 'badge-gray' };
  if (projectOff(s)) return { key: 'projectOff', label: `○ Off · project ${s.projectStatusName ?? 'not monitored'}`, cls: 'badge-gray' };
  if (paused(s)) return { key: 'paused', label: '⏸ Paused', cls: 'badge-gray' };
  if (s.state === 'DOWN') {
    if (s.group?.type === 'CDN_DOWN') return { key: 'down', label: '▼ Down · Cloudflare', cls: 'badge-red' };
    if (s.group?.type === 'SERVER_DOWN') return { key: 'down', label: '▼ Down · server', cls: 'badge-red' };
    return { key: 'down', label: '▼ Down', cls: 'badge-red' };
  }
  if (s.state === 'SKIPPED') return { key: 'skipped', label: '⊘ Skipped', cls: 'badge-amber' };
  if (s.state === 'UP') {
    if (s.slowCount >= 3) return { key: 'slow', label: '◔ Slow', cls: 'badge-amber' };
    if (s.consecutiveFails > 0) return { key: 'up', label: `▲ Up · ${s.consecutiveFails} failed`, cls: 'badge-amber' };
    return { key: 'up', label: s.protectedSite ? '▲ Up · login' : '▲ Up', cls: 'badge-green' };
  }
  return { key: 'pending', label: s.consecutiveFails ? `… Checking · ${s.consecutiveFails} failed` : '… Waiting for first check', cls: 'badge-blue' };
}
function sslOf(s: Site): { label: string; cls: string } {
  if (!s.url?.toLowerCase().startsWith('https:')) return { label: 'No HTTPS', cls: 'badge-amber' };
  if (s.sslValid === false) return { label: s.sslError ?? 'Problem', cls: 'badge-red' };
  if (s.sslDaysLeft == null) return { label: '—', cls: 'badge-gray' };
  return { label: `${s.sslDaysLeft} d`, cls: s.sslDaysLeft <= 7 ? 'badge-red' : s.sslDaysLeft <= 30 ? 'badge-amber' : 'badge-green' };
}
/** Short badge label (never wraps) + the full meaning, shown on hover. */
function dnsOf(s: Site): { label: string; cls: string; hint: string } {
  if (s.cdnDetected && !s.cdnRecorded) return { label: 'CF · not recorded', cls: 'badge-amber', hint: 'Behind Cloudflare, but no Cloudflare integration is recorded on this environment' };
  if (s.cdnRecorded && !s.cdnDetected && s.dnsCheckedAt) return { label: 'CF · not proxied', cls: 'badge-amber', hint: 'A Cloudflare integration is recorded, but traffic does not go through Cloudflare' };
  switch (s.dnsState) {
    case 'MATCH': return { label: 'Our server', cls: 'badge-green', hint: "DNS points to the server's recorded IP" };
    case 'MISMATCH': return { label: 'Not ours', cls: 'badge-red', hint: "DNS does not point to the server's recorded IP (often a gateway or load balancer)" };
    case 'CDN': return { label: 'Cloudflare', cls: 'badge-blue', hint: 'Behind Cloudflare (recorded)' };
    case 'ERROR': return { label: 'No DNS', cls: 'badge-red', hint: 'The host name does not resolve' };
    case 'NOT_CHECKED': return { label: 'No server IP', cls: 'badge-gray', hint: 'The server has no public IP recorded, so DNS cannot be compared' };
    default: return { label: '—', cls: 'badge-gray', hint: 'Not checked yet' };
  }
}

type TileKey = 'all' | 'up' | 'down' | 'pending' | 'slow' | 'sslSoon' | 'sslBad' | 'dnsMismatch' | 'cdnNotRecorded' | 'cdnNotProxied' | 'paused' | 'disabled' | 'skipped' | 'projectOff';
const TILE_TEST: Record<TileKey, (s: Site) => boolean> = {
  all: () => true,
  up: (s) => statusOf(s).key === 'up',
  down: (s) => statusOf(s).key === 'down',
  pending: (s) => statusOf(s).key === 'pending',
  slow: (s) => statusOf(s).key === 'slow',
  sslSoon: (s) => checked(s) && s.sslValid !== false && s.sslDaysLeft != null && s.sslDaysLeft <= 30,
  sslBad: (s) => checked(s) && s.sslValid === false,
  dnsMismatch: (s) => checked(s) && s.dnsState === 'MISMATCH',
  cdnNotRecorded: (s) => checked(s) && s.cdnDetected && !s.cdnRecorded,
  cdnNotProxied: (s) => checked(s) && s.cdnRecorded && !s.cdnDetected && !!s.dnsCheckedAt,
  paused: (s) => statusOf(s).key === 'paused',
  disabled: (s) => !s.enabled,
  skipped: (s) => statusOf(s).key === 'skipped',
  projectOff: (s) => statusOf(s).key === 'projectOff',
};

export default function MonitoringPage() {
  usePageTitle('Monitoring');
  const { ability } = useAuth();
  const canRead = ability.can('read', 'infra.monitoring');
  const canEdit = ability.can('update', 'infra.monitoring');
  const canAdmin = ability.can('delete', 'infra.monitoring');
  const [tab, setTab] = useState<'sites' | 'incidents' | 'routing' | 'settings'>('sites');

  const summary = useQuery({
    queryKey: ['/infra/monitoring/summary'],
    queryFn: async () => (await api.get('/infra/monitoring/summary')).data as Summary,
    enabled: canRead, refetchInterval: 30_000,
  });

  if (!canRead) return <div className="card"><div className="card-body">You do not have access to Monitoring.</div></div>;
  const sm = summary.data;
  const c = sm?.counts ?? {};

  return (
    <div>
      <div className="page-head">
        <h1>Monitoring</h1>
        <div className="tabs" role="tablist" style={{ marginLeft: 'auto' }} data-tour="mon-tabs">
          {(['sites', 'incidents', 'routing', 'settings'] as const).map((t) => (
            <button key={t} role="tab" aria-selected={tab === t} className={'tab' + (tab === t ? ' active' : '')} onClick={() => setTab(t)}>
              {t === 'sites' ? 'Sites' : t === 'incidents' ? `Incidents${sm?.openIncidents ? ` (${sm.openIncidents})` : ''}` : t === 'routing' ? 'Who gets alerts' : 'Alert rules'}
            </button>
          ))}
        </div>
      </div>
      {sm?.stalled && (
        <div className="card" role="alert" style={{ borderColor: 'var(--danger)', marginBottom: 14 }}>
          <div className="card-body"><strong>⚠ The monitor has not completed a run recently</strong> (last run {ago(sm.lastRunAt)}). Checks and alerts may be stopped — check the app logs.</div>
        </div>
      )}
      {(sm?.groups ?? []).map((g) => (
        <div key={g.id} className="card" role="status" style={{ borderColor: 'var(--danger)', marginBottom: 10 }}>
          <div className="card-body" style={{ padding: '10px 14px' }}>
            <strong>⚠ {g.type === 'CDN_DOWN' ? 'Cloudflare' : g.type === 'SERVER_DOWN' ? `Server ${g.serverName ?? ''}` : 'Our monitoring network'}:</strong>{' '}
            {g.detail ?? ''} <span className="muted">(since {when(g.startedAt)})</span>
            {g.type !== 'MONITOR_NETWORK' && <span className="muted"> · one alert for the group; its sites are not alerted one by one.</span>}
          </div>
        </div>
      ))}
      <p className="muted" style={{ marginTop: -10 }} data-tour="mon-status">
        {sm ? <>{c.down ? <strong style={{ color: 'var(--danger)' }}>{c.down} site(s) down</strong> : <strong style={{ color: 'var(--success)' }}>All monitored sites up</strong>}
          {' '}· {c.total - (c.disabled ?? 0)} of {c.total} monitored · last run {ago(sm.lastRunAt)}{sm.running ? ' (running now)' : ''}</> : 'Loading…'}
      </p>
      {tab === 'sites' && <SitesTab canEdit={canEdit} counts={c} />}
      {tab === 'incidents' && <IncidentsTab canEdit={canEdit} />}
      {tab === 'routing' && <RoutingTab canAdmin={canAdmin} />}
      {tab === 'settings' && <SettingsTab canAdmin={canAdmin} />}
    </div>
  );
}

function SitesTab({ canEdit, counts }: { canEdit: boolean; counts: Record<string, number> }) {
  const qc = useQueryClient();
  const toast = useToast();
  const [tile, setTile] = useState<TileKey>('all');
  const [q, setQ] = useState('');
  const [envType, setEnvType] = useState('');
  const [server, setServer] = useState('');
  const [editing, setEditing] = useState<Site | null>(null);
  const [history, setHistory] = useState<Site | null>(null);

  const { data: sites = [], isLoading } = useQuery({
    queryKey: ['/infra/monitoring/sites'],
    queryFn: async () => (await api.get('/infra/monitoring/sites')).data as Site[],
    refetchInterval: 30_000,
  });
  const refresh = () => { qc.invalidateQueries({ queryKey: ['/infra/monitoring/sites'] }); qc.invalidateQueries({ queryKey: ['/infra/monitoring/summary'] }); };
  const check = useMutation({
    mutationFn: (id: number) => api.post(`/infra/monitoring/sites/${id}/check`, {}),
    onSuccess: (r) => { toast.notify(r.data?.queued ? 'A scheduled run is in progress — this site is first in the next one' : 'Checked'); refresh(); },
    onError: (e) => toast.error(errMsg(e)),
  });

  const envTypes = useMemo(() => [...new Set(sites.map((s) => s.envType ?? '').filter(Boolean))].sort(), [sites]);
  const servers = useMemo(() => [...new Set(sites.map((s) => s.serverName ?? '').filter(Boolean))].sort(), [sites]);
  const rows = useMemo(() => {
    const needle = q.trim().toLowerCase();
    const order: Record<string, number> = { down: 0, slow: 1, skipped: 2, pending: 3, up: 4, paused: 5, projectOff: 6, disabled: 7 };
    return sites
      .filter(TILE_TEST[tile])
      .filter((s) => !envType || s.envType === envType)
      .filter((s) => !server || s.serverName === server)
      .filter((s) => !needle || [s.url, s.projectName, s.serverName].some((v) => v?.toLowerCase().includes(needle)))
      .sort((a, b) => (order[statusOf(a).key] ?? 9) - (order[statusOf(b).key] ?? 9) || (a.url ?? '').localeCompare(b.url ?? ''));
  }, [sites, tile, q, envType, server]);
  // click a header to sort (ties keep the order above: down first); a third click goes back to it
  const STATUS_RANK: Record<string, number> = { down: 0, slow: 1, skipped: 2, pending: 3, up: 4, paused: 5, projectOff: 6, disabled: 7 };
  const table = useTableSort(rows, {
    status: (s) => STATUS_RANK[statusOf(s).key] ?? 9,
    site: (s) => s.url?.replace(/^https?:\/\/(www\.)?/i, '') ?? '',
    project: (s) => s.projectName ?? '',
    server: (s) => s.serverName ?? '',
    response: (s) => s.responseMs,
    ssl: (s) => (s.url?.toLowerCase().startsWith('https:') ? (s.sslValid === false ? -1 : s.sslDaysLeft) : null),
    dns: (s) => dnsOf(s).label,
    checked: (s) => s.lastCheckedAt,
  });

  // Status filters in three groups (what state, what needs fixing, what isn't checked). Each item filters
  // the table; a count above 0 on a problem item is marked with its status colour + bold, zero stays quiet.
  type TileDef = { key: TileKey; label: string; n: number | undefined; tone?: 'good' | 'bad' | 'warn' };
  const groups: { title: string; icon: string; items: TileDef[] }[] = [
    { title: 'Status', icon: 'activity', items: [
      { key: 'all', label: 'All sites', n: counts.total },
      { key: 'up', label: 'Up', n: counts.up, tone: 'good' },
      { key: 'down', label: 'Down', n: counts.down, tone: 'bad' },
      { key: 'slow', label: 'Slow', n: counts.slow, tone: 'warn' },
    ] },
    { title: 'Certificates & DNS', icon: 'shield', items: [
      { key: 'sslSoon', label: 'SSL ≤ 30 days', n: counts.sslSoon, tone: 'warn' },
      { key: 'sslBad', label: 'SSL problem', n: counts.sslBad, tone: 'bad' },
      { key: 'dnsMismatch', label: 'DNS not our server', n: counts.dnsMismatch, tone: 'warn' },
      { key: 'cdnNotRecorded', label: 'Cloudflare not recorded', n: counts.cdnNotRecorded, tone: 'warn' },
      { key: 'cdnNotProxied', label: 'Cloudflare not proxied', n: counts.cdnNotProxied, tone: 'warn' },
    ] },
    { title: 'Not being checked', icon: 'clock', items: [
      { key: 'pending', label: 'Waiting / checking', n: counts.pending },
      { key: 'skipped', label: 'Skipped', n: counts.skipped, tone: 'warn' },
      { key: 'paused', label: 'Paused', n: counts.paused },
      { key: 'disabled', label: 'Not monitored', n: counts.disabled },
      { key: 'projectOff', label: 'Project not monitored', n: counts.projectOff },
    ] },
  ];

  return (
    <>
      <p style={{ margin: '0 0 8px', textAlign: 'right' }}><GuideLink topic="monitoring/overview">How the checks work (Down, Slow, SSL, DNS)</GuideLink></p>
      <div className="filter-groups" data-tour="mon-filters">
        {groups.map((g) => (
          <div key={g.title} className="card filter-group" role="group" aria-label={g.title}>
            <div className="filter-group-title"><Icon name={g.icon} size={16} />{g.title}</div>
            {g.items.map((t) => (
              <button key={t.key} type="button" className={'filter-item' + (tile === t.key ? ' active' : '') + (t.n && t.tone ? ` tone-${t.tone}` : '')}
                aria-pressed={tile === t.key} onClick={() => setTile(t.key)}>
                <span className="filter-dot" aria-hidden="true" />
                <span className="filter-label">{t.label}</span>
                <span className="filter-count">{t.n ?? '—'}</span>
              </button>
            ))}
          </div>
        ))}
      </div>
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginBottom: 10 }}>
        <input className="input" style={{ maxWidth: 280 }} placeholder="Search URL, project, server…" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search sites" />
        <select className="input" style={{ maxWidth: 160 }} value={envType} onChange={(e) => setEnvType(e.target.value)} aria-label="Environment type">
          <option value="">All environments</option>{envTypes.map((t) => <option key={t}>{t}</option>)}
        </select>
        <SmartSelect style={{ maxWidth: 260 }} ariaLabel="Server" emptyLabel="All servers" value={server} onChange={setServer}
          options={servers.map((t) => ({ value: t, label: t }))} />
        <span className="muted" style={{ alignSelf: 'center' }}>{rows.length} shown</span>
      </div>
      <div className="card" style={{ overflowX: 'auto' }}>
        <table className="table table-compact">
          <thead><tr>
            <SortTh col="status" sort={table.sort} onSort={table.onSort}>status</SortTh>
            <SortTh col="site" sort={table.sort} onSort={table.onSort}>site · project</SortTh>
            <SortTh col="server" sort={table.sort} onSort={table.onSort}>server</SortTh>
            <SortTh col="response" sort={table.sort} onSort={table.onSort}>response</SortTh>
            <SortTh col="ssl" sort={table.sort} onSort={table.onSort}>SSL</SortTh>
            <SortTh col="dns" sort={table.sort} onSort={table.onSort}>DNS</SortTh>
            <SortTh col="checked" sort={table.sort} onSort={table.onSort}>last check</SortTh>
            <th className="row-actions" />
          </tr></thead>
          <tbody>
            {isLoading && [0, 1, 2].map((i) => <tr key={i}><td colSpan={8}><div className="skel" /></td></tr>)}
            {!isLoading && rows.length === 0 && <tr><td colSpan={8} className="empty">No sites match.</td></tr>}
            {table.rows.map((s) => {
              const st = statusOf(s), ssl = sslOf(s), dn = dnsOf(s);
              return (
                <tr key={s.id}>
                  <td><span className={'badge ' + st.cls} title={s.group && s.state === 'DOWN' ? `Part of: ${s.group.label} (incident #${s.group.id})${s.lastError ? ` — ${s.lastError}` : ''}` : s.protectedSite && s.state === 'UP' ? 'Answers 401/403 — login required' : (s.lastError ?? undefined)}>{st.label}</span>
                    {s.state === 'DOWN' && s.stateSince && <div className="muted" style={{ fontSize: 12 }}>for {duration(s.stateSince, null)}</div>}</td>
                  <td>
                    {safeHref(s.url)
                      ? <a href={safeHref(s.url)} target="_blank" rel="noopener noreferrer" className="one-line" title={s.url ?? undefined}>{s.url}</a>
                      : <span className="one-line" title={s.url ?? undefined}>{s.url ?? '—'}</span>}
                    {(() => {
                      const sub = [s.projectName, s.envType, s.lastError && s.state !== 'UP' ? s.lastError : null].filter(Boolean).join(' · ');
                      return <span className="one-line muted" style={{ fontSize: 12 }} title={sub || undefined}>{sub}</span>;
                    })()}
                  </td>
                  <td><span className="one-line narrow" title={s.serverName ?? undefined}>{s.serverName ?? '—'}</span></td>
                  <td className="nowrap">{s.responseMs != null ? `${s.responseMs} ms` : '—'}{s.httpStatus ? <div className="muted" style={{ fontSize: 12 }}>HTTP {s.httpStatus}</div> : null}</td>
                  <td><span className={'badge ' + ssl.cls} title={[s.sslIssuer, s.sslValidTo && `valid to ${when(s.sslValidTo)}`].filter(Boolean).join(' · ') || undefined}>{ssl.label}</span></td>
                  <td><span className={'badge ' + dn.cls} title={[dn.hint, s.resolvedIps && `resolves to ${s.resolvedIps}`].filter(Boolean).join(' — ')}>{dn.label}</span></td>
                  <td className="nowrap" title={when(s.lastCheckedAt)}>{ago(s.lastCheckedAt)}</td>
                  <td className="row-actions" data-tour="row-actions">
                    <button className="btn btn-ghost btn-sm" onClick={() => setHistory(s)}>History</button>{' '}
                    {canEdit && <button className="btn btn-ghost btn-sm" disabled={check.isPending || projectOff(s)}
                      title={projectOff(s) ? `Monitoring is off: the project is ${s.projectStatusName ?? 'not monitored'}` : undefined}
                      onClick={() => check.mutate(s.id)}>Check now</button>}{' '}
                    {canEdit && <button className="btn btn-ghost btn-sm" onClick={() => setEditing(s)}>Edit</button>}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      {editing && <SiteModal site={editing} onClose={() => setEditing(null)} onSaved={() => { setEditing(null); refresh(); }} />}
      {history && <HistoryModal site={history} onClose={() => setHistory(null)} />}
    </>
  );
}

function SiteModal({ site, onClose, onSaved }: { site: Site; onClose: () => void; onSaved: () => void }) {
  const toast = useToast();
  const [enabled, setEnabled] = useState(site.enabled);
  const [intervalMin, setIntervalMin] = useState(site.intervalMin?.toString() ?? '');
  const [fails, setFails] = useState(site.failsBeforeAlert?.toString() ?? '');
  const [sslDays, setSslDays] = useState(site.sslDays?.join(', ') ?? '');
  const [pausedUntil, setPausedUntil] = useState(paused(site) && site.pausedUntil ? toLocalInput(site.pausedUntil) : '');
  const [retry, setRetry] = useState(site.retryIntervalMin?.toString() ?? '');
  // the global alert rules: the first option of each list shows their value (choosing it = follow the rule)
  const rules = useQuery({ queryKey: ['/infra/monitoring/settings'], queryFn: async () => (await api.get('/infra/monitoring/settings')).data as Settings }).data;
  const globalOption = (v: number | undefined, unit: string) => (v === undefined ? '…' : `${v}${unit}`);
  const save = useMutation({
    mutationFn: () => {
      const days = sslDays.split(/[\s,]+/).filter(Boolean).map(Number);
      return api.patch(`/infra/monitoring/sites/${site.id}`, {
        enabled,
        intervalMin: intervalMin ? Number(intervalMin) : null,
        failsBeforeAlert: fails ? Number(fails) : null,
        sslDays: days.length ? days : null,
        pausedUntil: pausedUntil ? new Date(pausedUntil).toISOString() : null,
        retryIntervalMin: retry ? Number(retry) : null,
      });
    },
    onSuccess: () => { toast.notify('Monitoring settings saved'); onSaved(); },
    onError: (e) => toast.error(errMsg(e)),
  });
  const editTitleId = useId();
  return (
    <Modal onClose={onClose} titleId={editTitleId}>
        <div className="card-body">
          <h3 id={editTitleId} style={{ marginTop: 0 }}>Monitoring · <span className="muted" style={{ fontWeight: 400 }}>{site.url}</span></h3>
          <p className="muted" style={{ marginTop: -6 }}>The values shown first come from the global alert rules (and follow them if they change). Pick another value to override it for this site only.</p>
          <div className="grid-2">
            <div className="field col-span">
              <label><input type="checkbox" checked={enabled} onChange={(e) => setEnabled(e.target.checked)} /> Monitor this site</label>
            </div>
            <div className="field">
              <label htmlFor="mon-check-every">Check every</label>
              <select id="mon-check-every" className="input" value={intervalMin} onChange={(e) => setIntervalMin(e.target.value)}>
                <option value="">{globalOption(rules?.intervalMin, ' min')}</option>{INTERVALS.filter((n) => n !== rules?.intervalMin).map((n) => <option key={n} value={n}>{n} min</option>)}
              </select>
            </div>
            <div className="field">
              <label htmlFor="mon-failed-checks-in">Failed checks in a row before "Down" alert</label>
              <select id="mon-failed-checks-in" className="input" value={fails} onChange={(e) => setFails(e.target.value)}>
                <option value="">{globalOption(rules?.failsBeforeAlert, '')}</option>{Array.from({ length: 10 }, (_, i) => i + 1).filter((n) => n !== rules?.failsBeforeAlert).map((n) => <option key={n} value={n}>{n}</option>)}
              </select>
            </div>
            <div className="field">
              <label htmlFor="mon-ssl-warning-days">SSL warning days (comma-separated)</label>
              <input id="mon-ssl-warning-days" className="input" placeholder={(rules?.sslDays ?? [30, 14, 7, 1]).join(', ')} value={sslDays} onChange={(e) => setSslDays(e.target.value)} />
            </div>
            <div className="field">
              <label htmlFor="mon-pause-until-maintenance">Pause until (maintenance — no checks or alerts)</label>
              <input id="mon-pause-until-maintenance" className="input" type="datetime-local" value={pausedUntil} onChange={(e) => setPausedUntil(e.target.value)} />
            </div>
            <div className="field">
              <label htmlFor="mon-while-failing-re">While failing, re-check every</label>
              <select id="mon-while-failing-re" className="input" value={retry} onChange={(e) => setRetry(e.target.value)}>
                <option value="">{globalOption(rules?.retryIntervalMin, ' min')}</option>{RETRY_INTERVALS.filter((n) => n !== rules?.retryIntervalMin).map((n) => <option key={n} value={n}>{n} min</option>)}
              </select>
            </div>
            <p className="muted col-span" style={{ margin: 0 }}>Who is alerted for this site is set under <strong>Who gets alerts</strong> (a "Site" route).</p>
          </div>
          <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end' }}>
            <button className="btn btn-ghost" onClick={onClose}>Cancel</button>
            <button className="btn btn-primary" disabled={save.isPending} onClick={() => save.mutate()}>{save.isPending ? 'Saving…' : 'Save'}</button>
          </div>
        </div>
      </Modal>
  );
}

function HistoryModal({ site, onClose }: { site: Site; onClose: () => void }) {
  const { data, isLoading } = useQuery({
    queryKey: ['/infra/monitoring/history', site.id],
    queryFn: async () => (await api.get(`/infra/monitoring/sites/${site.id}/history`)).data as { checks: { id: number; checkedAt: string; ok: boolean; httpStatus: number | null; responseMs: number | null; error: string | null; suspect: boolean }[]; incidents: Incident[]; deliveries: Delivery[] },
  });
  const checks = data?.checks ?? [];
  const okN = checks.filter((x) => x.ok).length;
  const historyTitleId = useId();
  return (
    <Modal onClose={onClose} titleId={historyTitleId} style={{ maxWidth: 820 }}>
        <div className="card-body">
          <h3 id={historyTitleId} style={{ marginTop: 0 }}>History · <span className="muted" style={{ fontWeight: 400 }}>{site.url}</span></h3>
          <p className="muted">Certificate: {site.sslIssuer ?? '—'}{site.sslValidTo ? `, valid to ${when(site.sslValidTo)}` : ''} · DNS: {site.resolvedIps ?? '—'}
            {site.baselineMs ? ` · normal response ≈ ${site.baselineMs} ms` : ''}</p>
          {isLoading ? <div className="skel" /> : (
            <>
              <h4>Incidents</h4>
              {data?.incidents.length ? (
                <table className="table"><tbody>
                  {data.incidents.map((i) => (
                    <tr key={i.id}><td>{INCIDENT_LABEL[i.type] ?? i.type}</td><td><CellText>{i.detail ?? ''}</CellText></td><td>{when(i.startedAt)}</td>
                      <td>{i.resolvedAt ? `resolved after ${duration(i.startedAt, i.resolvedAt)}` : <span className="badge badge-red">open</span>}</td></tr>
                  ))}
                </tbody></table>
              ) : <p className="muted">No incidents.</p>}
              {!!data?.deliveries?.length && (
                <>
                  <h4>Alerts sent</h4>
                  <table className="table"><tbody>
                    {data.deliveries.map((d) => (
                      <tr key={d.id}><td>{when(d.sentAt)}</td><td>{d.kind === 'resolved' ? 'Resolved' : d.kind === 'repeat' ? 'Repeat' : d.kind === 'summary' ? 'In a summary' : 'Alert'}</td>
                        <td><CellText>{d.to}</CellText></td>
                        <td>{d.ok ? <span className="badge badge-green">✓ delivered</span> : <span className="badge badge-red" title={d.error ?? undefined}>✕ failed — retried</span>}</td></tr>
                    ))}
                  </tbody></table>
                </>
              )}
              <h4>Checks — last 7 days <span className="muted" style={{ fontWeight: 400 }}>({checks.length ? Math.round((okN * 100) / checks.length) : 0}% of {checks.length} recorded samples OK; failures and changes are always recorded, otherwise one per hour)</span></h4>
              <div style={{ maxHeight: 320, overflowY: 'auto' }}>
                <table className="table"><tbody>
                  {checks.map((x) => (
                    <tr key={x.id}><td>{when(x.checkedAt)}</td><td><span className={'badge ' + (x.ok ? 'badge-green' : x.suspect ? 'badge-gray' : 'badge-red')}>{x.ok ? 'OK' : x.suspect ? 'Fail (network?)' : 'Fail'}</span></td>
                      <td>{x.httpStatus ? `HTTP ${x.httpStatus}` : ''}</td><td>{x.responseMs != null ? `${x.responseMs} ms` : ''}</td><td><CellText>{x.error ?? ''}</CellText></td></tr>
                  ))}
                </tbody></table>
              </div>
            </>
          )}
          <div style={{ display: 'flex', justifyContent: 'flex-end', marginTop: 10 }}><button className="btn btn-ghost" onClick={onClose}>Close</button></div>
        </div>
      </Modal>
  );
}

function IncidentsTab({ canEdit }: { canEdit: boolean }) {
  const qc = useQueryClient();
  const toast = useToast();
  const [openOnly, setOpenOnly] = useState(true);
  const { data: rows = [], isLoading } = useQuery({
    queryKey: ['/infra/monitoring/incidents', openOnly],
    queryFn: async () => (await api.get(`/infra/monitoring/incidents${openOnly ? '?open=1' : ''}`)).data as Incident[],
    refetchInterval: 30_000,
  });
  const ack = useMutation({
    mutationFn: (id: number) => api.post(`/infra/monitoring/incidents/${id}/ack`, {}),
    onSuccess: () => { toast.notify('Acknowledged — repeat alerts stop for this incident'); qc.invalidateQueries({ queryKey: ['/infra/monitoring/incidents'] }); },
    onError: (e) => toast.error(errMsg(e)),
  });
  const table = useTableSort(rows, {
    type: (i) => INCIDENT_LABEL[i.type] ?? i.type,
    where: (i) => (i.url ?? (i.serverName ? `Server ${i.serverName}` : 'Monitor')).replace(/^https?:\/\/(www\.)?/i, ''),
    detail: (i) => i.detail ?? '',
    started: (i) => i.startedAt,
    duration: (i) => new Date(i.resolvedAt ?? Date.now()).getTime() - new Date(i.startedAt).getTime(),
    alerts: (i) => i.alertCount,
    ack: (i) => i.ackByName ?? '',
  });
  return (
    <>
      <div style={{ display: 'flex', gap: 8, marginBottom: 10 }}>
        <button className={'btn btn-sm ' + (openOnly ? 'btn-primary' : 'btn-ghost')} onClick={() => setOpenOnly(true)}>Open</button>
        <button className={'btn btn-sm ' + (!openOnly ? 'btn-primary' : 'btn-ghost')} onClick={() => setOpenOnly(false)}>All (latest 500)</button>
      </div>
      <div className="card" style={{ overflowX: 'auto' }}>
        <table className="table table-compact">
          <thead><tr>
            <SortTh col="type" sort={table.sort} onSort={table.onSort}>type</SortTh>
            <SortTh col="where" sort={table.sort} onSort={table.onSort}>site / server</SortTh>
            <SortTh col="detail" sort={table.sort} onSort={table.onSort}>detail</SortTh>
            <SortTh col="started" sort={table.sort} onSort={table.onSort}>started</SortTh>
            <SortTh col="duration" sort={table.sort} onSort={table.onSort}>duration</SortTh>
            <SortTh col="alerts" sort={table.sort} onSort={table.onSort}>alerts</SortTh>
            <SortTh col="ack" sort={table.sort} onSort={table.onSort} className="row-actions">acknowledged</SortTh>
          </tr></thead>
          <tbody>
            {isLoading && <tr><td colSpan={7}><div className="skel" /></td></tr>}
            {!isLoading && rows.length === 0 && <tr><td colSpan={7} className="empty">{openOnly ? 'No open incidents. 🎉' : 'No incidents yet.'}</td></tr>}
            {table.rows.map((i) => (
              <tr key={i.id}>
                <td><span className={'badge ' + (i.resolvedAt ? 'badge-gray' : 'badge-red')}>{INCIDENT_LABEL[i.type] ?? i.type}</span></td>
                <td>{(() => {
                  const main = i.url ?? (i.serverName ? `Server ${i.serverName}` : 'Monitor');
                  const sub = [i.projectName, i.envType].filter(Boolean).join(' · ');
                  return <><span className="one-line" title={main}>{main}</span>{sub && <span className="one-line muted" style={{ fontSize: 12 }} title={sub}>{sub}</span>}</>;
                })()}</td>
                <td><CellText>{i.detail ?? ''}</CellText>{i.groupedUnder && <div className="muted" style={{ fontSize: 12 }}>part of group alert #{i.groupedUnder} (server or Cloudflare): not alerted on its own</div>}</td>
                <td className="nowrap">{when(i.startedAt)}</td>
                <td className="nowrap">{duration(i.startedAt, i.resolvedAt)}{i.resolvedAt ? '' : ' (open)'}</td>
                <td>{i.alertCount}</td>
                <td className="row-actions">{i.ackAt ? <span title={when(i.ackAt)}>✓ {i.ackByName ?? ''}</span> : (!i.resolvedAt && canEdit ? <button className="btn btn-ghost btn-sm" onClick={() => ack.mutate(i.id)}>I'm on it</button> : '—')}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  );
}

function SettingsTab({ canAdmin }: { canAdmin: boolean }) {
  const qc = useQueryClient();
  const toast = useToast();
  const settings = useQuery({ queryKey: ['/infra/monitoring/settings'], queryFn: async () => (await api.get('/infra/monitoring/settings')).data as Settings });
  const meta = useQuery({ queryKey: ['/infra/monitoring/meta'], queryFn: async () => (await api.get('/infra/monitoring/meta')).data as Meta });
  if (settings.isLoading || !settings.data) return <div className="card"><div className="card-body"><div className="skel" /></div></div>;
  return <SettingsForm key={JSON.stringify(settings.data)} initial={settings.data} meta={meta.data} canAdmin={canAdmin}
    onSaved={() => { toast.notify('Alert rules saved'); qc.invalidateQueries({ queryKey: ['/infra/monitoring/settings'] }); }} onError={(m) => toast.error(m)} />;
}

function SettingsForm({ initial, meta, canAdmin, onSaved, onError }: { initial: Settings; meta?: Meta; canAdmin: boolean; onSaved: () => void; onError: (m: string) => void }) {
  const [f, setF] = useState({ ...initial, sslDaysText: (initial.sslDays ?? [30, 14, 7, 1]).join(', ') });
  const set = <K extends keyof typeof f>(k: K, v: (typeof f)[K]) => setF((x) => ({ ...x, [k]: v }));
  const toggle = (k: 'cdnIntegrationTypeIds', id: number, on: boolean) =>
    set(k, on ? [...(f[k] ?? []), id] : (f[k] ?? []).filter((x) => x !== id));
  const save = useMutation({
    mutationFn: () => {
      const { sslDaysText, ...rest } = f;
      const body = {
        intervalMin: rest.intervalMin, failsBeforeAlert: rest.failsBeforeAlert, timeoutSec: rest.timeoutSec, slowMultiplier: rest.slowMultiplier,
        sslDays: sslDaysText.split(/[\s,]+/).filter(Boolean).map(Number), retryIntervalMin: rest.retryIntervalMin, repeatHours: rest.repeatHours,
        recoveryAlert: rest.recoveryAlert, emailEnabled: rest.emailEnabled, guardPercent: rest.guardPercent,
        serverGroupPercent: rest.serverGroupPercent, cdnGroupPercent: rest.cdnGroupPercent,
        cdnIntegrationTypeIds: rest.cdnIntegrationTypeIds, quietFrom: rest.quietFrom || null, quietTo: rest.quietTo || null,
      };
      return api.put('/infra/monitoring/settings', body);
    },
    onSuccess: onSaved,
    onError: (e) => onError(errMsg(e)),
  });
  const num = (k: 'intervalMin' | 'failsBeforeAlert' | 'timeoutSec' | 'slowMultiplier' | 'repeatHours' | 'guardPercent' | 'retryIntervalMin' | 'serverGroupPercent' | 'cdnGroupPercent') => (e: { target: { value: string } }) => set(k, Number(e.target.value));
  const dis = !canAdmin;
  return (
    <div className="card">
      <div className="card-body">
        <p style={{ marginTop: 0 }}><GuideLink topic="alerts/alert-rules">What each rule does, and its default</GuideLink></p>
        {!canAdmin && <p className="muted">Read only — only Monitoring Admins change alert rules. Every change is recorded in the Activity log.</p>}
        <fieldset disabled={dis} style={{ border: 0, padding: 0, margin: 0 }}>
          <div className="grid-2">
            <div className="field"><label htmlFor="mon-check-every-2">Check every</label>
              <select id="mon-check-every-2" className="input" value={f.intervalMin} onChange={num('intervalMin')}>{INTERVALS.map((n) => <option key={n} value={n}>{n} min</option>)}</select></div>
            <div className="field"><label htmlFor="mon-failed-checks-in-2">Failed checks in a row before a "Down" alert</label>
              <select id="mon-failed-checks-in-2" className="input" value={f.failsBeforeAlert} onChange={num('failsBeforeAlert')}>{Array.from({ length: 10 }, (_, i) => i + 1).map((n) => <option key={n} value={n}>{n}{n === 3 ? ' (recommended)' : ''}</option>)}</select></div>
            <div className="field"><label htmlFor="mon-while-a-site">While a site is failing, re-check every</label>
              <select id="mon-while-a-site" className="input" value={f.retryIntervalMin} onChange={num('retryIntervalMin')}>{RETRY_INTERVALS.map((n) => <option key={n} value={n}>{n} min{n === 1 ? ' (recommended)' : ''}</option>)}</select></div>
            <div className="field"><label htmlFor="mon-request-timeout-seconds">Request timeout (seconds)</label>
              <input id="mon-request-timeout-seconds" className="input" type="number" min={5} max={30} value={f.timeoutSec} onChange={num('timeoutSec')} /></div>
            <div className="field"><label htmlFor="mon-slow-alert-slower">Slow alert: slower than N × the site's normal (0 = off)</label>
              <select id="mon-slow-alert-slower" className="input" value={f.slowMultiplier} onChange={num('slowMultiplier')}>{[0, 2, 3, 4, 5, 6, 7, 8, 9, 10].map((n) => <option key={n} value={n}>{n === 0 ? 'Off' : `${n}×`}</option>)}</select></div>
            <div className="field"><label htmlFor="mon-ssl-warning-days-2">SSL warning days (comma-separated, 1–90)</label>
              <input id="mon-ssl-warning-days-2" className="input" value={f.sslDaysText} onChange={(e) => set('sslDaysText', e.target.value)} /></div>
            <div className="field"><label htmlFor="mon-repeat-the-alert">Repeat the alert while still open (0 = never)</label>
              <select id="mon-repeat-the-alert" className="input" value={f.repeatHours} onChange={num('repeatHours')}>{[0, 1, 2, 3, 6, 12, 24].map((n) => <option key={n} value={n}>{n === 0 ? 'Never' : `Every ${n} h`}</option>)}</select></div>
            <div className="field"><label htmlFor="mon-is-it-us">"Is it us?" guard: hold alerts when this % of sites fail at once</label>
              <input id="mon-is-it-us" className="input" type="number" min={20} max={100} value={f.guardPercent} onChange={num('guardPercent')} /></div>
            <div className="field"><label htmlFor="mon-server-group">Server outage: one alert when this % of a server's sites are down at once (0 = off)</label>
              <input id="mon-server-group" className="input" type="number" min={0} max={100} value={f.serverGroupPercent ?? 50} onChange={num('serverGroupPercent')} aria-describedby="mon-server-group-hint" />
              <div id="mon-server-group-hint" className="muted" style={{ fontSize: 12.5 }}>At least 2 sites must be down. The other sites on the server are re-checked at once, so the group is seen together.</div></div>
            <div className="field"><label htmlFor="mon-cdn-group">Cloudflare outage: one alert when this % of Cloudflare sites fail at Cloudflare (0 = off)</label>
              <input id="mon-cdn-group" className="input" type="number" min={0} max={100} value={f.cdnGroupPercent ?? 50} onChange={num('cdnGroupPercent')} aria-describedby="mon-cdn-group-hint" />
              <div id="mon-cdn-group-hint" className="muted" style={{ fontSize: 12.5 }}>At least 3 sites on 2 or more servers. Cloudflare errors 520–530 mean the server didn't answer, so they count as a server problem.</div></div>
            <div className="field"><label><input type="checkbox" checked={f.recoveryAlert} onChange={(e) => set('recoveryAlert', e.target.checked)} /> Send "Resolved" when a site recovers</label></div>
            <div className="field"><label htmlFor="mon-quiet-hours-from">Quiet hours from (Dubai time, alerts held until it ends)</label>
              <input id="mon-quiet-hours-from" className="input" type="time" value={f.quietFrom ?? ''} onChange={(e) => set('quietFrom', e.target.value || null)} /></div>
            <div className="field"><label htmlFor="mon-quiet-hours-to">Quiet hours to</label>
              <input id="mon-quiet-hours-to" className="input" type="time" value={f.quietTo ?? ''} onChange={(e) => set('quietTo', e.target.value || null)} /></div>
            <div className="field col-span"><label><input type="checkbox" checked={f.emailEnabled} onChange={(e) => set('emailEnabled', e.target.checked)} /> E-mail alerts (off by default)</label>
              <div className="muted" style={{ fontSize: 12.5 }}>When on, the same rules apply to e-mail as to Teams: person, group and POC routes under <strong>Who gets alerts</strong> also get an e-mail.</div></div>
            <div className="field col-span"><label id="mon-cdn-types-label">Integration types that mean "behind a CDN/proxy" (e.g. Cloudflare)</label>
              <div role="group" aria-labelledby="mon-cdn-types-label" style={{ display: 'flex', gap: 12, flexWrap: 'wrap' }}>
                {(meta?.integrationTypes ?? []).map((t) => (
                  <label key={t.id} style={{ fontWeight: 400 }}><input type="checkbox" checked={(f.cdnIntegrationTypeIds ?? []).includes(t.id)} onChange={(e) => toggle('cdnIntegrationTypeIds', t.id, e.target.checked)} /> {t.name}</label>
                ))}
              </div></div>
          </div>
        </fieldset>
        {canAdmin && <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
          <button className="btn btn-primary" disabled={save.isPending} onClick={() => save.mutate()}>{save.isPending ? 'Saving…' : 'Save alert rules'}</button>
        </div>}
      </div>
    </div>
  );
}

const TEAMS_HELP = 'In Teams: open the channel (or chat) → ••• → Workflows → "Send webhook alerts to a channel" → save → copy the URL. Add a co-owner to the workflow so alerts do not stop if its creator leaves.';

/** Who gets alerts: Teams channels, routes ("these sites → this destination") and the user's own Teams chat. */
function RoutingTab({ canAdmin }: { canAdmin: boolean }) {
  const meta = useQuery({ queryKey: ['/infra/monitoring/meta'], queryFn: async () => (await api.get('/infra/monitoring/meta')).data as Meta });
  const channels = useQuery({ queryKey: ['/infra/monitoring/channels'], queryFn: async () => (await api.get('/infra/monitoring/channels')).data as Channel[] });
  const routes = useQuery({ queryKey: ['/infra/monitoring/routes'], queryFn: async () => (await api.get('/infra/monitoring/routes')).data as Route[] });
  const settings = useQuery({ queryKey: ['/infra/monitoring/settings'], queryFn: async () => (await api.get('/infra/monitoring/settings')).data as Settings });
  const failing = (channels.data ?? []).filter((c) => c.enabled && c.failCount >= 3);
  return (
    <>
      {meta.data && !meta.data.encryptionReady && (
        <div className="card" role="alert" style={{ borderColor: 'var(--danger)', marginBottom: 14 }}>
          <div className="card-body"><strong>⚠ Teams channels can't be saved yet:</strong> the server has no MFA_ENCRYPTION_KEY (webhook URLs are stored encrypted). Ask the server admin to set it.</div>
        </div>
      )}
      {failing.length > 0 && (
        <div className="card" role="alert" style={{ borderColor: 'var(--danger)', marginBottom: 14 }}>
          <div className="card-body"><strong>⚠ Alerts are not reaching:</strong> {failing.map((c) => `${c.name} (${c.lastError ?? 'failed'})`).join(' · ')}. Check the webhook (was the workflow turned off or its owner removed?) and use "Send test".</div>
        </div>
      )}
      {!routes.isLoading && !(routes.data ?? []).some((r) => r.enabled) && (
        <p className="muted">⚠ No routes yet: incidents are recorded but nobody is alerted. Alerts held now go out as soon as a route exists.</p>
      )}
      <RoutesCard canAdmin={canAdmin} routes={routes.data ?? []} channels={channels.data ?? []} meta={meta.data} emailOn={!!settings.data?.emailEnabled} />
      <ChannelsCard canAdmin={canAdmin} channels={(channels.data ?? []).filter((c) => !c.ownerUserId)} personal={(channels.data ?? []).filter((c) => c.ownerUserId)} />
      <MyChatCard />
    </>
  );
}

function channelStatus(c: Channel) {
  if (!c.enabled) return <span className="badge badge-gray">Off</span>;
  if (c.failCount > 0) return <span className="badge badge-red" title={c.lastError ?? undefined}>✕ Failing ({c.failCount})</span>;
  if (c.lastOkAt) return <span className="badge badge-green" title={when(c.lastOkAt)}>✓ Working</span>;
  return <span className="badge badge-blue">Not used yet</span>;
}

function ChannelsCard({ canAdmin, channels, personal }: { canAdmin: boolean; channels: Channel[]; personal: Channel[] }) {
  const qc = useQueryClient();
  const ask = useConfirm();
  const toast = useToast();
  const [editing, setEditing] = useState<Channel | 'new' | null>(null);
  const refresh = () => { qc.invalidateQueries({ queryKey: ['/infra/monitoring/channels'] }); qc.invalidateQueries({ queryKey: ['/infra/monitoring/routes'] }); };
  const test = useMutation({
    mutationFn: async (id: number) => (await api.post(`/infra/monitoring/channels/${id}/test`, {})).data as { ok: boolean; error: string | null },
    onSuccess: (r) => { if (r.ok) toast.notify('Test message sent — check the Teams channel'); else toast.error(`Test failed: ${r.error ?? 'unknown error'}`); refresh(); },
    onError: (e) => toast.error(errMsg(e)),
  });
  const del = useMutation({
    mutationFn: (id: number) => api.delete(`/infra/monitoring/channels/${id}`),
    onSuccess: () => { toast.notify('Channel removed'); refresh(); },
    onError: (e) => toast.error(errMsg(e)),
  });
  const toggle = useMutation({
    mutationFn: (c: Channel) => api.patch(`/infra/monitoring/channels/${c.id}`, { enabled: !c.enabled }),
    onSuccess: refresh,
    onError: (e) => toast.error(errMsg(e)),
  });
  return (
    <div className="card" style={{ marginBottom: 14 }}>
      <div className="card-body">
        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          <h3 style={{ margin: 0 }}>Teams channels</h3>
          <GuideLink topic="alerts/teams-channel">How to set up a Teams channel</GuideLink>
          {canAdmin && <button className="btn btn-primary btn-sm" style={{ marginLeft: 'auto' }} onClick={() => setEditing('new')}>+ Add channel</button>}
        </div>
        <p className="muted" style={{ fontSize: 12.5 }}>{TEAMS_HELP} The webhook URL works like a password: it is stored encrypted and never shown again. After fixing a failing channel, use "Send test": it also lets the alerts it missed go out on the next run (within a minute).</p>
        <table className="table">
          <thead><tr><th>channel</th><th>status</th><th>webhook id</th><th /></tr></thead>
          <tbody>
            {channels.length === 0 && <tr><td colSpan={4} className="empty">No Teams channels yet.</td></tr>}
            {[...channels, ...personal].map((c) => (
              <tr key={c.id}>
                <td><CellText>{c.name}</CellText>{c.ownerUserId && <div className="muted" style={{ fontSize: 12 }}>personal chat of {c.ownerName ?? 'a user'}</div>}</td>
                <td>{channelStatus(c)}{c.lastError && c.failCount > 0 && <div className="muted" style={{ fontSize: 12 }}><CellText>{c.lastError}</CellText></div>}</td>
                <td className="muted" title="A short fingerprint of the webhook URL (the URL itself is never shown)">{c.hint}</td>
                <td style={{ whiteSpace: 'nowrap' }}>
                  {canAdmin && <>
                    <button className="btn btn-ghost btn-sm" disabled={test.isPending} onClick={() => test.mutate(c.id)}>Send test</button>{' '}
                    <button className="btn btn-ghost btn-sm" onClick={() => toggle.mutate(c)}>{c.enabled ? 'Turn off' : 'Turn on'}</button>{' '}
                    {!c.ownerUserId && <button className="btn btn-ghost btn-sm" onClick={() => setEditing(c)}>Edit</button>}{' '}
                    <button className="btn btn-ghost btn-sm" onClick={async () => { if (await ask({ message: `Remove "${c.name}"? Routes that send to it are removed too.`, danger: true, confirmLabel: 'Remove' })) del.mutate(c.id); }}>Remove</button>
                  </>}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {editing && <ChannelModal channel={editing === 'new' ? null : editing} onClose={() => setEditing(null)} onSaved={() => { setEditing(null); refresh(); }} />}
    </div>
  );
}

function ChannelModal({ channel, onClose, onSaved }: { channel: Channel | null; onClose: () => void; onSaved: () => void }) {
  const toast = useToast();
  const [name, setName] = useState(channel?.name ?? '');
  const [url, setUrl] = useState('');
  const save = useMutation({
    mutationFn: async () => {
      if (channel) await api.patch(`/infra/monitoring/channels/${channel.id}`, { name, ...(url.trim() ? { webhookUrl: url.trim() } : {}) });
      else await api.post('/infra/monitoring/channels', { name, webhookUrl: url.trim() });
    },
    onSuccess: () => { toast.notify('Channel saved — use "Send test" to check it'); onSaved(); },
    onError: (e) => toast.error(errMsg(e)),
  });
  const channelTitleId = useId();
  return (
    <Modal onClose={onClose} titleId={channelTitleId}>
        <div className="card-body">
          <h3 id={channelTitleId} style={{ marginTop: 0 }}>{channel ? 'Edit Teams channel' : 'Add Teams channel'}</h3>
          <div className="field"><label htmlFor="mon-name-as-you">Name (as you'll recognise it, e.g. "Infra team")</label>
            <input id="mon-name-as-you" className="input" maxLength={100} value={name} onChange={(e) => setName(e.target.value)} /></div>
          <div className="field"><label htmlFor="mon-workflows-webhook-url">Workflows webhook URL{channel ? ` (leave empty to keep the current one, id ${channel.hint})` : ''}</label>
            <input id="mon-workflows-webhook-url" className="input" type="password" autoComplete="off" spellCheck={false} value={url} onChange={(e) => setUrl(e.target.value)} placeholder="https://….logic.azure.com/… or https://….environment.api.powerplatform.com/…" /></div>
          <p className="muted" style={{ fontSize: 12.5 }}>{TEAMS_HELP}</p>
          <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end' }}>
            <button className="btn btn-ghost" onClick={onClose}>Cancel</button>
            <button className="btn btn-primary" disabled={save.isPending || !name.trim() || (!channel && !url.trim())} onClick={() => save.mutate()}>{save.isPending ? 'Saving…' : 'Save'}</button>
          </div>
        </div>
      </Modal>
  );
}

function RoutesCard({ canAdmin, routes, channels, meta, emailOn }: { canAdmin: boolean; routes: Route[]; channels: Channel[]; meta?: Meta; emailOn: boolean }) {
  const qc = useQueryClient();
  const ask = useConfirm();
  const toast = useToast();
  const [adding, setAdding] = useState(false);
  const refresh = () => qc.invalidateQueries({ queryKey: ['/infra/monitoring/routes'] });
  const patch = useMutation({
    mutationFn: ({ id, body }: { id: number; body: { enabled?: boolean; outagesOnly?: boolean } }) => api.patch(`/infra/monitoring/routes/${id}`, body),
    onSuccess: refresh,
    onError: (e) => toast.error(errMsg(e)),
  });
  const del = useMutation({
    mutationFn: (id: number) => api.delete(`/infra/monitoring/routes/${id}`),
    onSuccess: () => { toast.notify('Route removed'); refresh(); },
    onError: (e) => toast.error(errMsg(e)),
  });
  return (
    <div className="card" style={{ marginBottom: 14 }}>
      <div className="card-body">
        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          <h3 style={{ margin: 0 }}>Routes</h3>
          <GuideLink topic="alerts/routes">How routes work</GuideLink>
          {canAdmin && <button className="btn btn-primary btn-sm" style={{ marginLeft: 'auto' }} onClick={() => setAdding(true)}>+ Add route</button>}
        </div>
        <p className="muted" style={{ fontSize: 12.5 }}>Each route sends the alerts of some sites to one place. If several routes reach the same place, it gets each alert once. More than 5 alerts at once arrive as one summary.
          {!emailOn && ' E-mail alerts are off (Alert rules), so person and group routes only reach a person\'s own Teams chat.'}</p>
        <table className="table">
          <thead><tr><th>alerts of</th><th>go to</th><th>via</th><th>which alerts</th><th>on</th><th /></tr></thead>
          <tbody>
            {routes.length === 0 && <tr><td colSpan={6} className="empty">No routes yet. Start with "All sites → your infra team channel".</td></tr>}
            {routes.map((r) => (
              <tr key={r.id} style={r.enabled ? undefined : { opacity: 0.6 }}>
                <td><CellText>{r.scopeLabel}</CellText></td>
                <td><CellText>{r.targetLabel}</CellText></td>
                <td className="muted">{r.how}</td>
                <td>{canAdmin
                  ? <select className="input" style={{ maxWidth: 170 }} value={r.outagesOnly ? '1' : '0'} onChange={(e) => patch.mutate({ id: r.id, body: { outagesOnly: e.target.value === '1' } })} aria-label="Which alerts">
                      <option value="0">All alerts</option><option value="1">Outages only</option>
                    </select>
                  : r.outagesOnly ? 'Outages only' : 'All alerts'}</td>
                <td>{canAdmin
                  ? <input type="checkbox" checked={r.enabled} onChange={(e) => patch.mutate({ id: r.id, body: { enabled: e.target.checked } })} aria-label="Route on" />
                  : r.enabled ? 'Yes' : 'No'}</td>
                <td>{canAdmin && <button className="btn btn-ghost btn-sm" onClick={async () => { if (await ask({ message: 'Remove this route?', danger: true, confirmLabel: 'Remove' })) del.mutate(r.id); }}>Remove</button>}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {adding && <RouteModal channels={channels.filter((c) => !c.ownerUserId)} meta={meta} onClose={() => setAdding(false)} onSaved={() => { setAdding(false); refresh(); }} />}
    </div>
  );
}

function RouteModal({ channels, meta, onClose, onSaved }: { channels: Channel[]; meta?: Meta; onClose: () => void; onSaved: () => void }) {
  const toast = useToast();
  const sites = useQuery({ queryKey: ['/infra/monitoring/sites'], queryFn: async () => (await api.get('/infra/monitoring/sites')).data as Site[] });
  const [scope, setScope] = useState('all');
  const [scopeId, setScopeId] = useState('');
  const [target, setTarget] = useState('channel');
  const [targetId, setTargetId] = useState('');
  const [outagesOnly, setOutagesOnly] = useState(false);
  const poc = scope === 'poc';
  const save = useMutation({
    mutationFn: () => api.post('/infra/monitoring/routes', poc
      ? { scope: 'poc', target: 'poc', outagesOnly }
      : { scope, scopeId: scope === 'all' ? null : Number(scopeId) || null, target, targetId: Number(targetId) || null, outagesOnly }),
    onSuccess: () => { toast.notify('Route added'); onSaved(); },
    onError: (e) => toast.error(errMsg(e)),
  });
  const needScope = scope === 'server' || scope === 'project' || scope === 'site';
  const ready = poc || ((!needScope || !!scopeId) && !!targetId);
  const routeTitleId = useId();
  return (
    <Modal onClose={onClose} titleId={routeTitleId}>
        <div className="card-body">
          <h3 id={routeTitleId} style={{ marginTop: 0 }}>Add route</h3>
          <div className="grid-2">
            <div className="field"><label htmlFor="mon-alerts-of">Alerts of</label>
              <select id="mon-alerts-of" className="input" value={scope} onChange={(e) => { setScope(e.target.value); setScopeId(''); }}>
                <option value="all">All sites</option>
                <option value="server">Every site on a server</option>
                <option value="project">Every site of a project</option>
                <option value="site">One site</option>
                <option value="poc">Each project → its POC</option>
              </select></div>
            {scope === 'server' && <div className="field"><label htmlFor="mon-route-server">Server</label>
              <SearchSelect inputId="mon-route-server" ariaLabel="Server" emptyLabel="Choose…" value={scopeId} onChange={setScopeId}
                options={(meta?.servers ?? []).map((s) => ({ value: String(s.id), label: s.name, hint: [s.publicIp, s.privateIp].filter(Boolean).join(' · ') || undefined }))} /></div>}
            {scope === 'project' && <div className="field"><label htmlFor="mon-route-project">Project</label>
              <SearchSelect inputId="mon-route-project" ariaLabel="Project" emptyLabel="Choose…" value={scopeId} onChange={setScopeId}
                options={(meta?.projects ?? []).map((p) => ({ value: String(p.id), label: p.name, search: p.pocName ?? undefined }))} /></div>}
            {scope === 'site' && <div className="field"><label htmlFor="mon-route-site">Site</label>
              <SearchSelect inputId="mon-route-site" ariaLabel="Site" emptyLabel="Choose…" value={scopeId} onChange={setScopeId}
                options={(sites.data ?? []).filter((x) => x.enabled).map((x) => ({ value: String(x.environmentId), label: x.url ?? `#${x.environmentId}`, hint: [x.projectName, x.serverName].filter(Boolean).join(' · ') || undefined }))} /></div>}
            {poc ? (
              <p className="muted col-span" style={{ margin: 0 }}>Each project's POC gets the alerts of that project's sites — by e-mail (when e-mail alerts are on) and in their own Teams chat if they set one up under "My Teams chat". It follows POC changes automatically.
                {meta && ` ${meta.projects.filter((p) => p.pocName).length} of ${meta.projects.length} projects have a POC set.`}</p>
            ) : (
              <>
                <div className="field"><label htmlFor="mon-go-to">Go to</label>
                  <select id="mon-go-to" className="input" value={target} onChange={(e) => { setTarget(e.target.value); setTargetId(''); }}>
                    <option value="channel">A Teams channel</option>
                    <option value="user">A person</option>
                    <option value="group">A reminder group (e-mail)</option>
                  </select></div>
                <div className="field"><label htmlFor="mon-route-target">{target === 'channel' ? 'Channel' : target === 'user' ? 'Person' : 'Group'}</label>
                  <SearchSelect inputId="mon-route-target" ariaLabel={target === 'channel' ? 'Channel' : target === 'user' ? 'Person' : 'Group'} emptyLabel="Choose…" value={targetId} onChange={setTargetId}
                    options={target === 'channel' ? channels.map((c) => ({ value: String(c.id), label: c.name }))
                      : target === 'user' ? (meta?.users ?? []).map((u) => ({ value: String(u.id), label: u.name }))
                      : (meta?.reminderGroups ?? []).map((g) => ({ value: String(g.id), label: g.name, hint: `${g.members} member(s)` }))} />
                  {target === 'channel' && !channels.length && <div className="muted" style={{ fontSize: 12 }}>Add a Teams channel first.</div>}</div>
              </>
            )}
            <div className="field col-span"><label><input type="checkbox" checked={outagesOnly} onChange={(e) => setOutagesOnly(e.target.checked)} /> Outages only (site down / server down — no SSL, slow or DNS warnings)</label></div>
          </div>
          <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end' }}>
            <button className="btn btn-ghost" onClick={onClose}>Cancel</button>
            <button className="btn btn-primary" disabled={save.isPending || !ready} onClick={() => save.mutate()}>{save.isPending ? 'Saving…' : 'Add route'}</button>
          </div>
        </div>
      </Modal>
  );
}

/** Any Monitoring user can connect their own Teams chat (used by person and POC routes). */
function MyChatCard() {
  const qc = useQueryClient();
  const ask = useConfirm();
  const toast = useToast();
  const mine = useQuery({ queryKey: ['/infra/monitoring/my-channel'], queryFn: async () => (await api.get('/infra/monitoring/my-channel')).data as Channel | null });
  const [url, setUrl] = useState('');
  const refresh = () => { qc.invalidateQueries({ queryKey: ['/infra/monitoring/my-channel'] }); qc.invalidateQueries({ queryKey: ['/infra/monitoring/channels'] }); qc.invalidateQueries({ queryKey: ['/infra/monitoring/routes'] }); };
  const save = useMutation({
    mutationFn: () => api.put('/infra/monitoring/my-channel', { webhookUrl: url.trim() }),
    onSuccess: () => { setUrl(''); toast.notify('Your Teams chat is connected — use "Send test" to check it'); refresh(); },
    onError: (e) => toast.error(errMsg(e)),
  });
  const test = useMutation({
    mutationFn: async () => (await api.post('/infra/monitoring/my-channel/test', {})).data as { ok: boolean; error: string | null },
    onSuccess: (r) => { if (r.ok) toast.notify('Test message sent to your Teams chat'); else toast.error(`Test failed: ${r.error ?? 'unknown error'}`); refresh(); },
    onError: (e) => toast.error(errMsg(e)),
  });
  const del = useMutation({
    mutationFn: () => api.delete('/infra/monitoring/my-channel'),
    onSuccess: () => { toast.notify('Your Teams chat is disconnected'); refresh(); },
    onError: (e) => toast.error(errMsg(e)),
  });
  const c = mine.data;
  return (
    <div className="card">
      <div className="card-body">
        <h3 style={{ marginTop: 0 }}>My Teams chat</h3>
        <p style={{ margin: '-6px 0 6px' }}><GuideLink topic="alerts/my-teams-chat">Step by step</GuideLink></p>
        <p className="muted" style={{ fontSize: 12.5 }}>Optional. Connect your own Teams chat to receive the alerts that routes send to you (as a person, or as a project's POC). In Teams: open your chat with the Workflows app (or any chat) → Workflows → "Send webhook alerts to a chat" → copy the URL.</p>
        {c && <p>Connected (webhook id {c.hint}) · {channelStatus(c)}{' '}
          <button className="btn btn-ghost btn-sm" disabled={test.isPending} onClick={() => test.mutate()}>Send test</button>{' '}
          <button className="btn btn-ghost btn-sm" onClick={async () => { if (await ask({ message: 'Disconnect your Teams chat?', danger: true, confirmLabel: 'Disconnect' })) del.mutate(); }}>Disconnect</button></p>}
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          <input className="input" style={{ maxWidth: 520 }} type="password" autoComplete="off" spellCheck={false} value={url} onChange={(e) => setUrl(e.target.value)}
            placeholder={c ? 'Paste a new webhook URL to replace it' : 'Paste your Workflows webhook URL'} aria-label="My Teams chat webhook URL" />
          <button className="btn btn-primary" disabled={save.isPending || !url.trim()} onClick={() => save.mutate()}>{c ? 'Replace' : 'Connect'}</button>
        </div>
      </div>
    </div>
  );
}
