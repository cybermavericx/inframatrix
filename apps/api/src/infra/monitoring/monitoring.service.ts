import { Injectable, Logger } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { In, IsNull, LessThan, Not, Repository } from 'typeorm';
import type { QueryDeepPartialEntity } from 'typeorm/query-builder/QueryPartialEntity';
import { Environment } from '../entities/environment.entity';
import { Project } from '../entities/project.entity';
import { ProjectStatus } from '../entities/project-status.entity';
import { Integration } from '../entities/integration.entity';
import { Server } from '../entities/server.entity';
import {
  MonitorCheck,
  MonitorIncident,
  MonitorNotification,
  MonitorSettings,
  MonitorSite,
  IncidentType,
} from './monitor.entities';
import { AlertDelivery } from './alert-delivery';
import { dnsProbe, httpProbe, HttpResult, sameSite, tlsProbe } from './probes';
import { isCloudflareIp } from './cloudflare-ranges';
import { siteUrl } from './ssrf-guard';
import { cdnGroup, serverGroups, type GroupSite } from './grouping';
import { cloudflareStatus } from './cf-status';

const DEFAULT_SSL_DAYS = [30, 14, 7, 1];
const CONCURRENCY = 10;
const SAMPLE_EVERY_MS = 55 * 60_000;
const SLOW_CHECKS = 3;
const SLOW_FLOOR_MS = 1000;
const GUARD_MIN_CHECKS = 5;
export const RETENTION_DAYS = 90;
/** incidents that are alerted once, never repeated (threshold-based or informational) */
const NO_REPEAT: IncidentType[] = [
  'SSL_EXPIRING',
  'CERT_CHANGED',
  'DNS_MISMATCH',
  'OFFSITE_REDIRECT',
];

/** Run `fn` over items with at most `n` in flight. */
async function pool<T, R>(
  items: T[],
  n: number,
  fn: (t: T) => Promise<R>,
): Promise<R[]> {
  const out: R[] = [];
  let i = 0;
  await Promise.all(
    Array.from({ length: Math.min(n, items.length) }, async () => {
      while (i < items.length) {
        const k = i++;
        out[k] = await fn(items[k]);
      }
    }),
  );
  return out;
}

/** "HH:MM" now in Asia/Dubai (the app's scheduler time zone). */
function dubaiHm(d = new Date()): string {
  return new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Asia/Dubai',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).format(d);
}
export function inQuietHours(
  from?: string | null,
  to?: string | null,
  now = dubaiHm(),
): boolean {
  if (!from || !to || from === to) return false;
  return from < to ? now >= from && now < to : now >= from || now < to; // range may wrap midnight
}

function median(a: number[]): number | null {
  if (!a.length) return null;
  const s = [...a].sort((x, y) => x - y);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : Math.round((s[m - 1] + s[m]) / 2);
}

type SiteWithEnv = MonitorSite & { environment: Environment };

/** at most this many neighbours of one server are re-checked at once */
const NEIGHBOURS_PER_SERVER = 20;
/** a neighbour checked this recently is not checked again */
const NEIGHBOUR_FRESH_MS = 30_000;

/**
 * The other sites on the servers of sites that just started failing (0 → ≥1 failed checks in this
 * run), that are not part of this run and were not checked in the last 30 s.
 */
function neighbours(
  ran: SiteWithEnv[],
  active: SiteWithEnv[],
  before: Map<number, number>,
  now: Date,
): SiteWithEnv[] {
  const servers = new Set(
    ran
      .filter(
        (x) =>
          x.environment.serverId &&
          x.consecutiveFails > 0 &&
          (before.get(x.id) ?? 0) === 0,
      )
      .map((x) => x.environment.serverId as number),
  );
  if (!servers.size) return [];
  const ranIds = new Set(ran.map((x) => x.id));
  const count = new Map<number, number>();
  return active.filter((x) => {
    const sid = x.environment.serverId;
    if (!sid || !servers.has(sid) || ranIds.has(x.id) || x.state === 'SKIPPED')
      return false;
    if (
      x.lastCheckedAt &&
      now.getTime() - x.lastCheckedAt.getTime() < NEIGHBOUR_FRESH_MS
    )
      return false;
    const n = count.get(sid) ?? 0;
    if (n >= NEIGHBOURS_PER_SERVER) return false;
    count.set(sid, n + 1);
    return true;
  });
}

@Injectable()
export class MonitoringService {
  private readonly logger = new Logger('Monitoring');
  private running = false;
  /** last `cf-ray` seen per environment (HTTP check) — feeds Cloudflare detection in the hourly DNS check */
  private readonly cfRay = new Map<number, boolean>();
  /** open incidents by key, loaded once per run (runs never overlap) so per-site logic needs no queries */
  private open = new Map<string, MonitorIncident>();
  /** incidents closed during the current run whose "Resolved" message goes out after the run */
  private toAnnounce: MonitorIncident[] = [];
  private key(type: IncidentType, env?: number | null, server?: number | null) {
    return `${type}|${env ?? ''}|${server ?? ''}`;
  }
  private async loadOpen() {
    this.open = new Map(
      (await this.incidents.find({ where: { resolvedAt: IsNull() } })).map(
        (i) => [this.key(i.type, i.environmentId, i.serverId), i],
      ),
    );
  }

  constructor(
    @InjectRepository(MonitorSettings)
    private readonly settingsRepo: Repository<MonitorSettings>,
    @InjectRepository(MonitorSite)
    private readonly sites: Repository<MonitorSite>,
    @InjectRepository(MonitorCheck)
    private readonly checks: Repository<MonitorCheck>,
    @InjectRepository(MonitorIncident)
    private readonly incidents: Repository<MonitorIncident>,
    @InjectRepository(Environment)
    private readonly envs: Repository<Environment>,
    @InjectRepository(Integration)
    private readonly integrations: Repository<Integration>,
    @InjectRepository(Server) private readonly servers: Repository<Server>,
    @InjectRepository(MonitorNotification)
    private readonly notes: Repository<MonitorNotification>,
    private readonly delivery: AlertDelivery,
  ) {}

  isRunning() {
    return this.running;
  }

  async settings(): Promise<MonitorSettings> {
    const s = await this.settingsRepo.findOne({ where: { id: 1 } });
    if (s) return s;
    return this.settingsRepo.save(
      this.settingsRepo.create({ id: 1, sslDays: DEFAULT_SSL_DAYS }),
    );
  }

  /** One site row per environment that has a URL. New `live` environments start enabled, others disabled. */
  async syncSites(): Promise<number> {
    const missing: { id: number; type: string }[] = await this.envs
      .createQueryBuilder('e')
      .leftJoin(MonitorSite, 's', 's.environment_id = e.id')
      .select(['e.id AS id', 'e.type AS type'])
      .where('s.id IS NULL')
      .andWhere("e.url IS NOT NULL AND e.url <> ''")
      .andWhere('e.deleted_at IS NULL')
      .getRawMany();
    if (!missing.length) return 0;
    // INSERT IGNORE: if another app process (or a parallel run) added the same environment's row a
    // moment ago, skip it instead of failing the whole run on the unique key
    await this.sites
      .createQueryBuilder()
      .insert()
      .into(MonitorSite)
      .values(
        missing.map((m) => {
          const enabled = String(m.type).toLowerCase() === 'live';
          const row: QueryDeepPartialEntity<MonitorSite> = {
            environmentId: Number(m.id),
            enabled,
            state: enabled ? 'PENDING' : 'DISABLED',
          };
          return row;
        }),
      )
      .orIgnore()
      .execute();
    return missing.length;
  }

  // ------------------------------------------------------------------ scheduled entry points

  /** Set by the hourly cron; the next tick does the SSL/DNS pass (so the two never collide). */
  private hourlyDue = true;
  lastTickAt: Date | null = null;

  /** Every minute: HTTP-check the sites whose interval has come round, plus the hourly SSL/DNS pass when
   *  it is due. Never overlaps itself (one run at a time; a skipped minute is picked up by the next). */
  async tick(): Promise<void> {
    if (this.running) return;
    this.running = true;
    try {
      await this.syncSites();
      await this.loadOpen();
      const s = await this.settings();
      const now = new Date();
      const off = await this.projectOffEnvs();
      await this.applyProjectOff(off);
      const active = (
        await this.sites.find({
          where: { enabled: true },
          relations: { environment: true },
        })
      ).filter(
        (x) =>
          x.environment &&
          !off.has(x.environmentId) &&
          !(x.pausedUntil && x.pausedUntil > now),
      ) as SiteWithEnv[];
      const moved = await this.trackUrls(active, s);
      const due = active.filter((x) => !x.nextCheckAt || x.nextCheckAt <= now);
      if (due.length) {
        const before = new Map(due.map((x) => [x.id, x.consecutiveFails]));
        await this.httpRun(due, s);
        // a site that just started failing: re-check the other sites on its server now, so a server
        // outage is seen as one event (sites are otherwise checked at different moments)
        const nb = neighbours(due, active, before, now);
        if (nb.length) await this.httpRun(nb, s, true);
      }
      if (this.hourlyDue) {
        this.hourlyDue = false;
        await this.sslAndDns(active, s);
        await this.updateBaselines();
      } else if (moved.length) await this.sslAndDns(moved, s);
      await this.dispatchAlerts();
      this.lastTickAt = new Date();
    } catch (e) {
      this.logger.error(`tick failed: ${(e as Error).message}`);
    } finally {
      this.running = false;
    }
  }

  /** Hourly cron: certificates, DNS, Cloudflare cross-check, response-time baselines (run by the next tick). */
  markHourlyDue() {
    this.hourlyDue = true;
  }

  /** "Check now" on one site: HTTP + SSL + DNS straight away. Returns null if a run is in progress. */
  async checkOne(siteId: number): Promise<MonitorSite | null> {
    // a scheduled run usually finishes within seconds: wait up to 20 s for it before queueing
    for (let i = 0; i < 80 && this.running; i++)
      await new Promise((r) => setTimeout(r, 250));
    if (this.running) return null;
    this.running = true;
    try {
      const site = await this.sites.findOne({
        where: { id: siteId },
        relations: { environment: true },
      });
      if (!site?.environment) return site;
      if ((await this.projectOffEnvs()).has(site.environmentId)) return site;
      const s = await this.settings();
      await this.loadOpen();
      await this.trackUrls([site as SiteWithEnv], s);
      await this.httpRun([site as SiteWithEnv], s, true);
      await this.sslAndDns([site as SiteWithEnv], s);
      await this.dispatchAlerts();
      return this.sites.findOne({ where: { id: siteId } });
    } finally {
      this.running = false;
    }
  }

  /**
   * Environments whose project is in a status with "Monitor sites" = No (Infra → Project statuses),
   * mapped to that status's name. A status missing from the list counts as monitored (fail safe:
   * never silence a site by accident).
   */
  async projectOffEnvs(): Promise<Map<number, string>> {
    const rows: { id: number; name: string }[] = await this.envs
      .createQueryBuilder('e')
      .innerJoin(Project, 'p', 'p.id = e.project_id')
      .innerJoin(
        ProjectStatus,
        'ps',
        'ps.status_key = p.status COLLATE utf8mb4_unicode_ci',
      )
      .select(['e.id AS id', 'ps.name AS name'])
      .where('ps.monitor = 0')
      .andWhere('e.deleted_at IS NULL')
      .getRawMany();
    return new Map(rows.map((r) => [Number(r.id), String(r.name)]));
  }

  /**
   * Follow project statuses: sites of a not-monitored project move to PROJECT_OFF and their open
   * incidents close quietly (no "Resolved" message: the site did not recover). When the project is
   * moved back to a monitored status, its sites return to PENDING (or PAUSED) and are checked again
   * with their own settings, which were never changed.
   */
  private async applyProjectOff(off: Map<number, string>) {
    const now = new Date();
    const offIds = [...off.keys()];
    if (offIds.length) {
      const toOff = await this.sites.find({
        where: {
          environmentId: In(offIds),
          enabled: true,
          state: Not('PROJECT_OFF'),
        },
      });
      if (toOff.length)
        await this.sites.update(
          { id: In(toOff.map((x) => x.id)) },
          {
            state: 'PROJECT_OFF',
            stateSince: now,
            consecutiveFails: 0,
            nextCheckAt: null,
          },
        );
      for (const [k, inc] of this.open) {
        if (!inc.environmentId || !off.has(inc.environmentId)) continue;
        this.open.delete(k);
        inc.resolvedAt = now;
        inc.detail =
          `${inc.detail ? `${inc.detail} · ` : ''}closed: project ${off.get(inc.environmentId)}, not monitored`.slice(
            0,
            500,
          );
        await this.incidents.save(inc);
      }
    }
    const back = (
      await this.sites.find({ where: { state: 'PROJECT_OFF' } })
    ).filter((x) => !off.has(x.environmentId));
    for (const x of back)
      await this.sites.update(
        { id: x.id },
        {
          state: !x.enabled
            ? 'DISABLED'
            : x.pausedUntil && x.pausedUntil > now
              ? 'PAUSED'
              : 'PENDING',
          stateSince: now,
          nextCheckAt: null,
        },
      );
  }

  async purge(days = RETENTION_DAYS): Promise<number> {
    const cutoff = new Date(Date.now() - days * 86_400_000);
    const r = await this.checks.delete({ checkedAt: LessThan(cutoff) });
    await this.notes.delete({ sentAt: LessThan(cutoff) });
    return r.affected ?? 0;
  }

  // ------------------------------------------------------------------ URL edits

  /** The monitor always checks the environment's current URL (it is read from Infra on every run). When
   *  that URL was edited since the last check, the old address's results no longer apply: reset the
   *  site's state, SSL/DNS data and baseline, close its open incidents without a message, and check the new
   *  address straight away. Returns the sites whose URL changed (first sight excluded). */
  private async trackUrls(
    list: SiteWithEnv[],
    s: MonitorSettings,
  ): Promise<SiteWithEnv[]> {
    const now = new Date();
    const touched: SiteWithEnv[] = [];
    const moved: SiteWithEnv[] = [];
    for (const site of list) {
      const url = siteUrl(site.environment.url).slice(0, 300);
      if (site.checkedUrl === url) continue;
      touched.push(site);
      const first = site.checkedUrl == null;
      site.checkedUrl = url;
      site.urlSince = now;
      if (first) continue;
      moved.push(site);
      Object.assign(site, {
        state: 'PENDING',
        stateSince: now,
        httpStatus: null,
        responseMs: null,
        lastError: null,
        protectedSite: false,
        consecutiveFails: 0,
        slowCount: 0,
        baselineMs: null,
        finalHost: null,
        nextCheckAt: null,
        sslValidTo: null,
        sslDaysLeft: null,
        sslValid: null,
        sslError: null,
        sslIssuer: null,
        sslAlertedThreshold: null,
        sslCheckedAt: null,
        resolvedIps: null,
        dnsState: null,
        cdnDetected: false,
        dnsCheckedAt: null,
      } satisfies Partial<MonitorSite>);
      this.cfRay.delete(site.environmentId);
      for (const inc of [...this.open.values()])
        if (inc.environmentId === site.environmentId)
          await this.resolveIncident(
            { type: inc.type, environmentId: site.environmentId },
            s,
            true,
          );
    }
    if (touched.length) await this.saveSites(touched);
    return moved;
  }

  // ------------------------------------------------------------------ HTTP checks

  private async httpRun(
    list: SiteWithEnv[],
    s: MonitorSettings,
    single = false,
  ): Promise<void> {
    const now = new Date();
    const results = await pool(list, CONCURRENCY, (site) =>
      httpProbe(siteUrl(site.environment.url), s.timeoutSec * 1000),
    );
    // "Is it us?": most HEALTHY sites failing at once means our own network, not the sites. Only sites
    // that were up with no failures before this run count: re-checks of sites that are already failing
    // (the retry interval) are all failures by nature and must not look like a network problem.
    const judged = results.filter(
      (r, i) =>
        !r.refused && list[i].state === 'UP' && list[i].consecutiveFails === 0,
    );
    const failed = judged.filter((r) => !r.ok).length;
    const suspect =
      !single &&
      judged.length >= GUARD_MIN_CHECKS &&
      (failed * 100) / judged.length >= s.guardPercent;
    if (!single && judged.length >= GUARD_MIN_CHECKS) {
      if (suspect)
        await this.openIncident({
          type: 'MONITOR_NETWORK',
          detail: `${failed} of ${judged.length} healthy sites failed in one run; alerts held until the network recovers`,
        });
      else await this.resolveIncident({ type: 'MONITOR_NETWORK' }, s);
    }

    const rows: QueryDeepPartialEntity<MonitorCheck>[] = [];
    for (let i = 0; i < list.length; i++) {
      const site = list[i];
      const r = results[i];
      this.cfRay.set(site.environmentId, r.cfRay);
      const prevState = site.state;
      await this.applyHttp(site, r, s, suspect, now);
      const changed = site.state !== prevState;
      if (
        !r.refused &&
        (changed ||
          !r.ok ||
          !site.lastSampleAt ||
          now.getTime() - site.lastSampleAt.getTime() >= SAMPLE_EVERY_MS)
      ) {
        rows.push({
          environmentId: site.environmentId,
          checkedAt: now,
          ok: r.ok,
          httpStatus: r.status,
          responseMs: r.ms,
          error: r.error,
          suspect: suspect && !r.ok,
        });
        site.lastSampleAt = now;
      }
      // while failing (confirming a failure, or waiting for recovery) re-check at the retry interval
      const base = site.intervalMin ?? s.intervalMin;
      const retry = site.retryIntervalMin ?? s.retryIntervalMin ?? 1;
      const interval =
        site.consecutiveFails > 0 && !r.refused ? Math.min(retry, base) : base;
      site.nextCheckAt = new Date(now.getTime() + interval * 60_000);
      site.lastCheckedAt = now;
    }
    if (rows.length) await this.checks.insert(rows);
    await this.saveSites(list);
    await this.correlateServers(s);
  }

  private async applyHttp(
    site: SiteWithEnv,
    r: HttpResult,
    s: MonitorSettings,
    suspect: boolean,
    now: Date,
  ) {
    const setState = (st: MonitorSite['state']) => {
      if (site.state !== st) {
        site.state = st;
        site.stateSince = now;
      }
    };
    site.httpStatus = r.status;
    site.responseMs = r.ms;
    site.lastError = r.error;
    // where the site ended up last time — the baseline for the "now redirects elsewhere" alert
    const prevFinal = site.finalHost;
    site.finalHost = r.finalHost;
    site.protectedSite = r.protectedSite;
    const env = site.environmentId;

    if (!r.refused && site.state !== 'UP' && site.state !== 'DOWN')
      setState('PENDING');
    if (r.refused) {
      site.consecutiveFails = 0;
      setState('SKIPPED');
      await this.resolveIncident({ type: 'DOWN', environmentId: env }, s, true);
      return;
    }
    if (r.ok) {
      site.consecutiveFails = 0;
      if (site.state === 'DOWN')
        await this.resolveIncident({ type: 'DOWN', environmentId: env }, s);
      setState('UP');
      // slow vs this site's own 7-day median
      const slow =
        s.slowMultiplier > 0 &&
        !!site.baselineMs &&
        (r.ms ?? 0) >
          Math.max(site.baselineMs * s.slowMultiplier, SLOW_FLOOR_MS);
      site.slowCount = slow ? site.slowCount + 1 : 0;
      if (site.slowCount >= SLOW_CHECKS)
        await this.openIncident({
          type: 'SLOW',
          environmentId: env,
          detail: `Responding in ${r.ms} ms (normal ≈ ${site.baselineMs} ms)`,
        });
      else if (!slow)
        await this.resolveIncident(
          { type: 'SLOW', environmentId: env },
          s,
          true,
        );
      // Alert on a CHANGE only: a site that stayed on its own domain last time and now lands on another.
      // A site that already redirected elsewhere when first checked (an alias domain, a parked or
      // moved site) is shown on the page but is its normal state, not an incident.
      const startHost = (() => {
        try {
          return new URL(siteUrl(site.environment.url)).hostname;
        } catch {
          return '';
        }
      })();
      const wasOnSite =
        !!prevFinal && !!startHost && sameSite(startHost, prevFinal);
      if (r.offsite) {
        if (wasOnSite)
          await this.openIncident({
            type: 'OFFSITE_REDIRECT',
            environmentId: env,
            detail: `Used to stay on ${prevFinal}; now ends up on ${r.finalHost}`,
          });
      } else
        await this.resolveIncident(
          { type: 'OFFSITE_REDIRECT', environmentId: env },
          s,
        );
      return;
    }
    if (suspect) return; // not counted: probably our network
    site.consecutiveFails += 1;
    const need = site.failsBeforeAlert ?? s.failsBeforeAlert;
    if (site.consecutiveFails >= need && site.state !== 'DOWN') {
      setState('DOWN');
      await this.openIncident({
        type: 'DOWN',
        environmentId: env,
        detail: `${r.error ?? 'No response'} (${site.consecutiveFails} failed checks in a row)`,
      });
    }
  }

  /**
   * Group outages (see grouping.ts): many Cloudflare sites failing at Cloudflare → one CDN_DOWN; many
   * sites of one server Down → one SERVER_DOWN. The site incidents not yet alerted are grouped under it
   * (recorded, not sent on their own). When a group clears, sites that are still Down are ungrouped
   * and alert on their own: they are real site problems.
   */
  private async correlateServers(s: MonitorSettings) {
    const all = await this.sites.find({
      where: { enabled: true },
      relations: { environment: true },
    });
    const now = new Date();
    const checked: GroupSite[] = [];
    for (const x of all) {
      if (
        !x.environment ||
        (x.pausedUntil && x.pausedUntil > now) ||
        !['UP', 'DOWN', 'PENDING'].includes(x.state) ||
        (x.state === 'PENDING' && !x.lastCheckedAt)
      )
        continue;
      checked.push({
        environmentId: x.environmentId,
        serverId: x.environment.serverId ?? null,
        cdn: x.cdnDetected || this.cfRay.get(x.environmentId) === true,
        down: x.state === 'DOWN',
        httpStatus: x.httpStatus ?? null,
        cfRay: this.cfRay.get(x.environmentId) === true,
      });
    }

    // 1. Cloudflare
    const cdn = cdnGroup(checked, s.cdnGroupPercent ?? 50);
    if (cdn) {
      const isNew = !this.open.has(this.key('CDN_DOWN'));
      const cfSays = isNew ? await cloudflareStatus() : null;
      const detail = `${cdn.failing.length} of ${cdn.total} Cloudflare sites failing across ${cdn.servers} servers — likely Cloudflare, not our servers${cfSays ? `. Cloudflare reports: ${cfSays}` : ''}`;
      const inc = await this.openIncident({ type: 'CDN_DOWN', detail });
      await this.group(inc, cdn.failing, isNew ? null : detail);
    } else await this.ungroupAndResolve({ type: 'CDN_DOWN' }, s);

    // 2. servers (sites already explained by Cloudflare don't count)
    const groups = serverGroups(
      checked,
      s.serverGroupPercent ?? 50,
      new Set(cdn?.failing ?? []),
    );
    const hit = new Set(groups.map((g) => g.serverId));
    for (const g of groups) {
      const detail = `${g.failing.length} of ${g.total} monitored sites on this server are down — likely the server, not the sites`;
      const inc = await this.openIncident({
        type: 'SERVER_DOWN',
        serverId: g.serverId,
        detail,
      });
      await this.group(inc, g.failing, detail);
    }
    for (const inc of [...this.open.values()])
      if (inc.type === 'SERVER_DOWN' && inc.serverId && !hit.has(inc.serverId))
        await this.ungroupAndResolve(
          { type: 'SERVER_DOWN', serverId: inc.serverId },
          s,
        );
  }

  /** Group the not-yet-alerted Down incidents of these sites under `inc`; keep its detail current. */
  private async group(
    inc: MonitorIncident,
    envIds: number[],
    detail: string | null,
  ) {
    if (detail && inc.detail !== detail.slice(0, 500)) {
      inc.detail = detail.slice(0, 500);
      await this.incidents.update({ id: inc.id }, { detail: inc.detail });
    }
    if (!envIds.length) return;
    await this.incidents.update(
      {
        type: 'DOWN',
        environmentId: In(envIds),
        resolvedAt: IsNull(),
        notifiedAt: IsNull(),
        groupedUnder: IsNull(),
      },
      { groupedUnder: inc.id },
    );
  }

  /** Close a group: its still-open site incidents become their own alerts again. */
  private async ungroupAndResolve(
    p: { type: IncidentType; serverId?: number },
    s: MonitorSettings,
  ) {
    const inc = this.open.get(this.key(p.type, undefined, p.serverId));
    if (!inc) return;
    await this.incidents.update(
      { groupedUnder: inc.id, resolvedAt: IsNull() },
      { groupedUnder: null },
    );
    await this.resolveIncident(p, s);
  }

  // ------------------------------------------------------------------ SSL + DNS (hourly)

  private async sslAndDns(list: SiteWithEnv[], s: MonitorSettings) {
    if (!list.length) return;
    const now = new Date();
    const envIds = list.map((x) => x.environmentId);
    const cdnTypes = s.cdnIntegrationTypeIds ?? [];
    const cdnEnvIds = new Set<number>(
      cdnTypes.length
        ? (
            await this.integrations.find({
              where: {
                environmentId: In(envIds),
                integrationTypeId: In(cdnTypes),
              },
            })
          ).map((i) => Number(i.environmentId))
        : [],
    );
    const serverIds = [
      ...new Set(
        list.map((x) => x.environment.serverId).filter((v): v is number => !!v),
      ),
    ];
    const servers = serverIds.length
      ? await this.servers.find({ where: { id: In(serverIds) } })
      : [];
    const ipOf = new Map(
      servers.map((sv) => [
        sv.id,
        (sv.publicIp ?? '').split(/[\s,;]+/).filter(Boolean),
      ]),
    );

    await pool(list, CONCURRENCY, async (site) => {
      // one site's unexpected failure must never abort the pass for every other site
      try {
        await this.sslAndDnsOne(site, s, now, cdnEnvIds, ipOf);
      } catch (e) {
        this.logger.warn(
          `SSL/DNS check failed for environment ${site.environmentId}: ${(e as Error).message}`,
        );
      }
    });
    await this.saveSites(list);
  }

  private async sslAndDnsOne(
    site: SiteWithEnv,
    s: MonitorSettings,
    now: Date,
    cdnEnvIds: Set<number>,
    ipOf: Map<number, string[]>,
  ) {
    {
      const url = siteUrl(site.environment.url);
      const env = site.environmentId;
      const [t, d] = await Promise.all([
        tlsProbe(url, s.timeoutSec * 1000),
        dnsProbe(url),
      ]);

      // ---- SSL
      if (!t.refused && url.toLowerCase().startsWith('https:')) {
        const prevIssuer = site.sslIssuer,
          prevDays = site.sslDaysLeft;
        site.sslValidTo = t.validTo;
        site.sslDaysLeft = t.daysLeft;
        site.sslValid = t.valid;
        site.sslError = t.error;
        site.sslIssuer = t.issuer ?? site.sslIssuer;
        site.sslCheckedAt = now;
        if (t.valid === false)
          await this.openIncident({
            type: 'SSL_INVALID',
            environmentId: env,
            detail: t.error ?? 'Certificate problem',
          });
        else if (t.valid === true)
          await this.resolveIncident(
            { type: 'SSL_INVALID', environmentId: env },
            s,
          );
        if (
          t.issuer &&
          prevIssuer &&
          t.issuer !== prevIssuer &&
          (prevDays ?? 0) > 30
        ) {
          const inc = await this.openIncident({
            type: 'CERT_CHANGED',
            environmentId: env,
            detail: `Issuer changed from ${prevIssuer} to ${t.issuer} while the old certificate still had ${prevDays} days left`,
          });
          await this.incidents.update({ id: inc.id }, { resolvedAt: now });
        }
        if (t.daysLeft !== null) {
          const days = [
            ...(site.sslDays ?? s.sslDays ?? DEFAULT_SSL_DAYS),
          ].sort((a, b) => a - b);
          const crossed = days.find((x) => (t.daysLeft as number) <= x);
          if (
            t.daysLeft >= 0 &&
            crossed !== undefined &&
            (site.sslAlertedThreshold == null ||
              crossed < site.sslAlertedThreshold)
          ) {
            await this.resolveIncident(
              { type: 'SSL_EXPIRING', environmentId: env },
              s,
              true,
            );
            await this.openIncident(
              {
                type: 'SSL_EXPIRING',
                environmentId: env,
                detail: `Certificate expires in ${t.daysLeft} day(s) (${t.validTo?.toISOString().slice(0, 10)})`,
              },
              true,
            );
            site.sslAlertedThreshold = crossed;
          } else if (crossed === undefined) {
            await this.resolveIncident(
              { type: 'SSL_EXPIRING', environmentId: env },
              s,
              true,
            );
            site.sslAlertedThreshold = null;
          }
        }
      }

      // ---- DNS vs our server (Cloudflare-aware)
      site.resolvedIps = d.ips.join(', ').slice(0, 255) || null;
      site.cdnRecorded = cdnEnvIds.has(env);
      site.cdnDetected =
        d.ips.some(isCloudflareIp) || this.cfRay.get(env) === true;
      const ours = site.environment.serverId
        ? (ipOf.get(site.environment.serverId) ?? [])
        : [];
      // the last DNS result is the baseline: alert only when a site that pointed to our server stops
      const prevDns = site.dnsState;
      if (!d.ips.length) site.dnsState = 'ERROR';
      else if (site.cdnRecorded || site.cdnDetected) site.dnsState = 'CDN';
      else if (!ours.length) site.dnsState = 'NOT_CHECKED';
      else
        site.dnsState = d.ips.some((ip) => ours.includes(ip))
          ? 'MATCH'
          : 'MISMATCH';
      site.dnsCheckedAt = now;
      // Sites behind a load balancer, gateway or CDN never resolve to the server's own IP: that is their
      // normal state (shown on the page as "Not our server"), so only a MATCH → MISMATCH change alerts.
      if (site.dnsState === 'MISMATCH' && prevDns === 'MATCH')
        await this.openIncident({
          type: 'DNS_MISMATCH',
          environmentId: env,
          detail: `Resolves to ${site.resolvedIps}; server IP is ${ours.join(', ')}`,
        });
      else if (site.dnsState !== 'ERROR')
        await this.resolveIncident(
          { type: 'DNS_MISMATCH', environmentId: env },
          s,
        );
    }
  }

  /** One INSERT … ON DUPLICATE KEY UPDATE for the whole batch (no per-site query). */
  private async saveSites(list: MonitorSite[]) {
    if (!list.length) return;
    const rows = list.map((site) => {
      const row: Partial<MonitorSite> = { ...site };
      delete row.environment;
      return row as QueryDeepPartialEntity<MonitorSite>;
    });
    await this.sites.upsert(rows, ['id']);
  }

  /** Each site's normal response time = median of its successful checks over the last 7 days. */
  private async updateBaselines() {
    const since = new Date(Date.now() - 7 * 86_400_000);
    const rows: { env: number; ms: number }[] = await this.checks
      .createQueryBuilder('c')
      .innerJoin(MonitorSite, 's', 's.environment_id = c.environment_id')
      .select(['c.environment_id AS env', 'c.response_ms AS ms'])
      .where(
        'c.ok = 1 AND c.suspect = 0 AND c.response_ms IS NOT NULL AND c.checked_at > :since',
        { since },
      )
      // only checks of the current URL (an edited URL starts a new baseline)
      .andWhere('(s.url_since IS NULL OR c.checked_at >= s.url_since)')
      .getRawMany();
    const byEnv = new Map<number, number[]>();
    for (const r of rows) {
      const k = Number(r.env);
      const a = byEnv.get(k);
      if (a) a.push(Number(r.ms));
      else byEnv.set(k, [Number(r.ms)]);
    }
    for (const [env, ms] of byEnv) {
      if (ms.length >= 12)
        await this.sites.update(
          { environmentId: env },
          { baselineMs: median(ms) },
        );
    }
  }

  // ------------------------------------------------------------------ incidents + alerts

  private async openIncident(
    p: {
      type: IncidentType;
      environmentId?: number;
      serverId?: number;
      detail?: string;
    },
    forceNew = false,
  ): Promise<MonitorIncident> {
    const k = this.key(p.type, p.environmentId, p.serverId);
    const existing = this.open.get(k);
    if (existing && !forceNew) return existing;
    const inc = await this.incidents.save(
      this.incidents.create({
        type: p.type,
        environmentId: p.environmentId ?? null,
        serverId: p.serverId ?? null,
        detail: p.detail?.slice(0, 500) ?? null,
        startedAt: new Date(),
        alertCount: 0,
      }),
    );
    this.open.set(k, inc);
    return inc;
  }

  /** Close the open incident (if any); send "Resolved" to whoever got the opening alert. */
  private async resolveIncident(
    p: { type: IncidentType; environmentId?: number; serverId?: number },
    s: MonitorSettings,
    silent = false,
  ) {
    const k = this.key(p.type, p.environmentId, p.serverId);
    const found = this.open.get(k);
    if (!found) return;
    this.open.delete(k);
    const now = new Date();
    for (const inc of [found]) {
      inc.resolvedAt = now;
      await this.incidents.save(inc);
      if (
        !silent &&
        inc.notifiedAt &&
        s.recoveryAlert &&
        !NO_REPEAT.includes(inc.type) &&
        !inQuietHours(s.quietFrom, s.quietTo)
      )
        this.toAnnounce.push(inc);
    }
  }

  /** Send first alerts and due repeats for open incidents (held during quiet hours, sent after). */
  async dispatchAlerts(): Promise<number> {
    const s = await this.settings();
    const closed = this.toAnnounce;
    this.toAnnounce = [];
    await this.delivery.resolvedBatch(closed, s);
    if (inQuietHours(s.quietFrom, s.quietTo)) return 0;
    const now = new Date();
    const pending = await this.incidents.find({
      where: [
        { resolvedAt: IsNull() },
        {
          notifiedAt: IsNull(),
          type: In(['CERT_CHANGED']),
          resolvedAt: Not(IsNull()),
        },
      ],
    });
    if (!pending.length) return 0;
    const envIds = [
      ...new Set(
        pending.map((i) => i.environmentId).filter((v): v is number => !!v),
      ),
    ];
    const siteByEnv = new Map(
      (envIds.length
        ? await this.sites.find({ where: { environmentId: In(envIds) } })
        : []
      ).map((x) => [x.environmentId, x]),
    );
    const candidates: { inc: MonitorIncident; repeatDue: boolean }[] = [];
    for (const inc of pending) {
      if (inc.groupedUnder && !inc.notifiedAt) continue;
      const site = inc.environmentId
        ? siteByEnv.get(inc.environmentId)
        : undefined;
      if (
        site &&
        (!site.enabled ||
          site.state === 'PROJECT_OFF' ||
          (site.pausedUntil && site.pausedUntil > now))
      )
        continue;
      const repeatDue =
        !!inc.notifiedAt &&
        !inc.resolvedAt &&
        !NO_REPEAT.includes(inc.type) &&
        !inc.ackAt &&
        s.repeatHours > 0 &&
        !!inc.lastAlertAt &&
        now.getTime() - inc.lastAlertAt.getTime() >= s.repeatHours * 3_600_000;
      // already-alerted incidents stay candidates: a destination that failed (or a route added since)
      // still gets the first alert; everyone else only gets due repeats
      candidates.push({ inc, repeatDue });
    }
    return this.delivery.dispatch(s, candidates);
  }
}
