/**
 * Site monitoring — probes and SSRF guard, no app or DB needed (uses the built API code).
 *   npm run api:build && node qa/monitoring-unit.mjs
 *
 * Starts throw-away local HTTP/HTTPS servers on 127.0.0.1 (self-signed certificate made with openssl
 * in a temp folder) and checks: SSRF refusals, redirect handling, timeouts, status classification,
 * certificate reading, Cloudflare ranges, quiet hours. Nothing leaves this machine except the
 * public-DNS lookup of example.com.
 */
import { createRequire } from 'module';
import { execFileSync } from 'child_process';
import { mkdtempSync, readFileSync, rmSync } from 'fs';
import { tmpdir } from 'os';
import { join, dirname } from 'path';
import { fileURLToPath } from 'url';
import http from 'http';
import net from 'net';
import https from 'https';

const require = createRequire(import.meta.url);
const DIST = join(dirname(fileURLToPath(import.meta.url)), '../apps/api/dist/infra/monitoring');
const guard = require(join(DIST, 'ssrf-guard.js'));
const probes = require(join(DIST, 'probes.js'));
const cf = require(join(DIST, 'cloudflare-ranges.js'));
const svc = require(join(DIST, 'monitoring.service.js'));
const teams = require(join(DIST, 'teams.js'));
const grp = require(join(DIST, 'grouping.js'));
const cfs = require(join(DIST, 'cf-status.js'));

let pass = 0, fail = 0;
const fails = [];
function check(label, cond, extra) {
  if (cond) { pass++; console.log(`  ✅ ${label}`); }
  else { fail++; fails.push(label); console.log(`  ❌ ${label}${extra !== undefined ? '  — ' + JSON.stringify(extra) : ''}`); }
}
async function refused(url, code) {
  try { await guard.vetUrl(url, false); return false; }
  catch (e) { return e instanceof guard.TargetRefused && (!code || e.code === code) ? true : e.code ?? e.message; }
}
const listen = (srv) => new Promise((r) => srv.listen(0, '127.0.0.1', () => r(srv.address().port)));

async function main() {
  delete process.env.MONITOR_ALLOW_LOOPBACK;

  console.log('\n— SSRF: address classification');
  for (const ip of ['127.0.0.1', '10.1.2.3', '172.16.5.5', '192.168.1.1', '169.254.169.254', '100.64.0.1', '0.0.0.0', '224.0.0.1', '255.255.255.255', '::1', 'fd00::1', 'fe80::1', '::ffff:127.0.0.1', '::ffff:7f00:1', '0:0:0:0:0:ffff:7f00:1', '::FFFF:10.0.0.1', '::ffff:a9fe:a9fe', '64:ff9b::a00:1', '2002:a00:1::1'])
    check(`internal ${ip} is refused`, guard.isPublicAddress(ip, false) === false);
  for (const ip of ['1.1.1.1', '8.8.8.8', '104.16.1.1', '2606:4700::1111', '::ffff:8.8.8.8'])
    check(`public ${ip} is allowed`, guard.isPublicAddress(ip, false) === true);
  check('not an IP → refused', guard.isPublicAddress('example.com', false) === false);

  console.log('\n— SSRF: URL vetting');
  check('ftp:// refused', (await refused('ftp://example.com/', 'BAD_SCHEME')) === true);
  check('javascript: refused', (await refused('javascript:alert(1)', 'BAD_SCHEME')) === true);
  check('file:// refused', (await refused('file:///etc/passwd', 'BAD_SCHEME')) === true);
  check('user:pass@ refused', (await refused('https://user:pw@example.com/', 'CREDENTIALS')) === true);
  check('not a URL refused', (await refused('not a url', 'BAD_URL')) === true);
  check('http://127.0.0.1 refused', (await refused('http://127.0.0.1/', 'INTERNAL')) === true);
  check('http://localhost refused (resolves to loopback)', (await refused('http://localhost/', 'INTERNAL')) === true);
  check('cloud metadata refused', (await refused('http://169.254.169.254/latest/meta-data/', 'INTERNAL')) === true);
  check('http://[::1] refused', (await refused('http://[::1]/', 'INTERNAL')) === true);
  check('decimal-encoded 2130706433 refused', (await refused('http://2130706433/', 'INTERNAL')) === true);
  check('port 8080 on a public IP refused', (await refused('http://1.1.1.1:8080/', 'BAD_PORT')) === true);
  check('port 22 refused', (await refused('https://1.1.1.1:22/', 'BAD_PORT')) === true);
  // stored URLs without a scheme (bare domains) are checked as https://
  const su = guard.siteUrl;
  check('bare domain → https://', su('example.com') === 'https://example.com');
  check('www. domain → https://www.', su('www.example.com/path') === 'https://www.example.com/path');
  check('spaces trimmed', su('  example.com  ') === 'https://example.com');
  check('https:// kept', su('https://example.com/') === 'https://example.com/');
  check('http:// kept (not upgraded)', su('http://example.com') === 'http://example.com');
  check('HTTPS:// any case kept', su('HTTPS://Example.com') === 'HTTPS://Example.com');
  check('host:port gets a scheme', su('example.com:443') === 'https://example.com:443');
  check('javascript: not rewritten', su('javascript:alert(1)') === 'javascript:alert(1)');
  check('ftp:// not rewritten', su('ftp://example.com') === 'ftp://example.com');
  check('empty stays empty', su('') === '' && su(null) === '');
  check('bare javascript: still refused', (await refused(' javascript:alert(1)', 'BAD_SCHEME')) === true);
  check('bare 127.0.0.1 refused', (await refused('127.0.0.1', 'INTERNAL')) === true);
  check('bare metadata address refused', (await refused('169.254.169.254/latest/meta-data/', 'INTERNAL')) === true);
  check('bare 10.x refused', (await refused('10.0.0.5', 'INTERNAL')) === true);
  check('localhost name answered as loopback (refused)', (await refused('http://app.localhost/', 'INTERNAL')) === true);
  const tDns = Date.now();
  const nx = await refused('https://does-not-exist.invalid/', 'DNS');
  check('name that does not resolve → DNS, within the resolver time limit', nx === true && Date.now() - tDns < 15_000, { nx, ms: Date.now() - tDns });
  check('two URLs in one field refused', (await refused('https://a.example and https://b.example/', 'BAD_URL')) === true);
  const ok = await guard.vetUrl('https://1.1.1.1/', false);
  check('public https IP accepted on 443', ok.address === '1.1.1.1' && ok.port === 443);
  const named = await guard.vetUrl('https://example.com/', false).catch((e) => e);
  check('public host name resolves and is accepted', named && named.address && guard.isPublicAddress(named.address, false), named?.message);
  process.env.NODE_ENV = 'production';
  process.env.MONITOR_ALLOW_LOOPBACK = 'true';
  check('loopback flag is ignored in production', guard.loopbackAllowed() === false);
  process.env.NODE_ENV = 'development';
  check('loopback flag works only outside production', guard.loopbackAllowed() === true);
  check('loopback flag never opens 10.x', guard.isPublicAddress('10.0.0.1') === false);
  check('loopback flag never opens metadata', guard.isPublicAddress('169.254.169.254') === false);
  check('loopback flag still refuses metadata URL', (await guard.vetUrl('http://169.254.169.254/').then(() => false, (e) => e.code === 'INTERNAL')) === true);

  console.log('\n— HTTP probe (local test servers, loopback flag on)');
  let delayMs = 0;
  const srv = http.createServer((req, res) => {
    const p = req.url;
    if (p === '/ok') { res.writeHead(200); return res.end('ok'); }
    if (p === '/503') { res.writeHead(503); return res.end(); }
    if (p === '/404') { res.writeHead(404); return res.end(); }
    if (p === '/403') { res.writeHead(403); return res.end(); }
    if (p === '/slow') { setTimeout(() => { res.writeHead(200); res.end(); }, delayMs); return; }
    if (p === '/hop') { res.writeHead(302, { Location: '/ok' }); return res.end(); }
    if (p === '/loop') { res.writeHead(302, { Location: '/loop' }); return res.end(); }
    if (p === '/to-internal') { res.writeHead(302, { Location: 'http://10.0.0.1/' }); return res.end(); }
    if (p === '/to-metadata') { res.writeHead(301, { Location: 'http://169.254.169.254/latest/' }); return res.end(); }
    if (p === '/cf') { res.writeHead(200, { 'cf-ray': 'abc-DXB' }); return res.end(); }
    if (p === '/big') { res.writeHead(200); res.write(Buffer.alloc(5 * 1024 * 1024)); return res.end(); }
    if (p === '/offsite') { res.writeHead(302, { Location: `http://localhost:${port}/ok` }); return res.end(); }
    res.writeHead(500); res.end();
  });
  const port = await listen(srv);
  const base = `http://127.0.0.1:${port}`;
  let r = await probes.httpProbe(`${base}/ok`, 5000);
  check('200 → up', r.ok && r.status === 200 && r.ms !== null, r);
  r = await probes.httpProbe(`${base}/503`, 5000);
  check('503 → fail with HTTP 503', !r.ok && r.status === 503 && r.error === 'HTTP 503', r);
  r = await probes.httpProbe(`${base}/404`, 5000);
  check('404 → fail', !r.ok && r.status === 404, r);
  r = await probes.httpProbe(`${base}/403`, 5000);
  check('403 → up (protected)', r.ok && r.protectedSite, r);
  r = await probes.httpProbe(`${base}/hop`, 5000);
  check('redirect followed to 200', r.ok && r.status === 200 && !r.offsite, r);
  r = await probes.httpProbe(`${base}/loop`, 5000);
  check('redirect loop stops after 5 hops', !r.ok && r.errorCode === 'REDIRECTS', r);
  r = await probes.httpProbe(`${base}/to-internal`, 5000);
  check('redirect to 10.0.0.1 is refused mid-chain', !r.ok && r.refused && r.errorCode === 'INTERNAL', r);
  r = await probes.httpProbe(`${base}/to-metadata`, 5000);
  check('redirect to metadata is refused mid-chain', !r.ok && r.refused && r.errorCode === 'INTERNAL', r);
  r = await probes.httpProbe(`${base}/cf`, 5000);
  check('cf-ray header detected', r.ok && r.cfRay === true, r);
  r = await probes.httpProbe(`${base}/offsite`, 5000);
  check('redirect to another host flagged offsite', r.ok && r.offsite === true && r.finalHost === 'localhost', r);
  const t0 = Date.now();
  r = await probes.httpProbe(`${base}/big`, 5000);
  check('5 MB body is not read (fast, still up)', r.ok && Date.now() - t0 < 3000, { ms: Date.now() - t0 });
  delayMs = 3000;
  const t1 = Date.now();
  r = await probes.httpProbe(`${base}/slow`, 1000);
  check('timeout honoured (1 s)', !r.ok && Date.now() - t1 < 2500 && /TIMEOUT|Timed out|socket hang up|ECONNRESET/i.test(r.error ?? ''), { ms: Date.now() - t1, r });
  const gone = http.createServer();
  const gonePort = await listen(gone);
  await new Promise((res) => gone.close(res));
  r = await probes.httpProbe(`http://127.0.0.1:${gonePort}/`, 3000);
  check('nothing listening → fail with an error code', !r.ok && !r.refused && /ECONNREFUSED|ECONNRESET|TIMEOUT/.test(r.error ?? ''), r);
  r = await probes.httpProbe('http://no-such-host.invalid/', 3000);
  check('unknown host → counts as a failure (not skipped)', !r.ok && !r.refused && r.errorCode === 'DNS', r);

  console.log('\n— TLS probe (self-signed certificate)');
  const dir = mkdtempSync(join(tmpdir(), 'mon-qa-'));
  try {
    execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '10', '-subj', '/O=QA Test Monitoring/CN=127.0.0.1',
      '-keyout', join(dir, 'k.pem'), '-out', join(dir, 'c.pem')], { stdio: 'ignore' });
    const tsrv = https.createServer({ key: readFileSync(join(dir, 'k.pem')), cert: readFileSync(join(dir, 'c.pem')) }, (q, s) => { s.writeHead(200); s.end(); });
    const tport = await listen(tsrv);
    const t = await probes.tlsProbe(`https://127.0.0.1:${tport}/`, 5000);
    check('certificate read even though untrusted', t.validTo instanceof Date && t.daysLeft >= 8 && t.daysLeft <= 10, t);
    check('self-signed reported as invalid with a reason', t.valid === false && !!t.error, t);
    check('issuer read', (t.issuer ?? '').includes('QA Test Monitoring'), t);
    const h = await probes.httpProbe(`https://127.0.0.1:${tport}/`, 5000);
    check('HTTP probe treats an untrusted certificate as a failure', !h.ok && !!h.error, h);
    const plain = await probes.tlsProbe(`${base}/ok`, 2000);
    check('http:// site → "not served over HTTPS"', plain.valid === false && /HTTPS/.test(plain.error ?? ''), plain);
    tsrv.close();
  } finally { rmSync(dir, { recursive: true, force: true }); }
  srv.close();

  console.log('\n— crash safety: failed TLS connections, async lookup');
  {
    let syncCalled = false;
    let asyncCalled = false;
    guard.pinnedLookup({ address: '127.0.0.1', family: 4 })('x', {}, () => { asyncCalled = true; });
    syncCalled = asyncCalled;
    await new Promise((r) => setImmediate(r));
    check('pinned lookup answers asynchronously (like a real lookup)', !syncCalled && asyncCalled);
    process.env.MONITOR_ALLOW_LOOPBACK = 'true';
    const dead = [];
    for (let i = 0; i < 20; i++) {
      const sv = net.createServer();
      await new Promise((r) => sv.listen(0, '127.0.0.1', r));
      const port = sv.address().port;
      await new Promise((r) => sv.close(r));
      dead.push(port);
    }
    const rs = await Promise.all(dead.map((p) => probes.tlsProbe(`https://127.0.0.1:${p}/`, 2000)));
    check('20 TLS checks to dead ports all finish with an error, no crash', rs.every((x) => x.valid === null && /ECONNREFUSED|ECONNRESET|timed out/i.test(x.error ?? '')), rs.map((x) => x.error).slice(0, 3));
    const hs = await Promise.all(dead.slice(0, 5).map((p) => probes.httpProbe(`https://127.0.0.1:${p}/`, 2000)));
    check('HTTP checks to dead ports finish with an error, no crash', hs.every((x) => !x.ok && x.error), hs.map((x) => x.error).slice(0, 2));
    delete process.env.MONITOR_ALLOW_LOOPBACK;
  }

  console.log('\n— Cloudflare ranges, same-site, quiet hours');
  check('104.16.1.1 is Cloudflare', cf.isCloudflareIp('104.16.1.1'));
  check('2606:4700::6810:1 is Cloudflare', cf.isCloudflareIp('2606:4700::6810:1'));
  check('8.8.8.8 is not Cloudflare', !cf.isCloudflareIp('8.8.8.8'));
  check('www.example.com ~ example.com', probes.sameSite('www.example.com', 'example.com'));
  check('shop.example.com ~ example.com', probes.sameSite('shop.example.com', 'example.com'));
  check('example.com ≠ parked-domains.net', !probes.sameSite('example.com', 'parked-domains.net'));
  check('quiet 22:00–06:00 covers 23:30', svc.inQuietHours('22:00', '06:00', '23:30'));
  check('quiet 22:00–06:00 covers 05:59', svc.inQuietHours('22:00', '06:00', '05:59'));
  check('quiet 22:00–06:00 not at 12:00', !svc.inQuietHours('22:00', '06:00', '12:00'));
  check('quiet 01:00–05:00 not at 05:00', !svc.inQuietHours('01:00', '05:00', '05:00'));
  check('no quiet hours when unset', !svc.inQuietHours(null, null, '03:00'));
  const refreshedOk = await cf.refreshCloudflareRanges();
  check('live refresh from api.cloudflare.com accepted (or kept embedded list)', typeof refreshedOk === 'boolean' && cf.isCloudflareIp('104.16.1.1'), refreshedOk);

  console.log('\n— Teams webhook: host allow-list (production rules, loopback off)');
  const wp = (u) => teams.webhookProblem(u, false);
  const goodA = 'https://prod-12.westeurope.logic.azure.com:443/workflows/abc/triggers/manual/paths/invoke?api-version=2016-06-01&sig=x';
  const goodB = 'https://default0123.ab.environment.api.powerplatform.com/powerautomate/automations/direct/workflows/abc/triggers/manual/paths/invoke?sig=x';
  check('logic.azure.com webhook accepted', wp(goodA) === null, wp(goodA));
  check('environment.api.powerplatform.com webhook accepted', wp(goodB) === null, wp(goodB));
  for (const [label, u] of [
    ['http:// refused', goodA.replace('https:', 'http:')],
    ['look-alike host logic.azure.com.evil.example refused', 'https://logic.azure.com.evil.example/workflows/x'],
    ['bare suffix host refused', 'https://logic.azure.com/workflows/x'],
    ['other host refused', 'https://hooks.slack.com/services/x'],
    ['evil-logic.azure.com.example refused', 'https://evil.logic.azure.com.example/x'],
    ['port 8443 refused', 'https://prod-1.westeurope.logic.azure.com:8443/x'],
    ['IP address refused', 'https://20.1.2.3/workflows/x'],
    ['credentials refused', 'https://u:p@prod-1.westeurope.logic.azure.com/x'],
    ['loopback refused when flag off', 'http://127.0.0.1:8080/x'],
    ['javascript: refused', 'javascript:alert(1)'],
    ['empty refused', ''],
  ]) check(label, wp(u) !== null, wp(u));
  const hint = teams.webhookHint(goodA);
  check('webhook id is a 6-character fingerprint, not part of the URL', /^[0-9a-f]{6}$/.test(hint) && !goodA.includes(hint) && hint !== teams.webhookHint(goodB), hint);

  console.log('\n— Teams card: escaping and size');
  check('card text: links neutralised', !/\[|\]\(/.test(teams.cardText('[click](https://evil.example)')));
  check('card text: emphasis escaped', teams.cardText('**bold** _x_') === '\\*\\*bold\\*\\* \\_x\\_');
  check('card text: control characters removed', teams.cardText('a\u0000b\nc') === 'a b c');
  check('card text: long text cut', teams.cardText('x'.repeat(1000), 50).length === 50);
  const card = teams.teamsPayload({ tone: 'bad', title: 'Site down — example.com', facts: [['Site', 'https://example.com']], links: [['Open site', 'https://example.com'], ['Bad', 'javascript:alert(1)']] });
  const content = card.attachments[0].content;
  check('payload is a Workflows message with an Adaptive Card', card.type === 'message' && card.attachments[0].contentType === 'application/vnd.microsoft.card.adaptive' && content.type === 'AdaptiveCard');
  check('down card is red (attention)', content.body[0].style === 'attention');
  check('only http(s) buttons kept', content.actions.length === 1 && content.actions[0].url === 'https://example.com');
  const big = teams.teamsPayload({ tone: 'warn', title: 'Summary', facts: [], items: Array.from({ length: 500 }, (_, i) => `site-${i}.example.com ${'x'.repeat(150)}`), links: [] });
  const bigBytes = Buffer.byteLength(JSON.stringify(big));
  check('500-item summary stays under 28 KB', bigBytes <= teams.MAX_PAYLOAD_BYTES, bigBytes);
  check('summary says how many were left out', /and \d+ more/.test(JSON.stringify(big)));

  console.log('\n— Teams webhook: posting (local fake endpoint, loopback flag on)');
  process.env.MONITOR_ALLOW_LOOPBACK = 'true';
  let got = null;
  const fake = http.createServer((req, res) => {
    let body = '';
    req.on('data', (c) => (body += c));
    req.on('end', () => {
      got = { path: req.url, type: req.headers['content-type'], body };
      if (req.url === '/ok') { res.writeHead(202); return res.end(); }
      if (req.url === '/bad') { res.writeHead(400); return res.end('Bad payload'); }
      if (req.url === '/throttle') { res.writeHead(200); return res.end('Microsoft Teams endpoint returned HTTP error 429'); }
      if (req.url === '/redirect') { res.writeHead(302, { Location: 'http://169.254.169.254/' }); return res.end(); }
      if (req.url === '/slow') return; // never answers
      res.writeHead(404); res.end();
    });
  });
  const fp = await listen(fake);
  const fbase = `http://127.0.0.1:${fp}`;
  let pr = await teams.postWebhook(`${fbase}/ok`, card);
  check('202 → delivered', pr.ok && pr.status === 202, pr);
  check('JSON card posted', got?.type === 'application/json' && JSON.parse(got.body).type === 'message', got?.type);
  pr = await teams.postWebhook(`${fbase}/bad`, card);
  check('400 → failed with the reason', !pr.ok && /HTTP 400/.test(pr.error), pr);
  pr = await teams.postWebhook(`${fbase}/throttle`, card);
  check('"HTTP error 429" in the body → failed (throttled)', !pr.ok && /throttl/i.test(pr.error), pr);
  pr = await teams.postWebhook(`${fbase}/redirect`, card);
  check('redirect is not followed', !pr.ok && pr.status === 302 && /redirect/i.test(pr.error), pr);
  pr = await teams.postWebhook(`${fbase}/slow`, card, 800);
  check('no answer → timeout', !pr.ok && pr.error === 'Timed out', pr);
  pr = await teams.postWebhook('http://169.254.169.254/x', card);
  check('metadata address refused even with loopback flag', !pr.ok && pr.status === null, pr);
  fake.close();

  console.log('\n— outage grouping: server and Cloudflare rules');
  const site = (env, server, o = {}) => ({ environmentId: env, serverId: server, cdn: false, down: false, httpStatus: 200, cfRay: false, ...o });
  const ten = Array.from({ length: 10 }, (_, i) => site(100 + i, 1, { down: i < 6, httpStatus: i < 6 ? null : 200 }));
  let sg = grp.serverGroups(ten, 50);
  check('server with 6 of 10 down → one server group', sg.length === 1 && sg[0].serverId === 1 && sg[0].failing.length === 6 && sg[0].total === 10, sg);
  check('6 of 10 is below a 70 % rule → no group', grp.serverGroups(ten, 70).length === 0);
  check('rule 0 = off', grp.serverGroups(ten, 0).length === 0);
  check('1 of 2 down (50 %) is NOT a server outage (needs 2 failing)', grp.serverGroups([site(1, 7, { down: true }), site(2, 7)], 50).length === 0);
  check('2 of 2 down → server outage', grp.serverGroups([site(1, 7, { down: true }), site(2, 7, { down: true })], 50).length === 1);
  check('sites without a server are never grouped', grp.serverGroups([site(1, null, { down: true }), site(2, null, { down: true })], 50).length === 0);
  check('sites already explained by Cloudflare don\'t count for the server', grp.serverGroups(ten, 50, new Set([100, 101, 102, 103, 104])).length === 0);
  check('Cloudflare 521/522/525 = the server behind it', ['origin', 'origin', 'origin'].every((v, i) => grp.cdnFailureSide([521, 522, 525][i], true) === v));
  check('no answer from Cloudflare = Cloudflare itself', grp.cdnFailureSide(null, false) === 'edge');
  check('Cloudflare\'s own 502 (with cf-ray) = Cloudflare', grp.cdnFailureSide(502, true) === 'edge');
  check('a 502 without cf-ray = the server', grp.cdnFailureSide(502, false) === 'origin');
  check('a 404 = the site itself, not an outage', grp.cdnFailureSide(404, true) === 'site');
  const cfSites = [
    site(1, 1, { cdn: true, down: true, httpStatus: null }), site(2, 2, { cdn: true, down: true, httpStatus: 502, cfRay: true }),
    site(3, 3, { cdn: true, down: true, httpStatus: null }), site(4, 4, { cdn: true }), site(5, 5, { cdn: true }), site(6, 6),
  ];
  let cg = grp.cdnGroup(cfSites, 50);
  check('3 of 5 Cloudflare sites failing at Cloudflare on 3 servers → Cloudflare group', cg && cg.failing.length === 3 && cg.total === 5 && cg.servers === 3, cg);
  check('the same failures as 521 (server side) → not Cloudflare', grp.cdnGroup(cfSites.map((x) => (x.down ? { ...x, httpStatus: 521 } : x)), 50) === null);
  check('3 failing on ONE server → not Cloudflare (that is the server)', grp.cdnGroup(cfSites.map((x) => ({ ...x, serverId: 1 })), 50) === null);
  check('only 2 failing → not Cloudflare (needs 3)', grp.cdnGroup(cfSites.map((x, i) => (i === 2 ? { ...x, down: false } : x)), 50) === null);
  check('Cloudflare rule 0 = off', grp.cdnGroup(cfSites, 0) === null);

  console.log('\n— Cloudflare status page (local fake, loopback flag on)');
  let cfBody = JSON.stringify({ status: { indicator: 'minor', description: 'Partial System Outage' } });
  let cfCode = 200;
  const cfFake = http.createServer((q, s) => { s.writeHead(cfCode, { 'Content-Type': 'application/json' }); s.end(cfBody); });
  const cfp = await listen(cfFake);
  process.env.MONITOR_CF_STATUS_URL = `http://127.0.0.1:${cfp}/api/v2/status.json`;
  cfs.resetCloudflareStatusCache();
  check('reads "Partial System Outage (minor)"', (await cfs.cloudflareStatus()) === 'Partial System Outage (minor)');
  cfBody = JSON.stringify({ status: { indicator: 'none', description: 'All Systems Operational' } });
  check('cached for 5 minutes', (await cfs.cloudflareStatus()) === 'Partial System Outage (minor)');
  cfs.resetCloudflareStatusCache();
  check('"none" indicator is not shown', (await cfs.cloudflareStatus()) === 'All Systems Operational');
  cfBody = JSON.stringify({ status: { description: 'x'.repeat(500) + '<b>' } });
  cfs.resetCloudflareStatusCache();
  const long = await cfs.cloudflareStatus();
  check('third-party text is clipped (80 chars)', long.length <= 80, long?.length);
  cfCode = 500; cfs.resetCloudflareStatusCache();
  check('an error answer → null (alert still goes out)', (await cfs.cloudflareStatus()) === null);
  cfCode = 200; cfBody = 'not json'; cfs.resetCloudflareStatusCache();
  check('bad JSON → null', (await cfs.cloudflareStatus()) === null);
  process.env.MONITOR_CF_STATUS_URL = 'http://169.254.169.254/latest';
  cfs.resetCloudflareStatusCache();
  check('the override cannot reach the metadata address', (await cfs.cloudflareStatus()) === null);
  delete process.env.MONITOR_ALLOW_LOOPBACK;
  process.env.MONITOR_CF_STATUS_URL = `http://127.0.0.1:${cfp}/api/v2/status.json`;
  check('without the dev flag the override is ignored (fixed host)', !String(cfs.CF_STATUS_URL).includes('127.0.0.1') && cfs.CF_STATUS_URL === 'https://www.cloudflarestatus.com/api/v2/status.json');
  delete process.env.MONITOR_CF_STATUS_URL;
  cfFake.close();

  console.log(`\n${fail ? '❌' : '✅'} monitoring-unit: ${pass} passed, ${fail} failed`);
  if (fail) { console.log('Failed:\n- ' + fails.join('\n- ')); process.exit(1); }
}
main().catch((e) => { console.error(e); process.exit(1); });
