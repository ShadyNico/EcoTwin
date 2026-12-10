const test = require('node:test');
const assert = require('node:assert/strict');
const gestures = require('../src/gesture-map-controls.js');
const response = require('../src/response-center.js');

test('gestos: un cuadro sin manos no mueve la cámara', () => {
  assert.deepEqual(gestures.classifyFrame([]), { gesture: 'none', primary: null, hands: [] });
});

test('gestos: zoom conserva el objetivo y cambia la distancia', () => {
  const camera = { position: { x: 0, y: 10, z: 20 } };
  const controls = { target: { x: 0, y: 0, z: 0 }, minDistance: 1, maxDistance: 100, update() {} };
  gestures.zoomCamera(camera, controls, 0.5);
  assert.ok(Math.hypot(camera.position.x, camera.position.y, camera.position.z) < Math.hypot(0, 10, 20));
});

test('respuesta: registra alerta y solicitud de apoyo con la zona seleccionada', () => {
  const center = response.create({});
  center.setContext({ sector: { name: 'Barrio de prueba', lat: -0.25, lng: -79.17, radius: 250 }, scenario: { depth: 0.45, durationHours: 1, progress: 0.5 } });
  const alert = center.prepareAlert();
  const support = center.registerSupport('shelter');
  assert.equal(alert.zone.name, 'Barrio de prueba');
  assert.equal(alert.riskKey, 'alto');
  assert.equal(support.supportType, 'shelter');
  assert.equal(center.getHistory().length, 2);
  assert.equal(center.setSupportStatus(support.id, 'en_camino'), true);
  assert.equal(center.getHistory()[1].status, 'en_camino');
});
