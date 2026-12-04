-- Project statuses managed in the app (Infra -> Project statuses), release project-statuses.
-- Projects keep storing the status key in infra_projects.status (no change to that table).
-- `monitor = 0` = the sites of projects in that status are not checked and never alert.
-- REQUIRED before the new code runs (Projects, Monitoring and imports read this table).
-- Additive and idempotent: safe to run more than once; an existing list is never changed.
CREATE TABLE IF NOT EXISTS infra_project_statuses (
  id          INT NOT NULL AUTO_INCREMENT,
  created_at  DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  updated_at  DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6),
  status_key  VARCHAR(30) NOT NULL,
  name        VARCHAR(60) NOT NULL,
  monitor     TINYINT NOT NULL DEFAULT 1,
  color       VARCHAR(10) NOT NULL DEFAULT 'gray',
  sort_order  INT NOT NULL DEFAULT 0,
  is_default  TINYINT NOT NULL DEFAULT 0,
  PRIMARY KEY (id),
  UNIQUE KEY uq_project_statuses_key (status_key)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- The starting list (only rows whose key is missing are added).
INSERT IGNORE INTO infra_project_statuses (status_key, name, monitor, color, sort_order, is_default) VALUES
  ('active',      'Active',      1, 'green', 10, 1),
  ('on_hold',     'On hold',     1, 'amber', 20, 0),
  ('archived',    'Archived',    0, 'gray',  30, 0),
  ('suspended',   'Suspended',   0, 'red',   40, 0),
  ('transferred', 'Transferred', 0, 'blue',  50, 0);

-- Report (changes nothing): projects whose status is not in the list. Expected: no rows.
-- Any row here keeps being monitored; set its status in the app (or add that status) to fix it.
SELECT p.id, p.name, p.status
FROM infra_projects p
LEFT JOIN infra_project_statuses s ON s.status_key = p.status COLLATE utf8mb4_unicode_ci
WHERE s.id IS NULL;
