const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const FP = require('../src/flood-points.js');
const read = f => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');
const places = JSON.parse(read('assets/santo-domingo-places.json'));

test('puntos: junta el sector y los puntos bajos, ordenados por profundidad', () => {
  const st = {
    sector: { x: 0, z: 0, radius: 300, depth: 0.4, y: 500 },
    runs: [
      { x: 20, z: 10, radius: 40, depth: 0.2 },      // pegado al centro: se une
      { x: 400, z: 0, radius: 50, depth: 0.55 },
      { x: -300, z: 200, radius: 30, depth: 0.01 }   // casi seco: no cuenta
    ]
  };
  const pts = FP.collectPoints(st);
  assert.deepEqual(pts.map(p => p.depth), [0.55, 0.4]);
  assert.equal(pts[1].kind, 'sector');
  assert.deepEqual(FP.collectPoints(null), []);
  assert.deepEqual(FP.collectPoints({ sector: null, runs: [] }), [], 'sin simular: sin puntos');
});

test('coordenadas: el centro del modelo es el centro de Santo Domingo', () => {
  const c = FP.toLatLng(0, 0);
  assert.equal(c.lat, -0.253734); assert.equal(c.lng, -79.176284);
  const north = FP.toLatLng(0, -1000);
  assert.ok(north.lat > c.lat, 'z negativo = norte');
  assert.ok(Math.abs(north.lat - c.lat - 1000 / 111320) < 1e-9);
});

test('nivel de riesgo según la profundidad (escala común de la app)', () => {
  assert.equal(FP.levelFor(0.05).key, 'bajo');
  assert.equal(FP.levelFor(0.2).key, 'medio');
  assert.equal(FP.levelFor(0.45).key, 'alto');
  assert.equal(FP.levelFor(0.9).key, 'critico');
  assert.equal(FP.levelFor, require('../src/risk-scale.js').levelFor, 'la misma función que el resto de la app');
});

test('nombres reales: un punto sobre una avenida toma su nombre', () => {
  const s = places.streets.find(([n, , pts]) => /^Avenida Quito$/i.test(n) && pts.length >= 4);
  assert.ok(s, 'Avenida Quito está en los datos de OSM');
  const [, , pts] = s, x = (pts[0] + pts[2]) / 2, z = (pts[1] + pts[3]) / 2;
  assert.equal(FP.nameFor(x, z, places).street, 'Av. Quito');
});

test('nombres reales: en un cruce da las dos calles', () => {
  // vértice compartido por dos calles con nombre distinto = una intersección real
  const seen = new Map(); let cross = null;
  for (const [name, , pts] of places.streets) {
    for (let i = 0; i < pts.length && !cross; i += 2) {
      const k = pts[i] + ',' + pts[i + 1], other = seen.get(k);
      if (other && other !== name) cross = { x: pts[i], z: pts[i + 1], a: FP.shortName(name), b: FP.shortName(other) };
      else if (!other) seen.set(k, name);
    }
    if (cross) break;
  }
  assert.ok(cross);
  const n = FP.nameFor(cross.x, cross.z, places);
  assert.deepEqual([n.street, n.cross].sort(), [cross.a, cross.b].sort());
});

test('descripción y descargas: coordenadas, barrio, CSV y GeoJSON', () => {
  const list = FP.describe([{ kind: 'bajo', x: 0, z: 0, radius: 60, depth: 0.42 }], places, [{ x: 10, z: 10 }, { x: 500, z: 500 }]);
  const p = list[0];
  assert.equal(p.n, 1); assert.equal(p.buildings, 1); assert.equal(p.level.key, 'alto');
  assert.ok(p.street, 'el centro de la ciudad tiene una calle con nombre cerca');
  assert.ok(p.barrio, 'y un barrio');
  const csv = FP.toCSV(list).split('\n');
  assert.match(csv[0], /^n,lugar,barrio,latitud,longitud,profundidad_m/);
  assert.match(csv[1], /-0\.25373,-79\.17628,0\.42,/);
  const gj = FP.toGeoJSON(list);
  assert.equal(gj.type, 'FeatureCollection');
  assert.deepEqual(gj.features[0].geometry.coordinates, [-79.17628, -0.25373], 'GeoJSON: [longitud, latitud]');
  assert.match(gj.properties.aviso, /no es una medición/i);
});

test('datos de calles y barrios: válidos y con licencia', () => {
  assert.match(places.source, /OpenStreetMap.*ODbL/);
  assert.ok(places.streets.length > 1000 && places.places.length > 20);
});

test('integración: panel en Simulación, conectado a la simulación', () => {
  const html = read('index.html');
  assert.ok(html.includes('id="floodPoints"'));
  assert.ok(html.indexOf('id="floodPoints"') > html.indexOf('id="simulacion"'), 'dentro de la sección Simulación');
  assert.ok(html.indexOf('src/flood-points.js') < html.indexOf('src/integration/forecast-integration.js'));
  assert.match(read('src/integration/app-adapters.js'), /function floodState\(\)/);
  assert.match(read('src/integration/forecast-integration.js'), /modules\.FloodPoints\.create/);
});

// ---------- Conexión con el centro de alertas (módulo real de Daya) ----------
test('alerta de un punto: nombre, coordenadas y riesgo según la profundidad', () => {
  const [p] = FP.describe([{ kind: 'bajo', x: 0, z: 0, radius: 58.6, depth: 0.427 }], places, []);
  const pay = FP.alertPayload(p);
  assert.match(pay.zone.name, / y .* · /, 'calle y cruce · barrio');
  assert.equal(pay.zone.lat, -0.253734); assert.equal(pay.zone.lng, -79.176284); assert.equal(pay.zone.radius, 59);
  assert.equal(pay.scenario.riskLevel, 'alto'); assert.equal(pay.scenario.depth, 0.43);
  assert.match(pay.scenario.note, /Punto inundado n\.º 1/);
  const risk = d => FP.alertPayload(FP.describe([{ kind: 'bajo', x: 0, z: 0, radius: 30, depth: d }], null, [])[0]).scenario.riskLevel;
  assert.deepEqual([0.05, 0.2, 0.45, 0.8].map(risk), ['bajo', 'medio', 'alto', 'critico']);
});

test('adaptador: prepara la alerta del punto en el centro de alertas real', () => {
  const RC = require('../src/response-center.js');
  const A = require('../src/integration/app-adapters.js');
  global.responseCenter = RC.create({});
  global.state = { duration: 2, progress: 1, rain: 60, permeable: false, rainGardens: false, drainUpgrade: false };
  try {
    const [p] = FP.describe([{ kind: 'bajo', x: 480, z: -520, radius: 40, depth: 0.34 }], places, []);
    const pay = FP.alertPayload(p);
    const r = A.alertCenter().prepareFor(pay.zone, pay.scenario);
    assert.equal(r.ok, true);
    const h = global.responseCenter.getHistory();
    assert.equal(h.length, 1); assert.equal(h[0].type, 'alert');
    assert.equal(h[0].zone.name, pay.zone.name, 'la alerta lleva el nombre del punto');
    assert.equal(h[0].zone.lat, pay.zone.lat); assert.equal(h[0].riskKey, 'alto'); assert.equal(h[0].depth, 0.34);
    // y se puede pedir apoyo para ese mismo punto
    const s = global.responseCenter.registerSupport('pumping');
    assert.equal(s.zone.name, pay.zone.name);
  } finally { delete global.responseCenter; delete global.state; }
});

test('adaptador: sin centro de alertas responde «no disponible» sin fallar', () => {
  const A = require('../src/integration/app-adapters.js');
  assert.deepEqual(A.alertCenter().prepareFor({ name: 'x' }, {}), { ok: false });
});

test('integración: el panel recibe el centro de alertas', () => {
  assert.match(read('src/integration/forecast-integration.js'), /alerts: Ports\.implementsPort\(ports\.alerts, 'AlertTarget'\)/);
  assert.match(read('src/flood-points.js'), /Espera a que termine la simulación/);
});
