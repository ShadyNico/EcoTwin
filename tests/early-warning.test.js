const test = require('node:test');
const assert = require('node:assert/strict');
const EW = require('../src/early-warning.js');

const HOUR = 3600 * 1000;
// 10 dic 2026, 10:00 en Ecuador (UTC-5) = 15:00 UTC
const NOW = Date.UTC(2026, 11, 10, 15, 0);

/** Serie horaria estilo Open-Meteo con timeformat=unixtime, empezando en `startMs`. */
function series(values, startMs = NOW) {
  return { time: values.map((_, i) => (startMs + i * HOUR) / 1000), precipitation: values, utcOffsetSeconds: -18000 };
}
const zeros = n => new Array(n).fill(0);
const evalAt = (values, opts = {}) => EW.evaluate(series(values), Object.assign({ now: NOW }, opts));

// ---------------------------------------------------------------------------
// Colores y límites (umbrales de demostración: acumulado 20/40/70 mm, hora 5/10/20 mm)
// ---------------------------------------------------------------------------
test('semáforo: límites del acumulado 24 h para los cuatro colores', () => {
  // 24 horas con 4 mm cada una para mantener la hora más lluviosa < 5 mm (verde por intensidad)
  const spread = total => { const v = zeros(72); for (let i = 0; i < 24; i++) v[i] = total / 24; return v; };
  assert.equal(evalAt(spread(19.2)).level, 'verde');
  assert.equal(evalAt(spread(20.4)).level, 'amarillo');
  assert.equal(evalAt(spread(39.6)).level, 'amarillo');
  assert.equal(evalAt(spread(40.8)).level, 'naranja');
  assert.equal(evalAt(spread(69.6)).byAccumulated, 'naranja');
  // 70 mm repartidos da ~2.9 mm/h: el color rojo viene solo del acumulado
  const r = evalAt(spread(72));
  assert.equal(r.level, 'rojo');
  assert.equal(r.byAccumulated, 'rojo');
  assert.equal(r.byPeak, 'verde');
});

test('semáforo: límites exactos (>=) con classify', () => {
  const th = EW.resolveThresholds();
  assert.equal(EW.classify(19.99, 0, th).level, 'verde');
  assert.equal(EW.classify(20, 0, th).level, 'amarillo');
  assert.equal(EW.classify(40, 0, th).level, 'naranja');
  assert.equal(EW.classify(70, 0, th).level, 'rojo');
  assert.equal(EW.classify(0, 4.99, th).level, 'verde');
  assert.equal(EW.classify(0, 5, th).level, 'amarillo');
  assert.equal(EW.classify(0, 10, th).level, 'naranja');
  assert.equal(EW.classify(0, 20, th).level, 'rojo');
});

test('semáforo: se usa el color más alto entre acumulado e intensidad', () => {
  const v = zeros(48); v[5] = 12; // 12 mm en una sola hora: acumulado amarillo? no: 12 < 20 → verde; hora → naranja
  const r = evalAt(v);
  assert.equal(r.byAccumulated, 'verde');
  assert.equal(r.byPeak, 'naranja');
  assert.equal(r.level, 'naranja');
  assert.match(r.reasons.join(' '), /Hora más lluviosa: 12 mm ≥ umbral naranja/);
});

test('semáforo: el color solo mira las próximas 24 h aunque el horizonte sea 72 h', () => {
  const v = zeros(72); v[30] = 25; // tormenta pasado mañana
  const r = evalAt(v, { horizonHours: 72 });
  assert.equal(r.level, 'verde');
  assert.equal(r.horizonHours, 72);
  assert.equal(r.days.length, 3);
  assert.equal(r.days[1].level, 'rojo');
  assert.equal(r.accumulated, 25);
  assert.equal(r.accumulated24h, 0);
});

test('umbrales configurables y validados', () => {
  const v = zeros(24); v[0] = 3;
  assert.equal(evalAt(v).level, 'verde');
  assert.equal(evalAt(v, { thresholds: { peakHourly: { amarillo: 2, naranja: 6, rojo: 9 } } }).level, 'amarillo');
  // parcial: solo se cambia un valor y el resto mantiene el de demostración
  const th = EW.resolveThresholds({ accumulated24h: { rojo: 100 } });
  assert.deepEqual(th.accumulated24h, { amarillo: 20, naranja: 40, rojo: 100 });
  assert.throws(() => EW.resolveThresholds({ peakHourly: { amarillo: 15, naranja: 10 } }), /amarillo ≤ naranja ≤ rojo/);
  assert.throws(() => EW.resolveThresholds({ accumulated24h: { naranja: -1 } }), /Umbral inválido/);
});

// ---------------------------------------------------------------------------
// Acumulación, periodo de mayor lluvia y cuenta regresiva
// ---------------------------------------------------------------------------
test('acumulación: suma solo desde la hora actual y dentro del horizonte', () => {
  const past = series([50, 50, 1, 2, 3], NOW - 2 * HOUR); // dos horas pasadas con 50 mm no cuentan
  const r = EW.evaluate(past, { now: NOW + 30 * 60 * 1000 }); // 10:30: la hora 10:00 sigue vigente
  assert.equal(r.accumulated24h, 6);
  const v = zeros(72); v[23] = 4; v[24] = 9; // la hora 24 ya cae fuera de las próximas 24 h
  assert.equal(evalAt(v).accumulated24h, 4);
  assert.equal(evalAt(v, { horizonHours: 48 }).accumulated, 13);
  // A las 10:07 la ventana sigue siendo 10:00–09:59 del día siguiente: exactamente 24 horas
  const mid = evalAt(v, { now: NOW + 7 * 60 * 1000 });
  assert.equal(mid.hours.length, 24);
  assert.equal(mid.accumulated24h, 4);
});

test('periodo de mayor lluvia (3 h) y cuenta regresiva', () => {
  const v = zeros(48); v[6] = 2; v[7] = 8; v[8] = 3; v[12] = 5;
  const r = evalAt(v);
  assert.equal(r.period.start, NOW + 6 * HOUR);
  assert.equal(r.period.end, NOW + 9 * HOUR);
  assert.equal(r.period.mm, 13);
  assert.equal(r.countdownMs, 6 * HOUR);
  assert.equal(r.periodStatus, 'upcoming');
  // 25 minutos después, faltan 5 h 35 min
  const later = evalAt(v, { now: NOW + 25 * 60 * 1000 });
  assert.equal(EW.formatCountdown(later.countdownMs), '5 h 35 min');
});

test('cuenta regresiva: en curso, sin lluvia y formatos', () => {
  const v = zeros(24); v[0] = 6; v[1] = 6;
  const r = evalAt(v, { now: NOW + 20 * 60 * 1000 });
  assert.equal(r.periodStatus, 'ongoing');
  assert.equal(r.countdownMs, 0);
  const dry = evalAt(zeros(24));
  assert.equal(dry.period, null);
  assert.equal(dry.countdownMs, null);
  assert.equal(dry.level, 'verde');
  assert.equal(EW.formatCountdown(0), 'en curso');
  assert.equal(EW.formatCountdown(59 * 1000), '1 min');
  assert.equal(EW.formatCountdown(45 * 60 * 1000), '45 min');
  assert.equal(EW.formatCountdown(2 * HOUR), '2 h');
  assert.equal(EW.formatCountdown(26 * HOUR + 5 * 60 * 1000), '1 d 2 h');
});

// ---------------------------------------------------------------------------
// Datos faltantes y formatos de hora
// ---------------------------------------------------------------------------
test('datos faltantes: avisos, sin datos y horizonte limitado', () => {
  const v = zeros(24); v[3] = null; v[4] = null;
  const r = evalAt(v);
  assert.equal(r.missing24, 2);
  assert.match(r.warnings.join(' '), /Faltan 2 valor/);
  assert.equal(evalAt([null, null, null]).status, 'nodata');
  assert.equal(EW.evaluate({ time: [], precipitation: [] }, { now: NOW }).status, 'nodata');
  const short = evalAt(zeros(10), { horizonHours: 72 });
  assert.equal(short.horizonHours, 24);
  assert.match(short.warnings.join(' '), /Solo hay 10 h/);
  assert.match(short.warnings.join(' '), /no se puede mostrar 72 h/);
});

test('horas de Open-Meteo: unixtime, ISO local con desfase e ISO con zona', () => {
  assert.equal(EW.parseTime(NOW / 1000), NOW);
  assert.equal(EW.parseTime('2026-12-10T10:00', -18000), NOW); // 10:00 en Ecuador
  assert.equal(EW.parseTime('2026-12-10T15:00Z'), NOW);
  const s = EW.normalizeSeries({ time: ['2026-12-10T10:00', '2026-12-10T11:00', '2026-12-10T10:00'], precipitation: [1, 'x', 3], utc_offset_seconds: -18000 });
  assert.deepEqual(s, [{ t: NOW, mm: 1 }, { t: NOW + HOUR, mm: null }]);
});

// ---------------------------------------------------------------------------
// Instancia: cambio de sector, red y API sin variables globales
// ---------------------------------------------------------------------------
const SECTOR_A = { id: 'a', name: 'Centro', lat: -0.2537, lng: -79.1763, radius: 500 };
const SECTOR_B = { id: 'b', name: 'Bombolí', lat: -0.2450, lng: -79.1900, radius: 250 };
const okResponse = values => ({ ok: true, status: 200, json: async () => ({ utc_offset_seconds: -18000, hourly: { time: series(values).time, precipitation: values } }) });

test('instancia: sin sector, luego datos del sector', () => {
  const ew = EW.create({ now: () => NOW });
  assert.equal(ew.getState().status, 'no-sector');
  ew.setForecast(series(zeros(24))); // sin sector se ignora
  assert.equal(ew.getState().result, null);
  ew.setSector(SECTOR_A);
  assert.equal(ew.getState().status, 'waiting');
  const v = zeros(24); v[2] = 25;
  ew.setForecast(series(v));
  assert.equal(ew.getState().status, 'ready');
  assert.equal(ew.getState().result.level, 'rojo');
});

test('instancia: al cambiar de sector no quedan datos del anterior', () => {
  const ew = EW.create({ now: () => NOW });
  ew.setSector(SECTOR_A);
  const v = zeros(24); v[2] = 25;
  ew.setForecast(series(v));
  ew.setSector(SECTOR_B);
  const st = ew.getState();
  assert.equal(st.status, 'waiting');
  assert.equal(st.result, null);
  assert.equal(st.sector.name, 'Bombolí');
  // datos etiquetados para el sector A llegan tarde: se ignoran
  ew.setForecast(series(v), { sectorKey: EW.sectorKey(SECTOR_A) });
  assert.equal(ew.getState().result, null);
});

test('instancia: una descarga lenta del sector anterior no pisa al nuevo', async () => {
  let release;
  const slow = new Promise(r => { release = r; });
  const calls = [];
  const fetchImpl = url => { calls.push(url); return calls.length === 1 ? slow : Promise.resolve(okResponse(zeros(72))); };
  const ew = EW.create({ now: () => NOW, fetchImpl });
  ew.setSector(SECTOR_A);
  const first = ew.load();
  assert.equal(ew.getState().status, 'loading');
  ew.setSector(SECTOR_B);
  await ew.load();
  const v = zeros(72); v[1] = 30;
  release(okResponse(v)); // llega la respuesta vieja del sector A (roja)
  assert.equal(await first, null);
  const st = ew.getState();
  assert.equal(st.sector.id, 'b');
  assert.equal(st.result.level, 'verde');
  assert.match(calls[0], /latitude=-0\.2537&longitude=-79\.1763/);
  assert.match(calls[1], /latitude=-0\.2450&longitude=-79\.1900/);
  assert.match(calls[1], /forecast_days=3/);
  assert.match(calls[1], /timeformat=unixtime/);
});

test('instancia: errores de red y HTTP muestran mensaje claro', async () => {
  const offline = EW.create({ now: () => NOW, fetchImpl: () => Promise.reject(new TypeError('Failed to fetch')) });
  offline.setSector(SECTOR_A);
  assert.equal(await offline.load(), null);
  assert.equal(offline.getState().status, 'error');
  assert.equal(offline.getState().error.code, 'network');
  assert.match(offline.getState().error.message, /No se pudo conectar/);

  const http = EW.create({ now: () => NOW, fetchImpl: async () => ({ ok: false, status: 503 }) });
  http.setSector(SECTOR_A);
  await http.load();
  assert.match(http.getState().error.message, /HTTP 503/);

  const bad = EW.create({ now: () => NOW, fetchImpl: async () => ({ ok: true, json: async () => ({ hourly: {} }) }) });
  bad.setSector(SECTOR_A);
  await bad.load();
  assert.equal(bad.getState().error.code, 'format');
});

test('instancia: cambio de horizonte y de umbrales recalcula', () => {
  const ew = EW.create({ now: () => NOW });
  ew.setSector(SECTOR_A);
  const v = zeros(72); v[3] = 6; v[40] = 9;
  ew.setForecast(series(v));
  assert.equal(ew.getState().result.horizonHours, 24);
  assert.equal(ew.getState().result.level, 'amarillo');
  ew.setHorizon(72);
  assert.equal(ew.getState().result.accumulated, 15);
  ew.setThresholds({ peakHourly: { amarillo: 7, naranja: 8, rojo: 9 } });
  assert.equal(ew.getState().result.level, 'verde');
  assert.equal(ew.setHorizon(36).getState().horizonHours, 72); // valor no permitido: se ignora
});

// ---------------------------------------------------------------------------
// Avisos oficiales (opción A): solo enlaces seguros a SNGR, INAMHI y municipio
// ---------------------------------------------------------------------------
test('avisos oficiales: fuentes por defecto de SNGR, INAMHI y municipio con https', () => {
  const src = EW.DEFAULT_OFFICIAL_SOURCES;
  const orgs = new Set(src.map(s => s.org));
  assert.ok(orgs.has('SNGR') && orgs.has('INAMHI') && orgs.has('GAD Santo Domingo'));
  src.forEach(s => assert.match(s.url, /^https:\/\/[a-z.]+\.gob\.ec\//));
  assert.equal(EW.EMERGENCY.url, 'tel:911');
  assert.equal(EW.create({}).getOfficialSources().length, src.length);
});

test('avisos oficiales: solo se aceptan enlaces https o tel', () => {
  assert.equal(EW.safeUrl('https://alertasecuador.gob.ec/'), 'https://alertasecuador.gob.ec/');
  assert.equal(EW.safeUrl('tel:911'), 'tel:911');
  assert.equal(EW.safeUrl('javascript:alert(1)'), null);
  assert.equal(EW.safeUrl('http://inseguro.example/'), null);
  assert.equal(EW.safeUrl('data:text/html,hola'), null);
  assert.equal(EW.safeUrl(42), null);
  const list = EW.resolveOfficialSources([
    { org: 'X', title: 'Válido', url: 'https://ejemplo.gob.ec/avisos' },
    { org: 'X', title: 'Malicioso', url: 'javascript:alert(1)' },
    { org: 'X', title: '', url: 'https://sin-titulo.gob.ec/' },
    null
  ]);
  assert.deepEqual(list.map(s => s.title), ['Válido']);
  const custom = EW.create({ officialSources: [{ org: 'COE', title: 'COE cantonal', url: 'https://coe.example.gob.ec/' }] });
  assert.deepEqual(custom.getOfficialSources().map(s => s.org), ['COE']);
});

test('frase simple: traduce el resultado sin cambiar la lógica', () => {
  const fmt = ms => new Date(ms - 5 * HOUR).toISOString().slice(11, 16); // hora de Ecuador
  const v = zeros(24); v[3] = 2; v[4] = 6; v[5] = 1;
  const r = evalAt(v);
  assert.equal(EW.buildHeadline(r, fmt), 'Lluvia moderada a las 13:00 (en 3 h).');
  const now = zeros(24); now[0] = 12;
  assert.match(EW.buildHeadline(evalAt(now, { now: NOW + 10 * 60 * 1000 }), fmt), /^Lluvia fuerte ahora, hasta las 13:00\.$/);
  assert.equal(EW.buildHeadline(evalAt(zeros(24)), fmt), 'Sin lluvia prevista.');
  const drizzle = zeros(24); drizzle[2] = 0.1;
  assert.match(EW.buildHeadline(evalAt(drizzle), fmt), /^Sin lluvia importante \(0\.1 mm\)\.$/);
  assert.equal(EW.buildHeadline({ status: 'nodata' }), '');
});

test('API exportable sin depender de variables globales', () => {
  assert.equal(typeof EW.create, 'function');
  assert.equal(typeof EW.mount, 'function');
  assert.equal(typeof globalThis.EcoTwinEarlyWarning, 'undefined');
  assert.deepEqual(EW.LEVELS, ['verde', 'amarillo', 'naranja', 'rojo']);
});

test('«¿Por qué este color?» en palabras simples (sin «umbral» ni «≥»)', () => {
  const fmt = ms => new Date(ms - 5 * HOUR).toISOString().slice(11, 16); // hora de Ecuador
  const calm = zeros(24); calm[8] = 2.3; calm[9] = 2; calm[10] = 1.5;
  const r = evalAt(calm);
  const text = EW.plainReasons(r, fmt);
  assert.equal(text[0], 'En las próximas 24 horas caerían unos 5.8 mm: poca lluvia.');
  assert.equal(text[1], 'La hora con más lluvia (18:00) traería 2.3 mm: lluvia débil.');
  assert.equal(text[2], 'Por eso el semáforo está en verde: no se espera lluvia fuerte.');
  assert.equal(text[3], 'El amarillo empieza con 20 mm en un día o 5 mm en una sola hora.');
  const storm = zeros(24); storm[2] = 25;
  const red = EW.plainReasons(evalAt(storm), fmt);
  assert.match(red[1], /lluvia muy fuerte/);
  assert.equal(red[2], 'Por eso el semáforo está en rojo.');
  assert.equal(EW.plainReasons(evalAt(zeros(24)), fmt)[1], 'No se espera ninguna hora con lluvia.');
  [...text, ...red].forEach(t => assert.doesNotMatch(t, /umbral|≥|criterio/i));
  assert.deepEqual(EW.plainReasons({ status: 'nodata' }), []);
});
