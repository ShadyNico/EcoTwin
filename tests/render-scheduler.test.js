const test = require('node:test');
const assert = require('node:assert/strict');
const RS = require('../src/render-scheduler.js');

function setup(extra = {}) {
  let t = 0;
  const camera = {};
  const renderer = { calls: 0, target: null, render() { this.calls++; }, getRenderTarget() { return this.target; } };
  const listeners = {};
  const controls = { addEventListener: (n, f) => { listeners[n] = f; }, removeEventListener: () => {} };
  const sched = RS.install(Object.assign({ renderer, camera, controls, now: () => t }, extra));
  const frame = (ms = 16) => { t += ms; renderer.render({}, camera); };
  return { sched, renderer, camera, controls, listeners, frame, advance: ms => { t += ms; } };
}

test('dibuja al inicio y deja de dibujar cuando nada cambia', () => {
  const { renderer, frame } = setup();
  for (let i = 0; i < 120; i++) frame(); // ~1,9 s: pasa la ventana inicial de 1,5 s
  const first = renderer.calls;
  assert.ok(first >= 90, 'dibuja seguido durante el arranque');
  for (let i = 0; i < 30; i++) frame(); // medio segundo quieto
  assert.ok(renderer.calls - first <= 1, 'quieto: como mucho el latido');
});

test('latido: al menos un dibujo por segundo si está visible', () => {
  const { renderer, frame } = setup({ idleIntervalMs: 1000 });
  for (let i = 0; i < 200; i++) frame(); // dejar pasar el arranque
  const before = renderer.calls;
  for (let i = 0; i < 63; i++) frame(); // ~1 s
  assert.equal(renderer.calls - before, 1);
});

test('mover la cámara (evento change) vuelve a dibujar en cada cuadro', () => {
  const { renderer, frame, listeners } = setup();
  for (let i = 0; i < 200; i++) frame();
  const before = renderer.calls;
  listeners.change();
  for (let i = 0; i < 10; i++) frame();
  assert.equal(renderer.calls - before, 10);
});

test('mientras la simulación corre (isBusy) siempre dibuja', () => {
  let busy = false;
  const { renderer, frame } = setup({ isBusy: () => busy });
  for (let i = 0; i < 200; i++) frame();
  busy = true;
  const before = renderer.calls;
  for (let i = 0; i < 20; i++) frame();
  assert.equal(renderer.calls - before, 20);
});

test('fuera de pantalla no dibuja nada, ni el latido', () => {
  const { sched, renderer, frame } = setup();
  sched.setVisible(false);
  const before = renderer.calls;
  for (let i = 0; i < 300; i++) frame();
  assert.equal(renderer.calls, before);
  sched.setVisible(true);
  frame();
  assert.equal(renderer.calls, before + 1, 'al volver a la pantalla dibuja enseguida');
});

test('dibujos internos (otra cámara o render target) nunca se bloquean', () => {
  const { renderer, frame, advance } = setup();
  for (let i = 0; i < 200; i++) frame();
  const before = renderer.calls;
  advance(16); renderer.render({}, { other: true });
  renderer.target = {}; advance(16); renderer.render({}, null); renderer.target = null;
  assert.equal(renderer.calls - before, 2);
});

test('el composer se regula y sus pasadas internas no se cuentan dos veces', () => {
  let t = 0;
  const camera = {};
  const renderer = { calls: 0, render() { this.calls++; }, getRenderTarget() { return null; } };
  const composer = { render() { renderer.render({}, camera); renderer.render({}, camera); } };
  const sched = RS.install({ renderer, camera, composer: () => composer, now: () => t });
  for (let i = 0; i < 200; i++) { t += 16; composer.render(); }
  const before = renderer.calls;
  for (let i = 0; i < 20; i++) { t += 16; composer.render(); }
  assert.ok(renderer.calls - before <= 2, 'quieto: el composer casi no dibuja');
  sched.requestRender(1000);
  const b2 = renderer.calls;
  t += 16; composer.render();
  assert.equal(renderer.calls - b2, 2, 'cuando dibuja, deja pasar sus dos pasadas');
});

test('uninstall restaura las funciones originales', () => {
  const renderer = { render() {}, getRenderTarget() { return null; } };
  const orig = renderer.render;
  const sched = RS.install({ renderer });
  assert.notEqual(renderer.render, orig);
  sched.uninstall();
  assert.equal(renderer.render, orig);
  assert.throws(() => RS.install({}), /falta renderer/);
});
