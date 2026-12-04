/**
 * Infra → Integrations screen (read-only list + Import) — run against a local app on a scratch DB:
 *   QA_BASE=http://127.0.0.1:3035/api/v1 node qa/integrations-screen.mjs
 * Checks: the list carries environment URL, project and a values summary; the screen's export
 * (import-compatible, the fields the screen uses) re-imports as updates only and exports identically;
 * a new row for a one-per-environment (custom_fields) type that the environment already has is refused;
 * key_value types may still have several; an environment URL that matches two environments is refused
 * instead of guessed; permissions (Viewer can't import or delete, Editor can import but not delete,
 * Admin deletes exactly one). Made-up "QA Test IntScreen" data only; deletes everything it creates.
 */
import { createRequire } from 'module';
import { dirname, join } from 'path';
import { fileURLToPath } from 'url';

const require = createRequire(join(dirname(fileURLToPath(import.meta.url)), '../apps/api/package.json'));
const ExcelJS = require('exceljs');

const BASE = process.env.QA_BASE || 'http://localhost:3035/api/v1';
const ADMIN = { email: 'admin@infra-v2.local', password: 'Admin@123' };
const P = 'QA Test IntScreen';
const PASSWORD = 'QaTest@12345';
const EXPORT_FIELDS = 'environment.url,integrationType.name,account.accountName,keyName,value,fieldValues';
let pass = 0, fail = 0;
const fails = [];
const made = { projects: [], types: [], users: [] };

async function req(token, method, path, body) {
  const headers = { ...(token ? { Authorization: `Bearer ${token}` } : {}), ...(body ? { 'Content-Type': 'application/json' } : {}) };
  const r = await fetch(BASE + path, { method, headers, body: body ? JSON.stringify(body) : undefined });
  let data = null;
  try { data = await r.json(); } catch { /* empty */ }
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
async function mkUser(admin, slug, groupKeys) {
  const email = `qa_test_intscreen_${slug}@example.com`;
  const r = await req(admin, 'POST', '/users', { name: `${P} ${slug}`, email, password: PASSWORD, moduleKeys: ['infra'], groupKeys });
  if (r.status >= 300) throw new Error(`mkUser ${slug}: ${r.status} ${JSON.stringify(r.data)}`);
  made.users.push(r.data.id);
  return login(email, PASSWORD);
}
async function exportScreen(t, ids) {
  const q = new URLSearchParams({ fields: EXPORT_FIELDS, importCompatible: '1', format: 'xlsx', ids: ids.join(',') });
  const r = await fetch(`${BASE}/data/infra.integrations/export?${q}`, { headers: { Authorization: `Bearer ${t}` } });
  if (r.status !== 200) throw new Error(`export: ${r.status}`);
  return Buffer.from(await r.arrayBuffer());
}
async function importXlsx(t, buffer) {
  const fd = new FormData();
  fd.append('file', new Blob([buffer]), 'import.xlsx');
  const r = await fetch(`${BASE}/data/infra.integrations/import`, { method: 'POST', headers: { Authorization: `Bearer ${t}` }, body: fd });
  return { status: r.status, data: await r.json().catch(() => null) };
}
async function rowsOf(buffer) {
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(buffer);
  const ws = wb.worksheets[0];
  const out = [];
  ws.eachRow((row, i) => { out.push(JSON.stringify(row.values)); void i; });
  return out;
}
async function newRowsFile(rows) {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet('data');
  ws.addRow(['importUid', 'environment', 'integrationType', 'keyName', 'value', 'fieldValues']);
  for (const r of rows) ws.addRow(['', r.env, r.type, r.keyName ?? '', r.value ?? '', r.fieldValues ?? '']);
  return wb.xlsx.writeBuffer();
}

async function run(A) {
  const stack = (await req(A, 'POST', '/infra/integration-types', { name: `${P} Stack`, behavior: 'custom_fields',
    fields: [{ key: 'php', label: 'PHP', possibleValues: [], avoidableValues: [] }, { key: 'cms', label: 'CMS', possibleValues: [], avoidableValues: [] }] })).data;
  const kv = (await req(A, 'POST', '/infra/integration-types', { name: `${P} KV`, behavior: 'key_value' })).data;
  made.types.push(stack.id, kv.id);
  const pr = (await req(A, 'POST', '/infra/projects', { name: `${P} Project`, status: 'active' })).data;
  made.projects.push(pr.id);
  const envA = (await req(A, 'POST', '/infra/environments', { projectId: pr.id, type: 'live', url: 'https://intscreen-a.example.com' })).data;
  const envB = (await req(A, 'POST', '/infra/environments', { projectId: pr.id, type: 'live', url: 'https://intscreen-b.example.com' })).data;
  const i1 = (await req(A, 'POST', '/infra/integrations', { environmentId: envA.id, integrationTypeId: stack.id, fieldValues: { php: '8.3', cms: 'WordPress' } })).data;
  const i2 = (await req(A, 'POST', '/infra/integrations', { environmentId: envB.id, integrationTypeId: kv.id, keyName: 'region', value: 'eu-west' })).data;

  console.log('\n— the list (what the screen shows)');
  const list = (await req(A, 'GET', '/infra/integrations')).data;
  const row = list.find((x) => x.id === i1.id);
  check('row carries environment URL and project', row?.environment?.url === envA.url && row?.environment?.project?.name === `${P} Project`, row?.environment);
  check('row carries a readable values summary', row?.valuesSummary === 'PHP 8.3 · CMS WordPress', row?.valuesSummary);

  console.log('\n— export → import → export round trip (the screen\'s import-compatible export)');
  const ex1 = await exportScreen(A, [i1.id, i2.id]);
  let r = await importXlsx(A, ex1);
  check('re-import of the export → 2 updated, 0 created, 0 errors', r.status === 201 && r.data.updated === 2 && r.data.created === 0 && !r.data.errors?.length, r.data);
  const ex2 = await exportScreen(A, [i1.id, i2.id]);
  const [a, b] = [await rowsOf(ex1), await rowsOf(ex2)];
  check('second export is identical to the first', JSON.stringify(a) === JSON.stringify(b), { a: a.slice(0, 3), b: b.slice(0, 3) });
  const after = (await req(A, 'GET', `/infra/integrations/${i1.id}`)).data;
  check('values still an object after the round trip', typeof after.fieldValues === 'object' && after.fieldValues.php === '8.3', after.fieldValues);
  const count = (await req(A, 'GET', '/infra/integrations')).data.filter((x) => [envA.id, envB.id].includes(x.environmentId)).length;
  check('no duplicates created', count === 2, count);

  console.log('\n— duplicate protection');
  r = await importXlsx(A, await newRowsFile([{ env: envA.url, type: stack.name, fieldValues: '{"php":"8.2"}' }]));
  check('new Stack row for an environment that has one → refused with a clear message', r.data.created === 0 && r.data.skipped === 1 && /already has a .* integration \(one per environment\)/.test((r.data.errors ?? []).join(' ')), r.data);
  r = await importXlsx(A, await newRowsFile([{ env: envB.url, type: stack.name, fieldValues: '{"php":"7.4"}' }]));
  check('new Stack row for an environment without one → created', r.data.created === 1 && !r.data.errors?.length, r.data);
  r = await importXlsx(A, await newRowsFile([{ env: envB.url, type: kv.name, keyName: 'tier', value: 'gold' }]));
  check('a second key/value integration on the same environment is allowed', r.data.created === 1 && !r.data.errors?.length, r.data);

  console.log('\n— an environment URL that matches two environments is refused, not guessed');
  const envDup = (await req(A, 'POST', '/infra/environments', { projectId: pr.id, type: 'staging', url: 'https://intscreen-a.example.com' })).data;
  r = await importXlsx(A, await newRowsFile([{ env: 'https://INTSCREEN-A.example.com', type: kv.name, keyName: 'x', value: 'y' }]));
  check('ambiguous URL → row skipped with "matches more than one record"', r.data.created === 0 && r.data.skipped === 1 && /matches more than one record/.test((r.data.errors ?? []).join(' ')), r.data);
  await req(A, 'DELETE', `/infra/environments/${envDup.id}`);
  r = await importXlsx(A, await newRowsFile([{ env: 'https://intscreen-a.example.com', type: kv.name, keyName: 'x', value: 'y' }]));
  check('after removing the duplicate the same row imports', r.data.created === 1 && !r.data.errors?.length, r.data);

  console.log('\n— permissions');
  const viewer = await mkUser(A, 'viewer', ['infra.integrations.viewer']);
  const editor = await mkUser(A, 'editor', ['infra.integrations.editor']);
  check('viewer can list integrations', (await req(viewer, 'GET', '/infra/integrations')).status === 200);
  check('viewer cannot import (403)', (await importXlsx(viewer, await newRowsFile([{ env: envB.url, type: kv.name, keyName: 'v', value: 'v' }]))).status === 403);
  check('viewer cannot delete (403)', (await req(viewer, 'DELETE', `/infra/integrations/${i2.id}`)).status === 403);
  r = await importXlsx(editor, await newRowsFile([{ env: envB.url, type: kv.name, keyName: 'e', value: 'e' }]));
  check('editor can import (create permission)', r.status === 201 && r.data.created === 1, r);
  check('editor cannot delete (403)', (await req(editor, 'DELETE', `/infra/integrations/${i2.id}`)).status === 403);
  const before = (await req(A, 'GET', '/infra/integrations')).data.filter((x) => [envA.id, envB.id].includes(x.environmentId)).length;
  check('admin deletes one integration', (await req(A, 'DELETE', `/infra/integrations/${i2.id}`)).status === 200);
  const left = (await req(A, 'GET', '/infra/integrations')).data.filter((x) => [envA.id, envB.id].includes(x.environmentId));
  check('…exactly one removed, the others untouched', left.length === before - 1 && !left.some((x) => x.id === i2.id) && left.some((x) => x.id === i1.id), { before, after: left.length });
}

async function cleanup(A) {
  for (const id of made.projects) await req(A, 'DELETE', `/infra/projects/${id}`); // cascades envs + integrations
  for (const id of made.types) await req(A, 'DELETE', `/infra/integration-types/${id}`);
  for (const id of made.users) await req(A, 'DELETE', `/users/${id}`);
}

(async () => {
  const A = await login(ADMIN.email, ADMIN.password);
  try { await run(A); }
  catch (e) { fail++; fails.push(`crashed: ${e.message}`); console.error(e); }
  finally { await cleanup(A); }
  console.log(`\n${fail ? '❌' : '✅'} integrations-screen: ${pass} passed, ${fail} failed`);
  if (fail) { console.log('Failed:\n- ' + fails.join('\n- ')); process.exit(1); }
})();
