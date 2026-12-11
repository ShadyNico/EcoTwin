/*!
 * EcoTwin · Hojas desde abajo (bottom sheets) en celular
 * Todo <details data-sheet> (p. ej. «Más detalles» y «Ver avisos oficiales» del semáforo)
 * se abre en celular como una hoja que sube desde abajo, sobre un fondo oscurecido.
 * Se cierra tocando el fondo, con el ✕ de su título, con Esc o con «atrás» del teléfono.
 * En pantallas grandes no cambia nada: se abre dentro de la página como siempre.
 */
(function (root, factory) {
  'use strict';
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.EcoTwinBottomSheet = api;
})(typeof window !== 'undefined' ? window : null, function () {
  'use strict';

  const MOBILE = '(max-width: 640px)';

  function install(doc) {
    const win = doc.defaultView;
    const mobile = () => !!(win.matchMedia && win.matchMedia(MOBILE).matches);
    let openSheet = null;

    const backdrop = doc.createElement('div');
    backdrop.className = 'sheet-backdrop';
    backdrop.hidden = true;
    doc.body.append(backdrop);

    function setOpen(d) {
      openSheet = d;
      d.classList.add('is-sheet');
      backdrop.hidden = false;
      doc.body.classList.add('sheet-open');
      // «atrás» del teléfono cierra la hoja en vez de salir de la sección
      if (win.history && win.history.pushState) win.history.pushState({ ecotwinSheet: true }, '');
      const s = d.querySelector('summary'); if (s) s.focus({ preventScroll: true });
    }
    function clear(fromHistory) {
      const d = openSheet;
      openSheet = null;
      backdrop.hidden = true;
      doc.body.classList.remove('sheet-open');
      if (d) { d.classList.remove('is-sheet'); if (d.open) d.open = false; }
      if (!fromHistory && win.history && win.history.state && win.history.state.ecotwinSheet) win.history.back();
    }

    doc.addEventListener('toggle', e => {
      const d = e.target;
      if (!d || d.tagName !== 'DETAILS' || !d.hasAttribute('data-sheet')) return;
      if (d.open && mobile()) { if (openSheet && openSheet !== d) clear(); setOpen(d); }
      else if (!d.open && openSheet === d) clear();
    }, true);

    backdrop.addEventListener('click', () => clear());
    doc.addEventListener('keydown', e => { if (e.key === 'Escape' && openSheet) clear(); });
    win.addEventListener('popstate', () => { if (openSheet) clear(true); });
    // Si la pantalla se agranda con una hoja abierta, vuelve a ser un panel normal
    if (win.matchMedia) {
      const mq = win.matchMedia(MOBILE);
      const onChange = () => { if (!mq.matches && openSheet) { const d = openSheet; clear(true); d.open = true; } };
      if (mq.addEventListener) mq.addEventListener('change', onChange); else if (mq.addListener) mq.addListener(onChange);
    }
    return { close: () => clear(), isOpen: () => !!openSheet };
  }

  if (typeof document !== 'undefined') {
    const start = () => { window.EcoTwinSheets = install(document); };
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start); else start();
  }

  return { install, MOBILE };
});
