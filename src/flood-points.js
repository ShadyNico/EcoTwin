/*!
 * EcoTwinFloodPoints v1.0.0
 * «¿Dónde se inundó?»: lista los puntos que se inundan en la simulación, con
 *  - coordenadas reales (latitud, longitud) de Santo Domingo,
 *  - calle, cruce y barrio más cercanos (OpenStreetMap),
 *  - profundidad simulada, nivel de peligro y edificios cercanos,
 *  - marcas numeradas en el mapa 3D, «Ver en 3D», abrir en un mapa y descargar (CSV / GeoJSON).
 * No modifica app.js: lee el estado de la simulación con un puerto (FloodSource).
 */
(function (root, factory) {
  'use strict';
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.EcoTwinFloodPoints = api;
})(typeof window !== 'undefined' ? window : null, function () {
  'use strict';

  const CENTER = { lat: -0.253734, lng: -79.176284 };     // SD_CENTER de app.js
  const M = 111320;

  /** Niveles de peligro por profundidad del agua (criterios habituales de gestión de riesgos). */
  const LEVELS = [
    { key: 'leve', label: 'Leve', min: 0, color: '#3d8fd1', advice: 'Charcos: cuidado al caminar.' },
    { key: 'moderada', label: 'Moderada', min: 0.15, color: '#d99a1e', advice: 'No cruzar caminando si el agua corre.' },
    { key: 'alta', label: 'Alta', min: 0.3, color: '#e0662b', advice: 'Los autos pueden flotar. Evitar la zona.' },
    { key: 'muy-alta', label: 'Muy alta', min: 0.6, color: '#c2362b', advice: 'Peligro para personas y vehículos. Evacuar.' }
  ];
  function levelFor(depth) { let l = LEVELS[0]; LEVELS.forEach(x => { if (depth >= x.min) l = x; }); return l; }

  function toLatLng(x, z) {
    return { lat: CENTER.lat - z / M, lng: CENTER.lng + x / (M * Math.cos(CENTER.lat * Math.PI / 180)) };
  }

  /**
   * Une el agua del sector y los puntos bajos en una lista ordenada por profundidad.
   * Junta los puntos a menos de «mergeM» metros (se queda con el más profundo).
   */
  function collectPoints(state, opts) {
    const o = Object.assign({ minDepth: 0.03, mergeM: 45 }, opts || {});
    if (!state) return [];
    const raw = [];
    if (state.sector && state.sector.radius > 1 && state.sector.depth >= o.minDepth) raw.push(Object.assign({ kind: 'sector' }, state.sector));
    (state.runs || []).forEach(r => { if (r.radius > 0 && r.depth >= o.minDepth) raw.push(Object.assign({ kind: 'bajo' }, r)); });
    raw.sort((a, b) => b.depth - a.depth);
    const out = [];
    raw.forEach(p => { if (out.every(q => Math.hypot(p.x - q.x, p.z - q.z) > o.mergeM)) out.push(p); });
    return out;
  }

  /** Distancia de un punto a un segmento. */
  function segDist(px, pz, ax, az, bx, bz) {
    const dx = bx - ax, dz = bz - az, L = dx * dx + dz * dz;
    const t = L ? Math.max(0, Math.min(1, ((px - ax) * dx + (pz - az) * dz) / L)) : 0;
    return Math.hypot(px - (ax + t * dx), pz - (az + t * dz));
  }
  function insidePoly(x, z, pts) {
    let c = false;
    for (let i = 0, k = pts.length - 2; i < pts.length; k = i, i += 2) {
      const xi = pts[i], zi = pts[i + 1], xk = pts[k], zk = pts[k + 1];
      if ((zi > z) !== (zk > z) && x < (xk - xi) * (z - zi) / (zk - zi) + xi) c = !c;
    }
    return c;
  }
  function shortName(n) {
    return String(n).replace(/^Avenida\b/i, 'Av.').replace(/^Calle\b\s*/i, '').replace(/^Cooperativa\b/i, 'Coop.').replace(/^Urbanización\b/i, 'Urb.');
  }

  /** Calle más cercana, una calle que cruza cerca y el barrio. */
  function nameFor(x, z, places) {
    const res = { street: null, cross: null, barrio: null, streetM: null };
    if (!places) return res;
    const best = new Map();   // nombre → distancia mínima
    (places.streets || []).forEach(([name, , pts]) => {
      for (let i = 0; i + 3 < pts.length; i += 2) {
        if (Math.abs(pts[i] - x) > 400 && Math.abs(pts[i + 2] - x) > 400) continue;
        const d = segDist(x, z, pts[i], pts[i + 1], pts[i + 2], pts[i + 3]);
        if (!best.has(name) || d < best.get(name)) best.set(name, d);
      }
    });
    const sorted = [...best.entries()].sort((a, b) => a[1] - b[1]);
    if (sorted[0] && sorted[0][1] < 250) { res.street = shortName(sorted[0][0]); res.streetM = Math.round(sorted[0][1]); }
    if (sorted[1] && sorted[1][1] < 80) res.cross = shortName(sorted[1][0]);
    const list = places.places || [];
    const inside = list.find(p => p[3] && p[3].length >= 6 && insidePoly(x, z, p[3]));
    if (inside) res.barrio = shortName(inside[0]);
    else {
      let bd = 700;
      list.forEach(p => { const d = Math.hypot(p[1] - x, p[2] - z); if (d < bd) { bd = d; res.barrio = shortName(p[0]); } });
    }
    return res;
  }

  function placeLabel(n) {
    if (!n.street) return 'Punto sin calle con nombre';
    return n.cross ? `${n.street} y ${n.cross}` : n.street;
  }

  function buildingsWithin(x, z, r, zones) {
    let n = 0;
    (zones || []).forEach(b => { if (Math.hypot(b.x - x, b.z - z) <= r) n++; });
    return n;
  }

  /** Completa cada punto con coordenadas, nombre, nivel y edificios. */
  function describe(points, places, zones) {
    return points.map((p, i) => {
      const ll = toLatLng(p.x, p.z), n = nameFor(p.x, p.z, places), lv = levelFor(p.depth);
      return {
        n: i + 1, kind: p.kind, x: p.x, z: p.z, y: p.y, lat: ll.lat, lng: ll.lng,
        depth: p.depth, radius: p.radius, level: lv, buildings: buildingsWithin(p.x, p.z, p.radius, zones),
        street: n.street, cross: n.cross, barrio: n.barrio, place: placeLabel(n)
      };
    });
  }

  /** Nivel de peligro del punto → nivel de riesgo del centro de alertas. */
  const RISK_FOR = { leve: 'bajo', moderada: 'medio', alta: 'alto', 'muy-alta': 'critico' };

  /** Datos que recibe el centro de alertas para preparar la alerta de un punto inundado. */
  function alertPayload(p) {
    return {
      zone: { name: p.place + (p.barrio ? ' · ' + p.barrio : ''), lat: Number(p.lat.toFixed(6)), lng: Number(p.lng.toFixed(6)), radius: Math.round(p.radius), x: p.x, z: p.z },
      scenario: { riskLevel: RISK_FOR[p.level.key] || 'medio', depth: Number(p.depth.toFixed(2)),
        note: `Punto inundado n.º ${p.n} de la simulación · ${p.buildings} edificios cerca · ${p.level.advice}` }
    };
  }
  function pointKey(p) { return p.lat.toFixed(5) + ',' + p.lng.toFixed(5); }

  const fmt = (v, d) => v.toFixed(d).replace('.', ',');
  const coord = v => v.toFixed(5);

  function toCSV(list) {
    const esc = s => '"' + String(s == null ? '' : s).replace(/"/g, '""') + '"';
    const head = ['n', 'lugar', 'barrio', 'latitud', 'longitud', 'profundidad_m', 'nivel', 'radio_m', 'edificios_cercanos', 'tipo'];
    return [head.join(',')].concat(list.map(p => [p.n, esc(p.place), esc(p.barrio || ''), coord(p.lat), coord(p.lng),
      p.depth.toFixed(2), esc(p.level.label), Math.round(p.radius), p.buildings, p.kind === 'sector' ? 'centro del sector' : 'punto bajo'].join(','))).join('\n');
  }
  function toGeoJSON(list, meta) {
    return {
      type: 'FeatureCollection',
      properties: Object.assign({ aviso: 'Simulación educativa EcoTwin. No es una medición ni una alerta oficial.' }, meta || {}),
      features: list.map(p => ({
        type: 'Feature',
        geometry: { type: 'Point', coordinates: [Number(coord(p.lng)), Number(coord(p.lat))] },
        properties: { n: p.n, lugar: p.place, barrio: p.barrio, profundidad_m: Number(p.depth.toFixed(2)), nivel: p.level.label, radio_m: Math.round(p.radius), edificios_cercanos: p.buildings }
      }))
    };
  }

  // ---------------------------------------------------------------------------
  // Instancia (navegador)
  // ---------------------------------------------------------------------------
  function create(options) {
    const o = Object.assign({
      container: null, source: null, places: null, placesUrl: null,
      THREE: null, scene: null, camera: null, controls: null, stage: null,
      alerts: null,          // AlertTarget: { prepareFor(zone, scenario) → { ok, element } }
      onChange: null, pollMs: 600
    }, options || {});
    if (!o.container) throw new Error('EcoTwinFloodPoints: falta el contenedor.');
    if (!o.source || typeof o.source.current !== 'function') throw new Error('EcoTwinFloodPoints: falta la fuente de la simulación.');
    const doc = o.container.ownerDocument || document;
    let places = o.places, list = [], lastKey = '', timer = null, pins = [], running = false;
    const alerted = new Set();   // puntos con alerta ya preparada
    let centerEl = null;         // contenedor del centro de alertas (para llevar a la persona ahí)
    const notify = () => { if (typeof o.onChange === 'function') { try { o.onChange(); } catch (e) { /* noop */ } } };

    o.container.classList.add('ecfp');
    o.container.innerHTML = `
      <header class="ecfp-head">
        <div>
          <span class="ecfp-kicker">Resultado de la simulación</span>
          <h2 class="ecfp-title">¿Dónde se inundó?</h2>
        </div>
        <div class="ecfp-actions" data-ref="actions" hidden>
          <button type="button" class="ecfp-btn" data-act="csv">CSV</button>
          <button type="button" class="ecfp-btn" data-act="geojson">GeoJSON</button>
        </div>
      </header>
      <p class="ecfp-summary" data-ref="summary">Pulsa <b>Simular</b> para ver qué puntos se inundan.</p>
      <ol class="ecfp-list" data-ref="list"></ol>
      <p class="ecfp-note">Simulación educativa: profundidades estimadas, no medidas. Calles y barrios: © OpenStreetMap.</p>`;
    const ref = n => o.container.querySelector(`[data-ref="${n}"]`);

    function render(st) {
      const summary = ref('summary'), ol = ref('list'), actions = ref('actions');
      actions.hidden = !list.length;
      if (!list.length) {
        ol.innerHTML = '';
        summary.innerHTML = st && st.progress > 0 && st.water === false ? 'La capa <b>Agua</b> está apagada: actívala para ver los puntos.'
          : st && st.progress > 0.02 ? 'Todavía no hay puntos con agua en este sector.'
          : 'Pulsa <b>Simular</b> para ver qué puntos se inundan.';
        return;
      }
      const top = list[0], running = st && st.running;
      summary.innerHTML = `<b>${list.length} ${list.length === 1 ? 'punto' : 'puntos'}</b> con agua${running ? ' (simulando…)' : ''}. ` +
        `El más profundo: <b>${fmt(top.depth, 2)} m</b> en ${esc(top.place)}${top.barrio ? ' · ' + esc(top.barrio) : ''}.`;
      ol.innerHTML = list.map(p => `
        <li class="ecfp-item" data-n="${p.n}">
          <span class="ecfp-num" style="background:${p.level.color}">${p.n}</span>
          <div class="ecfp-body">
            <b class="ecfp-place">${esc(p.place)}</b>
            <span class="ecfp-meta">${p.barrio ? esc(p.barrio) + ' · ' : ''}${p.kind === 'sector' ? 'centro del sector' : 'punto bajo del terreno'}</span>
            <span class="ecfp-data"><b>${fmt(p.depth, 2)} m</b> · ${p.level.label} · ${p.buildings} edificios cerca</span>
            <span class="ecfp-advice">${p.level.advice}</span>
            <span class="ecfp-coord">${coord(p.lat)}, ${coord(p.lng)}</span>
          </div>
          <div class="ecfp-item-actions">
            <button type="button" class="ecfp-btn ecfp-btn--primary" data-act="focus" data-n="${p.n}">Ver en 3D</button>
            ${o.alerts ? alertButton(p) : ''}
            <button type="button" class="ecfp-btn" data-act="copy" data-n="${p.n}">Copiar</button>
            <a class="ecfp-btn" href="https://www.openstreetmap.org/?mlat=${coord(p.lat)}&amp;mlon=${coord(p.lng)}#map=18/${coord(p.lat)}/${coord(p.lng)}" target="_blank" rel="noopener">Mapa</a>
          </div>
        </li>`).join('');
    }
    function alertButton(p) {
      if (alerted.has(pointKey(p))) return `<button type="button" class="ecfp-btn ecfp-btn--done" data-act="alert" data-n="${p.n}" title="Ver la alerta en el centro de alertas">Alerta lista ✓</button>`;
      return running
        ? `<button type="button" class="ecfp-btn ecfp-btn--alert" disabled title="Espera a que termine la simulación">Preparar alerta</button>`
        : `<button type="button" class="ecfp-btn ecfp-btn--alert" data-act="alert" data-n="${p.n}">Preparar alerta</button>`;
    }
    function esc(s) { return String(s == null ? '' : s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c])); }

    // ---------- marcas numeradas en el 3D ----------
    function clearPins() { pins.forEach(s => { o.scene.remove(s); s.material.map.dispose(); s.material.dispose(); }); pins = []; }
    function drawPins() {
      if (!o.THREE || !o.scene) return;
      clearPins();
      const THREE = o.THREE;
      list.forEach(p => {
        const c = doc.createElement('canvas'); c.width = c.height = 96;
        const g = c.getContext('2d');
        g.fillStyle = p.level.color; g.beginPath(); g.arc(48, 40, 34, 0, Math.PI * 2); g.fill();
        g.beginPath(); g.moveTo(30, 66); g.lineTo(66, 66); g.lineTo(48, 92); g.closePath(); g.fill();
        g.lineWidth = 5; g.strokeStyle = '#fff'; g.beginPath(); g.arc(48, 40, 32, 0, Math.PI * 2); g.stroke();
        g.fillStyle = '#fff'; g.font = 'bold 38px system-ui, sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle';
        g.fillText(String(p.n), 48, 42);
        const tex = new THREE.CanvasTexture(c);
        const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, depthTest: false, sizeAttenuation: false, transparent: true }));
        s.scale.set(0.05, 0.05, 1); s.center.set(0.5, 0.05);
        s.position.set(p.x, (p.y || 0) + Math.max(0.5, p.depth) + 2, p.z);
        s.renderOrder = 999; s.name = 'punto-inundado-' + p.n;
        o.scene.add(s); pins.push(s);
      });
      notify();
    }

    function focus(p) {
      if (!p || !o.camera || !o.controls) return;
      const y = p.y || 0, off = o.camera.position.clone().sub(o.controls.target);
      if (off.lengthSq() < 1) off.set(1, 1, 1);
      off.normalize(); off.y = Math.max(off.y, 0.6); off.normalize().multiplyScalar(Math.max(160, p.radius * 3));
      o.controls.target.set(p.x, y, p.z);
      o.camera.position.set(p.x + off.x, y + off.y, p.z + off.z);
      if (o.controls.update) o.controls.update();
      if (o.stage && o.stage.scrollIntoView) o.stage.scrollIntoView({ behavior: 'smooth', block: 'center' });
      const li = o.container.querySelector(`.ecfp-item[data-n="${p.n}"]`);
      o.container.querySelectorAll('.ecfp-item.is-selected').forEach(x => x.classList.remove('is-selected'));
      if (li) li.classList.add('is-selected');
      notify();
    }

    function download(name, text, type) {
      const url = URL.createObjectURL(new Blob([text], { type }));
      const a = doc.createElement('a'); a.href = url; a.download = name; doc.body.appendChild(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    }

    o.container.addEventListener('click', e => {
      const b = e.target.closest('[data-act]'); if (!b) return;
      const p = list.find(x => String(x.n) === b.dataset.n);
      const act = b.dataset.act;
      if (act === 'focus') focus(p);
      else if (act === 'alert' && p && o.alerts) {
        if (alerted.has(pointKey(p))) {   // ya preparada: solo ir al centro de alertas (sin duplicarla)
          if (centerEl && centerEl.scrollIntoView) centerEl.scrollIntoView({ behavior: 'smooth', block: 'start' });
          return;
        }
        const pay = alertPayload(p);
        let r = null; try { r = o.alerts.prepareFor(pay.zone, pay.scenario); } catch (err) { r = null; }
        if (r && r.ok) {
          alerted.add(pointKey(p)); centerEl = r.element || centerEl; lastKey = ''; refresh();
          if (r.element && r.element.scrollIntoView) r.element.scrollIntoView({ behavior: 'smooth', block: 'start' });
        } else b.textContent = 'Centro de alertas no disponible';
      }
      else if (act === 'copy' && p) {
        const text = `${coord(p.lat)}, ${coord(p.lng)}`;
        const done = () => { b.textContent = 'Copiado'; setTimeout(() => { b.textContent = 'Copiar'; }, 1500); };
        if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(text).then(done, () => { b.textContent = text; });
        else b.textContent = text;
      } else if (act === 'csv') download('ecotwin-puntos-inundados.csv', '﻿' + toCSV(list), 'text/csv;charset=utf-8');
      else if (act === 'geojson') download('ecotwin-puntos-inundados.geojson', JSON.stringify(toGeoJSON(list, { fecha: new Date().toISOString() }), null, 2), 'application/geo+json');
    });

    function refresh() {
      const st = o.source.current();
      running = !!(st && st.running);
      const pts = collectPoints(st);
      const key = pts.map(p => `${Math.round(p.x)},${Math.round(p.z)},${p.depth.toFixed(2)}`).join('|') + '|' + (st && st.running) + '|' + (st && st.water);
      if (key === lastKey) return false;
      lastKey = key;
      list = describe(pts, places, st && st.zones);
      render(st); drawPins();
      return true;
    }

    async function loadPlaces() {
      if (places || !o.placesUrl || typeof fetch !== 'function') return;
      try { const r = await fetch(o.placesUrl); if (r.ok) { places = await r.json(); lastKey = ''; refresh(); } } catch (e) { /* sin nombres: se muestran igual con coordenadas */ }
    }

    loadPlaces();
    refresh();
    if (o.pollMs > 0 && typeof setInterval === 'function') timer = setInterval(refresh, o.pollMs);

    return {
      refresh, focus: n => focus(list.find(p => p.n === n)),
      getPoints: () => list.slice(),
      destroy() { if (timer) clearInterval(timer); clearPins(); o.container.innerHTML = ''; o.container.classList.remove('ecfp'); }
    };
  }

  return { version: '1.0.0', create, alertPayload, collectPoints, describe, nameFor, levelFor, toLatLng, toCSV, toGeoJSON, buildingsWithin, LEVELS, shortName };
});
