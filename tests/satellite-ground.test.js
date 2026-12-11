const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const Sat = require('../src/satellite-ground.js');

// Recuadro de app.js (SD_BOUNDS): el modelo cubre ±1500 m alrededor del centro
const SD_BOUNDS = { south: -0.267304, west: -79.189754, north: -0.240164, east: -79.162814 };
const MODEL = { minX: -1500, maxX: 1500, minZ: -1500, maxZ: 1500 };

test('ubicación: el modelo cae exactamente sobre Santo Domingo', () => {
  const c = Sat.modelToLatLng(0, 0);
  assert.equal(c.lat, Sat.CENTER.lat); assert.equal(c.lng, Sat.CENTER.lng);
  const g = Sat.boundsToLatLng(MODEL);
  ['north', 'south', 'west', 'east'].forEach(k => assert.ok(Math.abs(g[k] - SD_BOUNDS[k]) < 0.0003, k + ': ' + g[k]));
  assert.ok(g.north > g.south && g.east > g.west, 'norte arriba, este a la derecha');
});

test('mosaicos: cubren todo el recuadro con el recorte justo', () => {
  assert.deepEqual(Sat.worldPx(0, 0, 0), { x: 128, y: 128 });
  const geo = Sat.boundsToLatLng(MODEL);
  const p = Sat.plan(geo, 17);
  assert.equal(p.tiles.length, p.cols * p.rows);
  assert.ok(p.cols >= 10 && p.cols <= 12, 'unos 11 mosaicos por lado en zoom 17: ' + p.cols);
  assert.ok(p.crop.x >= 0 && p.crop.x < 256 && p.crop.y >= 0 && p.crop.y < 256);
  assert.ok(p.crop.x + p.crop.w <= p.cols * 256 && p.crop.y + p.crop.h <= p.rows * 256, 'el recorte cabe');
  assert.ok(Math.abs(p.crop.w / p.crop.h - 1) < 0.02, 'zona cuadrada (3 × 3 km)');
  assert.ok(Sat.plan(geo, 16).tiles.length < p.tiles.length / 3, 'celular: muchos menos mosaicos');
});

test('textura: norte arriba, oeste a la izquierda', () => {
  assert.deepEqual(Sat.uvFor(-1500, -1500, MODEL), [0, 1], 'noroeste');
  assert.deepEqual(Sat.uvFor(1500, 1500, MODEL), [1, 0], 'sureste');
  assert.deepEqual(Sat.uvFor(0, 0, MODEL), [0.5, 0.5]);
});

test('calidad: menos datos en celular y respeta el máximo de la tarjeta gráfica', () => {
  assert.deepEqual(Sat.quality(false, 16384), { zoom: 17, size: 2048 });
  assert.deepEqual(Sat.quality(true, 16384), { zoom: 16, size: 1024 });
  assert.equal(Sat.quality(false, 1024).size, 1024);
  assert.match(Sat.SOURCES.esri.url(17, 1, 2), /tile\/17\/2\/1$/, 'Esri usa z/y/x');
  assert.match(Sat.SOURCES.sentinel.url(16, 1, 2), /\/16\/2\/1\.jpg$/);
});

// ---------- instancia con objetos falsos (sin navegador) ----------
function fakes() {
  const THREE = {
    CanvasTexture: function (c) { this.image = c; this.disposed = false; this.dispose = () => { this.disposed = true; }; },
    BufferAttribute: function (a, n) { this.array = a; this.itemSize = n; },
    sRGBEncoding: 3001
  };
  const xs = [-1500, 1500, -1500, 1500], zs = [-1500, -1500, 1500, 1500];
  const attrs = { position: { count: 4, getX: i => xs[i], getY: () => 0, getZ: i => zs[i] } };
  const geometry = { getAttribute: n => attrs[n] || null, setAttribute: (n, a) => { attrs[n] = a; }, deleteAttribute: n => { delete attrs[n]; } };
  const material = { map: null, vertexColors: true, roughness: 0.97, needsUpdate: false, color: { hex: 0xffffff, getHex() { return this.hex; }, setHex(h) { this.hex = h; } } };
  const covers = ['Paved areas', 'Trails', 'Roads'].map(name => ({ isMesh: true, name, visible: true }));
  const cityRoot = { traverse: fn => covers.forEach(fn) };
  const canvas = (w, h) => ({ width: w, height: h, getContext: () => ({ fillRect() {}, drawImage() {}, set fillStyle(v) {} }) });
  const store = {}; const storage = { getItem: k => (k in store ? store[k] : null), setItem: (k, v) => { store[k] = v; } };
  return { THREE, terrain: { geometry, material }, attrs, material, covers, cityRoot, canvas, store, storage };
}

test('instancia: pone la foto, oculta las capas planas y al apagar deja todo igual', async () => {
  const f = fakes(); const urls = [];
  const sat = Sat.create({ THREE: f.THREE, terrain: f.terrain, cityRoot: f.cityRoot, storage: f.storage, mobile: true,
    makeCanvas: f.canvas, loadImage: async url => { urls.push(url); return {}; } });
  assert.equal(await sat.ready, true);
  assert.ok(urls.every(u => u.includes('arcgisonline')), 'fuente principal: Esri');
  assert.ok(f.material.map && f.material.vertexColors === false, 'foto en el suelo');
  assert.equal(f.attrs.uv.itemSize, 2);
  assert.deepEqual(f.covers.map(c => c.visible), [false, false, true], 'oculta pavimento y senderos; las calles quedan');
  assert.equal(f.store['ecotwin-satellite'], '1');
  const tex = f.material.map;
  sat.disable();
  assert.equal(f.material.map, null); assert.equal(f.material.vertexColors, true); assert.equal(f.material.roughness, 0.97);
  assert.equal(f.attrs.uv, undefined, 'sin coordenadas extra');
  assert.ok(tex.disposed, 'libera la memoria de la foto');
  assert.deepEqual(f.covers.map(c => c.visible), [true, true, true]);
  assert.equal(f.store['ecotwin-satellite'], '0', 'recuerda que se apagó');
});

test('instancia: si Esri falla usa Sentinel-2; si todo falla, el mapa sigue igual', async () => {
  const f = fakes();
  const sat = Sat.create({ THREE: f.THREE, terrain: f.terrain, mobile: true, makeCanvas: f.canvas, storage: f.storage,
    loadImage: async url => { if (url.includes('arcgisonline')) throw new Error('caído'); return {}; } });
  assert.equal(await sat.ready, true);
  assert.equal(sat.getState().source, 'sentinel');

  const g = fakes();
  const off = Sat.create({ THREE: g.THREE, terrain: g.terrain, mobile: true, makeCanvas: g.canvas, storage: g.storage,
    loadImage: async () => { throw new Error('sin internet'); } });
  assert.equal(await off.ready, false);
  assert.equal(g.material.map, null); assert.equal(g.material.vertexColors, true);
  assert.match(off.getState().error, /No se pudo cargar/);
});

test('instancia: respeta si la persona lo apagó antes', async () => {
  const f = fakes(); f.store['ecotwin-satellite'] = '0';
  let calls = 0;
  const sat = Sat.create({ THREE: f.THREE, terrain: f.terrain, mobile: true, makeCanvas: f.canvas, storage: f.storage, loadImage: async () => { calls++; return {}; } });
  assert.equal(await sat.ready, false);
  assert.equal(calls, 0, 'no descarga nada');
});

test('integración: se carga en la página y se conecta al terreno', () => {
  const read = f => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');
  const html = read('index.html');
  assert.ok(html.indexOf('src/satellite-ground.js') < html.indexOf('src/integration/forecast-integration.js'));
  assert.ok(html.includes('src/satellite-ground.css'));
  assert.match(read('src/integration/forecast-integration.js'), /modules\.SatelliteGround\.create/);
});
