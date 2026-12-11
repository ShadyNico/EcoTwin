// Genera assets/santo-domingo-places.json: calles con nombre y barrios (cooperativas, urbanizaciones)
// del área del modelo 3D, para nombrar los puntos inundados. Datos © colaboradores de OpenStreetMap (ODbL).
//
// Uso:  node scripts/build-osm-places.mjs             (descarga con la API Overpass)
//       node scripts/build-osm-places.mjs osm.json    (usa una descarga guardada)
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const OUT = path.join(root, 'assets', 'santo-domingo-places.json');
const CENTER = { lat: -0.253734, lng: -79.176284 };     // SD_CENTER de app.js
const B = '(-0.2685,-79.191,-0.239,-79.1615)';
const QUERY = `[out:json][timeout:120];(way["highway"]["name"]${B};node["place"~"neighbourhood|suburb|quarter"]${B};way["place"~"neighbourhood|suburb|quarter"]${B};);out tags geom;`;

async function download() {
  for (let i = 1; ; i++) {
    try {
      const r = await fetch('https://overpass-api.de/api/interpreter?data=' + encodeURIComponent(QUERY), { headers: { 'User-Agent': 'EcoTwin-hackaton/1.0' } });
      return (await r.json()).elements;
    } catch (e) {
      if (i >= 5) throw new Error('Overpass no respondió: ' + e.message);
      await new Promise(r => setTimeout(r, 5000));
    }
  }
}

async function main() {
  const els = process.argv[2] ? JSON.parse(fs.readFileSync(process.argv[2], 'utf8')).elements : await download();
  const cos = Math.cos(CENTER.lat * Math.PI / 180);
  const xz = (lat, lng) => [Math.round((lng - CENTER.lng) * 111320 * cos), Math.round(-(lat - CENTER.lat) * 111320)];
  const streets = els.filter(e => e.type === 'way' && e.tags && e.tags.highway && e.tags.name && e.geometry)
    .map(e => [e.tags.name, e.tags.highway, e.geometry.flatMap(g => xz(g.lat, g.lon))]);
  const places = els.filter(e => e.tags && e.tags.place && e.tags.name).map(e => {
    if (e.type === 'node') return [e.tags.name, ...xz(e.lat, e.lon), []];
    const pts = (e.geometry || []).flatMap(g => xz(g.lat, g.lon));
    let sx = 0, sz = 0; for (let i = 0; i < pts.length; i += 2) { sx += pts[i]; sz += pts[i + 1]; }
    const n = pts.length / 2 || 1;
    return [e.tags.name, Math.round(sx / n), Math.round(sz / n), pts];
  });
  const out = {
    version: 1,
    source: '© colaboradores de OpenStreetMap (ODbL) · consulta Overpass ' + new Date().toISOString().slice(0, 10),
    note: 'Coordenadas en metros del modelo: x = este, z = sur (−norte), centro en SD_CENTER.',
    streets, places
  };
  fs.writeFileSync(OUT, JSON.stringify(out));
  console.log(`${streets.length} tramos de calle (${new Set(streets.map(s => s[0])).size} nombres) · ${places.length} barrios`);
  console.log(`→ ${path.relative(root, OUT)} (${(fs.statSync(OUT).size / 1024).toFixed(0)} KB)`);
}
main().catch(e => { console.error(e.message); process.exit(1); });
