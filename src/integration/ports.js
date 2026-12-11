/*!
 * EcoTwin · Interfaces (puertos) de la integración del pronóstico
 * ----------------------------------------------------------------
 * Principio de segregación de interfaces (ISP): cada módulo depende SOLO de la
 * interfaz pequeña que necesita, nunca de toda la app. Aquí se definen esos
 * contratos (qué miembros deben existir) y utilidades para comprobarlos.
 *
 *   SectorSource    current()                       → { key, name, lat, lng, radius } | null
 *   CityArea        bounds()                        → { minX, maxX, minZ, maxZ, baseY }
 *   SceneAccess     THREE, scene, camera, controls  → lo mínimo para dibujar en el 3D
 *   Ambience        sunLight                        → luz que se atenúa cuando llueve
 *   RenderTarget    renderer, camera, controls, composer()
 *   ActivitySignal  isBusy()                        → true mientras algo se anima
 *   RainReceiver    setRain({ mmh, label, place, time })
 *   RainFeed        load(), getState()              → lluvia actual por localidad
 *   SectorForecast  setSector(sector), load()       → semáforo del sector
 */
(function (root, factory) {
  'use strict';
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.EcoTwinPorts = api;
})(typeof window !== 'undefined' ? window : null, function () {
  'use strict';

  const PORTS = Object.freeze({
    SectorSource: ['current'],
    CityArea: ['bounds'],
    SceneAccess: ['THREE', 'scene', 'camera', 'controls'],
    Ambience: ['sunLight'],
    RenderTarget: ['renderer', 'camera', 'controls', 'composer'],
    ActivitySignal: ['isBusy'],
    RainReceiver: ['setRain'],
    RainFeed: ['load', 'getState'],
    SectorForecast: ['setSector', 'load'],
    Environment: ['THREE', 'scene', 'renderer', 'roads'],
    SimulationState: ['current'],
    WeatherReceiver: ['setWeather'],
    FloodSource: ['current'],
    AlertTarget: ['prepareFor'],
    ScenarioSource: ['current']
  });

  /** ¿El objeto ofrece todos los miembros de la interfaz? (no importa qué más tenga) */
  function implementsPort(obj, port) {
    const members = PORTS[port];
    if (!members) throw new Error('Interfaz desconocida: ' + port);
    return !!obj && members.every(m => obj[m] !== undefined && obj[m] !== null);
  }

  /** Igual que implementsPort, pero lanza un error claro si falta algo. */
  function assertPort(obj, port) {
    if (!implementsPort(obj, port)) {
      const missing = (PORTS[port] || []).filter(m => !obj || obj[m] === undefined || obj[m] === null);
      throw new Error(`No cumple la interfaz ${port}: falta ${missing.join(', ')}.`);
    }
    return obj;
  }

  /** Combina varias ActivitySignal en una sola: está ocupada si alguna lo está. */
  function anyBusy(signals) {
    const list = (signals || []).filter(s => implementsPort(s, 'ActivitySignal'));
    return { isBusy: () => list.some(s => { try { return !!s.isBusy(); } catch (e) { return false; } }) };
  }

  return { PORTS, implementsPort, assertPort, anyBusy };
});
