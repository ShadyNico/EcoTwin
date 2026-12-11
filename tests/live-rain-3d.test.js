const test = require('node:test');
const assert = require('node:assert/strict');
const R3 = require('../src/live-rain-3d.js');

// THREE mínimo para probar sin navegador
function fakeTHREE() {
  class Color { constructor(h = 0) { this.h = h; } getHex() { return this.h; } setHex(h) { this.h = h; return this; } lerpColors(a, b, t) { this.h = t > 0 ? b.h : a.h; return this; } }
  class BufferGeometry { constructor() { this.attributes = {}; } setAttribute(n, a) { this.attributes[n] = a; } setDrawRange(s, c) { this.range = [s, c]; } dispose() { this.disposed = true; } }
  class BufferAttribute { constructor(a) { this.array = a; } }
  class LineBasicMaterial { constructor(o) { Object.assign(this, o); } dispose() {} }
  class PointsMaterial { constructor(o) { Object.assign(this, o); } dispose() {} }
  class LineSegments { constructor(g, m) { this.geometry = g; this.material = m; } }
  class Points { constructor(g, m) { this.geometry = g; this.material = m; } }
  return { Color, BufferGeometry, BufferAttribute, LineBasicMaterial, LineSegments, PointsMaterial, Points };
}
function setup() {
  const THREE = fakeTHREE();
  const scene = { children: [], add(o) { this.children.push(o); }, remove(o) { this.children = this.children.filter(c => c !== o); }, fog: { color: new THREE.Color(0xb7c6cf) } };
  const camera = { position: { x: 0, y: 400, z: 400 } };
  const sunLight = { intensity: 2 };
  let t = 0;
  const rain = R3.create({ THREE, scene, camera, sunLight, controls: { target: { x: 0, y: 0, z: 0 } }, now: () => t });
  return { rain, scene, sunLight, tick: ms => { t += ms; rain.object.onBeforeRender(); } };
}

test('gotas y efectos proporcionales a la intensidad', () => {
  assert.equal(R3.dropsFor(0), 0);
  assert.equal(R3.dropsFor(0.05), 0);
  assert.equal(R3.dropsFor(1), 4650);
  assert.ok(R3.dropsFor(8) > R3.dropsFor(1), 'más lluvia, más gotas');
  assert.equal(R3.dropsFor(100), 12000);
  assert.ok(R3.speedFor(10) > R3.speedFor(1));
  assert.equal(R3.dimFor(0), 0);
  assert.ok(R3.dimFor(20) <= 0.4);
});

test('llueve en el 3D solo cuando el dato real dice que llueve', () => {
  const { rain, scene, sunLight } = setup();
  assert.equal(scene.children.length, 2);
  assert.equal(rain.isActive(), false);
  rain.setRain({ mmh: 1.1, label: 'Lluvia ligera', time: 0 });
  assert.equal(rain.isActive(), true);
  assert.equal(rain.object.visible, true);
  assert.equal(rain.points.visible, true, 'las gotas añaden puntas luminosas distinguibles');
  assert.ok(sunLight.intensity < 2, 'el cielo se oscurece');
  assert.equal(scene.fog.color.getHex(), 0x7d8c94);
  rain.setRain({ mmh: 0 });
  assert.equal(rain.isActive(), false);
  assert.equal(rain.object.visible, false);
  assert.equal(rain.points.visible, false);
  assert.equal(sunLight.intensity, 2, 'la luz vuelve a su valor original');
  assert.equal(scene.fog.color.getHex(), 0xb7c6cf);
});

test('se pausa durante la simulación y se puede ocultar', () => {
  const { rain, sunLight } = setup();
  rain.setRain({ mmh: 3 });
  rain.setSuspended(true);
  assert.equal(rain.isActive(), false);
  assert.equal(sunLight.intensity, 2);
  rain.setSuspended(false);
  assert.equal(rain.isActive(), true);
  rain.setEnabled(false);
  assert.equal(rain.isActive(), false);
  assert.equal(rain.getState().raining, true, 'el dato sigue siendo lluvia aunque esté oculta');
});

test('las gotas caen y reaparecen arriba', () => {
  const { rain, tick } = setup();
  rain.setRain({ mmh: 2 });
  const pos = rain.object.geometry;
  tick(16);
  const a = rain.object.onBeforeRender && rain.getState().drops;
  assert.ok(a > 0);
  for (let i = 0; i < 400; i++) tick(50); // 20 s: todas cayeron y reaparecieron
  assert.equal(rain.getState().drops, a);
  assert.ok(pos.range[1] === a * 2);
});

test('con bounds llueve sobre TODA la ciudad, no solo alrededor del sector', () => {
  const THREE = fakeTHREE();
  const scene = { add() {}, remove() {}, fog: null };
  let t = 0;
  // la cámara mira un sector pequeño en una esquina de la ciudad
  const rain = R3.create({ THREE, scene, camera: { position: { x: 1100, y: 120, z: 1100 } },
    controls: { target: { x: 1000, y: 0, z: 1000 } }, now: () => t,
    bounds: () => ({ minX: -1500, maxX: 1500, minZ: -1500, maxZ: 1500, baseY: 500 }) });
  rain.setRain({ mmh: 2 });
  t += 16; rain.object.onBeforeRender();
  const arr = rain.object.geometry.attributes.position.array;
  const n = rain.getState().drops;
  let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
  for (let i = 0; i < n; i++) {
    const x = arr[i * 6], z = arr[i * 6 + 2];
    minX = Math.min(minX, x); maxX = Math.max(maxX, x); minZ = Math.min(minZ, z); maxZ = Math.max(maxZ, z);
    assert.ok(x >= -1500 && x <= 1500 && z >= -1500 && z <= 1500, 'dentro de la ciudad');
  }
  // cubre casi todo el ancho de la ciudad, no un círculo de 300 m
  assert.ok(maxX - minX > 2700 && maxZ - minZ > 2700, `cobertura ${Math.round(maxX - minX)} × ${Math.round(maxZ - minZ)} m`);
});

test('destroy limpia la escena y restaura la luz', () => {
  const { rain, scene, sunLight } = setup();
  rain.setRain({ mmh: 5 });
  rain.destroy();
  assert.equal(scene.children.length, 0);
  assert.equal(sunLight.intensity, 2);
  assert.throws(() => R3.create({}), /faltan THREE/);
});
