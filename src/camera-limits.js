/*!
 * EcoTwinCameraLimits v1.0.0
 * Evita que el mapa 3D «se vaya hacia atrás» y quede perdido en el vacío:
 *
 *  1. Distancia máxima: la cámara no se aleja más de ~0,85 × el ancho de la ciudad,
 *     así Santo Domingo siempre llena la vista (app.js permitía hasta 2,5 ×).
 *  2. Desplazamiento: el punto que mira la cámara no sale de la ciudad.
 *  3. Rueda del ratón: sin Ctrl/⌘ desplaza la PÁGINA (no aleja el mapa sin querer al
 *     bajar por la página). Con Ctrl/⌘ + rueda, o pellizcando, se acerca/aleja.
 *
 * No modifica app.js: escucha el evento «change» de los controles y corrige si hace falta.
 */
(function (root, factory) {
  'use strict';
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.EcoTwinCameraLimits = api;
})(typeof window !== 'undefined' ? window : null, function () {
  'use strict';

  const clamp = (v, a, b) => Math.min(b, Math.max(a, v));

  /**
   * Corrige una vista (posición de cámara + objetivo) para que respete los límites.
   * Devuelve { position, target, changed }. Funciones puras (se prueban en Node).
   */
  function clampView(position, target, b, maxDistance) {
    const t = { x: target.x, y: target.y, z: target.z };
    const p = { x: position.x, y: position.y, z: position.z };
    let changed = false;
    // 1) Objetivo dentro de la ciudad (con un pequeño margen): la cámara se mueve igual
    if (b) {
      const nx = clamp(t.x, b.minX, b.maxX), nz = clamp(t.z, b.minZ, b.maxZ);
      if (nx !== t.x || nz !== t.z) {
        p.x += nx - t.x; p.z += nz - t.z; t.x = nx; t.z = nz; changed = true;
      }
    }
    // 2) Distancia máxima
    const ox = p.x - t.x, oy = p.y - t.y, oz = p.z - t.z, d = Math.hypot(ox, oy, oz);
    if (isFinite(maxDistance) && d > maxDistance && d > 0) {
      const k = maxDistance / d;
      p.x = t.x + ox * k; p.y = t.y + oy * k; p.z = t.z + oz * k; changed = true;
    }
    return { position: p, target: t, changed };
  }

  /** Límites a partir del tamaño de la ciudad. */
  function limitsFor(city, opts) {
    const o = Object.assign({ distanceFactor: 0.85, margin: 0.05 }, opts || {});
    const w = city.maxX - city.minX, d = city.maxZ - city.minZ, size = Math.max(w, d);
    return {
      maxDistance: size * o.distanceFactor,
      bounds: { minX: city.minX - w * o.margin, maxX: city.maxX + w * o.margin, minZ: city.minZ - d * o.margin, maxZ: city.maxZ + d * o.margin }
    };
  }

  function install(options) {
    const o = Object.assign({
      camera: null, controls: null,
      bounds: null,            // () => { minX, maxX, minZ, maxZ }  (toda la ciudad)
      element: null,           // contenedor del mapa (para la rueda y el aviso)
      distanceFactor: 0.85, margin: 0.05,
      wheelNeedsModifier: true
    }, options || {});
    if (!o.camera || !o.controls) throw new Error('EcoTwinCameraLimits: faltan camera o controls.');
    const c = o.controls, cleanups = [];
    let busy = false;

    function apply() {
      if (busy) return;
      const city = typeof o.bounds === 'function' ? o.bounds() : o.bounds;
      if (!city) return;
      const lim = limitsFor(city, o);
      // app.js cambia maxDistance (p. ej. al volver a la vista aérea): se deja el menor
      if (!(c.maxDistance <= lim.maxDistance)) c.maxDistance = lim.maxDistance;
      const r = clampView(o.camera.position, c.target, lim.bounds, c.maxDistance);
      if (!r.changed) return;
      busy = true;
      c.target.set(r.target.x, r.target.y, r.target.z);
      o.camera.position.set(r.position.x, r.position.y, r.position.z);
      c.update();
      busy = false;
    }
    c.addEventListener('change', apply);
    cleanups.push(() => c.removeEventListener('change', apply));
    apply();

    // Rueda: sin Ctrl/⌘ se deja pasar a la página (no llega a los controles del mapa)
    let hint = null, hintTimer = 0;
    if (o.wheelNeedsModifier && o.element && o.element.addEventListener) {
      const doc = o.element.ownerDocument, win = doc.defaultView;
      const isMac = /Mac|iPhone|iPad/.test((win.navigator && win.navigator.platform) || '');
      hint = doc.createElement('div');
      hint.className = 'ecl-hint'; hint.setAttribute('role', 'status'); hint.hidden = true;
      hint.textContent = (isMac ? '⌘' : 'Ctrl') + ' + rueda para acercar';
      o.element.append(hint);
      const onWheel = e => {
        if (e.ctrlKey || e.metaKey) return;              // zoom intencional (incluye el pellizco del trackpad)
        e.stopPropagation();                             // los controles del mapa no la reciben
        hint.hidden = false; win.clearTimeout(hintTimer);
        hintTimer = win.setTimeout(() => { hint.hidden = true; }, 1300);
      };
      o.element.addEventListener('wheel', onWheel, { capture: true, passive: true });
      cleanups.push(() => o.element.removeEventListener('wheel', onWheel, { capture: true }));
    }

    return {
      apply,
      uninstall() { cleanups.splice(0).forEach(f => f()); if (hint) hint.remove(); }
    };
  }

  return { version: '1.0.0', install, clampView, limitsFor };
});
