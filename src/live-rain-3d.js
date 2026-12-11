/*!
 * EcoTwinLiveRain3D v1.0.0
 * Hace llover en el mapa 3D cuando REALMENTE está lloviendo en Santo Domingo
 * (dato actual de Open-Meteo, cada 15 min), no solo durante la simulación.
 *
 * - Cantidad y velocidad de gotas proporcionales a la intensidad (mm/h).
 * - El cielo se oscurece un poco y la niebla se vuelve gris mientras llueve.
 * - Un aviso sobre el mapa indica que es lluvia real, de qué hora y con qué intensidad.
 * - Se puede suspender (p. ej. mientras corre la simulación, para no mezclar ambas lluvias)
 *   y la persona puede ocultarla con un botón.
 * No modifica app.js: recibe por parámetro la escena, la cámara y los controles.
 *
 *   const rain3d = EcoTwinLiveRain3D.create({ THREE, scene, camera, controls: orbit,
 *                                             sunLight, overlay: document.querySelector('.map-stage') });
 *   rain3d.setRain({ mmh: 1.1, label: 'Lluvia ligera · llovizna', place: 'Santo Domingo', time: Date.now() });
 */
(function (root, factory) {
  'use strict';
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.EcoTwinLiveRain3D = api;
})(typeof window !== 'undefined' ? window : null, function () {
  'use strict';

  const DEFAULTS = {
    THREE: null, scene: null, camera: null, controls: null, sunLight: null,
      mood: true,   // false: no oscurece el sol ni la niebla (lo hace EcoTwinSceneWeather)
    overlay: null,            // elemento donde se muestra el aviso (p. ej. .map-stage)
    // Área de toda la ciudad: { minX, maxX, minZ, maxZ, baseY } o función que la devuelve.
    // Con ella llueve sobre TODO Santo Domingo; sin ella, alrededor de lo que mira la cámara.
    bounds: null,
    maxDrops: 12000,
    color: 0x75d7ff,          // celeste luminoso para distinguir las gotas sobre el modelo claro
    timeZone: 'America/Guayaquil',
    now: null
  };

  function clamp(v, a, b) { return Math.min(b, Math.max(a, v)); }

  /** Número de gotas según la intensidad (0 si no llueve). */
  function dropsFor(mmh, max) {
    if (!(mmh >= 0.1)) return 0;
    return Math.round(clamp(4000 + mmh * 650, 4000, max || DEFAULTS.maxDrops));
  }
  /** Velocidad de caída (m/s) y oscurecimiento del cielo (0..0.4) según la intensidad. */
  function speedFor(mmh) { return clamp(55 + mmh * 6, 55, 140); }
  function dimFor(mmh) { return mmh >= 0.1 ? clamp(0.1 + mmh * 0.025, 0.1, 0.4) : 0; }

  function create(userOptions) {
    const o = Object.assign({}, DEFAULTS, userOptions || {});
    const THREE = o.THREE;
    if (!THREE || !o.scene || !o.camera) throw new Error('EcoTwinLiveRain3D: faltan THREE, scene o camera.');
    const nowFn = () => (typeof o.now === 'function' ? o.now() : (typeof performance !== 'undefined' ? performance.now() : Date.now()));
    const hasDom = typeof document !== 'undefined';

    const max = o.maxDrops;
    const pos = new Float32Array(max * 6);
    const dx = new Float32Array(max), dz = new Float32Array(max), dy = new Float32Array(max), sp = new Float32Array(max);
    const geo = new THREE.BufferGeometry();
    const attr = new THREE.BufferAttribute(pos, 3);
    geo.setAttribute('position', attr);
    geo.setDrawRange(0, 0);
    const pointPos = new Float32Array(max * 3);
    const pointGeo = new THREE.BufferGeometry();
    const pointAttr = new THREE.BufferAttribute(pointPos, 3);
    pointGeo.setAttribute('position', pointAttr);
    pointGeo.setDrawRange(0, 0);
    const mat = new THREE.LineBasicMaterial({ color: o.color, transparent: true, opacity: 0.9, depthWrite: false });
    const lines = new THREE.LineSegments(geo, mat);
    lines.frustumCulled = false;
    lines.visible = false;
    lines.renderOrder = 6;
    lines.name = 'lluvia-real';
    o.scene.add(lines);
    const pointMat = new THREE.PointsMaterial({ color: 0xe1f8ff, size: 3.5, sizeAttenuation: false, transparent: true, opacity: 0.96, depthWrite: false });
    const points = new THREE.Points(pointGeo, pointMat);
    points.frustumCulled = false;
    points.visible = false;
    points.renderOrder = 7;
    points.name = 'gotas-visibles-lluvia-real';
    o.scene.add(points);

    const s = { rain: null, count: 0, enabled: true, suspended: false, last: 0,
      area: null, lightBase: null, fogBase: null, destroyed: false };
    const FLOOR = -60; // las gotas siguen un poco bajo la altura base: el relieve las tapa al llegar al suelo

    function target() { return o.controls && o.controls.target ? o.controls.target : { x: 0, y: 0, z: 0 }; }

    /** Zona donde llueve: toda la ciudad si hay `bounds`; si no, alrededor de lo que se mira. */
    function computeArea() {
      const b = typeof o.bounds === 'function' ? o.bounds() : o.bounds;
      if (b && [b.minX, b.maxX, b.minZ, b.maxZ].every(isFinite) && b.maxX > b.minX && b.maxZ > b.minZ) {
        const size = Math.max(b.maxX - b.minX, b.maxZ - b.minZ);
        return { city: true, minX: b.minX, maxX: b.maxX, minZ: b.minZ, maxZ: b.maxZ,
          baseY: isFinite(b.baseY) ? b.baseY : 0, height: clamp(size * 0.17, 150, 520), len: clamp(size * 0.022, 16, 68) };
      }
      const t = target(), c = o.camera.position;
      const d = Math.hypot(c.x - t.x, c.y - t.y, c.z - t.z) || 500;
      const radius = clamp(d * 0.55, 90, 1100);
      return { city: false, radius, height: clamp(radius * 0.6, 60, 520), len: clamp(radius * 0.075, 10, 60) };
    }
    function spawn(i, anyHeight) {
      const A = s.area;
      if (A.city) {
        dx[i] = A.minX + Math.random() * (A.maxX - A.minX);
        dz[i] = A.minZ + Math.random() * (A.maxZ - A.minZ);
      } else {
        const a = Math.random() * Math.PI * 2, r = Math.sqrt(Math.random()) * A.radius;
        dx[i] = Math.cos(a) * r; dz[i] = Math.sin(a) * r;
      }
      dy[i] = anyHeight ? FLOOR + Math.random() * (A.height - FLOOR) : A.height;
      sp[i] = s.speed * (0.8 + Math.random() * 0.4);
    }

    // Animación: solo se ejecuta cuando la escena se dibuja (sin bucle propio).
    lines.onBeforeRender = function () {
      if (!s.count) return;
      const t = nowFn(), dt = clamp((t - (s.last || t)) / 1000, 0, 0.05);
      s.last = t;
      const A = s.area, len = A.len, slant = len * 0.25;
      // En modo ciudad las posiciones son absolutas; si no, relativas a lo que mira la cámara.
      const c = A.city ? { x: 0, y: A.baseY, z: 0 } : target();
      for (let i = 0; i < s.count; i++) {
        dy[i] -= sp[i] * dt;
        if (dy[i] <= FLOOR) spawn(i, false);
        const k = i * 6, x = c.x + dx[i], y = c.y + dy[i], z = c.z + dz[i];
        pos[k] = x; pos[k + 1] = y; pos[k + 2] = z;
        pos[k + 3] = x - slant; pos[k + 4] = y - len; pos[k + 5] = z - slant;
        const p = i * 3;
        pointPos[p] = x; pointPos[p + 1] = y; pointPos[p + 2] = z;
      }
      attr.needsUpdate = true;
      pointAttr.needsUpdate = true;
    };

    // ---------------- Ambiente (luz y niebla) ----------------
    function applyMood(dim) {
      if (o.mood === false) return;
      const sun = o.sunLight, fog = o.scene.fog;
      if (dim > 0) {
        if (sun && s.lightBase == null) s.lightBase = sun.intensity;
        if (fog && fog.color && s.fogBase == null) s.fogBase = fog.color.getHex();
        if (sun && s.lightBase != null) sun.intensity = s.lightBase * (1 - dim);
        if (fog && s.fogBase != null && fog.color.lerpColors) fog.color.lerpColors(new THREE.Color(s.fogBase), new THREE.Color(0x7d8c94), dim * 1.6);
      } else {
        if (sun && s.lightBase != null) { sun.intensity = s.lightBase; s.lightBase = null; }
        if (fog && s.fogBase != null) { fog.color.setHex(s.fogBase); s.fogBase = null; }
      }
    }

    function apply() {
      const mmh = s.rain ? s.rain.mmh : 0;
      const on = s.enabled && !s.suspended && dropsFor(mmh, max) > 0;
      const count = on ? dropsFor(mmh, max) : 0;
      const area = count ? computeArea() : s.area;
      const areaChanged = !s.area || !area || ['minX', 'maxX', 'minZ', 'maxZ', 'baseY', 'radius'].some(k => s.area[k] !== area[k]);
      if (count && (count !== s.count || areaChanged)) {
        s.area = area;
        s.speed = speedFor(mmh);
        for (let i = 0; i < count; i++) spawn(i, true);
        s.last = 0;
      }
      s.count = count;
      geo.setDrawRange(0, count * 2);
      pointGeo.setDrawRange(0, count);
      lines.visible = count > 0;
      points.visible = count > 0;
      mat.opacity = clamp(0.82 + mmh * 0.012, 0.82, 0.96);
      pointMat.opacity = clamp(0.92 + mmh * 0.002, 0.92, 1);
      applyMood(on ? dimFor(mmh) : 0);
      renderChip();
    }

    // Recalcular el área de lluvia cuando la cámara se aleja o acerca mucho.
    if (o.controls && o.controls.addEventListener) {
      o.controls.addEventListener('change', onControls);
    }
    function onControls() {
      if (!s.count || !s.area || s.area.city) return; // en modo ciudad la lluvia no depende de la cámara
      const before = s.area.radius; s.area = computeArea();
      if (Math.abs(s.area.radius - before) / before > 0.35) for (let i = 0; i < s.count; i++) spawn(i, true);
    }

    // ---------------- Aviso sobre el mapa ----------------
    let chip = null;
    function fmtTime(ms) {
      try { return new Intl.DateTimeFormat('es-EC', { hour: '2-digit', minute: '2-digit', hour12: false, timeZone: o.timeZone }).format(new Date(ms)); }
      catch (e) { return ''; }
    }
    function buildChip() {
      if (!hasDom || !o.overlay || chip) return;
      chip = document.createElement('div');
      chip.className = 'eclr3d';
      chip.setAttribute('role', 'status');
      chip.innerHTML = '<span class="eclr3d-icon" aria-hidden="true"></span><span class="eclr3d-text"></span><button type="button" class="eclr3d-btn"></button>';
      chip.querySelector('button').addEventListener('click', () => setEnabled(!s.enabled));
      o.overlay.appendChild(chip);
    }
    function renderChip() {
      if (!hasDom || !o.overlay) return;
      buildChip();
      const r = s.rain;
      if (!r) { chip.hidden = true; return; }
      chip.hidden = false;
      const raining = r.mmh >= 0.1;
      chip.dataset.state = raining ? (s.suspended ? 'suspended' : 'rain') : 'dry';
      chip.querySelector('.eclr3d-icon').textContent = '';
      const when = r.time ? ' · dato real de las ' + fmtTime(r.time) : '';
      const place = r.place || 'Santo Domingo';
      const hour = r.time ? ' · ' + fmtTime(r.time) : '';
      const strength = (r.label || 'lluvia').split(' · ')[0].replace(/^Lluvia /, '');
      const text = chip.querySelector('.eclr3d-text');
      text.textContent = raining
        ? (s.suspended ? 'Lluvia real en pausa' : `Lluvia real · ${strength} · ${Math.round(r.mmh * 10) / 10} mm/h`)
        : 'Sin lluvia real';
      // Detalle completo al pasar el cursor / para lectores de pantalla
      chip.title = raining
        ? `Está lloviendo ahora en ${place}: ${r.label || 'lluvia'} (~${Math.round(r.mmh * 10) / 10} mm/h)${when}. Dato de Open-Meteo, no simulado.`
        : `Sin lluvia ahora en ${place}${when}.`;
      chip.setAttribute('aria-label', chip.title);
      const btn = chip.querySelector('button');
      btn.hidden = !raining || s.suspended;
      btn.textContent = s.enabled ? 'Ocultar' : 'Mostrar';
      btn.setAttribute('aria-pressed', String(!s.enabled));
    }

    // ---------------- API ----------------
    function setRain(r) {
      if (s.destroyed) return api;
      s.rain = r && isFinite(r.mmh) ? { mmh: Math.max(0, r.mmh), label: r.label || '', place: r.place || '', time: r.time || null } : null;
      apply();
      return api;
    }
    function setSuspended(v) { if (!!v !== s.suspended) { s.suspended = !!v; apply(); } return api; }
    function setEnabled(v) { s.enabled = !!v; apply(); return api; }
    function destroy() {
      if (s.destroyed) return;
      s.count = 0; applyMood(0);
      o.scene.remove(lines); o.scene.remove(points); geo.dispose(); pointGeo.dispose(); mat.dispose(); pointMat.dispose();
      if (o.controls && o.controls.removeEventListener) o.controls.removeEventListener('change', onControls);
      if (chip && chip.parentNode) chip.parentNode.removeChild(chip);
      s.destroyed = true;
    }

    const api = {
      setRain, setSuspended, setEnabled, destroy,
      isActive: () => s.count > 0,
      getState: () => ({ raining: !!(s.rain && s.rain.mmh >= 0.1), drops: s.count, enabled: s.enabled, suspended: s.suspended, rain: s.rain }),
      object: lines, points
    };
    return api;
  }

  return { version: '1.0.0', create, dropsFor, speedFor, dimFor };
});
