const test = require('node:test');
const assert = require('node:assert/strict');
const reportsApi = require('../src/citizen-reports.js');

function memoryStorage(initial = '[]') {
  const data = new Map([[reportsApi.STORAGE_KEY, initial]]);
  return { getItem: key => data.get(key) ?? null, setItem: (key, value) => data.set(key, value), data };
}
const point = { lat: -0.2537, lng: -79.1762, x: 0, z: 0 };

test('reportes: admite los tres tipos y exige coordenadas válidas', () => {
  for (const type of Object.keys(reportsApi.TYPES)) {
    assert.equal(reportsApi.create({ storage: memoryStorage() }).add({ type, location: point }).type, type);
  }
  const api = reportsApi.create({ storage: memoryStorage() });
  assert.throws(() => api.add({ type: 'fire', location: point }), /tipo/i);
  assert.throws(() => api.add({ type: 'flood', location: { ...point, lat: 91 } }), /ubicación/i);
});

test('reportes: persiste y vuelve a cargar los datos locales', () => {
  const storage = memoryStorage();
  const api = reportsApi.create({ storage });
  const created = api.add({ type: 'flood', description: 'Agua en la calle', location: point, createdAt: 1700000000000 });
  assert.equal(created.verified, false);
  const restored = reportsApi.create({ storage }).getReports();
  assert.equal(restored.length, 1);
  assert.equal(restored[0].description, 'Agua en la calle');
  assert.deepEqual(restored[0].location, point);
});

test('reportes: emite creación, edición y eliminación para sincronizar el mapa', () => {
  const events = [];
  const api = reportsApi.create({ storage: memoryStorage(), onChange: event => events.push(event.type) });
  const report = api.add({ type: 'flood', location: point });
  api.update(report.id, { type: 'landslide', location: { ...point, x: 30 }, description: 'Talud' });
  assert.equal(api.getReports()[0].location.x, 30);
  assert.equal(api.getReports()[0].type, 'landslide');
  assert.equal(api.remove(report.id), true);
  assert.deepEqual(events, ['created', 'updated', 'deleted']);
  assert.equal(api.getReports().length, 0);
});

test('reportes: valida tipo, formato y tamaño de imagen antes de procesarla', () => {
  assert.deepEqual(reportsApi.validatePhotoInfo(null), { ok: true });
  assert.equal(reportsApi.validatePhotoInfo({ type: 'image/png', size: 1024 }).ok, true);
  assert.match(reportsApi.validatePhotoInfo({ type: 'text/plain', size: 100 }).reason, /JPG, PNG o WebP/);
  assert.match(reportsApi.validatePhotoInfo({ type: 'image/jpeg', size: reportsApi.MAX_PHOTO_BYTES + 1 }).reason, /5 MB/);
  assert.equal(reportsApi.validPhotoData('data:image/jpeg;base64,YWJj'), true);
  assert.equal(reportsApi.validPhotoData('https://example.com/foto.jpg'), false);
  assert.throws(() => reportsApi.create({ storage: memoryStorage() }).add({ type: 'flood', location: point, photo: 'https://example.com/foto.jpg' }), /foto procesada/i);
});

test('reportes: una alcantarilla reduce drenaje de forma localizada y acotada', () => {
  const drain = { type: 'drain', location: point };
  const flood = { type: 'flood', location: { ...point, x: 250 } };
  const slide = { type: 'landslide', location: { ...point, z: 250 } };
  assert.equal(reportsApi.drainageMultiplierAt([drain], 1000, 1000, 150), 1);
  assert.ok(reportsApi.drainageMultiplierAt([drain], 0, 0, 150) > 1);
  assert.equal(reportsApi.drainageMultiplierAt([flood, slide], 0, 0, 150), 1);
  assert.ok(reportsApi.drainageMultiplierAt([drain, drain, drain, drain], 0, 0, 150) <= 1.8);
});
