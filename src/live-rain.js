/*!
 * EcoTwinLiveRain v1.0.0
 * «¿Dónde llueve ahora?» — lluvia ACTUAL (no simulada) en las localidades del cantón
 * Santo Domingo, con datos de Open-Meteo actualizados cada 15 minutos.
 *
 * Qué es y qué no es:
 *  - Es la lluvia de los últimos 15 min que estiman los modelos meteorológicos para cada
 *    punto (Open-Meteo «current»). Es dato real del momento, no un escenario inventado.
 *  - No es la medición de un pluviómetro ni una alerta oficial (eso lo publican INAMHI y SNGR).
 *
 * Uso:
 *   const lr = EcoTwinLiveRain.create({ container: '#liveRain', L: window.L });
 *   lr.load();                // primera consulta; luego se actualiza sola cada 10 min
 *
 * Coordenadas de localidades: GeoNames (vía geocoding de Open-Meteo), verificadas el 10-dic-2026.
 */
(function (root, factory) {
  'use strict';
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.EcoTwinLiveRain = api;
})(typeof window !== 'undefined' ? window : null, function () {
  'use strict';

  const DEFAULT_LOCATIONS = [
    { id: 'santo-domingo', name: 'Santo Domingo (ciudad)', lat: -0.2537, lng: -79.1763 },
    { id: 'san-gabriel-baba', name: 'San Gabriel del Baba', lat: -0.3003, lng: -79.1508 },
    { id: 'alluriquin', name: 'Alluriquín', lat: -0.3205, lng: -78.9947 },
    { id: 'nuevo-israel', name: 'Nuevo Israel', lat: -0.2442, lng: -79.3457 },
    { id: 'las-delicias', name: 'Las Delicias', lat: -0.2614, lng: -79.4060 },
    { id: 'valle-hermoso', name: 'Valle Hermoso', lat: -0.0873, lng: -79.2794 },
    { id: 'luz-de-america', name: 'Luz de América', lat: -0.4058, lng: -79.3032 },
    { id: 'el-esfuerzo', name: 'El Esfuerzo', lat: -0.4164, lng: -79.2756 },
    { id: 'puerto-limon', name: 'Puerto Limón', lat: -0.3881, lng: -79.3732 },
    { id: 'santa-maria-toachi', name: 'Santa María del Toachi', lat: -0.6400, lng: -79.2296 },
    { id: 'la-concordia', name: 'La Concordia (cantón vecino)', lat: 0.0080, lng: -79.3946 }
  ];

  // Intensidad por mm/h (escala meteorológica habitual).
  const INTENSITY = [
    { key: 'none', min: 0, label: 'Sin lluvia' },
    { key: 'light', min: 0.1, label: 'Lluvia ligera' },
    { key: 'moderate', min: 2.5, label: 'Lluvia moderada' },
    { key: 'heavy', min: 7.6, label: 'Lluvia fuerte' },
    { key: 'violent', min: 50, label: 'Lluvia muy fuerte' }
  ];

  // Códigos meteorológicos WMO que indican precipitación líquida.
  const WMO = {
    51: 'Llovizna ligera', 53: 'Llovizna', 55: 'Llovizna densa', 56: 'Llovizna helada', 57: 'Llovizna helada densa',
    61: 'Lluvia ligera', 63: 'Lluvia moderada', 65: 'Lluvia fuerte', 66: 'Lluvia helada', 67: 'Lluvia helada fuerte',
    80: 'Chubascos ligeros', 81: 'Chubascos', 82: 'Chubascos violentos', 95: 'Tormenta', 96: 'Tormenta con granizo', 99: 'Tormenta fuerte con granizo'
  };

  const DEFAULTS = {
    container: null,
    locations: null,
    L: null,                      // Leaflet (window.L) para dibujar el mapa; sin él solo lista
    showMap: true,
    refreshMs: 10 * 60 * 1000,    // los datos cambian cada 15 min; se consulta cada 10
    requestTimeoutMs: 12000,
    fetchImpl: null,
    now: null,
    timeZone: 'America/Guayaquil',
    apiUrl: 'https://api.open-meteo.com/v1/forecast',
    onChange: null
  };

  function isNum(v) { return typeof v === 'number' && isFinite(v); }
  function round1(v) { return Math.round(v * 10) / 10; }

  function classifyIntensity(mmh) {
    if (!isNum(mmh) || mmh < INTENSITY[1].min) return INTENSITY[0];
    let r = INTENSITY[1];
    for (const it of INTENSITY) if (mmh >= it.min && it.min > 0) r = it;
    return r;
  }

  function describeCode(code) { return WMO[code] || null; }

  /** Tipo de precipitación según el código WMO (la intensidad sale de los mm, no del código). */
  function codeKind(code) {
    if (code >= 51 && code <= 57) return 'llovizna';
    if (code >= 80 && code <= 82) return 'chubascos';
    if (code >= 95) return 'tormenta';
    if (code >= 61 && code <= 67) return 'lluvia continua';
    return null;
  }

  function buildUrl(locations, opts) {
    const o = Object.assign({}, DEFAULTS, opts || {});
    if (!locations || !locations.length) throw new Error('No hay localidades para consultar.');
    return o.apiUrl + '?latitude=' + locations.map(l => l.lat.toFixed(4)).join(',') +
      '&longitude=' + locations.map(l => l.lng.toFixed(4)).join(',') +
      '&current=precipitation,rain,showers,weather_code,cloud_cover&timezone=' + encodeURIComponent(o.timeZone) + '&timeformat=unixtime';
  }

  /** Convierte la respuesta de Open-Meteo (objeto o arreglo) en una lista por localidad. */
  function parseResponse(json, locations) {
    const arr = Array.isArray(json) ? json : [json];
    return locations.map((loc, i) => {
      const c = arr[i] && arr[i].current;
      if (!c || !isNum(c.precipitation)) return Object.assign({}, loc, { status: 'missing' });
      const interval = isNum(c.interval) && c.interval > 0 ? c.interval : 900;
      const mm = Math.max(0, c.precipitation);
      const mmh = mm * 3600 / interval;
      const code = isNum(c.weather_code) ? c.weather_code : null;
      const intensity = classifyIntensity(mmh);
      const kind = codeKind(code);
      const raining = intensity.key !== 'none' || (!!kind && mm > 0);
      const shown = raining && intensity.key === 'none' ? INTENSITY[1] : intensity;
      return Object.assign({}, loc, {
        status: 'ok', mm, mmh, cloudCover: isNum(c.cloud_cover) ? c.cloud_cover : null, intervalMin: Math.round(interval / 60), code, kind, raining,
        intensity: shown,
        label: raining ? shown.label + (kind ? ' · ' + kind : '') : 'Sin lluvia',
        time: isNum(c.time) ? (c.time < 1e11 ? c.time * 1000 : c.time) : null
      });
    });
  }

  function summarize(list) {
    const ok = list.filter(x => x.status === 'ok');
    const raining = ok.filter(x => x.raining).sort((a, b) => b.mmh - a.mmh);
    const times = ok.map(x => x.time).filter(isNum);
    return { total: list.length, withData: ok.length, rainingCount: raining.length, raining, wettest: raining[0] || null,
      dataTime: times.length ? Math.max.apply(null, times) : null };
  }

  async function fetchCurrent(locations, opts) {
    const o = Object.assign({}, DEFAULTS, opts || {});
    const f = o.fetchImpl || (typeof fetch === 'function' ? fetch : null);
    if (!f) throw Object.assign(new Error('Este entorno no permite consultar la lluvia actual.'), { code: 'network' });
    const ctrl = typeof AbortController === 'function' ? new AbortController() : null;
    const timer = ctrl ? setTimeout(() => ctrl.abort(), o.requestTimeoutMs) : null;
    let res;
    try { res = await f(buildUrl(locations, o), ctrl ? { signal: ctrl.signal } : undefined); }
    catch (e) { throw Object.assign(new Error('No se pudo conectar con el servicio meteorológico.'), { code: 'network' }); }
    finally { if (timer) clearTimeout(timer); }
    if (!res || !res.ok) throw Object.assign(new Error('El servicio meteorológico respondió con un error' + (res ? ' (HTTP ' + res.status + ')' : '') + '.'), { code: 'http' });
    let json;
    try { json = await res.json(); } catch (e) { throw Object.assign(new Error('La respuesta no es válida.'), { code: 'format' }); }
    return parseResponse(json, locations);
  }

  function create(userOptions) {
    const o = Object.assign({}, DEFAULTS, userOptions || {});
    const locations = (o.locations || DEFAULT_LOCATIONS).filter(l => l && isNum(l.lat) && isNum(l.lng) && l.name);
    const hasDom = typeof document !== 'undefined';
    const nowFn = () => (typeof o.now === 'function' ? o.now() : Date.now());
    const state = { status: 'idle', list: [], summary: null, error: null, fetchedAt: null, requestId: 0, destroyed: false };
    let ui = null, timer = null, map = null, markers = [];
    let showAll = false;              // la lista muestra pocos lugares hasta pulsar «Ver todos»
    let selectedId = null;            // lugar elegido en la lista o en el mapa
    const markerById = new Map();
    const reduceMotion = () => !!(typeof window !== 'undefined' && window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches);
    const COLLAPSED = o.collapsedCount || 4;

    function emit() { if (typeof o.onChange === 'function') { try { o.onChange(getState()); } catch (e) { /* noop */ } } }
    function getState() { return { status: state.status, list: state.list.slice(), summary: state.summary, error: state.error, fetchedAt: state.fetchedAt }; }

    async function load() {
      if (state.destroyed) return null;
      const id = ++state.requestId;
      state.status = state.list.length ? 'refreshing' : 'loading'; state.error = null; render(); emit();
      try {
        const list = await fetchCurrent(locations, o);
        if (id !== state.requestId || state.destroyed) return null;
        state.list = list; state.summary = summarize(list); state.fetchedAt = nowFn(); state.status = 'ready';
      } catch (e) {
        if (id !== state.requestId || state.destroyed) return null;
        state.status = 'error'; state.error = { code: e.code || 'network', message: e.message };
      }
      render(); emit(); schedule();
      return state.summary;
    }

    function schedule() {
      if (timer) clearTimeout(timer);
      if (!o.refreshMs || state.destroyed || !hasDom) return;
      timer = setTimeout(() => { if (!document.hidden) load(); else schedule(); }, o.refreshMs);
    }

    function destroy() {
      state.destroyed = true; state.requestId++;
      if (timer) clearTimeout(timer);
      if (map) { try { map.remove(); } catch (e) { /* noop */ } map = null; }
      if (ui && ui.root.parentNode) ui.root.parentNode.removeChild(ui.root);
      ui = null;
    }

    // ---------------- Interfaz ----------------
    const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };
    const fmtTime = ms => { try { return new Intl.DateTimeFormat('es-EC', { hour: '2-digit', minute: '2-digit', hour12: false, timeZone: o.timeZone }).format(new Date(ms)); } catch (e) { return new Date(ms).toLocaleTimeString(); } };

    function buildUI() {
      const host = typeof o.container === 'string' ? (hasDom ? document.querySelector(o.container) : null) : o.container;
      if (!hasDom || !host) return null;
      const root = el('section', 'eclr');
      root.setAttribute('aria-label', 'Lluvia actual en el cantón Santo Domingo');
      root.innerHTML = `
        <header class="eclr-head">
          <div>
            <p class="eclr-kicker">EN VIVO</p>
            <h2 class="eclr-title">¿Dónde llueve?</h2>
          </div>
          <button type="button" class="eclr-refresh" data-ref="refresh" aria-label="Actualizar lluvia actual">↻ Actualizar</button>
        </header>
        <p class="eclr-summary" data-ref="summary" role="status" aria-live="polite">Consultando…</p>
        <p class="eclr-time" data-ref="time"></p>
        <div class="eclr-body">
          <div class="eclr-map" data-ref="map" aria-hidden="true"></div>
          <ul class="eclr-list" data-ref="list"></ul>
        </div>
        <div class="eclr-legend" aria-hidden="true">
          <span><i class="eclr-dot eclr-dot--none"></i>Sin lluvia</span><span><i class="eclr-dot eclr-dot--light"></i>Ligera</span>
          <span><i class="eclr-dot eclr-dot--moderate"></i>Moderada</span><span><i class="eclr-dot eclr-dot--heavy"></i>Fuerte</span>
          <span><i class="eclr-dot eclr-dot--violent"></i>Muy fuerte</span>
        </div>
        <p class="eclr-note">Estimación de <a href="https://open-meteo.com/" target="_blank" rel="noopener noreferrer">Open-Meteo</a>. No es alerta oficial: <a href="https://www.inamhi.gob.ec/dir-de-pronosticos-y-alertas-hm/" target="_blank" rel="noopener noreferrer">INAMHI</a> · <a href="https://alertasecuador.gob.ec/" target="_blank" rel="noopener noreferrer">SNGR</a>.</p>`;
      host.appendChild(root);
      const refs = { root };
      root.querySelectorAll('[data-ref]').forEach(n => { refs[n.getAttribute('data-ref')] = n; });
      refs.refresh.addEventListener('click', () => load());
      return refs;
    }

    function initMap() {
      const L = o.L;
      if (!ui || !o.showMap || !L || map) { if (ui && (!o.showMap || !L)) ui.map.hidden = true; return; }
      try {
        map = L.map(ui.map, { scrollWheelZoom: false, zoomControl: true, attributionControl: true });
        L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 14, attribution: '© OpenStreetMap' }).addTo(map);
        map.fitBounds(locations.map(l => [l.lat, l.lng]), { padding: [18, 18] });
        // «Ver todo»: vuelve a mostrar el cantón completo (aparece solo con un lugar elegido)
        const reset = el('button', 'eclr-reset', '⤢ Ver todo');
        reset.type = 'button'; reset.hidden = true; reset.title = 'Ver todo el cantón';
        if (L.DomEvent) { L.DomEvent.disableClickPropagation(reset); L.DomEvent.disableScrollPropagation(reset); }
        reset.addEventListener('click', clearSelection);
        ui.map.appendChild(reset);
        ui.reset = reset;
      } catch (e) { ui.map.hidden = true; map = null; }
    }

    const COLORS = { none: '#9aa9b0', light: '#7cc4f2', moderate: '#2f86d6', heavy: '#1b3fa8', violent: '#a12fb5' };

    function render() {
      if (!ui) return;
      ui.root.dataset.status = state.status;
      ui.refresh.disabled = state.status === 'loading' || state.status === 'refreshing';
      const s = state.summary;
      if (state.status === 'error') {
        ui.summary.textContent = 'Sin conexión. Pulsa «Actualizar».';
      } else if (!s) {
        ui.summary.textContent = 'Consultando…';
      } else if (!s.withData) {
        ui.summary.textContent = 'El servicio no devolvió datos de lluvia para estas localidades.';
      } else if (s.rainingCount === 0) {
        ui.summary.textContent = 'Sin lluvia en el cantón.';
      } else {
        ui.summary.textContent = `Llueve en ${s.rainingCount} de ${s.withData} lugares.`;
      }
      ui.summary.classList.toggle('eclr-summary--rain', !!(s && s.rainingCount));
      ui.time.textContent = s && s.dataTime ? `Actualizado ${fmtTime(s.dataTime)}` : '';

      // Lista: primero donde llueve más
      ui.list.replaceChildren();
      const sorted = state.list.slice().sort((a, b) => (b.mmh || 0) - (a.mmh || 0));
      const visible = showAll ? sorted : sorted.slice(0, COLLAPSED);
      visible.forEach(x => {
        const li = el('li', 'eclr-item' + (x.raining ? ' eclr-item--rain' : ''));
        li.dataset.id = x.id;
        // Cada lugar es un botón: al elegirlo, el mapa va a ese punto
        const btn = el('button', 'eclr-item-btn');
        btn.type = 'button';
        btn.dataset.id = x.id;
        btn.setAttribute('aria-pressed', String(x.id === selectedId));
        const key = x.status === 'ok' ? x.intensity.key : 'none';
        btn.appendChild(el('i', 'eclr-dot eclr-dot--' + key));
        const txt = el('span', 'eclr-item-text');
        txt.appendChild(el('b', null, x.name));
        txt.appendChild(el('small', null, x.status !== 'ok' ? 'Sin datos' : x.raining ? `${x.intensity.label.replace(/^Lluvia /, '')} · ${round1(x.mmh)} mm/h` : 'Sin lluvia'));
        btn.title = (x.status === 'ok' && x.raining ? `${x.label} · ${round1(x.mm)} mm en ${x.intervalMin} min. ` : '') + 'Ver en el mapa';
        btn.appendChild(txt);
        btn.addEventListener('click', () => select(x.id));
        if (x.id === selectedId) li.classList.add('is-selected');
        li.appendChild(btn);
        ui.list.appendChild(li);
      });
      if (sorted.length > COLLAPSED) {
        const li = el('li', 'eclr-more-item');
        const more = el('button', 'eclr-more', showAll ? 'Ver menos' : `Ver todos (${sorted.length})`);
        more.type = 'button';
        more.setAttribute('aria-expanded', String(showAll));
        more.addEventListener('click', () => { showAll = !showAll; render(); });
        li.appendChild(more);
        ui.list.appendChild(li);
      }

      // Mapa
      initMap();
      if (map && o.L) {
        markers.forEach(m => m.remove()); markers = []; markerById.clear();
        state.list.forEach(x => {
          const key = x.status === 'ok' ? x.intensity.key : 'none';
          const m = o.L.circleMarker([x.lat, x.lng], {
            radius: x.raining ? 9 + Math.min(10, x.mmh) : 6, color: '#fff', weight: 2,
            fillColor: COLORS[key], fillOpacity: x.raining ? 0.9 : 0.6
          }).addTo(map);
          m.bindTooltip(`${x.name}: ${x.status !== 'ok' ? 'sin datos' : x.raining ? x.label + ' (~' + round1(x.mmh) + ' mm/h)' : 'sin lluvia'}`);
          m.on('click', () => select(x.id, { fromMap: true }));
          markers.push(m); markerById.set(x.id, m);
        });
        highlightMarker();
      }
    }

    // ---------------- Elegir un lugar: el mapa va a ese punto ----------------
    function highlightMarker() {
      markerById.forEach((m, id) => {
        const on = id === selectedId;
        m.setStyle({ color: on ? '#122a33' : '#fff', weight: on ? 3 : 2 });
        if (on) { m.bringToFront(); m.openTooltip(); }
      });
      if (ui && ui.reset) ui.reset.hidden = !selectedId;
    }

    /** Elige un lugar (o lo suelta si ya estaba elegido) y mueve el mapa a ese punto. */
    function select(id, opts) {
      const place = state.list.find(x => x.id === id);
      if (!place) return false;
      if (id === selectedId && !(opts && opts.fromMap)) { clearSelection(); return true; }
      selectedId = id;
      // Si el lugar estaba oculto en la lista corta, se abre la lista completa
      const sorted = state.list.slice().sort((a, b) => (b.mmh || 0) - (a.mmh || 0));
      if (!showAll && sorted.findIndex(x => x.id === id) >= COLLAPSED) showAll = true;
      render();
      if (map) {
        try {
          const zoom = Math.max(map.getZoom(), 12);
          if (reduceMotion()) map.setView([place.lat, place.lng], zoom); else map.flyTo([place.lat, place.lng], zoom, { duration: 0.8 });
        } catch (e) { /* el mapa aún no tiene tamaño */ }
      }
      const item = ui && ui.list.querySelector(`li[data-id="${id}"]`);
      if (item && item.scrollIntoView) item.scrollIntoView({ block: 'nearest', behavior: reduceMotion() ? 'auto' : 'smooth' });
      return true;
    }

    function clearSelection() {
      selectedId = null;
      markerById.forEach(m => m.closeTooltip());
      render();
      fitMap();
    }

    ui = buildUI();
    render();
    /** Reajusta el mapa (p. ej. si se creó mientras su sección estaba oculta). */
    function fitMap() {
      if (!map) return false;
      try { map.invalidateSize(); map.fitBounds(locations.map(l => [l.lat, l.lng]), { padding: [18, 18] }); return true; } catch (e) { return false; }
    }
    return { load, getState, destroy, fitMap, select, clearSelection, getSelected: () => selectedId, get element() { return ui ? ui.root : null; }, getLocations: () => locations.map(l => Object.assign({}, l)) };
  }

  return { version: '1.0.0', DEFAULT_LOCATIONS: DEFAULT_LOCATIONS.map(l => Object.assign({}, l)), create,
    buildUrl, parseResponse, summarize, classifyIntensity, describeCode, codeKind, fetchCurrent };
});
