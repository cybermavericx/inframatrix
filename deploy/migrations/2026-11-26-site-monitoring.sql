-- Site monitoring (release 1a): uptime, SSL and DNS checks per environment, incidents, alert rules,
-- Microsoft Teams alert channels and alert routes.
-- Additive only: seven NEW tables, no change to any existing table or row. Safe to re-run
-- (CREATE TABLE IF NOT EXISTS + INSERT IGNORE). Take the usual DB backup first (DEPLOY.md).
-- REQUIRED before the new code runs: the monitoring scheduler reads these tables every minute.
-- Monitored sites are created by the app itself (one row per environment that has a URL;
-- `live` environments start enabled, all others start disabled).

-- Global alert rules (always exactly one row, id = 1).
CREATE TABLE IF NOT EXISTS infra_monitor_settings (
  id                        INT NOT NULL AUTO_INCREMENT,
  created_at                DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  updated_at                DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6),
  updated_by                INT NULL,
  interval_min              INT NOT NULL DEFAULT 5,
  fails_before_alert        INT NOT NULL DEFAULT 3,
  timeout_sec               INT NOT NULL DEFAULT 10,
  slow_multiplier           INT NOT NULL DEFAULT 3,
  ssl_days                  JSON NULL,
  retry_interval_min        INT NOT NULL DEFAULT 1,
  repeat_hours              INT NOT NULL DEFAULT 6,
  recovery_alert            TINYINT NOT NULL DEFAULT 1,
  email_enabled             TINYINT NOT NULL DEFAULT 0,
  guard_percent             INT NOT NULL DEFAULT 50,
  cdn_integration_type_ids  JSON NULL,
  quiet_from                VARCHAR(5) NULL,
  quiet_to                  VARCHAR(5) NULL,
  PRIMARY KEY (id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

INSERT IGNORE INTO infra_monitor_settings (id, ssl_days) VALUES (1, JSON_ARRAY(30, 14, 7, 1));

-- One row per monitored environment: per-site overrides (NULL = use the global rule) + current state.
CREATE TABLE IF NOT EXISTS infra_monitor_sites (
  id                    INT NOT NULL AUTO_INCREMENT,
  created_at            DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  updated_at            DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6),
  environment_id        INT NOT NULL,
  enabled               TINYINT NOT NULL DEFAULT 0,
  interval_min          INT NULL,
  retry_interval_min    INT NULL,
  fails_before_alert    INT NULL,
  ssl_days              JSON NULL,
  paused_until          DATETIME NULL,
  state                 VARCHAR(20) NOT NULL DEFAULT 'PENDING',
  state_since           DATETIME NULL,
  http_status           INT NULL,
  response_ms           INT NULL,
  last_error            VARCHAR(255) NULL,
  protected_site        TINYINT NOT NULL DEFAULT 0,
  consecutive_fails     INT NOT NULL DEFAULT 0,
  slow_count            INT NOT NULL DEFAULT 0,
  baseline_ms           INT NULL,
  last_checked_at       DATETIME NULL,
  next_check_at         DATETIME NULL,
  last_sample_at        DATETIME NULL,
  final_host            VARCHAR(255) NULL,
  checked_url           VARCHAR(300) NULL,
  url_since             DATETIME NULL,
  ssl_valid_to          DATETIME NULL,
  ssl_days_left         INT NULL,
  ssl_valid             TINYINT NULL,
  ssl_error             VARCHAR(255) NULL,
  ssl_issuer            VARCHAR(255) NULL,
  ssl_alerted_threshold INT NULL,
  ssl_checked_at        DATETIME NULL,
  resolved_ips          VARCHAR(255) NULL,
  dns_state             VARCHAR(20) NULL,
  cdn_recorded          TINYINT NOT NULL DEFAULT 0,
  cdn_detected          TINYINT NOT NULL DEFAULT 0,
  dns_checked_at        DATETIME NULL,
  PRIMARY KEY (id),
  UNIQUE KEY uq_monitor_sites_env (environment_id),
  KEY idx_monitor_sites_due (enabled, next_check_at),
  CONSTRAINT fk_monitor_sites_env FOREIGN KEY (environment_id) REFERENCES infra_environments (id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Check history: state changes, failures and one sample per hour per site (purged after 90 days).
CREATE TABLE IF NOT EXISTS infra_monitor_checks (
  id              INT NOT NULL AUTO_INCREMENT,
  environment_id  INT NOT NULL,
  checked_at      DATETIME NOT NULL,
  ok              TINYINT NOT NULL,
  http_status     INT NULL,
  response_ms     INT NULL,
  error           VARCHAR(255) NULL,
  suspect         TINYINT NOT NULL DEFAULT 0,
  PRIMARY KEY (id),
  KEY idx_monitor_checks_env_time (environment_id, checked_at),
  KEY idx_monitor_checks_time (checked_at),
  CONSTRAINT fk_monitor_checks_env FOREIGN KEY (environment_id) REFERENCES infra_environments (id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Incidents (kept): DOWN, SLOW, SSL_EXPIRING, SSL_INVALID, DNS_MISMATCH, OFFSITE_REDIRECT, CERT_CHANGED,
-- SERVER_DOWN (server_id set), MONITOR_NETWORK (no site).
CREATE TABLE IF NOT EXISTS infra_monitor_incidents (
  id              INT NOT NULL AUTO_INCREMENT,
  created_at      DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  environment_id  INT NULL,
  server_id       INT NULL,
  type            VARCHAR(30) NOT NULL,
  started_at      DATETIME NOT NULL,
  resolved_at     DATETIME NULL,
  detail          VARCHAR(500) NULL,
  grouped_under   INT NULL,
  notified_at     DATETIME NULL,
  last_alert_at   DATETIME NULL,
  alert_count     INT NOT NULL DEFAULT 0,
  ack_by          INT NULL,
  ack_by_name     VARCHAR(190) NULL,
  ack_at          DATETIME NULL,
  PRIMARY KEY (id),
  KEY idx_monitor_incidents_open (resolved_at, type),
  KEY idx_monitor_incidents_env (environment_id, started_at),
  CONSTRAINT fk_monitor_incidents_env FOREIGN KEY (environment_id) REFERENCES infra_environments (id) ON DELETE CASCADE,
  CONSTRAINT fk_monitor_incidents_server FOREIGN KEY (server_id) REFERENCES infra_servers (id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Alert channels: Microsoft Teams Workflows webhooks. The webhook URL is a secret (anyone holding it can
-- post to the channel), so it is stored AES-256-GCM encrypted; only its last 6 characters are kept in
-- clear (webhook_hint). owner_user_id NULL = shared channel; set = that user's personal chat webhook.
CREATE TABLE IF NOT EXISTS infra_monitor_channels (
  id              INT NOT NULL AUTO_INCREMENT,
  created_at      DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  updated_at      DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6),
  name            VARCHAR(100) NOT NULL,
  type            VARCHAR(20) NOT NULL DEFAULT 'teams',
  webhook_enc     TEXT NOT NULL,
  webhook_hint    VARCHAR(10) NOT NULL,
  enabled         TINYINT NOT NULL DEFAULT 1,
  owner_user_id   INT NULL,
  last_ok_at      DATETIME NULL,
  last_error      VARCHAR(255) NULL,
  fail_count      INT NOT NULL DEFAULT 0,
  PRIMARY KEY (id),
  UNIQUE KEY uq_monitor_channels_owner (owner_user_id),
  CONSTRAINT fk_monitor_channels_owner FOREIGN KEY (owner_user_id) REFERENCES users (id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Alert routes: "these sites -> this destination". scope: all | server | project | site | poc
-- (poc = each project's POC; no scope_id). target: channel | user | group | poc. A user/poc target gets
-- e-mail (only when e-mail alerts are on) plus their personal Teams chat channel, if they have one.
CREATE TABLE IF NOT EXISTS infra_monitor_routes (
  id              INT NOT NULL AUTO_INCREMENT,
  created_at      DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  updated_at      DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6),
  scope           VARCHAR(10) NOT NULL,
  scope_id        INT NULL,
  target          VARCHAR(10) NOT NULL,
  target_id       INT NULL,
  outages_only    TINYINT NOT NULL DEFAULT 0,
  enabled         TINYINT NOT NULL DEFAULT 1,
  created_by      INT NULL,
  PRIMARY KEY (id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Every alert delivery (Teams post or e-mail) per incident and destination (purged after 90 days).
CREATE TABLE IF NOT EXISTS infra_monitor_notifications (
  id              INT NOT NULL AUTO_INCREMENT,
  incident_id     INT NULL,
  dest_key        VARCHAR(200) NOT NULL,
  channel_id      INT NULL,
  kind            VARCHAR(12) NOT NULL,
  ok              TINYINT NOT NULL,
  http_status     INT NULL,
  error           VARCHAR(255) NULL,
  sent_at         DATETIME NOT NULL,
  PRIMARY KEY (id),
  KEY idx_monitor_notif_incident (incident_id),
  KEY idx_monitor_notif_channel_time (channel_id, sent_at),
  KEY idx_monitor_notif_time (sent_at),
  CONSTRAINT fk_monitor_notif_incident FOREIGN KEY (incident_id) REFERENCES infra_monitor_incidents (id) ON DELETE CASCADE,
  CONSTRAINT fk_monitor_notif_channel FOREIGN KEY (channel_id) REFERENCES infra_monitor_channels (id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
