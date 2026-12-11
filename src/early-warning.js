/*!
 * EcoTwinEarlyWarning v1.0.0
 * Semáforo de alerta temprana de LLUVIA por sector (módulo aislado, issue #10).
 *
 * ESTIMACIÓN EDUCATIVA: no es una alerta oficial. El color se calcula solo con la
 * lluvia pronosticada (mm) y umbrales de demostración. Open-Meteo pronostica
 * precipitación, NO profundidad de agua ni inundaciones.
 *
 * Uso en el navegador (Bruce lo conecta desde app.js):
 *
 *   const ew = EcoTwinEarlyWarning.create({ container: document.getElementById('earlyWarning') });
 *   ew.setSector({ id: 'centro', name: 'Centro', lat: -0.2537, lng: -79.1763, radius: 500 });
 *   // a) La app entrega la serie horaria que ya descargó (objeto `hourly` de Open-Meteo):
 *   ew.setForecast({ time: data.hourly.time, precipitation: data.hourly.precipitation,
 *                    utcOffsetSeconds: data.utc_offset_seconds });
 *   // b) …o el módulo la descarga para el sector (72 h, con manejo de errores):
 *   ew.load();
 *
 * Uso en Node (pruebas):  const EW = require('./src/early-warning.js');
 */
(function (root, factory) {
  'use strict';
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.EcoTwinEarlyWarning = api;
})(typeof window !== 'undefined' ? window : null, function () {
  'use strict';

  const VERSION = '1.0.0';
  const HOUR = 3600 * 1000;

  // Umbrales de DEMOSTRACIÓN (no oficiales). Se comparan con ">=".
  const DEFAULT_THRESHOLDS = {
    accumulated24h: { amarillo: 20, naranja: 40, rojo: 70 }, // mm acumulados en las próximas 24 h
    peakHourly: { amarillo: 5, naranja: 10, rojo: 20 }       // mm en la hora más lluviosa de las próximas 24 h
  };

  // Fuentes OFICIALES (verificadas el 10-dic-2026). El módulo solo enlaza: no copia ni
  // reinterpreta sus avisos. Se pueden reemplazar con la opción `officialSources`.
  const DEFAULT_OFFICIAL_SOURCES = [
    { org: 'SNGR', title: 'Alertas vigentes', url: 'https://alertasecuador.gob.ec/' },
    { org: 'SNGR', title: 'Monitoreo El Niño', url: 'https://alertasecuador.gob.ec/el_nino/' },
    { org: 'INAMHI', title: 'Alertas de lluvia', url: 'https://www.inamhi.gob.ec/dir-de-pronosticos-y-alertas-hm/' },
    { org: 'INAMHI', title: 'Pronóstico oficial', url: 'https://servicios.inamhi.gob.ec/pronostico/' },
    { org: 'GAD Santo Domingo', title: 'Municipio', url: 'https://www.santodomingo.gob.ec/' }
  ];
  const EMERGENCY = { label: 'Emergencias 911', detail: 'ECU 911', url: 'tel:911' };

  const LEVELS = ['verde', 'amarillo', 'naranja', 'rojo'];
  const LEVEL_INFO = {
    verde:    { label: 'Verde',    title: 'Sin lluvia fuerte', advice: 'Sigue atento al pronóstico.' },
    amarillo: { label: 'Amarillo', title: 'Atención',                  advice: 'Limpia sumideros y canaletas.' },
    naranja:  { label: 'Naranja',  title: 'Prepárate',                 advice: 'Prepara tu mochila y tu ruta.' },
    rojo:     { label: 'Rojo',     title: 'Lluvia muy fuerte', advice: 'Evita calles con agua. Sigue a la SNGR.' }
  };

  const DEFAULTS = {
    container: null,              // Elemento o selector donde se monta la UI (sin él, modo sin interfaz)
    thresholds: null,             // Umbrales parciales o completos; se combinan con DEFAULT_THRESHOLDS
    horizonHours: 24,             // 24 | 48 | 72
    peakWindowHours: 3,           // tamaño del "periodo de mayor lluvia"
    minRainMm: 0.2,               // por debajo de esto no se muestra periodo de mayor lluvia
    timeZone: 'America/Guayaquil',// zona para mostrar horas
    now: null,                    // () => Date | ms  (inyectable para pruebas)
    tickMs: 15000,                // refresco de la cuenta regresiva (0 = sin temporizador)
    fetchImpl: null,              // fetch alternativo para load()
    forecastDays: 3,
    requestTimeoutMs: 12000,
    apiUrl: 'https://api.open-meteo.com/v1/forecast',
    officialSources: null,        // [{ org, title, description, url }] — reemplaza los enlaces oficiales por defecto
    showEmergency: true,          // mostrar el acceso «Emergencia: 911»
    onChange: null,               // (state) => void   cada vez que cambia el estado
    onRetry: null                 // () => void        botón «Reintentar»; por defecto llama a load()
  };

  // ---------------------------------------------------------------------------
  // Utilidades puras (exportadas para pruebas)
  // ---------------------------------------------------------------------------
  function isNum(v) { return typeof v === 'number' && isFinite(v); }
  function toMs(v) {
    if (v instanceof Date) return v.getTime();
    if (isNum(v)) return v;
    if (typeof v === 'string') { const t = Date.parse(v); return isFinite(t) ? t : NaN; }
    return Date.now();
  }
  function round1(v) { return Math.round(v * 10) / 10; }

  /** Combina umbrales parciales con los de demostración y valida que crezcan verde < amarillo < naranja < rojo. */
  function resolveThresholds(custom) {
    const out = {
      accumulated24h: Object.assign({}, DEFAULT_THRESHOLDS.accumulated24h, custom && custom.accumulated24h),
      peakHourly: Object.assign({}, DEFAULT_THRESHOLDS.peakHourly, custom && custom.peakHourly)
    };
    ['accumulated24h', 'peakHourly'].forEach(group => {
      const t = out[group];
      ['amarillo', 'naranja', 'rojo'].forEach(k => {
        if (!isNum(Number(t[k])) || Number(t[k]) < 0) throw new Error('Umbral inválido: ' + group + '.' + k);
        t[k] = Number(t[k]);
      });
      if (!(t.amarillo <= t.naranja && t.naranja <= t.rojo)) {
        throw new Error('Los umbrales de ' + group + ' deben cumplir amarillo ≤ naranja ≤ rojo.');
      }
    });
    return out;
  }

  /**
   * Convierte una hora de Open-Meteo a milisegundos UTC.
   * - número: segundos Unix (timeformat=unixtime) o milisegundos
   * - "2026-12-10T14:00" sin zona: se interpreta con utcOffsetSeconds (hora local del pronóstico)
   */
  function parseTime(t, utcOffsetSeconds) {
    if (isNum(t)) return t < 1e11 ? t * 1000 : t;
    if (typeof t !== 'string') return NaN;
    if (/[zZ]|[+-]\d\d:?\d\d$/.test(t)) return Date.parse(t);
    const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})/.exec(t);
    if (m && isNum(utcOffsetSeconds)) {
      return Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5]) - utcOffsetSeconds * 1000;
    }
    return Date.parse(t);
  }

  /** Normaliza { time[], precipitation[] } → [{ t, mm|null }] ordenado y sin horas repetidas. */
  function normalizeSeries(forecast) {
    if (!forecast) return [];
    const times = forecast.time || [];
    const values = forecast.precipitation || forecast.values || [];
    const offset = isNum(forecast.utcOffsetSeconds) ? forecast.utcOffsetSeconds
      : isNum(forecast.utc_offset_seconds) ? forecast.utc_offset_seconds : undefined;
    const seen = new Set();
    const out = [];
    const n = Math.min(times.length, values.length);
    for (let i = 0; i < n; i++) {
      const t = parseTime(times[i], offset);
      if (!isFinite(t) || seen.has(t)) continue;
      seen.add(t);
      const raw = values[i];
      const mm = raw === null || raw === undefined || raw === '' ? null : Number(raw);
      out.push({ t, mm: isNum(mm) && mm >= 0 ? mm : null });
    }
    return out.sort((a, b) => a.t - b.t);
  }

  function levelFor(value, t) {
    if (value >= t.rojo) return 'rojo';
    if (value >= t.naranja) return 'naranja';
    if (value >= t.amarillo) return 'amarillo';
    return 'verde';
  }
  function maxLevel(a, b) { return LEVELS.indexOf(a) >= LEVELS.indexOf(b) ? a : b; }

  /** Color = el más alto entre el criterio de acumulado 24 h y el de intensidad horaria máxima. */
  function classify(accumulated24h, peakHourly, thresholds) {
    const th = thresholds && thresholds.accumulated24h ? thresholds : resolveThresholds(thresholds);
    const byAccumulated = levelFor(accumulated24h, th.accumulated24h);
    const byPeak = levelFor(peakHourly, th.peakHourly);
    return { level: maxLevel(byAccumulated, byPeak), byAccumulated, byPeak };
  }

  const PEAK_WORD = { verde: 'débil', amarillo: 'moderada', naranja: 'fuerte', rojo: 'muy fuerte' };

  /**
   * Frase en lenguaje simple con lo más importante del pronóstico (no cambia la lógica:
   * solo traduce `evaluate()` a palabras). `fmt(ms)` formatea una hora, p. ej. "15:00".
   */
  function buildHeadline(r, fmt) {
    if (!r || r.status !== 'ready') return '';
    const f = typeof fmt === 'function' ? fmt : (ms => new Date(ms).toISOString().slice(11, 16));
    const total = round1(r.accumulated24h);
    // Frase corta: qué lluvia y cuándo (el total ya se ve en las cifras de abajo)
    if (!r.period) return total > 0 ? `Sin lluvia importante (${total} mm).` : 'Sin lluvia prevista.';
    const word = PEAK_WORD[r.byPeak] || 'débil';
    return r.periodStatus === 'ongoing'
      ? `Lluvia ${word} ahora, hasta las ${f(r.period.end)}.`
      : `Lluvia ${word} a las ${f(r.period.start)} (en ${formatCountdown(r.countdownMs)}).`;
  }

  const AMOUNT_WORD = { verde: 'poca lluvia', amarillo: 'lluvia moderada', naranja: 'mucha lluvia', rojo: 'muchísima lluvia' };
  const COLOR_WORD = { verde: 'verde', amarillo: 'amarillo', naranja: 'naranja', rojo: 'rojo' };

  /**
   * «¿Por qué este color?» en palabras de todos los días (sin «umbral» ni «≥»).
   * Usa los mismos datos de evaluate(); `fmt(ms)` da la hora, p. ej. "18:00".
   */
  function plainReasons(r, fmt) {
    if (!r || r.status !== 'ready') return [];
    const f = typeof fmt === 'function' ? fmt : (ms => new Date(ms).toISOString().slice(11, 16));
    const acc = round1(r.accumulated24h), peak = r.peakHour ? round1(r.peakHour.mm) : 0;
    const a = r.thresholds.accumulated24h, p = r.thresholds.peakHourly;
    const out = [`En las próximas 24 horas caerían unos ${acc} mm: ${AMOUNT_WORD[r.byAccumulated]}.`];
    out.push(peak > 0
      ? `La hora con más lluvia (${f(r.peakHour.t)}) traería ${peak} mm: lluvia ${PEAK_WORD[r.byPeak]}.`
      : 'No se espera ninguna hora con lluvia.');
    out.push(r.level === 'verde'
      ? 'Por eso el semáforo está en verde: no se espera lluvia fuerte.'
      : `Por eso el semáforo está en ${COLOR_WORD[r.level]}.`);
    out.push(`El amarillo empieza con ${a.amarillo} mm en un día o ${p.amarillo} mm en una sola hora.`);
    return out;
  }

  function formatCountdown(ms) {
    if (!isNum(ms)) return '—';
    if (ms <= 0) return 'en curso';
    const totalMin = Math.ceil(ms / 60000);
    if (totalMin < 1) return 'menos de 1 min';
    if (totalMin < 60) return totalMin + ' min';
    const d = Math.floor(totalMin / 1440), h = Math.floor((totalMin % 1440) / 60), m = totalMin % 60;
    if (d) return d + ' d ' + h + ' h';
    return m ? h + ' h ' + m + ' min' : h + ' h';
  }

  /**
   * Evalúa el pronóstico. Devuelve todos los valores usados para decidir el color.
   * El color siempre se basa en las próximas 24 h; `horizonHours` (24/48/72) amplía
   * el resumen, el periodo de mayor lluvia y el desglose por día.
   */
  function evaluate(forecast, options) {
    const o = Object.assign({}, DEFAULTS, options || {});
    const th = resolveThresholds(o.thresholds);
    const now = toMs(typeof o.now === 'function' ? o.now() : o.now);
    const series = Array.isArray(forecast) ? forecast : normalizeSeries(forecast);
    const future = series.filter(p => p.t + HOUR > now);
    // Las ventanas empiezan en la hora en curso (p. ej. 14:00 si son las 14:07) y duran
    // exactamente 24/48/72 horas de la serie.
    const anchor = future.length ? future[0].t : now;
    const inRange = (p, fromH, toH) => p.t >= anchor + fromH * HOUR && p.t < anchor + toH * HOUR;
    const availableHours = future.length;
    const requested = [24, 48, 72].indexOf(o.horizonHours) >= 0 ? o.horizonHours : 24;
    const horizonHours = Math.max(24, Math.min(requested, Math.ceil(availableHours / 24) * 24 || 24));

    const win = series.filter(p => inRange(p, 0, horizonHours));
    const win24 = series.filter(p => inRange(p, 0, 24));
    const valid24 = win24.filter(p => p.mm !== null);
    const base = { now, thresholds: th, horizonHours, requestedHorizon: requested, availableHours };

    if (!valid24.length) {
      return Object.assign(base, { status: 'nodata', hours: win, reasons: ['No hay valores de lluvia para las próximas 24 h.'] });
    }

    const sum = arr => arr.reduce((s, p) => s + (p.mm || 0), 0);
    const accumulated24h = sum(win24);
    const accumulated = sum(win);
    const peak24 = valid24.reduce((best, p) => (p.mm > best.mm ? p : best), valid24[0]);
    const missing24 = win24.length - valid24.length;
    const coverage24 = win24.length;

    // Periodo de mayor lluvia: ventana móvil de N horas consecutivas (la más temprana si hay empate).
    const N = Math.max(1, o.peakWindowHours | 0);
    let period = null;
    for (let i = 0; i + N <= win.length; i++) {
      const slice = win.slice(i, i + N);
      if (slice[N - 1].t - slice[0].t !== (N - 1) * HOUR) continue; // horas no consecutivas
      const s = sum(slice);
      if (!period || s > period.mm) period = { start: slice[0].t, end: slice[N - 1].t + HOUR, mm: s };
    }
    if (!period && win.length) { // menos de N horas de datos: usar la hora más lluviosa
      const p = win.reduce((b, x) => ((x.mm || 0) > (b.mm || 0) ? x : b), win[0]);
      period = { start: p.t, end: p.t + HOUR, mm: p.mm || 0 };
    }
    if (period && period.mm < o.minRainMm) period = null;
    const countdownMs = period ? Math.max(0, period.start - now) : null;
    const periodStatus = !period ? 'none' : period.start <= now ? 'ongoing' : 'upcoming';

    const cls = classify(accumulated24h, peak24.mm, th);

    // Desglose por día (bloques de 24 h desde ahora).
    const days = [];
    for (let d = 0; d * 24 < horizonHours; d++) {
      const block = series.filter(p => inRange(p, d * 24, (d + 1) * 24));
      const vals = block.filter(p => p.mm !== null);
      if (!vals.length) { days.push({ index: d, hours: block.length, accumulated: null, peak: null, level: null }); continue; }
      const acc = sum(block), pk = Math.max.apply(null, vals.map(p => p.mm));
      days.push({ index: d, hours: block.length, accumulated: acc, peak: pk, level: classify(acc, pk, th).level });
    }

    const reasons = [];
    const a = th.accumulated24h, pk = th.peakHourly;
    reasons.push(cls.byAccumulated === 'verde'
      ? `Acumulado 24 h: ${round1(accumulated24h)} mm, por debajo del umbral amarillo (${a.amarillo} mm).`
      : `Acumulado 24 h: ${round1(accumulated24h)} mm ≥ umbral ${LEVEL_INFO[cls.byAccumulated].label.toLowerCase()} (${a[cls.byAccumulated]} mm).`);
    reasons.push(cls.byPeak === 'verde'
      ? `Hora más lluviosa: ${round1(peak24.mm)} mm, por debajo del umbral amarillo (${pk.amarillo} mm/h).`
      : `Hora más lluviosa: ${round1(peak24.mm)} mm ≥ umbral ${LEVEL_INFO[cls.byPeak].label.toLowerCase()} (${pk[cls.byPeak]} mm/h).`);
    reasons.push(`Se usa el color más alto de los dos criterios: ${LEVEL_INFO[cls.level].label.toLowerCase()}.`);

    const warnings = [];
    if (coverage24 < 24) warnings.push(`Solo hay ${coverage24} h de pronóstico en las próximas 24 h; el acumulado puede quedarse corto.`);
    if (missing24) warnings.push(`Faltan ${missing24} valor(es) horarios; se cuentan como 0 mm.`);
    if (requested > horizonHours) warnings.push(`Solo hay datos para ${horizonHours} h; no se puede mostrar ${requested} h.`);

    return Object.assign(base, {
      status: 'ready',
      level: cls.level, byAccumulated: cls.byAccumulated, byPeak: cls.byPeak,
      accumulated24h, accumulated, peakHour: { t: peak24.t, mm: peak24.mm },
      period, periodStatus, countdownMs,
      missing24, coverage24, days, hours: win, reasons, warnings
    });
  }

  function buildForecastUrl(sector, opts) {
    const o = Object.assign({}, DEFAULTS, opts || {});
    if (!sector || !isNum(sector.lat) || !isNum(sector.lng)) throw new Error('El sector necesita lat y lng.');
    const q = [
      'latitude=' + sector.lat.toFixed(4), 'longitude=' + sector.lng.toFixed(4),
      'hourly=precipitation', 'forecast_days=' + Math.max(1, Math.min(3, o.forecastDays | 0)),
      'timezone=' + encodeURIComponent(o.timeZone), 'timeformat=unixtime'
    ];
    return o.apiUrl + '?' + q.join('&');
  }

  /** Descarga la serie horaria de Open-Meteo para un sector. Lanza un Error con `code` si falla. */
  async function fetchForecast(sector, opts) {
    const o = Object.assign({}, DEFAULTS, opts || {});
    const f = o.fetchImpl || (typeof fetch === 'function' ? fetch : null);
    if (!f) throw Object.assign(new Error('Este entorno no permite descargar el pronóstico.'), { code: 'network' });
    const ctrl = typeof AbortController === 'function' ? new AbortController() : null;
    const timer = ctrl && o.requestTimeoutMs ? setTimeout(() => ctrl.abort(), o.requestTimeoutMs) : null;
    let res;
    try {
      res = await f(buildForecastUrl(sector, o), ctrl ? { signal: ctrl.signal } : undefined);
    } catch (e) {
      throw Object.assign(new Error('No se pudo conectar con el servicio de pronóstico.'), { code: 'network', cause: e });
    } finally { if (timer) clearTimeout(timer); }
    if (!res || !res.ok) throw Object.assign(new Error('El servicio de pronóstico respondió con un error' + (res ? ' (HTTP ' + res.status + ')' : '') + '.'), { code: 'http' });
    let data;
    try { data = await res.json(); } catch (e) { throw Object.assign(new Error('La respuesta del pronóstico no es válida.'), { code: 'format' }); }
    const h = data && data.hourly;
    if (!h || !Array.isArray(h.time) || !Array.isArray(h.precipitation)) {
      throw Object.assign(new Error('La respuesta no contiene lluvia horaria.'), { code: 'format' });
    }
    return { time: h.time, precipitation: h.precipitation, utcOffsetSeconds: data.utc_offset_seconds, source: 'Open-Meteo', fetchedAt: Date.now() };
  }

  /** Solo se permiten enlaces https: o tel: (evita javascript:, http:, data:, etc.). */
  function safeUrl(url) {
    if (typeof url !== 'string') return null;
    const u = url.trim();
    if (/^tel:\+?[0-9]{2,15}$/i.test(u)) return u;
    try {
      const parsed = new URL(u);
      return parsed.protocol === 'https:' ? parsed.href : null;
    } catch (e) { return null; }
  }

  /** Lista de fuentes oficiales válidas (descarta las que no tengan título o URL segura). */
  function resolveOfficialSources(list) {
    const src = Array.isArray(list) ? list : DEFAULT_OFFICIAL_SOURCES;
    return src.map(s => s && {
      org: String(s.org || '').trim(), title: String(s.title || '').trim(),
      description: String(s.description || '').trim(), url: safeUrl(s.url)
    }).filter(s => s && s.title && s.url);
  }

  function sectorKey(s) {
    if (!s) return null;
    if (s.id != null) return 'id:' + s.id;
    return [s.name || '', isNum(s.lat) ? s.lat.toFixed(5) : '', isNum(s.lng) ? s.lng.toFixed(5) : '', s.radius || ''].join('|');
  }

  // ---------------------------------------------------------------------------
  // Instancia con interfaz
  // ---------------------------------------------------------------------------
  function create(userOptions) {
    const o = Object.assign({}, DEFAULTS, userOptions || {});
    o.thresholds = resolveThresholds(o.thresholds); // valida desde el inicio
    const officialSources = resolveOfficialSources(o.officialSources);
    const hasDom = typeof document !== 'undefined';
    const nowFn = () => toMs(typeof o.now === 'function' ? o.now() : o.now == null ? Date.now() : o.now);

    const state = {
      status: 'no-sector', // no-sector | waiting | loading | ready | nodata | error
      sector: null, key: null, forecast: null, result: null, error: null,
      horizonHours: [24, 48, 72].indexOf(o.horizonHours) >= 0 ? o.horizonHours : 24,
      requestId: 0, destroyed: false
    };
    let ui = null, timer = null;

    // ---------------- API ----------------
    function setSector(sector) {
      if (state.destroyed) return;
      const key = sectorKey(sector);
      if (key && key === state.key && state.status !== 'error') return api;
      // Se descarta todo lo del sector anterior, incluida cualquier descarga en curso.
      state.requestId++;
      state.sector = sector ? Object.assign({}, sector) : null;
      state.key = key;
      state.forecast = null; state.result = null; state.error = null;
      state.status = sector ? 'waiting' : 'no-sector';
      update();
      return api;
    }

    function setForecast(forecast, meta) {
      if (state.destroyed) return api;
      if (!state.sector) return api;
      const forKey = meta && meta.sectorKey !== undefined ? meta.sectorKey : forecast && forecast.sectorKey;
      if (forKey !== undefined && forKey !== null && forKey !== state.key) return api; // datos de otro sector: se ignoran
      state.requestId++; // cualquier descarga pendiente queda obsoleta
      state.forecast = forecast ? Object.assign({ source: 'Open-Meteo' }, forecast) : null;
      state.error = null;
      recompute();
      return api;
    }

    function setLoading() {
      if (state.destroyed || !state.sector) return api;
      state.status = 'loading'; state.error = null; update();
      return api;
    }

    function setError(err) {
      if (state.destroyed || !state.sector) return api;
      state.forecast = null; state.result = null;
      state.error = { code: (err && err.code) || 'network', message: (err && err.message) || String(err || 'No se pudo obtener el pronóstico.') };
      state.status = 'error'; update();
      return api;
    }

    async function load() {
      if (state.destroyed) return null;
      if (!state.sector) { setSector(null); return null; }
      const id = ++state.requestId;
      const key = state.key;
      state.status = 'loading'; state.error = null; update();
      try {
        const data = await fetchForecast(state.sector, o);
        if (id !== state.requestId || key !== state.key) return null; // cambió el sector mientras se descargaba
        state.forecast = data; recompute();
        return state.result;
      } catch (e) {
        if (id !== state.requestId || key !== state.key) return null;
        setError(e);
        return null;
      }
    }

    function setHorizon(hours) {
      if ([24, 48, 72].indexOf(hours) < 0) return api;
      state.horizonHours = hours;
      if (state.forecast) recompute(); else update();
      return api;
    }

    function setThresholds(custom) {
      o.thresholds = resolveThresholds(custom);
      if (state.forecast) recompute(); else update();
      return api;
    }

    function recompute() {
      if (!state.forecast) return;
      state.result = evaluate(state.forecast, {
        now: nowFn(), horizonHours: state.horizonHours, thresholds: o.thresholds,
        peakWindowHours: o.peakWindowHours, minRainMm: o.minRainMm
      });
      state.status = state.result.status; // ready | nodata
      update();
    }

    function getState() {
      return {
        status: state.status,
        sector: state.sector ? Object.assign({}, state.sector) : null,
        horizonHours: state.horizonHours,
        thresholds: JSON.parse(JSON.stringify(o.thresholds)),
        result: state.result,
        error: state.error
      };
    }

    function destroy() {
      if (state.destroyed) return;
      state.destroyed = true; state.requestId++;
      stopTimer();
      if (ui && ui.root.parentNode) ui.root.parentNode.removeChild(ui.root);
      ui = null;
    }

    function update() {
      if (ui) render();
      syncTimer();
      if (typeof o.onChange === 'function') { try { o.onChange(getState()); } catch (e) { /* no romper la app */ } }
    }

    // ---------------- Temporizador de la cuenta regresiva ----------------
    function syncTimer() {
      const need = !!ui && o.tickMs > 0 && state.status === 'ready';
      if (need && !timer) {
        timer = setInterval(recompute, o.tickMs);
        if (timer && typeof timer.unref === 'function') timer.unref();
      } else if (!need) stopTimer();
    }
    function stopTimer() { if (timer) { clearInterval(timer); timer = null; } }

    // ---------------- Interfaz ----------------
    function el(tag, cls, text) { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; }

    function fmtTime(ms, withDay) {
      try {
        const opts = { hour: '2-digit', minute: '2-digit', hour12: false, timeZone: o.timeZone };
        if (withDay) { opts.weekday = 'short'; opts.day = 'numeric'; }
        return new Intl.DateTimeFormat('es-EC', opts).format(new Date(ms));
      } catch (e) { return new Date(ms).toLocaleString(); }
    }
    function sameLocalDay(a, b) { return fmtTime(a, true).split(' ').slice(0, 2).join(' ') === fmtTime(b, true).split(' ').slice(0, 2).join(' '); }

    function buildUI() {
      const host = typeof o.container === 'string' ? (hasDom ? document.querySelector(o.container) : null) : o.container;
      if (!hasDom || !host) return null;
      const root = el('section', 'ecew');
      root.setAttribute('aria-label', 'Alerta temprana de lluvia por sector');
      root.innerHTML = `
        <header class="ecew-head">
          <div>
            <p class="ecew-kicker">ALERTA TEMPRANA</p>
            <h2 class="ecew-title">Semáforo</h2>
          </div>
          <span class="ecew-badge" title="Umbrales de demostración">No oficial</span>
        </header>
        <div class="ecew-sector">
          <span class="ecew-sector-name" data-ref="sectorName">Sin sector seleccionado</span>
          <span class="ecew-sector-meta" data-ref="sectorMeta"></span>
        </div>
        <div class="ecew-msg" data-ref="msg" role="status" aria-live="polite"></div>
        <div class="ecew-main" data-ref="main" hidden>
          <div class="ecew-light" aria-hidden="true">
            <i data-l="verde"></i><i data-l="amarillo"></i><i data-l="naranja"></i><i data-l="rojo"></i>
          </div>
          <div class="ecew-level">
            <span class="ecew-level-kicker">Próximas 24 h</span>
            <strong class="ecew-level-name" data-ref="levelName" aria-live="polite"></strong>
            <p class="ecew-headline" data-ref="headline"></p>
          </div>
        </div>
        <ol class="ecew-scale" data-ref="scale" hidden aria-label="Qué significa cada color">
          <li data-l="verde"><b>Verde</b><span>Normal</span></li>
          <li data-l="amarillo"><b>Amarillo</b><span>Atención</span></li>
          <li data-l="naranja"><b>Naranja</b><span>Prepárate</span></li>
          <li data-l="rojo"><b>Rojo</b><span>Peligro</span></li>
        </ol>
        <div class="ecew-todo" data-ref="todo" hidden><b>¿Qué hago?</b><span data-ref="advice"></span></div>
        <div class="ecew-metrics" data-ref="metrics" hidden>
          <div class="ecew-metric"><span>Total 24 h</span><b data-ref="acc24"></b></div>
          <div class="ecew-metric"><span data-ref="accLabel">Total</span><b data-ref="acc"></b></div>
          <div class="ecew-metric"><span>Más fuerte</span><b data-ref="period"></b><small data-ref="periodMm"></small></div>
          <div class="ecew-metric ecew-metric--count"><span data-ref="countLabel">Empieza en</span><b data-ref="countdown"></b></div>
        </div>
        <section class="ecew-official" data-ref="official" aria-label="Avisos oficiales vigentes">
          <div class="ecew-official-head">
            <div>
              <h3 class="ecew-official-title">Avisos oficiales</h3>
              <p class="ecew-official-text" data-ref="officialText">Decide siempre con las autoridades.</p>
            </div>
          </div>
          <a class="ecew-911" data-ref="emergency" href="${EMERGENCY.url}"><b>${EMERGENCY.label}</b><span>${EMERGENCY.detail}</span></a>
          <details class="ecew-official-more" data-sheet>
            <summary>Ver avisos oficiales</summary>
            <ul class="ecew-official-list" data-ref="officialList"></ul>
          </details>
        </section>
        <details class="ecew-more" data-ref="more" data-sheet hidden>
        <summary>Más detalles</summary>
        <div class="ecew-horizon" data-ref="horizonWrap" hidden>
          <span>Ver:</span>
          <div class="ecew-seg" role="group" aria-label="Horizonte del pronóstico">
            <button type="button" data-h="24">1 día</button><button type="button" data-h="48">2 días</button><button type="button" data-h="72">3 días</button>
          </div>
        </div>
        <figure class="ecew-chartbox" data-ref="chartBox" hidden>
          <figcaption>¿A qué hora lloverá más? <small>Barra más alta = más lluvia</small></figcaption>
          <div class="ecew-chart" data-ref="chart" aria-hidden="true"></div>
          <div class="ecew-axis" data-ref="axis" aria-hidden="true"></div>
        </figure>
        <ul class="ecew-days" data-ref="days" hidden></ul>
        <ul class="ecew-warnings" data-ref="warnings" hidden></ul>
        <div class="ecew-details" data-ref="details" hidden>
          <h4 class="ecew-details-title">¿Por qué este color?</h4>
          <ul class="ecew-reasons" data-ref="reasons"></ul>
          <p class="ecew-mm-note">1 mm de lluvia = 1 litro de agua por cada metro cuadrado.</p>
          <details class="ecew-tech">
            <summary>Datos técnicos</summary>
            <ul class="ecew-reasons ecew-tech-reasons" data-ref="techReasons"></ul>
            <table class="ecew-thresholds" data-ref="thTable"></table>
            <p class="ecew-source" data-ref="source"></p>
            <div class="ecew-table-wrap"><table class="ecew-hours" data-ref="hoursTable"></table></div>
          </details>
        </div>
        </details>
        <p class="ecew-disclaimer"><b>No es una alerta oficial.</b> Muestra lluvia pronosticada (mm), no inundación.</p>`;
      host.appendChild(root);
      const refs = { root };
      root.querySelectorAll('[data-ref]').forEach(n => { refs[n.getAttribute('data-ref')] = n; });
      // Enlaces oficiales: se crean una sola vez y son visibles en todos los estados.
      officialSources.forEach(s => {
        const li = el('li', 'ecew-official-item');
        const a = el('a', 'ecew-official-link');
        a.href = s.url; a.target = '_blank'; a.rel = 'noopener noreferrer';
        if (s.org) a.appendChild(el('span', 'ecew-official-org', s.org));
        a.appendChild(el('b', null, s.title));
        if (s.description) a.appendChild(el('small', null, s.description));
        a.setAttribute('aria-label', (s.org ? s.org + ': ' : '') + s.title + ' (se abre en una pestaña nueva)');
        li.appendChild(a);
        refs.officialList.appendChild(li);
      });
      refs.official.hidden = !officialSources.length && !o.showEmergency;
      refs.emergency.hidden = !o.showEmergency;
      refs.lights = root.querySelectorAll('.ecew-light i');
      refs.hButtons = root.querySelectorAll('.ecew-seg button');
      refs.hButtons.forEach(b => b.addEventListener('click', () => setHorizon(Number(b.getAttribute('data-h')))));
      root.addEventListener('click', e => {
        const b = e.target.closest && e.target.closest('[data-action="retry"]');
        if (!b) return;
        if (typeof o.onRetry === 'function') o.onRetry(getState().sector); else load();
      });
      return refs;
    }

    function render() {
      const r = state.result, s = state.sector;
      ui.root.dataset.status = state.status;
      ui.root.dataset.level = state.status === 'ready' ? r.level : '';
      const urgent = state.status === 'ready' && (r.level === 'naranja' || r.level === 'rojo');
      ui.officialText.textContent = urgent
        ? 'Revisa si hay una alerta oficial.'
        : state.status === 'error' || state.status === 'nodata'
          ? 'Los avisos oficiales siguen aquí.'
          : 'Decide siempre con las autoridades.';

      ui.sectorName.textContent = s ? (s.name || 'Sector seleccionado') : 'Sin sector seleccionado';
      ui.sectorMeta.textContent = s
        ? [isNum(s.lat) && isNum(s.lng) ? s.lat.toFixed(4) + ', ' + s.lng.toFixed(4) : null, s.radius ? 'radio ' + s.radius + ' m' : null].filter(Boolean).join(' · ')
        : '';

      // Mensajes de estado
      ui.msg.replaceChildren();
      ui.msg.className = 'ecew-msg';
      const msg = {
        'no-sector': 'Selecciona un sector en el mapa para ver su semáforo de lluvia.',
        waiting: 'Sector seleccionado. Esperando el pronóstico de lluvia…',
        loading: 'Cargando el pronóstico horario de lluvia…',
        nodata: 'El pronóstico no trae valores de lluvia para las próximas 24 h en este sector. El semáforo no se puede calcular.',
        error: (state.error ? state.error.message + ' ' : '') + 'El semáforo no se puede calcular sin pronóstico; los demás controles siguen funcionando.'
      }[state.status];
      if (msg) {
        ui.msg.textContent = msg;
        ui.msg.classList.add('ecew-msg--' + state.status);
        if (state.status === 'error') {
          const btn = el('button', 'ecew-btn', 'Reintentar');
          btn.type = 'button'; btn.setAttribute('data-action', 'retry');
          ui.msg.appendChild(btn);
        }
      }
      ui.msg.hidden = !msg;

      const ready = state.status === 'ready';
      ['main', 'scale', 'todo', 'metrics', 'more', 'horizonWrap', 'chartBox', 'details'].forEach(k => { ui[k].hidden = !ready; });
      if (!ready) { ui.days.hidden = true; ui.warnings.hidden = true; return; }

      // Semáforo + frase simple + escala de colores + qué hacer
      const info = LEVEL_INFO[r.level];
      const hourText = ms => (sameLocalDay(ms, r.now) ? '' : 'mañana ') + fmtTime(ms, false);
      ui.lights.forEach(i => i.classList.toggle('on', i.getAttribute('data-l') === r.level));
      ui.levelName.textContent = info.label + ' · ' + info.title;
      ui.headline.textContent = buildHeadline(r, hourText);
      ui.scale.querySelectorAll('li').forEach(li => {
        const on = li.getAttribute('data-l') === r.level;
        li.classList.toggle('on', on);
        if (on) li.setAttribute('aria-current', 'true'); else li.removeAttribute('aria-current');
      });
      ui.advice.textContent = info.advice;

      // Métricas
      ui.acc24.textContent = round1(r.accumulated24h) + ' mm';
      ui.accLabel.textContent = 'Total ' + r.horizonHours + ' h';
      ui.acc.textContent = round1(r.accumulated) + ' mm';
      ui.acc.parentNode.hidden = r.horizonHours === 24; // sería igual al acumulado de 24 h
      if (r.period) {
        ui.period.textContent = hourText(r.period.start) + ' a ' + fmtTime(r.period.end, false);
        ui.periodMm.textContent = round1(r.period.mm) + ' mm en ' + Math.round((r.period.end - r.period.start) / HOUR) + ' h';
        ui.countLabel.textContent = r.periodStatus === 'ongoing' ? 'Estado' : 'Empieza en';
        ui.countdown.textContent = r.periodStatus === 'ongoing' ? 'Lloviendo ahora' : formatCountdown(r.countdownMs);
      } else {
        ui.period.textContent = 'Sin lluvia relevante';
        ui.periodMm.textContent = 'Menos de ' + o.minRainMm + ' mm por periodo';
        ui.countLabel.textContent = 'Empieza en';
        ui.countdown.textContent = '—';
      }

      // Horizonte
      ui.hButtons.forEach(b => {
        const h = Number(b.getAttribute('data-h'));
        b.setAttribute('aria-pressed', String(h === r.horizonHours));
        b.disabled = r.availableHours < h - 23; // al menos 1 h dentro de ese día
        b.title = b.disabled ? 'No hay datos suficientes para ' + h + ' h' : '';
      });

      // Gráfico de barras horario
      ui.chart.replaceChildren();
      const top = Math.max(r.thresholds.peakHourly.amarillo, ...r.hours.map(p => p.mm || 0));
      r.hours.forEach(p => {
        const bar = el('span', 'ecew-bar' + (p.mm === null ? ' ecew-bar--missing' : ' ecew-bar--' + levelFor(p.mm, r.thresholds.peakHourly)));
        bar.style.height = (p.mm === null ? 100 : Math.max(2, (p.mm / top) * 100)) + '%';
        bar.title = fmtTime(p.t, true) + ' · ' + (p.mm === null ? 'sin dato' : round1(p.mm) + ' mm');
        if (r.period && p.t >= r.period.start && p.t < r.period.end) bar.classList.add('ecew-bar--peak');
        ui.chart.appendChild(bar);
      });
      // Línea de referencia: desde aquí una hora ya cuenta como «atención» (amarillo)
      const ref = el('span', 'ecew-refline');
      ref.style.bottom = Math.min(100, (r.thresholds.peakHourly.amarillo / top) * 100) + '%';
      ref.appendChild(el('small', null, 'desde aquí: atención'));
      ref.title = 'Desde ' + r.thresholds.peakHourly.amarillo + ' mm en una hora';
      ui.chart.appendChild(ref);
      // Eje de horas: «Ahora» y una etiqueta cada 3 h (cada 6 h en 48/72 h)
      ui.axis.replaceChildren();
      const step = r.hours.length > 30 ? 6 : 3;
      r.hours.forEach((p, i) => ui.axis.appendChild(el('span', null, i === 0 ? 'Ahora' : i % step === 0 ? fmtTime(p.t, false).slice(0, 2) + 'h' : '')));

      // Desglose por día
      ui.days.replaceChildren();
      ui.days.hidden = r.days.length < 2;
      r.days.forEach(d => {
        const li = el('li', 'ecew-day' + (d.level ? ' ecew-day--' + d.level : ' ecew-day--none'));
        li.appendChild(el('b', null, ['Día 1 (próximas 24 h)', 'Día 2', 'Día 3'][d.index] || 'Día ' + (d.index + 1)));
        li.appendChild(el('span', null, d.level ? LEVEL_INFO[d.level].label + ' · ' + round1(d.accumulated) + ' mm' : 'Sin datos'));
        ui.days.appendChild(li);
      });

      // Advertencias de datos
      ui.warnings.replaceChildren();
      r.warnings.forEach(w => ui.warnings.appendChild(el('li', null, w)));
      ui.warnings.hidden = !r.warnings.length;

      // Explicación y valores usados
      ui.reasons.replaceChildren();
      plainReasons(r, hourText).forEach(t => ui.reasons.appendChild(el('li', null, t)));
      ui.techReasons.replaceChildren();
      r.reasons.forEach(t => ui.techReasons.appendChild(el('li', null, t)));
      const th = r.thresholds;
      ui.thTable.innerHTML = '<caption>Umbrales de demostración (se compara con ≥)</caption>' +
        '<thead><tr><th>Criterio</th><th>Amarillo</th><th>Naranja</th><th>Rojo</th></tr></thead>';
      const tb = el('tbody');
      [['Acumulado 24 h (mm)', th.accumulated24h], ['Hora más lluviosa (mm/h)', th.peakHourly]].forEach(([name, t]) => {
        const tr = el('tr'); tr.appendChild(el('td', null, name));
        ['amarillo', 'naranja', 'rojo'].forEach(k => tr.appendChild(el('td', null, String(t[k]))));
        tb.appendChild(tr);
      });
      ui.thTable.appendChild(tb);
      const f = state.forecast || {};
      ui.source.textContent = 'Fuente: ' + (f.source || 'pronóstico entregado por la app') +
        (f.fetchedAt ? ' · descargado ' + fmtTime(f.fetchedAt, true) : '') +
        ' · hora más lluviosa en 24 h: ' + fmtTime(r.peakHour.t, true) + ' (' + round1(r.peakHour.mm) + ' mm).' +
        ' La resolución del modelo meteorológico es de varios km: sectores cercanos pueden compartir el mismo pronóstico.';
      ui.hoursTable.innerHTML = '<thead><tr><th>Hora</th><th>Lluvia (mm)</th><th>Nivel por intensidad</th></tr></thead>';
      const hb = el('tbody');
      r.hours.forEach(p => {
        const tr = el('tr');
        tr.appendChild(el('td', null, fmtTime(p.t, true)));
        tr.appendChild(el('td', null, p.mm === null ? 'sin dato' : String(round1(p.mm))));
        tr.appendChild(el('td', null, p.mm === null ? '—' : LEVEL_INFO[levelFor(p.mm, th.peakHourly)].label));
        hb.appendChild(tr);
      });
      ui.hoursTable.appendChild(hb);
    }

    const api = {
      setSector, setForecast, setLoading, setError, load, setHorizon, setThresholds,
      refresh: () => { if (state.forecast) recompute(); return api; },
      getState, destroy,
      getOfficialSources: () => officialSources.map(s => Object.assign({}, s)),
      get element() { return ui ? ui.root : null; }
    };

    ui = buildUI();
    update();
    return api;
  }

  return {
    version: VERSION,
    LEVELS: LEVELS.slice(),
    DEFAULT_THRESHOLDS: JSON.parse(JSON.stringify(DEFAULT_THRESHOLDS)),
    DEFAULT_OFFICIAL_SOURCES: JSON.parse(JSON.stringify(DEFAULT_OFFICIAL_SOURCES)),
    EMERGENCY: Object.assign({}, EMERGENCY),
    resolveOfficialSources, safeUrl,
    create,
    mount: (container, options) => create(Object.assign({}, options, { container })),
    // Utilidades puras
    evaluate, classify, resolveThresholds, normalizeSeries, parseTime, formatCountdown, buildHeadline, plainReasons,
    buildForecastUrl, fetchForecast, sectorKey
  };
});
