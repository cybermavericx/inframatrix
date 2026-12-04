-- Monitoring: group outages by server and by Cloudflare (release monitoring-groups).
-- Two settings on the one alert-rules row. The new incident type CDN_DOWN needs no schema change
-- (infra_monitor_incidents.type is a VARCHAR), and grouping reuses infra_monitor_incidents.grouped_under.
-- REQUIRED before the new code runs (it reads these columns).
-- Idempotent: each column is added only when it is missing; existing values are never changed.
SET @db := DATABASE();

SET @has := (SELECT COUNT(*) FROM information_schema.COLUMNS
  WHERE TABLE_SCHEMA = @db AND TABLE_NAME = 'infra_monitor_settings' AND COLUMN_NAME = 'server_group_percent');
SET @sql := IF(@has = 0,
  'ALTER TABLE infra_monitor_settings ADD COLUMN server_group_percent INT NOT NULL DEFAULT 50 AFTER guard_percent',
  'DO 0');
PREPARE s FROM @sql; EXECUTE s; DEALLOCATE PREPARE s;

SET @has := (SELECT COUNT(*) FROM information_schema.COLUMNS
  WHERE TABLE_SCHEMA = @db AND TABLE_NAME = 'infra_monitor_settings' AND COLUMN_NAME = 'cdn_group_percent');
SET @sql := IF(@has = 0,
  'ALTER TABLE infra_monitor_settings ADD COLUMN cdn_group_percent INT NOT NULL DEFAULT 50 AFTER server_group_percent',
  'DO 0');
PREPARE s FROM @sql; EXECUTE s; DEALLOCATE PREPARE s;

-- Check (changes nothing): both columns, 50 by default.
SELECT id, guard_percent, server_group_percent, cdn_group_percent FROM infra_monitor_settings;
