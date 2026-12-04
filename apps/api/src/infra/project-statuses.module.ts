import {
  BadRequestException,
  Body,
  ConflictException,
  Controller,
  Delete,
  Get,
  Injectable,
  Module,
  NotFoundException,
  Param,
  ParseIntPipe,
  Patch,
  Post,
  UseGuards,
} from '@nestjs/common';
import { InjectRepository, TypeOrmModule } from '@nestjs/typeorm';
import { EntityManager, Not, Repository } from 'typeorm';
import type { DeepPartial } from 'typeorm';
import { ProjectStatus } from './entities/project-status.entity';
import { Project } from './entities/project.entity';
import { CrudService } from '../common/crud.service';
import { JwtAuthGuard } from '../common/guards/jwt-auth.guard';
import { PermissionsGuard } from '../common/guards/permissions.guard';
import { RequirePermission } from '../common/decorators/require-permission.decorator';

const RES = 'infra.project-statuses';
export const STATUS_COLORS = [
  'green',
  'amber',
  'red',
  'gray',
  'blue',
  'violet',
];
const KEY_RE = /^[a-z][a-z0-9_]{0,29}$/;
/** a payload value as text (numbers too); objects and arrays count as empty */
const text = (v: unknown): string =>
  typeof v === 'string' ? v : typeof v === 'number' ? String(v) : '';

/** "On hold" → "on_hold" (the stored key of a new status). */
export function statusKeyFrom(name: string): string {
  return name
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .replace(/^(\d)/, 's_$1')
    .slice(0, 30);
}

/** All statuses, in dropdown order. */
export function listStatuses(m: EntityManager): Promise<ProjectStatus[]> {
  return m
    .getRepository(ProjectStatus)
    .find({ order: { sortOrder: 'ASC', name: 'ASC' } });
}

/**
 * The stored key for a status given by key or by name (any case: "Archived", "archived"), or the
 * default status when blank and `blankToDefault`. Throws 400 for an unknown status, so neither the
 * API, mass edit nor an Excel import can store a status that isn't in the list.
 */
export async function resolveStatusKey(
  m: EntityManager,
  value: unknown,
  blankToDefault = true,
): Promise<string | undefined> {
  const v = text(value).trim();
  const all = await listStatuses(m);
  if (!v) {
    if (!blankToDefault) return undefined;
    return (all.find((s) => s.isDefault) ?? all[0])?.key ?? 'active';
  }
  const low = v.toLowerCase();
  const hit = all.find((s) => s.key === low || s.name.toLowerCase() === low);
  if (!hit)
    throw new BadRequestException(
      `Unknown project status "${v.slice(0, 60)}" (allowed: ${all.map((s) => s.name).join(', ')}).`,
    );
  return hit.key;
}

@Injectable()
export class ProjectStatusesService extends CrudService<ProjectStatus> {
  constructor(
    @InjectRepository(ProjectStatus) repo: Repository<ProjectStatus>,
    @InjectRepository(Project) private readonly projects: Repository<Project>,
  ) {
    super(repo, [], [], 'project_status');
  }

  list(): Promise<ProjectStatus[]> {
    return listStatuses(this.repo.manager);
  }

  /** Validate and normalise a create/update payload (mutates `d`). */
  private async clean(
    d: Record<string, unknown>,
    existing: ProjectStatus | null,
  ) {
    if (!existing || 'name' in d) {
      const name = text(d.name).trim();
      if (!name) throw new BadRequestException('Name is required.');
      if (name.length > 60)
        throw new BadRequestException('Name: at most 60 characters.');
      d.name = name;
      const clash = await this.repo.findOne({ where: { name } });
      if (clash && clash.id !== existing?.id)
        throw new ConflictException(`A status named "${name}" already exists.`);
    }
    if (existing) {
      // the key is what projects store: changing it would orphan them, so it is fixed
      if ('key' in d && d.key != null && d.key !== '' && d.key !== existing.key)
        throw new BadRequestException(
          'The key of a status cannot change (projects store it). Rename the status instead.',
        );
      delete d.key;
    } else {
      const key =
        text(d.key).trim().toLowerCase() || statusKeyFrom(text(d.name));
      if (!KEY_RE.test(key))
        throw new BadRequestException(
          'Key: lower-case letters, digits and "_" only, starting with a letter (at most 30).',
        );
      if (await this.repo.findOne({ where: { key } }))
        throw new ConflictException(
          `A status with the key "${key}" already exists.`,
        );
      d.key = key;
    }
    if ('color' in d && d.color != null && d.color !== '') {
      if (!STATUS_COLORS.includes(text(d.color)))
        throw new BadRequestException(
          `Colour must be one of: ${STATUS_COLORS.join(', ')}.`,
        );
    } else if (!existing) d.color = 'gray';
    if ('sortOrder' in d && d.sortOrder != null && d.sortOrder !== '') {
      const n = Number(d.sortOrder);
      if (!Number.isInteger(n) || n < 0 || n > 9999)
        throw new BadRequestException('Order: a whole number from 0 to 9999.');
      d.sortOrder = n;
    }
    for (const b of ['monitor', 'isDefault'])
      if (b in d && d[b] != null)
        d[b] = d[b] === true || d[b] === 'true' || d[b] === 1 || d[b] === 'Y';
    if (existing?.isDefault && d.isDefault === false)
      throw new BadRequestException(
        'A default status is needed: tick "Default" on another status instead.',
      );
  }

  /** Exactly one default: when this one becomes default, the others stop being it. */
  private async onlyDefault(id: number) {
    await this.repo.update(
      { id: Not(id), isDefault: true },
      { isDefault: false },
    );
  }

  async create(dto: DeepPartial<ProjectStatus>): Promise<ProjectStatus> {
    const d = dto as Record<string, unknown>;
    await this.clean(d, null);
    if (!(await this.repo.count())) d.isDefault = true;
    const saved = await super.create(dto);
    if (saved.isDefault) await this.onlyDefault(saved.id);
    return saved;
  }

  async update(
    id: number,
    dto: DeepPartial<ProjectStatus>,
  ): Promise<ProjectStatus | null> {
    const existing = await this.repo.findOne({ where: { id } });
    if (!existing) throw new NotFoundException('Status not found');
    const d = dto as Record<string, unknown>;
    await this.clean(d, existing);
    const saved = await super.update(id, dto);
    if (saved?.isDefault) await this.onlyDefault(id);
    return saved;
  }

  /** "Keep our law": a status still used by any project (deleted ones included) cannot be deleted. */
  async remove(id: number) {
    const st = await this.repo.findOne({ where: { id } });
    if (!st) throw new NotFoundException('Status not found');
    if (st.isDefault)
      throw new ConflictException(
        `"${st.name}" is the default status for new projects: make another status the default first.`,
      );
    if ((await this.repo.count()) <= 1)
      throw new ConflictException('The last status cannot be deleted.');
    const using = await this.projects.find({
      where: { status: st.key },
      withDeleted: true,
      select: { id: true, name: true, deletedAt: true },
      order: { name: 'ASC' },
    });
    if (using.length) {
      const blockers = using.map((p) => ({
        resource: 'infra.projects',
        id: p.id,
        label: p.deletedAt ? `${p.name} (deleted project)` : p.name,
      }));
      throw new ConflictException({
        statusCode: 409,
        error: 'Conflict',
        message: `${using.length} project${using.length === 1 ? ' uses' : 's use'} "${st.name}". Move ${using.length === 1 ? 'it' : 'them'} to another status first, then delete it.`,
        blockers: blockers.slice(0, 100),
        blockersTotal: using.length,
        hint: 'Open each project and change its Status (or select them on Projects and use Mass edit).',
      });
    }
    return super.remove(id);
  }
}

@UseGuards(JwtAuthGuard, PermissionsGuard)
@Controller('infra/project-statuses')
class ProjectStatusesController {
  constructor(private readonly service: ProjectStatusesService) {}
  /** The dropdown list for anyone who can read projects (name, key, colour, monitor). */
  @Get('options') @RequirePermission('read', 'infra.projects') options() {
    return this.service.list().then((rows) =>
      rows.map(({ key, name, color, monitor, isDefault }) => ({
        key,
        name,
        color,
        monitor,
        isDefault,
      })),
    );
  }
  @Get() @RequirePermission('read', RES) list() {
    return this.service.list();
  }
  @Get(':id') @RequirePermission('read', RES) get(
    @Param('id', ParseIntPipe) id: number,
  ) {
    return this.service.findOne(id);
  }
  @Post() @RequirePermission('create', RES) create(
    @Body() dto: DeepPartial<ProjectStatus>,
  ) {
    return this.service.create(dto);
  }
  @Patch(':id') @RequirePermission('update', RES) update(
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: DeepPartial<ProjectStatus>,
  ) {
    return this.service.update(id, dto);
  }
  @Delete(':id') @RequirePermission('delete', RES) remove(
    @Param('id', ParseIntPipe) id: number,
  ) {
    return this.service.remove(id);
  }
}

@Module({
  imports: [TypeOrmModule.forFeature([ProjectStatus, Project])],
  controllers: [ProjectStatusesController],
  providers: [ProjectStatusesService],
})
export class ProjectStatusesModule {}
