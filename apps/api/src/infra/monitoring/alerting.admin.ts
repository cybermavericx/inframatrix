import {
  BadRequestException,
  HttpException,
  HttpStatus,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { In, IsNull, Repository } from 'typeorm';
import { Server } from '../entities/server.entity';
import { Project } from '../entities/project.entity';
import { User } from '../../users/entities/user.entity';
import { ReminderGroup } from '../../jobbag/entities/reminder-group.entity';
import type { AuthUser } from '../../auth/auth.types';
import { auditRow, buildChangeRows, insertAudit } from '../../audit/audit.util';
import { encryptSecret } from '../../auth/mfa-crypto.util';
import { MonitorChannel, MonitorRoute, MonitorSite } from './monitor.entities';
import {
  ChannelDto,
  MyChannelDto,
  RouteDto,
  UpdateChannelDto,
  UpdateRouteDto,
} from './monitoring.dto';
import { webhookHint, webhookProblem } from './teams';
import { AlertDelivery } from './alert-delivery';

const MAX_ROUTES = 200;
const MAX_CHANNELS = 100;
const TEST_COOLDOWN_MS = 10_000;

/** In production a real MFA_ENCRYPTION_KEY must be set, so webhooks are never stored under the dev key. */
export function encryptionReady(): boolean {
  return (
    process.env.NODE_ENV !== 'production' || !!process.env.MFA_ENCRYPTION_KEY
  );
}

/** Teams channels (shared + personal) and alert routes. Webhook URLs are write-only. */
@Injectable()
export class AlertingAdmin {
  /** "Send test" at most once per channel every 10 s */
  private readonly lastTest = new Map<number, number>();
  private throttleTest(channelId: number) {
    const now = Date.now();
    if (now - (this.lastTest.get(channelId) ?? 0) < TEST_COOLDOWN_MS)
      throw new HttpException(
        'A test was sent to this channel a few seconds ago — wait a moment.',
        HttpStatus.TOO_MANY_REQUESTS,
      );
    this.lastTest.set(channelId, now);
    if (this.lastTest.size > 500)
      for (const [k, t] of this.lastTest)
        if (now - t > TEST_COOLDOWN_MS) this.lastTest.delete(k);
  }

  constructor(
    @InjectRepository(MonitorChannel)
    private readonly channels: Repository<MonitorChannel>,
    @InjectRepository(MonitorRoute)
    private readonly routes: Repository<MonitorRoute>,
    @InjectRepository(MonitorSite)
    private readonly sites: Repository<MonitorSite>,
    @InjectRepository(Server) private readonly servers: Repository<Server>,
    @InjectRepository(Project) private readonly projects: Repository<Project>,
    @InjectRepository(User) private readonly users: Repository<User>,
    @InjectRepository(ReminderGroup)
    private readonly groups: Repository<ReminderGroup>,
    private readonly delivery: AlertDelivery,
  ) {}

  // ------------------------------------------------------------------ channels

  private view(c: MonitorChannel) {
    return {
      id: c.id,
      name: c.name,
      type: c.type,
      enabled: c.enabled,
      ownerUserId: c.ownerUserId ?? null,
      ownerName: c.owner?.name ?? null,
      hint: c.webhookHint,
      lastOkAt: c.lastOkAt ?? null,
      lastError: c.lastError ?? null,
      failCount: c.failCount,
      createdAt: c.createdAt,
    };
  }

  private checkWebhook(url: string) {
    if (!encryptionReady())
      throw new BadRequestException(
        'MFA_ENCRYPTION_KEY is not set on the server, so webhooks cannot be stored safely. Ask the server admin to set it.',
      );
    const problem = webhookProblem(url);
    if (problem) throw new BadRequestException(problem);
  }

  async listChannels() {
    const rows = await this.channels.find({
      relations: { owner: true },
      order: { name: 'ASC' },
    });
    return rows.map((c) => this.view(c));
  }

  private async audit(
    type: 'monitor_channel' | 'monitor_route',
    id: number,
    action: 'created' | 'deleted',
    label: string,
  ) {
    await insertAudit(this.channels.manager, [
      auditRow(type, id, { action, entityLabel: label.slice(0, 255) }),
    ]);
  }

  async createChannel(dto: ChannelDto) {
    this.checkWebhook(dto.webhookUrl);
    if (
      (await this.channels.count({ where: { ownerUserId: IsNull() } })) >=
      MAX_CHANNELS
    )
      throw new BadRequestException(`At most ${MAX_CHANNELS} channels.`);
    const url = dto.webhookUrl.trim();
    const saved = await this.channels.save(
      this.channels.create({
        name: dto.name.trim(),
        type: 'teams',
        webhookEnc: encryptSecret(url),
        webhookHint: webhookHint(url),
        enabled: dto.enabled ?? true,
        ownerUserId: null,
        failCount: 0,
      }),
    );
    await this.audit('monitor_channel', saved.id, 'created', saved.name);
    return this.view(saved);
  }

  async updateChannel(id: number, dto: UpdateChannelDto) {
    const c = await this.channels.findOne({ where: { id } });
    if (!c) throw new NotFoundException('Channel not found');
    const before = {
      name: c.name,
      enabled: c.enabled,
      webhook: `…${c.webhookHint}`,
    };
    const patch: Partial<MonitorChannel> = {};
    if (dto.name !== undefined) patch.name = dto.name.trim();
    if (dto.enabled !== undefined) patch.enabled = dto.enabled;
    if (dto.webhookUrl !== undefined && dto.webhookUrl.trim()) {
      this.checkWebhook(dto.webhookUrl);
      const url = dto.webhookUrl.trim();
      patch.webhookEnc = encryptSecret(url);
      patch.webhookHint = webhookHint(url);
      patch.failCount = 0;
      patch.lastError = null;
    }
    await this.channels.update({ id }, patch);
    // the log says the webhook changed (by its hint), never what it is
    const after = {
      name: patch.name ?? c.name,
      enabled: patch.enabled ?? c.enabled,
      webhook: `…${patch.webhookHint ?? c.webhookHint}`,
    };
    await insertAudit(
      this.channels.manager,
      await buildChangeRows(
        this.channels,
        'monitor_channel',
        id,
        before,
        after,
      ),
    );
    const fresh = await this.channels.findOne({
      where: { id },
      relations: { owner: true },
    });
    return this.view(fresh as MonitorChannel);
  }

  async deleteChannel(id: number) {
    const c = await this.channels.findOne({ where: { id } });
    if (!c) throw new NotFoundException('Channel not found');
    const gone = await this.routes.find({
      where: { target: 'channel', targetId: id },
    });
    if (gone.length)
      await this.routes.delete({ id: In(gone.map((r) => r.id)) });
    await this.channels.delete({ id });
    await this.audit('monitor_channel', id, 'deleted', c.name);
    return { deleted: true, routesRemoved: gone.length };
  }

  private async nameOf(user: AuthUser) {
    const u = await this.users.findOne({ where: { id: user.sub } });
    return u?.name ?? `user #${user.sub}`;
  }

  async testChannel(id: number, user: AuthUser) {
    this.throttleTest(id);
    return this.delivery.test(id, await this.nameOf(user));
  }

  // ------------------------------------------------------------------ the user's own Teams chat

  async myChannel(user: AuthUser) {
    const c = await this.channels.findOne({
      where: { ownerUserId: user.sub },
      relations: { owner: true },
    });
    return c ? this.view(c) : null;
  }

  async saveMyChannel(user: AuthUser, dto: MyChannelDto) {
    this.checkWebhook(dto.webhookUrl);
    const url = dto.webhookUrl.trim();
    const u = await this.users.findOne({ where: { id: user.sub } });
    const existing = await this.channels.findOne({
      where: { ownerUserId: user.sub },
    });
    if (existing) {
      await this.channels.update(
        { id: existing.id },
        {
          webhookEnc: encryptSecret(url),
          webhookHint: webhookHint(url),
          enabled: dto.enabled ?? existing.enabled,
          failCount: 0,
          lastError: null,
        },
      );
      return this.myChannel(user);
    }
    const saved = await this.channels.save(
      this.channels.create({
        name: `Teams chat: ${u?.name ?? user.email ?? `user #${user.sub}`}`.slice(
          0,
          100,
        ),
        type: 'teams',
        webhookEnc: encryptSecret(url),
        webhookHint: webhookHint(url),
        enabled: dto.enabled ?? true,
        ownerUserId: user.sub,
        failCount: 0,
      }),
    );
    await this.audit('monitor_channel', saved.id, 'created', saved.name);
    return this.myChannel(user);
  }

  async deleteMyChannel(user: AuthUser) {
    const c = await this.channels.findOne({ where: { ownerUserId: user.sub } });
    if (!c) return { deleted: false };
    await this.channels.delete({ id: c.id });
    await this.audit('monitor_channel', c.id, 'deleted', c.name);
    return { deleted: true };
  }

  async testMyChannel(user: AuthUser) {
    const c = await this.channels.findOne({ where: { ownerUserId: user.sub } });
    if (!c)
      throw new NotFoundException('You have no personal Teams chat set up');
    this.throttleTest(c.id);
    return this.delivery.test(c.id, await this.nameOf(user));
  }

  // ------------------------------------------------------------------ routes

  async listRoutes() {
    const rows = await this.routes.find({ order: { id: 'ASC' } });
    const ids = (
      scope: string,
      field: 'scopeId' | 'targetId',
      target?: string,
    ) => [
      ...new Set(
        rows
          .filter((r) => (target ? r.target === target : r.scope === scope))
          .map((r) => r[field])
          .filter((v): v is number => !!v),
      ),
    ];
    const [servers, projects, sites, channels, users, groups] =
      await Promise.all([
        this.servers.find({
          where: { id: In(ids('server', 'scopeId')) },
          withDeleted: true,
        }),
        this.projects.find({
          where: { id: In(ids('project', 'scopeId')) },
          withDeleted: true,
        }),
        this.sites.find({
          where: { environmentId: In(ids('site', 'scopeId')) },
          relations: { environment: { project: true } },
        }),
        this.channels.find(),
        this.users.find({ where: { id: In(ids('', 'targetId', 'user')) } }),
        this.groups.find({ where: { id: In(ids('', 'targetId', 'group')) } }),
      ]);
    const nameOf = <T extends { id: number }>(
      list: T[],
      id: number | null | undefined,
      f: (t: T) => string,
    ) => {
      const t = list.find((x) => x.id === id);
      return t ? f(t) : '(deleted)';
    };
    const personal = new Set(
      channels.filter((c) => c.ownerUserId).map((c) => c.ownerUserId),
    );
    return rows.map((r) => {
      const scopeLabel =
        r.scope === 'all'
          ? 'All sites'
          : r.scope === 'poc'
            ? "Each project's POC"
            : r.scope === 'server'
              ? `Server: ${nameOf(servers, r.scopeId, (s) => s.serverName)}`
              : r.scope === 'project'
                ? `Project: ${nameOf(projects, r.scopeId, (p) => p.name)}`
                : `Site: ${(() => {
                    const s = sites.find((x) => x.environmentId === r.scopeId);
                    return s?.environment
                      ? `${s.environment.url ?? ''}${s.environment.project?.name ? ` (${s.environment.project.name})` : ''}`
                      : '(deleted)';
                  })()}`;
      let targetLabel = '';
      let how = '';
      if (r.target === 'channel') {
        targetLabel = nameOf(channels, r.targetId, (c) => c.name);
        how = 'Teams';
      } else if (r.target === 'user') {
        targetLabel = nameOf(users, r.targetId, (u) => u.name);
        how = personal.has(r.targetId) ? 'E-mail + Teams chat' : 'E-mail';
      } else if (r.target === 'group') {
        targetLabel = `Group: ${nameOf(groups, r.targetId, (g) => g.name)}`;
        how = 'E-mail';
      } else {
        targetLabel = "The project's POC";
        how = 'E-mail + Teams chat (if set up)';
      }
      return { ...r, scopeLabel, targetLabel, how };
    });
  }

  private async validateRoute(dto: RouteDto) {
    const scopeId = dto.scopeId ?? null;
    const targetId = dto.targetId ?? null;
    if (dto.scope === 'poc' || dto.target === 'poc') {
      if (dto.scope !== 'poc' || dto.target !== 'poc')
        throw new BadRequestException(
          "A POC route always goes to the project's POC.",
        );
      if (scopeId || targetId)
        throw new BadRequestException('A POC route has no scope or target id.');
      return { scopeId: null, targetId: null };
    }
    if (dto.scope === 'all') {
      if (scopeId)
        throw new BadRequestException('"All sites" has no scope id.');
    } else {
      if (!scopeId)
        throw new BadRequestException('Choose the server, project or site.');
      const exists =
        dto.scope === 'server'
          ? await this.servers.exists({ where: { id: scopeId } })
          : dto.scope === 'project'
            ? await this.projects.exists({ where: { id: scopeId } })
            : await this.sites.exists({ where: { environmentId: scopeId } });
      if (!exists)
        throw new BadRequestException(`That ${dto.scope} does not exist.`);
    }
    if (!targetId) throw new BadRequestException('Choose where the alerts go.');
    const ok =
      dto.target === 'channel'
        ? await this.channels.exists({
            where: { id: targetId, ownerUserId: IsNull() },
          })
        : dto.target === 'user'
          ? await this.users.exists({ where: { id: targetId } })
          : await this.groups.exists({ where: { id: targetId } });
    if (!ok)
      throw new BadRequestException(
        dto.target === 'channel'
          ? 'That Teams channel does not exist.'
          : `That ${dto.target} does not exist.`,
      );
    return { scopeId: dto.scope === 'all' ? null : scopeId, targetId };
  }

  async createRoute(dto: RouteDto, user: AuthUser) {
    if ((await this.routes.count()) >= MAX_ROUTES)
      throw new BadRequestException(`At most ${MAX_ROUTES} routes.`);
    const { scopeId, targetId } = await this.validateRoute(dto);
    const dup = await this.routes.exists({
      where: {
        scope: dto.scope,
        scopeId: scopeId ?? IsNull(),
        target: dto.target,
        targetId: targetId ?? IsNull(),
      },
    });
    if (dup) throw new BadRequestException('This route already exists.');
    const saved = await this.routes.save(
      this.routes.create({
        scope: dto.scope,
        scopeId,
        target: dto.target,
        targetId,
        outagesOnly: dto.outagesOnly ?? false,
        enabled: dto.enabled ?? true,
        createdBy: user.sub,
      }),
    );
    const [view] = (await this.listRoutes()).filter((r) => r.id === saved.id);
    await this.audit(
      'monitor_route',
      saved.id,
      'created',
      `${view.scopeLabel} → ${view.targetLabel}`,
    );
    return view;
  }

  async updateRoute(id: number, dto: UpdateRouteDto) {
    const r = await this.routes.findOne({ where: { id } });
    if (!r) throw new NotFoundException('Route not found');
    const before = { outagesOnly: r.outagesOnly, enabled: r.enabled };
    const after = {
      outagesOnly: dto.outagesOnly ?? r.outagesOnly,
      enabled: dto.enabled ?? r.enabled,
    };
    await this.routes.update({ id }, after);
    await insertAudit(
      this.routes.manager,
      await buildChangeRows(this.routes, 'monitor_route', id, before, after),
    );
    return (await this.listRoutes()).find((x) => x.id === id);
  }

  async deleteRoute(id: number) {
    const [view] = (await this.listRoutes()).filter((r) => r.id === id);
    if (!view) throw new NotFoundException('Route not found');
    await this.routes.delete({ id });
    await this.audit(
      'monitor_route',
      id,
      'deleted',
      `${view.scopeLabel} → ${view.targetLabel}`,
    );
    return { deleted: true };
  }
}
