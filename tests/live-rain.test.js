const test = require('node:test');
const assert = require('node:assert/strict');
const LR = require('../src/live-rain.js');

const LOCS = [
  { id: 'a', name: 'Ciudad', lat: -0.2537, lng: -79.1763 },
  { id: 'b', name: 'Alluriquín', lat: -0.3205, lng: -78.9947 },
  { id: 'c', name: 'Valle Hermoso', lat: -0.0873, lng: -79.2794 }
];
const cur = (precipitation, weather_code = 0, interval = 900) => ({ current: { time: 1796931000, interval, precipitation, weather_code } });

test('intensidad por mm/h: límites de la escala', () => {
  assert.equal(LR.classifyIntensity(0).key, 'none');
  assert.equal(LR.classifyIntensity(0.09).key, 'none');
  assert.equal(LR.classifyIntensity(0.1).key, 'light');
  assert.equal(LR.classifyIntensity(2.5).key, 'moderate');
  assert.equal(LR.classifyIntensity(7.6).key, 'heavy');
  assert.equal(LR.classifyIntensity(50).key, 'violent');
  assert.equal(LR.classifyIntensity(NaN).key, 'none');
});

test('URL: una sola consulta para todas las localidades con lluvia actual', () => {
  const url = LR.buildUrl(LOCS);
  assert.match(url, /latitude=-0\.2537,-0\.3205,-0\.0873/);
  assert.match(url, /longitude=-79\.1763,-78\.9947,-79\.2794/);
  assert.match(url, /current=precipitation/);
  assert.throws(() => LR.buildUrl([]), /No hay localidades/);
});

test('parseResponse: 15 min → mm/h, códigos WMO y datos faltantes', () => {
  const list = LR.parseResponse([cur(0.28, 55), cur(0), { current: {} }], LOCS);
  assert.equal(list[0].raining, true);
  assert.equal(Math.round(list[0].mmh * 100) / 100, 1.12); // 0,28 mm en 15 min ≈ 1,12 mm/h
  assert.equal(list[0].label, 'Lluvia ligera · llovizna');
  // el nombre sale de los mm, no del código: código 82 («violentos») con 10 mm/h es «fuerte»
  assert.equal(LR.parseResponse(cur(2.5, 82), [LOCS[0]])[0].label, 'Lluvia fuerte · chubascos');
  assert.equal(list[0].intensity.key, 'light');
  assert.equal(list[0].time, 1796931000 * 1000);
  assert.equal(list[1].raining, false);
  assert.equal(list[1].label, 'Sin lluvia');
  assert.equal(list[2].status, 'missing');
  // un solo punto: Open-Meteo devuelve un objeto, no un arreglo
  assert.equal(LR.parseResponse(cur(1), [LOCS[0]])[0].intensity.key, 'moderate'); // 1 mm/15 min = 4 mm/h
  assert.equal(LR.parseResponse(cur(3), [LOCS[0]])[0].intensity.key, 'heavy');    // 3 mm/15 min = 12 mm/h
});

test('summarize: cuenta dónde llueve y ordena por intensidad', () => {
  const s = LR.summarize(LR.parseResponse([cur(0.5, 61), cur(3, 81), cur(0)], LOCS));
  assert.equal(s.rainingCount, 2);
  assert.equal(s.withData, 3);
  assert.equal(s.wettest.name, 'Alluriquín');
  assert.deepEqual(s.raining.map(x => x.id), ['b', 'a']);
});

test('instancia: carga, errores de red y descarte de respuestas viejas', async () => {
  const ok = LR.create({ locations: LOCS, fetchImpl: async () => ({ ok: true, json: async () => [cur(1, 61), cur(0), cur(0)] }) });
  const s = await ok.load();
  assert.equal(ok.getState().status, 'ready');
  assert.equal(s.rainingCount, 1);

  const off = LR.create({ locations: LOCS, fetchImpl: () => Promise.reject(new TypeError('Failed to fetch')) });
  await off.load();
  assert.equal(off.getState().status, 'error');
  assert.match(off.getState().error.message, /No se pudo conectar/);

  const http = LR.create({ locations: LOCS, fetchImpl: async () => ({ ok: false, status: 429 }) });
  await http.load();
  assert.match(http.getState().error.message, /HTTP 429/);

  let release;
  let n = 0;
  const racy = LR.create({ locations: LOCS, fetchImpl: () => (++n === 1
    ? new Promise(r => { release = r; })
    : Promise.resolve({ ok: true, json: async () => [cur(0), cur(0), cur(0)] })) });
  const first = racy.load();
  await racy.load();
  release({ ok: true, json: async () => [cur(9, 65), cur(9, 65), cur(9, 65)] });
  assert.equal(await first, null);
  assert.equal(racy.getState().summary.rainingCount, 0, 'la respuesta vieja no pisa a la nueva');
});

test('localidades por defecto: cantón Santo Domingo con coordenadas válidas', () => {
  assert.ok(LR.DEFAULT_LOCATIONS.length >= 10);
  LR.DEFAULT_LOCATIONS.forEach(l => {
    assert.ok(l.lat > -0.8 && l.lat < 0.1, l.name);
    assert.ok(l.lng > -79.5 && l.lng < -78.9, l.name);
  });
});

test('«Ver todos» no estira el mapa: mapa con alto fijo y lista con desplazamiento interno', () => {
  const css = require('node:fs').readFileSync(require('node:path').join(__dirname, '..', 'src', 'live-rain.css'), 'utf8');
  assert.match(css, /\.eclr-map \{ height: 300px/, 'mapa con alto fijo');
  assert.match(css, /\.eclr-list \{[^}]*max-height: 300px;[^}]*overflow: auto/, 'la lista se desplaza por dentro');
  assert.doesNotMatch(css, /\.eclr-list \{ max-height: none/, 'sin alto ilimitado');
  assert.match(css, /\.eclr-body \{[^}]*align-items: start/, 'el mapa no se estira con la lista');
});

test('elegir un lugar de la lista: se selecciona, y al tocarlo otra vez se vuelve a ver todo', async () => {
  const lr = LR.create({ locations: LOCS, fetchImpl: async () => ({ ok: true, json: async () => [cur(1, 61), cur(0), cur(0)] }) });
  await lr.load();
  assert.equal(lr.getSelected(), null);
  assert.equal(lr.select('b'), true);
  assert.equal(lr.getSelected(), 'b');
  assert.equal(lr.select('c'), true, 'cambiar a otro lugar');
  assert.equal(lr.getSelected(), 'c');
  lr.select('c');
  assert.equal(lr.getSelected(), null, 'tocar el mismo lugar otra vez vuelve a todo el cantón');
  lr.select('a'); lr.clearSelection();
  assert.equal(lr.getSelected(), null, '«Ver todo»');
  assert.equal(lr.select('no-existe'), false);
});
