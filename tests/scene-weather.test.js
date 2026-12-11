const test = require('node:test');
const assert = require('node:assert/strict');
const SW = require('../src/scene-weather.js');
const { lat, lng } = SW.SANTO_DOMINGO;
const at = iso => SW.solarPosition(new Date(iso), lat, lng);   // horas UTC (Ecuador = UTC−5)

test('sol real en Santo Domingo: mediodía alto, noche bajo el horizonte', () => {
  const noon = at('2026-03-20T17:20:00Z');      // ~12:20 local, equinoccio: sol casi en el cénit
  assert.ok(noon.elevation > 80, 'mediodía ' + noon.elevation.toFixed(1));
  assert.ok(at('2026-03-20T05:00:00Z').elevation < -60, 'medianoche bajo el horizonte');
  const morning = at('2026-03-20T13:00:00Z');    // 08:00 local: sale por el este
  assert.ok(morning.elevation > 20 && morning.elevation < 40, 'mañana ' + morning.elevation.toFixed(1));
  assert.ok(Math.abs(morning.azimuth - 90) < 10, 'por el este: ' + morning.azimuth.toFixed(1));
  const evening = at('2026-03-20T22:00:00Z');    // 17:00 local: se pone por el oeste
  assert.ok(Math.abs(evening.azimuth - 270) < 10, 'por el oeste: ' + evening.azimuth.toFixed(1));
  // junio: el sol pasa por el norte (Santo Domingo está casi en el ecuador)
  assert.ok(Math.abs(at('2026-06-21T17:20:00Z').azimuth) < 20 || at('2026-06-21T17:20:00Z').azimuth > 340);
});

test('dirección del sol en el modelo: este = +x, norte = −z, arriba = +y', () => {
  const east = SW.sunDirection(0, 90), north = SW.sunDirection(0, 0), up = SW.sunDirection(90, 0);
  assert.ok(east.x > 0.99); assert.ok(north.z < -0.99); assert.ok(up.y > 0.99);
});

test('cielo según el clima: nublado y lluvia oscurecen y agregan bruma', () => {
  const clear = SW.ambienceFor({ elevation: 60, cloudCover: 0, rain: 0 });
  const cloudy = SW.ambienceFor({ elevation: 60, cloudCover: 100, rain: 0 });
  const storm = SW.ambienceFor({ elevation: 60, cloudCover: 100, rain: 1 });
  assert.ok(cloudy.sun.intensity < clear.sun.intensity && storm.sun.intensity <= cloudy.sun.intensity);
  assert.ok(cloudy.sky.turbidity > clear.sky.turbidity);
  assert.ok(storm.fog.farFactor < clear.fog.farFactor, 'con lluvia se ve menos lejos');
  assert.equal(clear.clouds.opacity, 0, 'cielo despejado sin nubes');
  assert.ok(cloudy.clouds.opacity > 0.5);
  const night = SW.ambienceFor({ elevation: -30, cloudCover: 0, rain: 0 });
  assert.ok(night.exposure < clear.exposure && night.day < 0.05, 'de noche hay menos luz');
  const sunset = SW.ambienceFor({ elevation: 3, cloudCover: 0, rain: 0 });
  assert.ok(((sunset.sun.color >> 8) & 255) < ((clear.sun.color >> 8) & 255), 'atardecer más anaranjado');
});

test('calles mojadas: con lluvia real o con la simulación, secas sin lluvia', () => {
  assert.equal(SW.wetnessTarget(0, null), 0);
  assert.equal(SW.wetnessTarget(0.05, null), 0, 'llovizna mínima no moja');
  assert.ok(SW.wetnessTarget(1, null) > 0.5);
  assert.ok(SW.wetnessTarget(10, null) > SW.wetnessTarget(1, null));
  assert.equal(SW.wetnessTarget(0, { active: false, intensity: 35, progress: 0 }), 0, 'sin simular: secas');
  assert.ok(SW.wetnessTarget(0, { active: true, intensity: 35, progress: 0.5 }) > 0.5, 'simulando: mojadas');
  const dry = { roughness: 0.9, envMapIntensity: 1 };
  const wet = SW.wetMaterial(dry, 1, 'road');
  assert.ok(wet.darken < 0.7 && wet.roughness < 0.3 && wet.envMapIntensity > 1.5, 'oscuras y con reflejos');
  assert.deepEqual(SW.wetMaterial(dry, 0, 'road'), { darken: 1, roughness: 0.9, envMapIntensity: 1 }, 'secas = original');
});

test('instancia: aplica al cielo, luces y calles, y al destruir deja todo como estaba', () => {
  const color = hex => ({ hex, setHex(h) { this.hex = h; }, copy(c) { this.hex = c.hex; return this; }, clone() { return color(this.hex); }, multiplyScalar(k) { this.hex = Math.round(this.hex * k); return this; }, setScalar() {} });
  const vec = () => ({ x: 0, y: 0, z: 0, set(x, y, z) { Object.assign(this, { x, y, z }); } });
  const u = { sunPosition: { value: vec() }, turbidity: { value: 6 }, rayleigh: { value: 1.6 }, mieCoefficient: { value: 0.005 }, mieDirectionalG: { value: 0.8 } };
  const scene = { fog: { color: color(0xb7c6cf), near: 2600, far: 8200 }, add() {}, remove() {} };
  const sunLight = { position: vec(), intensity: 2.1, color: color(0xfff2da) };
  const roadMat = { color: color(1000), roughness: 0.9, envMapIntensity: 1 };
  const renderer = { toneMappingExposure: 1.12 };
  let changes = 0;
  const w = SW.create({ THREE: {}, scene, renderer, sky: { material: { uniforms: u } }, sunLight, hemiLight: { intensity: 0.55 },
    roads: [{ material: roadMat }], now: () => new Date('2026-03-20T22:30:00Z'), tickMs: 0, onChange: () => changes++ });
  assert.ok(u.sunPosition.value.x < 0, 'a las 17:30 el sol está al oeste (−x)');
  assert.ok(sunLight.position.x < 0);
  w.setWeather({ mmh: 6, cloudCover: 100 });
  for (let i = 0; i < 60; i++) w.wetStep();
  assert.ok(w.getState().wet > 0.9, 'calles mojadas');
  assert.ok(roadMat.roughness < 0.3 && roadMat.color.hex < 1000);
  assert.ok(scene.fog.far < 8200, 'más bruma con lluvia');
  assert.ok(changes > 0, 'pide redibujar');
  w.setWeather({ mmh: 0, cloudCover: 0 });
  for (let i = 0; i < 80; i++) w.wetStep();
  assert.equal(w.getState().wet, 0, 'se secan cuando para');
  w.destroy();
  assert.equal(roadMat.roughness, 0.9); assert.equal(roadMat.color.hex, 1000);
  assert.equal(scene.fog.far, 8200); assert.equal(renderer.toneMappingExposure, 1.12);
});

test('integración: el ambiente real se carga y la lluvia 3D ya no toca el sol', () => {
  const fs = require('node:fs'), path = require('node:path');
  const read = f => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');
  const html = read('index.html');
  assert.ok(html.indexOf('src/scene-weather.js') < html.indexOf('src/integration/forecast-integration.js'));
  assert.match(read('src/integration/forecast-integration.js'), /mood: !modules\.SceneWeather/);
  assert.match(read('src/live-rain.js'), /cloud_cover/);
});
