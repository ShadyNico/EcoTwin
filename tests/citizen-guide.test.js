const test = require('node:test');
const assert = require('node:assert/strict');
const guide = require('../src/citizen-guide.js');

const person = { lat: -0.2537, lng: -79.1763, x: 0, z: 0 };
const safePoints = [
  { id: 'cercano', name: 'Punto cercano', lat: -0.2537, lng: -79.1743, demo: true },
  { id: 'lejano', name: 'Punto lejano', lat: -0.2537, lng: -79.1663, demo: true }
];

test('punto seguro: elige el más cercano y mide en plano si hay x/z', () => {
  const near = guide.selectNearestSafePoint({ x: 0, z: 0 }, [
    { id: 'lejos', name: 'Lejos', x: 900, z: 1200 },
    { id: 'cerca', name: 'Cerca', x: 300, z: 400 }
  ], { walkingSpeedMps: 1.2, terrainFactor: 1, detourFactor: 1 });
  assert.equal(near.safePoint.id, 'cerca');
  assert.ok(Math.abs(near.distanceMeters - 500) < 1e-9);
  assert.equal(near.method, 'plano');
});

test('punto seguro: usa lat/lng (haversine) y descarta puntos inválidos', () => {
  const near = guide.selectNearestSafePoint(person, [
    { id: 'invalido', name: 'Sin coordenadas' },
    { id: 'este', name: 'Este', lat: -0.2537, lng: -79.1743 },
    { id: 'lejos', name: 'Lejos', lat: -0.2537, lng: -79.1663 }
  ]);
  assert.equal(near.safePoint.id, 'este');
  assert.equal(near.method, 'geodesico');
  assert.equal(near.invalidPoints, 1);
  assert.ok(near.distanceMeters > 150 && near.distanceMeters < 300);
  assert.equal(guide.selectNearestSafePoint(person, []), null);
  assert.equal(guide.selectNearestSafePoint({ lat: 999, lng: 0 }, [{ lat: 0, lng: 0 }]), null);
});

test('distancias: cálculo geodesico y formatos legibles', () => {
  const d = guide.distanceBetween({ lat: 0, lng: 0 }, { lat: 1, lng: 0 });
  assert.equal(d.method, 'geodesico');
  assert.ok(Math.abs(d.meters - 111194.93) < 1);
  assert.equal(guide.distanceBetween({ lat: 0, lng: 0 }, { x: 1, z: 1 }), null);
  assert.equal(guide.formatDistance(420), '420 m');
  assert.equal(guide.formatDistance(1500), '1.50 km');
  assert.equal(guide.formatDuration(17), '17 min');
  assert.equal(guide.formatDuration(60), '1 h');
  assert.equal(guide.formatDuration(75), '1 h 15 min');
});

test('tiempo a pie: aplica velocidad y supuestos; más lejos no baja el tiempo', () => {
  const near = guide.walkingEstimate(1200, { walkingSpeedMps: 1.2, terrainFactor: 1, detourFactor: 1 });
  assert.equal(near.walkingMinutes, 17);
  assert.match(near.assumptions, /velocidad media/i);
  assert.match(near.assumptions, /no considera bloqueos/i);
  const far = guide.walkingEstimate(2400, { walkingSpeedMps: 1.2, terrainFactor: 1, detourFactor: 1 });
  assert.ok(far.walkingMinutes >= near.walkingMinutes);
  assert.equal(guide.walkingEstimate(0).walkingMinutes, 0);
});

test('riesgo: recomendaciones por nivel con preparación, agua y evacuación', () => {
  for (const level of guide.RISK_LEVELS) {
    const rec = guide.recommendByRisk(level);
    assert.equal(rec.key, level);
    assert.equal(rec.actions.length, 3);
    assert.deepEqual(rec.actions.map(a => a.area).sort(), ['avoidWater', 'evacuate', 'prepare']);
  }
  assert.equal(guide.recommendByRisk('ALTO').key, 'alto');
  assert.equal(guide.recommendByRisk('crítico').key, 'critico');
  assert.equal(guide.recommendByRisk('moderado').key, 'medio');
  assert.equal(guide.recommendByRisk('desconocido'), null);
  assert.equal(guide.riskFromDepth(0.05), 'bajo');
  assert.equal(guide.riskFromDepth(0.1), 'medio');
  assert.equal(guide.riskFromDepth(0.37), 'alto');
  assert.equal(guide.riskFromDepth(0.7), 'critico');
});

test('guía completa: riesgo del modelo, ruta y datos de apoyo', () => {
  const g = guide.buildGuidance({
    person,
    scenario: { riskLevel: 'alto', rain: 100, durationHours: 3, maxDepth: 0.37 },
    safePoints
  });
  assert.equal(g.status, 'ok');
  assert.equal(g.ok, true);
  assert.equal(g.risk.key, 'alto');
  assert.equal(g.risk.source, 'modelo');
  assert.equal(g.risk.depthLabel, '0.37 m');
  assert.equal(g.route.safePoint.id, 'cercano');
  assert.ok(g.route.walkingMinutes >= 1);
  assert.match(g.route.assumptions, /velocidad media/i);
  assert.equal(g.recommendations.length, 3);
  assert.ok(g.backpack.length >= 6);
  assert.ok(g.actions.some(a => a.kind === 'call' && a.href === 'tel:911'));
  assert.ok(g.actions.some(a => a.kind === 'map' && /openstreetmap\.org/.test(a.href)));
  assert.ok(g.actions.some(a => a.kind === 'copy'));
  assert.match(g.disclaimer, /no es una guía oficial/i);
  assert.match(g.scenario.summary, /100 mm/);
});

test('riesgo derivado por profundidad se marca como estimación local', () => {
  const g = guide.buildGuidance({ person, scenario: { maxDepth: 0.37 }, safePoints });
  assert.equal(g.status, 'ok');
  assert.equal(g.risk.key, 'alto');
  assert.equal(g.risk.source, 'estimado-por-profundidad');
  assert.match(g.risk.sourceLabel, /estimación local/i);
});

test('sin datos: no inventa ruta y explica el límite', () => {
  const noData = guide.buildGuidance();
  assert.equal(noData.status, 'sin-datos');
  assert.equal(noData.route, null);
  assert.match(noData.limitations.join(' '), /nivel de riesgo ni punto de referencia/i);

  const noRisk = guide.buildGuidance({ person, safePoints, scenario: {} });
  assert.equal(noRisk.status, 'sin-riesgo');
  assert.equal(noRisk.route, null);
  assert.match(noRisk.limitations.join(' '), /nivel de riesgo/i);

  const noLocation = guide.buildGuidance({ scenario: { riskLevel: 'alto' }, safePoints });
  assert.equal(noLocation.status, 'sin-ubicacion');
  assert.equal(noLocation.route, null);
  assert.match(noLocation.limitations.join(' '), /punto de referencia/i);

  const noPoint = guide.buildGuidance({ person, scenario: { riskLevel: 'alto' }, safePoints: [] });
  assert.equal(noPoint.status, 'sin-punto-seguro');
  assert.equal(noPoint.route, null);
  assert.match(noPoint.limitations.join(' '), /puntos seguros/i);

  const invalidPoint = guide.buildGuidance({ person, scenario: { riskLevel: 'alto' }, safePoints: [{ id: 'malo', name: 'Sin coordenadas' }] });
  assert.equal(invalidPoint.status, 'sin-punto-seguro');
});

test('datos de demostración rotulados y usados por defecto si no se envían', () => {
  assert.ok(guide.defaultSafePoints.length >= 3);
  guide.defaultSafePoints.forEach(sp => {
    assert.equal(sp.demo, true);
    assert.match(sp.name, /referencial/i);
  });
  assert.match(guide.SAFE_POINT_SOURCE_LABEL, /demostración/i);
  assert.match(guide.SAFE_POINT_SOURCE_LABEL, /no son albergues oficiales/i);

  const g = guide.buildGuidance({ person, scenario: { riskLevel: 'medio' } });
  assert.equal(g.status, 'ok');
  assert.equal(g.safePointsMode, 'demo-por-defecto');
  assert.equal(g.route.safePoint.demo, true);
  assert.ok(g.limitations.some(text => /referencial/i.test(text)));
});

test('mochila y acciones accesibles funcionan sin coordenadas geográficas', () => {
  const g = guide.buildGuidance({
    person: { x: 0, z: 0 },
    scenario: { riskLevel: 'bajo' },
    safePoints: [{ id: 'a', name: 'Solo plano', x: 100, z: 0, demo: false }]
  });
  assert.equal(g.status, 'ok');
  assert.equal(g.route.method, 'plano');
  assert.equal(g.actions.some(a => a.kind === 'map'), false);
  assert.ok(g.actions.some(a => a.kind === 'call'));
  assert.ok(g.backpack.length >= 6);
});

test('API de instancia funciona sin DOM y acepta actualizaciones', () => {
  const instance = guide.create({});
  instance.setContext({ person, scenario: { riskLevel: 'medio' }, safePoints });
  assert.equal(instance.getGuidance().status, 'ok');
  assert.equal(instance.getElement(), null);
  instance.setContext({ person, scenario: {}, safePoints });
  assert.equal(instance.getGuidance().status, 'sin-riesgo');
  assert.doesNotThrow(() => instance.destroy());
});
