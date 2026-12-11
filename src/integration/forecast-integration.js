/*!
 * EcoTwin · Integración del pronóstico y la lluvia real
 * ------------------------------------------------------
 * Conecta los módulos entre sí usando SOLO interfaces pequeñas (ver ports.js):
 *
 *   SectorSource ─────────────▶ semáforo (SectorForecast)
 *   lluvia actual (RainFeed) ──▶ lluvia 3D (RainReceiver)
 *   SceneAccess + CityArea + Ambience ──▶ lluvia 3D
 *   RenderTarget + ActivitySignal[] ────▶ regulador de dibujo
 *
 * No lee variables de app.js (eso lo hace app-adapters.js) ni crea interfaz
 * propia: por eso `wireForecast` se puede probar en Node con objetos falsos.
 * Al final del archivo, `bootstrap` lo arranca en el navegador.
 */
(function (root, factory) {
  'use strict';
  const api = factory(root && root.EcoTwinPorts ? root.EcoTwinPorts : (typeof require === 'function' ? require('./ports.js') : null));
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.EcoTwinForecastIntegration = api;
})(typeof window !== 'undefined' ? window : null, function (Ports) {
  'use strict';

  const CITY_ID = 'santo-domingo';

  /** Extrae la lluvia de la ciudad desde el estado de la lluvia actual (RainFeed → RainReceiver). */
  function rainFromFeed(feedState, placeId) {
    if (!feedState || feedState.status !== 'ready' || !Array.isArray(feedState.list)) return null;
    const p = feedState.list.filter(x => x.id === (placeId || CITY_ID))[0];
    if (!p || p.status !== 'ok') return null;
    return { mmh: p.raining ? p.mmh : 0, label: p.label, place: 'Santo Domingo', time: p.time, cloudCover: p.cloudCover == null ? null : p.cloudCover };
  }

  function safe(log, name, fn) {
    try { return fn(); } catch (e) { if (log) log('[EcoTwin pronóstico] ' + name + ': ' + (e && e.message)); return null; }
  }

  /**
   * Conecta los módulos. Cada dependencia es una interfaz pequeña:
   * @param {object} d
   * @param {object} d.modules  fábricas: { LiveRain, EarlyWarning, LiveRain3D, RenderScheduler } (opcionales)
   * @param {object} d.hosts    contenedores: { liveRain, earlyWarning, overlay }
   * @param {object} d.ports    { sector: SectorSource, area: CityArea, ambience: Ambience,
   *                              scene: () => SceneAccess|null, render: () => RenderTarget|null,
   *                              activity: ActivitySignal[] }
   * @param {object} [d.leaflet] window.L para el mapa de localidades
   * @param {object} [d.timers]  { setInterval, clearInterval } (inyectable en pruebas)
   */
  function wireForecast(d) {
    const modules = d.modules || {}, hosts = d.hosts || {}, ports = d.ports || {};
    // Los temporizadores del navegador deben llamarse sin «this» ajeno; si se guardan como
    // métodos de otro objeto, Chrome lanza «Illegal invocation». Por eso se envuelven.
    const timers = d.timers || {
      setInterval: (fn, ms) => setInterval(fn, ms),
      clearInterval: h => clearInterval(h)
    };
    const log = d.log === undefined ? (typeof console !== 'undefined' ? console.warn.bind(console) : null) : d.log;
    const out = { liveRain: null, earlyWarning: null, rain3d: null, scheduler: null, limits: null, weather: null, satellite: null, realism: null, floodPoints: null, riskAgent: null };
    let realismWait = 0;
    const handles = [];
    let lastRain = null, lastSectorKey = null;

    // Lluvia actual → lluvia 3D (si el 3D aún no existe, se guarda y se aplica al crearlo)
    function forwardRain(feedState) {
      const rain = rainFromFeed(feedState);
      if (!rain) return;
      lastRain = rain;
      if (out.rain3d) out.rain3d.setRain(rain);
      if (out.weather) out.weather.setWeather(rain);
    }

    // 1) ¿Dónde llueve ahora?
    if (modules.LiveRain && hosts.liveRain) {
      out.liveRain = safe(log, 'lluvia actual', () => modules.LiveRain.create({ container: hosts.liveRain, L: d.leaflet, onChange: forwardRain }));
      if (out.liveRain) Ports.assertPort(out.liveRain, 'RainFeed').load();
    }

    // 2) Semáforo: sigue al SectorSource
    function syncSector() {
      if (!out.earlyWarning || !Ports.implementsPort(ports.sector, 'SectorSource')) return false;
      const s = ports.sector.current();
      if (!s || s.key === lastSectorKey) return false;
      lastSectorKey = s.key;
      out.earlyWarning.setSector({ name: s.name, lat: s.lat, lng: s.lng, radius: s.radius });
      out.earlyWarning.load();
      return true;
    }
    if (modules.EarlyWarning && hosts.earlyWarning) {
      out.earlyWarning = safe(log, 'semáforo', () => Ports.assertPort(modules.EarlyWarning.create({ container: hosts.earlyWarning }), 'SectorForecast'));
      syncSector();
    }

    // 2b) Agente de riesgo con reglas mejoradas: escenario + puntos inundados + pronóstico + alertas
    if (modules.RiskAgent && hosts.agentCard && Ports.implementsPort(ports.scenario, 'ScenarioSource')) {
      out.riskAgent = safe(log, 'agente de riesgo', () => modules.RiskAgent.create({
        card: hosts.agentCard,
        buildingsUrl: d.buildingsDataUrl || 'assets/santo-domingo-buildings.json',
        inputs: { current: () => {
          const base = ports.scenario.current() || {};
          const ew = out.earlyWarning && out.earlyWarning.getState ? out.earlyWarning.getState() : null;
          return Object.assign(base, {
            points: out.floodPoints ? out.floodPoints.getPoints() : [],
            forecast: ew && ew.result ? Object.assign({ status: ew.status }, ew.result) : null,
            liveRain: lastRain
          });
        } },
        onAlert: n => (out.floodPoints ? out.floodPoints.prepareAlert(n) : false),
        aiUrl: d.agentUrl === undefined ? '/api/agent' : d.agentUrl
      }));
    }

    // 3) Partes del 3D: se crean cuando SceneAccess / RenderTarget estén disponibles
    function tryStart3D() {
      const sceneAccess = typeof ports.scene === 'function' ? ports.scene() : null;
      if (modules.LiveRain3D && !out.rain3d && Ports.implementsPort(sceneAccess, 'SceneAccess')) {
        out.rain3d = safe(log, 'lluvia 3D', () => Ports.assertPort(modules.LiveRain3D.create({
          THREE: sceneAccess.THREE, scene: sceneAccess.scene, camera: sceneAccess.camera, controls: sceneAccess.controls,
          sunLight: ports.ambience ? ports.ambience.sunLight : null,
          mood: !modules.SceneWeather,   // el sol y la niebla los maneja el ambiente real
          overlay: hosts.overlay || null,
          bounds: Ports.implementsPort(ports.area, 'CityArea') ? () => ports.area.bounds() : null
        }), 'RainReceiver'));
        if (out.rain3d && lastRain) out.rain3d.setRain(lastRain);
      }

      // Ambiente real: sol a la hora real, cielo según el clima y calles mojadas
      const env = typeof ports.environment === 'function' ? ports.environment() : null;
      if (modules.SceneWeather && !out.weather && Ports.implementsPort(env, 'Environment')) {
        const sim = ports.simulation;
        out.weather = safe(log, 'ambiente real', () => Ports.assertPort(modules.SceneWeather.create(Object.assign({}, env, {
          simulation: Ports.implementsPort(sim, 'SimulationState') ? () => sim.current() : null,
          onChange: () => { if (out.scheduler) out.scheduler.requestRender(); }
        })), 'WeatherReceiver'));
        if (out.weather && lastRain) out.weather.setWeather(lastRain);
      }

      // Foto satelital en el suelo (necesita el terreno)
      if (modules.SatelliteGround && !out.satellite && env && env.terrain) {
        out.satellite = safe(log, 'foto satelital', () => modules.SatelliteGround.create({
          THREE: env.THREE, renderer: env.renderer, terrain: env.terrain, cityRoot: env.cityRoot,
          toolbar: hosts.toolbar || null, overlay: hosts.overlay || null,
          onChange: () => { if (out.scheduler) out.scheduler.requestRender(); }
        }));
      }

      // Ciudad más real: alturas de OSM, techos típicos y vegetación tropical.
      // Espera a que exista la vegetación original (o ~10 s) para reemplazarla en su lugar.
      if (modules.CityRealism && !out.realism && env && env.buildings && env.terrain && (env.vegetation.length || ++realismWait > 20)) {
        out.realism = safe(log, 'realismo urbano', () => modules.CityRealism.create({
          THREE: env.THREE, scene: env.scene, buildings: env.buildings, terrain: env.terrain, vegetation: env.vegetation,
          dataUrl: d.buildingsDataUrl || 'assets/santo-domingo-buildings.json', overlay: hosts.overlay || null, log,
          onChange: () => { if (out.scheduler) out.scheduler.requestRender(); }
        }));
      }

      // ¿Dónde se inundó? Puntos inundados con coordenadas reales
      if (modules.FloodPoints && !out.floodPoints && hosts.floodPoints && Ports.implementsPort(sceneAccess, 'SceneAccess') && Ports.implementsPort(ports.flood, 'FloodSource')) {
        out.floodPoints = safe(log, 'puntos inundados', () => modules.FloodPoints.create({
          container: hosts.floodPoints, source: ports.flood, placesUrl: d.placesDataUrl || 'assets/santo-domingo-places.json',
          THREE: sceneAccess.THREE, scene: sceneAccess.scene, camera: sceneAccess.camera, controls: sceneAccess.controls,
          stage: hosts.overlay || null,
          alerts: Ports.implementsPort(ports.alerts, 'AlertTarget') ? ports.alerts : null,
          onChange: () => { if (out.scheduler) out.scheduler.requestRender(); }
        }));
      }

      // Límites de cámara: que la ciudad siempre llene la vista y la rueda no aleje el mapa sin querer
      if (modules.CameraLimits && !out.limits && Ports.implementsPort(sceneAccess, 'SceneAccess') && Ports.implementsPort(ports.area, 'CityArea')) {
        out.limits = safe(log, 'límites de cámara', () => modules.CameraLimits.install({
          camera: sceneAccess.camera, controls: sceneAccess.controls,
          bounds: () => ports.area.bounds(), element: hosts.overlay || null
        }));
      }

      const target = typeof ports.render === 'function' ? ports.render() : null;
      if (modules.RenderScheduler && !out.scheduler && Ports.implementsPort(target, 'RenderTarget')) {
        const rainActivity = { isBusy: () => !!(out.rain3d && out.rain3d.isActive()) };
        const busy = Ports.anyBusy((ports.activity || []).concat(rainActivity));
        out.scheduler = safe(log, 'rendimiento 3D', () => modules.RenderScheduler.install({
          renderer: target.renderer, camera: target.camera, controls: target.controls,
          composer: target.composer, isBusy: busy.isBusy
        }));
      }
      const need3D = (modules.LiveRain3D && !out.rain3d) || (modules.RenderScheduler && !out.scheduler) || (modules.CameraLimits && !out.limits) || (modules.SceneWeather && !out.weather) || (modules.SatelliteGround && !out.satellite) || (modules.CityRealism && !out.realism) || (modules.FloodPoints && hosts.floodPoints && !out.floodPoints);
      return !need3D;
    }

    // Revisiones periódicas: cambio de sector y espera del 3D (máx. ~60 s)
    if (out.earlyWarning) handles.push(timers.setInterval(syncSector, d.sectorPollMs || 500));
    if (!tryStart3D()) {
      let tries = 0;
      const h = timers.setInterval(() => { if (tryStart3D() || ++tries > 120) timers.clearInterval(h); }, 500);
      handles.push(h);
    }

    out.syncSector = syncSector;
    out.tryStart3D = tryStart3D;
    // Consulta bajo demanda usada por «Clima real actual». Devuelve el dato
    // puntual de la ciudad (no del sector seleccionado) y evita dejar gotas
    // viejas visibles si Open-Meteo no responde.
    out.refreshCityRain = async () => {
      if (!out.liveRain) return null;
      await out.liveRain.load();
      const feed = out.liveRain.getState();
      const city = feed && feed.status === 'ready' && Array.isArray(feed.list)
        ? feed.list.find(p => p.id === CITY_ID && p.status === 'ok') : null;
      if (!city && out.rain3d) out.rain3d.setRain(null);
      return city || null;
    };
    out.stop = () => handles.splice(0).forEach(h => timers.clearInterval(h));
    return out;
  }

  /** Arranque en el navegador: une los adaptadores de app.js con los módulos. */
  function bootstrap(win) {
    const A = win.EcoTwinAppAdapters, doc = win.document;
    if (!A || !doc) return null;
    return wireForecast({
      modules: {
        LiveRain: win.EcoTwinLiveRain, EarlyWarning: win.EcoTwinEarlyWarning,
        LiveRain3D: win.EcoTwinLiveRain3D, RenderScheduler: win.EcoTwinRenderScheduler,
        CameraLimits: win.EcoTwinCameraLimits, SceneWeather: win.EcoTwinSceneWeather,
        SatelliteGround: win.EcoTwinSatelliteGround, CityRealism: win.EcoTwinCityRealism,
        FloodPoints: win.EcoTwinFloodPoints, RiskAgent: win.EcoTwinRiskAgent
      },
      hosts: { liveRain: doc.getElementById('liveRain'), earlyWarning: doc.getElementById('earlyWarning'), overlay: A.mapOverlay(), toolbar: doc.querySelector('.map-tools'), floodPoints: doc.getElementById('floodPoints'), agentCard: doc.getElementById('agentCard') },
      ports: {
        sector: A.sectorSource(), area: A.cityArea(), ambience: A.ambience(),
        scene: A.sceneAccess, render: A.renderTarget,
        environment: A.environment, simulation: A.simulationState(), flood: A.floodState(), alerts: A.alertCenter(), scenario: A.scenarioState(),
        activity: [A.simulationActivity(), A.gestureActivity()]
      },
      leaflet: win.L
    });
  }

  if (typeof window !== 'undefined' && typeof document !== 'undefined') {
    const start = () => {
      window.EcoTwinForecast = bootstrap(window);
      // Navegación por secciones: al mostrar «Clima ahora», reencuadrar su mapa
      window.addEventListener('ecotwin:section-shown', e => {
        const f = window.EcoTwinForecast;
        if (e.detail && e.detail.id === 'clima-ahora' && f && f.liveRain && f.liveRain.fitMap) f.liveRain.fitMap();
      });
    };
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start); else start();
  }

  return { wireForecast, bootstrap, rainFromFeed };
});
