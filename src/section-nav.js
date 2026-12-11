/*!
 * EcoTwinSectionNav v1.0.0
 * Muestra UNA sección a la vez (Clima ahora · Tu sector · Simulación · Respuesta)
 * con sus íconos al costado (barra lateral) y, en celular, en una barra fija abajo.
 *
 * - La dirección cambia (#clima-ahora, #tu-sector, #simulacion, #respuesta), así que el
 *   botón «atrás» del navegador funciona y se puede compartir el enlace a una sección.
 * - Si la app quiere mostrar algo de otra sección (p. ej. «Ver en el mapa» hace
 *   scrollIntoView del mapa 3D), primero se cambia a esa sección automáticamente.
 * - Al cambiar de sección se avisa con un evento de redimensionado para que el 3D y
 *   los mapas se ajusten al nuevo tamaño, y con el evento «ecotwin:section-shown».
 */
(function (root, factory) {
  'use strict';
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.EcoTwinSectionNav = api;
})(typeof window !== 'undefined' ? window : null, function () {
  'use strict';

  // Íconos y nombres cortos de cada sección (los títulos largos están en index.html)
  const META = {
    'clima-ahora': { icon: '🌦️', short: 'Clima' },
    'tu-sector': { icon: '📍', short: 'Sector' },
    'simulacion': { icon: '🌊', short: 'Simular' },
    'respuesta': { icon: '🤝', short: 'Actuar' }
  };

  /**
   * ¿Qué sección mostrar para un #hash? Acepta el id de la sección o el id de
   * cualquier elemento que esté dentro de ella (p. ej. #escenarios → Simulación).
   * `sections`: [{ id, has(elementId) }]. Devuelve el id o null.
   */
  function sectionForHash(hash, sections) {
    const id = decodeURIComponent(String(hash || '').replace(/^#/, ''));
    if (!id) return null;
    const direct = sections.find(s => s.id === id);
    if (direct) return direct.id;
    const owner = sections.find(s => s.has(id));
    return owner ? owner.id : null;
  }

  /** Vecinos para los botones «anterior / siguiente». */
  function neighbours(ids, current) {
    const i = ids.indexOf(current);
    return { prev: i > 0 ? ids[i - 1] : null, next: i >= 0 && i < ids.length - 1 ? ids[i + 1] : null };
  }

  function create(options) {
    const o = Object.assign({ document: null, defaultId: null, sidebar: null }, options || {});
    const doc = o.document || document, win = doc.defaultView;
    const groups = [...doc.querySelectorAll('.page-group[id]')];
    if (groups.length < 2) return null;
    const ids = groups.map(g => g.id);
    const titleOf = g => { const h = g.querySelector('.page-group-title'); return h ? h.textContent.trim() : g.id; };
    const metaOf = id => META[id] || { icon: '•', short: id };
    const sections = groups.map(g => ({ id: g.id, has: elId => { const e = doc.getElementById(elId); return !!e && g.contains(e); } }));
    let current = null;
    const reduceMotion = () => !!(win.matchMedia && win.matchMedia('(prefers-reduced-motion: reduce)').matches);

    doc.body.classList.add('has-section-nav');

    // ---------- Menú lateral (escritorio) y barra inferior (celular) ----------
    function buildNav(cls, label) {
      const nav = doc.createElement('nav');
      nav.className = 'sec-nav ' + cls;
      nav.setAttribute('aria-label', label);
      groups.forEach(g => {
        const m = metaOf(g.id), a = doc.createElement('a');
        a.className = 'sec-nav-item'; a.href = '#' + g.id; a.dataset.section = g.id;
        a.title = titleOf(g); a.setAttribute('aria-controls', g.id);
        a.innerHTML = `<span class="sec-nav-icon" aria-hidden="true">${m.icon}</span><span class="sec-nav-label"></span>`;
        a.querySelector('.sec-nav-label').textContent = cls === 'sec-bar' ? m.short : titleOf(g);
        nav.append(a);
      });
      return nav;
    }
    const side = buildNav('sec-side', 'Secciones');
    const sidebar = o.sidebar || doc.querySelector('.sidebar');
    if (sidebar) {
      const label = doc.createElement('div'); label.className = 'side-label sec-side-title'; label.textContent = 'SECCIONES';
      const oldNav = sidebar.querySelector('nav:not(.sec-nav)');
      const anchor = sidebar.querySelector('.nav-title') || oldNav;
      if (anchor) anchor.after(label, side); else sidebar.append(label, side);
    }
    const bar = buildNav('sec-bar', 'Secciones');
    doc.body.append(bar);

    // ---------- Botones «anterior / siguiente» al final de cada sección ----------
    groups.forEach(g => {
      const { prev, next } = neighbours(ids, g.id);
      const pager = doc.createElement('div'); pager.className = 'sec-pager';
      const link = (to, dir) => {
        const a = doc.createElement('a'); a.className = 'sec-pager-link sec-pager-' + dir; a.href = '#' + to;
        const m = metaOf(to), t = titleOf(groups[ids.indexOf(to)]);
        const small = doc.createElement('small'); small.textContent = dir === 'prev' ? '← Anterior' : 'Siguiente →';
        const b = doc.createElement('b'); b.textContent = `${m.icon} ${t}`;
        a.append(small, b);
        return a;
      };
      if (prev) pager.append(link(prev, 'prev')); else pager.append(doc.createElement('span'));
      if (next) pager.append(link(next, 'next'));
      g.append(pager);
    });

    // ---------- Mostrar una sección ----------
    function show(id, opts) {
      const o2 = Object.assign({ scroll: true, focus: false, updateHash: true }, opts || {});
      if (!ids.includes(id)) return false;
      const changed = id !== current;
      current = id;
      groups.forEach(g => { g.hidden = g.id !== id; });
      doc.querySelectorAll('.sec-nav-item').forEach(a => {
        const on = a.dataset.section === id;
        a.classList.toggle('is-active', on);
        if (on) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current');
      });
      if (o2.updateHash && win.location.hash !== '#' + id && win.history && win.history.pushState) {
        win.history.pushState(null, '', '#' + id);
      }
      if (changed) {
        // El 3D y los mapas necesitan conocer su nuevo tamaño al hacerse visibles
        win.requestAnimationFrame(() => {
          win.dispatchEvent(new win.Event('resize'));
          win.dispatchEvent(new win.CustomEvent('ecotwin:section-shown', { detail: { id } }));
        });
      }
      if (o2.scroll) {
        const main = doc.querySelector('.main-content') || doc.body;
        const top = main.getBoundingClientRect().top + win.scrollY;
        win.scrollTo({ top: Math.max(0, top), behavior: reduceMotion() ? 'auto' : 'smooth' });
      }
      if (o2.focus) { const h = groups[ids.indexOf(id)].querySelector('.page-group-title'); if (h) { h.tabIndex = -1; h.focus({ preventScroll: true }); } }
      return true;
    }

    // Clics en el menú, la barra y los botones anterior/siguiente
    doc.addEventListener('click', e => {
      const a = e.target.closest && e.target.closest('a[href^="#"]');
      if (!a) return;
      const id = sectionForHash(a.getAttribute('href'), sections);
      if (!id) return;
      const hash = a.getAttribute('href').slice(1);
      e.preventDefault();
      show(id, { focus: a.classList.contains('sec-pager-link'), scroll: hash === id });
      if (hash !== id) { const t = doc.getElementById(hash); if (t) t.scrollIntoView({ behavior: reduceMotion() ? 'auto' : 'smooth', block: 'start' }); }
    });

    // «Atrás» / «adelante» del navegador
    win.addEventListener('popstate', () => { const id = sectionForHash(win.location.hash, sections); show(id || ids[0], { updateHash: false }); });

    // Si la app pide mostrar algo de otra sección (scrollIntoView), primero se cambia a ella
    const proto = win.Element && win.Element.prototype;
    if (proto && proto.scrollIntoView && !proto.scrollIntoView.__ecotwinSections) {
      const original = proto.scrollIntoView;
      const patched = function () {
        const g = this.closest && this.closest('.page-group[id]');
        if (g && g.hidden) {
          show(g.id, { scroll: false });
          const el = this, args = arguments;
          return win.requestAnimationFrame(() => original.apply(el, args));
        }
        return original.apply(this, arguments);
      };
      patched.__ecotwinSections = true;
      proto.scrollIntoView = patched;
    }

    // Sección inicial: la del enlace (#…) o la primera
    show(sectionForHash(win.location.hash, sections) || o.defaultId || ids[0], { scroll: false, updateHash: false });

    return { show, current: () => current, ids: () => ids.slice() };
  }

  if (typeof window !== 'undefined' && typeof document !== 'undefined') {
    const start = () => { window.EcoTwinSections = create(); };
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start); else start();
  }

  return { create, sectionForHash, neighbours, META };
});
