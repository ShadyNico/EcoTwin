/*!
 * EcoTwinSceneWeather v1.0.0
 * Ambiente REAL en el mapa 3D de Santo Domingo:
 *
 *  1. Sol a la hora real: posición calculada para Santo Domingo (lat −0,2537, lng −79,1763).
 *     Luz cálida al amanecer y atardecer, noche con luz de luna azulada.
 *  2. Cielo según el clima real (Open-Meteo): nubes, cielo gris y bruma con lluvia o nubosidad.
 *  3. Calles mojadas al llover (lluvia real o simulación): pavimento más oscuro y con reflejos.
 *
 * No modifica app.js: recibe la escena, el cielo, las luces y las mallas por parámetro y
 * guarda los valores originales para poder volver a ellos.
 * Convención del modelo: norte = −z, este = +x.
 */
(function (root, factory) {
  'use strict';
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.EcoTwinSceneWeather = api;
})(typeof window !== 'undefined' ? window : null, function () {
  'use strict';

  const SANTO_DOMINGO = { lat: -0.2537, lng: -79.1763 };
  const RAD = Math.PI / 180;
  const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
  const lerp = (a, b, t) => a + (b - a) * t;
  const smooth = (e0, e1, x) => { const t = clamp((x - e0) / (e1 - e0), 0, 1); return t * t * (3 - 2 * t); };

  // ---------------------------------------------------------------------------
  // 1. Posición del sol (aproximación astronómica estándar, error < 1°)
  // ---------------------------------------------------------------------------
  /** Elevación y azimut (grados; azimut desde el norte, sentido horario) para una fecha y lugar. */
  function solarPosition(date, lat, lng) {
    const d = date.getTime() / 86400000 + 2440587.5 - 2451545.0;     // días desde J2000
    const g = (357.529 + 0.98560028 * d) * RAD;                       // anomalía media
    const q = 280.459 + 0.98564736 * d;                               // longitud media
    const L = (q + 1.915 * Math.sin(g) + 0.020 * Math.sin(2 * g)) * RAD; // longitud eclíptica
    const e = (23.439 - 0.00000036 * d) * RAD;                        // oblicuidad
    const ra = Math.atan2(Math.cos(e) * Math.sin(L), Math.cos(L));
    const dec = Math.asin(Math.sin(e) * Math.sin(L));
    const gmst = ((18.697374558 + 24.06570982441908 * d) % 24 + 24) % 24;
    const H = (gmst * 15 + lng) * RAD - ra;                           // ángulo horario
    const phi = lat * RAD;
    const el = Math.asin(Math.sin(phi) * Math.sin(dec) + Math.cos(phi) * Math.cos(dec) * Math.cos(H));
    const az = Math.atan2(-Math.sin(H), Math.tan(dec) * Math.cos(phi) - Math.sin(phi) * Math.cos(H));
    return { elevation: el / RAD, azimuth: ((az / RAD) % 360 + 360) % 360 };
  }

  /** Vector unitario hacia el sol en el modelo (norte = −z, este = +x). */
  function sunDirection(elevation, azimuth) {
    const el = elevation * RAD, az = azimuth * RAD;
    return { x: Math.cos(el) * Math.sin(az), y: Math.sin(el), z: -Math.cos(el) * Math.cos(az) };
  }

  // ---------------------------------------------------------------------------
  // 2. Ambiente según la hora y el clima
  // ---------------------------------------------------------------------------
  /**
   * Parámetros de cielo, luces y niebla.
   * @param {{elevation:number, cloudCover:number(0..100), rain:number(0..1)}} w
   */
  function ambienceFor(w) {
    const cloud = clamp((w.cloudCover || 0) / 100, 0, 1);
    const rain = clamp(w.rain || 0, 0, 1);
    const day = smooth(-6, 8, w.elevation);          // 0 = noche, 1 = día pleno
    const low = 1 - smooth(4, 25, w.elevation);      // 1 = sol bajo (luz cálida)
    const overcast = Math.max(cloud, rain * 0.9);
    return {
      day, overcast,
      sky: {
        turbidity: lerp(6, 14, overcast),
        rayleigh: lerp(1.6, 0.6, overcast) * lerp(0.6, 1, day),
        mieCoefficient: lerp(0.005, 0.025, overcast),
        mieDirectionalG: lerp(0.8, 0.6, overcast)
      },
      sun: {
        intensity: 2.1 * (day > 0.02 ? lerp(0.25, 1, smooth(0, 30, w.elevation)) * lerp(1, 0.3, overcast) : 0.08),
        color: day > 0.02 ? mixHex(0xfff2da, 0xffb46b, low * (1 - overcast * 0.7)) : 0x9fb7ff   // luna azulada de noche
      },
      hemi: { intensity: 0.55 * lerp(0.25, 1, day) * lerp(1, 1.15, overcast) },
      exposure: 1.12 * lerp(0.5, 1, day) * lerp(1, 0.88, overcast),
      fog: {
        color: mixHex(mixHex(0xb7c6cf, 0x8e9aa1, overcast), 0x0d1720, 1 - day),
        nearFactor: lerp(1, 0.55, rain) * lerp(1, 0.85, cloud),
        farFactor: lerp(1, 0.5, rain) * lerp(1, 0.8, cloud)
      },
      clouds: { opacity: clamp(cloud * 0.8 + rain * 0.2, 0, 0.85), shade: lerp(1, 0.55, rain) * lerp(0.25, 1, day) }
    };
  }

  /** Mezcla dos colores 0xRRGGBB. */
  function mixHex(a, b, t) {
    t = clamp(t, 0, 1);
    const ch = (c, s) => (c >> s) & 255;
    const m = s => Math.round(lerp(ch(a, s), ch(b, s), t));
    return (m(16) << 16) | (m(8) << 8) | m(0);
  }

  // ---------------------------------------------------------------------------
  // 3. Calles mojadas
  // ---------------------------------------------------------------------------
  /**
   * Qué tan mojadas están las calles (0..1).
   * @param {number} liveMmh  lluvia real en la ciudad (mm/h)
   * @param {{active:boolean, intensity:number, progress:number}} sim  simulación de app.js
   */
  function wetnessTarget(liveMmh, sim) {
    const live = liveMmh >= 0.1 ? clamp(0.45 + liveMmh / 8, 0, 1) : 0;
    const simW = sim && (sim.active || sim.progress > 0) ? clamp(0.4 + (sim.intensity || 0) / 60, 0, 1) * clamp((sim.progress || 0) * 4 + (sim.active ? 0.3 : 0), 0, 1) : 0;
    return Math.max(live, simW);
  }

  /** Material mojado a partir del original (w = 0 seco, 1 empapado). */
  function wetMaterial(orig, w, kind) {
    const isRoad = kind !== 'terrain';
    return {
      darken: 1 - (isRoad ? 0.42 : 0.18) * w,
      roughness: lerp(orig.roughness, isRoad ? 0.16 : orig.roughness * 0.7, w),
      envMapIntensity: lerp(orig.envMapIntensity, isRoad ? 1.9 : 1.2, w)
    };
  }

  // ---------------------------------------------------------------------------
  // Instancia
  // ---------------------------------------------------------------------------
  function create(options) {
    const o = Object.assign({
      THREE: null, scene: null, renderer: null, sky: null, sunLight: null, hemiLight: null,
      roads: [], terrain: null, baseY: 0, location: SANTO_DOMINGO,
      simulation: null,           // () => { active, intensity (mm/h), progress (0..1) }
      onChange: null,             // se llama cuando hay que redibujar
      now: null,                  // () => Date (inyectable para pruebas)
      tickMs: 60000, wetTickMs: 400
    }, options || {});
    const THREE = o.THREE;
    if (!THREE || !o.scene) throw new Error('EcoTwinSceneWeather: faltan THREE o scene.');
    const nowFn = typeof o.now === 'function' ? o.now : () => new Date();
    const notify = () => { if (typeof o.onChange === 'function') { try { o.onChange(); } catch (e) { /* noop */ } } };

    // Valores originales (para poder volver a ellos)
    const fog = o.scene.fog;
    const orig = {
      fogNear: fog ? fog.near : 0, fogFar: fog ? fog.far : 0,
      exposure: o.renderer ? o.renderer.toneMappingExposure : 1
    };
    const mats = [];
    function collect(mesh, kind) {
      if (!mesh || !mesh.material) return;
      (Array.isArray(mesh.material) ? mesh.material : [mesh.material]).forEach(m => {
        if (!m || mats.some(x => x.m === m)) return;
        mats.push({ m, kind, color: m.color ? m.color.clone() : null,
          roughness: typeof m.roughness === 'number' ? m.roughness : 0.9,
          envMapIntensity: typeof m.envMapIntensity === 'number' ? m.envMapIntensity : 1 });
      });
    }
    (o.roads || []).forEach(r => collect(r, 'road'));
    collect(o.terrain, 'terrain');

    const state = { weather: { mmh: 0, cloudCover: 0 }, wet: 0, wetTarget: 0, lastEnvKey: '', lastEnvAt: 0, envRT: null, destroyed: false };

    // Capa de nubes: un plano alto con textura de nubes que se desplaza muy lento
    let clouds = null;
    if (typeof document !== 'undefined' && THREE.CanvasTexture) {
      const tex = new THREE.CanvasTexture(cloudCanvas());
      tex.wrapS = tex.wrapT = THREE.RepeatWrapping; tex.repeat.set(3, 3);
      const mat = new THREE.MeshBasicMaterial({ map: tex, transparent: true, opacity: 0, depthWrite: false, fog: true, side: THREE.DoubleSide });
      clouds = new THREE.Mesh(new THREE.PlaneGeometry(16000, 16000), mat);
      clouds.rotation.x = -Math.PI / 2;
      clouds.position.set(0, (o.baseY || 0) + 2700, 0);
      clouds.renderOrder = 2; clouds.name = 'nubes-clima-real'; clouds.visible = false;
      let last = 0;
      clouds.onBeforeRender = () => { const t = (typeof performance !== 'undefined' ? performance.now() : Date.now()); const dt = last ? Math.min(0.1, (t - last) / 1000) : 0; last = t; tex.offset.x += dt * 0.0015; tex.offset.y += dt * 0.0006; };
      o.scene.add(clouds);
    }

    function apply() {
      if (state.destroyed) return null;
      const now = nowFn();
      const sun = solarPosition(now, o.location.lat, o.location.lng);
      const rain = wetnessTarget(state.weather.mmh, null);
      const a = ambienceFor({ elevation: sun.elevation, cloudCover: state.weather.cloudCover, rain });
      const dir = sunDirection(sun.elevation, sun.azimuth);

      if (o.sky && o.sky.material && o.sky.material.uniforms) {
        const u = o.sky.material.uniforms;
        if (u.sunPosition) u.sunPosition.value.set(dir.x, dir.y, dir.z);
        if (u.turbidity) u.turbidity.value = a.sky.turbidity;
        if (u.rayleigh) u.rayleigh.value = a.sky.rayleigh;
        if (u.mieCoefficient) u.mieCoefficient.value = a.sky.mieCoefficient;
        if (u.mieDirectionalG) u.mieDirectionalG.value = a.sky.mieDirectionalG;
      }
      if (o.sunLight) {
        // De noche la luz viene «de arriba» (luna), no desde debajo del horizonte
        const ly = sun.elevation > 2 ? dir.y : 0.6;
        o.sunLight.position.set(dir.x * 4200, Math.max(ly, 0.05) * 4200, dir.z * 4200);
        o.sunLight.intensity = a.sun.intensity;
        if (o.sunLight.color) o.sunLight.color.setHex(a.sun.color);
      }
      if (o.hemiLight) o.hemiLight.intensity = a.hemi.intensity;
      if (o.renderer) o.renderer.toneMappingExposure = a.exposure;
      if (fog) {
        if (fog.color) fog.color.setHex(a.fog.color);
        fog.near = orig.fogNear * a.fog.nearFactor; fog.far = orig.fogFar * a.fog.farFactor;
      }
      if (clouds) {
        clouds.material.opacity = a.clouds.opacity;
        clouds.material.color.setScalar(a.clouds.shade);
        clouds.visible = a.clouds.opacity > 0.02;
      }
      updateEnvironment(sun.elevation, a.overcast);
      notify();
      return { sun, ambience: a };
    }

    // Reflejos: se vuelve a capturar el cielo solo si cambió de forma notable (es costoso)
    function updateEnvironment(elevation, overcast) {
      if (!o.sky || !o.renderer || !THREE.PMREMGenerator) return;
      const key = Math.round(elevation / 4) + '|' + Math.round(overcast * 5);
      const t = Date.now();
      if (key === state.lastEnvKey || t - state.lastEnvAt < 30000 && state.lastEnvKey) return;
      state.lastEnvKey = key; state.lastEnvAt = t;
      try {
        const pm = new THREE.PMREMGenerator(o.renderer);
        const tmp = new THREE.Scene(); const parent = o.sky.parent;
        tmp.add(o.sky);
        const rt = pm.fromScene(tmp, 0, 0.1, 20000);
        if (parent) parent.add(o.sky);
        o.scene.environment = rt.texture;
        if (state.envRT) state.envRT.dispose();
        state.envRT = rt; pm.dispose();
      } catch (e) { /* sin reflejos nuevos: no es grave */ }
    }

    // Calles mojadas: transición suave hacia el objetivo
    function wetStep() {
      const sim = typeof o.simulation === 'function' ? safe(o.simulation) : null;
      state.wetTarget = wetnessTarget(state.weather.mmh, sim);
      const prev = state.wet;
      state.wet = Math.abs(state.wetTarget - state.wet) < 0.01 ? state.wetTarget : lerp(state.wet, state.wetTarget, 0.12);
      if (state.wet === prev) return;
      mats.forEach(x => {
        const w = wetMaterial(x, state.wet, x.kind);
        if (x.color && x.m.color) x.m.color.copy(x.color).multiplyScalar(w.darken);
        x.m.roughness = w.roughness; x.m.envMapIntensity = w.envMapIntensity; x.m.needsUpdate = false;
      });
      notify();
    }
    function safe(fn) { try { return fn(); } catch (e) { return null; } }

    const timers = [];
    if (typeof setInterval === 'function' && o.tickMs > 0) {
      timers.push(setInterval(apply, o.tickMs));
      timers.push(setInterval(wetStep, o.wetTickMs));
      timers.forEach(t => t && t.unref && t.unref());
    }
    apply();

    return {
      /** Clima real de la ciudad: { mmh, cloudCover (0..100) } */
      setWeather(w) { state.weather = { mmh: Math.max(0, Number(w && w.mmh) || 0), cloudCover: clamp(Number(w && w.cloudCover) || 0, 0, 100) }; apply(); wetStep(); },
      update: apply, wetStep,
      getState: () => ({ wet: state.wet, wetTarget: state.wetTarget, weather: Object.assign({}, state.weather), sun: solarPosition(nowFn(), o.location.lat, o.location.lng) }),
      destroy() {
        state.destroyed = true; timers.forEach(t => clearInterval(t));
        mats.forEach(x => { if (x.color && x.m.color) x.m.color.copy(x.color); x.m.roughness = x.roughness; x.m.envMapIntensity = x.envMapIntensity; });
        if (fog) { fog.near = orig.fogNear; fog.far = orig.fogFar; }
        if (o.renderer) o.renderer.toneMappingExposure = orig.exposure;
        if (clouds) { o.scene.remove(clouds); clouds.geometry.dispose(); clouds.material.map.dispose(); clouds.material.dispose(); }
      }
    };
  }

  /** Textura de nubes generada en el navegador (manchas suaves que se repiten sin costura). */
  function cloudCanvas() {
    const size = 512, c = document.createElement('canvas'); c.width = c.height = size;
    const ctx = c.getContext('2d');
    let seed = 7; const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
    for (let i = 0; i < 70; i++) {
      const x = rnd() * size, y = rnd() * size, r = 30 + rnd() * 110, a = 0.08 + rnd() * 0.22;
      for (const dx of [-size, 0, size]) for (const dy of [-size, 0, size]) {
        const g = ctx.createRadialGradient(x + dx, y + dy, 0, x + dx, y + dy, r);
        g.addColorStop(0, `rgba(255,255,255,${a})`); g.addColorStop(1, 'rgba(255,255,255,0)');
        ctx.fillStyle = g; ctx.beginPath(); ctx.arc(x + dx, y + dy, r, 0, Math.PI * 2); ctx.fill();
      }
    }
    return c;
  }

  return { version: '1.0.0', create, solarPosition, sunDirection, ambienceFor, wetnessTarget, wetMaterial, mixHex, SANTO_DOMINGO };
});
