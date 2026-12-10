/*!
 * EcoTwinCitizenGuide v1.0.0
 * Modo ciudadano «¿Qué hago y cómo llego a un punto seguro?» (módulo aislado).
 *
 * DEMOSTRACIÓN ACADÉMICA: no es una guía oficial de emergencia. No sustituye
 * indicaciones de autoridades, cuerpos de socorro ni rutas verificadas. Los
 * puntos seguros incluidos son referenciales y ninguna acción envía avisos.
 *
 * Uso en navegador:
 *   const guide = EcoTwinCitizenGuide.mount(contenedor, { onEvent });
 *   guide.setContext({ person, scenario, safePoints, options });
 *
 * Uso en Node (pruebas):
 *   const guide = require('./src/citizen-guide.js');
 *   guide.buildGuidance({ person, scenario, safePoints });
 *
 * El módulo no depende de elementos globales de la página: solo renderiza
 * dentro del contenedor recibido y usa el contexto que se le entrega.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) { module.exports = factory(); }
  else { root.EcoTwinCitizenGuide = factory(); }
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  var VERSION = '1.0.0';
  var EARTH_RADIUS_M = 6371000;
  var DEFAULT_SPEED_MPS = 1.2;
  var DEFAULT_TERRAIN_FACTOR = 1.15;
  var DEFAULT_DETOUR_FACTOR = 1.12;

  var DISCLAIMER = 'Demostración académica: no es una guía oficial de emergencia. ' +
    'No sustituye indicaciones de autoridades, cuerpos de socorro ni rutas verificadas.';

  var SAFE_POINT_SOURCE_LABEL = 'Lista referencial de demostración (no son albergues oficiales)';

  var SAFE_POINT_TYPES = Object.freeze({
    park: { label: 'Parque o área abierta' },
    school: { label: 'Patio escolar' },
    hill: { label: 'Terreno elevado' },
    plaza: { label: 'Plaza o espacio abierto' },
    other: { label: 'Punto referencial' }
  });

  var RISK = Object.freeze({
    bajo: {
      key: 'bajo', label: 'Riesgo bajo', mod: 'low',
      headline: 'La simulación muestra condiciones relativamente estables en tu ubicación.',
      actions: [
        { area: 'prepare', title: 'Prepárate sin alarmarte', text: 'Revisa el pronóstico y mantén a mano agua, linterna y documentos.' },
        { area: 'avoidWater', title: 'No cruces agua', text: 'Evita calles, pasos y quebradas con agua aunque parezca poca; puede ocultar huecos o corriente.' },
        { area: 'evacuate', title: 'Ten una ruta pensada', text: 'Identifica un lugar alto y seguro cerca de casa y compártelo con tu familia.' }
      ]
    },
    medio: {
      key: 'medio', label: 'Riesgo medio', mod: 'mid',
      headline: 'Puede acumularse agua; conviene prepararte y observar tu entorno.',
      actions: [
        { area: 'prepare', title: 'Prepara lo esencial', text: 'Ten mochila de emergencia, documentos y un plan de contacto familiar.' },
        { area: 'avoidWater', title: 'Evita cruces con agua', text: 'No camines por calles inundadas ni por bordes de quebradas; busca terreno alto.' },
        { area: 'evacuate', title: 'Define salida y encuentro', text: 'Acuerda con tu familia un punto de encuentro y una ruta hacia terreno elevado.' }
      ]
    },
    alto: {
      key: 'alto', label: 'Riesgo alto', mod: 'high',
      headline: 'El escenario sugiere agua acumulada; prioriza alejarte de zonas bajas y cruces.',
      actions: [
        { area: 'prepare', title: 'Alista evacuación preventiva', text: 'Ten lista la mochila, documentos y medicamentos; avisa a personas vulnerables.' },
        { area: 'avoidWater', title: 'No cruces calles inundadas', text: 'El agua puede arrastrar o esconder huecos; no intentes cruzar a pie ni en vehículo.' },
        { area: 'evacuate', title: 'Dirígete a terreno alto', text: 'Usa una ruta conocida hacia el punto referencial más cercano y avisa a alguien al salir.' }
      ]
    },
    critico: {
      key: 'critico', label: 'Riesgo crítico', mod: 'crit',
      headline: 'El escenario es severo; considera evacuar de forma preventiva hacia terreno alto.',
      actions: [
        { area: 'prepare', title: 'Evacúa si es seguro hacerlo', text: 'Lleva mochila, documentos y medicamentos; no regreses por objetos materiales.' },
        { area: 'avoidWater', title: 'Aléjate del agua y las quebradas', text: 'No cruces corrientes ni zonas anegadas; sube a un lugar alto y espera indicaciones.' },
        { area: 'evacuate', title: 'Busca el punto referencial más cercano', text: 'Avanza por terreno alto y evita calles bajas; confirma la ruta cuando sea visible y segura.' }
      ]
    }
  });

  var RISK_LEVELS = Object.freeze(Object.keys(RISK));

  var BACKPACK = Object.freeze([
    { id: 'water', label: 'Agua y alimentos ligeros' },
    { id: 'light', label: 'Linterna y pilas' },
    { id: 'firstaid', label: 'Botiquín y medicamentos personales' },
    { id: 'docs', label: 'Documentos y copias en bolsa impermeable' },
    { id: 'radio', label: 'Radio o batería externa' },
    { id: 'whistle', label: 'Silbato' },
    { id: 'clothes', label: 'Abrigo y calzado cerrado' },
    { id: 'cash', label: 'Dinero en efectivo de emergencia' }
  ]);

  var DEFAULT_SAFE_POINTS = Object.freeze([
    { id: 'demo-parque-alto', name: 'Parque alto · referencial', type: 'park', lat: -0.2498, lng: -79.1740, demo: true, note: 'Área abierta en terreno elevado relativo.' },
    { id: 'demo-patio-escuela', name: 'Patio escolar · referencial', type: 'school', lat: -0.2572, lng: -79.1721, demo: true, note: 'Espacio abierto de referencia; no es un albergue oficial.' },
    { id: 'demo-loma', name: 'Loma / mirador · referencial', type: 'hill', lat: -0.2452, lng: -79.1815, demo: true, note: 'Terreno alto referencial.' },
    { id: 'demo-plaza', name: 'Plaza central · referencial', type: 'plaza', lat: -0.2551, lng: -79.1798, demo: true, note: 'Punto abierto de referencia.' }
  ]);

  function numOrNull(value) {
    if (value === null || value === undefined || value === '') return null;
    var n = Number(value);
    return Number.isFinite(n) ? n : null;
  }

  function toPoint(value) {
    if (!value || typeof value !== 'object') return null;
    var lat = numOrNull(value.lat), lng = numOrNull(value.lng);
    var x = numOrNull(value.x), z = numOrNull(value.z);
    var hasGeo = lat !== null && lng !== null && lat >= -90 && lat <= 90 && lng >= -180 && lng <= 180;
    var hasXY = x !== null && z !== null;
    if (!hasGeo && !hasXY) return null;
    return { lat: hasGeo ? lat : null, lng: hasGeo ? lng : null, x: hasXY ? x : null, z: hasXY ? z : null };
  }

  function toRadians(deg) { return deg * Math.PI / 180; }

  function haversineMeters(a, b) {
    var dLat = toRadians(b.lat - a.lat);
    var dLng = toRadians(b.lng - a.lng);
    var s = Math.sin(dLat / 2) * Math.sin(dLat / 2) +
      Math.cos(toRadians(a.lat)) * Math.cos(toRadians(b.lat)) * Math.sin(dLng / 2) * Math.sin(dLng / 2);
    return 2 * EARTH_RADIUS_M * Math.asin(Math.min(1, Math.sqrt(s)));
  }

  function planarMeters(a, b) { return Math.hypot(b.x - a.x, b.z - a.z); }

  function distanceBetween(a, b) {
    var from = toPoint(a), to = toPoint(b);
    if (!from || !to) return null;
    if (from.x !== null && from.z !== null && to.x !== null && to.z !== null) {
      return { meters: planarMeters(from, to), method: 'plano', basis: 'coordenadas locales x/z en metros' };
    }
    if (from.lat !== null && from.lng !== null && to.lat !== null && to.lng !== null) {
      return { meters: haversineMeters(from, to), method: 'geodesico', basis: 'distancia en línea recta (haversine)' };
    }
    return null;
  }

  function walkingEstimate(meters, options) {
    options = options || {};
    var speed = numOrNull(options.walkingSpeedMps);
    if (speed === null || speed <= 0) speed = DEFAULT_SPEED_MPS;
    var terrain = numOrNull(options.terrainFactor);
    if (terrain === null || terrain <= 0) terrain = DEFAULT_TERRAIN_FACTOR;
    var detour = numOrNull(options.detourFactor);
    if (detour === null || detour <= 0) detour = DEFAULT_DETOUR_FACTOR;
    var distance = numOrNull(meters);
    if (distance === null || distance < 0) distance = 0;
    var effective = distance * terrain * detour;
    var seconds = effective / speed;
    var minutes = distance === 0 ? 0 : Math.max(1, Math.ceil(seconds / 60));
    return {
      walkingMinutes: minutes,
      walkingSeconds: Math.round(seconds),
      speedMps: speed,
      speedKmh: Math.round(speed * 3.6 * 10) / 10,
      terrainFactor: terrain,
      detourFactor: detour,
      assumptions: 'Estimación con velocidad media ' + speed + ' m/s (~' + (Math.round(speed * 3.6 * 10) / 10) + ' km/h), ' +
        'factor de terreno ' + terrain + ' y desvíos ' + detour + '. No considera bloqueos, pendientes reales, ' +
        'cruces de agua ni indicaciones oficiales.'
    };
  }

  function normRisk(value) {
    var s = String(value == null ? '' : value).toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim();
    if (!s) return null;
    if (s.indexOf('crit') === 0 || s === 'critical' || s === 'severo') return 'critico';
    if (s.indexOf('alt') === 0 || s === 'high') return 'alto';
    if (s.indexOf('med') === 0 || s === 'medium' || s === 'moderado') return 'medio';
    if (s.indexOf('baj') === 0 || s === 'low') return 'bajo';
    return null;
  }

  function riskFromDepth(depth) {
    var d = numOrNull(depth);
    if (d === null) return null;
    if (d >= 0.6) return 'critico';
    if (d >= 0.3) return 'alto';
    if (d >= 0.08) return 'medio';
    return 'bajo';
  }

  function recommendByRisk(level) {
    var key = normRisk(level);
    if (!key) return null;
    var info = RISK[key];
    return {
      key: info.key,
      label: info.label,
      mod: info.mod,
      headline: info.headline,
      actions: info.actions.map(function (a) { return { area: a.area, title: a.title, text: a.text }; })
    };
  }

  function normalizeSafePoint(raw, index) {
    if (!raw || typeof raw !== 'object') return null;
    var point = toPoint(raw);
    if (!point) return null;
    var typeKey = SAFE_POINT_TYPES[raw.type] ? raw.type : 'other';
    return {
      id: String(raw.id != null ? raw.id : 'sp' + (index + 1)),
      name: String(raw.name || raw.label || 'Punto seguro sin nombre'),
      type: typeKey,
      typeLabel: SAFE_POINT_TYPES[typeKey].label,
      lat: point.lat,
      lng: point.lng,
      x: point.x,
      z: point.z,
      demo: raw.demo !== false,
      note: String(raw.note || ''),
      capacity: numOrNull(raw.capacity)
    };
  }

  function formatDistance(meters) {
    var m = numOrNull(meters);
    if (m === null) return '—';
    if (m < 1000) return Math.round(m) + ' m';
    return (Math.round(m / 10) / 100).toFixed(2) + ' km';
  }

  function formatDuration(minutes) {
    var total = numOrNull(minutes);
    if (total === null) return '—';
    total = Math.max(0, Math.round(total));
    if (total < 60) return total + ' min';
    var h = Math.floor(total / 60), m = total % 60;
    return m ? h + ' h ' + m + ' min' : h + ' h';
  }

  function clonePoints(list) {
    return (list || []).map(function (p) { return Object.assign({}, p); });
  }

  function selectNearestSafePoint(person, safePoints, options) {
    var from = toPoint(person);
    if (!from) return null;
    var list = Array.isArray(safePoints) ? safePoints : [];
    var best = null, considered = 0, invalid = 0;
    for (var i = 0; i < list.length; i++) {
      var safePoint = normalizeSafePoint(list[i], i);
      if (!safePoint) { invalid++; continue; }
      var measurement = distanceBetween(from, safePoint);
      if (!measurement) { invalid++; continue; }
      considered++;
      var walk = walkingEstimate(measurement.meters, options);
      var candidate = {
        safePoint: safePoint,
        distanceMeters: measurement.meters,
        distanceMetersRounded: Math.round(measurement.meters),
        method: measurement.method,
        basis: measurement.basis,
        walkingMinutes: walk.walkingMinutes,
        walkingSeconds: walk.walkingSeconds,
        speedMps: walk.speedMps,
        terrainFactor: walk.terrainFactor,
        detourFactor: walk.detourFactor,
        assumptions: walk.assumptions
      };
      if (!best || candidate.distanceMeters < best.distanceMeters) best = candidate;
    }
    if (best) {
      best.candidatesConsidered = considered;
      best.invalidPoints = invalid;
    }
    return best;
  }

  function scenarioSummary(scenario, depth) {
    var sc = scenario || {};
    var parts = [];
    var rain = numOrNull(sc.rain);
    if (rain !== null) parts.push('Lluvia ' + rain + ' mm');
    var duration = numOrNull(sc.durationHours);
    if (duration === null) duration = numOrNull(sc.duration);
    if (duration !== null) parts.push(duration + ' h');
    if (depth !== null) parts.push('profundidad máx. est. ' + depth.toFixed(2) + ' m');
    var affected = numOrNull(sc.affectedZones);
    if (affected !== null) parts.push(affected + ' zonas simuladas');
    return parts.length ? parts.join(' · ') : 'Escenario simulado sin detalle adicional';
  }

  function buildActions(person) {
    var actions = [{
      id: 'call-emergency',
      kind: 'call',
      label: 'Llamar a emergencias (911)',
      href: 'tel:911',
      description: 'Número general de emergencias. No sustituye a las autoridades locales.'
    }];
    if (person && person.lat !== null && person.lng !== null) {
      var lat = person.lat, lng = person.lng;
      actions.push({
        id: 'open-map',
        kind: 'map',
        label: 'Ver mi ubicación en OpenStreetMap',
        href: 'https://www.openstreetmap.org/?mlat=' + lat + '&mlon=' + lng + '#map=17/' + lat + '/' + lng,
        description: 'Mapa externo de referencia; no contiene rutas de evacuación oficiales.'
      });
      actions.push({
        id: 'copy-location',
        kind: 'copy',
        label: 'Copiar mi ubicación',
        description: 'Copia latitud y longitud para compartirla.'
      });
    }
    return actions;
  }

  var STATUS_MESSAGES = {
    'ok': 'Guía referencial lista. Revisa las acciones y la estimación de camino.',
    'sin-datos': 'No se recibieron datos de riesgo ni un punto de referencia; no se puede generar una guía.',
    'sin-riesgo': 'No se recibió el nivel de riesgo del modelo; no se muestra una ruta para evitar una falsa sensación de seguridad.',
    'sin-ubicacion': 'Falta el punto de referencia de la persona; no se puede estimar distancia ni tiempo a pie.',
    'sin-punto-seguro': 'No hay puntos seguros configurados y válidos; no se dibuja una ruta.'
  };

  function buildLimitations(status, anyDemo, usingDefault) {
    var out = [];
    if (status === 'sin-datos') {
      out.push('No se recibió nivel de riesgo ni punto de referencia; no se genera una guía ni una ruta.');
    }
    if (status === 'sin-riesgo') {
      out.push('No se recibió el nivel de riesgo estimado del modelo; no se muestran acciones específicas ni ruta.');
    }
    if (status === 'sin-ubicacion') {
      out.push('Falta el punto de referencia de la persona; no se puede calcular el punto seguro más cercano.');
    }
    if (status === 'sin-punto-seguro') {
      out.push('No hay puntos seguros configurados y válidos; no se dibuja una ruta para no dar una falsa seguridad.');
    }
    if (usingDefault) out.push('Se usó la ' + SAFE_POINT_SOURCE_LABEL.toLowerCase() + '.');
    if (anyDemo) out.push('Los puntos seguros de demostración son referenciales; no son albergues oficiales ni rutas verificadas.');
    out.push('El tiempo a pie es una estimación con supuestos de velocidad y terreno; no considera bloqueos, pendientes ni indicaciones oficiales.');
    return out;
  }

  function buildGuidance(input) {
    input = input || {};
    var options = input.options || {};
    var person = toPoint(input.person || input.location || input.point);
    var scenario = input.scenario || {};
    var usingDefault = !Array.isArray(input.safePoints);
    var safePoints = usingDefault ? clonePoints(DEFAULT_SAFE_POINTS) : input.safePoints;

    var depth = numOrNull(scenario.maxDepth);
    if (depth === null) depth = numOrNull(scenario.depth);
    if (depth === null) depth = numOrNull(scenario.depthMeters);
    var explicitRisk = normRisk(scenario.riskLevel) || normRisk(scenario.risk);
    var riskKey = explicitRisk || riskFromDepth(depth);
    var riskSource = explicitRisk ? 'modelo' : (riskKey ? 'estimado-por-profundidad' : null);

    var status;
    if (riskKey === null && !person) status = 'sin-datos';
    else if (riskKey === null) status = 'sin-riesgo';
    else if (!person) status = 'sin-ubicacion';
    else status = null;

    var recommendation = riskKey ? recommendByRisk(riskKey) : null;
    var route = null;
    if (status === null) {
      route = selectNearestSafePoint(person, safePoints, options);
      if (!route) status = 'sin-punto-seguro';
    }
    if (status === null) status = 'ok';

    var anyDemo = !!(route && route.safePoint && route.safePoint.demo) ||
      (Array.isArray(safePoints) && safePoints.some(function (p) { return p && p.demo !== false; }));

    var risk = recommendation ? {
      key: recommendation.key,
      label: recommendation.label,
      mod: recommendation.mod,
      headline: recommendation.headline,
      depth: depth,
      depthLabel: depth === null ? '—' : depth.toFixed(2) + ' m',
      source: riskSource,
      sourceLabel: riskSource === 'modelo' ? 'Nivel recibido del modelo' : 'Estimación local por profundidad'
    } : null;

    return {
      version: VERSION,
      status: status,
      ok: status === 'ok',
      demo: true,
      person: person,
      risk: risk,
      scenario: {
        depth: depth,
        depthLabel: depth === null ? '—' : depth.toFixed(2) + ' m',
        rain: numOrNull(scenario.rain),
        durationHours: numOrNull(scenario.durationHours) !== null ? numOrNull(scenario.durationHours) : numOrNull(scenario.duration),
        summary: scenarioSummary(scenario, depth)
      },
      route: route,
      recommendations: recommendation ? recommendation.actions : [],
      backpack: BACKPACK.map(function (item) { return { id: item.id, label: item.label }; }),
      actions: buildActions(person),
      safePointsMode: usingDefault ? 'demo-por-defecto' : 'configurados',
      safePointSourceLabel: SAFE_POINT_SOURCE_LABEL,
      statusMessage: STATUS_MESSAGES[status],
      limitations: buildLimitations(status, anyDemo, usingDefault),
      disclaimer: DISCLAIMER
    };
  }

  function resolveTarget(target) {
    if (!target) return null;
    if (typeof target === 'string') return typeof document !== 'undefined' ? document.querySelector(target) : null;
    if (target.nodeType === 1) return target;
    return null;
  }

  function el(tag, className, text) {
    var node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined && text !== null) node.textContent = text;
    return node;
  }

  function createGuide(options) {
    options = options || {};
    var baseContainer = resolveTarget(options.container);
    var onEvent = typeof options.onEvent === 'function' ? options.onEvent : null;
    var state = { context: null, guidance: null, statusTimer: null };
    var refs = {};
    var rootEl = null;

    function emit(type, payload) {
      if (!onEvent) return;
      try { onEvent({ type: type, at: new Date().toISOString(), payload: payload }); } catch (_) { /* noop */ }
    }

    function buildSkeleton() {
      rootEl = el('section', 'ecg-root');
      rootEl.setAttribute('aria-label', 'Modo ciudadano: qué hago y cómo llegar a un punto seguro');
      rootEl.innerHTML = '' +
        '<header class="ecg-head">' +
          '<div class="ecg-head-text">' +
            '<p class="ecg-kicker">MODO CIUDADANO · DEMOSTRACIÓN</p>' +
            '<h2 class="ecg-title">¿Qué hago y cómo llego a un punto seguro?</h2>' +
          '</div>' +
          '<span class="ecg-demo-badge">Demostración · no oficial</span>' +
        '</header>' +
        '<p class="ecg-disclaimer" data-ref="disclaimer"></p>' +
        '<p class="ecg-status" data-ref="status" role="status" aria-live="polite"></p>' +
        '<div class="ecg-risk" data-ref="riskBox" hidden>' +
          '<div class="ecg-risk-head">' +
            '<span class="ecg-risk-badge" data-ref="riskBadge">Riesgo —</span>' +
            '<span class="ecg-risk-source" data-ref="riskSource"></span>' +
          '</div>' +
          '<p class="ecg-risk-headline" data-ref="riskHeadline"></p>' +
          '<p class="ecg-metrics" data-ref="metrics"></p>' +
        '</div>' +
        '<section class="ecg-route" data-ref="routeBox" hidden aria-label="Punto seguro referencial">' +
          '<div class="ecg-route-head">' +
            '<h3>Punto seguro referencial más cercano</h3>' +
            '<span class="ecg-demo-tag">Referencial · no oficial</span>' +
          '</div>' +
          '<p class="ecg-route-name" data-ref="routeName"></p>' +
          '<div class="ecg-route-stats">' +
            '<span class="ecg-stat"><b data-ref="routeDistance">—</b><small>distancia estimada</small></span>' +
            '<span class="ecg-stat"><b data-ref="routeTime">—</b><small>a pie aprox.</small></span>' +
          '</div>' +
          '<p class="ecg-route-assumptions" data-ref="routeAssumptions"></p>' +
          '<p class="ecg-route-note" data-ref="routeNote"></p>' +
        '</section>' +
        '<section class="ecg-block" data-ref="recoBlock" hidden>' +
          '<h3 class="ecg-block-title">Acciones según el riesgo</h3>' +
          '<ul class="ecg-reco-list" data-ref="recoList"></ul>' +
        '</section>' +
        '<section class="ecg-block">' +
          '<h3 class="ecg-block-title">Mochila de emergencia (breve)</h3>' +
          '<ul class="ecg-pack-list" data-ref="packList"></ul>' +
        '</section>' +
        '<section class="ecg-block">' +
          '<h3 class="ecg-block-title">Acciones accesibles</h3>' +
          '<div class="ecg-links" data-ref="links"></div>' +
        '</section>' +
        '<section class="ecg-block">' +
          '<h3 class="ecg-block-title">Límites de esta guía</h3>' +
          '<ul class="ecg-limits" data-ref="limitsList"></ul>' +
        '</section>' +
        '<p class="ecg-footer" data-ref="footer"></p>';

      ['disclaimer','status','riskBox','riskBadge','riskSource','riskHeadline','metrics','routeBox','routeName','routeDistance','routeTime','routeAssumptions','routeNote','recoBlock','recoList','packList','links','limitsList','footer'].forEach(function (name) {
        refs[name] = rootEl.querySelector('[data-ref="' + name + '"]');
      });

      refs.links.addEventListener('click', onLinksClick);
    }

    function onLinksClick(event) {
      var button = event.target.closest ? event.target.closest('[data-action="copy-location"]') : null;
      if (!button || !rootEl.contains(button)) return;
      copyLocation();
    }

    function fallbackCopy(text) {
      if (typeof document === 'undefined') return false;
      var area = el('textarea');
      area.value = text;
      area.setAttribute('readonly', 'readonly');
      area.style.position = 'fixed';
      area.style.opacity = '0';
      rootEl.appendChild(area);
      area.select();
      var ok = false;
      try { ok = document.execCommand('copy'); } catch (_) { ok = false; }
      rootEl.removeChild(area);
      return ok;
    }

    function copyLocation() {
      var person = state.guidance && state.guidance.person;
      if (!person || person.lat === null || person.lng === null) return;
      var text = person.lat + ', ' + person.lng;
      var done = function () {
        if (!rootEl) return;
        refs.status.textContent = 'Ubicación copiada: ' + text;
        if (state.statusTimer) clearTimeout(state.statusTimer);
        state.statusTimer = setTimeout(function () {
          state.statusTimer = null;
          renderStatus();
        }, 2600);
        emit('location-copied', { text: text });
      };
      if (typeof navigator !== 'undefined' && navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(text).then(done, function () {
          if (fallbackCopy(text)) done();
          else emit('copy-failed', { text: text });
        });
      } else if (fallbackCopy(text)) {
        done();
      } else {
        emit('copy-failed', { text: text });
      }
    }

    function renderStatus() {
      if (!refs.status) return;
      var g = state.guidance;
      refs.status.textContent = g ? g.statusMessage : 'Sin datos todavía. Indica un punto de referencia y un escenario.';
      refs.status.className = 'ecg-status' + (g ? ' ecg-status--' + g.status : ' ecg-status--idle');
    }

    function renderRisk(g) {
      refs.riskBox.hidden = !g.risk;
      if (!g.risk) return;
      refs.riskBadge.textContent = g.risk.label;
      refs.riskBadge.className = 'ecg-risk-badge ecg-risk-badge--' + g.risk.mod;
      refs.riskSource.textContent = g.risk.sourceLabel;
      refs.riskHeadline.textContent = g.risk.headline;
      refs.metrics.textContent = g.scenario.summary;
    }

    function renderRoute(g) {
      refs.routeBox.hidden = !g.route;
      if (!g.route) return;
      var sp = g.route.safePoint;
      refs.routeName.textContent = sp.name + ' — ' + sp.typeLabel;
      refs.routeDistance.textContent = formatDistance(g.route.distanceMeters);
      refs.routeTime.textContent = formatDuration(g.route.walkingMinutes);
      refs.routeAssumptions.textContent = g.route.assumptions;
      refs.routeNote.textContent = sp.demo
        ? 'Punto de demostración: no es un albergue oficial. Verifica la ruta en el terreno y sigue indicaciones de las autoridades.' + (sp.note ? ' ' + sp.note : '')
        : (sp.note || 'Punto configurado por la aplicación; verifica su condición antes de usarlo.');
    }

    function renderRecommendations(g) {
      refs.recoBlock.hidden = g.recommendations.length === 0;
      refs.recoList.replaceChildren();
      g.recommendations.forEach(function (action) {
        var li = el('li', 'ecg-reco ecg-reco--' + action.area);
        li.appendChild(el('b', 'ecg-reco-title', action.title));
        li.appendChild(el('span', 'ecg-reco-text', action.text));
        refs.recoList.appendChild(li);
      });
    }

    function renderBackpack(g) {
      refs.packList.replaceChildren();
      g.backpack.forEach(function (item) {
        var li = el('li', 'ecg-pack-item', item.label);
        refs.packList.appendChild(li);
      });
    }

    function renderActions(g) {
      refs.links.replaceChildren();
      g.actions.forEach(function (action) {
        var row = el('div', 'ecg-link-row');
        if (action.kind === 'copy') {
          var button = el('button', 'ecg-link ecg-link--button', action.label);
          button.type = 'button';
          button.setAttribute('data-action', 'copy-location');
          row.appendChild(button);
        } else {
          var link = el('a', 'ecg-link', action.label);
          link.href = action.href;
          if (action.kind === 'map') {
            link.target = '_blank';
            link.rel = 'noopener noreferrer';
          }
          row.appendChild(link);
        }
        row.appendChild(el('small', 'ecg-link-desc', action.description));
        refs.links.appendChild(row);
      });
    }

    function renderLimitations(g) {
      refs.limitsList.replaceChildren();
      g.limitations.forEach(function (text) {
        refs.limitsList.appendChild(el('li', null, text));
      });
    }

    function render() {
      if (!rootEl) return;
      var g = state.guidance;
      refs.disclaimer.textContent = g ? g.disclaimer : DISCLAIMER;
      refs.footer.textContent = g ? g.safePointSourceLabel : 'Sin datos cargados.';
      renderStatus();
      if (!g) return;
      renderRisk(g);
      renderRoute(g);
      renderRecommendations(g);
      renderBackpack(g);
      renderActions(g);
      renderLimitations(g);
    }

    var instance = {
      mount: function (target) {
        var host = resolveTarget(target) || baseContainer;
        if (!host) throw new Error('EcoTwinCitizenGuide: falta un contenedor para montar el módulo.');
        if (!rootEl) buildSkeleton();
        if (rootEl.parentNode !== host) host.appendChild(rootEl);
        render();
        emit('mounted', {});
        return instance;
      },
      setContext: function (input) {
        state.context = input || {};
        state.guidance = buildGuidance(state.context);
        render();
        emit('updated', state.guidance);
        return instance;
      },
      update: function (input) { return instance.setContext(input); },
      getGuidance: function () { return state.guidance; },
      getContext: function () { return state.context; },
      destroy: function () {
        if (state.statusTimer) { clearTimeout(state.statusTimer); state.statusTimer = null; }
        if (rootEl) {
          rootEl.removeEventListener('click', onLinksClick);
          if (rootEl.parentNode) rootEl.parentNode.removeChild(rootEl);
        }
        state.guidance = null;
        state.context = null;
        emit('destroyed', {});
      },
      getElement: function () { return rootEl; }
    };

    if (baseContainer) instance.mount(baseContainer);
    return instance;
  }

  return {
    version: VERSION,
    RISK_LEVELS: RISK_LEVELS,
    SAFE_POINT_TYPES: SAFE_POINT_TYPES,
    SAFE_POINT_SOURCE_LABEL: SAFE_POINT_SOURCE_LABEL,
    defaultSafePoints: clonePoints(DEFAULT_SAFE_POINTS),
    backpack: clonePoints(BACKPACK),
    distanceBetween: distanceBetween,
    walkingEstimate: walkingEstimate,
    riskFromDepth: riskFromDepth,
    recommendByRisk: recommendByRisk,
    selectNearestSafePoint: selectNearestSafePoint,
    buildGuidance: buildGuidance,
    formatDistance: formatDistance,
    formatDuration: formatDuration,
    create: createGuide,
    mount: function (container, options) {
      var opts = options || {};
      opts.container = container;
      return createGuide(opts);
    }
  };
});
