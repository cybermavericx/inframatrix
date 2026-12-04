/**
 * Monitoring outage grouping (server and Cloudflare) — end to end through the real scheduler. Run against
 * a local app on a scratch DB with the loopback test flag and a local Cloudflare-status fake:
 *   cd apps/api && MONITOR_ALLOW_LOOPBACK=true MONITOR_CF_STATUS_URL=http://127.0.0.1:39999/status.json \
 *     PORT=3035 node dist/main
 *   QA_BASE=http://127.0.0.1:3035/api/v1 node qa/monitoring-groups.mjs
 *
 * Starts local test sites, a fake Teams endpoint and the fake status page on 127.0.0.1 (made-up data
 * only) and checks:
 * - a server with 3 of 4 sites failing gives ONE "Server likely down" card (sites listed, "Likely
 *   cause", the site still up), no separate site cards, the neighbours re-checked in the same run;
 * - the status line data and the site badges know the group;
 * - partial recovery: the group resolves and the site that is still down alerts on its own;
 * - 3 Cloudflare sites on 3 servers failing at Cloudflare give ONE "Cloudflare likely down" card quoting
 *   Cloudflare's status, no site cards;
 * - the settings are validated.
 * Restores the alert rules and deletes everything it made. Takes ~5–7 minutes (scheduler minute ticks).
 */
import http from 'http';

const BASE = process.env.QA_BASE || 'http://localhost:3035/api/v1';
const CF_PORT = Number(process.env.QA_CF_STATUS_PORT || 39999);
const ADMIN = { email: 'admin@infra-v2.local', password: 'Admin@123' };
const P = 'QA Test Groups';

let pass = 0, fail = 0;
const fails = [];
const made = { projects: [], servers: [], channels: [], routes: [] };

async function req(token, method, path, body) {
  const headers = { ...(token ? { Authorization: `Bearer ${token}` } : {}), ...(body ? { 'Content-Type': 'application/json' } : {}) };
  const r = await fetch(BASE + path, { method, headers, body: body ? JSON.stringify(body) : undefined });
  let data = null;
  try { data = await r.json(); } catch { /* empty body */ }
  return { status: r.status, data };
}
function check(label, cond, extra) {
  if (cond) { pass++; console.log(`  ✅ ${label}`); }
  else { fail++; fails.push(label); console.log(`  ❌ ${label}${extra !== undefined ? '  — ' + JSON.stringify(extra).slice(0, 500) : ''}`); }
}
async function mk(t, list, path, body) {
  const r = await req(t, 'POST', path, body);
  if (r.status >= 300) throw new Error(`${path}: ${r.status} ${JSON.stringify(r.data)}`);
  if (list) made[list].push(r.data.id);
  return r.data;
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const sites = async (t) => (await req(t, 'GET', '/infra/monitoring/sites')).data;
/** wait up to ~150 s for the scheduler to reach a condition */
async function until(fn, tries = 75) {
  for (let i = 0; i < tries; i++) {
    const v = await fn();
    if (v) return v;
    await sleep(2000);
  }
  return fn();
}
/** make a site due on the next tick: disable + enable (state PENDING, next check now) */
async function due(t, siteId) {
  await req(t, 'PATCH', `/infra/monitoring/sites/${siteId}`, { enabled: false });
  await req(t, 'PATCH', `/infra/monitoring/sites/${siteId}`, { enabled: true });
}

async function run(A) {
  // ---- local test sites: per path, a status code and whether a cf-ray header is sent ----
  const mode = {}; // path → { code, cf }
  const web = http.createServer((q, s) => {
    const m = mode[q.url] ?? { code: 200, cf: false };
    s.writeHead(m.code, m.cf ? { 'cf-ray': '8abc-DXB' } : {});
    s.end();
  });
  await new Promise((r) => web.listen(0, '127.0.0.1', r));
  const url = (p) => `http://127.0.0.1:${web.address().port}${p}`;
  // ---- fake Teams + fake Cloudflare status ----
  const posts = [];
  const teams = http.createServer((q, s) => {
    let body = '';
    q.on('data', (c) => (body += c));
    q.on('end', () => { posts.push(body); s.writeHead(202); s.end(); });
  });
  await new Promise((r) => teams.listen(0, '127.0.0.1', r));
  const cfStatus = http.createServer((q, s) => {
    s.writeHead(200, { 'Content-Type': 'application/json' });
    s.end(JSON.stringify({ status: { indicator: 'minor', description: 'Partial System Outage' } }));
  });
  await new Promise((r) => cfStatus.listen(CF_PORT, '127.0.0.1', r));
  const original = (await req(A, 'GET', '/infra/monitoring/settings')).data;
  try {
    console.log('\n— settings');
    check('the two new rules default to 50 %', original.serverGroupPercent === 50 && original.cdnGroupPercent === 50, original);
    const good = { ...original, sslDays: original.sslDays ?? [30, 14, 7, 1] };
    for (const k of ['id', 'createdAt', 'updatedAt', 'updatedBy', 'channels']) delete good[k];
    check('server rule 150 % is refused (400)', (await req(A, 'PUT', '/infra/monitoring/settings', { ...good, serverGroupPercent: 150 })).status === 400);
    check('Cloudflare rule -1 is refused (400)', (await req(A, 'PUT', '/infra/monitoring/settings', { ...good, cdnGroupPercent: -1 })).status === 400);
    let r = await req(A, 'PUT', '/infra/monitoring/settings', { ...good, failsBeforeAlert: 1, recoveryAlert: true, repeatHours: 0, quietFrom: null, quietTo: null });
    check('alert rules saved for the test (1 failed check = Down)', r.status < 300, r.data);

    const ch = await mk(A, 'channels', '/infra/monitoring/channels', { name: `${P} infra`, webhookUrl: `http://127.0.0.1:${teams.address().port}/infra` });
    await mk(A, 'routes', '/infra/monitoring/routes', { scope: 'all', target: 'channel', targetId: ch.id });

    console.log('\n— a server with 3 of 4 sites failing');
    const server = await mk(A, 'servers', '/infra/servers', { serverName: `${P} Server One`, publicIp: '198.51.100.71' });
    const env = {};
    for (const n of ['a', 'b', 'c', 'd']) {
      const pr = await mk(A, 'projects', '/infra/projects', { name: `${P} site ${n}` });
      env[n] = (await req(A, 'POST', '/infra/environments', { projectId: pr.id, type: 'live', serverId: server.id, url: url(`/${n}`) })).data;
    }
    let all = await until(async () => { const l = await sites(A); const mine = l.filter((x) => ['a', 'b', 'c', 'd'].some((n) => x.environmentId === env[n].id)); return mine.length === 4 && mine.every((x) => x.state === 'UP') && mine; });
    check('all 4 sites Up after the first run', Array.isArray(all) && all.length === 4, all && all.map?.((x) => x.state));
    const siteOf = (l, n) => l.find((x) => x.environmentId === env[n].id);
    await sleep(31_000); // older than the 30 s "fresh" window, so the neighbours are re-checked
    mode['/a'] = mode['/b'] = mode['/c'] = { code: 500, cf: false };
    posts.length = 0;
    all = await sites(A);
    await due(A, siteOf(all, 'a').id); // only site a is due; b, c, d must be re-checked as its neighbours
    const grouped = await until(async () => {
      const l = await sites(A);
      return ['a', 'b', 'c'].every((n) => siteOf(l, n).state === 'DOWN') && l;
    });
    check('a failing → b and c re-checked in the same run and Down too', !!grouped, grouped && ['a', 'b', 'c', 'd'].map((n) => siteOf(grouped, n).state));
    await sleep(3000);
    const sm = (await req(A, 'GET', '/infra/monitoring/summary')).data;
    const g = (sm.groups ?? []).find((x) => x.type === 'SERVER_DOWN' && x.serverName === `${P} Server One`);
    check('status line data: "3 of 4 … likely the server"', !!g && /3 of 4 monitored sites on this server are down/.test(g.detail), sm.groups);
    const l1 = await sites(A);
    check('site badges know the group', ['a', 'b', 'c'].every((n) => siteOf(l1, n).group?.type === 'SERVER_DOWN'), ['a', 'b', 'c'].map((n) => siteOf(l1, n).group));
    const serverCards = posts.filter((p) => /Server likely down/.test(p) && !/Resolved/.test(p));
    const siteCards = posts.filter((p) => /Site down/.test(p));
    check('ONE "Server likely down" card', serverCards.length === 1, posts.map((p) => p.slice(0, 160)));
    check('…listing the 3 sites, the likely cause and the site still up', serverCards.length === 1 && ['/a', '/b', '/c'].every((p) => serverCards[0].includes(url(p))) && /Likely cause/.test(serverCards[0]) && /Still up on this server/.test(serverCards[0]) && serverCards[0].includes(url('/d')));
    check('no separate "Site down" cards', siteCards.length === 0, siteCards.map((p) => p.slice(0, 160)));
    const incs = (await req(A, 'GET', '/infra/monitoring/incidents?open=1')).data.filter((i) => i.type === 'DOWN' && ['/a', '/b', '/c'].some((p) => i.url === url(p)));
    check('the 3 site incidents are recorded, grouped under the server alert', incs.length === 3 && incs.every((i) => i.groupedUnder), incs);

    console.log('\n— partial recovery');
    mode['/b'] = mode['/c'] = { code: 200, cf: false };
    posts.length = 0;
    const rec = await until(async () => {
      const l = await sites(A);
      return siteOf(l, 'b').state === 'UP' && siteOf(l, 'c').state === 'UP' && l;
    });
    check('b and c recover (re-checked at the retry interval)', !!rec);
    await sleep(4000);
    const sm2 = (await req(A, 'GET', '/infra/monitoring/summary')).data;
    check('the server group is closed (1 of 4 is not a server outage)', !(sm2.groups ?? []).some((x) => x.type === 'SERVER_DOWN' && x.serverName === `${P} Server One`), sm2.groups);
    const aInc = (await req(A, 'GET', '/infra/monitoring/incidents?open=1')).data.find((i) => i.type === 'DOWN' && i.url === url('/a'));
    check('site a is still Down and no longer grouped', !!aInc && !aInc.groupedUnder, aInc);
    const ownCard = await until(async () => posts.some((p) => /Site down/.test(p) && p.includes(url('/a'))), 40);
    check('site a now alerts on its own', ownCard, posts.map((p) => p.slice(0, 160)));
    check('"Resolved" for the server alert', posts.some((p) => /Resolved/.test(p) && /Server likely down/.test(p)), posts.map((p) => p.slice(0, 160)));
    mode['/a'] = { code: 200, cf: false };

    console.log('\n— Cloudflare: 3 sites on 3 servers failing at Cloudflare');
    const cfEnv = [];
    for (const n of [1, 2, 3]) {
      const sv = await mk(A, 'servers', '/infra/servers', { serverName: `${P} CF Server ${n}`, publicIp: `198.51.100.${80 + n}` });
      const pr = await mk(A, 'projects', '/infra/projects', { name: `${P} cf ${n}` });
      mode[`/cf${n}`] = { code: 200, cf: true };
      cfEnv.push((await req(A, 'POST', '/infra/environments', { projectId: pr.id, type: 'live', serverId: sv.id, url: url(`/cf${n}`) })).data);
    }
    const upCf = await until(async () => { const l = await sites(A); const m = cfEnv.map((e) => l.find((x) => x.environmentId === e.id)); return m.every((x) => x?.state === 'UP') && m; });
    check('the 3 Cloudflare sites are Up (cf-ray seen)', !!upCf);
    for (const n of [1, 2, 3]) mode[`/cf${n}`] = { code: 502, cf: true };
    posts.length = 0;
    for (const x of upCf) await due(A, x.id);
    const cfDown = await until(async () => {
      const sm3 = (await req(A, 'GET', '/infra/monitoring/summary')).data;
      return (sm3.groups ?? []).find((x) => x.type === 'CDN_DOWN');
    });
    check('"Cloudflare likely down" group opens', !!cfDown && /3 of 3 Cloudflare sites failing across 3 servers/.test(cfDown.detail), cfDown);
    check('…quoting Cloudflare\'s own status', !!cfDown && /Cloudflare reports: Partial System Outage \(minor\)/.test(cfDown.detail), cfDown?.detail);
    await sleep(3000);
    const cfCards = posts.filter((p) => /Cloudflare likely down/.test(p));
    check('ONE "Cloudflare likely down" card listing the 3 sites', cfCards.length === 1 && [1, 2, 3].every((n) => cfCards[0].includes(url(`/cf${n}`))), posts.map((p) => p.slice(0, 160)));
    check('no separate site or server cards', !posts.some((p) => /Site down|Server likely down/.test(p)), posts.map((p) => p.slice(0, 160)));
    const l3 = await sites(A);
    check('site badges say Cloudflare', cfEnv.every((e) => l3.find((x) => x.environmentId === e.id)?.group?.type === 'CDN_DOWN'));
    for (const n of [1, 2, 3]) mode[`/cf${n}`] = { code: 200, cf: true };
    const cfBack = await until(async () => {
      const sm4 = (await req(A, 'GET', '/infra/monitoring/summary')).data;
      return !(sm4.groups ?? []).some((x) => x.type === 'CDN_DOWN');
    });
    check('Cloudflare group closes when the sites recover', cfBack);
  } finally {
    const restore = { ...original };
    for (const k of ['id', 'createdAt', 'updatedAt', 'updatedBy', 'channels']) delete restore[k];
    await req(A, 'PUT', '/infra/monitoring/settings', { ...restore, sslDays: restore.sslDays ?? [30, 14, 7, 1] });
    web.close(); teams.close(); cfStatus.close();
  }
}

async function cleanup(A) {
  for (const id of made.routes) await req(A, 'DELETE', `/infra/monitoring/routes/${id}`);
  for (const id of made.channels) await req(A, 'DELETE', `/infra/monitoring/channels/${id}`);
  for (const id of made.projects) await req(A, 'DELETE', `/infra/projects/${id}`);
  for (const id of made.servers) await req(A, 'DELETE', `/infra/servers/${id}`);
}

const A = (await req(null, 'POST', '/auth/login', ADMIN)).data.accessToken;
try {
  await run(A);
} catch (e) {
  fail++; fails.push(`crashed: ${e.message}`); console.log('  ❌ crashed:', e);
} finally {
  await cleanup(A);
}
console.log(`\n${fail ? '❌' : '✅'} monitoring-groups: ${pass} passed, ${fail} failed`);
if (fails.length) console.log(fails.map((f) => ' - ' + f).join('\n'));
process.exit(fail ? 1 : 0);
