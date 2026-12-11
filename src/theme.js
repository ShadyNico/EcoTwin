/*!
 * EcoTwin · Tema claro / oscuro
 * - Automático: sigue la configuración del dispositivo (prefers-color-scheme).
 * - Botón ☾ / ☀ junto a «Guardar escenario»: elige a mano y se recuerda en este navegador.
 * Se carga en <head> para aplicar el tema antes de dibujar la página (sin destello blanco).
 */
(function (root, factory) {
  'use strict';
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.EcoTwinTheme = api;
})(typeof window !== 'undefined' ? window : null, function () {
  'use strict';

  const KEY = 'ecotwin-theme';           // 'light' | 'dark' | (sin valor = automático)
  const QUERY = '(prefers-color-scheme: dark)';

  /** Tema a usar: lo elegido a mano o, si no hay elección, el del dispositivo. */
  function resolveTheme(saved, systemDark) {
    return saved === 'dark' || saved === 'light' ? saved : (systemDark ? 'dark' : 'light');
  }

  const ICONS = {
    moon: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8Z"/></svg>',
    sun: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" aria-hidden="true"><circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/></svg>'
  };

  function start(win) {
    const doc = win.document, html = doc.documentElement;
    const mq = win.matchMedia ? win.matchMedia(QUERY) : null;
    const read = () => { try { return win.localStorage.getItem(KEY); } catch (e) { return null; } };
    const write = v => { try { win.localStorage.setItem(KEY, v); } catch (e) { /* noop */ } };
    let button = null;

    function apply() {
      const theme = resolveTheme(read(), !!(mq && mq.matches));
      html.dataset.theme = theme;
      const meta = doc.querySelector('meta[name="theme-color"]');
      if (meta) meta.setAttribute('content', theme === 'dark' ? '#0b1114' : '#edf2f4');
      if (button) {
        const toDark = theme !== 'dark';
        button.innerHTML = toDark ? ICONS.moon : ICONS.sun;
        const label = toDark ? 'Cambiar a modo oscuro' : 'Cambiar a modo claro';
        button.title = label; button.setAttribute('aria-label', label);
      }
      return theme;
    }
    apply(); // antes de dibujar

    // Si no se eligió a mano, sigue al dispositivo cuando este cambia (p. ej. de noche)
    if (mq) { const f = () => { if (!read()) apply(); }; if (mq.addEventListener) mq.addEventListener('change', f); else if (mq.addListener) mq.addListener(f); }

    function addButton() {
      const save = doc.getElementById('saveScenario');
      if (!save || button) return;
      button = doc.createElement('button');
      button.type = 'button'; button.className = 'theme-toggle';
      button.addEventListener('click', () => { write(html.dataset.theme === 'dark' ? 'light' : 'dark'); apply(); });
      const group = doc.createElement('div'); group.className = 'page-heading-actions';
      save.parentNode.insertBefore(group, save);
      group.append(button, save);
      apply();
    }
    if (doc.readyState === 'loading') doc.addEventListener('DOMContentLoaded', addButton); else addButton();

    return { apply, set: v => { write(v); return apply(); }, current: () => html.dataset.theme };
  }

  if (typeof window !== 'undefined' && window.document) window.EcoTwinThemeControl = start(window);

  return { resolveTheme, KEY, QUERY };
});
