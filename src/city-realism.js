/*!
 * EcoTwinCityRealism v1.0.0
 * Más realismo en el 3D de Santo Domingo, sin tocar app.js:
 *
 *  1. Alturas reales: pisos de OpenStreetMap (assets/santo-domingo-buildings.json). Planta baja de
 *     3,0 m (3,6 m en comercios y edificios públicos), pisos de 2,9 m y techo encima. Si OSM no tiene
 *     el dato, se estima con los vecinos o el tipo de edificio (y queda marcado como estimado).
 *  2. Techos típicos: zinc (nuevo, gastado u oxidado), teja y losa de hormigón; tanques de agua en
 *     muchas losas.
 *  3. Vegetación tropical: palmeras, plátanos y árboles de copa ancha (algún guayacán florecido),
 *     en los mismos lugares que la vegetación original, sin quedar dentro de los edificios.
 *
 * Todo se puede deshacer con destroy(): guarda posiciones y colores originales.
 */
(function (root, factory) {
  'use strict';
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.EcoTwinCityRealism = api;
})(typeof window !== 'undefined' ? window : null, function () {
  'use strict';

  // Códigos del archivo de datos (los mismos que scripts/build-osm-buildings.mjs)
  const T = { other: 0, house: 1, apartments: 2, retail: 3, school: 4, public: 5, church: 6, industrial: 7 };
  const ROOF_CODE = { auto: 0, losa: 1, teja: 2, zinc: 3 };

  const ROOF_COLORS = {
    zinc: [0xa9b1b4, 0x969c9c, 0x8b867c, 0x8a5b3f, 0x7d5a45],   // galvanizado, gris, gastado, oxidado
    teja: [0xa4503a, 0xb3613f, 0x9a4a36, 0xb8704f],
    losa: [0xbdb9af, 0xaaa69d, 0xc4beb1, 0x9e9b93]
  };

  /** Número entre 0 y 1, siempre igual para el mismo punto (variación sin azar). */
  function hash01(x, z) {
    const s = Math.sin(x * 12.9898 + z * 78.233) * 43758.5453;
    return s - Math.floor(s);
  }

  // ---------------------------------------------------------------------------
  // Reglas de altura y techo
  // ---------------------------------------------------------------------------
  /** Tipo de techo: respeta OSM si lo dice; si no, lo típico en Santo Domingo según tipo y pisos. */
  function roofStyle(type, levels, roofCode, h) {
    if (roofCode === ROOF_CODE.losa) return 'losa';
    if (roofCode === ROOF_CODE.teja) return 'teja';
    if (roofCode === ROOF_CODE.zinc) return 'zinc';
    if (type === T.church) return 'teja';
    if (type === T.industrial) return 'zinc';
    if (levels >= 3 || type === T.apartments || ((type === T.public || type === T.school) && levels >= 2)) return h < 0.8 ? 'losa' : 'zinc';
    return h < 0.5 ? 'zinc' : h < 0.8 ? 'losa' : 'teja';
  }

  /** Altura visible sobre el suelo (m). */
  function buildingHeight(levels, type, style) {
    const n = Math.max(1, Math.round(levels || 1));
    if (type === T.church) return 6 + (n - 1) * 3.2 + 1.5;
    if (type === T.industrial) return 5 + (n - 1) * 3.5 + 0.8;
    const ground = (type === T.retail || type === T.public || type === T.school) ? 3.6 : 3.0;
    const roof = style === 'losa' ? 0.5 : style === 'teja' ? 1.2 : 0.8;   // pretil o volumen del techo
    return ground + (n - 1) * 2.9 + roof;
  }

  function roofColor(style, h) {
    const list = ROOF_COLORS[style] || ROOF_COLORS.losa;
    return list[Math.floor(h * list.length) % list.length];
  }

  /** Especie de vegetación para un punto. */
  function speciesFor(h) { return h < 0.36 ? 'palm' : h < 0.6 ? 'plantain' : 'canopy'; }

  // ---------------------------------------------------------------------------
  // Geometría de los edificios
  // ---------------------------------------------------------------------------
  /**
   * Separa una malla de triángulos sueltos en edificios (piezas conectadas por vértices compartidos).
   * @param {Float32Array} local  posiciones locales (para unir vértices iguales)
   * @param {Float32Array} world  posiciones en metros (para medir)
   */
  function componentsOf(local, world) {
    const n = local.length / 3, parent = new Int32Array(n);
    for (let i = 0; i < n; i++) parent[i] = i;
    const find = x => { while (parent[x] !== x) { parent[x] = parent[parent[x]]; x = parent[x]; } return x; };
    const seen = new Map();
    for (let i = 0; i < n; i++) {
      const k = Math.round(local[i * 3] * 1e6) + ',' + Math.round(local[i * 3 + 1] * 1e6) + ',' + Math.round(local[i * 3 + 2] * 1e6);
      const o = seen.get(k); if (o === undefined) seen.set(k, i); else parent[find(i)] = find(o);
    }
    for (let t = 0; t + 2 < n; t += 3) { const a = find(t); parent[find(t + 1)] = a; parent[find(t + 2)] = a; }
    const byRoot = new Map(), of = new Int32Array(n), comps = [];
    for (let i = 0; i < n; i++) {
      const r = find(i); let id = byRoot.get(r);
      if (id === undefined) { id = comps.length; byRoot.set(r, id); comps.push({ n: 0, sx: 0, sz: 0, minX: Infinity, maxX: -Infinity, minZ: Infinity, maxZ: -Infinity, maxY: -Infinity }); }
      of[i] = id;
      const c = comps[id], x = world[i * 3], y = world[i * 3 + 1], z = world[i * 3 + 2];
      c.n++; c.sx += x; c.sz += z;
      if (x < c.minX) c.minX = x; if (x > c.maxX) c.maxX = x; if (z < c.minZ) c.minZ = z; if (z > c.maxZ) c.maxZ = z; if (y > c.maxY) c.maxY = y;
    }
    comps.forEach(c => { c.cx = c.sx / c.n; c.cz = c.sz / c.n; });
    return { of, comps };
  }

  /** Búsqueda rápida por celdas: el elemento más cercano dentro de «tol» metros. */
  function gridIndex(items, getXZ, cell) {
    const g = new Map();
    items.forEach((it, i) => { const [x, z] = getXZ(it); const k = Math.floor(x / cell) + ',' + Math.floor(z / cell); if (!g.has(k)) g.set(k, []); g.get(k).push(i); });
    return {
      nearest(x, z, tol) {
        let best = -1, bd = tol * tol;
        const r = Math.ceil(tol / cell), cx = Math.floor(x / cell), cz = Math.floor(z / cell);
        for (let dx = -r; dx <= r; dx++) for (let dz = -r; dz <= r; dz++) {
          for (const i of g.get((cx + dx) + ',' + (cz + dz)) || []) { const [ix, iz] = getXZ(items[i]); const d = (ix - x) ** 2 + (iz - z) ** 2; if (d <= bd) { bd = d; best = i; } }
        }
        return best;
      },
      near(x, z) { return g.get(Math.floor(x / cell) + ',' + Math.floor(z / cell)) || []; }
    };
  }

  /** Altura del suelo en un punto, con los vértices del terreno (en metros). */
  function groundSampler(worldTerrain) {
    const pts = [];
    for (let i = 0; i < worldTerrain.length; i += 3) pts.push([worldTerrain[i], worldTerrain[i + 1], worldTerrain[i + 2]]);
    const idx = gridIndex(pts, p => [p[0], p[2]], 25);
    return (x, z) => { const i = idx.nearest(x, z, 60); return i < 0 ? null : pts[i][1]; };
  }

  /**
   * Estira o encoge cada edificio para que mida su altura real sobre el suelo.
   * Solo mueve los vértices que están sobre el suelo (la base enterrada queda igual).
   */
  function applyHeights(world, of, comps, targets, ground) {
    let changed = 0;
    for (let i = 0; i < of.length; i++) {
      const c = comps[of[i]], H = targets[of[i]];
      if (!H || c.g == null) continue;
      const cur = c.maxY - c.g;
      if (cur < 0.5) continue;
      const y = world[i * 3 + 1];
      if (y > c.g) { world[i * 3 + 1] = c.g + (y - c.g) * (H / cur); changed++; }
    }
    return changed;
  }

  // ---------------------------------------------------------------------------
  // Vegetación tropical (geometrías simples, con pocas caras)
  // ---------------------------------------------------------------------------
  function leafStrip(THREE, len, width, rise, droop, seg) {
    const pts = [];
    for (let s = 0; s < seg; s++) {
      const a = s / seg, b = (s + 1) / seg;
      const p = t => [t * len, Math.sin(t * Math.PI * 0.55) * rise - t * t * droop, 0];
      const w = t => width * Math.sin(Math.PI * Math.min(1, t * 1.05 + 0.04));
      const [ax, ay] = p(a), [bx, by] = p(b), wa = w(a), wb = w(b);
      pts.push(ax, ay, -wa, bx, by, -wb, bx, by, wb, ax, ay, -wa, bx, by, wb, ax, ay, wa);
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pts, 3));
    return g;
  }
  function crown(THREE, count, make, tiltDeg, y) {
    const parts = [];
    for (let i = 0; i < count; i++) {
      const g = make(i);
      g.rotateZ((tiltDeg + (i % 2) * 8) * Math.PI / 180);
      g.rotateY(i / count * Math.PI * 2 + (i % 3) * 0.2);
      g.translate(0, y, 0);
      parts.push(g);
    }
    return merge(THREE, parts);
  }
  function merge(THREE, geoms) {
    const arrays = geoms.map(g => (g.index ? g.toNonIndexed() : g).getAttribute('position').array);
    const out = new Float32Array(arrays.reduce((s, a) => s + a.length, 0));
    let o = 0; arrays.forEach(a => { out.set(a, o); o += a.length; });
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(out, 3));
    g.computeVertexNormals();
    return g;
  }
  function speciesGeometries(THREE) {
    const trunk = (r0, r1, h) => { const g = new THREE.CylinderGeometry(r1, r0, h, 7, 1, true); g.translate(0, h / 2, 0); return g; };
    return {
      palm: { trunk: trunk(0.26, 0.17, 1), leaves: crown(THREE, 9, () => leafStrip(THREE, 3.4, 0.38, 0.9, 2.6, 6), 10, 0) },
      plantain: { trunk: trunk(0.2, 0.15, 1), leaves: crown(THREE, 7, () => leafStrip(THREE, 1.9, 0.42, 1.1, 0.9, 5), 38, 0) },
      canopy: {
        trunk: trunk(0.32, 0.22, 1),
        leaves: (() => { const g = new THREE.IcosahedronGeometry(1, 1); g.scale(1, 0.5, 1); return g; })()
      }
    };
  }

  /** Esquina común de créditos del mapa 3D (la comparten satélite y OSM). */
  function creditsBox(overlay) {
    let box = overlay.querySelector('.map-credits');
    if (!box) { box = document.createElement('div'); box.className = 'map-credits'; overlay.appendChild(box); }
    return box;
  }

  // ---------------------------------------------------------------------------
  // Instancia
  // ---------------------------------------------------------------------------
  function create(options) {
    const o = Object.assign({
      THREE: null, scene: null, buildings: null, terrain: null, vegetation: [],
      data: null, dataUrl: null, overlay: null, onChange: null, log: null,
      parts: { heights: true, roofs: true, tanks: true, vegetation: true }
    }, options || {});
    const THREE = o.THREE;
    if (!THREE || !o.scene || !o.buildings || !o.terrain) throw new Error('EcoTwinCityRealism: faltan THREE, scene, edificios o terreno.');
    const parts = Object.assign({ heights: true, roofs: true, tanks: true, vegetation: true }, o.parts);
    const notify = () => { if (typeof o.onChange === 'function') { try { o.onChange(); } catch (e) { /* noop */ } } };
    const warn = m => { if (o.log) o.log('[EcoTwin realismo] ' + m); };
    const saved = { positions: null, colors: null, hiddenVeg: [] };
    const added = [];
    const stats = { buildings: 0, fromOsm: 0, estimated: 0, resized: 0, roofs: {}, tanks: 0, plants: {} };
    let credit = null, destroyed = false;

    async function loadData() {
      if (o.data) return o.data;
      if (!o.dataUrl || typeof fetch !== 'function') return null;
      try { const r = await fetch(o.dataUrl); return r.ok ? await r.json() : null; } catch (e) { return null; }
    }

    function axisAligned(m) {
      const e = m.elements;
      return Math.abs(e[1]) + Math.abs(e[2]) + Math.abs(e[4]) + Math.abs(e[6]) + Math.abs(e[8]) + Math.abs(e[9]) < 1e-6 ? e : null;
    }
    function toWorld(mesh) {
      mesh.updateMatrixWorld(true);
      const e = axisAligned(mesh.matrixWorld);
      if (!e) return null;
      const a = mesh.geometry.getAttribute('position').array, w = new Float32Array(a.length);
      for (let i = 0; i < a.length; i += 3) { w[i] = a[i] * e[0] + e[12]; w[i + 1] = a[i + 1] * e[5] + e[13]; w[i + 2] = a[i + 2] * e[10] + e[14]; }
      return { w, e };
    }

    function run(data) {
      if (destroyed) return stats;
      const geo = o.buildings.geometry, pos = geo.getAttribute('position');
      const bw = toWorld(o.buildings), tw = toWorld(o.terrain);
      if (!bw || !tw) { warn('modelo rotado: no se ajustan edificios'); return stats; }
      const { of, comps } = componentsOf(pos.array, bw.w);
      const ground = groundSampler(tw.w);
      comps.forEach(c => { c.g = ground(c.cx, c.cz); });

      // Datos de OSM por edificio
      const rows = data && Array.isArray(data.buildings) ? data.buildings : [];
      const dIdx = gridIndex(rows, r => [r[0], r[1]], 10);
      const targets = new Float32Array(comps.length);
      comps.forEach((c, i) => {
        const k = rows.length ? dIdx.nearest(c.cx, c.cz, 2.5) : -1;
        const r = k >= 0 ? rows[k] : null;
        const levels = r ? r[2] : 2, type = r ? r[3] : T.other, roofCode = r ? r[4] : 0, est = r ? r[5] : 2;
        const h = hash01(c.cx * 0.37, c.cz * 0.61);
        c.levels = levels; c.type = type; c.style = roofStyle(type, levels, roofCode, h); c.h = h;
        if (est === 0) stats.fromOsm++; else stats.estimated++;
        targets[i] = buildingHeight(levels, type, c.style);
        stats.roofs[c.style] = (stats.roofs[c.style] || 0) + 1;
      });
      stats.buildings = comps.length;

      // 1) Alturas
      if (parts.heights) {
        saved.positions = pos.array.slice();
        const before = bw.w.slice();
        applyHeights(bw.w, of, comps, targets, ground);
        const e = bw.e;
        for (let i = 0; i < pos.count; i++) if (bw.w[i * 3 + 1] !== before[i * 3 + 1]) pos.array[i * 3 + 1] = (bw.w[i * 3 + 1] - e[13]) / e[5];
        comps.forEach((c, i) => { if (c.g != null && c.maxY - c.g >= 0.5) { c.top = c.g + targets[i]; stats.resized++; } else c.top = c.maxY; });
        pos.needsUpdate = true;
        geo.computeBoundingBox(); geo.computeBoundingSphere();
      } else comps.forEach(c => { c.top = c.maxY; });

      // 2) Techos (color de las caras que miran hacia arriba)
      const col = geo.getAttribute('color'), nor = geo.getAttribute('normal');
      if (parts.roofs && col && nor) {
        saved.colors = col.array.slice();
        const tmp = new THREE.Color();
        for (let i = 0; i < pos.count; i++) {
          if (nor.getY(i) <= 0.55) continue;
          const c = comps[of[i]];
          tmp.setHex(roofColor(c.style, hash01(c.cx * 1.7, c.cz * 2.3)));
          const shade = 0.9 + hash01(c.cx + i * 0.001, c.cz) * 0.06 + c.h * 0.08;
          col.setXYZ(i, tmp.r * shade, tmp.g * shade, tmp.b * shade);
        }
        col.needsUpdate = true;
      }

      // 3) Tanques de agua en losas
      if (parts.tanks) {
        const spots = comps.filter(c => c.style === 'losa' && c.g != null && (c.maxX - c.minX) * (c.maxZ - c.minZ) > 60 && hash01(c.cx * 3.1, c.cz * 1.3) < 0.55);
        if (spots.length) {
          const g = new THREE.CylinderGeometry(0.55, 0.55, 1.15, 10); g.translate(0, 0.575, 0);
          const mesh = new THREE.InstancedMesh(g, new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.6 }), spots.length);
          const m = new THREE.Object3D(), tc = [0x1d2226, 0x2a5d8f, 0x1d2226, 0x8d9396];
          spots.forEach((c, i) => {
            const hx = hash01(c.cx, c.cz * 5.1) < 0.5 ? -1 : 1, hz = hash01(c.cx * 2.2, c.cz) < 0.5 ? -1 : 1;
            m.position.set(c.cx + hx * (c.maxX - c.minX) * 0.22, c.top, c.cz + hz * (c.maxZ - c.minZ) * 0.22);
            m.updateMatrix(); mesh.setMatrixAt(i, m.matrix);
            mesh.setColorAt(i, new THREE.Color(tc[Math.floor(hash01(c.cz, c.cx) * tc.length) % tc.length]));
          });
          mesh.castShadow = true; mesh.receiveShadow = true; mesh.name = 'tanques-de-agua';
          o.scene.add(mesh); added.push(mesh); stats.tanks = spots.length;
        }
      }

      // 4) Vegetación tropical en los lugares de la original
      const trunks = (o.vegetation || [])[0];
      if (parts.vegetation && trunks && trunks.isInstancedMesh) {
        const cIdx = gridIndex(comps, c => [c.cx, c.cz], 40);
        const insideBuilding = (x, z) => cIdx.near(x, z).concat(cIdx.near(x + 40, z), cIdx.near(x - 40, z), cIdx.near(x, z + 40), cIdx.near(x, z - 40))
          .some(i => { const c = comps[i]; return x > c.minX - 1 && x < c.maxX + 1 && z > c.minZ - 1 && z < c.maxZ + 1; });
        const m4 = new THREE.Matrix4(), p = new THREE.Vector3(), q = new THREE.Quaternion(), s = new THREE.Vector3();
        const spots = { palm: [], plantain: [], canopy: [] };
        for (let i = 0; i < trunks.count; i++) {
          trunks.getMatrixAt(i, m4); m4.decompose(p, q, s);
          if (insideBuilding(p.x, p.z)) continue;
          const h = hash01(p.x * 0.71, p.z * 0.43);
          spots[speciesFor(h)].push({ x: p.x, y: p.y, z: p.z, s: s.x, h });
        }
        const geos = speciesGeometries(THREE);
        const side = THREE.DoubleSide;
        const look = {
          palm: { trunk: 0x8b7d66, leaves: [0x4d8a3b, 0x5c9644, 0x6a9c48], h: [7, 12], crownScale: 1 },
          plantain: { trunk: 0x7c8f4c, leaves: [0x6eae48, 0x7dbb52, 0x8cc25b], h: [2.2, 3.2], crownScale: 1.1 },
          canopy: { trunk: 0x6b5440, leaves: [0x3e6b38, 0x4b7a3e, 0x577f43, 0x3f7440], h: [3.2, 4.6], crownScale: 3.6 }
        };
        Object.keys(spots).forEach(sp => {
          const list = spots[sp]; if (!list.length) return;
          const L = look[sp], G = geos[sp];
          const tr = new THREE.InstancedMesh(G.trunk, new THREE.MeshStandardMaterial({ color: L.trunk, roughness: 0.92 }), list.length);
          const lv = new THREE.InstancedMesh(G.leaves, new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.82, side }), list.length);
          const m = new THREE.Object3D();
          list.forEach((t, i) => {
            const v = hash01(t.z * 1.9, t.x * 0.7);
            const height = (L.h[0] + (L.h[1] - L.h[0]) * v) * (0.9 + 0.2 * Math.min(1, Math.max(0, t.s - 0.7)));
            const tilt = sp === 'palm' ? (hash01(t.x, t.z) - 0.5) * 0.16 : 0;
            m.position.set(t.x, t.y, t.z); m.rotation.set(tilt, t.h * 6.28, tilt * 0.6);
            m.scale.set(1, height, 1); m.updateMatrix(); tr.setMatrixAt(i, m.matrix);
            const cs = L.crownScale * (0.85 + 0.3 * t.s / 1.7);
            const top = new THREE.Vector3(0, sp === 'canopy' ? 1.05 : 1, 0).applyMatrix4(m.matrix);   // punta del tronco (aunque esté inclinado)
            m.position.copy(top); m.rotation.set(0, t.h * 6.28, 0);
            m.scale.set(cs, sp === 'canopy' ? cs * 0.9 : cs, cs); m.updateMatrix(); lv.setMatrixAt(i, m.matrix);
            // Algún guayacán florecido (amarillo) entre los árboles de copa ancha
            const yellow = sp === 'canopy' && hash01(t.z * 3.3, t.x) < 0.05;
            lv.setColorAt(i, new THREE.Color(yellow ? 0xd9b52e : L.leaves[Math.floor(hash01(t.x * 9.1, t.z) * L.leaves.length) % L.leaves.length]));
          });
          [tr, lv].forEach(x => { x.instanceMatrix.needsUpdate = true; x.castShadow = true; x.receiveShadow = true; x.name = 'vegetacion-' + sp; o.scene.add(x); added.push(x); });
          if (lv.instanceColor) lv.instanceColor.needsUpdate = true;
          stats.plants[sp] = list.length;
        });
        (o.vegetation || []).forEach(v => { if (v && v.visible) { v.visible = false; saved.hiddenVeg.push(v); } });
      }

      // Créditos (licencia ODbL de OpenStreetMap)
      if (o.overlay && typeof document !== 'undefined') {
        credit = document.createElement('div');
        credit.className = 'map-credit osm-credit';
        credit.textContent = 'Edificios: © OpenStreetMap';
        creditsBox(o.overlay).appendChild(credit);
      }
      notify();
      return stats;
    }

    const ready = loadData().then(data => {
      if (!data) warn('sin datos de OSM: se usan alturas estimadas');
      return run(data);
    }).catch(e => { warn(e.message); return stats; });

    return {
      ready,
      getStats: () => JSON.parse(JSON.stringify(stats)),
      destroy() {
        destroyed = true;
        const geo = o.buildings.geometry;
        if (saved.positions) { geo.getAttribute('position').array.set(saved.positions); geo.getAttribute('position').needsUpdate = true; geo.computeBoundingBox(); geo.computeBoundingSphere(); }
        if (saved.colors && geo.getAttribute('color')) { geo.getAttribute('color').array.set(saved.colors); geo.getAttribute('color').needsUpdate = true; }
        saved.hiddenVeg.forEach(v => { v.visible = true; });
        added.splice(0).forEach(m => { o.scene.remove(m); if (m.geometry) m.geometry.dispose(); if (m.material) m.material.dispose(); });
        if (credit) credit.remove();
        notify();
      }
    };
  }

  return { version: '1.0.0', create, roofStyle, buildingHeight, roofColor, speciesFor, componentsOf, gridIndex, groundSampler, applyHeights, hash01, T, ROOF_COLORS };
});
