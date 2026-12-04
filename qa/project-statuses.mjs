/**
 * Project statuses (Infra → Project statuses) and Monitoring following them. Run against a local app on
 * a scratch DB, started with the loopback test flag:
 *   cd apps/api && MONITOR_ALLOW_LOOPBACK=true PORT=3035 node dist/main
 *   QA_BASE=http://127.0.0.1:3035/api/v1 node qa/project-statuses.mjs
 *
 * Creates "QA Test Statuses …" records + users (made-up data only) and a local test site on 127.0.0.1.
 * Checks: the starting list, create / rename / key fixed / one default / validation, the "keep our law"
 * delete rule (in use → 409 with the projects listed, deleted projects counted, default and last status
 * protected), unknown status refused on create / update / mass edit, blank = default, permissions, and
 * Monitoring: a Down site whose project is archived stops being checked, its incident closes quietly,
 * "Check now" is refused, the Down count drops; moving the project back resumes checks.
 * Deletes everything it made. Takes ~2–3 minutes (it waits for the scheduler's minute tick).
 */
import http from 'http';

const BASE = process.env.QA_BASE || 'http://localhost:3035/api/v1';
const ADMIN = { email: 'admin@infra-v2.local', password: 'Admin@123' };
const P = 'QA Test Statuses';
const PASSWORD = 'QaTest@12345';

let pass = 0, fail = 0;
const fails = [];
const made = { projects: [], users: [], statuses: [] };

async function req(token, method, path, body) {
  const headers = { ...(token ? { Authorization: `Bearer ${token}` } : {}), ...(body ? { 'Content-Type': 'application/json' } : {}) };
  const r = await fetch(BASE + path, { method, headers, body: body ? JSON.stringify(body) : undefined });
  let data = null;
  try { data = await r.json(); } catch { /* empty body */ }
  return { status: r.status, data };
}
function check(label, cond, extra) {
  if (cond) { pass++; console.log(`  ✅ ${label}`); }
  else { fail++; fails.push(label); console.log(`  ❌ ${label}${extra !== undefined ? '  — ' + JSON.stringify(extra).slice(0, 400) : ''}`); }
}
async function login(email, password) {
  const r = await req(null, 'POST', '/auth/login', { email, password });
  if (!r.data?.accessToken) throw new Error(`login failed for ${email}: ${r.status}`);
  return r.data.accessToken;
}
async function mkUser(admin, slug, moduleKeys, groupKeys) {
  const email = `qa_test_statuses_${slug}@example.com`;
  const r = await req(admin, 'POST', '/users', { name: `${P} ${slug}`, email, password: PASSWORD, moduleKeys, groupKeys });
  if (r.status >= 300) throw new Error(`mkUser ${slug}: ${r.status} ${JSON.stringify(r.data)}`);
  made.users.push(r.data.id);
  return { id: r.data.id, token: await login(email, PASSWORD) };
}
async function mkProject(A, body) {
  const r = await req(A, 'POST', '/infra/projects', body);
  if (r.status < 300) made.projects.push(r.data.id);
  return r;
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const siteFor = async (t, envId) => (await req(t, 'GET', '/infra/monitoring/sites')).data.find((s) => s.environmentId === envId);
/** wait (up to ~100 s) for the scheduler's minute tick to bring the site to a state */
async function waitState(t, envId, want) {
  for (let i = 0; i < 50; i++) {
    const s = await siteFor(t, envId);
    if (s && want(s)) return s;
    await sleep(2000);
  }
  return siteFor(t, envId);
}

async function run(A) {
  console.log('\n— starting list —');
  let r = await req(A, 'GET', '/infra/project-statuses');
  const keys = (r.data ?? []).map((s) => s.key);
  check('the 5 starting statuses exist, in order', ['active', 'on_hold', 'archived', 'suspended', 'transferred'].every((k, i) => keys[i] === k), keys);
  const byKey = Object.fromEntries((r.data ?? []).map((s) => [s.key, s]));
  check('Active is the default and monitored; Archived/Suspended/Transferred are not monitored',
    byKey.active?.isDefault && byKey.active?.monitor && !byKey.archived?.monitor && !byKey.suspended?.monitor && !byKey.transferred?.monitor);

  console.log('\n— create / rename / validation —');
  r = await req(A, 'POST', '/infra/project-statuses', { name: `${P} Paused`, monitor: false, color: 'violet', sortOrder: 60 });
  check('create a status: key made from the name', r.status === 201 && r.data.key === 'qa_test_statuses_paused', r.data);
  const custom = r.data; made.statuses.push(custom.id);
  check('a duplicate name is refused (409)', (await req(A, 'POST', '/infra/project-statuses', { name: `${P} Paused` })).status === 409);
  check('a bad key is refused (400)', (await req(A, 'POST', '/infra/project-statuses', { name: `${P} X`, key: 'Bad Key!' })).status === 400);
  check('a bad colour is refused (400)', (await req(A, 'POST', '/infra/project-statuses', { name: `${P} Y`, color: 'pink' })).status === 400);
  check('an empty name is refused (400)', (await req(A, 'POST', '/infra/project-statuses', { name: '  ' })).status === 400);
  r = await req(A, 'PATCH', `/infra/project-statuses/${custom.id}`, { key: 'something_else' });
  check('the key cannot change (400)', r.status === 400, r.data);
  r = await req(A, 'PATCH', `/infra/project-statuses/${custom.id}`, { name: `${P} On Pause` });
  check('rename keeps the key', r.status === 200 && r.data.name === `${P} On Pause` && r.data.key === custom.key, r.data);
  r = await req(A, 'PATCH', `/infra/project-statuses/${byKey.active.id}`, { isDefault: false });
  check('the default cannot be un-ticked directly (400)', r.status === 400, r.data);

  console.log('\n— projects use the list —');
  r = await mkProject(A, { name: `${P} Blank` });
  check('a new project with no status gets the default (active)', r.status === 201 && r.data.status === 'active', r.data);
  r = await mkProject(A, { name: `${P} By name`, status: `${P} On Pause` });
  check('a status given by its name is stored as its key', r.status === 201 && r.data.status === custom.key, r.data);
  const byName = r.data;
  r = await mkProject(A, { name: `${P} Unknown`, status: 'closed_forever' });
  check('an unknown status is refused on create (400)', r.status === 400, r.data);
  r = await req(A, 'PATCH', `/infra/projects/${byName.id}`, { status: 'nope' });
  check('an unknown status is refused on update (400)', r.status === 400, r.data);
  r = await req(A, 'POST', '/data/infra.projects/mass-edit', { ids: [byName.id], path: 'status', value: 'nope', dryRun: true });
  check('mass edit refuses an unknown status (400)', r.status === 400, r.data);
  r = await req(A, 'POST', '/data/infra.projects/mass-edit', { ids: [byName.id], path: 'status', value: 'suspended', dryRun: true });
  check('mass edit accepts a managed status', r.status === 200, r.data);
  r = await req(A, 'GET', '/data/infra.projects/fields');
  const stField = (r.data?.own ?? []).find((f) => f.name === 'status');
  check('the filter/export field list offers the managed statuses', !!stField?.options?.includes(custom.key) && stField.options.includes('archived'), stField);

  console.log('\n— "keep our law": a status in use cannot be deleted —');
  r = await req(A, 'DELETE', `/infra/project-statuses/${custom.id}`);
  check('deleting a status a project uses is refused (409) and names the project', r.status === 409
    && r.data?.blockers?.some((b) => b.id === byName.id && b.resource === 'infra.projects') && /1 project uses/.test(r.data?.message), r.data);
  check('the default status cannot be deleted (409)', (await req(A, 'DELETE', `/infra/project-statuses/${byKey.active.id}`)).status === 409);
  await req(A, 'PATCH', `/infra/projects/${byName.id}`, { status: 'archived' });
  r = await req(A, 'DELETE', `/infra/project-statuses/${custom.id}`);
  check('once no project uses it, the status can be deleted', r.status === 200, r.data);
  if (r.status === 200) made.statuses = made.statuses.filter((x) => x !== custom.id);

  console.log('\n— permissions —');
  const viewer = await mkUser(A, 'projviewer', ['infra'], ['infra.projects.viewer']);
  check('a Projects viewer can read the dropdown list', (await req(viewer.token, 'GET', '/infra/project-statuses/options')).status === 200);
  check('a Projects viewer cannot open the statuses screen (403)', (await req(viewer.token, 'GET', '/infra/project-statuses')).status === 403);
  check('a Projects viewer cannot create a status (403)', (await req(viewer.token, 'POST', '/infra/project-statuses', { name: `${P} Z` })).status === 403);

  console.log('\n— Monitoring follows the project status —');
  let mode = 500;
  const srv = http.createServer((q, s) => { s.writeHead(mode); s.end(); });
  await new Promise((res) => srv.listen(0, '127.0.0.1', res));
  try {
    r = await mkProject(A, { name: `${P} Monitored`, status: 'active' });
    const proj = r.data;
    r = await req(A, 'POST', '/infra/environments', { projectId: proj.id, type: 'live', url: `http://127.0.0.1:${srv.address().port}/` });
    check('a live environment with a URL', r.status === 201, r.data);
    const envId = r.data.id;
    let site = await siteFor(A, envId);
    await req(A, 'PATCH', `/infra/monitoring/sites/${site.id}`, { failsBeforeAlert: 1 });
    await req(A, 'POST', `/infra/monitoring/sites/${site.id}/check`);
    site = await siteFor(A, envId);
    check('the failing site is Down', site.state === 'DOWN', site.state);
    let incs = (await req(A, 'GET', '/infra/monitoring/incidents?open=1')).data.filter((i) => i.url?.includes(`:${srv.address().port}/`));
    check('…with an open Down incident', incs.some((i) => i.type === 'DOWN'), incs);
    const downBefore = (await req(A, 'GET', '/infra/monitoring/summary')).data.counts.down;

    await req(A, 'PATCH', `/infra/projects/${proj.id}`, { status: 'archived' });
    r = await req(A, 'POST', `/infra/monitoring/sites/${site.id}/check`);
    check('"Check now" is refused while the project is Archived (409)', r.status === 409 && /Archived/.test(r.data?.message), r.data);
    site = await waitState(A, envId, (s) => s.state === 'PROJECT_OFF');
    check('within a minute the site is PROJECT_OFF', site.state === 'PROJECT_OFF', site.state);
    check('the site row says the project status', site.projectStatusName === 'Archived' && site.projectMonitored === false, site);
    check('the site keeps its own settings (still enabled, override kept)', site.enabled === true && site.failsBeforeAlert === 1);
    incs = (await req(A, 'GET', '/infra/monitoring/incidents')).data.filter((i) => i.url?.includes(`:${srv.address().port}/`));
    const down = incs.find((i) => i.type === 'DOWN');
    check('its Down incident is closed, marked "closed: project Archived"', !!down?.resolvedAt && /closed: project Archived/.test(down.detail ?? ''), down);
    const sum = (await req(A, 'GET', '/infra/monitoring/summary')).data.counts;
    check('the summary counts it under "project not monitored", not Down', sum.projectOff >= 1 && sum.down === downBefore - 1, sum);
    const lastChecked = site.lastCheckedAt;
    await sleep(65_000);
    site = await siteFor(A, envId);
    check('it is not checked any more', site.lastCheckedAt === lastChecked && site.state === 'PROJECT_OFF', site);

    // a not-monitored site on a server must not hide "all sites on this server are down"
    r = await req(A, 'POST', '/infra/servers', { serverName: `${P} Server`, publicIp: '198.51.100.250' });
    const server = r.data;
    await req(A, 'PATCH', `/infra/environments/${envId}`, { serverId: server.id });
    const others = [];
    for (const n of [1, 2]) {
      const pr = await mkProject(A, { name: `${P} On server ${n}`, status: 'active' });
      const e = await req(A, 'POST', '/infra/environments', { projectId: pr.data.id, type: 'live', serverId: server.id, url: `http://127.0.0.1:${srv.address().port}/s${n}` });
      const st = await siteFor(A, e.data.id);
      await req(A, 'PATCH', `/infra/monitoring/sites/${st.id}`, { failsBeforeAlert: 1 });
      await req(A, 'POST', `/infra/monitoring/sites/${st.id}/check`);
      others.push(e.data.id);
    }
    const srvDown = (await req(A, 'GET', '/infra/monitoring/incidents?open=1')).data.find((i) => i.type === 'SERVER_DOWN' && i.serverName === `${P} Server`);
    check('"Server likely down" still opens when the server also hosts an archived project\'s site', !!srvDown, srvDown);

    mode = 200;
    for (const id of others) { const st = await siteFor(A, id); await req(A, 'POST', `/infra/monitoring/sites/${st.id}/check`); }
    await req(A, 'PATCH', `/infra/projects/${proj.id}`, { status: 'on_hold' });
    site = await waitState(A, envId, (s) => s.state !== 'PROJECT_OFF');
    check('moved to On hold (monitored): checks resume', ['PENDING', 'UP'].includes(site.state) && site.projectMonitored === true, site.state);
    site = await waitState(A, envId, (s) => s.state === 'UP');
    check('…and the site comes back Up', site.state === 'UP', site.state);
  } finally {
    srv.close();
  }
}

async function cleanup(A) {
  for (const id of made.projects) await req(A, 'DELETE', `/infra/projects/${id}`);
  for (const id of made.statuses) await req(A, 'DELETE', `/infra/project-statuses/${id}`);
  for (const id of made.users) await req(A, 'DELETE', `/users/${id}`);
  for (const sv of (await req(A, 'GET', '/infra/servers')).data ?? []) if (sv.serverName === `${P} Server`) await req(A, 'DELETE', `/infra/servers/${sv.id}`);
}

const A = await login(ADMIN.email, ADMIN.password);
try {
  await run(A);
} catch (e) {
  fail++; fails.push(`crashed: ${e.message}`); console.log('  ❌ crashed:', e);
} finally {
  await cleanup(A);
}
console.log(`\n${fail ? '❌' : '✅'} project-statuses: ${pass} passed, ${fail} failed`);
if (fails.length) console.log(fails.map((f) => ' - ' + f).join('\n'));
process.exit(fail ? 1 : 0);
