const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const RA = require('../src/risk-agent.js');
const Scale = require('../src/risk-scale.js');
const read = f => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');
const buildings = JSON.parse(read('assets/santo-domingo-buildings.json')).buildings;

const scenario = over => Object.assign({ maxDepth: 0.45, baseDepth: 0.45, rain: 60, duration: 2, drain: true, blockage: true,
  permeable: false, rainGardens: false, drainUpgrade: false, running: false, sectorName: 'Centro · radio 500 m', area: { x: 0, z: 0, radius: 500 } }, over || {});
const point = (n, depth, place) => ({ n, depth, place, x: 0, z: 0, radius: 60, buildings: 12 });
const texts = r => r.recs.map(x => x.text).join('\n');

test('escala común: los mismos umbrales para toda la app', () => {
  assert.deepEqual(Scale.LEVELS.map(l => [l.key, l.min]), [['bajo', 0], ['medio', 0.15], ['alto', 0.3], ['critico', 0.6]]);
  assert.equal(Scale.levelFor(0.29).key, 'medio');
  assert.equal(Scale.levelFor(0.3).key, 'alto');
  assert.match(read('app.js'), /EcoTwinRiskScale\.levelFor\(depth\)\.key/, 'el centro de alertas (sector) usa la misma escala');
});

test('agente: nivel según la profundidad y acción acorde', () => {
  assert.equal(RA.analyze({ scenario: scenario({ maxDepth: 0.04 }) }).level.key, 'bajo');
  const crit = RA.analyze({ scenario: scenario({ maxDepth: 0.8 }), points: [point(1, 0.75, 'Av. Quito y Riobamba')] });
  assert.equal(crit.level.key, 'critico');
  assert.match(crit.recs[0].text, /Evacuación preventiva junto a 1 punto con más de 60 cm \(Av\. Quito y Riobamba\)/);
  assert.equal(crit.recs[0].kind, 'urgente');
  assert.match(RA.analyze({ scenario: scenario({ maxDepth: 0.4 }), points: [point(1, 0.4, 'Cotacachi y Altar')] }).recs[0].text, /Cierra el paso y avisa a las viviendas cercanas en Cotacachi y Altar/);
});

test('agente: antes de simular pide simular; después prioriza calles con botón de alerta', () => {
  assert.match(texts(RA.analyze({ scenario: scenario() })), /Pulsa Simular/);
  const r = RA.analyze({ scenario: scenario(), points: [point(1, 0.48, 'Av. Esmeraldas y Av. 29 de Mayo'), point(2, 0.34, 'Cotacachi y Altar')] });
  const prio = r.recs.find(x => x.kind === 'prioridad');
  assert.match(prio.text, /Prioriza: 1\. Av\. Esmeraldas y Av\. 29 de Mayo \(0,48 m · 12 edificios\) · 2\. Cotacachi y Altar/);
  assert.deepEqual(prio.action, { type: 'alert', n: 1, label: 'Preparar alerta del punto 1' });
  assert.match(r.narrative, /Se inundan 2 puntos; el más profundo es Av\. Esmeraldas/);
  const running = RA.analyze({ scenario: scenario({ running: true }), points: [point(1, 0.2, 'X')] });
  assert.equal(running.recs.find(x => x.kind === 'prioridad').action, null, 'sin botón mientras simula');
});

test('agente: usa el pronóstico real y la lluvia de ahora', () => {
  const f = { status: 'ready', level: 'naranja', accumulated24h: 95, peakHour: { t: Date.UTC(2026, 11, 11, 23), mm: 22 } };
  const r = RA.analyze({ scenario: scenario({ rain: 60, duration: 2 }), forecast: f, liveRain: { mmh: 3.2 } });
  assert.match(texts(r), /El pronóstico real trae 95,0 mm en 24 h \(semáforo naranja\)/);
  assert.match(texts(r), /Se parece a este escenario/, '95 mm vs 120 mm del escenario');
  assert.match(texts(r), /Está lloviendo ahora en la ciudad \(3,2 mm\/h\)/);
  assert.ok(r.metrics.includes('95,0 mm en 24 h'));
  const calm = RA.analyze({ scenario: scenario(), forecast: { status: 'ready', level: 'verde', accumulated24h: 2 } });
  assert.match(texts(calm), /semáforo verde\)\. Este escenario es hipotético/);
});

test('agente: personas por piso con los datos de OpenStreetMap', () => {
  const p = RA.peopleIn(buildings, 0, 0, 500);
  assert.ok(p.buildings > 100, 'el centro tiene muchos edificios');
  assert.ok(p.homes >= p.floors, 'departamentos cuentan 2 hogares por piso');
  assert.equal(p.people, Math.round(p.homes * RA.PEOPLE.perHome));
  // un comercio de 3 pisos: planta baja no es vivienda → 2 hogares
  assert.deepEqual(RA.peopleIn([[0, 0, 3, 3]], 0, 0, 10), { buildings: 1, floors: 2, homes: 2, people: 7 });
  // una escuela no tiene viviendas
  assert.equal(RA.peopleIn([[0, 0, 2, 4]], 0, 0, 10).people, 0);
  const r = RA.analyze({ scenario: scenario(), buildings, points: [Object.assign(point(1, 0.5, 'X'), { radius: 80 })] });
  assert.match(texts(r), /≈ [\d.]+ personas en [\d.]+ hogares estimados \([\d.]+ edificios\) dentro del sector/);
  assert.match(texts(r), /personas viven junto a los puntos inundados/);
});

test('agente: alertas, apoyos pendientes, drenaje y reportes', () => {
  const alerts = [
    { id: 'ev1', type: 'alert' },
    { id: 'ev2', type: 'support', supportLabel: 'Equipo de bombeo', status: 'en_camino' },
    { id: 'ev3', type: 'support', supportLabel: 'Cupos de refugio', status: 'atendido' }
  ];
  const reports = [{ type: 'drain' }, { type: 'drain' }, { type: 'flood' }, { type: 'landslide' }];
  const r = RA.analyze({ scenario: scenario({ drain: false }), alerts, reports, points: [point(1, 0.4, 'X')] });
  const t = texts(r);
  assert.match(t, /1 apoyo pendiente: Equipo de bombeo \(en camino\)/);
  assert.match(t, /\(2 reportes de alcantarilla tapada en el sector\)/);
  assert.match(t, /Restablece la capacidad de drenaje/);
  assert.match(t, /1 reporte de calle inundada sin verificar/);
  assert.match(t, /1 reporte de deslizamiento sin verificar/);
  assert.ok(r.metrics.includes('1 alerta · 1 apoyo'));
  const none = RA.analyze({ scenario: scenario(), points: [point(1, 0.45, 'X')] });
  assert.match(texts(none), /Aún no hay alertas preparadas/);
  assert.ok(r.recs.length <= 8, 'como máximo 8 recomendaciones');
});

test('agente: mitigación', () => {
  assert.match(texts(RA.analyze({ scenario: scenario({ permeable: true, baseDepth: 0.5, maxDepth: 0.4 }) })), /La mitigación activa baja el agua 20 %/);
  assert.match(texts(RA.analyze({ scenario: scenario({ maxDepth: 0.2 }) })), /Prueba mitigación/);
});

test('integración: el agente ocupa la tarjeta sin tocar runAgent de app.js', () => {
  const html = read('index.html');
  assert.ok(html.indexOf('src/risk-scale.js') < html.indexOf('src/flood-points.js'), 'la escala carga antes que los puntos');
  assert.ok(html.indexOf('src/risk-agent.js') < html.indexOf('src/integration/forecast-integration.js'));
  assert.ok(html.includes('src/risk-agent.css'));
  const fi = read('src/integration/forecast-integration.js');
  assert.match(fi, /modules\.RiskAgent\.create/);
  assert.match(fi, /onAlert: n => \(out\.floodPoints \? out\.floodPoints\.prepareAlert\(n\) : false\)/);
  assert.match(read('src/integration/app-adapters.js'), /function scenarioState\(\)/);
  assert.match(read('src/risk-agent.css'), /\.agent-card\.ra-active #agentRecommendations/);
});
