/*!
 * EcoTwin · Menos ruido (divulgación progresiva)
 * Mueve opciones secundarias de «Diseña el escenario» dentro de «Opciones avanzadas»:
 * escenario extremo (El Niño), datos históricos / clima real y su nota.
 * Solo mueve elementos (conservan su id y sus eventos); no borra nada.
 */
(function () {
  'use strict';
  if (typeof document === 'undefined') return;

  function moveSecondaryOptions(doc) {
    const advanced = doc.querySelector('.control-card details.advanced-controls');
    if (!advanced || advanced.querySelector('.dc-group')) return false;
    const items = [doc.getElementById('ninoPreset'), doc.querySelector('.control-card .weather-row'), doc.getElementById('rainModelNote')].filter(Boolean);
    if (!items.length) return false;
    const group = doc.createElement('div');
    group.className = 'dc-group';
    const title = doc.createElement('p');
    title.className = 'dc-group-title';
    title.textContent = 'ESCENARIOS Y CLIMA';
    group.append(title, ...items);
    const summary = advanced.querySelector('summary');
    if (summary) summary.after(group); else advanced.prepend(group);
    const hint = summary && summary.querySelector('small');
    if (hint) hint.textContent = 'Escenarios, drenaje y prevención';
    return true;
  }

  const start = () => moveSecondaryOptions(document);
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start); else start();
  if (typeof window !== 'undefined') window.EcoTwinDeclutter = { moveSecondaryOptions };
})();
