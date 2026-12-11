const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.join(__dirname, '..');
const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
const css = fs.readFileSync(path.join(root, 'src', 'declutter.css'), 'utf8');

test('menos ruido: se ocultan lo decorativo, lo duplicado y lo técnico', () => {
  ['.topbar', '.sidebar .workspace', '.sidebar .model-status', '.sidebar .profile', '.page-heading .eyebrow',
    '#reportIssue', '.response-panel > .bottom-heading', '.ecew-scale', '.eclr-legend', '#housesLayer', '.map-footer']
    .forEach(sel => assert.ok(css.includes(sel), sel));
});

test('nada se borra: los elementos que usa app.js siguen en la página', () => {
  ['reportIssue', 'housesLayer', 'ninoPreset', 'weatherPreset', 'rainModelNote', 'liveWeather', 'modeledBuildings', 'infillCount']
    .forEach(id => assert.equal(html.split(`id="${id}"`).length - 1, 1, id));
});

test('las opciones secundarias van a «Opciones avanzadas»', () => {
  const js = fs.readFileSync(path.join(root, 'src', 'declutter.js'), 'utf8');
  assert.match(js, /details\.advanced-controls/);
  ['ninoPreset', 'weather-row', 'rainModelNote'].forEach(x => assert.ok(js.includes(x), x));
  assert.ok(html.includes('<details class="advanced-controls">'), 'el contenedor existe en index.html');
});

test('index.html carga los archivos de «menos ruido»', () => {
  assert.ok(html.includes('href="src/declutter.css"'));
  assert.ok(html.indexOf('src="app.js"') < html.indexOf('src="src/declutter.js"'));
});

test('semáforo: lo secundario detrás de «Más detalles» y «Ver avisos oficiales»', () => {
  const ew = fs.readFileSync(path.join(root, 'src', 'early-warning.js'), 'utf8');
  assert.match(ew, /<summary>Más detalles<\/summary>/);
  assert.match(ew, /<summary>Ver avisos oficiales<\/summary>/);
  const lr = fs.readFileSync(path.join(root, 'src', 'live-rain.js'), 'utf8');
  assert.match(lr, /Ver todos \(/, 'lluvia actual: «Ver todos»');
});
