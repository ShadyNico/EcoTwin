/*!
 * EcoTwinRenderScheduler v1.0.0
 * Dibuja el mapa 3D solo cuando hace falta, para que la página no se sienta pesada.
 *
 * Problema medido: app.js redibuja la escena (sombras 4096 px + SSAO + SMAA) en cada
 * cuadro aunque nada cambie. Con la app quieta solo llegaba a ~30 fps con tirones,
 * y seguía gastando GPU aunque el mapa estuviera fuera de la pantalla al hacer scroll.
 *
 * Este módulo NO modifica app.js: envuelve renderer.render / composer.render y deja
 * pasar el dibujo solo si:
 *   - el mapa está visible en pantalla y la pestaña está activa, y
 *   - la cámara se movió, la persona interactuó, la simulación está corriendo (isBusy)
 *     o pasó `idleIntervalMs` desde el último dibujo (latido de seguridad).
 * Los dibujos internos (mapas de entorno, sombras a otro destino) nunca se bloquean.
 *
 * Uso (después de app.js):
 *   EcoTwinRenderScheduler.install({
 *     renderer: renderer, camera: camera, controls: orbit,
 *     composer: () => composer,            // función: el composer puede crearse más tarde
 *     isBusy: () => state.running          // simulación de lluvia en curso
 *   });
 */
(function (root, factory) {
  'use strict';
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.EcoTwinRenderScheduler = api;
})(typeof window !== 'undefined' ? window : null, function () {
  'use strict';

  const DEFAULTS = {
    renderer: null,        // THREE.WebGLRenderer (requerido)
    camera: null,          // cámara principal: solo se regulan los dibujos con esta cámara
    controls: null,        // OrbitControls: su evento 'change' pide dibujar
    composer: null,        // EffectComposer o función que lo devuelve
    isBusy: null,          // () => boolean: mientras sea true se dibuja siempre
    element: null,         // elemento observado (por defecto renderer.domElement)
    activeMs: 700,         // tras un cambio, se sigue dibujando este tiempo (inercia de la cámara)
    inputActiveMs: 1500,   // tras un clic/tecla en la página (los cambios de escena llegan después)
    idleIntervalMs: 1000,  // latido: como mínimo un dibujo por segundo si está visible
    now: null              // () => ms (inyectable para pruebas)
  };

  function install(userOptions) {
    const o = Object.assign({}, DEFAULTS, userOptions || {});
    const renderer = o.renderer;
    if (!renderer || typeof renderer.render !== 'function') throw new Error('EcoTwinRenderScheduler: falta renderer.');
    const now = typeof o.now === 'function' ? o.now : () => (typeof performance !== 'undefined' ? performance.now() : Date.now());
    const hasDom = typeof document !== 'undefined';

    const s = { visible: true, dirtyUntil: 0, lastDraw: -Infinity, frameId: -1, frameDecision: true,
      inComposer: false, drawn: 0, skipped: 0, installed: true, composer: null, composerRender: null };
    const cleanups = [];
    const on = (t, type, fn, opt) => { if (t && t.addEventListener) { t.addEventListener(type, fn, opt); cleanups.push(() => t.removeEventListener(type, fn, opt)); } };

    function requestRender(ms) { s.dirtyUntil = Math.max(s.dirtyUntil, now() + (ms == null ? o.activeMs : ms)); }

    function busy() { try { return typeof o.isBusy === 'function' && !!o.isBusy(); } catch (e) { return false; } }

    /** Decide (una vez por cuadro) si el dibujo principal debe hacerse. */
    function shouldDraw() {
      const t = now();
      if (hasDom && document.hidden) return false;
      if (!s.visible) return false;
      if (busy()) return true;
      if (t < s.dirtyUntil) return true;
      return t - s.lastDraw >= o.idleIntervalMs;
    }

    function decide() {
      // Varias llamadas en el mismo cuadro (p. ej. pasadas del composer) comparten decisión.
      const id = typeof s.frameStamp === 'function' ? s.frameStamp() : now();
      if (id !== s.frameId) { s.frameId = id; s.frameDecision = shouldDraw(); if (s.frameDecision) s.lastDraw = now(); }
      return s.frameDecision;
    }

    // --- Envolver renderer.render ---
    const origRender = renderer.render;
    renderer.render = function (scene, cam) {
      if (s.inComposer) return origRender.apply(this, arguments);
      const target = typeof renderer.getRenderTarget === 'function' ? renderer.getRenderTarget() : null;
      const isMain = target === null && (!o.camera || cam === o.camera);
      if (!isMain) return origRender.apply(this, arguments); // entornos, sombras, etc.
      if (!decide()) { s.skipped++; return; }
      s.drawn++;
      return origRender.apply(this, arguments);
    };

    // --- Envolver composer.render (puede crearse después) ---
    function currentComposer() { return typeof o.composer === 'function' ? o.composer() : o.composer; }
    function wrapComposer() {
      const c = currentComposer();
      if (!c || c === s.composer || typeof c.render !== 'function') return;
      if (s.composer && s.composerRender) s.composer.render = s.composerRender;
      s.composer = c; s.composerRender = c.render;
      const orig = c.render;
      c.render = function () {
        if (!decide()) { s.skipped++; return; }
        s.drawn++; s.inComposer = true;
        try { return orig.apply(this, arguments); } finally { s.inComposer = false; }
      };
    }
    wrapComposer();

    // --- Señales de "algo cambió" ---
    if (o.controls && typeof o.controls.addEventListener === 'function') {
      const onChange = () => requestRender();
      o.controls.addEventListener('change', onChange);
      cleanups.push(() => o.controls.removeEventListener('change', onChange));
    }
    const el = o.element || renderer.domElement || null;
    if (hasDom) {
      const quick = () => requestRender();
      const input = () => requestRender(o.inputActiveMs);
      ['pointerdown', 'pointermove', 'wheel', 'touchstart', 'touchmove'].forEach(t => on(el, t, quick, { passive: true }));
      ['click', 'input', 'change', 'keydown'].forEach(t => on(document, t, input, { passive: true }));
      on(window, 'resize', () => requestRender(o.inputActiveMs));
      on(document, 'visibilitychange', () => { if (!document.hidden) requestRender(); });
      if (el && typeof IntersectionObserver === 'function') {
        const io = new IntersectionObserver(entries => {
          const vis = entries.some(e => e.isIntersecting);
          if (vis && !s.visible) requestRender();
          s.visible = vis;
        }, { threshold: 0 });
        io.observe(el);
        cleanups.push(() => io.disconnect());
      }
      // Un "sello" por cuadro de animación para compartir la decisión entre pasadas.
      let stamp = 0;
      const tick = () => { stamp++; if (s.installed) s.raf = requestAnimationFrame(tick); };
      s.raf = requestAnimationFrame(tick);
      s.frameStamp = () => stamp;
      cleanups.push(() => cancelAnimationFrame(s.raf));
      // El composer puede crearse después de instalar: se revisa de vez en cuando.
      const poll = setInterval(wrapComposer, 1000);
      cleanups.push(() => clearInterval(poll));
    }
    requestRender(o.inputActiveMs); // primer dibujo garantizado

    return {
      requestRender,
      setVisible(v) { if (v && !s.visible) requestRender(); s.visible = !!v; },
      refreshComposer: wrapComposer,
      stats: () => ({ drawn: s.drawn, skipped: s.skipped, visible: s.visible }),
      uninstall() {
        if (!s.installed) return;
        s.installed = false;
        renderer.render = origRender;
        if (s.composer && s.composerRender) s.composer.render = s.composerRender;
        cleanups.splice(0).forEach(fn => fn());
      }
    };
  }

  return { version: '1.0.0', install, DEFAULTS: Object.assign({}, DEFAULTS) };
});
