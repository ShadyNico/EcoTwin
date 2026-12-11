/*!
 * EcoTwinRiskScale v1.0.0
 * Un solo criterio de riesgo por profundidad de agua para toda la app
 * (agente de riesgo, puntos inundados y centro de alertas).
 *
 * Umbrales de referencia habituales en gestión de riesgos por inundación:
 *   < 15 cm  bajo     · charcos
 *   15–30 cm medio    · el agua en movimiento puede hacer caer a una persona
 *   30–60 cm alto     · los autos pueden flotar
 *   ≥ 60 cm  crítico  · peligro para personas y vehículos
 * Las claves (bajo, medio, alto, critico) son las mismas que usa el centro de alertas.
 */
(function (root, factory) {
  'use strict';
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.EcoTwinRiskScale = api;
})(typeof window !== 'undefined' ? window : null, function () {
  'use strict';

  const LEVELS = Object.freeze([
    { key: 'bajo', label: 'Bajo', min: 0, color: '#3d8fd1', advice: 'Charcos: cuidado al caminar.' },
    { key: 'medio', label: 'Medio', min: 0.15, color: '#d99a1e', advice: 'No cruzar caminando si el agua corre.' },
    { key: 'alto', label: 'Alto', min: 0.3, color: '#e0662b', advice: 'Los autos pueden flotar. Evitar la zona.' },
    { key: 'critico', label: 'Crítico', min: 0.6, color: '#c2362b', advice: 'Peligro para personas y vehículos. Evacuar.' }
  ]);

  /** Nivel de riesgo para una profundidad en metros. */
  function levelFor(depth) {
    const d = Number(depth) || 0;
    let l = LEVELS[0];
    LEVELS.forEach(x => { if (d >= x.min) l = x; });
    return l;
  }

  return { version: '1.0.0', LEVELS, levelFor };
});
