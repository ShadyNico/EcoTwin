const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const Theme = require('../src/theme.js');

const root = path.join(__dirname, '..');
const read = f => fs.readFileSync(path.join(root, f), 'utf8');
const html = read('index.html');
const dark = read('src/dark-mode.css');
const apple = read('src/apple-style.css');

// Contraste WCAG (misma fórmula que usa Apple para accesibilidad)
const lum = hex => {
  const n = hex.replace('#', '');
  const c = [0, 2, 4].map(i => parseInt(n.slice(i, i + 2), 16) / 255).map(v => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
  return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
};
const contrast = (a, b) => { const [x, y] = [lum(a), lum(b)].sort((m, n) => n - m); return (x + 0.05) / (y + 0.05); };
const token = name => (dark.match(new RegExp(`--${name}: (#[0-9a-f]{6})`)) || [])[1];

test('modo oscuro: el texto se lee bien (contraste ≥ 4,5:1)', () => {
  const bg = token('bg'), panel = token('panel'), text = token('text'), muted = token('muted'), accent = token('green');
  [['texto / fondo', text, bg], ['texto / tarjeta', text, panel], ['texto secundario / tarjeta', muted, panel],
    ['acento / tarjeta', accent, panel], ['botón principal (texto oscuro / acento)', '#04201c', accent]]
    .forEach(([name, a, b]) => assert.ok(contrast(a, b) >= 4.5, `${name}: ${contrast(a, b).toFixed(2)}:1`));
});

test('modo oscuro: automático según el dispositivo, o elegido a mano', () => {
  assert.equal(Theme.resolveTheme(null, true), 'dark', 'dispositivo en oscuro');
  assert.equal(Theme.resolveTheme(null, false), 'light');
  assert.equal(Theme.resolveTheme('light', true), 'light', 'la elección a mano manda');
  assert.equal(Theme.resolveTheme('dark', false), 'dark');
  assert.equal(Theme.QUERY, '(prefers-color-scheme: dark)');
});

test('modo oscuro: se aplica antes de dibujar y cubre mapas y módulos', () => {
  assert.ok(html.indexOf('src/theme.js') < html.indexOf('<body'), 'theme.js va en <head>');
  ['.ecew {', '.eclr {', '.ecrc-root {', '.ecr-root {', '.leaflet-tile-pane', '.sec-bar'].forEach(s => assert.ok(dark.includes(s), s));
});

test('hoja desde abajo: «Más detalles» y «Ver avisos oficiales» la usan en celular', () => {
  const ew = read('src/early-warning.js');
  assert.match(ew, /class="ecew-more"[^>]*data-sheet/);
  assert.match(ew, /class="ecew-official-more" data-sheet/);
  const sheet = read('src/bottom-sheet.css');
  assert.match(sheet, /@media \(max-width: 640px\)/, 'solo en celular');
  assert.match(sheet, /safe-area-inset-bottom/, 'respeta la barra del iPhone');
  assert.ok(html.includes('src/bottom-sheet.js') && html.includes('src/bottom-sheet.css'));
});

test('espaciado de 8 dentro de las tarjetas y sin tonos sin significado', () => {
  assert.match(apple, /\.control-card, \.impact-card, \.agent-card, \.chart-card, \.scenario-card, \.ecrc-root, \.ecr-root \{ padding: var\(--s-3\)/);
  ['.rain-tag', '.nino-preset', '.agent-run', '.ecew-badge, .ecrc-demo-badge', '.ecr-badge'].forEach(s => assert.ok(apple.includes(s), s));
  // ninguna medida de espaciado propia fuera de múltiplos de 8
  [...apple.matchAll(/--s-\d: (\d+)px/g)].forEach(m => assert.equal(Number(m[1]) % 8, 0));
});

test('modo oscuro: los lugares de «¿Dónde llueve?» se leen (sin fondo claro debajo)', () => {
  const lr = read('src/live-rain.css');
  // el renglón no tiene fondo propio: si lo tuviera, el celeste claro se vería bajo el botón semitransparente
  assert.match(lr, /\.eclr-item \{[^}]*background: transparent !important/);
  assert.match(dark, /\.eclr-item--rain \.eclr-item-btn \{ background: rgba/);
  assert.match(dark, /\.eclr \{\s*--eclr-ink: #e7eef1/, 'texto claro en oscuro');
});
