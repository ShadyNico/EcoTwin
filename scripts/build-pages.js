#!/usr/bin/env node
/*
 * Construye la carpeta dist/ para publicar EcoTwin en Cloudflare Pages (u otro hosting estático).
 *
 *   npm ci            → instala Three.js y Leaflet en node_modules/
 *   npm run build     → crea dist/ con SOLO lo que la página necesita
 *
 * IMPORTANTE: Cloudflare Pages NO publica ninguna carpeta llamada «node_modules»
 * (la excluye a propósito). Por eso las librerías se copian a dist/vendor/ y, solo
 * en la copia publicada (dist/index.html), las rutas ./node_modules/ pasan a ./vendor/.
 * El index.html del proyecto no cambia: en local sigue funcionando igual.
 */
'use strict';
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const OUT = path.join(ROOT, 'dist');
const VENDOR = 'vendor';

function copy(rel, dest) {
  const from = path.join(ROOT, rel), to = path.join(OUT, dest || rel);
  if (!fs.existsSync(from)) throw new Error('Falta ' + rel + (rel.startsWith('node_modules') ? ' (¿ejecutaste npm ci?)' : ''));
  fs.mkdirSync(path.dirname(to), { recursive: true });
  fs.cpSync(from, to, { recursive: true });
}
const toVendor = rel => rel.replace(/^node_modules\//, VENDOR + '/');

fs.rmSync(OUT, { recursive: true, force: true });
fs.mkdirSync(OUT, { recursive: true });

// 1) Archivos propios de la app
['app.js', 'styles.css', 'src', 'assets'].forEach(rel => copy(rel));

// 2) Librerías que index.html carga desde node_modules → dist/vendor/
let html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
const vendor = [...new Set([...html.matchAll(/(?:src|href)="\.?\/?(node_modules\/[^"]+)"/g)].map(m => m[1]))];
vendor.forEach(rel => copy(rel, toVendor(rel)));
copy('node_modules/leaflet/dist', toVendor('node_modules/leaflet/dist')); // imágenes de los marcadores

// 3) index.html publicado con las rutas a vendor/
html = html.replace(/((?:src|href)=")(\.?\/?)node_modules\//g, `$1$2${VENDOR}/`);
if (/node_modules\//.test(html)) throw new Error('Quedó alguna ruta a node_modules en dist/index.html');
fs.writeFileSync(path.join(OUT, 'index.html'), html);

// 4) Comprobación: todo lo que pide la página existe en dist/
const refs = [...html.matchAll(/(?:src|href)="(?!https?:|data:|#)([^"]+)"/g)].map(m => m[1].replace(/^\.\//, ''));
const missing = refs.filter(r => !fs.existsSync(path.join(OUT, r)));
if (missing.length) throw new Error('Faltan en dist/: ' + missing.join(', '));

// 5) Cabeceras: el modelo 3D y las librerías se guardan en caché del navegador
fs.writeFileSync(path.join(OUT, '_headers'), [
  '/assets/*', '  Cache-Control: public, max-age=86400',
  `/${VENDOR}/*`, '  Cache-Control: public, max-age=604800',
  ''
].join('\n'));

let files = 0, bytes = 0;
(function walk(d) { for (const f of fs.readdirSync(d)) { const p = path.join(d, f), s = fs.statSync(p); if (s.isDirectory()) walk(p); else { files++; bytes += s.size; } } })(OUT);
console.log(`dist/ listo: ${files} archivos, ${(bytes / 1048576).toFixed(1)} MB · ${vendor.length} librerías en ${VENDOR}/ · ${refs.length} rutas verificadas.`);
