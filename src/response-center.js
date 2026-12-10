/*!
 * EcoTwinResponseCenter v1.0.0
 * Centro de alertas por zona y solicitud de apoyo (módulo aislado).
 *
 * DEMOSTRACIÓN: no es una alerta oficial. No envía SMS, llamadas, correos ni
 * avisos a residentes o servicios reales. Los datos son estimaciones del modelo.
 *
 * Uso:
 *   const center = EcoTwinResponseCenter.mount(contenedor, {...opciones});
 *   center.setContext({ sector, scenario, mitigations });
 *
 * El módulo no depende de elementos globales de la página: solo renderiza
 * dentro del contenedor recibido y usa el contexto que se le entrega.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) { module.exports = factory(); }
  else { root.EcoTwinResponseCenter = factory(); }
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  var SUPPORT_TYPES = [
    { id: 'pumping', label: 'Equipo de bombeo' },
    { id: 'evacuation', label: 'Brigada de evacuación' },
    { id: 'shelter', label: 'Cupos de refugio' }
  ];

  var RISK = {
    bajo:    { label: 'Riesgo bajo',    mod: 'low',  actions: ['Mantén limpios sumideros y canaletas.', 'Revisa el pronóstico y los niveles de agua en zonas bajas.', 'Prepara documentos y una ruta hacia terreno alto.'] },
    medio:   { label: 'Riesgo medio',   mod: 'mid',  actions: ['Despeja sumideros y retira obstrucciones en calles.', 'Ubica rutas de evacuación hacia terreno alto.', 'Asegura documentos y objetos sensibles en viviendas de referencia.'] },
    alto:    { label: 'Riesgo alto',    mod: 'high', actions: ['Evita cruzar calles o pasos con agua acumulada.', 'Activa la brigada del sector y confirma puntos de encuentro.', 'Prepara refugio temporal y avisa a personas vulnerables.'] },
    critico: { label: 'Riesgo crítico', mod: 'crit', actions: ['Considera evacuación preventiva del sector bajo.', 'Suspende actividades y despeja accesos para emergencias.', 'Coordina refugio y apoyo con el comité local.'] }
  };

  var STATUS = {
    recibido:  { label: 'Recibido',  mod: 'recibido' },
    en_camino: { label: 'En camino', mod: 'camino' },
    atendido:  { label: 'Atendido',  mod: 'atendido' },
    cancelado: { label: 'Cancelado', mod: 'cancelado' }
  };

  function num(v) { var n = Number(v); return isFinite(n) ? n : null; }
  function pad2(n) { return n < 10 ? '0' + n : '' + n; }
  function clock(d) { d = d || new Date(); return pad2(d.getHours()) + ':' + pad2(d.getMinutes()) + ':' + pad2(d.getSeconds()); }
  function make(tag, cls, text) { var e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; }
  function fmtCoord(v) { v = num(v); return v == null ? '—' : v.toFixed(5); }
  function fmtDepth(v) { v = num(v); return v == null ? '—' : v.toFixed(2) + ' m'; }
  function fmtElapsed(min) { min = Math.max(0, Math.round(num(min) || 0)); if (min < 60) return min + ' min'; var h = Math.floor(min / 60), m = min % 60; return m ? h + ' h ' + m + ' min' : h + ' h'; }
  function normRisk(v) { var s = String(v == null ? '' : v).toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, ''); if (s.indexOf('crit') === 0 || s === 'critical') return 'critico'; if (s.indexOf('alt') === 0 || s === 'high') return 'alto'; if (s.indexOf('med') === 0 || s === 'medium') return 'medio'; if (s.indexOf('baj') === 0 || s === 'low') return 'bajo'; return null; }
  function deriveRisk(depth) { var d = num(depth) || 0; if (d >= 0.9) return 'critico'; if (d >= 0.3) return 'alto'; if (d >= 0.08) return 'medio'; return 'bajo'; }
  function isTerminal(s) { return s === 'atendido' || s === 'cancelado'; }

  function normalize(input) {
    input = input || {};
    var s = input.sector || {}, sc = input.scenario || {};
    var depth = num(sc.maxDepth); if (depth == null) depth = num(sc.depth); if (depth == null) depth = num(sc.depthMeters);
    var riskKey = normRisk(sc.riskLevel) || normRisk(sc.risk) || deriveRisk(depth);
    var duration = num(sc.durationHours); if (duration == null) duration = num(sc.duration);
    var progress = num(sc.progress); if (progress == null) progress = 1;
    var elapsed = num(sc.elapsedMinutes); if (elapsed == null && duration != null) elapsed = progress * duration * 60;
    var time = sc.scenarioTime || (elapsed != null ? fmtElapsed(elapsed) + (duration != null ? ' de ' + duration + ' h' : '') : '—');
    return {
      sector: { name: s.name || s.label || 'Sector seleccionado', lat: num(s.lat), lng: num(s.lng), radius: num(s.radius), x: num(s.x), z: num(s.z) },
      scenario: {
        depth: depth, riskKey: riskKey, riskLabel: RISK[riskKey].label, actions: RISK[riskKey].actions.slice(),
        scenarioTime: time, elapsedMinutes: elapsed, durationHours: duration, progress: progress,
        rain: num(sc.rain), affectedZones: num(sc.affectedZones), drain: sc.drain, blockage: sc.blockage, note: sc.note || ''
      }
    };
  }
  function zoneKeyOf(ctx) { if (!ctx) return null; var s = ctx.sector; return [s.name, s.lat, s.lng, s.radius].join('|'); }
  function resolveTarget(t) { if (!t) return null; if (typeof t === 'string') return document.querySelector(t); if (t.nodeType === 1) return t; return null; }

  function createCenter(options) {
    options = options || {};
    var baseContainer = resolveTarget(options.container);
    var onEvent = typeof options.onEvent === 'function' ? options.onEvent : null;
    var onRequestNewZone = typeof options.onRequestNewZone === 'function' ? options.onRequestNewZone : null;

    var state = { context: null, alert: null, events: [], seq: 0, zoneKey: null, mounted: false };
    var refs = {};
    var rootEl = null;

    function emit(type, payload) { if (!onEvent) return; try { onEvent({ type: type, at: new Date().toISOString(), payload: payload }); } catch (e) { /* noop */ } }

    function buildSkeleton() {
      rootEl = make('section', 'ecrc-root');
      rootEl.setAttribute('aria-label', 'Centro de alertas por zona y solicitud de apoyo');
      rootEl.innerHTML = '' +
        '<header class="ecrc-head">' +
          '<div class="ecrc-head-text">' +
            '<p class="ecrc-kicker">RESPUESTA ANTE LLUVIAS · EL NIÑO</p>' +
            '<h2 class="ecrc-title">Centro de alertas y apoyo</h2>' +
          '</div>' +
          '<span class="ecrc-demo-badge" title="Simulación para la demo">Demostración · no oficial</span>' +
        '</header>' +
        '<p class="ecrc-disclaimer">Demostración: <b>no es una alerta oficial</b>. Los datos son estimaciones del modelo. No se envían SMS, llamadas, correos ni avisos a residentes o servicios reales.</p>' +
        '<div class="ecrc-zone">' +
          '<div class="ecrc-zone-main">' +
            '<span class="ecrc-zone-name" data-ref="zoneName">Sin zona seleccionada</span>' +
            '<span class="ecrc-zone-meta" data-ref="zoneMeta">Selecciona un sector en el mapa para comenzar.</span>' +
          '</div>' +
          '<span class="ecrc-risk ecrc-risk--idle" data-ref="riskBadge">Riesgo —</span>' +
        '</div>' +
        '<div class="ecrc-metrics">' +
          '<span class="ecrc-chip">Profundidad est.: <b data-ref="depth">—</b></span>' +
          '<span class="ecrc-chip">Hora del escenario: <b data-ref="time">—</b></span>' +
        '</div>' +
        '<div class="ecrc-actions">' +
          '<button type="button" class="ecrc-btn ecrc-btn--primary" data-ref="alertBtn">Preparar alerta</button>' +
          '<div class="ecrc-support">' +
            '<label class="ecrc-label" for="ecrc-support-select">Solicitar apoyo</label>' +
            '<div class="ecrc-support-row">' +
              '<select class="ecrc-select" id="ecrc-support-select" data-ref="supportSelect" aria-label="Tipo de apoyo a solicitar"></select>' +
              '<button type="button" class="ecrc-btn" data-ref="supportBtn">Registrar solicitud</button>' +
            '</div>' +
          '</div>' +
        '</div>' +
        '<p class="ecrc-hint" data-ref="hint"></p>' +
        '<article class="ecrc-alert-card" data-ref="alertCard" hidden>' +
          '<div class="ecrc-alert-head"><h3>Alerta local preparada</h3><span class="ecrc-alert-time" data-ref="alertTime"></span></div>' +
          '<div class="ecrc-alert-body" data-ref="alertBody"></div>' +
        '</article>' +
        '<section class="ecrc-history" aria-label="Eventos recientes">' +
          '<div class="ecrc-history-head"><h3>Eventos recientes</h3><span class="ecrc-event-count" data-ref="eventCount">0</span></div>' +
          '<ul class="ecrc-events" data-ref="eventsList"></ul>' +
          '<p class="ecrc-empty" data-ref="eventsEmpty">Aún no hay eventos. Prepara una alerta o registra una solicitud de apoyo.</p>' +
        '</section>';

      ['zoneName','zoneMeta','riskBadge','depth','time','alertBtn','supportSelect','supportBtn','hint','alertCard','alertTime','alertBody','eventCount','eventsList','eventsEmpty'].forEach(function (name) {
        refs[name] = rootEl.querySelector('[data-ref="' + name + '"]');
      });

      SUPPORT_TYPES.forEach(function (t) { var o = make('option', null, t.label); o.value = t.id; refs.supportSelect.appendChild(o); });

      refs.alertBtn.addEventListener('click', function () { instance.prepareAlert(); });
      refs.supportBtn.addEventListener('click', function () { instance.registerSupport(refs.supportSelect.value); });
      rootEl.addEventListener('click', onRootClick);
    }

    function onRootClick(e) {
      var btn = e.target.closest ? e.target.closest('[data-action]') : null;
      if (!btn || !rootEl.contains(btn)) return;
      var action = btn.getAttribute('data-action');
      if (action === 'new-zone') { requestNewZone(); return; }
      if (action === 'status') { instance.setSupportStatus(btn.getAttribute('data-id'), btn.getAttribute('data-status')); return; }
      if (action === 'repeat') { instance.registerSupport(btn.getAttribute('data-type')); }
    }

    function requestNewZone() {
      if (state.alert) { state.alert = null; }
      render();
      if (typeof onRequestNewZone === 'function') { onRequestNewZone(); }
      else { refs.hint.textContent = 'Elige otra zona en el mapa y vuelve a preparar la alerta.'; }
      emit('request-new-zone', {});
    }

    function render() {
      if (!rootEl) return;
      var has = !!state.context;
      var ctx = state.context;

      refs.zoneName.textContent = has ? ctx.sector.name : 'Sin zona seleccionada';
      refs.zoneMeta.textContent = has
        ? 'Radio ' + (ctx.sector.radius != null ? ctx.sector.radius + ' m' : '—') + ' · ' + fmtCoord(ctx.sector.lat) + ', ' + fmtCoord(ctx.sector.lng)
        : 'Selecciona un sector en el mapa para comenzar.';
      refs.riskBadge.textContent = has ? ctx.scenario.riskLabel : 'Riesgo —';
      refs.riskBadge.className = 'ecrc-risk ' + (has ? 'ecrc-risk--' + RISK[ctx.scenario.riskKey].mod : 'ecrc-risk--idle');
      refs.depth.textContent = has ? fmtDepth(ctx.scenario.depth) : '—';
      refs.time.textContent = has ? ctx.scenario.scenarioTime : '—';

      refs.alertBtn.disabled = !has;
      refs.supportBtn.disabled = !has;
      refs.supportSelect.disabled = !has;

      refs.hint.textContent = !has
        ? 'Selecciona un sector en el mapa para habilitar las acciones.'
        : state.alert
          ? 'Alerta preparada para esta zona. Puedes registrar una solicitud de apoyo.'
          : 'Preparar la alerta y registrar apoyo son acciones independientes para la zona elegida.';

      renderAlert();
      renderEvents();
    }

    function renderAlert() {
      if (!state.alert) { refs.alertCard.hidden = true; refs.alertBody.replaceChildren(); return; }
      var a = state.alert;
      refs.alertCard.hidden = false;
      refs.alertTime.textContent = 'Preparada ' + a.clock;

      var body = refs.alertBody;
      body.replaceChildren();
      var grid = make('div', 'ecrc-alert-grid');
      grid.appendChild(field('ZONA', a.zone.name, 'Radio ' + (a.zone.radius != null ? a.zone.radius + ' m' : '—') + ' · ' + fmtCoord(a.zone.lat) + ', ' + fmtCoord(a.zone.lng)));
      var riskField = make('div', 'ecrc-alert-field');
      riskField.appendChild(make('span', 'ecrc-alert-label', 'RIESGO ESTIMADO'));
      var rb = make('span', 'ecrc-risk ecrc-risk--' + RISK[a.riskKey].mod, a.riskLabel);
      riskField.appendChild(rb);
      grid.appendChild(riskField);
      grid.appendChild(field('PROFUNDIDAD EST.', fmtDepth(a.depth), 'No es una medición real'));
      grid.appendChild(field('HORA DEL ESCENARIO', a.scenarioTime, 'Tiempo simulado'));
      body.appendChild(grid);

      body.appendChild(make('h4', 'ecrc-alert-sub', 'Acciones preventivas sugeridas'));
      var ul = make('ul', 'ecrc-actions-list');
      a.actions.forEach(function (txt) { ul.appendChild(make('li', null, txt)); });
      body.appendChild(ul);
      body.appendChild(make('p', 'ecrc-alert-note', 'Estimación del modelo, no oficial. No se envía ninguna alerta real ni se confirma afectación de viviendas.'));

      var nb = make('button', 'ecrc-btn ecrc-btn--ghost', 'Preparar otra zona');
      nb.type = 'button';
      nb.setAttribute('data-action', 'new-zone');
      body.appendChild(nb);
    }

    function field(label, value, sub) {
      var d = make('div', 'ecrc-alert-field');
      d.appendChild(make('span', 'ecrc-alert-label', label));
      d.appendChild(make('b', 'ecrc-alert-value', value));
      if (sub) d.appendChild(make('small', 'ecrc-alert-sub-note', sub));
      return d;
    }

    function renderEvents() {
      refs.eventsList.replaceChildren();
      var list = state.events.slice().sort(function (a, b) { return b.ts - a.ts; });
      refs.eventCount.textContent = String(list.length);
      refs.eventsEmpty.hidden = list.length > 0;
      list.forEach(function (ev) { refs.eventsList.appendChild(eventLi(ev)); });
    }

    function eventLi(ev) {
      var li = make('li', 'ecrc-event ecrc-event--' + ev.type);
      var head = make('div', 'ecrc-event-head');
      head.appendChild(make('span', 'ecrc-event-icon', ev.type === 'alert' ? '⚠' : '✚'));
      head.appendChild(make('b', 'ecrc-event-title', ev.type === 'alert' ? 'Alerta preparada' : 'Apoyo solicitado'));
      if (ev.type === 'support') {
        var st = STATUS[ev.status];
        head.appendChild(make('span', 'ecrc-badge ecrc-badge--' + st.mod, st.label));
      }
      head.appendChild(make('span', 'ecrc-event-clock', ev.clock));
      li.appendChild(head);

      var meta = make('div', 'ecrc-event-meta');
      meta.appendChild(make('span', 'ecrc-event-zone', ev.zone.name));
      if (ev.type === 'alert') {
        meta.appendChild(make('span', null, ' · ' + ev.riskLabel));
        meta.appendChild(make('span', null, ' · ' + fmtDepth(ev.depth)));
      } else {
        meta.appendChild(make('span', null, ' · ' + ev.supportLabel));
      }
      li.appendChild(meta);

      if (ev.type === 'support') {
        var trail = ev.states.map(function (x) { return STATUS[x.status].label + ' ' + x.clock; }).join(' → ');
        li.appendChild(make('p', 'ecrc-event-trail', trail));
        var row = make('div', 'ecrc-event-actions');
        if (!isTerminal(ev.status)) {
          if (ev.status === 'recibido') row.appendChild(actionBtn('En camino', 'en_camino', ev.id));
          row.appendChild(actionBtn('Marcar atendida', 'atendido', ev.id));
          row.appendChild(actionBtn('Cancelar', 'cancelado', ev.id, 'ecrc-btn--danger'));
        } else {
          var rb = make('button', 'ecrc-btn ecrc-btn--ghost ecrc-btn--sm', 'Repetir solicitud');
          rb.type = 'button';
          rb.setAttribute('data-action', 'repeat');
          rb.setAttribute('data-type', ev.supportType);
          row.appendChild(rb);
        }
        li.appendChild(row);
      }
      return li;
    }

    function actionBtn(label, status, id, extra) {
      var b = make('button', 'ecrc-btn ecrc-btn--sm ' + (extra || ''), label);
      b.type = 'button';
      b.setAttribute('data-action', 'status');
      b.setAttribute('data-status', status);
      b.setAttribute('data-id', id);
      return b;
    }

    var instance = {
      mount: function (target) {
        var host = resolveTarget(target) || baseContainer;
        if (!host) throw new Error('EcoTwinResponseCenter: falta un contenedor para montar el módulo.');
        if (!rootEl) buildSkeleton();
        if (rootEl.parentNode !== host) host.appendChild(rootEl);
        state.mounted = true;
        render();
        emit('mounted', {});
        return instance;
      },
      setContext: function (input) {
        var ctx = normalize(input);
        var key = zoneKeyOf(ctx);
        if (key !== state.zoneKey) { state.zoneKey = key; state.alert = null; }
        state.context = ctx;
        render();
        emit('context-changed', ctx);
        return instance;
      },
      getContext: function () { return state.context; },
      prepareAlert: function () {
        if (!state.context) return null;
        var key = zoneKeyOf(state.context);
        if (state.alert && state.alert.zoneKey === key) { refs.hint.textContent = 'La alerta de esta zona ya está preparada.'; return state.alert; }
        var ctx = state.context, sc = ctx.scenario, s = ctx.sector;
        var ev = {
          id: 'ev' + (++state.seq), type: 'alert', ts: Date.now(), clock: clock(), zoneKey: key,
          zone: { name: s.name, lat: s.lat, lng: s.lng, radius: s.radius },
          riskKey: sc.riskKey, riskLabel: sc.riskLabel, depth: sc.depth, scenarioTime: sc.scenarioTime, actions: sc.actions.slice()
        };
        state.alert = ev;
        state.events.push(ev);
        render();
        emit('alert-prepared', ev);
        return ev;
      },
      registerSupport: function (typeId) {
        if (!state.context) return null;
        var type = SUPPORT_TYPES.filter(function (t) { return t.id === typeId; })[0] || SUPPORT_TYPES[0];
        var ctx = state.context, s = ctx.sector, now = clock();
        var ev = {
          id: 'ev' + (++state.seq), type: 'support', ts: Date.now(), clock: now, zoneKey: zoneKeyOf(ctx),
          zone: { name: s.name, lat: s.lat, lng: s.lng, radius: s.radius },
          riskKey: ctx.scenario.riskKey, riskLabel: ctx.scenario.riskLabel, depth: ctx.scenario.depth,
          supportType: type.id, supportLabel: type.label, status: 'recibido', states: [{ status: 'recibido', clock: now }]
        };
        state.events.push(ev);
        render();
        emit('support-requested', ev);
        return ev;
      },
      setSupportStatus: function (id, status) {
        if (!STATUS[status]) return false;
        var ev = state.events.filter(function (e) { return e.id === id && e.type === 'support'; })[0];
        if (!ev || isTerminal(ev.status)) return false;
        ev.status = status;
        ev.states.push({ status: status, clock: clock() });
        render();
        emit('support-status-changed', { id: id, status: status, event: ev });
        return true;
      },
      getHistory: function () { return JSON.parse(JSON.stringify(state.events)); },
      resetCurrentZone: function () { state.alert = null; render(); emit('reset', {}); return instance; },
      destroy: function () {
        if (rootEl) {
          rootEl.removeEventListener('click', onRootClick);
          if (rootEl.parentNode) rootEl.parentNode.removeChild(rootEl);
        }
        state.mounted = false;
        emit('destroyed', {});
      },
      getElement: function () { return rootEl; }
    };

    if (baseContainer) instance.mount(baseContainer);
    return instance;
  }

  return {
    version: '1.0.0',
    supportTypes: SUPPORT_TYPES,
    create: createCenter,
    mount: function (container, options) {
      var opts = options || {};
      opts.container = container;
      return createCenter(opts);
    }
  };
});
