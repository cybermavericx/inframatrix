# InfraMatrix — project handbook

The complete picture of the system for anyone who will build features on it: what it does, how it is
built, how to run, test and ship it, and what its current limitations are. Facts here were checked
against the code and real output on **2026-12-04**.
Where something is not verified it says so.

Companion files: `README.md` (quick start), `DEPLOY.md` (server and every release), `CLAUDE.md` (short
map + gotchas), `testcase.md` (QA checklist).

---

## 1. What the system is

InfraMatrix is a tool for teams that host sites and apps for clients. It does two jobs, in one app with one login:

- **Infra** — what we host and where: servers, projects (client sites/apps), their environments
  (live/staging URLs, server, git repo, CI/CD, checklist), integrations on each environment (reCAPTCHA,
  SendGrid, GTM, technology stack, CMS access…), accounts, git providers, tags, AMC (annual maintenance
  contract) status and dates, project POC and developers, and a publish-readiness workflow. All
  integrations are also listed on **Infra → Integrations** (read-only, with Excel export/import).
- **JobBag** — money and renewals: vendors and their services (cost, expiry, renewable), clients,
  payments (outgoing = we pay a vendor, incoming = we bill a client) with a recurrence engine, jobs,
  reminders (attach to any record, email recipients), notes, attachments, an outbox of every email, and a
  notifications log.
- **Monitoring** (Infra → Monitoring, since 2026-11-26) checks every live
  environment URL:
  - uptime every 5 minutes, re-checked every 1 minute while failing;
  - SSL expiry and validity, and DNS compared with the site's server (Cloudflare-aware), every hour;
  - incidents: site down, whole server down, slow, offsite redirect, certificate change, and an
    "is it us?" guard.
  - Alerts go to **Microsoft Teams** through *routes*: all sites, a server, a project, a site, or each
    project's POC → a Teams channel, a person or a reminder group.
  - E-mail alerts are behind a switch, off by default.

Around both: users with per-module, per-resource access (Viewer / Editor / Admin per screen), TOTP
two-factor login, a change history (audit log) on records, a dashboard, server-side search/filter/group,
mass edit, and Excel export/import for almost every list.

**Branding rule:** the footer, auth screens and emails show the author branding. The text lives only in
`apps/web/src/branding.ts` and `apps/api/src/branding.ts` (see `CLAUDE.md`).

---

## 2. Tech stack (installed versions, from `package-lock.json`)

| Area | Technology | Version |
|---|---|---|
| Runtime | Node.js (server and local) | 22.23.4 (`engines`: >= 20) |
| Backend framework | NestJS (`@nestjs/core`, `platform-express`) | 11.2.3 / 11.2.7 |
| ORM / DB driver | TypeORM / mysql2 | 1.1.1 / 3.24.4 |
| Database | MySQL 8.4 (local dev: Laragon 8.4.3) | 8.4 |
| Auth | JWT (`@nestjs/jwt`, `passport-jwt`), bcrypt, TOTP MFA (`otplib`, `qrcode`) | 11.0.2, 4.0.1, 6.0.0, 13.5.0, 1.5.4 |
| Permissions | CASL (`@casl/ability`) | 6.8.1 |
| Validation | class-validator / class-transformer | 0.15.1 / 0.5.1 |
| Scheduler | `@nestjs/schedule` (in-process cron, Asia/Dubai) | 6.1.3 |
| Excel | exceljs | 4.4.0 |
| Mail | SendGrid HTTPS API (no SDK) → SMTP via nodemailer → none (stored only) | nodemailer 10.2.1 |
| Uploads | multer (via Nest) | 2.5.0 |
| Frontend | React / React DOM / React Router | 19.2.8 / 19.2.8 / 7.18.3 |
| Data fetching | TanStack React Query / axios | 5.102.8 / 1.20.0 |
| Build | Vite / TypeScript | 8.3.5 / 5.9.3 (API), 6.0.3 (web) |
| Monorepo | npm workspaces `apps/api`, `apps/web` | npm 10.9.x |
| Process manager / proxy (server) | PM2 / CloudPanel (nginx reverse proxy, HTTPS) | — |

---

## 3. Architecture

```
Browser ──HTTPS──▶ CloudPanel nginx (TLS, 25 MB body limit) ──▶ 127.0.0.1:3035  one Node process (PM2 "inframatrix")
                                                                 ├─ /api/v1/*   NestJS REST API (JWT)
                                                                 ├─ /uploads/*  uploaded files (static)
                                                                 ├─ /*          built React app (apps/web/dist, SPA fallback)
                                                                 └─ cron jobs   reminders hourly; expiry, payments-due, purge daily 02:00
                                                                        │
                                                                        ▼
                                                               MySQL  inframatrix
```

- **One process, one port (3035)** serves the UI, the API and uploads (`apps/api/src/main.ts`). The web
  app is built once (`apps/web/dist`) and served statically; UI changes need `npm run web:build`.
- **Global request pipeline:** `ValidationPipe` (whitelist, forbid unknown, transform) → guards
  `JwtAuthGuard` → `ModuleGuard` → `PermissionsGuard` (CASL) → `RequestContextInterceptor` (puts the
  current user in AsyncLocalStorage so services can write the audit author).
- **Scheduler** runs inside the same process (`jobbag/notifications.module.ts`): every hour fires due
  reminders; every day at 02:00 (Asia/Dubai) scans vendor-service expiry, payments due, and purges
  notifications older than 90 days. Only one process must run (no cluster mode), or jobs run twice.
- **Schema** is managed by SQL files in `deploy/migrations/` (the app runs with `synchronize: false`).
  A brand-new empty DB is built once by the seed (see §10).

---

## 4. Repository layout

```
apps/api/                 NestJS API
  src/main.ts             bootstrap: prefix /api/v1, validation, CORS, static UI + uploads
  src/app.module.ts       module wiring + global guards
  src/auth/               login, refresh, logout, MFA (TOTP), change password/email, JWT strategy
  src/users/              users CRUD, lookup (for pickers), MFA reset
  src/rbac/               modules → apps → groups → permissions structure
  src/common/             CrudService base, guards, decorators, CASL ability factory, request context
  src/infra/              servers, projects (+readiness), environments, integrations, integration types
                          + field catalog, accounts, git providers, invites
  src/infra/monitoring/   site monitoring: scheduler + checks (monitoring.service), SSRF guard, probes,
                          Cloudflare ranges, Teams sender (teams), routes + delivery (alert-delivery),
                          channels/routes admin, controller (monitoring.module)
  src/jobbag/             clients, vendors, vendor services, payments (recurrence), jobs, reminders,
                          reminder groups, notes (two APIs), attachments, notifications (+scheduler)
  src/tags/               tags + tag assignments (polymorphic)
  src/audit/              append-only change log + Activity Log
  src/data/               generic engine: search/filter/group, values, fields, export, import,
                          mass edit, Projects bundle; registry.ts maps resource key → entity
  src/mail/               MailService (SendGrid → SMTP → stored), outbox, email template
  src/uploads/            POST /uploads (type allow-list, 10 MB)
  src/dashboard/          stats endpoint
  src/database/           seed.ts, reset-mfa.ts, backfill-field-values.ts (CLI scripts)
  src/branding.ts         email footer text (branding rule)
apps/web/                 React app
  src/modules/resources.ts   CrudConfig for every config-driven screen
  src/components/CrudPage.tsx generic list/form/detail/filter/export/import screen
  src/pages/              custom pages: Projects, Users, Notifications, Monitoring, Dashboard, Security,
                          Activity Log, Login, AcceptInvite, ResetPassword, ModuleHome
  src/components/         RecordForm, RecordDetail, RelatedPanel(s), TagPanel, ActivityPanel,
                          FilterPanel, ListToolbar, ExportPicker, MassEditModal, ReminderModal, …
  src/auth/AuthContext.tsx   login state (access token in localStorage), permissions in the UI
  src/lib/api.ts          axios instance (VITE_API_URL), refresh handling
  src/branding.ts         UI footer text (branding rule)
deploy/                   migrations/*.sql, rollback/*.sql, run-migration.mjs, CloudPanel vhost,
                          server-migration runbook, run-local.sh
qa/*.mjs                  API test suites (Node scripts, no framework)
```

---

## 5. Backend in detail

### 5.1 The CRUD pattern
Almost every resource is one file `<name>.module.ts` holding: a service extending `CrudService<Entity>`
(`common/crud.service.ts`), a controller with `@RequirePermission('<action>', '<module>.<resource>')`
on each route, and the Nest module. `CrudService` gives `list`, `findOne`, `create`, `update`, `remove`
(hard delete), date-range checks ("to" not before "from"), unknown-field stripping, empty→default
handling, duplicate → 409, missing required → 400, and the change log when constructed with an
`auditType`. Services override where a resource needs more (e.g. `listWithRelations` aggregates, delete
pre-checks that return 409 with a list of blockers).

### 5.2 The generic data engine (`src/data/`)
- `POST /data/:resource/search` — server-side filter (nested AND/OR rules, relation hops), sort, group,
  paging; hard limits against abuse (depth 4, 200 per page, offset 10 000…). Parameterised SQL only.
- `GET /data/:resource/values` — value suggestions; `GET /data/:resource/fields` — field tree.
- `GET /data/:resource/export` / `POST /data/:resource/import` — Excel. Rows match existing records by
  `importUid` (then by a unique column); relation columns are written as readable names/emails and
  resolved back. `core.users` import creates users (no access, random password, no email) or updates
  the name/status by email.
- `POST /data/:resource/mass-edit` — one field, one value, up to 500 records.
- `GET/POST /data/bundle/projects/...` — Projects (+ Environments) workbook; the Projects screen's
  Import button uses this.
- Every step checks CASL per resource and per relation hop (`entity-access.ts`).

### 5.3 Auth and sessions
- Login → access JWT (default 15 min) + refresh JWT (30 days, stored hashed, rotated on use, revoked on
  password/email change). Disabled users can't log in or refresh.
- **MFA:** TOTP, secrets AES-256-GCM encrypted (`MFA_ENCRYPTION_KEY`); admin policy can require MFA
  with a 15-day grace; `MFA_ENFORCED=false` is the emergency kill switch; lockout reset:
  `node dist/database/reset-mfa.js <email>`.
- Login brake: 10 failures per email+IP or 50 per IP in 15 min → 429 (in memory; resets on restart).
- Invites and password-setup links: 7-day tokens (`/accept/:token`, `/reset/:token`).

### 5.4 Mail and notifications
`MailService` tries SendGrid (HTTPS), then SMTP, else stores only. **Every** mail is written to the
Outbox (`jb_outbox`) with its status, so nothing is lost when no provider is configured. User text in
reminder emails is HTML-escaped; emails use the branded template in `mail/template.ts`.

### 5.4a Site monitoring (`src/infra/monitoring/`)
- **`MonitoringService`** is the scheduler work. Every minute it HTTP-checks the due sites; the hourly
  pass does SSL and DNS; it opens and closes incidents.
- **`AlertDelivery`** handles routes, destinations, Teams and e-mail delivery, summaries and per-channel
  limits.
- **`AlertingAdmin`** manages channels and routes; **`MonitoringAdmin`** serves the page's API.
- **Security:** every monitored URL, redirect hop and webhook goes through `ssrf-guard.ts`:
  - public addresses only, with the connection pinned to the vetted IP;
  - only ports 80/443, only http/https.
  - Webhooks must also be Microsoft Workflows hosts (`teams.ts`); they are stored encrypted with
    `MFA_ENCRYPTION_KEY` and never returned by the API.
  - `MONITOR_ALLOW_LOOPBACK=true` lets the QA suites use local test servers. It works only when
    `NODE_ENV` is not production.
- **Baselines:** DNS ("not our server") and offsite-redirect alerts fire only when a site *changes*
  from its first-check state; sites behind gateways and CDNs are their normal state. Both alert once,
  never repeated.
- **Back-off and batching:** a destination that fails 3 times in a row is retried every 15 minutes
  (**Send test** resets it). "Resolved" messages are sent after the run, summarised when there are more
  than 5. DNS uses c-ares with timeouts (not `dns.lookup` on the libuv thread pool).
- **Delivery tracking:** each delivery is a row in `infra_monitor_notifications`. A destination that
  failed is retried on its own; with no route on, alerts are held.
- **Permissions:** Monitoring Viewer / Editor / Admin. Admin (the `delete` action) changes rules,
  channels and routes. Any Monitoring user can connect their own Teams chat.

### 5.4b Excel import of JSON columns
Export writes JSON columns (integration `fieldValues`, integration-type `fields`, server `components`)
as JSON text. Import parses them back into objects (`parseSheet` in `src/data/data.controller.ts`); a
cell that isn't valid JSON skips its row with an error. Rows imported as text before the fix are
repaired by `deploy/migrations/2026-11-26-fix-imported-json-text.sql`. Test: `qa/import-json.mjs`.

### 5.4c Import safety and the Integrations screen
- Link columns (a related record by name, URL or e-mail) refuse a value that matches more than one
  record ("matches more than one record") instead of guessing.
- A new row for a one-per-environment (`custom_fields`) integration type that the environment already
  has is refused, so re-importing a file cannot duplicate.
- **Infra → Integrations** is a read-only list (`readOnly` + `allowImport`) with Import and Export. Its
  `exportFields` give a re-importable export. Editing stays in the Projects integration editor.
- Test: `qa/integrations-screen.mjs`.

### 5.5 Change history
`audit_log` records created/updated/deleted per field (old → new) with the author, for servers,
projects, environments, users and other wired resources; notes and tag changes add timeline events.
Shown in each record's Activity panel and in Admin → Activity Log.

---

## 6. Frontend in detail

- **Config-driven screens:** add a `CrudConfig` entry in `apps/web/src/modules/resources.ts` (endpoint,
  columns, fields with types `text|textarea|number|checkbox|select|date|datetime-local|email|ref|
  multiref|file|html|field-defs`, filters, related panels, date ranges) and `CrudPage.tsx` renders list,
  filters, group-by, export/import, mass edit, form, detail view and related panels.
- **List options** in a `CrudConfig`:
  - `readOnly` hides New and Edit.
  - `massEdit` offers mass edit on a read-only list.
  - `allowImport` offers Import on a read-only list (still needs the `create` permission).
  - `exportFields` sets the Export picker's starting fields; use it when the table shows computed
    columns.
  - `hideFromNav` keeps a routed screen out of the menu.
  - Examples: Environments (read-only + mass edit) and Integrations (read-only + Import).
- **Custom pages do NOT inherit CrudPage features:** `ProjectsPage.tsx`, `Users.tsx`,
  `NotificationsPage.tsx`, `MonitoringPage.tsx` (also Dashboard, Security, Activity Log). A feature added to CrudPage must be
  added there separately if wanted.
- **Data:** React Query for all server data (cached per key, stale-request safe). The record being viewed
  is in the URL (`?view=<id>`), so links are shareable.
- **Access in the UI:** the JWT's permissions drive which menus, buttons and fields show; the API is the
  real gate.
- **Themes:** Dark (default), Light and Follow system, from the top-bar switch (`lib/theme.ts`; stored
  per browser under `imx-theme`; `index.html` applies it before the first paint).
  - **All colours are CSS tokens** in `index.css`: `:root` holds the dark values, and
    `:root[data-theme="light"]` overrides them.
  - **New UI must use tokens** (`var(--text)`, `--surface`, `--muted`, `--hover-tint`, …), never a fixed
    colour, or it breaks in one of the themes. White text on the brand gradient is the only fixed
    colour.
- **Layout:**
  - Content is 1,280 px wide. The list pages in `WIDE` (`Shell.tsx`: Projects, Monitoring, Integrations,
    Environments) are up to 1,760 px.
  - Dense tables use `.table-compact`, with `.one-line` cells (ellipsis + `title`) and a sticky
    `.row-actions` column.
- **Dropdowns:**
  - **Record pickers** use `components/SearchSelect.tsx` (searchable combobox). Option text comes from
    `lib/refOptions.ts`: servers show and match their public/private IPs, people their e-mail.
  - **`SmartSelect`** keeps a plain `<select>` for short fixed lists (≤ 8 options) and switches to search
    above that.
  - **`CrudPage`'s own record picker** is also searchable and can create a missing record.
  - **New dropdowns:** use these components, not a bare `<select>`, unless the list is short and fixed.
- **Conventions:** dates shown `dd mmm yyyy` (`lib/dates.ts`); toasts via `useToast`; keyboard shortcuts
  (`hooks/useShortcuts.ts`, help dialog in the app).

---

## 7. Data model (MySQL, 43 tables)

| Area | Tables | Notes |
|---|---|---|
| Access | `users`, `modules`, `apps`, `groups`, `permissions`, `user_modules`, `user_groups`, `group_permissions`, `group_implications`, `refresh_tokens`, `password_resets` | users are soft-deleted (email reusable) |
| Infra | `infra_servers`, `infra_projects`, `infra_environments`, `infra_integrations`, `infra_integration_types`, `infra_integration_field_options`, `infra_integration_field_values`, `infra_accounts`, `infra_git_providers`, `infra_project_developers`, `infra_invites` | project → environments → integrations (deleting a project cascades) |
| JobBag | `jb_vendors`, `jb_vendor_services`, `jb_clients`, `jb_payments`, `jb_jobs`, `jb_reminders`, `jb_reminder_groups`, `jb_notes`, `jb_attachments`, `jb_outbox`, `jb_notifications` | parent deletes are RESTRICT (409 with blockers) |
| Monitoring | `infra_monitor_settings`, `infra_monitor_sites`, `infra_monitor_checks`, `infra_monitor_incidents`, `infra_monitor_channels`, `infra_monitor_routes`, `infra_monitor_notifications` | one site row per environment with a URL; checks, deliveries purged after 90 days |
| Cross-cutting | `tags`, `tag_assignments`, `audit_log` | polymorphic by `parent_type` + `parent_id` |

Key rules:
- **Payment is the single link client ↔ vendor service ↔ vendor.** `direction=outgoing` pays a vendor,
  `incoming` bills a client. A client's services are derived from its payments (the old "Service
  Billing" table was removed). Recurring payments: *Mark paid* spawns the next cycle (guarded by
  `spawned_next`); *Generate schedule* pre-creates all cycles to the contract end.
- **Reminders, notes, attachments, tags are polymorphic** — they attach to any record by type + id.
  Reminder lifecycle `WAITING → DUE → PENDING_RESOLVED → RESOLVED` (or `CANCELLED`); resolving a
  recurring reminder spawns the next.
- **Projects:** `amc_status` (`active|inactive|internal`), `amc_from`, `amc_to`, `poc_user_id`,
  developers (many-to-many users), `is_published` with a readiness check (`infra/readiness.util.ts`:
  POC set, AMC dates when AMC is active, at least one environment with full fields, …).
- Every importable entity has `import_uid` (stable id for Excel round-trips).

---

## 8. Access model (RBAC + CASL)

`users` → `user_modules` (which top-level modules they see: `infra`, `jobbag`) and `user_groups` →
`groups` → `permissions` (`resource` × `read|create|update|delete`, e.g. `infra.projects` + `update`).

- Each screen ("app") has three levelled groups: **Viewer** (read) < **Editor** (read, create, update)
  < **Admin** (all four); higher levels imply lower ones. Plus `core.admin` (user administration) and a
  few standalone groups.
- Groups and permissions are defined **only in `apps/api/src/database/seed.ts`** and written by the
  seed. Users get groups in the Users screen or through an invite.
- Permissions travel inside the access token; a change takes effect at the user's next token refresh
  (≤ 15 min).
- **Admin-only actions use the `delete` action as the Admin marker** (Viewer/Editor never have it):
  Notifications → Purge, Monitoring alert rules, Teams channels and routes.
- **Exceptions to the usual levels:**
  - Any Monitoring user can connect their own Teams chat.
  - On Integrations, an Editor can import but not delete.
- **Full administrator** (for the production seed) = holds every admin group the seed still defines.
  Groups left over from removed screens are ignored.

### Adding a new resource (checklist)
1. Entity in `apps/api/src/<module>/entities/`, a `CrudService` + controller module with
   `@RequirePermission` on every route; register the module in `app.module.ts`.
2. SQL migration `deploy/migrations/YYYY-MM-DD-<name>.sql` — idempotent, additive.
3. `apps/api/src/data/registry.ts` entry (search, export/import, mass edit).
4. `seed.ts` app entry → its Viewer/Editor/Admin groups; on the server run the production seed once
   (adds the groups, gives the new Admin group to full administrators, touches nothing else).
5. `CrudConfig` in `apps/web/src/modules/resources.ts` (or a custom page).
6. QA: add cases to a `qa/*.mjs` suite, including a 403 for a user without the permission.

---

## 9. Configuration

`apps/api/.env` (never committed; template `apps/api/.env.example`). Keys:
`NODE_ENV`, `PORT`, `WEB_ORIGIN`, `WEB_DIST` (optional), `DB_HOST`, `DB_PORT`, `DB_USERNAME`,
`DB_PASSWORD`, `DB_DATABASE`, `JWT_ACCESS_SECRET`, `JWT_ACCESS_TTL`, `JWT_REFRESH_SECRET`,
`JWT_REFRESH_TTL`, `JWT_MFA_SECRET`, `MFA_ENCRYPTION_KEY`, `MFA_ENFORCED`, `MAIL_HOST`, `MAIL_PORT`,
`MAIL_SECURE`, `MAIL_USER`, `MAIL_PASS`, `MAIL_FROM`, and optionally `SENDGRID_API_KEY` (when set,
SendGrid is used first). `MFA_ENCRYPTION_KEY` also encrypts Teams webhook URLs (saving a channel is
refused in production without it). Dev/QA only: `MONITOR_ALLOW_LOOPBACK=true` (ignored in production).
`apps/web/.env`: `VITE_API_URL=/api/v1`.

Generate secrets with `node -e "console.log(require('crypto').randomBytes(48).toString('hex'))"`
(32 bytes hex for `MFA_ENCRYPTION_KEY`). Never put real values in code, docs, chat or commits.

---

## 10. Local development

Verified on WSL2 (Kali, mirrored networking) with Laragon MySQL on Windows, 2026-11-18/24.

```bash
# Node 22 via nvm
nvm install 22.23.4
npm ci                                   # exact lockfile install
cp apps/api/.env.example apps/api/.env   # then set a SCRATCH database + fresh secrets
printf 'VITE_API_URL=/api/v1\n' > apps/web/.env
npm run api:build && npm run web:build
npm --workspace apps/api run seed        # DEV seed: DROPS and rebuilds the schema — scratch DB only
cd apps/api && PORT=3035 node dist/main  # http://127.0.0.1:3035
```
- With WSL mirrored networking, Laragon MySQL is at `DB_HOST=127.0.0.1` (older notes say "Windows host
  IP"; that was the old setup).
- Dev login: `admin@infra-v2.local` / `Admin@123` — **local dev seed only**; production has no default
  admin.
- The dev seed builds all 43 tables; don't run old migrations on a seed-built DB.
- **Dev DB:** `inframatrix_scratch` on Laragon MySQL. Client:
  `/mnt/c/laragon/bin/mysql/mysql-8.4.3-winx64/bin/mysql.exe -h 127.0.0.1 -u root`.
- **One monitoring app per database:** the monitor's scheduler runs inside every app process. Two app
  copies on the same DB (e.g. another session's worktree) both check and alert on the same data, and
  their QA runs collide. Run QA on its own DB (e.g. a dev-seeded `inframatrix_qa`) or stop the other
  copy.
- **Monitoring QA:** start the app with `MONITOR_ALLOW_LOOPBACK=true` so the suites can use local test
  servers (dev only).
- **Copies of the live database** (for rehearsals) are loaded into a separate local DB and **deleted
  after use**. A rehearsal login is temporary and goes with it. Never commit dumps or data from them.
- Typecheck web only: `cd apps/web && npx tsc -b --noEmit`.

### Tests
API suites in `qa/` (plain Node, run against a running app on a scratch DB):
```bash
QA_BASE=http://127.0.0.1:3035/api/v1 node qa/testcase.mjs
```
Suites and last full run (2026-12-04, all passing): testcase 130, notes 34, payment-period 17,
suggest 26, search 49, catalog 66, hop-permissions 41, massedit 54, jobbag-overhaul 23 (this one is
fixed to port 3035), import-json 13, integrations-screen 18, project-statuses 36, monitoring 134,
monitoring-groups 24, guide-check 53. The monitoring suite needs the app started with
`MONITOR_ALLOW_LOOPBACK=true` and takes about 6 minutes. `monitoring-groups` also needs the app started with
`MONITOR_CF_STATUS_URL=http://127.0.0.1:<port>/status.json` and the same port in `QA_CF_STATUS_PORT`
(default 39999); without it the suite crashes. `node qa/monitoring-unit.mjs` (150 checks, no
DB, run after `api:build`) tests the SSRF guard, probes and the Teams sender. `qa/seed-samples.mjs` is **not** a test (it keeps sample data). There are no
automated browser tests; the Jest scaffold in `apps/api` is not used. Lint (read-only):
`npm --workspace apps/web run lint`, `cd apps/api && npx eslint "{src,apps,libs,test}/**/*.ts"`.

---

## 11. Branches and deployment

- **Branches:** one branch per change from `main`, merged by pull request. No stacked PRs.
- **Every release** (DEPLOY.md §7, plus the release's own section): DB backup → `git pull` →
  `npm install` → `web:build` / `api:build` → new migrations → production seed only if the release adds
  resources → `pm2 restart inframatrix --update-env` → health, new log lines only, browser checks.
- **Production seed** (`NODE_ENV=production node dist/database/seed.js`): on an existing DB it never
  touches the schema or any user account; it only upserts permissions/groups. A brand-new empty DB
  needs `SEED_ADMIN_EMAIL` and `SEED_ADMIN_PASSWORD` (12+ chars) on the command line (DEPLOY.md §4).

---

## 12. How changes are made

Assess (need, impact, security, performance) → plan (files, migration, tests, rollback; approved before
any code) → develop in small commits → local QA (both builds, lint with no new findings, `npm audit`,
QA suites green before and after, browser check as admin and as a limited user) → pull request with a
`DEPLOY.md` section when the server needs steps. **Existing working behaviour must not break.**

Rules that always apply: facts from code or real output, never guesses; no secrets or real data in code,
docs or commits; the branding rule; migrations idempotent and additive (destructive only with a backup
and a restore plan); never edit an applied migration.

---

## 13. Excel import tips (learned the hard way)

- Export first and edit that file: it has the exact columns and each row's `importUid`.
- Rows update the record with the same `importUid`; a row without a match is **created**. To make a file
  that can only update, leave out a required column (e.g. the project `name`) — unmatched rows are then
  skipped with an error instead of creating records.
- Empty relation cells (e.g. `pocEmail`) keep the current value; a value that matches nothing fails that
  row with a clear error.
- Users import never sets access and never sends email; give groups in Users, then *Send password setup*.
- The Projects screen imports through the bundle endpoint; it reads the sheet named `Projects` (or the
  first sheet) and an optional `Environments` sheet.
- **JSON columns** (integration values, integration-type fields, server components) are JSON text in the
  sheet and are stored as objects. A cell that isn't valid JSON skips its row.
- **Ambiguous links:** a link value (name, URL, e-mail) that matches **two** records is refused ("matches
  more than one record"). Fix the duplicate first; the import never guesses.
- **Integrations:**
  - Import from **Infra → Integrations**, never from Integration Types (that's a different resource).
  - One-per-environment types (custom-fields types such as Technology Stack, CMS Access) can't be added
    twice. A new row for an environment that already has one is skipped, so a file imported twice is
    harmless.
  - To change existing ones: Export with **Import-compatible**, edit, then Import (rows match by
    importUid).
- **Before giving someone a file to import,** rehearse it through the **same screen button** on a copy of
  live, then delete the copy.

---

## 14. Limitations and known issues (as of 2026-12-04)

**Monitoring**
- **Checks run from one place** (the server). A local network problem is covered by the "is it us?"
  guard, but there is no second location yet yet.
- **DNS and redirect baselines:** a site whose DNS or redirect already differed on its first check
  never alerts for that state. Only a later change alerts. Review the "DNS not our server" tile by hand.
- **Teams depends on Workflows.** A workflow stops if its owner leaves (add a co-owner). Teams allows
  about 100 posts an hour per webhook; the app caps itself at 60 and summarises bursts.
- **"Resolved" messages during quiet hours are not sent later** (first alerts are held and sent).
- **A deleted (soft-deleted) user's personal Teams chat stays** in the channel list until an admin
  removes it. It is never used.
- **The CMS "avoidable" rule is a substring match,** so custom login paths can be flagged together with
  real defaults.
- **The monitor runs inside the app process.** A restart pauses checks for about a minute; the "stalled"
  banner shows if runs stop.

**Performance / data**
- Generic lists load all rows (fine at current volumes; paging exists in the search engine only).
- Missing indexes: notes and reminders by parent, scheduler scans (reminders, payments, vendor-service
  expiry).
- Two notes APIs exist on one table (`/notes` with record rules, `/jobbag/notes` generic).

**Code health**
- Lint baseline: web 25 problems (incl. hooks called after an early return in CrudPage and Users), API
  ~1 340 (mostly formatting in older files; the monitoring module is clean). Rule: no new findings.
- Old migration `2026-10-06-audit-entity-label.sql` is not re-runnable (already applied; leave it).

**Dependencies** (`npm audit`, 2026-12-04, lockfile unchanged from `main`): production packages 2
(`react-router` / `react-router-dom` 7.x: 1 high, 1 moderate; a fix exists via `npm audit fix`, planned as
its own change); full tree 31 (29 moderate, 1 high, 1 critical), the rest in build tools. Target is 0; any
high/critical blocks a release until fixed or formally accepted.

**Functional gaps / backlog**
- Notes phase 2 (note count in lists, "has notes" filter, pinned note) and phase 3 (note + reminder in
  one step); deleting a record leaves its notes and reminders behind.
- Phase 5: saved filters and a "Hostings needing updates" dashboard card.
- **Monitoring, next:**
  - Globalping geo confirmation;
  - domain-expiry warnings;
  - keyword check;
  - per-site accepted status codes;
  - scheduled maintenance windows;
  - dashboard extras (uptime %, charts, Dashboard tiles).
- No automated browser tests; no permission-denied (403) tests for several JobBag resources.
- Hosting expiry has no field yet.

---

## 15. Where to find more

| Need | File |
|---|---|
| Run it quickly | `README.md` |
| Deploy, every release's steps, rollback | `DEPLOY.md` |
| Gotchas and the short map | `CLAUDE.md` |
| QA checklist / scripted tests | `testcase.md`, `qa/*.mjs` |
| Change process | §12 above |
| Server move runbook | `deploy/MIGRATE-TO-NEW-SERVER.md` |
