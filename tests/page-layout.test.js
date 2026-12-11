const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const html = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
const at = s => html.indexOf(s);

const GROUPS = ['clima-ahora', 'tu-sector', 'simulacion', 'respuesta'];

test('la página tiene 4 bloques lógicos en orden, cada uno con título', () => {
  const pos = GROUPS.map(id => at(`<section class="page-group" id="${id}"`));
  pos.forEach((p, i) => assert.ok(p > 0, GROUPS[i]));
  for (let i = 1; i < pos.length; i++) assert.ok(pos[i] > pos[i - 1], GROUPS[i] + ' después de ' + GROUPS[i - 1]);
  GROUPS.forEach(id => assert.ok(html.includes(`id="${id}-title"`), 'título de ' + id));
});

test('cada sección está en el bloque que le corresponde', () => {
  const inGroup = (needle, group) => {
    const start = at(`id="${group}"`);
    const next = GROUPS.slice(GROUPS.indexOf(group) + 1).map(g => at(`id="${g}"`)).find(p => p > 0) || at('<footer');
    const p = at(needle);
    return p > start && p < next;
  };
  assert.ok(inGroup('id="liveRain"', 'clima-ahora'));
  assert.ok(inGroup('class="location-card"', 'tu-sector'));
  assert.ok(inGroup('id="earlyWarning"', 'tu-sector'), 'el semáforo va junto al sector');
  assert.ok(inGroup('class="dashboard-grid"', 'simulacion'));
  assert.ok(inGroup('id="escenarios"', 'simulacion'), 'evolución del agua y escenarios van con la simulación');
  assert.ok(inGroup('id="responseCenter"', 'respuesta'));
  assert.ok(inGroup('id="citizenReports"', 'respuesta'));
});

test('el índice enlaza a cada bloque', () => {
  GROUPS.forEach(id => assert.ok(html.includes(`<a href="#${id}">`), 'enlace a ' + id));
});

test('la app conserva los id que usa app.js', () => {
  ['locationMap', 'areaRadius', 'selectedLocation', 'cityMap', 'simulate', 'rainSlider', 'duration', 'responseCenter',
    'citizenReports', 'depthChart', 'scenarioList', 'agentCard', 'escenarios', 'datos', 'toast'].forEach(id => {
    assert.equal(html.split(`id="${id}"`).length - 1, 1, id + ' existe una sola vez');
  });
  assert.equal((html.match(/<section\b/g) || []).length, (html.match(/<\/section>/g) || []).length, 'secciones balanceadas');
});

test('page-layout.css y responsive.css se cargan al final, en ese orden', () => {
  const links = [...html.matchAll(/<link rel="stylesheet" href="([^"]+)"/g)].map(m => m[1]);
  assert.deepEqual(links.slice(-2), ['src/page-layout.css', 'src/responsive.css']);
});

test('preparada para celular: viewport, estilos táctiles y tamaños mínimos', () => {
  assert.match(html, /<meta name="viewport" content="width=device-width, initial-scale=1"/);
  const css = fs.readFileSync(path.join(__dirname, '..', 'src', 'responsive.css'), 'utf8');
  assert.match(css, /@media \(pointer: coarse\)/, 'reglas para pantallas táctiles');
  assert.match(css, /min-height: 44px/, 'botones cómodos para el dedo (44 px, medida de Apple)');
  assert.match(css, /font-size: 16px/, 'evita el zoom automático al escribir');
  assert.match(css, /@media \(max-width: 640px\)/, 'reglas para teléfonos');
});
