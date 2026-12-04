/**
 * Site monitoring API — run against a local app on a scratch DB, started with the loopback test flag:
 *   cd apps/api && MONITOR_ALLOW_LOOPBACK=true PORT=3035 node dist/main
 *   QA_BASE=http://127.0.0.1:3035/api/v1 node qa/monitoring.mjs
 *
 * Starts a local test site and a local fake Teams endpoint on 127.0.0.1 and creates "QA Test
 * Monitoring …" records + users (made-up data only). Checks: site rows (live on, staging off), rule and
 * override validation, retry interval, Teams channels (write-only webhook, host allow-list, test
 * message, Activity log without the URL), routes (validation, all / server / project / POC, no
 * duplicate posts), down → alert cards → failed channel retried on its own → acknowledge → recovery
 * "Resolved" cards, alerts held while no route is on, e-mail switch, URL edits, skipped SSRF targets,
 * pause/disable, permissions. Restores the alert rules and deletes everything it made.
 * Takes ~6 minutes: "Check now" is limited to once a minute per site, so the down/up steps wait.
 */
import http from 'http';

const BASE = process.env.QA_BASE || 'http://localhost:3035/api/v1';
const ADMIN = { email: 'admin@infra-v2.local', password: 'Admin@123' };
const P = 'QA Test Monitoring';
const PASSWORD = 'QaTest@12345';
const WAIT = 61_000;

let pass = 0, fail = 0;
const fails = [];
const made = { projects: [], users: [], servers: [], channels: [], routes: [], ownChats: [] };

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
async function mk(t, list, path, body) {
  const r = await req(t, 'POST', path, body);
  if (r.status >= 300) throw new Error(`${path}: ${r.status} ${JSON.stringify(r.data)}`);
  if (list) made[list].push(r.data.id);
  return r.data;
}
async function mkUser(admin, slug, moduleKeys, groupKeys) {
  const email = `qa_test_monitoring_${slug}@example.com`;
  const r = await req(admin, 'POST', '/users', { name: `${P} ${slug}`, email, password: PASSWORD, moduleKeys, groupKeys });
  if (r.status >= 300) throw new Error(`mkUser ${slug}: ${r.status} ${JSON.stringify(r.data)}`);
  made.users.push(r.data.id);
  return { id: r.data.id, email, token: await login(email, PASSWORD) };
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const siteFor = async (t, envId) => (await req(t, 'GET', '/infra/monitoring/sites')).data.find((s) => s.environmentId === envId);

async function run(A) {
  // ---- local test site + local fake Teams endpoint (made-up) ----
  let mode = 200;
  const srv = http.createServer((q, s) => { s.writeHead(mode); s.end(); });
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  const port = srv.address().port;
  const posts = []; // { path, body }
  let brokenOk = false;
  const teams = http.createServer((q, s) => {
    let body = '';
    q.on('data', (c) => (body += c));
    q.on('end', () => {
      posts.push({ path: q.url, body });
      if (q.url === '/broken' && !brokenOk) { s.writeHead(500); return s.end('workflow is off'); }
      s.writeHead(202); s.end();
    });
  });
  await new Promise((r) => teams.listen(0, '127.0.0.1', r));
  const hook = (p) => `http://127.0.0.1:${teams.address().port}${p}`;
  const postsTo = (p, re) => posts.filter((x) => x.path === p && (!re || re.test(x.body)));
  const original = (await req(A, 'GET', '/infra/monitoring/settings')).data;
  try {
    const poc = await mkUser(A, 'poc', ['infra'], ['infra.monitoring.viewer']);
    made.ownChats.push(poc.token);
    const server = await mk(A, 'servers', '/infra/servers', { serverName: `${P} Server` });
    const pr = await mk(A, 'projects', '/infra/projects', { name: `${P} Project`, status: 'active', pocUserId: poc.id });
    const live = await mk(A, null, '/infra/environments', { projectId: pr.id, type: 'live', url: `http://127.0.0.1:${port}/`, serverId: server.id });
    const stg = await mk(A, null, '/infra/environments', { projectId: pr.id, type: 'staging', url: `http://127.0.0.1:${port}/staging` });
    const meta = await mk(A, null, '/infra/environments', { projectId: pr.id, type: 'live', url: 'http://169.254.169.254/latest/meta-data/' });
    const js = await mk(A, null, '/infra/environments', { projectId: pr.id, type: 'live', url: 'javascript:alert(1)' });

    console.log('\n— site rows');
    let s = await siteFor(A, live.id);
    check('live environment gets a monitored site', s && s.enabled === true, s);
    const st = await siteFor(A, stg.id);
    check('staging environment starts not monitored', st && st.enabled === false && st.state === 'DISABLED', st);
    check('site list carries project and server', s?.projectName === `${P} Project` && s?.serverName === `${P} Server`, s);

    console.log('\n— alert rules: validation (admin)');
    const good = { ...original, sslDays: [30, 14, 7, 1], failsBeforeAlert: 3, retryIntervalMin: 1, emailEnabled: false, recoveryAlert: true, quietFrom: null, quietTo: null };
    for (const k of ['id', 'createdAt', 'updatedAt', 'updatedBy']) delete good[k];
    for (const [label, patch] of [
      ['interval 3 min rejected', { intervalMin: 3 }], ['0 failures rejected', { failsBeforeAlert: 0 }], ['11 failures rejected', { failsBeforeAlert: 11 }],
      ['retry interval 3 min rejected', { retryIntervalMin: 3 }], ['timeout 60 s rejected', { timeoutSec: 60 }], ['SSL day 200 rejected', { sslDays: [200] }],
      ['empty SSL days rejected', { sslDays: [] }], ['guard 5 % rejected', { guardPercent: 5 }], ['quiet 25:00 rejected', { quietFrom: '25:00', quietTo: '06:00' }],
      ['only quiet start rejected', { quietFrom: '22:00', quietTo: null }], ['old extraEmails field rejected', { extraEmails: 'a@example.com' }],
      ['unknown field rejected', { hacker: true }], ['string number rejected', { failsBeforeAlert: 'abc' }], ['e-mail switch must be boolean', { emailEnabled: 'yes' }],
    ]) {
      const r = await req(A, 'PUT', '/infra/monitoring/settings', { ...good, ...patch });
      check(label, r.status === 400, r);
    }
    // retry 15 min: longer than the test, so the scheduler never re-checks a failing test site on its own
    const rules = { ...good, failsBeforeAlert: 2, intervalMin: 60, retryIntervalMin: 15 };
    let r = await req(A, 'PUT', '/infra/monitoring/settings', rules);
    check('valid rules saved', r.status === 200 && r.data.failsBeforeAlert === 2 && r.data.retryIntervalMin === 15 && r.data.emailEnabled === false, r);
    const log = await req(A, 'GET', '/audit?entityType=monitor_settings&entityId=1');
    check('rule change in the Activity log', log.status === 200 && log.data.some((x) => x.field === 'failsBeforeAlert'), log.data?.slice?.(0, 3));

    console.log('\n— site overrides: validation');
    for (const [label, patch] of [
      ['override interval 7 rejected', { intervalMin: 7 }], ['override failures 0 rejected', { failsBeforeAlert: 0 }],
      ['override retry 4 rejected', { retryIntervalMin: 4 }],
      ['pause > 90 days rejected', { pausedUntil: new Date(Date.now() + 100 * 86_400_000).toISOString() }],
      ['pause not a date rejected', { pausedUntil: 'tomorrow' }], ['unknown override rejected', { state: 'UP' }],
      ['old recipients override rejected', { recipientGroupIds: [1] }],
    ]) {
      r = await req(A, 'PATCH', `/infra/monitoring/sites/${s.id}`, patch);
      check(label, r.status === 400, r);
    }

    console.log('\n— Teams channels (admin)');
    for (const [label, url] of [
      ['non-Microsoft webhook refused', 'https://hooks.example.com/x'],
      ['look-alike host refused', 'https://logic.azure.com.evil.example/x'],
      ['metadata address refused', 'http://169.254.169.254/x'],
      ['plain http to a real host refused', 'http://prod-1.westeurope.logic.azure.com/x'],
    ]) {
      r = await req(A, 'POST', '/infra/monitoring/channels', { name: `${P} bad`, webhookUrl: url });
      check(label, r.status === 400, r);
    }
    r = await req(A, 'POST', '/infra/monitoring/channels', { name: `${P} infra`, webhookUrl: hook('/infra'), extra: 1 });
    check('unknown channel field rejected', r.status === 400, r);
    const chInfra = await mk(A, 'channels', '/infra/monitoring/channels', { name: `${P} infra`, webhookUrl: hook('/infra') });
    const chServer = await mk(A, 'channels', '/infra/monitoring/channels', { name: `${P} server team`, webhookUrl: hook('/server-team') });
    const chBroken = await mk(A, 'channels', '/infra/monitoring/channels', { name: `${P} broken`, webhookUrl: hook('/broken') });
    check('channel saved without returning the webhook', !JSON.stringify(chInfra).includes('127.0.0.1') && !('webhookEnc' in chInfra) && /^[0-9a-f]{6}$/.test(chInfra.hint), chInfra);
    const listed = await req(A, 'GET', '/infra/monitoring/channels');
    check('channel list never contains a webhook URL', listed.status === 200 && !JSON.stringify(listed.data).includes('127.0.0.1'), listed.data);
    r = await req(A, 'POST', `/infra/monitoring/channels/${chInfra.id}/test`);
    check('send test → delivered', r.status === 201 && r.data.ok === true, r);
    check('test card arrived at the fake Teams endpoint', postsTo('/infra', /Test message from InfraMatrix/).length === 1 && JSON.parse(postsTo('/infra')[0].body).attachments[0].contentType === 'application/vnd.microsoft.card.adaptive');
    r = await req(A, 'POST', `/infra/monitoring/channels/${chBroken.id}/test`);
    check('send test to a failing webhook → reported', r.status === 201 && r.data.ok === false && /HTTP 500/.test(r.data.error ?? ''), r);
    const clog = await req(A, 'GET', `/audit?entityType=monitor_channel&entityId=${chInfra.id}`);
    check('channel in the Activity log, without the URL', clog.status === 200 && clog.data.length > 0 && !JSON.stringify(clog.data).includes('127.0.0.1'), clog.data);
    r = await req(A, 'PATCH', `/infra/monitoring/channels/${chServer.id}`, { webhookUrl: 'https://evil.example/x' });
    check('replacing with a bad webhook refused', r.status === 400, r);

    console.log('\n— my Teams chat (any Monitoring user)');
    r = await req(poc.token, 'PUT', '/infra/monitoring/my-channel', { webhookUrl: hook('/poc-chat') });
    check('POC connects their own Teams chat', r.status === 200 && r.data.ownerUserId === poc.id && !JSON.stringify(r.data).includes('127.0.0.1'), r);
    r = await req(poc.token, 'POST', '/infra/monitoring/my-channel/test');
    check('POC can test their own chat', r.status === 201 && r.data.ok === true, r);
    r = await req(poc.token, 'PUT', '/infra/monitoring/my-channel', { webhookUrl: 'https://hooks.example.com/x' });
    check('own chat: non-Microsoft webhook refused', r.status === 400, r);

    console.log('\n— routes: validation');
    for (const [label, body] of [
      ['"All sites" with a scope id rejected', { scope: 'all', scopeId: 1, target: 'channel', targetId: chInfra.id }],
      ['server route without a server rejected', { scope: 'server', target: 'channel', targetId: chInfra.id }],
      ['missing server rejected', { scope: 'server', scopeId: 99999999, target: 'channel', targetId: chInfra.id }],
      ['POC scope to a channel rejected', { scope: 'poc', target: 'channel', targetId: chInfra.id }],
      ['POC target on a server scope rejected', { scope: 'server', scopeId: server.id, target: 'poc' }],
      ['missing channel rejected', { scope: 'all', target: 'channel', targetId: 99999999 }],
      ['personal chat as a channel target rejected', { scope: 'all', target: 'channel', targetId: (await req(poc.token, 'GET', '/infra/monitoring/my-channel')).data.id }],
      ['unknown scope rejected', { scope: 'everything', target: 'channel', targetId: chInfra.id }],
      ['unknown route field rejected', { scope: 'all', target: 'channel', targetId: chInfra.id, sql: 1 }],
    ]) {
      r = await req(A, 'POST', '/infra/monitoring/routes', body);
      check(label, r.status === 400, r);
    }
    const rAll = await mk(A, 'routes', '/infra/monitoring/routes', { scope: 'all', target: 'channel', targetId: chInfra.id });
    check('route "All sites → infra" labelled', rAll.scopeLabel === 'All sites' && rAll.targetLabel === `${P} infra` && rAll.how === 'Teams', rAll);
    r = await req(A, 'POST', '/infra/monitoring/routes', { scope: 'all', target: 'channel', targetId: chInfra.id });
    check('duplicate route rejected', r.status === 400, r);
    const rSrv = await mk(A, 'routes', '/infra/monitoring/routes', { scope: 'server', scopeId: server.id, target: 'channel', targetId: chServer.id });
    check('server route labelled with the server', rSrv.scopeLabel === `Server: ${P} Server`, rSrv);
    const rPoc = await mk(A, 'routes', '/infra/monitoring/routes', { scope: 'poc', target: 'poc', outagesOnly: true });
    check('POC route created (outages only)', rPoc.scopeLabel === "Each project's POC" && rPoc.outagesOnly === true, rPoc);
    // same project also routed to the infra channel: it must still get each alert once
    const rDup = await mk(A, 'routes', '/infra/monitoring/routes', { scope: 'project', scopeId: pr.id, target: 'channel', targetId: chInfra.id });
    const rBroken = await mk(A, 'routes', '/infra/monitoring/routes', { scope: 'project', scopeId: pr.id, target: 'channel', targetId: chBroken.id });
    const rlog = await req(A, 'GET', `/audit?entityType=monitor_route&entityId=${rAll.id}`);
    check('route creation in the Activity log', rlog.status === 200 && rlog.data.some((x) => x.action === 'created'), rlog.data);

    console.log('\n— check now → up, retry interval, down → Teams alerts, retry of a failed channel, recovery');
    r = await req(A, 'POST', `/infra/monitoring/sites/${s.id}/check`);
    check('check now runs', r.status === 201 && r.data.queued === false, r);
    s = await siteFor(A, live.id);
    check('site UP with response time', s.state === 'UP' && s.httpStatus === 200 && s.responseMs !== null, s);
    const gap = (x) => Math.round((new Date(x.nextCheckAt) - new Date(x.lastCheckedAt)) / 60_000);
    check('while up, next check after the normal interval (60 min)', gap(s) === 60, gap(s));
    r = await req(A, 'POST', `/infra/monitoring/sites/${s.id}/check`);
    check('second check within a minute → 429', r.status === 429, r);

    mode = 503;
    await sleep(WAIT);
    await req(A, 'POST', `/infra/monitoring/sites/${s.id}/check`);
    s = await siteFor(A, live.id);
    check('1 failure (rule = 2): still not DOWN', s.state === 'UP' && s.consecutiveFails === 1, s);
    check('while failing, next check after the retry interval (15 min)', gap(s) === 15, gap(s));
    await sleep(WAIT);
    await req(A, 'POST', `/infra/monitoring/sites/${s.id}/check`);
    s = await siteFor(A, live.id);
    check('2 failures → DOWN', s.state === 'DOWN' && s.consecutiveFails === 2 && s.lastError === 'HTTP 503', s);
    let inc = (await req(A, 'GET', '/infra/monitoring/incidents?open=1')).data.find((i) => i.environmentId === live.id && i.type === 'DOWN');
    check('DOWN incident open and alerted', inc && inc.alertCount === 1 && inc.notifiedAt, inc);
    const tag = new RegExp(`#${inc?.id}"`);
    check('infra channel got the alert ONCE (All sites + Project route)', postsTo('/infra', tag).length === 1, postsTo('/infra', tag).length);
    check('server team got it (server route)', postsTo('/server-team', tag).length === 1);
    check('POC got it in their own chat (POC route)', postsTo('/poc-chat', tag).length === 1);
    const card = JSON.parse(postsTo('/infra', tag)[0]?.body ?? '{}').attachments?.[0]?.content;
    const text = JSON.stringify(card ?? {});
    check('card: red header, site, project, server, POC', card?.body?.[0]?.style === 'attention' && text.includes('Site down') && text.includes(`${P} Project`) && text.includes(`${P} Server`) && text.includes(`${P} poc`), card);
    check('broken channel was tried and failed', postsTo('/broken', tag).length === 1);
    let ch = (await req(A, 'GET', '/infra/monitoring/channels')).data.find((c) => c.id === chBroken.id);
    check('failing channel shows its error', ch.failCount >= 1 && /HTTP 500/.test(ch.lastError ?? ''), ch);
    let hist = await req(A, 'GET', `/infra/monitoring/sites/${s.id}/history`);
    check('history lists deliveries (ok + failed)', hist.data.deliveries.some((d) => d.ok && d.to === `${P} infra`) && hist.data.deliveries.some((d) => !d.ok && d.to === `${P} broken`), hist.data.deliveries);

    brokenOk = true; // the workflow is fixed; "Send test" confirms it and ends any retry back-off
    r = await req(A, 'POST', `/infra/monitoring/channels/${chBroken.id}/test`);
    check('send test after the fix → delivered', r.status === 201 && r.data.ok === true, r);
    r = await req(A, 'POST', `/infra/monitoring/channels/${chBroken.id}/test`);
    check('second test within 10 s → 429', r.status === 429, r);
    await sleep(WAIT);
    await req(A, 'POST', `/infra/monitoring/sites/${s.id}/check`);
    check('fixed channel received the missed alert', postsTo('/broken', tag).length >= 2 && posts.filter((x) => x.path === '/broken' && tag.test(x.body)).pop() !== undefined);
    check('others were not sent it again', postsTo('/infra', tag).length === 1 && postsTo('/server-team', tag).length === 1 && postsTo('/poc-chat', tag).length === 1, [postsTo('/infra', tag).length, postsTo('/server-team', tag).length]);
    ch = (await req(A, 'GET', '/infra/monitoring/channels')).data.find((c) => c.id === chBroken.id);
    check('channel back to working', ch.failCount === 0 && ch.lastOkAt, ch);
    r = await req(A, 'POST', `/infra/monitoring/incidents/${inc.id}/ack`);
    check('acknowledge stores who', r.status === 201 && r.data.ackByName && r.data.ackAt, r);

    mode = 200;
    await sleep(WAIT);
    await req(A, 'POST', `/infra/monitoring/sites/${s.id}/check`);
    s = await siteFor(A, live.id);
    check('recovered → UP', s.state === 'UP' && s.consecutiveFails === 0, s);
    inc = (await req(A, 'GET', '/infra/monitoring/incidents')).data.find((i) => i.id === inc.id);
    check('incident resolved', inc && inc.resolvedAt, inc);
    for (const p of ['/infra', '/server-team', '/poc-chat', '/broken'])
      check(`"Resolved" card to ${p}`, postsTo(p, /Resolved: Site down/).filter((x) => tag.test(x.body)).length === 1);
    const resolvedCard = JSON.parse(postsTo('/infra', /Resolved: Site down/)[0]?.body ?? '{}').attachments?.[0]?.content;
    check('"Resolved" card is green', resolvedCard?.body?.[0]?.style === 'good', resolvedCard?.body?.[0]);
    hist = await req(A, 'GET', `/infra/monitoring/sites/${s.id}/history`);
    check('history has the failures and the incident', hist.data.checks.filter((c) => !c.ok).length >= 2 && hist.data.incidents.some((i) => i.id === inc.id), hist.data.checks?.length);

    console.log('\n— SSRF targets are skipped, never fetched');
    const ms = await siteFor(A, meta.id);
    await req(A, 'POST', `/infra/monitoring/sites/${ms.id}/check`);
    const ms2 = await siteFor(A, meta.id);
    check('metadata URL → SKIPPED (internal)', ms2.state === 'SKIPPED' && /private\/internal/.test(ms2.lastError ?? ''), ms2);
    const jss = await siteFor(A, js.id);
    await req(A, 'POST', `/infra/monitoring/sites/${jss.id}/check`);
    const js2 = await siteFor(A, js.id);
    check('javascript: URL → SKIPPED (scheme)', js2.state === 'SKIPPED' && /http and https/.test(js2.lastError ?? ''), js2);
    const openForSkipped = (await req(A, 'GET', '/infra/monitoring/incidents?open=1')).data.filter((i) => i.url === 'javascript:alert(1)' || /169\.254/.test(i.url ?? ''));
    check('no incident for skipped targets', openForSkipped.length === 0, openForSkipped);

    console.log('\n— no route on → alert held; route on (+ e-mail switch) → it goes out; URL edits');
    const dead = http.createServer();
    await new Promise((res) => dead.listen(0, '127.0.0.1', res));
    const deadPort = dead.address().port;
    await new Promise((res) => dead.close(res));
    const mv = await mk(A, null, '/infra/environments', { projectId: pr.id, type: 'live', url: `http://127.0.0.1:${deadPort}/` });
    let m = await siteFor(A, mv.id);
    r = await req(A, 'PATCH', `/infra/monitoring/sites/${m.id}`, { failsBeforeAlert: 1 });
    check('override: alert on the first failure', r.status === 200, r);
    for (const id of made.routes) await req(A, 'PATCH', `/infra/monitoring/routes/${id}`, { enabled: false });
    await req(A, 'POST', `/infra/monitoring/sites/${m.id}/check`);
    m = await siteFor(A, mv.id);
    check('old URL is DOWN', m.state === 'DOWN' && m.checkedUrl === `http://127.0.0.1:${deadPort}/`, m);
    let oldInc = (await req(A, 'GET', '/infra/monitoring/incidents?open=1')).data.find((i) => i.environmentId === mv.id && i.type === 'DOWN');
    const otag = new RegExp(`#${oldInc?.id}"`);
    check('no route on → alert held (not marked alerted, nothing posted)', oldInc && !oldInc.notifiedAt && oldInc.alertCount === 0 && posts.filter((x) => otag.test(x.body)).length === 0, oldInc);
    for (const id of made.routes) await req(A, 'PATCH', `/infra/monitoring/routes/${id}`, { enabled: true });
    r = await req(A, 'PUT', '/infra/monitoring/settings', { ...rules, emailEnabled: true });
    check('e-mail switch turned on', r.status === 200 && r.data.emailEnabled === true, r);
    await sleep(WAIT);
    await req(A, 'POST', `/infra/monitoring/sites/${m.id}/check`);
    oldInc = (await req(A, 'GET', '/infra/monitoring/incidents?open=1')).data.find((i) => i.id === oldInc?.id);
    check('routes on → the held alert goes out to Teams', oldInc && oldInc.notifiedAt && postsTo('/infra', otag).length === 1, oldInc);
    const mails = (await req(A, 'GET', '/jobbag/outbox')).data.filter((x) => x.relatedType === 'monitor_incident' && x.relatedId === oldInc?.id);
    check('e-mail on → the POC also gets an e-mail', mails.some((x) => x.toAddr === poc.email && /Site down/.test(x.subject)), mails);
    r = await req(A, 'PUT', '/infra/monitoring/settings', rules);
    check('e-mail switch back off', r.status === 200 && r.data.emailEnabled === false, r);
    r = await req(A, 'PATCH', `/infra/environments/${mv.id}`, { url: `  http://127.0.0.1:${port}/moved  ` });
    check('URL edited on the environment', r.status === 200, r);
    await sleep(WAIT);
    await req(A, 'POST', `/infra/monitoring/sites/${m.id}/check`);
    m = await siteFor(A, mv.id);
    check('new URL checked (trimmed) and UP', m.state === 'UP' && m.checkedUrl === `http://127.0.0.1:${port}/moved` && m.consecutiveFails === 0, m);
    check('per-site override kept across the URL change', m.failsBeforeAlert === 1, m);
    const after = (await req(A, 'GET', '/infra/monitoring/incidents')).data.find((i) => i.id === oldInc?.id);
    check('old URL incident closed', after && after.resolvedAt, after);
    check('no "Resolved" card for the old URL (it did not recover, it moved)', posts.filter((x) => otag.test(x.body) && /Resolved/.test(x.body)).length === 0);

    console.log('\n— pause / disable');
    r = await req(A, 'PATCH', `/infra/monitoring/sites/${s.id}`, { pausedUntil: new Date(Date.now() + 3_600_000).toISOString() });
    check('pause → PAUSED', r.status === 200 && r.data.state === 'PAUSED', r);
    r = await req(A, 'PATCH', `/infra/monitoring/sites/${s.id}`, { pausedUntil: null, enabled: false });
    check('disable → DISABLED', r.status === 200 && r.data.state === 'DISABLED' && r.data.pausedUntil === null, r);
    r = await req(A, 'PATCH', `/infra/monitoring/sites/${s.id}`, { enabled: true, failsBeforeAlert: 5, retryIntervalMin: 2 });
    check('re-enable → PENDING with overrides', r.status === 200 && r.data.state === 'PENDING' && r.data.failsBeforeAlert === 5 && r.data.retryIntervalMin === 2, r);
    const slog = await req(A, 'GET', `/audit?entityType=monitor_site&entityId=${live.id}`);
    check('site changes in the Activity log', slog.status === 200 && slog.data.some((x) => x.field === 'enabled'), slog.data?.slice?.(0, 3));

    console.log('\n— permissions');
    const none = (await mkUser(A, 'noaccess', ['infra'], ['infra.projects.viewer'])).token;
    const viewer = (await mkUser(A, 'viewer', ['infra'], ['infra.monitoring.viewer'])).token;
    const editor = (await mkUser(A, 'editor', ['infra'], ['infra.monitoring.editor'])).token;
    for (const [mth, p] of [['GET', '/infra/monitoring/sites'], ['GET', '/infra/monitoring/summary'], ['GET', '/infra/monitoring/incidents'], ['GET', '/infra/monitoring/settings'],
      ['GET', '/infra/monitoring/meta'], ['GET', `/infra/monitoring/sites/${s.id}/history`], ['GET', '/infra/monitoring/channels'], ['GET', '/infra/monitoring/routes'], ['GET', '/infra/monitoring/my-channel']])
      check(`no Monitoring → 403 on ${mth} ${p.replace(/\/\d+\//, '/:id/')}`, (await req(none, mth, p)).status === 403);
    check('no Monitoring → 403 on the change log', (await req(none, 'GET', `/audit?entityType=monitor_site&entityId=${live.id}`)).status === 403);
    check('viewer can list sites', (await req(viewer, 'GET', '/infra/monitoring/sites')).status === 200);
    const vch = await req(viewer, 'GET', '/infra/monitoring/channels');
    check('viewer sees channel names, never a webhook', vch.status === 200 && vch.data.length >= 3 && !JSON.stringify(vch.data).includes('127.0.0.1'));
    check('viewer can read routes', (await req(viewer, 'GET', '/infra/monitoring/routes')).status === 200);
    check('viewer cannot check now (403)', (await req(viewer, 'POST', `/infra/monitoring/sites/${s.id}/check`)).status === 403);
    check('viewer cannot edit a site (403)', (await req(viewer, 'PATCH', `/infra/monitoring/sites/${s.id}`, { enabled: false })).status === 403);
    check('viewer cannot acknowledge (403)', (await req(viewer, 'POST', `/infra/monitoring/incidents/${inc.id}/ack`)).status === 403);
    check('viewer cannot change rules (403)', (await req(viewer, 'PUT', '/infra/monitoring/settings', good)).status === 403);
    check('viewer cannot add a channel (403)', (await req(viewer, 'POST', '/infra/monitoring/channels', { name: 'x', webhookUrl: hook('/x') })).status === 403);
    check('viewer cannot send a channel test (403)', (await req(viewer, 'POST', `/infra/monitoring/channels/${chInfra.id}/test`)).status === 403);
    check('viewer cannot add a route (403)', (await req(viewer, 'POST', '/infra/monitoring/routes', { scope: 'all', target: 'channel', targetId: chInfra.id })).status === 403);
    check('viewer cannot remove a route (403)', (await req(viewer, 'DELETE', `/infra/monitoring/routes/${rAll.id}`)).status === 403);
    check('viewer can connect their own Teams chat', (await req(viewer, 'PUT', '/infra/monitoring/my-channel', { webhookUrl: hook('/viewer-chat') })).status === 200);
    check('viewer can disconnect their own Teams chat', (await req(viewer, 'DELETE', '/infra/monitoring/my-channel')).data?.deleted === true);
    check('editor can edit a site', (await req(editor, 'PATCH', `/infra/monitoring/sites/${s.id}`, { failsBeforeAlert: 3 })).status === 200);
    check('editor cannot change rules (403)', (await req(editor, 'PUT', '/infra/monitoring/settings', good)).status === 403);
    check('editor cannot add a route (403)', (await req(editor, 'POST', '/infra/monitoring/routes', { scope: 'all', target: 'channel', targetId: chServer.id })).status === 403);
    check('editor cannot change a channel (403)', (await req(editor, 'PATCH', `/infra/monitoring/channels/${chInfra.id}`, { enabled: false })).status === 403);
    check('missing site → 404', (await req(A, 'PATCH', '/infra/monitoring/sites/99999999', { enabled: true })).status === 404);
    check('anonymous → 401', (await req(null, 'GET', '/infra/monitoring/sites')).status === 401);

    console.log('\n— removing a channel removes its routes');
    r = await req(A, 'DELETE', `/infra/monitoring/channels/${chBroken.id}`);
    check('channel removed with its route', r.status === 200 && r.data.routesRemoved === 1, r);
    made.channels = made.channels.filter((x) => x !== chBroken.id);
    made.routes = made.routes.filter((x) => x !== rBroken.id);
    const routesLeft = (await req(A, 'GET', '/infra/monitoring/routes')).data;
    check('route to the removed channel is gone', !routesLeft.some((x) => x.id === rBroken.id) && routesLeft.some((x) => x.id === rDup.id));
  } finally {
    srv.close();
    teams.close();
    const restore = { ...original };
    for (const k of ['id', 'createdAt', 'updatedAt', 'updatedBy']) delete restore[k];
    await req(A, 'PUT', '/infra/monitoring/settings', restore);
  }
}

async function cleanup(A) {
  // users are soft-deleted, so personal Teams chats are removed explicitly
  for (const t of made.ownChats) await req(t, 'DELETE', '/infra/monitoring/my-channel');
  for (const id of made.routes) await req(A, 'DELETE', `/infra/monitoring/routes/${id}`);
  for (const id of made.channels) await req(A, 'DELETE', `/infra/monitoring/channels/${id}`);
  // deleting the project cascades to its environments, their monitor sites, checks, incidents and
  // deliveries
  for (const id of made.projects) await req(A, 'DELETE', `/infra/projects/${id}`);
  for (const id of made.servers) await req(A, 'DELETE', `/infra/servers/${id}`);
  for (const id of made.users) await req(A, 'DELETE', `/users/${id}`);
}

(async () => {
  const A = await login(ADMIN.email, ADMIN.password);
  try { await run(A); }
  catch (e) { fail++; fails.push(`crashed: ${e.message}`); console.error(e); }
  finally { await cleanup(A); }
  console.log(`\n${fail ? '❌' : '✅'} monitoring: ${pass} passed, ${fail} failed`);
  if (fail) { console.log('Failed:\n- ' + fails.join('\n- ')); process.exit(1); }
})();
