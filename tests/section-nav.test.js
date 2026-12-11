const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const Nav = require('../src/section-nav.js');

const html = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
// Secciones reales de index.html y qué ids contiene cada una
const GROUPS = ['clima-ahora', 'tu-sector', 'simulacion', 'respuesta'];
function sectionsFromHtml() {
  const starts = GROUPS.map(id => html.indexOf(`<section class="page-group" id="${id}"`));
  const end = html.indexOf('<footer');
  return GROUPS.map((id, i) => {
    const chunk = html.slice(starts[i], starts[i + 1] > 0 ? starts[i + 1] : end);
    return { id, has: elId => chunk.includes(`id="${elId}"`) };
  });
}

test('enlaces: el id de la sección o de algo que está dentro de ella', () => {
  const s = sectionsFromHtml();
  assert.equal(Nav.sectionForHash('#simulacion', s), 'simulacion');
  assert.equal(Nav.sectionForHash('#escenarios', s), 'simulacion', 'Escenarios está dentro de Simulación');
  assert.equal(Nav.sectionForHash('#locationMap', s), 'tu-sector', '«Marca el punto en el mapa» lleva a Tu sector');
  assert.equal(Nav.sectionForHash('#cityMap', s), 'simulacion', '«Ver en el mapa» lleva a Simulación');
  assert.equal(Nav.sectionForHash('#citizenReports', s), 'respuesta');
  assert.equal(Nav.sectionForHash('#liveRain', s), 'clima-ahora');
  assert.equal(Nav.sectionForHash('#datos', s), null, 'el pie de página no es una sección');
  assert.equal(Nav.sectionForHash('', s), null);
});

test('anterior / siguiente siguen el orden de la página', () => {
  assert.deepEqual(Nav.neighbours(GROUPS, 'clima-ahora'), { prev: null, next: 'tu-sector' });
  assert.deepEqual(Nav.neighbours(GROUPS, 'simulacion'), { prev: 'tu-sector', next: 'respuesta' });
  assert.deepEqual(Nav.neighbours(GROUPS, 'respuesta'), { prev: 'simulacion', next: null });
});

test('cada sección tiene su ícono y nombre corto', () => {
  GROUPS.forEach(id => { assert.ok(Nav.META[id] && Nav.META[id].icon && Nav.META[id].short, id); });
});

test('index.html carga la navegación por secciones', () => {
  assert.ok(html.includes('href="src/section-nav.css"'));
  assert.ok(html.indexOf('src="app.js"') < html.indexOf('src="src/section-nav.js"'));
  const css = fs.readFileSync(path.join(__dirname, '..', 'src', 'section-nav.css'), 'utf8');
  assert.match(css, /\.page-group\[hidden\]/, 'solo se ve una sección');
  assert.match(css, /\.sec-bar/, 'barra inferior en celular');
  assert.match(css, /safe-area-inset-bottom/, 'respeta la barra de inicio del celular');
});

test('la barra lateral de secciones queda fija al desplazar la página (escritorio)', () => {
  const css = fs.readFileSync(path.join(__dirname, '..', 'src', 'section-nav.css'), 'utf8');
  const block = css.slice(css.indexOf('@media (min-width: 641px)'));
  assert.match(block, /\.sidebar\s*\{[^}]*position: sticky/);
  assert.match(block, /top: 0/);
  assert.match(block, /height: 100vh/);
});
