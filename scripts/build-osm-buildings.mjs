// Genera assets/santo-domingo-buildings.json: pisos, tipo y techo de cada edificio del modelo 3D,
// a partir de OpenStreetMap (© colaboradores de OpenStreetMap, licencia ODbL).
//
// Uso:  node scripts/build-osm-buildings.mjs               (descarga OSM con la API Overpass)
//       node scripts/build-osm-buildings.mjs osm.json      (usa una descarga guardada: {elements:[...]})
//
// Cómo funciona:
//  1. Lee el modelo (GLB) y separa la malla «Buildings» en edificios (piezas conectadas).
//  2. Ubica cada edificio en metros, igual que app.js (escala 15000.3 / 10000.2 y centrado).
//  3. Busca la huella de OSM que contiene su centro y toma building:levels, el tipo y el techo.
//  4. Si OSM no tiene pisos: mediana de los vecinos (≤ 60 m); si no hay vecinos, según el tipo.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const GLB = path.join(root, 'assets', 'santo-domingo-terraprinter.glb');
const OUT = path.join(root, 'assets', 'santo-domingo-buildings.json');
const SCALE = [15000.3, 10000.2, 15000.3];
const CENTER = { lat: -0.253734, lng: -79.176284 };
const BBOX = [-0.2685, -79.191, -0.239, -79.1615];     // un poco más grande que el modelo

// Tipos y techos (códigos compactos; los mismos que usa src/city-realism.js)
const TYPES = { other: 0, house: 1, apartments: 2, retail: 3, school: 4, public: 5, church: 6, industrial: 7 };
function typeOf(t) {
  const b = (t.building || '').toLowerCase(), a = (t.amenity || '').toLowerCase();
  if (['house', 'residential', 'detached', 'semidetached_house', 'terrace', 'hut', 'bungalow'].includes(b)) return TYPES.house;
  if (['apartments', 'dormitory', 'hotel'].includes(b)) return TYPES.apartments;
  if (['retail', 'commercial', 'supermarket', 'kiosk', 'office'].includes(b)) return TYPES.retail;
  if (['school', 'university', 'college', 'kindergarten'].includes(b) || ['school', 'university', 'college'].includes(a)) return TYPES.school;
  if (['public', 'civic', 'government', 'hospital', 'fire_station', 'police'].includes(b) || ['hospital', 'townhall', 'police'].includes(a)) return TYPES.public;
  if (['church', 'chapel', 'cathedral', 'religious', 'mosque', 'temple'].includes(b) || a === 'place_of_worship') return TYPES.church;
  if (['warehouse', 'industrial', 'garage', 'garages', 'shed', 'roof', 'service', 'hangar', 'parking'].includes(b)) return TYPES.industrial;
  return TYPES.other;
}
// 0 = automático, 1 = losa (plano), 2 = teja (inclinado), 3 = zinc / metal
function roofOf(t) {
  const m = (t['roof:material'] || '').toLowerCase(), s = (t['roof:shape'] || '').toLowerCase();
  if (['metal', 'tin', 'metal_sheet', 'zinc'].includes(m)) return 3;
  if (['roof_tiles', 'tiles', 'clay'].includes(m)) return 2;
  if (s === 'flat' || m === 'concrete') return 1;
  if (['gabled', 'hipped', 'gambrel', 'skillion', 'pyramidal'].includes(s)) return 2;
  return 0;
}
const DEFAULT_LEVELS = { 0: 2, 1: 2, 2: 3, 3: 2, 4: 2, 5: 2, 6: 1, 7: 1 };

async function fetchOsm() {
  const [S, W, N, E] = BBOX, mid = [(S + N) / 2, (W + E) / 2];
  const boxes = [[S, W, mid[0], mid[1]], [S, mid[1], mid[0], E], [mid[0], W, N, mid[1]], [mid[0], mid[1], N, E]];
  const all = new Map();
  for (const [s, w, n, e] of boxes) {
    const q = `[out:json][timeout:120];way["building"](${s},${w},${n},${e});out tags geom;`;
    for (let i = 1; ; i++) {
      try {
        const r = await fetch('https://overpass-api.de/api/interpreter?data=' + encodeURIComponent(q), { headers: { 'User-Agent': 'EcoTwin-hackaton/1.0' } });
        (await r.json()).elements.forEach(x => all.set(x.id, x));
        break;
      } catch (err) {
        if (i >= 5) throw new Error('Overpass no respondió: ' + err.message);
        await new Promise(r => setTimeout(r, 5000));
      }
    }
  }
  return [...all.values()];
}

function readGlb() {
  const b = fs.readFileSync(GLB), jl = b.readUInt32LE(12), j = JSON.parse(b.slice(20, 20 + jl).toString()), bin = 20 + jl + 8;
  const pos = mi => {
    const acc = j.accessors[j.meshes[mi].primitives[0].attributes.POSITION], bv = j.bufferViews[acc.bufferView];
    const off = bin + (bv.byteOffset || 0) + (acc.byteOffset || 0), st = bv.byteStride || 12, a = new Float32Array(acc.count * 3);
    for (let i = 0; i < acc.count; i++) for (let k = 0; k < 3; k++) a[i * 3 + k] = b.readFloatLE(off + i * st + k * 4);
    return a;
  };
  const nodes = j.nodes.filter(n => n.mesh != null);
  let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
  nodes.forEach(n => { const a = pos(n.mesh); for (let i = 0; i < a.length; i += 3) { const x = a[i] * SCALE[0], z = a[i + 2] * SCALE[2]; if (x < minX) minX = x; if (x > maxX) maxX = x; if (z < minZ) minZ = z; if (z > maxZ) maxZ = z; } });
  return { buildings: pos(nodes.find(n => n.name === 'Buildings').mesh), cx: (minX + maxX) / 2, cz: (minZ + maxZ) / 2 };
}

/** Piezas conectadas por vértices compartidos (misma idea que pruneThinBoundaryWalls de app.js). */
function components(P) {
  const n = P.length / 3, parent = new Int32Array(n).map((_, i) => i);
  const find = x => { while (parent[x] !== x) { parent[x] = parent[parent[x]]; x = parent[x]; } return x; };
  const seen = new Map();
  for (let i = 0; i < n; i++) {
    const k = Math.round(P[i * 3] * 1e6) + ',' + Math.round(P[i * 3 + 1] * 1e6) + ',' + Math.round(P[i * 3 + 2] * 1e6);
    const o = seen.get(k); if (o === undefined) seen.set(k, i); else parent[find(i)] = find(o);
  }
  for (let t = 0; t < n; t += 3) { const a = find(t); parent[find(t + 1)] = a; parent[find(t + 2)] = a; }
  const m = new Map();
  for (let i = 0; i < n; i++) { const r = find(i); let c = m.get(r); if (!c) m.set(r, c = { n: 0, sx: 0, sz: 0 }); c.n++; c.sx += P[i * 3]; c.sz += P[i * 3 + 2]; }
  return [...m.values()];
}

const inside = (x, z, pts) => { let c = false; for (let i = 0, k = pts.length - 1; i < pts.length; k = i++) { const [xi, zi] = pts[i], [xk, zk] = pts[k]; if ((zi > z) !== (zk > z) && x < (xk - xi) * (z - zi) / (zk - zi) + xi) c = !c; } return c; };

async function main() {
  const osm = process.argv[2] ? JSON.parse(fs.readFileSync(process.argv[2], 'utf8')).elements : await fetchOsm();
  const cos = Math.cos(CENTER.lat * Math.PI / 180);
  const polys = osm.filter(e => e.geometry && e.tags).map(e => {
    const pts = e.geometry.map(g => [(g.lon - CENTER.lng) * 111320 * cos, -(g.lat - CENTER.lat) * 111320]);
    const xs = pts.map(p => p[0]), zs = pts.map(p => p[1]);
    return { pts, t: e.tags, box: [Math.min(...xs), Math.max(...xs), Math.min(...zs), Math.max(...zs)] };
  });
  const { buildings, cx, cz } = readGlb();
  const list = components(buildings).map(c => {
    const x = c.sx / c.n * SCALE[0] - cx, z = c.sz / c.n * SCALE[2] - cz;
    const p = polys.find(p => x >= p.box[0] && x <= p.box[1] && z >= p.box[2] && z <= p.box[3] && inside(x, z, p.pts));
    const lv = p ? Math.round(parseFloat(p.t['building:levels'])) : NaN;
    return { x, z, levels: lv > 0 && lv < 40 ? lv : 0, type: p ? typeOf(p.t) : 0, roof: p ? roofOf(p.t) : 0, est: 0, matched: !!p };
  });
  // Pisos faltantes: mediana de los vecinos con dato (≤ 60 m) o valor típico del tipo
  const known = list.filter(b => b.levels > 0);
  list.filter(b => !b.levels).forEach(b => {
    const near = known.filter(k => (k.x - b.x) ** 2 + (k.z - b.z) ** 2 < 3600).map(k => k.levels).sort((a, c) => a - c);
    if (near.length >= 3) { b.levels = near[near.length >> 1]; b.est = 1; } else { b.levels = DEFAULT_LEVELS[b.type]; b.est = 2; }
  });
  const out = {
    version: 1,
    source: '© colaboradores de OpenStreetMap (ODbL) · consulta Overpass ' + new Date().toISOString().slice(0, 10),
    fields: ['x', 'z', 'pisos', 'tipo', 'techo', 'estimado'],
    types: Object.keys(TYPES), roofs: ['auto', 'losa', 'teja', 'zinc'], estimated: ['OSM', 'vecinos', 'tipo'],
    buildings: list.map(b => [Math.round(b.x * 10) / 10, Math.round(b.z * 10) / 10, b.levels, b.type, b.roof, b.est])
  };
  fs.writeFileSync(OUT, JSON.stringify(out));
  const c = k => list.filter(k).length;
  console.log(`${list.length} edificios · ${c(b => b.matched)} con huella OSM · pisos de OSM: ${c(b => !b.est)} · por vecinos: ${c(b => b.est === 1)} · por tipo: ${c(b => b.est === 2)}`);
  console.log(`→ ${path.relative(root, OUT)} (${(fs.statSync(OUT).size / 1024).toFixed(0)} KB)`);
}
main().catch(e => { console.error(e.message); process.exit(1); });
