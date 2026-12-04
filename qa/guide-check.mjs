/**
 * User Guide checks — no app or DB needed:
 *   node qa/guide-check.mjs
 * 1. Contents: every topic in apps/web/src/guide/index.ts exists, every .md file is listed, each has a
 *    "# " title.
 * 2. Links: every guide:section/topic(#heading) link resolves (topic and heading), every "/path" link is a
 *    known app screen, every image exists.
 * 3. Facts: the numbers the guide quotes match the values in the code (a code change that makes the
 *    guide wrong fails here: update the topic in the same release).
 * 4. Safety: the reader (apps/web/src/lib/markdown.tsx) renders "<script>" and javascript: links as text.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import ts from 'typescript';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const GUIDE = path.join(ROOT, 'apps/web/src/guide');
const read = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8');
let pass = 0, fail = 0;
const fails = [];
const check = (label, cond, extra) => {
  if (cond) { pass++; console.log(`  ✅ ${label}`); }
  else { fail++; fails.push(label); console.log(`  ❌ ${label}${extra !== undefined ? '  — ' + JSON.stringify(extra).slice(0, 400) : ''}`); }
};

// ---- 1. contents
console.log('\n— contents');
const index = read('apps/web/src/guide/index.ts');
const sections = [...index.matchAll(/id: '([a-z-]+)',\s*title: '([^']+)',\s*topics: \[([^\]]*)\]/g)].map((m) => ({
  id: m[1], title: m[2], topics: [...m[3].matchAll(/'([a-z0-9-]+)'/g)].map((x) => x[1]),
}));
check(`${sections.length} sections, ${sections.reduce((n, s) => n + s.topics.length, 0)} topics listed`, sections.length >= 4);
const listed = new Set(sections.flatMap((s) => s.topics.map((t) => `${s.id}/${t}`)));
const onDisk = fs.readdirSync(GUIDE, { withFileTypes: true }).filter((d) => d.isDirectory() && d.name !== 'img')
  .flatMap((d) => fs.readdirSync(path.join(GUIDE, d.name)).filter((f) => f.endsWith('.md')).map((f) => `${d.name}/${f.replace(/\.md$/, '')}`));
const missing = [...listed].filter((t) => !onDisk.includes(t));
const unlisted = onDisk.filter((t) => !listed.has(t));
check('every listed topic has its file', !missing.length, missing);
check('every topic file is listed in the contents', !unlisted.length, unlisted);
const text = Object.fromEntries([...listed].filter((t) => onDisk.includes(t)).map((t) => [t, fs.readFileSync(path.join(GUIDE, `${t}.md`), 'utf8')]));
const untitled = Object.entries(text).filter(([, md]) => !/^#\s+\S/m.test(md)).map(([t]) => t);
check('every topic starts with a "# " title', !untitled.length, untitled);

// ---- 2. links and images
console.log('\n— links and images');
const slug = (s) => s.toLowerCase().replace(/[*`[\]]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 60);
const headings = Object.fromEntries(Object.entries(text).map(([t, md]) => [t, new Set([...md.matchAll(/^#{1,3}\s+(.+)$/gm)].map((m) => slug(m[1])))]));
const app = read('apps/web/src/App.tsx');
const resources = read('apps/web/src/modules/resources.ts');
const routes = new Set([
  ...[...app.matchAll(/path="([^":*]+)"/g)].map((m) => '/' + m[1]),
  ...[...resources.matchAll(/module: '(infra|jobbag)', key: '([a-z-]+)'/g)].map((m) => `/${m[1]}/${m[2]}`),
]);
const bad = [];
let links = 0, images = 0;
for (const [t, md] of Object.entries(text)) {
  for (const m of md.matchAll(/(!?)\[[^\]]*\]\(([^)\s]+)\)/g)) {
    const href = m[2];
    if (m[1] === '!') {
      images++;
      if (!fs.existsSync(path.join(GUIDE, href))) bad.push(`${t}: image ${href} missing`);
      continue;
    }
    links++;
    if (href.startsWith('guide:')) {
      const [p, h] = href.slice(6).split('#');
      if (!text[p]) bad.push(`${t}: ${href} (no such topic)`);
      else if (h && !headings[p].has(h)) bad.push(`${t}: ${href} (no such heading)`);
    } else if (href.startsWith('/')) {
      if (![...routes].some((r) => href === r || href.startsWith(r + '?'))) bad.push(`${t}: ${href} (no such screen)`);
    } else if (!/^https:\/\//.test(href)) bad.push(`${t}: ${href} (not guide:, /screen or https://)`);
  }
}
check(`${links} links and ${images} images resolve`, !bad.length, bad);

// "How this works" links on the screens: <GuideLink topic="…"> and `guide: '…'` in resources.ts
const webFiles = (dir) => fs.readdirSync(dir, { withFileTypes: true }).flatMap((d) =>
  d.isDirectory() ? webFiles(path.join(dir, d.name)) : /\.tsx?$/.test(d.name) ? [path.join(dir, d.name)] : []);
const screenLinks = webFiles(path.join(ROOT, 'apps/web/src')).flatMap((f) => {
  const src = fs.readFileSync(f, 'utf8');
  return [...src.matchAll(/topic="([^"]+)"/g), ...src.matchAll(/\bguide: '([^']+)'/g)].map((m) => ({ file: path.relative(ROOT, f), topic: m[1] }));
});
const badScreen = screenLinks.filter(({ topic }) => {
  const [p, h] = topic.split('#');
  return !text[p] || (h && !headings[p].has(h));
}).map(({ file, topic }) => `${file}: ${topic}`);
check(`${screenLinks.length} "How this works" links on the screens open a topic (and heading)`, screenLinks.length > 20 && !badScreen.length, badScreen);

// ---- 3. facts: what the guide says = what the code does
console.log('\n— facts quoted by the guide vs the code');
const svc = read('apps/api/src/infra/monitoring/monitoring.service.ts');
const ent = read('apps/api/src/infra/monitoring/monitor.entities.ts');
const mod = read('apps/api/src/infra/monitoring/monitoring.module.ts');
const del = read('apps/api/src/infra/monitoring/alert-delivery.ts');
const grp = read('apps/api/src/infra/monitoring/grouping.ts');
const probes = read('apps/api/src/infra/monitoring/probes.ts');
const users = read('apps/api/src/users/users.service.ts');
const invites = read('apps/api/src/infra/invites.module.ts');
const seed = read('apps/api/src/database/seed.ts');
const statuses = read('apps/api/src/infra/entities/project-status.entity.ts');
const pay = read('apps/api/src/jobbag/payments.module.ts');
const notif = read('apps/api/src/jobbag/notifications.module.ts');
const search = read('apps/api/src/data/search.ts');
const def = (col) => new RegExp(`name: '${col}'[^)]*default: (\\w+)`).exec(ent)?.[1];
const num = (src, name) => new RegExp(`${name}\\s*=\\s*([\\d_]+)`).exec(src)?.[1]?.replace(/_/g, '');
const g = (t) => text[t] ?? '';
const facts = [
  ['check interval default 5 min', def('interval_min') === '5', /every \*\*5 minutes\*\*/.test(g('monitoring/overview')) && /Check every \| 5 min/.test(g('alerts/alert-rules'))],
  ['failed checks before Down default 3', def('fails_before_alert') === '3', /after \*\*3 failed checks in a row\*\*/.test(g('monitoring/up-down')) && /Down" alert \| 3 \|/.test(g('alerts/alert-rules'))],
  ['retry interval default 1 min', def('retry_interval_min') === '1', /re-checked \*\*every minute\*\*/.test(g('monitoring/overview'))],
  ['timeout default 10 s', def('timeout_sec') === '10', /at most \*\*10 seconds\*\*/.test(g('monitoring/overview'))],
  ['slow multiplier default 3', def('slow_multiplier') === '3', /\*\*3 × the site's normal\*\*/.test(g('monitoring/slow'))],
  ['slow: 3 checks in a row', num(svc, 'const SLOW_CHECKS') === '3', /after \*\*3 slow checks in a row\*\*/.test(g('monitoring/slow'))],
  ['slow: at least 1 second', num(svc, 'const SLOW_FLOOR_MS') === '1000', /at least \*\*1 second\*\*/.test(g('monitoring/slow'))],
  ['slow: 7-day median, 12 checks', /7 \* 86_400_000/.test(svc) && /ms\.length >= 12/.test(svc), /\*\*last 7 days\*\*/.test(g('monitoring/slow')) && /\*\*12\*\* checks/.test(g('monitoring/slow'))],
  ['repeat default 6 h', def('repeat_hours') === '6', /every \*\*6 hours\*\*/.test(g('monitoring/incidents'))],
  ['guard / server / Cloudflare 50 %', def('guard_percent') === '50' && def('server_group_percent') === '50' && def('cdn_group_percent') === '50', (g('monitoring/grouping').match(/\*\*at least 50 %\*\*/g) ?? []).length === 3],
  ['server group: at least 2 down', num(grp, 'export const SERVER_MIN_FAILING') === '2', /\*\*at least 2\*\* of them/.test(g('monitoring/grouping'))],
  ['Cloudflare group: 3 sites on 2 servers', num(grp, 'export const CDN_MIN_FAILING') === '3' && num(grp, 'export const CDN_MIN_SERVERS') === '2', /at least \*\*3\*\*, on \*\*2 or more servers\*\*/.test(g('monitoring/grouping'))],
  ['520–530 = origin', /httpStatus >= 520 && httpStatus <= 530/.test(grp), /\*\*520–530\*\*/.test(g('monitoring/grouping'))],
  ['default SSL days 30, 14, 7, 1', /DEFAULT_SSL_DAYS = \[30, 14, 7, 1\]/.test(svc), /\*\*30, 14, 7 and 1 days\*\*/.test(g('monitoring/ssl'))],
  ['redirects followed: 5', num(probes, 'const MAX_REDIRECTS') === '5', /up to \*\*5 redirects\*\*/.test(g('monitoring/overview'))],
  ['401/403 count as up', /r\.status === 401 \|\| r\.status === 403/.test(probes), /\*\*401 \/ 403\*\*/.test(g('monitoring/overview'))],
  ['pause at most 90 days', num(mod, 'const MAX_PAUSE_DAYS') === '90', /at most 90 days/.test(g('alerts/site-rules'))],
  ['Check now: 1/min per site, 30/h per person', num(mod, 'const SITE_COOLDOWN_MS') === '60000' && num(mod, 'const USER_LIMIT_PER_HOUR') === '30', /once a minute per site,? (and )?30 times an hour per person/.test(g('monitoring/permissions'))],
  ['summary card above 5 alerts', num(del, 'export const SUMMARY_OVER') === '5', /more than 5 alerts at once/.test(g('alerts/teams-channel'))],
  ['channel cap 60 an hour', num(del, 'export const CHANNEL_HOURLY_CAP') === '60', /at most 60 an hour per channel/.test(g('alerts/teams-channel'))],
  ['failing channel: 3 failures, retried every 15 min', num(del, 'export const BACKOFF_AFTER') === '3' && /BACKOFF_MS = 15 \* 60_000/.test(del), /fails 3 times in a row/.test(g('alerts/teams-channel')) && /every 15 minutes/.test(g('alerts/teams-channel'))],
  ['checks kept 90 days', num(svc, 'export const RETENTION_DAYS') === '90', /kept for \*\*90 days\*\*/.test(g('monitoring/incidents'))],
  ['e-mail alerts off by default', /name: 'email_enabled', default: false/.test(ent), /E-mail alerts are \*\*off\*\* by default/.test(g('alerts/email'))],
  ['two-factor grace 15 days', num(users, 'private static readonly MFA_GRACE_DAYS') === '15', /\*\*15 days\*\*/.test(g('start/sign-in'))],
  ['invite / setup links 7 days', (invites.match(/7 \* 24 \* 60 \* 60 \* 1000/g) ?? []).length >= 2, /work for \*\*7 days\*\*/.test(g('start/sign-in'))],
  ['Teams hosts', /'\.logic\.azure\.com'/.test(read('apps/api/src/infra/monitoring/teams.ts')), /logic\.azure\.com/.test(g('alerts/teams-channel'))],
  // ---- part 2: access, Infra, JobBag, lists
  ['access change within 15 min (token 900 s)', /JWT_ACCESS_TTL', '900s'/.test(read('apps/api/src/auth/auth.service.ts')) && /JWT_ACCESS_TTL=900s/.test(read('DEPLOY.md')), /within \*\*15 minutes\*\*/.test(g('access/levels'))],
  ['levels: Viewer read; Editor create+update; Admin all', /permissions: \[p\.read\],/.test(seed) && /permissions: \[p\.read, p\.create, p\.update\]/.test(seed) && /level: 3,\s*permissions: Object\.values\(p\)/.test(seed), /\| \*\*Viewer\*\* \|/.test(g('access/levels')) && /plus \*\*Delete\*\*/.test(g('access/levels'))],
  ['disabled account cannot sign in', /status !== 'Y'\) throw new UnauthorizedException\('Account is disabled'\)/.test(read('apps/api/src/auth/auth.service.ts')), /"Account is disabled"/.test(g('access/people'))],
  ['default statuses: Active + On hold monitored, rest not', /key: 'active',\s*name: 'Active',\s*monitor: true/.test(statuses) && /key: 'on_hold',\s*name: 'On hold',\s*monitor: true/.test(statuses) && ['archived', 'suspended', 'transferred'].every((k) => new RegExp(`key: '${k}',\\s*name: '[^']+',\\s*monitor: false`).test(statuses)), /\*\*Active\*\* and \*\*On hold\*\* are monitored; \*\*Archived\*\*, \*\*Suspended\*\* and \*\*Transferred\*\* are not/.test(g('infra/project-statuses'))],
  ['only live environments are monitored by default', /enabled = String\(m\.type\)\.toLowerCase\(\) === 'live'/.test(svc), /as soon as a \*\*live\*\* environment with a URL is saved, Monitoring starts/.test(g('infra/environments'))],
  ['Mark paid: next due = paid date + 1 cycle, stops at contract end', /const nextDue = this\.advance\(paid,/.test(pay) && /!p\.tenureEnd \|\| nextDue <= p\.tenureEnd/.test(pay), /one cycle after the day it was paid/.test(g('jobbag/payments')) && /nothing is created after \*\*Contract ends\*\*/.test(g('jobbag/payments'))],
  ['payment status never set to overdue automatically', !/status = 'overdue'|status: 'overdue'/.test(pay + notif), /doesn't change to \*\*overdue\*\* by itself/.test(g('jobbag/payments'))],
  ['reminders checked hourly', /EVERY_HOUR[^\n]*\n\s*hourly\(\) \{ return this\.service\.runReminders\(\)/.test(notif), /checked \*\*every hour\*\*/.test(g('jobbag/reminders'))],
  ['reminder repeats: NONE, WEEKLY, MONTHLY, YEARLY', /\['NONE', 'WEEKLY', 'MONTHLY', 'YEARLY'\]/.test(read('apps/web/src/components/ReminderModal.tsx')), /NONE, WEEKLY, MONTHLY or YEARLY/.test(g('jobbag/reminders'))],
  ['expiry / due notices: 30 days, weekly, not e-mailed', (notif.match(/this\.addDays\(now, 30\)/g) ?? []).length === 2 && (notif.match(/this\.addDays\(now, -7\)/g) ?? []).length === 2, /within \*\*30 days\*\*/.test(g('jobbag/vendors')) && /within \*\*30 days\*\*/.test(g('jobbag/payments')) && /not e-mailed/.test(g('jobbag/outbox'))],
  ['notifications kept 90 days', num(notif, 'const RETENTION_DAYS') === '90', /older than \*\*90 days\*\*/.test(g('jobbag/outbox'))],
  ['attachments: 10 MB', /fileSize: 10 \* 1024 \* 1024/.test(read('apps/api/src/uploads/uploads.module.ts')), /\*\*10 MB\*\*/.test(g('jobbag/notes-attachments'))],
  ['mass edit: 500 at once', num(read('apps/api/src/data/mass-edit.ts'), 'export const MAX_IDS') === '500', /At most \*\*500\*\* records/.test(g('lists/mass-edit'))],
  ['filters: group by 3 levels, 10,000 cap', /groupBy: 3/.test(search) && /ids: 10_000/.test(search), /up to 3 levels/.test(g('lists/finding')) && /Over 10,000 matches/.test(g('lists/finding'))],
  ['deletes blocked: vendor, service, client, integration type, status', ['jobbag/vendors.module.ts', 'jobbag/vendor-services.module.ts', 'jobbag/clients.module.ts', 'infra/integration-types.module.ts'].every((f) => /blockedBy\(/.test(read(`apps/api/src/${f}`))) && /blockers/.test(read('apps/api/src/infra/project-statuses.module.ts')) && !/blockedBy\(/.test(read('apps/api/src/infra/servers.module.ts')), /\*\*Server\*\*, \*\*git provider\*\*, \*\*account\*\*: the environments or integrations that used it stay/.test(g('help/cant-delete'))],
];
for (const [label, codeOk, guideOk] of facts) check(`${label}: code ${codeOk ? '✓' : '✗'} · guide ${guideOk ? '✓' : '✗'}`, codeOk && guideOk);

// ---- 4. safety of the reader
console.log('\n— the reader never runs HTML');
// transpile the parser and the component next to each other in a temp folder (no build needed)
const tmpDir = path.join(ROOT, 'qa', '.markdown-check');
const tx = (rel) => ts.transpileModule(read(rel), { compilerOptions: { jsx: ts.JsxEmit.ReactJSX, module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 } }).outputText;
fs.mkdirSync(path.join(tmpDir, 'lib'), { recursive: true });
fs.mkdirSync(path.join(tmpDir, 'components'), { recursive: true });
fs.writeFileSync(path.join(tmpDir, 'lib', 'markdown.mjs'), tx('apps/web/src/lib/markdown.ts'));
fs.writeFileSync(path.join(tmpDir, 'components', 'Markdown.mjs'), tx('apps/web/src/components/Markdown.tsx').replace("'../lib/markdown'", "'../lib/markdown.mjs'"));
const tmp = path.join(tmpDir, 'components', 'Markdown.mjs');
try {
  const md = await import(pathToFileURL(tmp).href);
  const { renderToStaticMarkup } = await import('react-dom/server');
  const { createElement } = await import('react');
  const { MemoryRouter } = await import('react-router-dom');
  const html = renderToStaticMarkup(createElement(MemoryRouter, null, createElement(md.Markdown, {
    text: '# Title <script>alert(1)</script>\n\nA <img src=x onerror=alert(1)> and [bad](javascript:alert(1)) and [ok](guide:start/welcome) and [web](https://example.com).\n\n> **Note:** <b>x</b>',
  })));
  check('"<script>" is shown as text', !/<script/i.test(html) && /&lt;script&gt;/.test(html), html);
  check('an <img onerror> is shown as text', !/<img/i.test(html), html);
  check('a javascript: link is not a link', !/href="javascript/i.test(html) && /bad/.test(html), html);
  check('guide and https links are links (https opens safely)', /href="\/guide\/start\/welcome"/.test(html) && /href="https:\/\/example\.com" target="_blank" rel="noopener noreferrer"/.test(html), html);
  const all = Object.values(text).join('\n');
  check('every topic renders', Object.values(text).every((t) => renderToStaticMarkup(createElement(MemoryRouter, null, createElement(md.Markdown, { text: t }))).length > 50));
  check('no raw HTML tags written in any topic', !/<\/?(script|iframe|img|a|div|span|style)\b/i.test(all));
} finally {
  fs.rmSync(tmpDir, { recursive: true, force: true });
}

console.log(`\n${fail ? '❌' : '✅'} guide-check: ${pass} passed, ${fail} failed`);
if (fails.length) console.log(fails.map((f) => ' - ' + f).join('\n'));
process.exit(fail ? 1 : 0);
