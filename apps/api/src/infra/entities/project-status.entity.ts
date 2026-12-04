import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  PrimaryGeneratedColumn,
  UpdateDateColumn,
} from 'typeorm';

/**
 * A project status the Infra admins manage (Infra → Project statuses). Projects store the `key`
 * (infra_projects.status), which never changes after creation, so renaming a status is safe.
 * `monitor = false` means the sites of projects in this status are not checked and never alert.
 * Schema: deploy/migrations/2026-11-30-project-statuses.sql
 */
@Entity({ name: 'infra_project_statuses' })
@Index('uq_project_statuses_key', ['key'], { unique: true })
export class ProjectStatus {
  @PrimaryGeneratedColumn() id: number;
  @CreateDateColumn({ name: 'created_at' }) createdAt: Date;
  @UpdateDateColumn({ name: 'updated_at' }) updatedAt: Date;

  /** stored on projects; lower-case letters, digits and "_" (e.g. on_hold); fixed after creation */
  @Column({ name: 'status_key', type: 'varchar', length: 30 }) key: string;
  @Column({ type: 'varchar', length: 60 }) name: string;
  /** false = projects in this status have their sites skipped by Monitoring */
  @Column({ type: 'boolean', default: true }) monitor: boolean;
  /** badge colour: green, amber, red, gray, blue, violet */
  @Column({ type: 'varchar', length: 10, default: 'gray' }) color: string;
  @Column({ name: 'sort_order', type: 'int', default: 0 }) sortOrder: number;
  /** the status a new project gets (exactly one row) */
  @Column({ name: 'is_default', type: 'boolean', default: false })
  isDefault: boolean;
}

/** The statuses a new install starts with (also inserted by the migration). */
export const DEFAULT_PROJECT_STATUSES: Pick<
  ProjectStatus,
  'key' | 'name' | 'monitor' | 'color' | 'sortOrder' | 'isDefault'
>[] = [
  {
    key: 'active',
    name: 'Active',
    monitor: true,
    color: 'green',
    sortOrder: 10,
    isDefault: true,
  },
  {
    key: 'on_hold',
    name: 'On hold',
    monitor: true,
    color: 'amber',
    sortOrder: 20,
    isDefault: false,
  },
  {
    key: 'archived',
    name: 'Archived',
    monitor: false,
    color: 'gray',
    sortOrder: 30,
    isDefault: false,
  },
  {
    key: 'suspended',
    name: 'Suspended',
    monitor: false,
    color: 'red',
    sortOrder: 40,
    isDefault: false,
  },
  {
    key: 'transferred',
    name: 'Transferred',
    monitor: false,
    color: 'blue',
    sortOrder: 50,
    isDefault: false,
  },
];
