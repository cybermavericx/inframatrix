import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  JoinColumn,
  ManyToOne,
  PrimaryGeneratedColumn,
  UpdateDateColumn,
} from 'typeorm';
import { Environment } from '../entities/environment.entity';
import { Server } from '../entities/server.entity';
import { User } from '../../users/entities/user.entity';

/** Global alert rules — exactly one row (id 1). Schema: deploy/migrations/2026-11-26-site-monitoring.sql */
@Entity({ name: 'infra_monitor_settings' })
export class MonitorSettings {
  @PrimaryGeneratedColumn() id: number;
  @CreateDateColumn({ name: 'created_at' }) createdAt: Date;
  @UpdateDateColumn({ name: 'updated_at' }) updatedAt: Date;
  @Column({ name: 'updated_by', type: 'int', nullable: true }) updatedBy?:
    number | null;
  @Column({ name: 'interval_min', type: 'int', default: 5 })
  intervalMin: number;
  @Column({ name: 'fails_before_alert', type: 'int', default: 3 })
  failsBeforeAlert: number;
  @Column({ name: 'timeout_sec', type: 'int', default: 10 }) timeoutSec: number;
  /** 0 = slow alerts off; otherwise "slower than N × the site's 7-day median" */
  @Column({ name: 'slow_multiplier', type: 'int', default: 3 })
  slowMultiplier: number;
  @Column({ name: 'ssl_days', type: 'json', nullable: true }) sslDays?:
    number[] | null;
  /** while a site is failing it is re-checked this often (minutes) instead of the normal interval */
  @Column({ name: 'retry_interval_min', type: 'int', default: 1 })
  retryIntervalMin: number;
  /** 0 = never repeat an alert while the incident stays open */
  @Column({ name: 'repeat_hours', type: 'int', default: 6 })
  repeatHours: number;
  /** send a "Resolved" message when an alerted incident closes */
  @Column({ name: 'recovery_alert', default: true }) recoveryAlert: boolean;
  /** e-mail destinations (user / group / POC routes) are used only when this is on; off by default */
  @Column({ name: 'email_enabled', default: false }) emailEnabled: boolean;
  @Column({ name: 'guard_percent', type: 'int', default: 50 })
  guardPercent: number;
  /** a server is "likely down" when this % of its checked sites (and at least 2) are Down; 0 = off */
  @Column({ name: 'server_group_percent', type: 'int', default: 50 })
  serverGroupPercent: number;
  /** Cloudflare is "likely down" when this % of the Cloudflare sites fail at Cloudflare; 0 = off */
  @Column({ name: 'cdn_group_percent', type: 'int', default: 50 })
  cdnGroupPercent: number;
  /** integration types whose presence on an environment means "behind a CDN/proxy" (e.g. Cloudflare) */
  @Column({ name: 'cdn_integration_type_ids', type: 'json', nullable: true })
  cdnIntegrationTypeIds?: number[] | null;
  @Column({ name: 'quiet_from', type: 'varchar', length: 5, nullable: true })
  quietFrom?: string | null;
  @Column({ name: 'quiet_to', type: 'varchar', length: 5, nullable: true })
  quietTo?: string | null;
}

export type SiteState =
  | 'PENDING'
  | 'UP'
  | 'DOWN'
  | 'PAUSED'
  | 'SKIPPED'
  | 'DISABLED'
  /** the project's status has "Monitor sites" = No (e.g. Archived): not checked, never alerts */
  | 'PROJECT_OFF';
export type DnsState = 'MATCH' | 'MISMATCH' | 'CDN' | 'NOT_CHECKED' | 'ERROR';

/** One row per environment with a URL: per-site overrides (null = global rule) and the current state. */
@Entity({ name: 'infra_monitor_sites' })
@Index('uq_monitor_sites_env', ['environmentId'], { unique: true })
@Index('idx_monitor_sites_due', ['enabled', 'nextCheckAt'])
export class MonitorSite {
  @PrimaryGeneratedColumn() id: number;
  @CreateDateColumn({ name: 'created_at' }) createdAt: Date;
  @UpdateDateColumn({ name: 'updated_at' }) updatedAt: Date;

  @ManyToOne(() => Environment, { onDelete: 'CASCADE' })
  @JoinColumn({
    name: 'environment_id',
    foreignKeyConstraintName: 'fk_monitor_sites_env',
  })
  environment?: Environment;
  @Column({ name: 'environment_id', type: 'int' })
  environmentId: number;

  @Column({ default: false }) enabled: boolean;
  @Column({ name: 'interval_min', type: 'int', nullable: true }) intervalMin?:
    number | null;
  @Column({ name: 'fails_before_alert', type: 'int', nullable: true })
  failsBeforeAlert?: number | null;
  @Column({ name: 'ssl_days', type: 'json', nullable: true }) sslDays?:
    number[] | null;
  @Column({ name: 'paused_until', type: 'datetime', nullable: true })
  pausedUntil?: Date | null;
  @Column({ name: 'retry_interval_min', type: 'int', nullable: true })
  retryIntervalMin?: number | null;

  @Column({ type: 'varchar', length: 20, default: 'PENDING' }) state: SiteState;
  @Column({ name: 'state_since', type: 'datetime', nullable: true })
  stateSince?: Date | null;
  @Column({ name: 'http_status', type: 'int', nullable: true }) httpStatus?:
    number | null;
  @Column({ name: 'response_ms', type: 'int', nullable: true }) responseMs?:
    number | null;
  @Column({ name: 'last_error', type: 'varchar', length: 255, nullable: true })
  lastError?: string | null;
  /** answered 401/403: reachable but behind a login/firewall */
  @Column({ name: 'protected_site', default: false }) protectedSite: boolean;
  @Column({ name: 'consecutive_fails', type: 'int', default: 0 })
  consecutiveFails: number;
  @Column({ name: 'slow_count', type: 'int', default: 0 }) slowCount: number;
  @Column({ name: 'baseline_ms', type: 'int', nullable: true }) baselineMs?:
    number | null;
  @Column({ name: 'last_checked_at', type: 'datetime', nullable: true })
  lastCheckedAt?: Date | null;
  @Column({ name: 'next_check_at', type: 'datetime', nullable: true })
  nextCheckAt?: Date | null;
  @Column({ name: 'last_sample_at', type: 'datetime', nullable: true })
  lastSampleAt?: Date | null;
  @Column({ name: 'final_host', type: 'varchar', length: 255, nullable: true })
  finalHost?: string | null;
  /** The URL last checked (after siteUrl). When the environment's URL is edited in Infra this differs,
   *  and the site's state, SSL/DNS data and open incidents are reset for the new address. */
  @Column({ name: 'checked_url', type: 'varchar', length: 300, nullable: true })
  checkedUrl?: string | null;
  /** When checking of the current URL began — the response-time baseline uses checks from then on. */
  @Column({ name: 'url_since', type: 'datetime', nullable: true })
  urlSince?: Date | null;

  @Column({ name: 'ssl_valid_to', type: 'datetime', nullable: true })
  sslValidTo?: Date | null;
  @Column({ name: 'ssl_days_left', type: 'int', nullable: true }) sslDaysLeft?:
    number | null;
  @Column({ name: 'ssl_valid', type: 'boolean', nullable: true }) sslValid?:
    boolean | null;
  @Column({ name: 'ssl_error', type: 'varchar', length: 255, nullable: true })
  sslError?: string | null;
  @Column({ name: 'ssl_issuer', type: 'varchar', length: 255, nullable: true })
  sslIssuer?: string | null;
  @Column({ name: 'ssl_alerted_threshold', type: 'int', nullable: true })
  sslAlertedThreshold?: number | null;
  @Column({ name: 'ssl_checked_at', type: 'datetime', nullable: true })
  sslCheckedAt?: Date | null;

  @Column({
    name: 'resolved_ips',
    type: 'varchar',
    length: 255,
    nullable: true,
  })
  resolvedIps?: string | null;
  @Column({ name: 'dns_state', type: 'varchar', length: 20, nullable: true })
  dnsState?: DnsState | null;
  @Column({ name: 'cdn_recorded', default: false }) cdnRecorded: boolean;
  @Column({ name: 'cdn_detected', default: false }) cdnDetected: boolean;
  @Column({ name: 'dns_checked_at', type: 'datetime', nullable: true })
  dnsCheckedAt?: Date | null;
}

/** History: state changes, failures and an hourly sample per site (purged after 90 days). */
@Entity({ name: 'infra_monitor_checks' })
@Index('idx_monitor_checks_env_time', ['environmentId', 'checkedAt'])
@Index('idx_monitor_checks_time', ['checkedAt'])
export class MonitorCheck {
  @PrimaryGeneratedColumn() id: number;
  @ManyToOne(() => Environment, { onDelete: 'CASCADE' })
  @JoinColumn({
    name: 'environment_id',
    foreignKeyConstraintName: 'fk_monitor_checks_env',
  })
  environment?: Environment;
  @Column({ name: 'environment_id', type: 'int' }) environmentId: number;
  @Column({ name: 'checked_at', type: 'datetime' }) checkedAt: Date;
  @Column() ok: boolean;
  @Column({ name: 'http_status', type: 'int', nullable: true }) httpStatus?:
    number | null;
  @Column({ name: 'response_ms', type: 'int', nullable: true }) responseMs?:
    number | null;
  @Column({ type: 'varchar', length: 255, nullable: true }) error?:
    string | null;
  /** recorded during a run where most sites failed ("is it us?") — not counted towards alerts */
  @Column({ default: false }) suspect: boolean;
}

export type IncidentType =
  | 'DOWN'
  | 'SLOW'
  | 'SSL_EXPIRING'
  | 'SSL_INVALID'
  | 'DNS_MISMATCH'
  | 'OFFSITE_REDIRECT'
  | 'CERT_CHANGED'
  | 'SERVER_DOWN'
  /** many Cloudflare sites on different servers failing at Cloudflare itself */
  | 'CDN_DOWN'
  | 'MONITOR_NETWORK';

@Entity({ name: 'infra_monitor_incidents' })
@Index('idx_monitor_incidents_open', ['resolvedAt', 'type'])
@Index('idx_monitor_incidents_env', ['environmentId', 'startedAt'])
export class MonitorIncident {
  @PrimaryGeneratedColumn() id: number;
  @CreateDateColumn({ name: 'created_at' }) createdAt: Date;
  @ManyToOne(() => Environment, { onDelete: 'CASCADE', nullable: true })
  @JoinColumn({
    name: 'environment_id',
    foreignKeyConstraintName: 'fk_monitor_incidents_env',
  })
  environment?: Environment | null;
  @Column({ name: 'environment_id', type: 'int', nullable: true })
  environmentId?: number | null;
  @ManyToOne(() => Server, { onDelete: 'CASCADE', nullable: true })
  @JoinColumn({
    name: 'server_id',
    foreignKeyConstraintName: 'fk_monitor_incidents_server',
  })
  server?: Server | null;
  @Column({ name: 'server_id', type: 'int', nullable: true }) serverId?:
    number | null;
  @Column({ type: 'varchar', length: 30 }) type: IncidentType;
  @Column({ name: 'started_at', type: 'datetime' }) startedAt: Date;
  @Column({ name: 'resolved_at', type: 'datetime', nullable: true })
  resolvedAt?: Date | null;
  @Column({ type: 'varchar', length: 500, nullable: true }) detail?:
    string | null;
  /** a site DOWN covered by a SERVER_DOWN incident: no separate email */
  @Column({ name: 'grouped_under', type: 'int', nullable: true })
  groupedUnder?: number | null;
  @Column({ name: 'notified_at', type: 'datetime', nullable: true })
  notifiedAt?: Date | null;
  @Column({ name: 'last_alert_at', type: 'datetime', nullable: true })
  lastAlertAt?: Date | null;
  @Column({ name: 'alert_count', type: 'int', default: 0 }) alertCount: number;
  @Column({ name: 'ack_by', type: 'int', nullable: true }) ackBy?:
    number | null;
  @Column({ name: 'ack_by_name', type: 'varchar', length: 190, nullable: true })
  ackByName?: string | null;
  @Column({ name: 'ack_at', type: 'datetime', nullable: true })
  ackAt?: Date | null;
}

/** A Microsoft Teams Workflows webhook. The URL is a secret: stored encrypted, never returned by the API. */
@Entity({ name: 'infra_monitor_channels' })
@Index('uq_monitor_channels_owner', ['ownerUserId'], { unique: true })
export class MonitorChannel {
  @PrimaryGeneratedColumn() id: number;
  @CreateDateColumn({ name: 'created_at' }) createdAt: Date;
  @UpdateDateColumn({ name: 'updated_at' }) updatedAt: Date;
  @Column({ type: 'varchar', length: 100 }) name: string;
  @Column({ type: 'varchar', length: 20, default: 'teams' }) type: string;
  @Column({ name: 'webhook_enc', type: 'text', select: false })
  webhookEnc: string;
  @Column({ name: 'webhook_hint', type: 'varchar', length: 10 })
  webhookHint: string;
  @Column({ default: true }) enabled: boolean;
  /** null = shared channel; set = that user's personal Teams chat webhook (one per user) */
  @ManyToOne(() => User, { onDelete: 'CASCADE', nullable: true })
  @JoinColumn({
    name: 'owner_user_id',
    foreignKeyConstraintName: 'fk_monitor_channels_owner',
  })
  owner?: User | null;
  @Column({ name: 'owner_user_id', type: 'int', nullable: true })
  ownerUserId?: number | null;
  @Column({ name: 'last_ok_at', type: 'datetime', nullable: true })
  lastOkAt?: Date | null;
  @Column({ name: 'last_error', type: 'varchar', length: 255, nullable: true })
  lastError?: string | null;
  @Column({ name: 'fail_count', type: 'int', default: 0 }) failCount: number;
}

export type RouteScope = 'all' | 'server' | 'project' | 'site' | 'poc';
export type RouteTarget = 'channel' | 'user' | 'group' | 'poc';

/** "These sites → this destination". Matched in memory when an incident is alerted. */
@Entity({ name: 'infra_monitor_routes' })
export class MonitorRoute {
  @PrimaryGeneratedColumn() id: number;
  @CreateDateColumn({ name: 'created_at' }) createdAt: Date;
  @UpdateDateColumn({ name: 'updated_at' }) updatedAt: Date;
  @Column({ type: 'varchar', length: 10 }) scope: RouteScope;
  @Column({ name: 'scope_id', type: 'int', nullable: true }) scopeId?:
    number | null;
  @Column({ type: 'varchar', length: 10 }) target: RouteTarget;
  @Column({ name: 'target_id', type: 'int', nullable: true }) targetId?:
    number | null;
  /** only DOWN and SERVER_DOWN (no SSL / slow / DNS warnings) */
  @Column({ name: 'outages_only', default: false }) outagesOnly: boolean;
  @Column({ default: true }) enabled: boolean;
  @Column({ name: 'created_by', type: 'int', nullable: true }) createdBy?:
    number | null;
}

export type NotificationKind =
  'alert' | 'repeat' | 'summary' | 'resolved' | 'test';

/** One delivery attempt (Teams post or e-mail) for an incident and destination. */
@Entity({ name: 'infra_monitor_notifications' })
@Index('idx_monitor_notif_incident', ['incidentId'])
@Index('idx_monitor_notif_channel_time', ['channelId', 'sentAt'])
@Index('idx_monitor_notif_time', ['sentAt'])
export class MonitorNotification {
  @PrimaryGeneratedColumn() id: number;
  @ManyToOne(() => MonitorIncident, { onDelete: 'CASCADE', nullable: true })
  @JoinColumn({
    name: 'incident_id',
    foreignKeyConstraintName: 'fk_monitor_notif_incident',
  })
  incident?: MonitorIncident | null;
  @Column({ name: 'incident_id', type: 'int', nullable: true }) incidentId?:
    number | null;
  /** `ch:<channel id>` or `em:<address>` */
  @Column({ name: 'dest_key', type: 'varchar', length: 200 }) destKey: string;
  @ManyToOne(() => MonitorChannel, { onDelete: 'SET NULL', nullable: true })
  @JoinColumn({
    name: 'channel_id',
    foreignKeyConstraintName: 'fk_monitor_notif_channel',
  })
  channel?: MonitorChannel | null;
  @Column({ name: 'channel_id', type: 'int', nullable: true }) channelId?:
    number | null;
  @Column({ type: 'varchar', length: 12 }) kind: NotificationKind;
  @Column() ok: boolean;
  @Column({ name: 'http_status', type: 'int', nullable: true }) httpStatus?:
    number | null;
  @Column({ type: 'varchar', length: 255, nullable: true }) error?:
    string | null;
  @Column({ name: 'sent_at', type: 'datetime' }) sentAt: Date;
}

export const MONITOR_ENTITIES = [
  MonitorSettings,
  MonitorSite,
  MonitorCheck,
  MonitorIncident,
  MonitorChannel,
  MonitorRoute,
  MonitorNotification,
];
