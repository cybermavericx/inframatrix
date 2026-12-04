import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectRepository } from '@nestjs/typeorm';
import { In, IsNull, MoreThan, Repository } from 'typeorm';
import { Environment } from '../entities/environment.entity';
import { Server } from '../entities/server.entity';
import { User } from '../../users/entities/user.entity';
import { ReminderGroup } from '../../jobbag/entities/reminder-group.entity';
import { MailService } from '../../mail/mail.module';
import { Outbox } from '../../mail/entities/outbox.entity';
import { brandwrap } from '../../mail/template';
import { decryptSecret } from '../../auth/mfa-crypto.util';
import {
  IncidentType,
  MonitorChannel,
  MonitorIncident,
  MonitorNotification,
  MonitorRoute,
  MonitorSettings,
  MonitorSite,
  NotificationKind,
} from './monitor.entities';
import { AlertMessage, clean, postWebhook, teamsPayload, Tone } from './teams';
import { siteUrl } from './ssrf-guard';

export const LABEL: Record<IncidentType, string> = {
  DOWN: 'Site down',
  SLOW: 'Site slow',
  SSL_EXPIRING: 'SSL certificate expiring',
  SSL_INVALID: 'SSL certificate problem',
  DNS_MISMATCH: 'DNS does not point to our server',
  OFFSITE_REDIRECT: 'Redirects to another domain',
  CERT_CHANGED: 'SSL certificate changed unexpectedly',
  SERVER_DOWN: 'Server likely down',
  CDN_DOWN: 'Cloudflare likely down',
  MONITOR_NETWORK: 'Monitor network problem',
};
/** "Likely cause" line on group alerts (what most likely explains several sites failing at once) */
const CAUSE: Partial<Record<IncidentType, string>> = {
  SERVER_DOWN: 'The server: several of its sites are down at the same time',
  CDN_DOWN: 'Cloudflare: sites on different servers fail at Cloudflare itself',
  MONITOR_NETWORK: 'Our monitoring network: most healthy sites failed at once',
};
/** group incidents: their site incidents are listed on the card (and not sent on their own) */
const GROUPS: IncidentType[] = ['SERVER_DOWN', 'CDN_DOWN'];
const TONE: Record<IncidentType, Tone> = {
  DOWN: 'bad',
  SERVER_DOWN: 'bad',
  CDN_DOWN: 'bad',
  SSL_INVALID: 'bad',
  SLOW: 'warn',
  SSL_EXPIRING: 'warn',
  DNS_MISMATCH: 'warn',
  OFFSITE_REDIRECT: 'warn',
  CERT_CHANGED: 'warn',
  MONITOR_NETWORK: 'info',
};
const OUTAGES: IncidentType[] = ['DOWN', 'SERVER_DOWN', 'CDN_DOWN'];
/** more than this many alerts for one destination in one run → one summary message */
export const SUMMARY_OVER = 5;
/** per Teams channel per hour (Teams allows ~100/hour per webhook) */
export const CHANNEL_HOURLY_CAP = 60;
const PACE_MS = 1100;
/** after this many failures in a row, a destination is retried only every BACKOFF_MS (Send test resets) */
export const BACKOFF_AFTER = 3;
export const BACKOFF_MS = 15 * 60_000;
const EMAIL_RE = /^[^\s@,;<>]+@[^\s@,;<>]+\.[^\s@,;<>]+$/;

const esc = (s: string | number | null | undefined) =>
  String(s ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const dubai = (d: Date) =>
  new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Asia/Dubai',
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).format(d) + ' (Dubai)';

/** Where one message goes: a Teams channel or an e-mail address. */
export interface Dest {
  key: string;
  channel?: MonitorChannel;
  email?: string;
  label: string;
}
type EnvCtx = Environment & {
  project?: {
    name?: string;
    pocUserId?: number | null;
    poc?: User | null;
  } | null;
  server?: Server | null;
};
interface Ctx {
  inc: MonitorIncident;
  env?: EnvCtx;
  /** for SERVER_DOWN / CDN_DOWN: the environments of the site incidents grouped under it */
  children: EnvCtx[];
  /** for SERVER_DOWN: the server's sites that are still up */
  stillUp?: string[];
  server?: Server | null;
}
interface Job {
  ctx: Ctx;
  kind: 'alert' | 'repeat';
}

/**
 * Who gets which alert (routes), and delivery to Teams channels / e-mail. Routes and channels are a few
 * rows, read once per dispatch; matching is in memory and only for incidents that actually alert.
 * Delivery is tracked per destination in infra_monitor_notifications: an incident counts as alerted
 * once any destination got it, and a destination that failed is retried on its own on the next run.
 */
@Injectable()
export class AlertDelivery {
  private readonly logger = new Logger('Monitoring');
  /** consecutive failures per destination (in memory: a restart simply retries sooner) */
  private readonly failures = new Map<string, { n: number; at: number }>();
  private backingOff(key: string): boolean {
    const f = this.failures.get(key);
    return !!f && f.n >= BACKOFF_AFTER && Date.now() - f.at < BACKOFF_MS;
  }

  constructor(
    @InjectRepository(MonitorChannel)
    private readonly channels: Repository<MonitorChannel>,
    @InjectRepository(MonitorRoute)
    private readonly routes: Repository<MonitorRoute>,
    @InjectRepository(MonitorNotification)
    private readonly notes: Repository<MonitorNotification>,
    @InjectRepository(MonitorIncident)
    private readonly incidents: Repository<MonitorIncident>,
    @InjectRepository(Environment)
    private readonly envs: Repository<Environment>,
    @InjectRepository(Server) private readonly servers: Repository<Server>,
    @InjectRepository(User) private readonly users: Repository<User>,
    @InjectRepository(ReminderGroup)
    private readonly groups: Repository<ReminderGroup>,
    @InjectRepository(Outbox) private readonly outbox: Repository<Outbox>,
    private readonly mail: MailService,
    private readonly config: ConfigService,
  ) {}

  // ------------------------------------------------------------------ context + routing

  private async contexts(incs: MonitorIncident[]): Promise<Ctx[]> {
    const serverIncIds = incs
      .filter((i) => GROUPS.includes(i.type))
      .map((i) => i.id);
    const children = serverIncIds.length
      ? await this.incidents.find({
          where: { groupedUnder: In(serverIncIds), resolvedAt: IsNull() },
        })
      : [];
    const envIds = [
      ...new Set(
        [...incs, ...children]
          .map((i) => i.environmentId)
          .filter((v): v is number => !!v),
      ),
    ];
    const envById = new Map(
      (envIds.length
        ? await this.envs.find({
            where: { id: In(envIds) },
            relations: { project: { poc: true }, server: true },
            withDeleted: true,
          })
        : []
      ).map((e) => [e.id, e as EnvCtx]),
    );
    const serverIds = [
      ...new Set(incs.map((i) => i.serverId).filter((v): v is number => !!v)),
    ];
    const serverById = new Map(
      (serverIds.length
        ? await this.servers.find({ where: { id: In(serverIds) } })
        : []
      ).map((s) => [s.id, s]),
    );
    // a server alert also lists the server's sites that are still up
    const upByServer = new Map<number, string[]>();
    const downServers = incs
      .filter((i) => i.type === 'SERVER_DOWN' && i.serverId)
      .map((i) => i.serverId as number);
    if (downServers.length) {
      const up = await this.envs.manager.getRepository(MonitorSite).find({
        where: { state: 'UP', enabled: true },
        relations: { environment: true },
      });
      for (const x of up) {
        const sid = x.environment?.serverId;
        if (!sid || !downServers.includes(sid) || !x.environment?.url) continue;
        const a = upByServer.get(sid) ?? [];
        a.push(clean(x.environment.url));
        upByServer.set(sid, a);
      }
    }
    return incs.map((inc) => ({
      inc,
      stillUp: inc.serverId ? upByServer.get(inc.serverId) : undefined,
      env: inc.environmentId ? envById.get(inc.environmentId) : undefined,
      children: children
        .filter((c) => c.groupedUnder === inc.id && c.environmentId)
        .map((c) => envById.get(c.environmentId as number))
        .filter((e): e is EnvCtx => !!e),
      server: inc.serverId ? serverById.get(inc.serverId) : undefined,
    }));
  }

  /** Every destination the routes give this incident, without duplicates. */
  private destinations(
    ctx: Ctx,
    routes: MonitorRoute[],
    lookups: {
      channelById: Map<number, MonitorChannel>;
      personalByUser: Map<number, MonitorChannel>;
      userById: Map<number, User>;
      groupById: Map<number, ReminderGroup>;
    },
    s: MonitorSettings,
  ): Dest[] {
    const out = new Map<string, Dest>();
    const addChannel = (c?: MonitorChannel) => {
      if (c && c.enabled)
        out.set(`ch:${c.id}`, { key: `ch:${c.id}`, channel: c, label: c.name });
    };
    const addEmail = (email?: string | null, label?: string) => {
      const e = (email ?? '').trim().toLowerCase();
      if (s.emailEnabled && EMAIL_RE.test(e))
        out.set(`em:${e}`, { key: `em:${e}`, email: e, label: label ?? e });
    };
    const addPerson = (userId?: number | null) => {
      if (!userId) return;
      const u = lookups.userById.get(userId);
      if (!u || u.status !== 'Y') return;
      addEmail(u.email, u.name);
      addChannel(lookups.personalByUser.get(userId));
    };
    const envs = [...(ctx.env ? [ctx.env] : []), ...ctx.children];
    const serverIds = new Set<number>([
      ...(ctx.inc.serverId ? [ctx.inc.serverId] : []),
      ...envs.map((e) => e.serverId).filter((v): v is number => !!v),
    ]);
    const projectIds = new Set(envs.map((e) => e.projectId).filter(Boolean));
    const envIds = new Set(envs.map((e) => e.id));
    // "is it us?" incidents concern the monitor itself, not any site: only All-sites routes get them
    const global = !ctx.env && !ctx.inc.serverId && !ctx.children.length;
    for (const r of routes) {
      if (r.outagesOnly && !OUTAGES.includes(ctx.inc.type)) continue;
      const match =
        r.scope === 'all' ||
        (!global &&
          ((r.scope === 'server' && serverIds.has(r.scopeId as number)) ||
            (r.scope === 'project' && projectIds.has(r.scopeId)) ||
            (r.scope === 'site' && envIds.has(r.scopeId as number)) ||
            r.scope === 'poc'));
      if (!match) continue;
      if (r.scope === 'poc' || r.target === 'poc') {
        for (const e of envs) addPerson(e.project?.pocUserId);
        continue;
      }
      if (r.target === 'channel')
        addChannel(lookups.channelById.get(r.targetId as number));
      else if (r.target === 'user') addPerson(r.targetId);
      else if (r.target === 'group') {
        const g = lookups.groupById.get(r.targetId as number);
        for (const id of g?.memberUserIds ?? []) {
          const u = lookups.userById.get(Number(id));
          if (u && u.status === 'Y') addEmail(u.email, u.name);
        }
      }
    }
    return [...out.values()];
  }

  private async lookups(routes: MonitorRoute[]) {
    const channels = await this.channels.find();
    const groupIds = routes
      .filter((r) => r.target === 'group' && r.targetId)
      .map((r) => r.targetId as number);
    const groups = groupIds.length
      ? await this.groups.find({ where: { id: In(groupIds) } })
      : [];
    // users: route targets, group members, every POC, every personal channel owner (a small set)
    const users = await this.users.find({
      select: { id: true, name: true, email: true, status: true },
    });
    return {
      channelById: new Map(channels.map((c) => [c.id, c])),
      personalByUser: new Map(
        channels
          .filter((c) => c.ownerUserId)
          .map((c) => [c.ownerUserId as number, c]),
      ),
      userById: new Map(users.map((u) => [u.id, u])),
      groupById: new Map(groups.map((g) => [g.id, g])),
    };
  }

  // ------------------------------------------------------------------ messages

  private webBase(): string {
    const b = (this.config.get<string>('WEB_ORIGIN') ?? '')
      .split(',')[0]
      .trim();
    return /^https?:\/\//i.test(b) ? b.replace(/\/+$/, '') : '';
  }

  private message(ctx: Ctx, kind: NotificationKind): AlertMessage {
    const { inc, env } = ctx;
    const label = LABEL[inc.type];
    const facts: [string, string][] = [];
    const links: [string, string][] = [];
    const base = this.webBase();
    if (base) links.push(['Open in InfraMatrix', `${base}/infra/monitoring`]);
    if (env) {
      facts.push(['Site', clean(env.url)]);
      if (env.project?.name) facts.push(['Project', clean(env.project.name)]);
      if (env.type) facts.push(['Environment', clean(env.type)]);
      if (env.server?.serverName)
        facts.push(['Server', clean(env.server.serverName)]);
      if (env.project?.poc?.name)
        facts.push(['POC', clean(env.project.poc.name)]);
      const u = siteUrl(env.url);
      if (/^https?:\/\//i.test(u)) links.push(['Open site', u]);
    } else if (inc.serverId) {
      facts.push([
        'Server',
        clean(ctx.server?.serverName ?? `#${inc.serverId}`),
      ]);
    }
    const resolved = kind === 'resolved';
    if (CAUSE[inc.type] && !resolved)
      facts.push(['Likely cause', CAUSE[inc.type] as string]);
    if (inc.detail && !resolved) facts.push(['Detail', clean(inc.detail, 400)]);
    if (ctx.stillUp?.length && !resolved)
      facts.push([
        'Still up on this server',
        `${ctx.stillUp.slice(0, 10).join(', ')}${ctx.stillUp.length > 10 ? ` and ${ctx.stillUp.length - 10} more` : ''}`,
      ]);
    facts.push(['Started', dubai(inc.startedAt)]);
    if (resolved && inc.resolvedAt) {
      const mins = Math.max(
        1,
        Math.round(
          (inc.resolvedAt.getTime() - inc.startedAt.getTime()) / 60_000,
        ),
      );
      facts.push([
        'Resolved',
        `${dubai(inc.resolvedAt)} — after ${mins} minute(s)`,
      ]);
    }
    if (inc.ackByName && !resolved)
      facts.push(['Being handled by', clean(inc.ackByName)]);
    facts.push(['Incident', `#${inc.id}`]);
    const items = ctx.children.length
      ? ctx.children
          .slice(0, 20)
          .map(
            (e) =>
              `${clean(e.url)}${e.project?.name ? ` — ${clean(e.project.name)}` : ''}`,
          )
          .concat(
            ctx.children.length > 20
              ? [`…and ${ctx.children.length - 20} more`]
              : [],
          )
      : undefined;
    const where = env
      ? clean(env.url, 80)
      : inc.serverId
        ? clean(ctx.server?.serverName ?? `server #${inc.serverId}`, 80)
        : '';
    const title = resolved
      ? `Resolved: ${label}${where ? ` — ${where}` : ''}`
      : `${kind === 'repeat' ? 'Still open: ' : ''}${label}${where ? ` — ${where}` : ''}`;
    return {
      tone: resolved ? 'good' : TONE[inc.type],
      title,
      facts,
      items,
      links,
    };
  }

  private summaryMessage(jobs: Job[]): AlertMessage {
    const base = this.webBase();
    const down = jobs.filter((j) => OUTAGES.includes(j.ctx.inc.type)).length;
    return {
      tone: down ? 'bad' : 'warn',
      title: `${jobs.length} monitoring alerts${down ? ` (${down} down)` : ''}`,
      subtitle: 'InfraMatrix monitoring — summary',
      facts: [['Time', dubai(new Date())]],
      items: jobs.map(({ ctx, kind }) => {
        const where = ctx.env
          ? `${clean(ctx.env.url)}${ctx.env.project?.name ? ` (${clean(ctx.env.project.name)})` : ''}`
          : ctx.inc.serverId
            ? `server ${clean(ctx.server?.serverName ?? ctx.inc.serverId)}`
            : ctx.inc.type === 'CDN_DOWN'
              ? 'Cloudflare'
              : 'monitor';
        return `${kind === 'repeat' ? 'Still open: ' : ''}${LABEL[ctx.inc.type]} — ${where}`;
      }),
      links: base ? [['Open in InfraMatrix', `${base}/infra/monitoring`]] : [],
    };
  }

  private emailHtml(m: AlertMessage): string {
    const facts = m.facts
      .map(
        ([k, v]) =>
          `<tr><td style="color:#52606d;padding:2px 12px 2px 0;vertical-align:top">${esc(k)}</td><td style="padding:2px 0">${esc(v)}</td></tr>`,
      )
      .join('');
    const items = m.items?.length
      ? `<ul>${m.items
          .slice(0, 50)
          .map((x) => `<li>${esc(x)}</li>`)
          .join('')}</ul>`
      : '';
    const links = m.links
      .filter(([, u]) => /^https?:\/\//i.test(u))
      .map(
        ([t, u]) =>
          `<a href="${esc(u)}" style="color:#1f3a5f;font-weight:600">${esc(t)}</a>`,
      )
      .join(' · ');
    return brandwrap(
      esc(m.title),
      `<table style="border-collapse:collapse">${facts}</table>${items}${links ? `<p>${links}</p>` : ''}`,
    );
  }

  // ------------------------------------------------------------------ delivery

  private async send(
    d: Dest,
    m: AlertMessage,
    kind: NotificationKind,
    incidentIds: (number | null)[],
  ): Promise<boolean> {
    let ok = false;
    let status: number | null = null;
    let error: string | null = null;
    if (d.channel) {
      let url = '';
      try {
        const row = await this.channels.findOne({
          where: { id: d.channel.id },
          select: { id: true, webhookEnc: true },
        });
        url = row ? decryptSecret(row.webhookEnc) : '';
      } catch {
        error =
          'Stored webhook could not be decrypted (encryption key changed?)';
      }
      if (url) {
        const r = await postWebhook(url, teamsPayload(m));
        ok = r.ok;
        status = r.status;
        error = r.error;
      }
      await this.channels.update(
        { id: d.channel.id },
        ok
          ? { lastOkAt: new Date(), lastError: null, failCount: 0 }
          : {
              lastError: clean(error ?? 'Failed', 250),
              failCount: () => 'fail_count + 1',
            },
      );
    } else if (d.email) {
      const r = await this.mail.send(
        d.email,
        clean(`[InfraMatrix] ${m.title}`, 200),
        this.emailHtml(m),
        {
          relatedType: 'monitor_incident',
          relatedId:
            incidentIds.length === 1
              ? (incidentIds[0] ?? undefined)
              : undefined,
        },
      );
      // with no mail provider configured the Outbox keeps it as STORED (not a failure)
      const row = await this.outbox.findOne({ where: { id: r.outboxId } });
      ok = r.sent || row?.status === 'STORED';
      error = ok ? null : clean(row?.error ?? 'Mail failed', 250);
    }
    const now = new Date();
    await this.notes.insert(
      incidentIds.map((incidentId) => ({
        incidentId,
        destKey: d.key.slice(0, 200),
        channelId: d.channel?.id ?? null,
        kind,
        ok,
        httpStatus: status,
        error: error ? clean(error, 250) : null,
        sentAt: now,
      })),
    );
    if (ok) this.failures.delete(d.key);
    else {
      const f = this.failures.get(d.key);
      this.failures.set(d.key, { n: (f?.n ?? 0) + 1, at: Date.now() });
    }
    if (!ok)
      this.logger.warn(
        `alert to ${d.channel ? `Teams channel "${d.channel.name}"` : 'e-mail'} failed: ${error ?? 'unknown'}`,
      );
    return ok;
  }

  /**
   * First alerts (to every destination that has not had it yet) and due repeats. `due` = open incidents
   * the caller has already filtered (quiet hours, grouping, paused/disabled sites). Returns the number of
   * incidents delivered to at least one destination.
   */
  async dispatch(
    s: MonitorSettings,
    candidates: { inc: MonitorIncident; repeatDue: boolean }[],
  ): Promise<number> {
    if (!candidates.length) return 0;
    const routes = await this.routes.find({ where: { enabled: true } });
    if (!routes.length) return 0; // no routes: nothing is marked alerted, so nothing is lost
    const lk = await this.lookups(routes);
    const ctxs = await this.contexts(candidates.map((c) => c.inc));
    const repeatDue = new Map(candidates.map((c) => [c.inc.id, c.repeatDue]));
    const ids = ctxs.map((c) => c.inc.id);
    const delivered = new Set(
      (
        await this.notes.find({
          where: {
            incidentId: In(ids),
            ok: true,
            kind: In(['alert', 'summary']),
          },
          select: { incidentId: true, destKey: true },
        })
      ).map((n) => `${n.incidentId}|${n.destKey}`),
    );
    // per destination: what it should receive now
    const byDest = new Map<string, { d: Dest; jobs: Job[] }>();
    for (const ctx of ctxs) {
      for (const d of this.destinations(ctx, routes, lk, s)) {
        const has = delivered.has(`${ctx.inc.id}|${d.key}`);
        const kind: Job['kind'] | null = !has
          ? 'alert'
          : repeatDue.get(ctx.inc.id)
            ? 'repeat'
            : null;
        if (!kind) continue;
        const e = byDest.get(d.key) ?? { d, jobs: [] };
        e.jobs.push({ ctx, kind });
        byDest.set(d.key, e);
      }
    }
    if (!byDest.size) return 0;
    // Teams limits: cap per channel per hour (one grouped count)
    const hourAgo = new Date(Date.now() - 3_600_000);
    const used = new Map<number, number>(
      (
        await this.notes
          .createQueryBuilder('n')
          .select('n.channel_id', 'ch')
          .addSelect('COUNT(*)', 'n')
          .where('n.channel_id IS NOT NULL AND n.sent_at > :t', { t: hourAgo })
          .groupBy('n.channel_id')
          .getRawMany<{ ch: number; n: string }>()
      ).map((r) => [Number(r.ch), Number(r.n)]),
    );
    const okFor = new Map<number, { first: boolean; repeat: boolean }>();
    const mark = (j: Job) => {
      const o = okFor.get(j.ctx.inc.id) ?? { first: false, repeat: false };
      if (j.kind === 'alert') o.first = true;
      else o.repeat = true;
      okFor.set(j.ctx.inc.id, o);
    };
    for (const { d, jobs } of byDest.values()) {
      const chId = d.channel?.id;
      const budget = chId
        ? CHANNEL_HOURLY_CAP - (used.get(chId) ?? 0)
        : Infinity;
      if (budget <= 0) continue; // over the cap: stays pending, retried next run
      if (this.backingOff(d.key)) continue; // failing repeatedly: retried every 15 min, not every run
      if (jobs.length > SUMMARY_OVER) {
        const ok = await this.send(
          d,
          this.summaryMessage(jobs),
          'summary',
          jobs.map((j) => j.ctx.inc.id),
        );
        if (chId) used.set(chId, (used.get(chId) ?? 0) + jobs.length);
        if (ok) jobs.forEach(mark);
        continue;
      }
      let left = budget;
      for (const j of jobs) {
        if (left-- <= 0) break;
        const ok = await this.send(d, this.message(j.ctx, j.kind), j.kind, [
          j.ctx.inc.id,
        ]);
        if (chId) {
          used.set(chId, (used.get(chId) ?? 0) + 1);
          await sleep(PACE_MS); // Teams: at most ~4 posts per second per webhook
        }
        if (ok) mark(j);
      }
    }
    const now = new Date();
    let n = 0;
    for (const ctx of ctxs) {
      const o = okFor.get(ctx.inc.id);
      if (!o) continue;
      const inc = ctx.inc;
      const firstTime = !inc.notifiedAt;
      if (firstTime) inc.notifiedAt = now;
      // the repeat clock restarts when the repeat (or the very first alert) went out
      if (o.repeat || firstTime) {
        inc.lastAlertAt = now;
        inc.alertCount += 1;
      }
      await this.incidents.update(
        { id: inc.id },
        {
          notifiedAt: inc.notifiedAt,
          lastAlertAt: inc.lastAlertAt,
          alertCount: inc.alertCount,
        },
      );
      n++;
    }
    return n;
  }

  /**
   * "Resolved" for the incidents closed in one run, to every destination that was told about each
   * (best effort, recorded). Sent after the run, not one by one inside it; more than SUMMARY_OVER for one
   * destination → one summary, so a mass recovery doesn't flood a channel.
   */
  async resolvedBatch(
    incs: MonitorIncident[],
    s: MonitorSettings,
  ): Promise<void> {
    if (!incs.length) return;
    const told = await this.notes.find({
      where: {
        incidentId: In(incs.map((i) => i.id)),
        ok: true,
        kind: In(['alert', 'summary', 'repeat']),
      },
      select: { incidentId: true, destKey: true },
    });
    if (!told.length) return;
    const ctxById = new Map(
      (await this.contexts(incs)).map((c) => [c.inc.id, c]),
    );
    const byKey = new Map<string, Ctx[]>();
    for (const t of told) {
      const ctx = ctxById.get(t.incidentId as number);
      if (!ctx) continue;
      const list = byKey.get(t.destKey) ?? [];
      if (!list.includes(ctx)) list.push(ctx);
      byKey.set(t.destKey, list);
    }
    const channelIds = [...byKey.keys()]
      .filter((k) => k.startsWith('ch:'))
      .map((k) => Number(k.slice(3)));
    const channelById = new Map(
      (channelIds.length
        ? await this.channels.find({ where: { id: In(channelIds) } })
        : []
      ).map((c) => [c.id, c]),
    );
    for (const [key, ctxs] of byKey) {
      let d: Dest | null = null;
      if (key.startsWith('ch:')) {
        const c = channelById.get(Number(key.slice(3)));
        if (c?.enabled) d = { key, channel: c, label: c.name };
      } else if (key.startsWith('em:') && s.emailEnabled) {
        d = { key, email: key.slice(3), label: key.slice(3) };
      }
      if (!d || this.backingOff(key)) continue;
      if (ctxs.length > SUMMARY_OVER) {
        await this.send(
          d,
          this.resolvedSummary(ctxs),
          'resolved',
          ctxs.map((c) => c.inc.id),
        );
        if (d.channel) await sleep(PACE_MS);
        continue;
      }
      for (const ctx of ctxs) {
        await this.send(d, this.message(ctx, 'resolved'), 'resolved', [
          ctx.inc.id,
        ]);
        if (d.channel) await sleep(PACE_MS);
      }
    }
  }

  private resolvedSummary(ctxs: Ctx[]): AlertMessage {
    const base = this.webBase();
    return {
      tone: 'good',
      title: `${ctxs.length} monitoring alerts resolved`,
      subtitle: 'InfraMatrix monitoring — summary',
      facts: [['Time', dubai(new Date())]],
      items: ctxs.map(({ inc, env, server }) => {
        const where = env
          ? clean(env.url)
          : inc.serverId
            ? `server ${clean(server?.serverName ?? inc.serverId)}`
            : 'monitor';
        return `Resolved: ${LABEL[inc.type]} — ${where}`;
      }),
      links: base ? [['Open in InfraMatrix', `${base}/infra/monitoring`]] : [],
    };
  }

  /** "Send test" for one channel. */
  async test(
    channelId: number,
    byName: string,
  ): Promise<{ ok: boolean; error: string | null }> {
    const c = await this.channels.findOne({ where: { id: channelId } });
    if (!c) return { ok: false, error: 'Channel not found' };
    const base = this.webBase();
    const ok = await this.send(
      { key: `ch:${c.id}`, channel: c, label: c.name },
      {
        tone: 'info',
        title: 'Test message from InfraMatrix monitoring',
        subtitle: 'If you can read this, alerts will reach this channel.',
        facts: [
          ['Channel', clean(c.name)],
          ['Sent by', clean(byName)],
          ['Time', dubai(new Date())],
        ],
        links: base
          ? [['Open in InfraMatrix', `${base}/infra/monitoring`]]
          : [],
      },
      'test',
      [null],
    );
    const after = await this.channels.findOne({ where: { id: channelId } });
    return { ok, error: ok ? null : (after?.lastError ?? 'Failed') };
  }

  /** Delivery history of one environment's incidents (for the History view). */
  history(incidentIds: number[]) {
    if (!incidentIds.length) return Promise.resolve([]);
    return this.notes.find({
      where: { incidentId: In(incidentIds), sentAt: MoreThan(new Date(0)) },
      relations: { channel: true },
      order: { sentAt: 'DESC' },
      take: 200,
    });
  }
}
