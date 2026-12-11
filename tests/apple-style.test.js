const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.join(__dirname, '..');
const css = fs.readFileSync(path.join(root, 'src', 'apple-style.css'), 'utf8');
const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');

test('tipografía del sistema (SF en Apple) sin incrustar fuentes de Apple', () => {
  assert.match(css, /--font: -apple-system, BlinkMacSystemFont/);
  assert.doesNotMatch(css, /@font-face/, 'no se descarga SF Pro (licencia exclusiva de Apple)');
});

test('escala de tamaños con mínimo de 12 px y títulos adaptables', () => {
  assert.match(css, /--t-caption: 12px/);
  assert.match(css, /--t-large: clamp\(/, 'el título se adapta al ancho de pantalla');
  const sizes = [...css.matchAll(/--t-[a-z]+: (\d+)px/g)].map(m => Number(m[1]));
  sizes.forEach(s => assert.ok(s >= 12, `tamaño ${s}px`));
});

test('espaciado de 8 en 8 y un solo color de acento', () => {
  [...css.matchAll(/--s-\d: (\d+)px/g)].forEach(m => assert.equal(Number(m[1]) % 8, 0, m[0]));
  assert.match(css, /--accent: var\(--green/);
  assert.match(css, /\.map-tools #landmarkLayer\.active/, 'el botón morado pasa al mismo acento');
});

test('responsivo: ajustes para tablet y celular', () => {
  assert.match(css, /@media \(max-width: 1024px\)/);
  assert.match(css, /@media \(max-width: 640px\)/);
  const resp = fs.readFileSync(path.join(root, 'src', 'responsive.css'), 'utf8');
  assert.doesNotMatch(resp, /font-size: 11px/, 'en celular nada por debajo de 12 px');
});

test('index.html carga el estilo antes de la organización y lo responsivo', () => {
  const links = [...html.matchAll(/<link rel="stylesheet" href="([^"]+)"/g)].map(m => m[1]);
  const i = links.indexOf('src/apple-style.css');
  assert.ok(i > links.indexOf('src/declutter.css') && i < links.indexOf('src/page-layout.css'));
});
