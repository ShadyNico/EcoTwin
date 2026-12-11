const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const Shared = require('../src/shared-reports.js');
const Reports = require('../src/citizen-reports.js');

const SCHEMA = fs.readFileSync(path.join(__dirname, '..', 'db', 'schema.sql'), 'utf8');
const core = () => import('../server/reports-core.mjs');

// D1 de prueba sobre la SQLite que trae Node (mismo motor que Cloudflare D1).
let sqlite = null;
try { sqlite = require('node:sqlite'); } catch (e) { /* Node < 22: se omiten las pruebas con base de datos */ }
const needsDb = sqlite ? test : test.skip;
function fakeD1() {
  const db = new sqlite.DatabaseSync(':memory:');
  db.exec(SCHEMA);
  return {
    prepare(sql) {
      let args = [];
      const st = {
        bind(...a) { args = a; return st; },
        async all() { return { results: db.prepare(sql).all(...args).map(r => ({ ...r })) }; },
        async first() { const r = db.prepare(sql).get(...args); return r ? { ...r } : null; },
        async run() { db.prepare(sql).run(...args); return { success: true }; }
      };
      return st;
    }
  };
}

const TOKEN_A = 'a'.repeat(32), TOKEN_B = 'b'.repeat(32);
const LOC = { lat: -0.2537, lng: -79.1763, x: 10, z: -20 };
const PHOTO = 'data:image/jpeg;base64,/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAgGBgcGBQgHBwcJCQgKDBQNDAsLDBkSEw8UHR8eHR8=';
function req(method, url, { token, ip = '1.1.1.1', body } = {}) {
  const headers = { 'CF-Connecting-IP': ip };
  if (token) headers['X-EcoTwin-Author'] = token;
  if (body) headers['Content-Type'] = 'application/json';
  return new Request('https://ecotwin.test' + url, { method, headers, body: body ? JSON.stringify(body) : undefined });
}

// ---------------------------------------------------------------------------
// Validación (sin base de datos)
// ---------------------------------------------------------------------------
test('validación: tipos, texto, ubicación en el cantón y foto', async () => {
  const { validateReport } = await core();
  assert.ok(validateReport({ type: 'flood', description: 'Agua', location: LOC }).value);
  assert.match(validateReport({ type: 'tsunami', location: LOC }).error, /Tipo/);
  assert.match(validateReport({ type: 'flood', description: 'x'.repeat(281), location: LOC }).error, /280/);
  assert.match(validateReport({ type: 'flood', location: { ...LOC, lat: -2.19, lng: -79.88 } }).error, /fuera del cantón/, 'Guayaquil no');
  assert.match(validateReport({ type: 'flood', location: LOC, photo: 'data:text/html;base64,PHNjcmlwdD4=' }).error, /JPEG/);
  assert.match(validateReport({ type: 'flood', location: LOC, photo: 'data:image/jpeg;base64,' + 'A'.repeat(1_500_000) }).error, /muy grande/);
  assert.deepEqual(validateReport({ description: 'solo texto' }, true).value, { description: 'solo texto' }, 'edición parcial');
});

test('almacenamiento: detecta qué se creó, editó y borró', () => {
  const a = { id: 'r1', updatedAt: 1, type: 'flood', description: '', location: LOC, photo: null };
  const b = { id: 'r2', updatedAt: 1, type: 'drain', description: '', location: LOC, photo: null };
  const d = Shared.diffReports([a, b], [{ ...a, updatedAt: 2, description: 'nuevo' }, { id: 'r3', updatedAt: 1 }]);
  assert.deepEqual(d.created.map(r => r.id), ['r3']);
  assert.deepEqual(d.updated.map(u => u.after.id), ['r1']);
  assert.deepEqual(d.removed.map(r => r.id), ['r2']);
});

// ---------------------------------------------------------------------------
// API con base de datos
// ---------------------------------------------------------------------------
needsDb('API: crear, listar, foto, editar y borrar solo lo propio', async () => {
  const { handleCreate, handleList, handleUpdate, handleDelete, handlePhoto } = await core();
  const env = { DB: fakeD1() };
  const created = await handleCreate(req('POST', '/api/reports', { token: TOKEN_A, body: { id: 'report-1796900000000-abc123', type: 'flood', description: 'Calle con agua', location: LOC, photo: PHOTO } }), env);
  assert.equal(created.status, 201);
  const { report } = await created.json();
  assert.equal(report.mine, true);
  assert.match(report.photo, /^\/api\/reports\/report-1796900000000-abc123\/photo\?v=\d+$/);

  const listB = await (await handleList(req('GET', '/api/reports', { token: TOKEN_B }), env)).json();
  assert.equal(listB.reports.length, 1, 'otra persona lo ve');
  assert.equal(listB.reports[0].mine, false);
  assert.equal(JSON.stringify(listB).includes('author_hash'), false, 'no se exponen hashes');
  assert.equal(JSON.stringify(listB).includes('base64'), false, 'la lista no incluye fotos pesadas');

  const photo = await handlePhoto(req('GET', '/x'), env, report.id);
  assert.equal(photo.headers.get('Content-Type'), 'image/jpeg');
  assert.ok((await photo.arrayBuffer()).byteLength > 10);

  const editByB = await handleUpdate(req('PUT', '/x', { token: TOKEN_B, body: { description: 'hackeado' } }), env, report.id);
  assert.equal(editByB.status, 403, 'B no puede editar el de A');
  const delByB = await handleDelete(req('DELETE', '/x', { token: TOKEN_B }), env, report.id);
  assert.equal(delByB.status, 403, 'B no puede borrar el de A');

  const editByA = await handleUpdate(req('PUT', '/x', { token: TOKEN_A, body: { type: 'drain', description: 'Alcantarilla tapada' } }), env, report.id);
  const edited = (await editByA.json()).report;
  assert.equal(edited.type, 'drain');
  assert.ok(edited.photo, 'editar sin tocar la foto la conserva');

  assert.equal((await handleDelete(req('DELETE', '/x', { token: TOKEN_A }), env, report.id)).status, 204);
  assert.equal((await (await handleList(req('GET', '/api/reports'), env)).json()).reports.length, 0);
});

needsDb('API: sin clave anónima no se crea y hay límite de reportes por hora', async () => {
  const { handleCreate, LIMITS } = await core();
  const env = { DB: fakeD1() };
  assert.equal((await handleCreate(req('POST', '/api/reports', { body: { type: 'flood', location: LOC } }), env)).status, 401);
  for (let i = 0; i < LIMITS.maxCreatesPerHour; i++) {
    assert.equal((await handleCreate(req('POST', '/api/reports', { token: TOKEN_A, ip: '9.9.9.9', body: { type: 'flood', location: LOC } }), env)).status, 201);
  }
  const blocked = await handleCreate(req('POST', '/api/reports', { token: TOKEN_A, ip: '9.9.9.9', body: { type: 'flood', location: LOC } }), env);
  assert.equal(blocked.status, 429);
  assert.match((await blocked.json()).error, /límite/);
  assert.equal((await handleCreate(req('POST', '/api/reports', { token: TOKEN_B, ip: '8.8.8.8', body: { type: 'flood', location: LOC } }), env)).status, 201, 'otra conexión sí puede');
});

needsDb('API: sin base de datos configurada responde 503 (la página pasa a modo local)', async () => {
  const { handleList } = await core();
  assert.equal((await handleList(req('GET', '/api/reports'), {})).status, 503);
});

// ---------------------------------------------------------------------------
// De punta a punta: dos navegadores compartiendo reportes
// ---------------------------------------------------------------------------
function memoryStorage() { const m = new Map(); return { getItem: k => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)) }; }
async function fetchToApi(env, ip) {
  const { handleList, handleCreate, handleUpdate, handleDelete } = await core();
  return async (url, init) => {
    const headers = Object.assign({ 'CF-Connecting-IP': ip }, init.headers);
    const request = new Request('https://ecotwin.test' + url, { method: init.method, headers, body: init.body });
    const id = decodeURIComponent((url.match(/^\/api\/reports\/([^/?]+)/) || [])[1] || '');
    if (init.method === 'GET') return handleList(request, env);
    if (init.method === 'POST') return handleCreate(request, env);
    if (init.method === 'PUT') return handleUpdate(request, env, id);
    if (init.method === 'DELETE') return handleDelete(request, env, id);
    return new Response('no', { status: 405 });
  };
}
const noTimers = { setInterval: () => 1, clearInterval: () => {} };

needsDb('dos personas: lo que reporta A lo ve B, y B no puede borrarlo', async () => {
  const env = { DB: fakeD1() };
  const errorsB = [];
  let remoteB = 0;
  const storeA = Shared.createStore({ ...noTimers, storage: memoryStorage(), fetchImpl: await fetchToApi(env, '1.1.1.1') });
  const storeB = Shared.createStore({ ...noTimers, storage: memoryStorage(), fetchImpl: await fetchToApi(env, '2.2.2.2'), onError: e => errorsB.push(e), onRemoteChange: () => remoteB++ });
  await storeA.start(); await storeB.start();
  assert.equal(storeA.mode(), 'shared');

  // A reporta usando el módulo de reportes real, con el almacenamiento compartido
  const appA = Reports.create({ storage: storeA, canModify: r => storeA.canModify(r) });
  const appB = Reports.create({ storage: storeB, canModify: r => storeB.canModify(r) });
  const r = appA.add({ type: 'flood', description: 'Calle Tsáchila inundada', location: LOC, photo: null });
  await storeA.whenIdle();

  await storeB.refresh();
  assert.ok(remoteB >= 1, 'B recibió novedades');
  const seenByB = appB.reload();
  assert.equal(seenByB.length, 1);
  assert.equal(seenByB[0].description, 'Calle Tsáchila inundada');
  assert.equal(storeB.canModify(seenByB[0]), false, 'B no ve los botones de editar/eliminar');
  assert.equal(storeA.canModify(appA.reload()[0]), true, 'A sí puede modificar el suyo');

  // Aunque B lo intentara, el servidor lo impide y el reporte vuelve
  appB.remove(r.id);
  await storeB.whenIdle();
  assert.ok(errorsB.some(e => /Solo quien creó/.test(e)));
  assert.equal(appB.reload().length, 1, 'el reporte sigue ahí');
});

test('sin API (por ejemplo con http-server en local) funciona en modo local como antes', async () => {
  const storage = memoryStorage();
  const modes = [];
  const htmlPage = async () => new Response('<!doctype html><title>EcoTwin</title>', { status: 200, headers: { 'Content-Type': 'text/html' } });
  const store = Shared.createStore({ ...noTimers, storage, fetchImpl: htmlPage, onModeChange: m => modes.push(m) });
  await store.start();
  assert.equal(store.mode(), 'local');
  assert.deepEqual(modes, ['local']);
  assert.match(store.texts().callout, /Modo local/);
  const app = Reports.create({ storage: store, canModify: r => store.canModify(r) });
  app.add({ type: 'drain', location: LOC });
  assert.equal(JSON.parse(storage.getItem(Shared.LOCAL_KEY)).length, 1, 'se guarda en el navegador');
  assert.equal(store.canModify(app.getReports()[0]), true);
});

test('módulo de reportes: acepta la URL de una foto compartida y no otras', () => {
  assert.equal(Reports.validPhotoData('/api/reports/report-1796900000000-abc123/photo?v=1796900000000'), true);
  assert.equal(Reports.validPhotoData('https://otro-sitio.com/foto.jpg'), false);
  assert.equal(Reports.validPhotoData('javascript:alert(1)'), false);
});
