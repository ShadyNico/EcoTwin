/*!
 * EcoTwin · Adaptadores de app.js
 * --------------------------------
 * ÚNICO archivo que lee las variables globales de app.js. Cada función entrega
 * UNA interfaz pequeña de src/integration/ports.js; así el resto de la
 * integración no conoce app.js y se puede probar con objetos falsos.
 *
 * Si app.js cambia el nombre de una variable, solo se ajusta este archivo.
 * Cada adaptador devuelve null mientras su parte de la app no está lista
 * (por ejemplo, el 3D carga de forma asíncrona).
 */
(function (root, factory) {
  'use strict';
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.EcoTwinAppAdapters = api;
})(typeof window !== 'undefined' ? window : null, function () {
  'use strict';

  // Lectura segura de las variables de app.js (declaradas con let/const en el ámbito global).
  /* global state, scene, camera, orbit, renderer, composer, sunLight, cityWidth, cityDepth, cityBaseY, gestureControls */
  const app = {
    state: () => (typeof state !== 'undefined' ? state : null),
    scene: () => (typeof scene !== 'undefined' ? scene : null),
    camera: () => (typeof camera !== 'undefined' ? camera : null),
    controls: () => (typeof orbit !== 'undefined' ? orbit : null),
    renderer: () => (typeof renderer !== 'undefined' ? renderer : null),
    composer: () => (typeof composer !== 'undefined' ? composer : null),
    sunLight: () => (typeof sunLight !== 'undefined' ? sunLight : null),
    gestures: () => (typeof gestureControls !== 'undefined' ? gestureControls : null),
    THREE: () => (typeof window !== 'undefined' && window.THREE) || null,
    doc: () => (typeof document !== 'undefined' ? document : null)
  };

  /** SectorSource: el sector que la persona eligió en el mapa. */
  function sectorSource() {
    return {
      current() {
        const st = app.state();
        const a = st && st.selectedArea;
        if (!a || !isFinite(a.lat) || !isFinite(a.lng)) return null;
        const d = app.doc(), label = d && d.getElementById('selectedLocation');
        return {
          key: [a.lat.toFixed(5), a.lng.toFixed(5), a.radius].join('|'),
          name: (label && label.textContent.trim()) || 'Sector seleccionado',
          lat: a.lat, lng: a.lng, radius: a.radius
        };
      }
    };
  }

  /** CityArea: límites de todo el modelo de Santo Domingo (centrado en 0,0). */
  function cityArea() {
    return {
      bounds() {
        const w = typeof cityWidth !== 'undefined' ? cityWidth : 3000;
        const d = typeof cityDepth !== 'undefined' ? cityDepth : 3000;
        const y = typeof cityBaseY !== 'undefined' ? cityBaseY : 0;
        return { minX: -w / 2, maxX: w / 2, minZ: -d / 2, maxZ: d / 2, baseY: y };
      }
    };
  }

  /** SceneAccess: lo mínimo para dibujar en el 3D (null hasta que el 3D esté listo). */
  function sceneAccess() {
    const THREE = app.THREE(), sc = app.scene(), cam = app.camera(), ctl = app.controls();
    return THREE && sc && cam && ctl ? { THREE, scene: sc, camera: cam, controls: ctl } : null;
  }

  /** Ambience: la luz del sol, que se atenúa cuando llueve. */
  function ambience() {
    return { get sunLight() { return app.sunLight(); } };
  }

  /** RenderTarget: lo que necesita el regulador de dibujo (null hasta que exista el renderer). */
  function renderTarget() {
    const r = app.renderer(), cam = app.camera(), ctl = app.controls();
    return r && cam && ctl ? { renderer: r, camera: cam, controls: ctl, composer: app.composer } : null;
  }

  /** ActivitySignal: la simulación de lluvia está en curso. */
  function simulationActivity() {
    return { isBusy: () => { const st = app.state(); return !!(st && st.running); } };
  }

  /** ActivitySignal: el control por manos (cámara) está activo. */
  function gestureActivity() {
    return { isBusy: () => { const g = app.gestures(); return !!(g && typeof g.isActive === 'function' && g.isActive()); } };
  }

  /** Elemento del escenario 3D donde se muestran avisos superpuestos. */
  function mapOverlay() {
    const d = app.doc();
    return d ? d.querySelector('.map-stage') : null;
  }

  return { sectorSource, cityArea, sceneAccess, ambience, renderTarget, simulationActivity, gestureActivity, mapOverlay };
});
