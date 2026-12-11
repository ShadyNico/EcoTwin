const test = require('node:test');
const assert = require('node:assert/strict');
const CL = require('../src/camera-limits.js');

const CITY = { minX: -1500, maxX: 1500, minZ: -1500, maxZ: 1500 };
const dist = (p, t) => Math.hypot(p.x - t.x, p.y - t.y, p.z - t.z);

test('límites: la cámara se aleja como máximo ~0,85 × el ancho de la ciudad', () => {
  const lim = CL.limitsFor(CITY);
  assert.equal(lim.maxDistance, 2550);
  assert.ok(lim.maxDistance < 3000 * 2.5, 'mucho menos que lo que permitía app.js (7 500 m)');
  assert.equal(lim.bounds.maxX, 1650, 'margen pequeño alrededor de la ciudad');
});

test('clampView: si se alejó de más, vuelve a la distancia máxima sin cambiar de dirección', () => {
  const t = { x: 0, y: 500, z: 0 };
  const r = CL.clampView({ x: 4000, y: 4500, z: 4000 }, t, null, 2550);
  assert.equal(r.changed, true);
  assert.ok(Math.abs(dist(r.position, t) - 2550) < 1e-6);
  assert.ok(Math.abs(r.position.x - r.position.z) < 1e-9, 'misma dirección');
  const ok = CL.clampView({ x: 1000, y: 1500, z: 1000 }, t, null, 2550);
  assert.equal(ok.changed, false, 'la vista inicial (~1,8 km) no se toca');
});

test('clampView: el punto de mira no sale de la ciudad y la cámara lo acompaña', () => {
  const lim = CL.limitsFor(CITY);
  const r = CL.clampView({ x: 5200, y: 900, z: 300 }, { x: 5000, y: 500, z: 0 }, lim.bounds, 2550);
  assert.equal(r.target.x, 1650);
  assert.equal(r.position.x, 1850, 'la cámara se mueve lo mismo');
  assert.equal(r.target.y, 500);
});

function fakeControls(maxDistance) {
  const v = (x, y, z) => ({ x, y, z, set(a, b, c) { this.x = a; this.y = b; this.z = c; } });
  const listeners = {};
  return {
    target: v(0, 500, 0), maxDistance, updates: 0,
    addEventListener: (n, f) => { listeners[n] = f; }, removeEventListener: () => {},
    update() { this.updates++; if (listeners.change) listeners.change(); },
    fire: () => listeners.change && listeners.change(),
    v
  };
}

test('install: baja la distancia máxima de app.js y corrige al moverse', () => {
  const c = fakeControls(7500);
  const camera = { position: c.v(800, 1500, 800) };
  const limits = CL.install({ camera, controls: c, bounds: () => CITY });
  assert.equal(c.maxDistance, 2550, 'reemplaza los 7 500 m de app.js');
  // la persona aleja la cámara de más
  camera.position.set(6000, 7000, 6000);
  c.fire();
  assert.ok(Math.abs(dist(camera.position, c.target) - 2550) < 1e-6);
  // app.js vuelve a poner 7 500 m (vista aérea): se corrige en el siguiente cambio
  c.maxDistance = 7500; c.fire();
  assert.equal(c.maxDistance, 2550);
  // en vista de calle app.js pone 220 m: se respeta el límite más chico
  c.maxDistance = 220; c.fire();
  assert.equal(c.maxDistance, 220);
  limits.uninstall();
  assert.throws(() => CL.install({}), /faltan camera o controls/);
});
