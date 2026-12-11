#!/usr/bin/env node
/*
 * Construye la carpeta dist/ para publicar EcoTwin en Cloudflare Pages (u otro hosting estático).
 *
 *   npm ci            → instala Three.js y Leaflet en node_modules/
 *   npm run build     → crea dist/ con SOLO lo que la página necesita
 *
 * Copia index.html, app.js, styles.css, src/ y assets/, y de node_modules/ únicamente
 * los archivos que index.html carga (más leaflet/dist completo por sus imágenes).
 * Así no se publica toda la carpeta node_modules.
 */
'use strict';
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const OUT = path.join(ROOT, 'dist');

function copy(rel) {
  const from = path.join(ROOT, rel), to = path.join(OUT, rel);
  if (!fs.existsSync(from)) throw new Error('Falta ' + rel + (rel.startsWith('node_modules') ? ' (¿ejecutaste npm ci?)' : ''));
  fs.mkdirSync(path.dirname(to), { recursive: true });
  fs.cpSync(from, to, { recursive: true });
}

fs.rmSync(OUT, { recursive: true, force: true });
fs.mkdirSync(OUT, { recursive: true });

// 1) Archivos propios de la app
['index.html', 'app.js', 'styles.css', 'src', 'assets'].forEach(copy);

// 2) Archivos de node_modules que index.html carga
const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
const vendor = [...html.matchAll(/(?:src|href)="\.?\/?(node_modules\/[^"]+)"/g)].map(m => m[1]);
new Set(vendor).forEach(copy);
copy('node_modules/leaflet/dist'); // incluye las imágenes de los marcadores

// 3) Cabeceras: el modelo 3D y las librerías se guardan en caché del navegador
fs.writeFileSync(path.join(OUT, '_headers'), [
  '/assets/*', '  Cache-Control: public, max-age=86400',
  '/node_modules/*', '  Cache-Control: public, max-age=604800',
  ''
].join('\n'));

// Resumen
let files = 0, bytes = 0;
(function walk(d) { for (const f of fs.readdirSync(d)) { const p = path.join(d, f), s = fs.statSync(p); if (s.isDirectory()) walk(p); else { files++; bytes += s.size; } } })(OUT);
console.log(`dist/ listo: ${files} archivos, ${(bytes / 1048576).toFixed(1)} MB (${vendor.length} de node_modules).`);
