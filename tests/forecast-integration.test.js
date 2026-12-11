const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const Ports = require('../src/integration/ports.js');
const Adapters = require('../src/integration/app-adapters.js');
const { wireForecast, rainFromFeed } = require('../src/integration/forecast-integration.js');

const root = path.join(__dirname, '..');
const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');

// ---------------------------------------------------------------------------
// Interfaces (ports.js)
// ---------------------------------------------------------------------------
test('interfaces: cada una exige solo sus miembros', () => {
  assert.equal(Ports.implementsPort({ current() {} }, 'SectorSource'), true);
  assert.equal(Ports.implementsPort({ current() {}, otraCosa: 1 }, 'SectorSource'), true, 'puede tener más, no importa');
  assert.equal(Ports.implementsPort({}, 'SectorSource'), false);
  assert.equal(Ports.implementsPort(null, 'ActivitySignal'), false);
  assert.throws(() => Ports.assertPort({ renderer: {} }, 'RenderTarget'), /falta camera, controls, composer/);
  assert.throws(() => Ports.implementsPort({}, 'NoExiste'), /Interfaz desconocida/);
  // ninguna interfaz pide más de 4 miembros: interfaces pequeñas
  Object.values(Ports.PORTS).forEach(m => assert.ok(m.length <= 4));
});

test('anyBusy combina señales y tolera errores', () => {
  let a = false;
  const busy = Ports.anyBusy([{ isBusy: () => a }, { isBusy: () => { throw new Error('x'); } }, null]);
  assert.equal(busy.isBusy(), false);
  a = true;
  assert.equal(busy.isBusy(), true);
});

// ---------------------------------------------------------------------------
// Adaptadores (app-adapters.js): sin app.js devuelven valores seguros
// ---------------------------------------------------------------------------
test('adaptadores: sin app.js no fallan y cumplen su interfaz', () => {
  assert.equal(Adapters.sectorSource().current(), null);
  assert.ok(Ports.implementsPort(Adapters.sectorSource(), 'SectorSource'));
  assert.deepEqual(Adapters.cityArea().bounds(), { minX: -1500, maxX: 1500, minZ: -1500, maxZ: 1500, baseY: 0 });
  assert.equal(Adapters.sceneAccess(), null, '3D no listo');
  assert.equal(Adapters.renderTarget(), null);
  assert.equal(Adapters.simulationActivity().isBusy(), false);
  assert.equal(Adapters.gestureActivity().isBusy(), false);
});

// ---------------------------------------------------------------------------
// Conexión (forecast-integration.js) con objetos falsos
// ---------------------------------------------------------------------------
function fakeTimers() {
  const list = [];
  return { list, setInterval: (fn) => { list.push(fn); return list.length; }, clearInterval: () => {}, tick: () => list.slice().forEach(f => f()) };
}
function fakeModules(calls) {
  return {
    LiveRain: { create: o => { calls.liveRainOpts = o; return { load: () => calls.push('rain.load'), getState: () => ({}) }; } },
    EarlyWarning: { create: () => ({ setSector: s => calls.push('ew.setSector:' + s.name), load: () => calls.push('ew.load') }) },
    LiveRain3D: { create: o => { calls.rain3dOpts = o; return { setRain: r => calls.push('3d.setRain:' + r.mmh), isActive: () => false }; } },
    RenderScheduler: { install: o => { calls.schedOpts = o; return { stats: () => ({}) }; } }
  };
}
const feed = mmh => ({ status: 'ready', list: [{ id: 'santo-domingo', status: 'ok', raining: mmh > 0, mmh, label: 'Lluvia ligera', time: 1 }] });

test('rainFromFeed: toma la lluvia de la ciudad y descarta estados no listos', () => {
  assert.deepEqual(rainFromFeed(feed(1.2)), { mmh: 1.2, label: 'Lluvia ligera', place: 'Santo Domingo', time: 1, cloudCover: null });
  assert.equal(rainFromFeed(feed(0)).mmh, 0);
  assert.equal(rainFromFeed({ status: 'loading' }), null);
  assert.equal(rainFromFeed(null), null);
});

test('conexión: el semáforo sigue al sector elegido', () => {
  const calls = [], timers = fakeTimers();
  let sector = { key: 'a', name: 'Centro', lat: -0.25, lng: -79.17, radius: 500 };
  wireForecast({
    modules: fakeModules(calls), timers, log: null,
    hosts: { liveRain: {}, earlyWarning: {} },
    ports: { sector: { current: () => sector } }
  });
  assert.deepEqual(calls.filter(c => c.startsWith('ew.')), ['ew.setSector:Centro', 'ew.load']);
  timers.tick(); // mismo sector: no repite
  assert.equal(calls.filter(c => c === 'ew.load').length, 1);
  sector = { key: 'b', name: 'Bombolí', lat: -0.24, lng: -79.19, radius: 250 };
  timers.tick();
  assert.ok(calls.includes('ew.setSector:Bombolí'));
});

test('conexión: la lluvia real llega al 3D aunque el 3D cargue después', () => {
  const calls = [], timers = fakeTimers();
  let ready = false;
  const sceneAccess = { THREE: {}, scene: {}, camera: {}, controls: {} };
  const w = wireForecast({
    modules: fakeModules(calls), timers, log: null,
    hosts: { liveRain: {}, overlay: 'map-stage' },
    ports: {
      scene: () => (ready ? sceneAccess : null),
      render: () => (ready ? { renderer: {}, camera: {}, controls: {}, composer: () => null } : null),
      area: { bounds: () => ({ minX: -1, maxX: 1, minZ: -1, maxZ: 1, baseY: 0 }) },
      ambience: { sunLight: 'sol' },
      activity: [{ isBusy: () => true }]
    }
  });
  calls.liveRainOpts.onChange(feed(2.5)); // llega la lluvia antes que el 3D
  assert.equal(w.rain3d, null);
  ready = true;
  timers.tick();
  assert.ok(calls.includes('3d.setRain:2.5'), 'se aplica al crear el 3D');
  assert.equal(calls.rain3dOpts.sunLight, 'sol');
  assert.equal(calls.rain3dOpts.overlay, 'map-stage');
  assert.deepEqual(calls.rain3dOpts.bounds(), { minX: -1, maxX: 1, minZ: -1, maxZ: 1, baseY: 0 });
  assert.equal(calls.schedOpts.isBusy(), true, 'usa las señales de actividad');
  calls.liveRainOpts.onChange(feed(0));
  assert.ok(calls.includes('3d.setRain:0'));
});

test('conexión: si falta un módulo, el resto sigue funcionando', () => {
  const calls = [];
  const mods = fakeModules(calls);
  mods.LiveRain = { create: () => { throw new Error('falló'); } };
  const w = wireForecast({ modules: mods, timers: fakeTimers(), log: null, hosts: { liveRain: {}, earlyWarning: {} },
    ports: { sector: { current: () => ({ key: 'a', name: 'Centro', lat: 0, lng: 0, radius: 1 }) } } });
  assert.equal(w.liveRain, null);
  assert.ok(w.earlyWarning, 'el semáforo se creó igual');
});

test('conexión: los temporizadores por defecto no fallan en el navegador (Illegal invocation)', () => {
  // Simula a Chrome: setInterval/clearInterval fallan si se llaman como método de otro objeto.
  const realSet = globalThis.setInterval, realClear = globalThis.clearInterval;
  const ids = [];
  globalThis.setInterval = function (fn, ms) {
    if (this !== undefined && this !== globalThis) throw new TypeError('Illegal invocation');
    ids.push(ms); return ids.length;
  };
  globalThis.clearInterval = function () {
    if (this !== undefined && this !== globalThis) throw new TypeError('Illegal invocation');
  };
  try {
    const calls = [];
    const w = wireForecast({ modules: fakeModules(calls), log: null, hosts: { earlyWarning: {} },
      ports: { sector: { current: () => ({ key: 'a', name: 'Centro', lat: 0, lng: 0, radius: 1 }) }, scene: () => null, render: () => null } });
    assert.ok(ids.includes(500), 'programó la revisión del sector');
    assert.doesNotThrow(() => w.stop());
  } finally {
    globalThis.setInterval = realSet; globalThis.clearInterval = realClear;
  }
});

// ---------------------------------------------------------------------------
// index.html: carga ordenada
// ---------------------------------------------------------------------------
test('index.html carga estilos, contenedores y scripts en orden', () => {
  ['src/live-rain.css', 'src/live-rain-3d.css', 'src/early-warning.css'].forEach(css => assert.ok(html.includes('href="' + css + '"'), css));
  assert.match(html, /id="liveRain"/);
  assert.match(html, /id="earlyWarning"/);
  const pos = f => html.indexOf('<script src="' + f + '"></script>');
  const order = ['app.js', 'src/live-rain.js', 'src/live-rain-3d.js', 'src/early-warning.js', 'src/render-scheduler.js',
    'src/integration/ports.js', 'src/integration/app-adapters.js', 'src/integration/forecast-integration.js'];
  order.forEach(f => assert.ok(pos(f) > 0, f));
  for (let i = 1; i < order.length; i++) assert.ok(pos(order[i]) > pos(order[i - 1]), order[i] + ' después de ' + order[i - 1]);
  assert.equal(html.includes('src/forecast-integration.js'), false, 'el archivo viejo ya no se carga');
});

test('solo app-adapters.js lee variables de app.js', () => {
  const wiring = fs.readFileSync(path.join(root, 'src/integration/forecast-integration.js'), 'utf8');
  ['state', 'scene', 'orbit', 'renderer', 'composer', 'sunLight', 'cityWidth', 'gestureControls'].forEach(g => {
    assert.equal(new RegExp('typeof ' + g + '\\b').test(wiring), false, 'forecast-integration no debe leer ' + g);
  });
});
