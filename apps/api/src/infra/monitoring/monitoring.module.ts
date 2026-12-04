import {
  BadRequestException,
  ConflictException,
  Body,
  Controller,
  Get,
  HttpException,
  HttpStatus,
  Injectable,
  Logger,
  Module,
  NotFoundException,
  OnApplicationBootstrap,
  Param,
  ParseIntPipe,
  Delete,
  Patch,
  Post,
  Put,
  Query,
  UseGuards,
} from '@nestjs/common';
import { InjectRepository, TypeOrmModule } from '@nestjs/typeorm';
import { Cron, CronExpression } from '@nestjs/schedule';
import { In, IsNull, MoreThan, Repository } from 'typeorm';
import type { QueryDeepPartialEntity } from 'typeorm/query-builder/QueryPartialEntity';
import { Environment } from '../entities/environment.entity';
import { Integration } from '../entities/integration.entity';
import { IntegrationType } from '../entities/integration-type.entity';
import { Server } from '../entities/server.entity';
import { Project } from '../entities/project.entity';
import { ProjectStatus } from '../entities/project-status.entity';
import { listStatuses } from '../project-statuses.module';
import { User } from '../../users/entities/user.entity';
import { Outbox } from '../../mail/entities/outbox.entity';
import { ReminderGroup } from '../../jobbag/entities/reminder-group.entity';
import { MailModule } from '../../mail/mail.module';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { PermissionsGuard } from '../../common/guards/permissions.guard';
import { RequirePermission } from '../../common/decorators/require-permission.decorator';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import type { AuthUser } from '../../auth/auth.types';
import { buildChangeRows, insertAudit } from '../../audit/audit.util';
import {
  MONITOR_ENTITIES,
  MonitorCheck,
  MonitorIncident,
  MonitorSettings,
  MonitorSite,
} from './monitor.entities';
import { MonitoringService } from './monitoring.service';
import {
  ChannelDto,
  MonitorSettingsDto,
  MyChannelDto,
  RouteDto,
  UpdateChannelDto,
  UpdateRouteDto,
  UpdateSiteDto,
} from './monitoring.dto';
import { AlertDelivery } from './alert-delivery';
import { AlertingAdmin, encryptionReady } from './alerting.admin';
import { refreshCloudflareRanges } from './cloudflare-ranges';
import { loopbackAllowed } from './ssrf-guard';

const RES = 'infra.monitoring';
const MAX_PAUSE_DAYS = 90;
const SITE_COOLDOWN_MS = 60_000;
const USER_LIMIT_PER_HOUR = 30;

/** Read side + edits for the Monitoring page. All checking logic lives in MonitoringService. */
@Injectable()
class MonitoringAdmin {
  private readonly logger = new Logger('Monitoring');
  /** "Check now" throttles (single process, so memory is enough) */
  private readonly lastSiteCheck = new Map<number, number>();
  private readonly userChecks = new Map<number, number[]>();

  constructor(
    private readonly monitor: MonitoringService,
    @InjectRepository(MonitorSite)
    private readonly sites: Repository<MonitorSite>,
    @InjectRepository(MonitorCheck)
    private readonly checks: Repository<MonitorCheck>,
    @InjectRepository(MonitorIncident)
    private readonly incidents: Repository<MonitorIncident>,
    @InjectRepository(MonitorSettings)
    private readonly settingsRepo: Repository<MonitorSettings>,
    @InjectRepository(ReminderGroup)
    private readonly groups: Repository<ReminderGroup>,
    @InjectRepository(IntegrationType)
    private readonly types: Repository<IntegrationType>,
    @InjectRepository(User) private readonly users: Repository<User>,
    @InjectRepository(Server) private readonly servers: Repository<Server>,
    @InjectRepository(Project) private readonly projects: Repository<Project>,
    private readonly delivery: AlertDelivery,
  ) {}

  async listSites() {
    await this.monitor.syncSites();
    const [rows, statuses] = await Promise.all([
      this.sites.find({
        relations: { environment: { project: true, server: true } },
        order: { id: 'ASC' },
      }),
      listStatuses(this.sites.manager),
    ]);
    const byKey = new Map(statuses.map((x) => [x.key, x]));
    const groupOf = await this.openGroupsByEnv();
    return rows.map((s) => {
      const { environment: e, ...rest } = s;
      const st = e?.project?.status ? byKey.get(e.project.status) : undefined;
      return {
        ...rest,
        projectStatus: e?.project?.status ?? null,
        projectStatusName: st?.name ?? e?.project?.status ?? null,
        projectMonitored: st ? st.monitor : true,
        /** the open server / Cloudflare outage this site's Down incident is part of */
        group: groupOf.get(s.environmentId) ?? null,
        url: e?.url ?? null,
        envType: e?.type ?? null,
        projectId: e?.projectId ?? null,
        projectName: e?.project?.name ?? null,
        serverId: e?.serverId ?? null,
        serverName: e?.server?.serverName ?? null,
      };
    });
  }

  /** Open group outages (server, Cloudflare, our network), newest first, for the status line. */
  private async openGroups() {
    const rows = await this.incidents.find({
      where: {
        resolvedAt: IsNull(),
        type: In(['SERVER_DOWN', 'CDN_DOWN', 'MONITOR_NETWORK']),
      },
      relations: { server: true },
      order: { startedAt: 'DESC' },
      take: 50,
    });
    return rows.map((i) => ({
      id: i.id,
      type: i.type,
      serverName: i.server?.serverName ?? null,
      detail: i.detail ?? null,
      startedAt: i.startedAt,
    }));
  }

  /** environment id → the open group its Down incident is grouped under */
  private async openGroupsByEnv() {
    const groups = await this.openGroups();
    const byId = new Map(groups.map((g) => [g.id, g]));
    const out = new Map<number, { id: number; type: string; label: string }>();
    if (!groups.length) return out;
    const kids = await this.incidents.find({
      where: {
        resolvedAt: IsNull(),
        groupedUnder: In(groups.map((g) => g.id)),
      },
    });
    for (const k of kids) {
      const g = k.groupedUnder ? byId.get(k.groupedUnder) : undefined;
      if (!g || !k.environmentId) continue;
      out.set(k.environmentId, {
        id: g.id,
        type: g.type,
        label:
          g.type === 'CDN_DOWN'
            ? 'Cloudflare likely down'
            : `Server ${g.serverName ?? ''} likely down`.replace('  ', ' '),
      });
    }
    return out;
  }

  async summary() {
    const s = await this.monitor.settings();
    const sites = await this.sites.find();
    const now = new Date();
    const c = {
      total: 0,
      up: 0,
      down: 0,
      pending: 0,
      paused: 0,
      disabled: 0,
      projectOff: 0,
      skipped: 0,
      slow: 0,
      sslSoon: 0,
      sslBad: 0,
      dnsMismatch: 0,
      cdnNotRecorded: 0,
      cdnNotProxied: 0,
      protected: 0,
    };
    for (const x of sites) {
      c.total++;
      if (!x.enabled) {
        c.disabled++;
        continue;
      }
      if (x.state === 'PROJECT_OFF') {
        c.projectOff++;
        continue;
      }
      if (x.pausedUntil && x.pausedUntil > now) {
        c.paused++;
        continue;
      }
      if (x.state === 'UP') c.up++;
      else if (x.state === 'DOWN') c.down++;
      else if (x.state === 'SKIPPED') c.skipped++;
      else c.pending++;
      if (x.slowCount >= 3) c.slow++;
      if (x.protectedSite) c.protected++;
      if (x.sslValid === false) c.sslBad++;
      else if (x.sslDaysLeft != null && x.sslDaysLeft <= 30) c.sslSoon++;
      if (x.dnsState === 'MISMATCH') c.dnsMismatch++;
      if (x.cdnDetected && !x.cdnRecorded) c.cdnNotRecorded++;
      if (x.cdnRecorded && !x.cdnDetected && x.dnsCheckedAt) c.cdnNotProxied++;
    }
    const openIncidents = await this.incidents.count({
      where: { resolvedAt: IsNull() },
    });
    const intervalMs = s.intervalMin * 60_000;
    const last = this.monitor.lastTickAt;
    return {
      counts: c,
      groups: await this.openGroups(),
      openIncidents,
      lastRunAt: last,
      running: this.monitor.isRunning(),
      // the scheduler ticks every minute; more than 2 intervals without a completed tick = stalled
      stalled:
        !last ||
        now.getTime() - last.getTime() > Math.max(2 * intervalMs, 3 * 60_000),
    };
  }

  async history(siteId: number) {
    const site = await this.sites.findOne({ where: { id: siteId } });
    if (!site) throw new NotFoundException('Site not found');
    const since = new Date(Date.now() - 7 * 86_400_000);
    const [checks, incidents] = await Promise.all([
      this.checks.find({
        where: {
          environmentId: site.environmentId,
          checkedAt: MoreThan(since),
        },
        order: { checkedAt: 'DESC' },
        take: 500,
      }),
      this.incidents.find({
        where: { environmentId: site.environmentId },
        order: { startedAt: 'DESC' },
        take: 50,
      }),
    ]);
    const deliveries = (
      await this.delivery.history(incidents.map((i) => i.id))
    ).map((n) => ({
      id: n.id,
      incidentId: n.incidentId,
      kind: n.kind,
      ok: n.ok,
      error: n.error,
      sentAt: n.sentAt,
      // a Teams channel by name; an e-mail destination by its address
      to:
        n.channel?.name ??
        (n.destKey.startsWith('em:') ? n.destKey.slice(3) : 'deleted channel'),
    }));
    return { checks, incidents, deliveries };
  }

  listIncidents(openOnly: boolean) {
    return this.incidents
      .find({
        where: openOnly ? { resolvedAt: IsNull() } : {},
        relations: { environment: { project: true }, server: true },
        order: { startedAt: 'DESC' },
        take: 500,
      })
      .then((rows) =>
        rows.map(({ environment: e, server: sv, ...rest }) => ({
          ...rest,
          url: e?.url ?? null,
          envType: e?.type ?? null,
          projectName: e?.project?.name ?? null,
          serverName: sv?.serverName ?? null,
        })),
      );
  }

  async updateSite(id: number, dto: UpdateSiteDto) {
    const site = await this.sites.findOne({ where: { id } });
    if (!site) throw new NotFoundException('Site not found');
    const before = { ...site } as Record<string, unknown>;
    const patch: QueryDeepPartialEntity<MonitorSite> &
      Partial<Pick<MonitorSite, 'enabled' | 'pausedUntil' | 'state'>> = {};
    if (dto.enabled !== undefined) patch.enabled = dto.enabled;
    if (dto.intervalMin !== undefined) patch.intervalMin = dto.intervalMin;
    if (dto.failsBeforeAlert !== undefined)
      patch.failsBeforeAlert = dto.failsBeforeAlert;
    if (dto.sslDays !== undefined)
      patch.sslDays = dto.sslDays
        ? [...new Set(dto.sslDays)].sort((a, b) => b - a)
        : null;
    if (dto.retryIntervalMin !== undefined)
      patch.retryIntervalMin = dto.retryIntervalMin;
    if (dto.pausedUntil !== undefined) {
      if (dto.pausedUntil) {
        const until = new Date(dto.pausedUntil);
        if (until.getTime() > Date.now() + MAX_PAUSE_DAYS * 86_400_000)
          throw new BadRequestException(
            `A pause can last at most ${MAX_PAUSE_DAYS} days.`,
          );
        patch.pausedUntil = until > new Date() ? until : null;
      } else patch.pausedUntil = null;
    }
    // state follows enable / pause so the list never shows a stale "UP" for a site that is not checked
    const enabled = patch.enabled ?? site.enabled;
    const paused =
      patch.pausedUntil !== undefined
        ? !!patch.pausedUntil
        : !!(site.pausedUntil && site.pausedUntil > new Date());
    if (!enabled) {
      patch.state = 'DISABLED';
      patch.consecutiveFails = 0;
    } else if (paused) patch.state = 'PAUSED';
    else if (site.state === 'DISABLED' || site.state === 'PAUSED') {
      patch.state = 'PENDING';
      patch.nextCheckAt = null;
    }
    await this.sites.update({ id }, patch);
    const after = { ...before, ...patch };
    const tracked = [
      'enabled',
      'intervalMin',
      'failsBeforeAlert',
      'sslDays',
      'pausedUntil',
      'retryIntervalMin',
    ];
    const pick = (o: Record<string, unknown>) =>
      Object.fromEntries(tracked.map((k) => [k, o[k]]));
    await insertAudit(
      this.sites.manager,
      await buildChangeRows(
        this.sites,
        'monitor_site',
        site.environmentId,
        pick(before),
        pick(after),
      ),
    );
    return this.sites.findOne({ where: { id } });
  }

  async checkNow(id: number, user: AuthUser) {
    const site = await this.sites.findOne({ where: { id } });
    if (!site) throw new NotFoundException('Site not found');
    const off = (await this.monitor.projectOffEnvs()).get(site.environmentId);
    if (off)
      throw new ConflictException(
        `Monitoring is off for this site: its project is "${off}". Change the project's status to check it.`,
      );
    const now = Date.now();
    const last = this.lastSiteCheck.get(id) ?? 0;
    if (now - last < SITE_COOLDOWN_MS)
      throw new HttpException(
        'This site was checked less than a minute ago.',
        HttpStatus.TOO_MANY_REQUESTS,
      );
    const recent = (this.userChecks.get(user.sub) ?? []).filter(
      (t) => now - t < 3_600_000,
    );
    if (recent.length >= USER_LIMIT_PER_HOUR)
      throw new HttpException(
        `Limit of ${USER_LIMIT_PER_HOUR} manual checks per hour reached.`,
        HttpStatus.TOO_MANY_REQUESTS,
      );
    this.lastSiteCheck.set(id, now);
    this.userChecks.set(user.sub, [...recent, now]);
    // keep the throttle maps small: drop entries that no longer limit anything
    if (this.lastSiteCheck.size > 1000)
      for (const [k, t] of this.lastSiteCheck)
        if (now - t > SITE_COOLDOWN_MS) this.lastSiteCheck.delete(k);
    if (this.userChecks.size > 1000)
      for (const [k, ts] of this.userChecks)
        if (!ts.some((t) => now - t < 3_600_000)) this.userChecks.delete(k);
    // never hold the user's request open: after 45 s answer "queued" and let the check finish on its own
    const run = this.monitor.checkOne(id);
    run.catch((e: Error) =>
      this.logger.warn(`check now (site ${id}) failed: ${e.message}`),
    );
    const result = await Promise.race([
      run,
      new Promise<'slow'>((r) => setTimeout(() => r('slow'), 45_000)),
    ]);
    if (result === 'slow') return { queued: true };
    if (result === null) {
      // a scheduled run is in progress: queue this site for the next one
      await this.sites.update({ id }, { nextCheckAt: null });
      return { queued: true };
    }
    return { queued: false, site: result };
  }

  async ack(id: number, user: AuthUser) {
    const inc = await this.incidents.findOne({ where: { id } });
    if (!inc) throw new NotFoundException('Incident not found');
    if (inc.ackAt) return inc;
    const u = await this.users.findOne({ where: { id: user.sub } });
    await this.incidents.update(
      { id },
      {
        ackBy: user.sub,
        ackByName: u?.name ?? u?.email ?? null,
        ackAt: new Date(),
      },
    );
    return this.incidents.findOne({ where: { id } });
  }

  async saveSettings(dto: MonitorSettingsDto, user: AuthUser) {
    if ((dto.quietFrom && !dto.quietTo) || (!dto.quietFrom && dto.quietTo))
      throw new BadRequestException(
        'Quiet hours need both a start and an end time.',
      );
    const current = await this.monitor.settings();
    const before = { ...current } as Record<string, unknown>;
    const next: Partial<MonitorSettings> = {
      intervalMin: dto.intervalMin,
      failsBeforeAlert: dto.failsBeforeAlert,
      timeoutSec: dto.timeoutSec,
      slowMultiplier: dto.slowMultiplier,
      sslDays: [...new Set(dto.sslDays)].sort((a, b) => b - a),
      retryIntervalMin: dto.retryIntervalMin,
      repeatHours: dto.repeatHours,
      recoveryAlert: dto.recoveryAlert,
      emailEnabled: dto.emailEnabled,
      guardPercent: dto.guardPercent,
      serverGroupPercent: dto.serverGroupPercent ?? current.serverGroupPercent,
      cdnGroupPercent: dto.cdnGroupPercent ?? current.cdnGroupPercent,
      cdnIntegrationTypeIds: dto.cdnIntegrationTypeIds?.length
        ? [...new Set(dto.cdnIntegrationTypeIds)]
        : null,
      quietFrom: dto.quietFrom ?? null,
      quietTo: dto.quietTo ?? null,
      updatedBy: user.sub,
    };
    await this.settingsRepo.update({ id: current.id }, next);
    const skip = new Set(['updatedBy', 'updatedAt', 'createdAt', 'id']);
    const pick = (o: Record<string, unknown>) =>
      Object.fromEntries(
        Object.keys(next)
          .filter((k) => !skip.has(k))
          .map((k) => [k, o[k]]),
      );
    await insertAudit(
      this.settingsRepo.manager,
      await buildChangeRows(
        this.settingsRepo,
        'monitor_settings',
        current.id,
        pick(before),
        pick({ ...before, ...next }),
      ),
    );
    return this.monitor.settings();
  }

  async meta() {
    const [groups, types, servers, projects, users] = await Promise.all([
      this.groups.find({ order: { name: 'ASC' } }),
      this.types.find({ order: { name: 'ASC' } }),
      this.servers.find({ order: { serverName: 'ASC' } }),
      this.projects.find({ relations: { poc: true }, order: { name: 'ASC' } }),
      this.users.find({ where: { status: 'Y' }, order: { name: 'ASC' } }),
    ]);
    return {
      servers: servers.map((s) => ({
        id: s.id,
        name: s.serverName,
        publicIp: s.publicIp ?? null,
        privateIp: s.privateIp ?? null,
      })),
      projects: projects.map((p) => ({
        id: p.id,
        name: p.name,
        pocName: p.poc?.name ?? null,
      })),
      users: users.map((u) => ({ id: u.id, name: u.name })),
      encryptionReady: encryptionReady(),
      reminderGroups: groups.map((g) => ({
        id: g.id,
        name: g.name,
        members: (g.memberUserIds ?? []).length,
      })),
      integrationTypes: types.map((t) => ({ id: t.id, name: t.name })),
    };
  }
}

@UseGuards(JwtAuthGuard, PermissionsGuard)
@Controller('infra/monitoring')
class MonitoringController {
  constructor(
    private readonly admin: MonitoringAdmin,
    private readonly monitor: MonitoringService,
    private readonly alerting: AlertingAdmin,
  ) {}

  // ---- Teams channels and routes. Shared channels and routes are Monitoring-Admin only ('delete' is
  // the admin marker, see saveSettings). Anyone with read sees names, never a webhook URL.
  @Get('channels') @RequirePermission('read', RES) channels() {
    return this.alerting.listChannels();
  }
  @Post('channels') @RequirePermission('delete', RES) createChannel(
    @Body() dto: ChannelDto,
  ) {
    return this.alerting.createChannel(dto);
  }
  @Patch('channels/:id') @RequirePermission('delete', RES) updateChannel(
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: UpdateChannelDto,
  ) {
    return this.alerting.updateChannel(id, dto);
  }
  @Delete('channels/:id') @RequirePermission('delete', RES) deleteChannel(
    @Param('id', ParseIntPipe) id: number,
  ) {
    return this.alerting.deleteChannel(id);
  }
  @Post('channels/:id/test') @RequirePermission('delete', RES) testChannel(
    @Param('id', ParseIntPipe) id: number,
    @CurrentUser() user: AuthUser,
  ) {
    return this.alerting.testChannel(id, user);
  }
  // the signed-in user's own Teams chat (for POC / personal routes)
  @Get('my-channel') @RequirePermission('read', RES) myChannel(
    @CurrentUser() user: AuthUser,
  ) {
    return this.alerting.myChannel(user);
  }
  @Put('my-channel') @RequirePermission('read', RES) saveMyChannel(
    @Body() dto: MyChannelDto,
    @CurrentUser() user: AuthUser,
  ) {
    return this.alerting.saveMyChannel(user, dto);
  }
  @Delete('my-channel') @RequirePermission('read', RES) deleteMyChannel(
    @CurrentUser() user: AuthUser,
  ) {
    return this.alerting.deleteMyChannel(user);
  }
  @Post('my-channel/test') @RequirePermission('read', RES) testMyChannel(
    @CurrentUser() user: AuthUser,
  ) {
    return this.alerting.testMyChannel(user);
  }
  @Get('routes') @RequirePermission('read', RES) routes() {
    return this.alerting.listRoutes();
  }
  @Post('routes') @RequirePermission('delete', RES) createRoute(
    @Body() dto: RouteDto,
    @CurrentUser() user: AuthUser,
  ) {
    return this.alerting.createRoute(dto, user);
  }
  @Patch('routes/:id') @RequirePermission('delete', RES) updateRoute(
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: UpdateRouteDto,
  ) {
    return this.alerting.updateRoute(id, dto);
  }
  @Delete('routes/:id') @RequirePermission('delete', RES) deleteRoute(
    @Param('id', ParseIntPipe) id: number,
  ) {
    return this.alerting.deleteRoute(id);
  }

  @Get('sites') @RequirePermission('read', RES) sites() {
    return this.admin.listSites();
  }
  @Get('summary') @RequirePermission('read', RES) summary() {
    return this.admin.summary();
  }
  @Get('sites/:id/history') @RequirePermission('read', RES) history(
    @Param('id', ParseIntPipe) id: number,
  ) {
    return this.admin.history(id);
  }
  @Patch('sites/:id') @RequirePermission('update', RES) update(
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: UpdateSiteDto,
  ) {
    return this.admin.updateSite(id, dto);
  }
  @Post('sites/:id/check') @RequirePermission('update', RES) check(
    @Param('id', ParseIntPipe) id: number,
    @CurrentUser() user: AuthUser,
  ) {
    return this.admin.checkNow(id, user);
  }
  @Get('incidents') @RequirePermission('read', RES) incidents(
    @Query('open') open?: string,
  ) {
    return this.admin.listIncidents(open === '1');
  }
  @Post('incidents/:id/ack') @RequirePermission('update', RES) ack(
    @Param('id', ParseIntPipe) id: number,
    @CurrentUser() user: AuthUser,
  ) {
    return this.admin.ack(id, user);
  }
  @Get('settings') @RequirePermission('read', RES) settings() {
    return this.monitor.settings();
  }
  // Alert rules are Monitoring-Admin only. The leveled groups give Admin (and only Admin) the
  // 'delete' action, so it is the admin marker here — the same convention as Notifications → Purge.
  @Put('settings') @RequirePermission('delete', RES) saveSettings(
    @Body() dto: MonitorSettingsDto,
    @CurrentUser() user: AuthUser,
  ) {
    return this.admin.saveSettings(dto, user);
  }
  @Get('meta') @RequirePermission('read', RES) meta() {
    return this.admin.meta();
  }
}

@Injectable()
class MonitoringScheduler implements OnApplicationBootstrap {
  private readonly logger = new Logger('Monitoring');
  constructor(private readonly monitor: MonitoringService) {}

  onApplicationBootstrap() {
    if (!encryptionReady())
      this.logger.warn(
        'MFA_ENCRYPTION_KEY is not set: Teams channels cannot be saved until it is (webhook URLs are stored encrypted).',
      );
    if (loopbackAllowed())
      this.logger.warn(
        'MONITOR_ALLOW_LOOPBACK is on (dev/QA only): 127.0.0.0/8 and ::1 targets are allowed.',
      );
    void refreshCloudflareRanges();
  }

  @Cron(CronExpression.EVERY_MINUTE, { timeZone: 'Asia/Dubai' })
  tick() {
    return this.monitor.tick();
  }

  @Cron(CronExpression.EVERY_HOUR, { timeZone: 'Asia/Dubai' })
  hourly() {
    this.monitor.markHourlyDue();
  }

  @Cron('0 15 2 * * *', { timeZone: 'Asia/Dubai' })
  async daily() {
    const purged = await this.monitor.purge();
    const refreshed = await refreshCloudflareRanges();
    this.logger.log(
      `daily: purged ${purged} old check(s); Cloudflare ranges ${refreshed ? 'refreshed' : 'kept (refresh failed)'}`,
    );
  }
}

@Module({
  imports: [
    TypeOrmModule.forFeature([
      ...MONITOR_ENTITIES,
      Environment,
      Integration,
      IntegrationType,
      Server,
      Project,
      ProjectStatus,
      User,
      ReminderGroup,
      Outbox,
    ]),
    MailModule,
  ],
  controllers: [MonitoringController],
  providers: [
    MonitoringService,
    AlertDelivery,
    AlertingAdmin,
    MonitoringAdmin,
    MonitoringScheduler,
  ],
})
export class MonitoringModule {}
