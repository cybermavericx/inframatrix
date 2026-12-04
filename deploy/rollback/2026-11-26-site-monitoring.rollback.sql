-- ROLLBACK for 2026-11-26-site-monitoring.sql. Run ONLY after the monitoring code is reverted (the new
-- code needs these tables). Drops only the seven monitoring tables; no other table was changed. Lost:
-- the alert rules, per-site overrides, check history, incidents, Teams channels (their encrypted
-- webhooks), routes and delivery history. The sites themselves (environments and their URLs) are
-- untouched. Any alert e-mails stay in the Outbox (jb_outbox), which is not touched.
-- The three "Monitoring: Viewer/Editor/Admin" groups added by the seed are harmless without the module
-- and are left in place.
DROP TABLE IF EXISTS infra_monitor_notifications;
DROP TABLE IF EXISTS infra_monitor_routes;
DROP TABLE IF EXISTS infra_monitor_channels;
DROP TABLE IF EXISTS infra_monitor_checks;
DROP TABLE IF EXISTS infra_monitor_incidents;
DROP TABLE IF EXISTS infra_monitor_sites;
DROP TABLE IF EXISTS infra_monitor_settings;
