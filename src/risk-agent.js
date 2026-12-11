/*!
 * EcoTwinRiskAgent v1.0.0
 * Agente de riesgo con reglas, alimentado con los datos reales que ya tiene la app:
 *  - escenario de la simulación (profundidad, drenaje, mitigación),
 *  - puntos inundados con calles y barrios,
 *  - pronóstico real (semáforo) y lluvia real de ahora,
 *  - edificios con pisos de OpenStreetMap (personas estimadas por piso),
 *  - alertas y apoyos del centro de alertas, reportes ciudadanos.
 * No usa IA externa: toda la lógica está en analyze() y se puede revisar y probar.
 * Toma la tarjeta del agente de app.js sin modificarla (oculta su contenido y muestra el suyo).
 */
(function (root, factory) {
  'use strict';
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.EcoTwinRiskAgent = api;
})(typeof window !== 'undefined' ? window : null, function () {
  'use strict';

  const Scale = (typeof window !== 'undefined' && window.EcoTwinRiskScale) ||
    (typeof require === 'function' ? require('./risk-scale.js') : null);

  /** Supuestos para estimar personas (visibles en la tarjeta, editables). */
  const PEOPLE = {
    perHome: 3.5,                                   // personas por hogar (supuesto de referencia)
    homesPerFloor: { 0: 1, 1: 1, 2: 2, 3: 1 },     // otro, casa, departamentos, comercio (pisos altos)
    commercialGround: 3                             // en comercio la planta baja no es vivienda
  };
  const SEMAFORO = { verde: 'verde', amarillo: 'amarillo', naranja: 'naranja', rojo: 'rojo' };

  const fmt = (v, d) => (Number(v) || 0).toFixed(d == null ? 2 : d).replace('.', ',');
  const int = v => Math.round(v).toLocaleString('es-EC');

  /** Hogares y personas estimados en los edificios dentro de un círculo (datos de OSM). */
  function peopleIn(rows, x, z, radius) {
    let buildings = 0, floors = 0, homes = 0;
    (rows || []).forEach(r => {
      if (Math.hypot(r[0] - x, r[1] - z) > radius) return;
      buildings++;
      const levels = Math.max(1, r[2] || 1), type = r[3];
      if (!(type in PEOPLE.homesPerFloor)) return;    // escuelas, iglesias, bodegas…: sin vivienda
      const resFloors = type === PEOPLE.commercialGround ? levels - 1 : levels;
      floors += resFloors;
      homes += resFloors * PEOPLE.homesPerFloor[type];
    });
    return { buildings, floors, homes, people: Math.round(homes * PEOPLE.perHome) };
  }

  /**
   * Analiza el escenario. Entrada (todo opcional salvo scenario):
   *  scenario: { maxDepth, baseDepth, rain, duration, drain, blockage, permeable, rainGardens, drainUpgrade, running, progress, sectorName, area:{x,z,radius} }
   *  zones: puntos bajos del sector (número)
   *  points: puntos inundados (flood-points.describe)
   *  forecast: resultado del semáforo { status, level, accumulated24h, peakHour:{t,mm} }
   *  liveRain: { mmh }
   *  buildings: filas de assets/santo-domingo-buildings.json
   *  alerts: historial del centro de alertas
   *  reports: reportes ciudadanos dentro del sector
   */
  function analyze(input) {
    const i = input || {}, sc = i.scenario || {};
    const depth = Number(sc.maxDepth) || 0, level = Scale.levelFor(depth);
    const points = Array.isArray(i.points) ? i.points : [];
    const simulated = points.length > 0;
    const area = sc.area || null;
    const pop = area ? peopleIn(i.buildings, area.x, area.z, area.radius) : null;
    const recs = [];
    const add = (text, extra) => recs.push(Object.assign({ text }, extra || {}));

    // 1) Qué hacer según el nivel
    const deep = points.filter(p => p.depth >= 0.6), high = points.filter(p => p.depth >= 0.3);
    const names = list => list.slice(0, 2).map(p => p.place).join('; ');   // los cruces ya llevan «y»
    if (level.key === 'critico') add(deep.length
      ? `Evacuación preventiva junto a ${deep.length} ${deep.length === 1 ? 'punto' : 'puntos'} con más de 60 cm (${names(deep)}). Habilita un punto de encuentro en terreno alto.`
      : 'Evacuación preventiva de las viviendas en zonas bajas y punto de encuentro en terreno alto.', { kind: 'urgente' });
    else if (level.key === 'alto') add(high.length
      ? `Cierra el paso y avisa a las viviendas cercanas en ${names(high)}: el agua supera 30 cm.`
      : 'Restringe el paso en calles bajas y avisa a las viviendas cercanas: el agua podría superar 30 cm.', { kind: 'urgente' });
    else if (level.key === 'medio') add('Monitorea el avance del agua y señaliza las calles con acumulación.');
    else add('Sin acción urgente: mantener el monitoreo de lluvia y de sumideros.');

    // 2) Dónde actuar primero (después de simular)
    if (simulated) {
      const nearB = p => (i.buildings ? peopleIn(i.buildings, p.x, p.z, p.radius).buildings : p.buildings) || 0;
      const top = points.slice(0, 3).map(p => `${p.n}. ${p.place} (${fmt(p.depth)} m · ${nearB(p)} edificios)`).join(' · ');
      add(`Prioriza: ${top}.`, { kind: 'prioridad', action: sc.running ? null : { type: 'alert', n: points[0].n, label: `Preparar alerta del punto ${points[0].n}` } });
      if (i.buildings) {
        let near = 0; points.forEach(p => { near += peopleIn(i.buildings, p.x, p.z, p.radius).people; });
        if (near > 0) add(`≈ ${int(near)} personas viven junto a los puntos inundados.`);
      }
    } else add('Pulsa Simular para saber qué calles se inundan primero.');

    // 3) Pronóstico real y lluvia de ahora
    const f = i.forecast;
    if (f && f.status === 'ready') {
      const total = Number(f.accumulated24h) || 0, scenarioMm = (Number(sc.rain) || 0) * (Number(sc.duration) || 0);
      const hour = f.peakHour && f.peakHour.t ? new Date(f.peakHour.t).toLocaleTimeString('es-EC', { hour: '2-digit', minute: '2-digit', hour12: false }) : null;
      const close = scenarioMm > 0 && total >= scenarioMm * 0.5;
      if (f.level && f.level !== SEMAFORO.verde) add(`El pronóstico real trae ${fmt(total, 1)} mm en 24 h (semáforo ${f.level})${hour ? `, más fuerte cerca de las ${hour}` : ''}. ${close ? 'Se parece a este escenario: prepárate antes.' : 'Revisa este escenario antes de esa hora.'}`, { kind: 'pronostico' });
      else add(`Pronóstico real: ${fmt(total, 1)} mm en 24 h (semáforo verde). ${close ? 'Aun así, se acerca a este escenario.' : 'Este escenario es hipotético.'}`, { kind: 'pronostico' });
    }
    if (i.liveRain && i.liveRain.mmh >= 0.1) add(`Está lloviendo ahora en la ciudad (${fmt(i.liveRain.mmh, 1)} mm/h).`, { kind: 'pronostico' });

    // 4) Drenaje y mitigación
    const reports = Array.isArray(i.reports) ? i.reports : [];
    const drains = reports.filter(r => r.type === 'drain').length, floods = reports.filter(r => r.type === 'flood').length, slides = reports.filter(r => r.type === 'landslide').length;
    if (sc.blockage) add(`Despeja sumideros y alcantarillas obstruidas${drains ? ` (${drains} ${drains === 1 ? 'reporte' : 'reportes'} de alcantarilla tapada en el sector)` : ''}.`);
    if (sc.drain === false) add('Restablece la capacidad de drenaje: está desactivada en este escenario.');
    const base = Number(sc.baseDepth) || 0, reduction = base > 0 ? Math.max(0, Math.round((base - depth) / base * 100)) : 0;
    if (sc.permeable || sc.rainGardens || sc.drainUpgrade) add(`La mitigación activa baja el agua ${reduction} %.`);
    else if (level.key !== 'bajo') add('Prueba mitigación (pavimento permeable, jardines de lluvia, drenaje) para ver cuánto baja el agua.');

    // 5) Personas expuestas (pisos de OSM)
    if (pop && pop.buildings) add(`≈ ${int(pop.people)} personas en ${int(pop.homes)} hogares estimados (${int(pop.buildings)} edificios) dentro del sector.`, { kind: 'personas' });

    // 6) Centro de alertas
    const alerts = Array.isArray(i.alerts) ? i.alerts : [];
    const prepared = alerts.filter(e => e.type === 'alert').length;
    const pending = alerts.filter(e => e.type === 'support' && e.status !== 'atendido' && e.status !== 'cancelado');
    if (pending.length) add(`${pending.length} ${pending.length === 1 ? 'apoyo pendiente' : 'apoyos pendientes'}: ${pending.slice(0, 3).map(e => `${e.supportLabel} (${statusLabel(e.status)})`).join(', ')}.`, { kind: 'alertas' });
    else if (!prepared && (level.key === 'alto' || level.key === 'critico') && simulated) add('Aún no hay alertas preparadas para este escenario.', { kind: 'alertas' });

    // 7) Reportes ciudadanos (no verificados)
    if (floods) add(`${floods} ${floods === 1 ? 'reporte' : 'reportes'} de calle inundada sin verificar: confirmar en sitio.`);
    if (slides) add(`${slides} ${slides === 1 ? 'reporte' : 'reportes'} de deslizamiento sin verificar: mantener distancia y pedir evaluación técnica.`);

    // Resumen y cifras
    const where = sc.sectorName ? ` en ${sc.sectorName}` : '';
    let narrative = `Riesgo ${level.label.toLowerCase()}${where}. Con ${fmt(sc.rain, 0)} mm/h durante ${fmt(sc.duration, 0)} h, el agua podría llegar a ${fmt(depth)} m.`;
    if (simulated) narrative += ` Se inundan ${points.length} ${points.length === 1 ? 'punto' : 'puntos'}; el más profundo es ${points[0].place} (${fmt(points[0].depth)} m).`;
    const metrics = [`${fmt(depth)} m máx.`];
    metrics.push(simulated ? `${points.length} ${points.length === 1 ? 'punto inundado' : 'puntos inundados'}` : `${i.zones || 0} zonas bajas`);
    if (pop && pop.buildings) metrics.push(`${int(pop.buildings)} edificios`, `≈ ${int(pop.people)} personas`);
    if (f && f.status === 'ready') metrics.push(`${fmt(f.accumulated24h, 1)} mm en 24 h`);
    if (prepared || pending.length) metrics.push(`${prepared} ${prepared === 1 ? 'alerta' : 'alertas'} · ${pending.length} ${pending.length === 1 ? 'apoyo' : 'apoyos'}`);

    return { level, depth, narrative, metrics, recs: recs.slice(0, 8), people: pop, reduction, simulated };
  }

  /** Resumen del escenario para la IA: solo cifras, calles públicas y conteos (sin textos de reportes). */
  function aiSummary(input, result) {
    const i = input || {}, sc = i.scenario || {}, f = i.forecast, r = result || analyze(i);
    const reports = Array.isArray(i.reports) ? i.reports : [], alerts = Array.isArray(i.alerts) ? i.alerts : [];
    const count = t => reports.filter(x => x.type === t).length;
    return {
      sector: sc.sectorName || '',
      rules: { level: r.level.key },
      scenario: { rain: sc.rain, duration: sc.duration, maxDepth: sc.maxDepth, reduction: r.reduction, drain: sc.drain, blockage: sc.blockage,
        permeable: sc.permeable, rainGardens: sc.rainGardens, drainUpgrade: sc.drainUpgrade, simulated: r.simulated, zones: i.zones },
      points: (i.points || []).slice(0, 8).map(p => ({ n: p.n, place: p.place, barrio: p.barrio, depth: p.depth, level: p.level && p.level.key,
        buildings: i.buildings ? peopleIn(i.buildings, p.x, p.z, p.radius).buildings : p.buildings,
        people: i.buildings ? peopleIn(i.buildings, p.x, p.z, p.radius).people : 0 })),
      people: r.people || {},
      forecast: f && f.status === 'ready' ? { level: f.level, accumulated24h: f.accumulated24h,
        peakHour: f.peakHour && f.peakHour.t ? new Date(f.peakHour.t).toLocaleTimeString('es-EC', { hour: '2-digit', minute: '2-digit', hour12: false }) : '' } : null,
      liveRain: i.liveRain ? i.liveRain.mmh : 0,
      alerts: { prepared: alerts.filter(e => e.type === 'alert').length, pending: alerts.filter(e => e.type === 'support' && e.status !== 'atendido' && e.status !== 'cancelado').length },
      reports: { flood: count('flood'), drain: count('drain'), landslide: count('landslide') }
    };
  }

  function statusLabel(s) { return { recibido: 'recibido', en_camino: 'en camino', atendido: 'atendido', cancelado: 'cancelado' }[s] || s; }

  // ---------------------------------------------------------------------------
  // Instancia (navegador): ocupa la tarjeta del agente
  // ---------------------------------------------------------------------------
  function create(options) {
    const o = Object.assign({
      card: null,               // #agentCard
      inputs: null,             // { current() → entrada de analyze() sin buildings }
      buildingsUrl: null, buildings: null,
      onAlert: null,            // (n) → prepara la alerta del punto n
      aiUrl: null,              // '/api/agent' → análisis con Claude (Cloudflare); null = sin IA
      pollMs: 1000
    }, options || {});
    if (!o.card) throw new Error('EcoTwinRiskAgent: falta la tarjeta del agente.');
    if (!o.inputs || typeof o.inputs.current !== 'function') throw new Error('EcoTwinRiskAgent: faltan los datos de entrada.');
    const doc = o.card.ownerDocument || document;
    let buildings = o.buildings, lastKey = '', timer = null, result = null, lastInput = null, aiBusy = false;

    o.card.classList.add('ra-active');
    const kicker = o.card.querySelector('.section-kicker');
    if (kicker) kicker.textContent = 'Agente de riesgo';
    const runBtn = o.card.querySelector('#agentRun');
    if (runBtn) { runBtn.textContent = 'Reevaluar'; runBtn.addEventListener('click', () => { lastKey = ''; refresh(); }); }

    const badge = doc.createElement('span');
    badge.className = 'ra-badge';
    const header = o.card.querySelector('.agent-header');
    if (header) header.appendChild(badge);
    const box = doc.createElement('div');
    box.className = 'ra';
    box.innerHTML = `
      <p class="ra-narrative" data-ref="narrative"></p>
      <div class="ra-metrics" data-ref="metrics"></div>
      <ul class="ra-recs" data-ref="recs"></ul>
      <section class="ra-ai" data-ref="ai" hidden>
        <div class="ra-ai-head">
          <button type="button" class="ra-ai-btn" data-ref="aiBtn">Analizar con IA</button>
          <span class="ra-ai-note">Una IA escribe un plan en lenguaje simple con estos datos.</span>
        </div>
        <p class="ra-ai-msg" data-ref="aiMsg" role="status" hidden></p>
        <div class="ra-ai-out" data-ref="aiOut" hidden></div>
      </section>
      <details class="ra-how">
        <summary>¿Cómo decide el agente?</summary>
        <p>Reglas del simulador, sin IA externa. Riesgo por profundidad: bajo &lt; 15 cm · medio 15–30 cm · alto 30–60 cm · crítico ≥ 60 cm.
        Personas: pisos de cada edificio según OpenStreetMap, 1 hogar por piso (2 en departamentos; en comercios la planta baja no cuenta)
        y ${String(PEOPLE.perHome).replace('.', ',')} personas por hogar (supuesto de referencia). Pronóstico: Open-Meteo. Simulación educativa, no es una alerta oficial.
        «Analizar con IA» envía solo este resumen (cifras, calles y conteos; nunca textos de reportes) a la IA del sitio (Llama 3.3 70B de Cloudflare, gratis, o Claude), que redacta el plan sin cambiar el nivel ni los números.</p>
      </details>`;
    o.card.insertBefore(box, runBtn || null);
    const ref = n => box.querySelector(`[data-ref="${n}"]`);

    box.addEventListener('click', e => {
      const b = e.target.closest('[data-alert]'); if (!b || typeof o.onAlert !== 'function') return;
      const r = o.onAlert(Number(b.dataset.alert));
      if (r === false) b.textContent = 'Centro de alertas no disponible';
      else if (r === null) b.textContent = 'Espera a que termine la simulación';
    });

    const aiBox = ref('ai'), aiBtn = ref('aiBtn'), aiMsg = ref('aiMsg'), aiOut = ref('aiOut');
    if (o.aiUrl && typeof fetch === 'function') aiBox.hidden = false;
    const PRIO = { ahora: 'Ahora', pronto: 'Pronto', preventiva: 'Preventiva' };
    const modelName = a => (a.proveedor === 'workers-ai' || /^@cf\//.test(a.modelo || '') ? 'Llama 3.3 70B (Workers AI, gratis)' : 'Claude');
    function aiMessage(t) { aiMsg.textContent = t || ''; aiMsg.hidden = !t; }
    function renderAi(a) {
      const pts = lastInput && lastInput.points ? lastInput.points : [];
      const place = n => { const p = pts.find(x => x.n === n); return p ? p.place : 'Punto ' + n; };
      const ago = Math.max(0, Math.round((Date.now() - (a.generado || Date.now())) / 60000));
      aiOut.innerHTML = `
        <p class="ra-ai-summary">${esc(a.resumen)}</p>
        <ol class="ra-ai-actions">${a.acciones.map(x => `<li><span class="ra-prio ra-prio--${esc(x.prioridad)}">${PRIO[x.prioridad] || 'Pronto'}</span> <b>${esc(x.accion)}</b><small>${esc(x.motivo)}</small></li>`).join('')}</ol>
        ${a.puntos_prioritarios && a.puntos_prioritarios.length ? `<p class="ra-ai-points"><b>Atender primero:</b> ${a.puntos_prioritarios.map(p => `${p.n}. ${esc(place(p.n))} — ${esc(p.razon)}`).join(' · ')}</p>` : ''}
        ${a.advertencia ? `<p class="ra-ai-warn">${esc(a.advertencia)}</p>` : ''}
        <p class="ra-ai-foot">Generado por ${esc(modelName(a))}${a.cached ? ' (guardado)' : ''} · ${ago ? 'hace ' + ago + ' min' : 'recién'} · revísalo antes de actuar. Simulación educativa, no es una alerta oficial.</p>`;
      aiOut.hidden = false;
    }
    async function askAi() {
      if (aiBusy || !lastInput) return;
      if (lastInput.scenario && lastInput.scenario.running) { aiMessage('Espera a que termine la simulación.'); return; }
      aiBusy = true; aiBtn.disabled = true; aiBtn.textContent = 'Analizando…'; aiMessage('');
      try {
        const res = await fetch(o.aiUrl, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(aiSummary(lastInput, result)) });
        let data = null; try { data = await res.json(); } catch (e) { data = null; }
        if (res.ok && data && data.resumen) { renderAi(data); aiMessage(''); }
        else if (res.status === 404) aiMessage('La IA solo funciona en la versión publicada (Cloudflare). Aquí se muestran las reglas.');
        else aiMessage((data && data.error) || 'La IA no respondió. Se muestran las reglas del simulador.');
      } catch (e) { aiMessage('Sin conexión con la IA. Se muestran las reglas del simulador.'); }
      aiBusy = false; aiBtn.disabled = false; aiBtn.textContent = 'Analizar de nuevo con IA';
    }
    aiBtn.addEventListener('click', askAi);

    const esc = s => String(s == null ? '' : s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
    function render(r) {
      badge.textContent = 'Riesgo ' + r.level.label.toLowerCase();
      badge.style.setProperty('--ra-color', r.level.color);
      ref('narrative').textContent = r.narrative;
      ref('metrics').innerHTML = r.metrics.map(m => `<span>${esc(m)}</span>`).join('');
      ref('recs').innerHTML = r.recs.map(x => `<li class="ra-rec${x.kind ? ' ra-rec--' + x.kind : ''}">${esc(x.text)}${
        x.action && x.action.type === 'alert' && o.onAlert ? ` <button type="button" class="ra-action" data-alert="${x.action.n}">${esc(x.action.label)}</button>` : ''}</li>`).join('');
    }

    function refresh() {
      const input = Object.assign({}, o.inputs.current(), { buildings: buildings && buildings.buildings });
      const s = input.scenario || {};
      const key = JSON.stringify([s.maxDepth, s.rain, s.duration, s.blockage, s.drain, s.permeable, s.rainGardens, s.drainUpgrade, s.running, s.sectorName, s.area && [s.area.x, s.area.z, s.area.radius],
        (input.points || []).map(p => [p.n, p.depth.toFixed(2), p.place]), input.zones, input.forecast && [input.forecast.status, input.forecast.level, input.forecast.accumulated24h],
        input.liveRain && input.liveRain.mmh, (input.alerts || []).map(e => e.id + (e.status || '')), (input.reports || []).length, !!buildings]);
      if (key === lastKey) return result;
      const changed = lastKey !== '';
      lastKey = key; lastInput = input;
      result = analyze(input);
      if (changed && !aiOut.hidden && !aiBusy) { aiOut.hidden = true; aiBtn.textContent = 'Analizar con IA'; aiMessage('El escenario cambió: vuelve a analizar con IA.'); }
      render(result);
      return result;
    }

    if (!buildings && o.buildingsUrl && typeof fetch === 'function') {
      fetch(o.buildingsUrl).then(r => (r.ok ? r.json() : null)).then(d => { if (d) { buildings = d; lastKey = ''; refresh(); } }).catch(() => {});
    }
    refresh();
    if (o.pollMs > 0 && typeof setInterval === 'function') timer = setInterval(refresh, o.pollMs);

    return {
      refresh, getResult: () => result,
      destroy() { if (timer) clearInterval(timer); box.remove(); badge.remove(); o.card.classList.remove('ra-active'); }
    };
  }

  return { version: '1.0.0', create, analyze, aiSummary, peopleIn, PEOPLE };
});
