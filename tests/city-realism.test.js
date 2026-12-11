const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const CR = require('../src/city-realism.js');
const { T } = CR;
const read = f => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');

test('alturas: pisos reales con planta baja más alta en comercios', () => {
  assert.equal(CR.buildingHeight(1, T.house, 'zinc').toFixed(1), '3.8');
  assert.equal(CR.buildingHeight(2, T.house, 'losa').toFixed(1), '6.4');
  assert.ok(CR.buildingHeight(2, T.retail, 'losa') > CR.buildingHeight(2, T.house, 'losa'), 'local comercial: planta baja de 3,6 m');
  assert.equal(CR.buildingHeight(8, T.apartments, 'losa').toFixed(1), '23.8');
  assert.ok(CR.buildingHeight(1, T.church, 'teja') > 7, 'iglesia: nave alta');
  assert.ok(CR.buildingHeight(0, T.house, 'zinc') > 3, 'sin dato: al menos un piso');
});

test('techos: respeta OSM y si no, lo típico de Santo Domingo', () => {
  assert.equal(CR.roofStyle(T.house, 1, 3, 0.9), 'zinc', 'OSM dice metal');
  assert.equal(CR.roofStyle(T.house, 1, 1, 0.1), 'losa', 'OSM dice plano');
  assert.equal(CR.roofStyle(T.church, 1, 0, 0.1), 'teja');
  assert.equal(CR.roofStyle(T.industrial, 1, 0, 0.9), 'zinc');
  assert.equal(CR.roofStyle(T.apartments, 4, 0, 0.3), 'losa', 'edificios altos: losa');
  const low = [0.1, 0.6, 0.9].map(h => CR.roofStyle(T.house, 1, 0, h));
  assert.deepEqual(low, ['zinc', 'losa', 'teja'], 'casas: mezcla de zinc, losa y teja');
  Object.values(CR.ROOF_COLORS).forEach(list => assert.ok(list.length >= 3));
});

test('edificios: separa la malla en piezas y mide cada una', () => {
  // dos triángulos que comparten vértices (edificio A) y uno suelto (edificio B)
  const A = [0, 0, 0, 1, 0, 0, 0, 1, 0, 1, 0, 0, 1, 1, 0, 0, 1, 0], B = [10, 0, 10, 11, 0, 10, 10, 3, 10];
  const local = new Float32Array(A.concat(B));
  const { of, comps } = CR.componentsOf(local, local);
  assert.equal(comps.length, 2);
  assert.equal(of[0], of[5]); assert.notEqual(of[0], of[6]);
  assert.equal(comps[of[6]].maxY, 3);
});

test('alturas: solo estira lo que está sobre el suelo', () => {
  const world = new Float32Array([0, -12, 0, 0, 0, 0, 0, 3, 0]);   // base enterrada, suelo y techo
  const comps = [{ maxY: 3, g: 0 }];
  CR.applyHeights(world, new Int32Array([0, 0, 0]), comps, new Float32Array([6]));
  assert.deepEqual([...world].filter((_, i) => i % 3 === 1), [-12, 0, 6], 'el techo sube a 6 m; la base no se mueve');
});

test('búsqueda por celdas: encuentra el más cercano dentro de la tolerancia', () => {
  const idx = CR.gridIndex([[0, 0], [5, 5], [100, 100]], p => p, 10);
  assert.equal(idx.nearest(4.5, 5.2, 2), 1);
  assert.equal(idx.nearest(50, 50, 2), -1);
  const ground = CR.groundSampler(new Float32Array([0, 10, 0, 100, 20, 0]));
  assert.equal(ground(2, 1), 10); assert.equal(ground(98, 0), 20);
});

test('vegetación: mezcla de palmeras, plátanos y árboles de copa ancha', () => {
  const n = { palm: 0, plantain: 0, canopy: 0 };
  for (let i = 0; i < 2000; i++) n[CR.speciesFor(CR.hash01(i * 1.3, i * 0.7))]++;
  Object.values(n).forEach(v => assert.ok(v > 300, JSON.stringify(n)));
});

test('datos de OSM: archivo válido con pisos reales para la mayoría de edificios', () => {
  const d = JSON.parse(read('assets/santo-domingo-buildings.json'));
  assert.match(d.source, /OpenStreetMap.*ODbL/);
  assert.ok(d.buildings.length > 2000);
  const fromOsm = d.buildings.filter(b => b[5] === 0).length;
  assert.ok(fromOsm / d.buildings.length > 0.7, 'más del 70 % con pisos de OSM: ' + fromOsm);
  d.buildings.forEach(b => { assert.ok(Math.abs(b[0]) <= 1600 && Math.abs(b[1]) <= 1600); assert.ok(b[2] >= 1 && b[2] < 40); });
});

test('integración: se carga en la página y espera a la vegetación original', () => {
  const html = read('index.html');
  assert.ok(html.indexOf('src/city-realism.js') < html.indexOf('src/integration/forecast-integration.js'));
  const fi = read('src/integration/forecast-integration.js');
  assert.match(fi, /modules\.CityRealism\.create/);
  assert.match(fi, /santo-domingo-buildings\.json/);
  assert.match(read('src/integration/app-adapters.js'), /vegetationMeshes/);
});
