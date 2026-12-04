/**
 * Excel import of JSON columns — run against a local app on a scratch DB:
 *   QA_BASE=http://127.0.0.1:3035/api/v1 node qa/import-json.mjs
 * Export writes JSON columns (integration fieldValues, integration-type fields, server components) as
 * JSON text; import must store them as JSON objects/arrays again, not as JSON strings. Round-trips
 * export → import for integrations and integration types, imports server components (valid, invalid,
 * blank) and reads the stored JSON type back through the API. Made-up "QA Test ImportJson" data only;
 * deletes everything it creates.
 */
import { createRequire } from 'module';
import { dirname, join } from 'path';
import { fileURLToPath } from 'url';

const require = createRequire(join(dirname(fileURLToPath(import.meta.url)), '../apps/api/package.json'));
const ExcelJS = require('exceljs');

const BASE = process.env.QA_BASE || 'http://localhost:3035/api/v1';
const ADMIN = { email: 'admin@infra-v2.local', password: 'Admin@123' };
const P = 'QA Test ImportJson';
let pass = 0, fail = 0;
const fails = [];
const made = { projects: [], servers: [], types: [] };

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
async function exportXlsx(t, resource) {
  const r = await fetch(`${BASE}/data/${resource}/export`, { headers: { Authorization: `Bearer ${t}` } });
  if (r.status !== 200) throw new Error(`export ${resource}: ${r.status}`);
  return Buffer.from(await r.arrayBuffer());
}
async function importXlsx(t, resource, buffer) {
  const fd = new FormData();
  fd.append('file', new Blob([buffer]), 'import.xlsx');
  const r = await fetch(`${BASE}/data/${resource}/import`, { method: 'POST', headers: { Authorization: `Bearer ${t}` }, body: fd });
  return { status: r.status, data: await r.json().catch(() => null) };
}
/** keep only the header row + rows whose `col` matches `keep` (so the test never touches other data) */
async function onlyRows(buffer, col, keep) {
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(buffer);
  const ws = wb.worksheets[0];
  const header = [];
  ws.getRow(1).eachCell((c, i) => { header[i] = String(c.value ?? ''); });
  const ci = header.indexOf(col);
  if (ci < 0) throw new Error(`no column ${col} in export (have: ${header.filter(Boolean).join(', ')})`);
  for (let i = ws.rowCount; i >= 2; i--) if (!keep(ws.getRow(i).getCell(ci).value)) ws.spliceRows(i, 1);
  return { wb, ws, header };
}

async function run(A) {
  console.log('\n— integration type fields + integration fieldValues: export → import round trip');
  const type = await req(A, 'POST', '/infra/integration-types', {
    name: `${P} Stack`, behavior: 'custom_fields',
    fields: [{ key: 'php', label: 'PHP', possibleValues: [], avoidableValues: [] }, { key: 'cms', label: 'CMS', possibleValues: [], avoidableValues: [] }],
  });
  check('integration type created', type.status === 201, type);
  made.types.push(type.data.id);
  const pr = await req(A, 'POST', '/infra/projects', { name: `${P} Project`, status: 'active' });
  made.projects.push(pr.data.id);
  const env = await req(A, 'POST', '/infra/environments', { projectId: pr.data.id, type: 'live', url: 'https://importjson.example.com' });
  // a second environment for the "new row" case: Stack-type integrations are one per environment
  const env2 = await req(A, 'POST', '/infra/environments', { projectId: pr.data.id, type: 'live', url: 'https://importjson2.example.com' });
  const integ = await req(A, 'POST', '/infra/integrations', { environmentId: env.data.id, integrationTypeId: type.data.id, fieldValues: { php: '8.3', cms: 'WordPress' } });
  check('integration created with fieldValues object', integ.status === 201 && integ.data.fieldValues?.php === '8.3', integ);

  // integrations: export, keep only ours, import back (matched by importUid → update)
  const uid = (v) => String(v ?? '').includes(integ.data.importUid);
  check('integration has an importUid (exports match rows by it)', !!integ.data.importUid, integ.data);
  let { wb } = await onlyRows(await exportXlsx(A, 'infra.integrations'), 'importUid', uid);
  let res = await importXlsx(A, 'infra.integrations', await wb.xlsx.writeBuffer());
  check('re-import of the exported integration → 1 updated, 0 errors', res.status === 201 && res.data.updated === 1 && !res.data.errors?.length, res.data);
  let after = await req(A, 'GET', `/infra/integrations/${integ.data.id}`);
  check('fieldValues is still an object after import (not JSON text)', after.data && typeof after.data.fieldValues === 'object' && after.data.fieldValues?.php === '8.3' && after.data.fieldValues?.cms === 'WordPress', after.data?.fieldValues);

  // a brand-new integration row from a file: fieldValues typed as JSON text in the sheet
  ({ wb } = await onlyRows(await exportXlsx(A, 'infra.integrations'), 'importUid', uid));
  const ws = wb.worksheets[0];
  const header = []; ws.getRow(1).eachCell((c, i) => { header[i] = String(c.value ?? ''); });
  const src = ws.getRow(2);
  const row = ws.getRow(3);
  header.forEach((h, i) => { if (h && h !== 'importUid') row.getCell(i).value = src.getCell(i).value; });
  row.getCell(header.indexOf('fieldValues')).value = '{"php":"8.2","cms":"Laravel"}';
  row.getCell(header.indexOf('environment')).value = env2.data.url;
  row.commit();
  // and a row with broken JSON: must be skipped with a clear error, not stored as text
  const bad = ws.getRow(4);
  header.forEach((h, i) => { if (h && h !== 'importUid') bad.getCell(i).value = src.getCell(i).value; });
  bad.getCell(header.indexOf('fieldValues')).value = '{php: 8.1';
  bad.commit();
  ws.spliceRows(2, 1); // drop the original row so only the two new rows import
  res = await importXlsx(A, 'infra.integrations', await wb.xlsx.writeBuffer());
  check('new row created, broken-JSON row skipped with a clear error', res.status === 201 && res.data.created === 1 && res.data.skipped === 1 && /fieldValues is not valid JSON/.test((res.data.errors ?? []).join(' ')), res.data);
  const list = (await req(A, 'GET', '/infra/integrations')).data;
  const rows = Array.isArray(list) ? list : (list?.data ?? []);
  const created = rows.find((x) => x.environmentId === env2.data.id);
  check('imported fieldValues stored as an object', created && typeof created.fieldValues === 'object' && created.fieldValues?.php === '8.2' && created.fieldValues?.cms === 'Laravel', created?.fieldValues ?? rows);

  // integration types: export → import keeps `fields` an array
  ({ wb } = await onlyRows(await exportXlsx(A, 'infra.integration-types'), 'importUid', (v) => String(v ?? '').includes(type.data.importUid)));
  res = await importXlsx(A, 'infra.integration-types', await wb.xlsx.writeBuffer());
  check('re-import of the exported integration type → 1 updated, 0 errors', res.status === 201 && res.data.updated === 1 && !res.data.errors?.length, res.data);
  const t2 = await req(A, 'GET', `/infra/integration-types/${type.data.id}`);
  check('integration type fields still an array after import', Array.isArray(t2.data?.fields) && t2.data.fields.length === 2 && t2.data.fields[0].key === 'php', t2.data?.fields);

  console.log('\n— server components (JSON array): valid, invalid, blank');
  const wb2 = new ExcelJS.Workbook();
  const s2 = wb2.addWorksheet('Servers');
  s2.addRow(['serverName', 'components']);
  s2.addRow([`${P} srv valid`, '[{"name":"nginx","version":"1.24"}]']);
  s2.addRow([`${P} srv broken`, '[{"name":"nginx"']);
  s2.addRow([`${P} srv blank`, '']);
  res = await importXlsx(A, 'infra.servers', await wb2.xlsx.writeBuffer());
  check('servers: 2 created, broken one skipped with an error', res.status === 201 && res.data.created === 2 && res.data.skipped === 1 && /components is not valid JSON/.test((res.data.errors ?? []).join(' ')), res.data);
  const servers = (await req(A, 'GET', '/infra/servers')).data;
  const sl = Array.isArray(servers) ? servers : (servers?.data ?? []);
  const valid = sl.find((x) => x.serverName === `${P} srv valid`);
  const blank = sl.find((x) => x.serverName === `${P} srv blank`);
  for (const x of sl.filter((y) => String(y.serverName).startsWith(P))) made.servers.push(x.id);
  check('components stored as an array', Array.isArray(valid?.components) && valid.components[0]?.name === 'nginx', valid?.components);
  check('blank components stored as empty (null)', blank && blank.components == null, blank?.components);
  check('broken row not created', !sl.some((x) => x.serverName === `${P} srv broken`));
}

async function cleanup(A) {
  for (const id of made.projects) await req(A, 'DELETE', `/infra/projects/${id}`); // cascades env + integrations
  for (const id of made.servers) await req(A, 'DELETE', `/infra/servers/${id}`);
  for (const id of made.types) await req(A, 'DELETE', `/infra/integration-types/${id}`);
}

(async () => {
  const r = await req(null, 'POST', '/auth/login', ADMIN);
  const A = r.data?.accessToken;
  if (!A) throw new Error('admin login failed');
  try { await run(A); }
  catch (e) { fail++; fails.push(`crashed: ${e.message}`); console.error(e); }
  finally { await cleanup(A); }
  console.log(`\n${fail ? '❌' : '✅'} import-json: ${pass} passed, ${fail} failed`);
  if (fail) { console.log('Failed:\n- ' + fails.join('\n- ')); process.exit(1); }
})();
