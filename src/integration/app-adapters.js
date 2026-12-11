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
  /* global state, scene, camera, orbit, renderer, composer, sunLight, sky, roadsMesh, terrainMesh, cityRoot, buildingsMesh, vegetationMeshes, waterRuns, sectorFloodRadius, maxFloodDepth, groundAt, buildingZones, responseCenter, baseFloodDepth, forecast, citizenReports, cityWidth, cityDepth, cityBaseY, gestureControls */
  const app = {
    state: () => (typeof state !== 'undefined' ? state : null),
    scene: () => (typeof scene !== 'undefined' ? scene : null),
    camera: () => (typeof camera !== 'undefined' ? camera : null),
    controls: () => (typeof orbit !== 'undefined' ? orbit : null),
    renderer: () => (typeof renderer !== 'undefined' ? renderer : null),
    composer: () => (typeof composer !== 'undefined' ? composer : null),
    sunLight: () => (typeof sunLight !== 'undefined' ? sunLight : null),
    sky: () => (typeof sky !== 'undefined' ? sky : null),
    roads: () => (typeof roadsMesh !== 'undefined' ? roadsMesh : null),
    terrain: () => (typeof terrainMesh !== 'undefined' ? terrainMesh : null),
    cityRoot: () => (typeof cityRoot !== 'undefined' ? cityRoot : null),
    buildings: () => (typeof buildingsMesh !== 'undefined' ? buildingsMesh : null),
    vegetation: () => (typeof vegetationMeshes !== 'undefined' && Array.isArray(vegetationMeshes) ? vegetationMeshes : []),
    baseY: () => (typeof cityBaseY !== 'undefined' ? cityBaseY : 0),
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

  /** Environment: lo que necesita el ambiente real (cielo, luces y calles). null hasta que existan. */
  function environment() {
    const THREE = app.THREE(), sc = app.scene(), r = app.renderer(), roads = app.roads();
    if (!THREE || !sc || !r || !roads) return null;
    let hemi = null;
    sc.traverse(o => { if (!hemi && o.isHemisphereLight) hemi = o; });
    return { THREE, scene: sc, renderer: r, sky: app.sky(), sunLight: app.sunLight(), hemiLight: hemi, roads: [roads], terrain: app.terrain(), cityRoot: app.cityRoot(), baseY: app.baseY(),
      buildings: app.buildings(), vegetation: app.vegetation() };
  }

  /** SimulationState: intensidad y avance de la simulación (para mojar las calles). */
  function simulationState() {
    return { current: () => { const st = app.state(); return st ? { active: !!st.running, intensity: Number(st.rain) || 0, progress: Number(st.progress) || 0 } : null; } };
  }

  /** FloodSource: dónde hay agua en la simulación (solo lectura). */
  function floodState() {
    return {
      current: () => {
        const st = app.state(); if (!st) return null;
        const area = st.selectedArea, p = Number(st.progress) || 0;
        const depth = typeof maxFloodDepth === 'function' ? maxFloodDepth() * Math.pow(p, 1.16) : 0;
        const r = typeof sectorFloodRadius !== 'undefined' ? sectorFloodRadius : 0;
        const runs = (typeof waterRuns !== 'undefined' && Array.isArray(waterRuns) ? waterRuns : [])
          .filter(w => w && w.floodRadius > 0)
          .map(w => ({ x: w.x, z: w.z, radius: w.floodRadius, depth: w.localDepth || 0, y: w.baseY }));
        let sector = null;
        if (area && r > 1) {
          let y = 0; try { y = typeof groundAt === 'function' ? groundAt(area.x, area.z) : 0; } catch (e) { y = 0; }
          sector = { x: area.x, z: area.z, radius: r, depth: depth * 0.92, y };
        }
        return { progress: p, running: !!st.running, water: st.water !== false, sector, runs,
          zones: typeof buildingZones !== 'undefined' && Array.isArray(buildingZones) ? buildingZones : [] };
      }
    };
  }

  /** ScenarioSource: el escenario actual para el agente de riesgo (solo lectura). */
  function scenarioState() {
    return {
      current: () => {
        const st = app.state(); if (!st) return null;
        const d = app.doc(), area = st.selectedArea || null;
        const safeCall = fn => { try { return fn(); } catch (e) { return null; } };
        const maxDepth = typeof maxFloodDepth === 'function' ? safeCall(() => maxFloodDepth()) : 0;
        const zones = typeof forecast === 'function' ? safeCall(() => forecast(maxDepth).count) : 0;
        const label = d && d.getElementById('selectedLocation');
        let reports = [];
        const cr = typeof citizenReports !== 'undefined' ? citizenReports : null;
        if (cr && typeof cr.getReports === 'function' && area) {
          reports = (safeCall(() => cr.getReports()) || []).filter(r => r.location && Math.hypot(r.location.x - area.x, r.location.z - area.z) <= area.radius);
        }
        const rc = typeof responseCenter !== 'undefined' ? responseCenter : null;
        return {
          scenario: {
            maxDepth: maxDepth || 0, baseDepth: typeof baseFloodDepth === 'function' ? safeCall(() => baseFloodDepth()) || 0 : 0,
            rain: st.rain, duration: st.duration, drain: st.drain, blockage: st.blockage,
            permeable: st.permeable, rainGardens: st.rainGardens, drainUpgrade: st.drainUpgrade,
            running: !!st.running, progress: st.progress,
            sectorName: label ? label.textContent.trim() : '', area: area ? { x: area.x, z: area.z, radius: area.radius } : null
          },
          zones: zones || 0, reports,
          alerts: rc && typeof rc.getHistory === 'function' ? safeCall(() => rc.getHistory()) || [] : []
        };
      }
    };
  }

  /** AlertTarget: prepara una alerta en el centro de alertas (módulo de Daya) para una zona concreta. */
  function alertCenter() {
    return {
      prepareFor: (zone, scenario) => {
        const rc = typeof responseCenter !== 'undefined' ? responseCenter : null;
        if (!rc || typeof rc.setContext !== 'function' || typeof rc.prepareAlert !== 'function') return { ok: false };
        const st = app.state() || {};
        rc.setContext({
          sector: zone,
          scenario: Object.assign({ durationHours: st.duration, progress: st.progress, rain: st.rain }, scenario),
          mitigations: { permeable: st.permeable, gardens: st.rainGardens, drainUpgrade: st.drainUpgrade }
        });
        const ev = rc.prepareAlert();
        return { ok: !!ev, event: ev, element: typeof rc.getElement === 'function' ? rc.getElement() : null };
      }
    };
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

  return { sectorSource, cityArea, sceneAccess, ambience, environment, simulationState, floodState, alertCenter, scenarioState, renderTarget, simulationActivity, gestureActivity, mapOverlay };
});
