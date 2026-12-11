/*!
 * EcoTwin · Almacenamiento compartido de reportes ciudadanos
 * -----------------------------------------------------------
 * Cumple la misma interfaz de almacenamiento que usa EcoTwinCitizenReports
 * (getItem / setItem), pero por dentro sincroniza con la API /api/reports:
 *
 *   - Al guardar: compara la lista nueva con la anterior y envía solo lo que
 *     cambió (crear, editar o borrar).
 *   - Cada 20 s (si la pestaña está visible) trae los reportes de las demás personas.
 *   - Si la API no existe (por ejemplo, con «npx http-server» en local), pasa a
 *     MODO LOCAL y funciona como antes: los reportes quedan en este navegador.
 *
 * Cada navegador tiene una clave anónima aleatoria; solo con ella se puede
 * editar o borrar lo propio. No se pide nombre, correo ni cuenta.
 */
(function (root, factory) {
  'use strict';
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.EcoTwinSharedReports = api;
})(typeof window !== 'undefined' ? window : null, function () {
  'use strict';

  const LOCAL_KEY = 'ecotwin-citizen-reports-v1';     // clave del modo local (la del módulo original)
  const CACHE_KEY = 'ecotwin-shared-reports-cache-v1'; // última lista compartida (para mostrar al instante)
  const TOKEN_KEY = 'ecotwin-author-token';

  const TEXTS = {
    shared: {
      callout: '🌐 Marca el punto en el mapa superior. Los reportes son públicos: las demás personas que abran la página los verán. No subas fotos con personas ni datos personales.',
      saved: 'Reporte publicado. Las demás personas lo verán en unos segundos. Recuerda: es una observación no verificada.',
      photoHint: 'JPG, PNG o WebP · máx. 5 MB. Se reduce y se publica junto al reporte.'
    },
    local: {
      callout: '📍 Marca el punto en el mapa superior. Modo local: el servidor de reportes no está disponible, así que se guardan solo en este navegador.',
      saved: 'Reporte guardado en este navegador. Recuerda: es una observación no verificada.',
      photoHint: 'JPG, PNG o WebP · máx. 5 MB. Se reduce y se queda en este dispositivo.'
    },
    connecting: {
      callout: '⏳ Conectando con los reportes compartidos…',
      saved: 'Reporte guardado. Recuerda: es una observación no verificada.',
      photoHint: 'JPG, PNG o WebP · máx. 5 MB.'
    }
  };

  function randomToken() {
    const bytes = new Uint8Array(16);
    if (typeof crypto !== 'undefined' && crypto.getRandomValues) crypto.getRandomValues(bytes);
    else for (let i = 0; i < bytes.length; i++) bytes[i] = Math.floor(Math.random() * 256);
    return [...bytes].map(b => b.toString(16).padStart(2, '0')).join('');
  }
  function parseList(text) {
    try { const v = JSON.parse(text || '[]'); return Array.isArray(v) ? v : []; } catch (e) { return []; }
  }

  /** Qué cambió entre dos listas de reportes (por id y fecha de actualización). */
  function diffReports(prev, next) {
    const before = new Map((prev || []).map(r => [r.id, r]));
    const after = new Map((next || []).map(r => [r.id, r]));
    const created = [], updated = [], removed = [];
    after.forEach((r, id) => {
      const old = before.get(id);
      if (!old) created.push(r);
      else if (old.updatedAt !== r.updatedAt || old.type !== r.type || old.description !== r.description || old.photo !== r.photo ||
        JSON.stringify(old.location) !== JSON.stringify(r.location)) updated.push({ before: old, after: r });
    });
    before.forEach((r, id) => { if (!after.has(id)) removed.push(r); });
    return { created, updated, removed };
  }

  function createStore(options) {
    const o = Object.assign({
      apiBase: '/api/reports', pollMs: 20000, fetchImpl: null, storage: null,
      onRemoteChange: null, onError: null, onModeChange: null,
      setInterval: (fn, ms) => setInterval(fn, ms), clearInterval: h => clearInterval(h),
      isVisible: () => typeof document === 'undefined' || !document.hidden
    }, options || {});
    const ls = o.storage || (typeof localStorage !== 'undefined' ? localStorage : { getItem: () => null, setItem: () => {} });
    const doFetch = o.fetchImpl || (typeof fetch === 'function' ? fetch.bind(typeof window !== 'undefined' ? window : globalThis) : null);

    let token = null;
    try { token = ls.getItem(TOKEN_KEY); } catch (e) { /* almacenamiento bloqueado */ }
    if (!/^[a-f0-9]{32,64}$/.test(token || '')) { token = randomToken(); try { ls.setItem(TOKEN_KEY, token); } catch (e) { /* noop */ } }

    let mode = 'connecting';
    let cache = parseList(safeGet(CACHE_KEY));
    const mine = new Set();          // reportes creados aquí que aún no volvieron del servidor
    let timer = null, queue = Promise.resolve();

    function safeGet(k) { try { return ls.getItem(k); } catch (e) { return null; } }
    function safeSet(k, v) { try { ls.setItem(k, v); } catch (e) { /* lleno o bloqueado */ } }
    const emit = (fn, arg) => { if (typeof fn === 'function') { try { fn(arg); } catch (e) { /* no romper la app */ } } };
    function setMode(m) { if (m !== mode) { mode = m; emit(o.onModeChange, m); } }

    async function request(method, path, body) {
      if (!doFetch) throw Object.assign(new Error('Sin conexión'), { network: true });
      let res;
      try {
        res = await doFetch(o.apiBase + (path || ''), {
          method, headers: Object.assign({ 'X-EcoTwin-Author': token }, body ? { 'Content-Type': 'application/json' } : {}),
          body: body ? JSON.stringify(body) : undefined, cache: 'no-store'
        });
      } catch (e) { throw Object.assign(new Error('No hay conexión con el servidor de reportes.'), { network: true }); }
      if (res.status === 204) return null;
      let data = null;
      try { data = await res.json(); } catch (e) { /* la ruta no es la API (p. ej. servidor estático) */ }
      if (!res.ok || !data) throw Object.assign(new Error((data && data.error) || 'El servidor de reportes respondió con un error.'), { status: res.status, noApi: !data || res.status === 404 || res.status === 503 });
      return data;
    }

    /** Trae la lista compartida. La primera vez decide si hay API (compartido) o no (local). */
    async function refresh() {
      if (mode === 'local') return false;
      try {
        const data = await request('GET', '');
        if (!data || !Array.isArray(data.reports)) throw Object.assign(new Error('Respuesta inesperada'), { noApi: true });
        const changed = JSON.stringify(data.reports) !== JSON.stringify(cache);
        cache = data.reports;
        data.reports.forEach(r => { if (r.mine) mine.delete(r.id); });
        safeSet(CACHE_KEY, JSON.stringify(cache));
        setMode('shared');
        if (changed) emit(o.onRemoteChange, cache);
        return true;
      } catch (e) {
        if (mode === 'connecting' && (e.noApi || e.network)) {
          cache = parseList(safeGet(LOCAL_KEY));
          setMode('local');
          stop();
          emit(o.onRemoteChange, cache);
        }
        return false;
      }
    }

    /** Envía al servidor lo que cambió. Se encadena para respetar el orden. */
    function sync(prev, next) {
      const { created, updated, removed } = diffReports(prev, next);
      created.forEach(r => mine.add(r.id));
      const ops = [
        ...created.map(r => () => request('POST', '', { id: r.id, type: r.type, description: r.description, location: r.location, photo: r.photo || null })),
        ...updated.map(({ before, after }) => () => request('PUT', '/' + encodeURIComponent(after.id), {
          type: after.type, description: after.description, location: after.location,
          ...(after.photo === before.photo ? {} : { photo: after.photo || null })
        })),
        ...removed.map(r => () => request('DELETE', '/' + encodeURIComponent(r.id)))
      ];
      if (!ops.length) return queue;
      queue = queue.then(async () => {
        for (const op of ops) {
          try { await op(); } catch (e) { emit(o.onError, e.message || 'No se pudo sincronizar el reporte.'); }
        }
        await refresh(); // la versión del servidor es la oficial (ids, fotos, permisos)
      });
      return queue;
    }

    // ---------- Interfaz de almacenamiento (la que usa el módulo de reportes) ----------
    function getItem(key) {
      if (key !== LOCAL_KEY) return safeGet(key);
      return JSON.stringify(mode === 'local' ? parseList(safeGet(LOCAL_KEY)) : cache);
    }
    function setItem(key, value) {
      if (key !== LOCAL_KEY) return safeSet(key, value);
      const next = parseList(value);
      if (mode === 'local') { safeSet(LOCAL_KEY, value); return; }
      const prev = cache;
      cache = next;                          // optimista: se ve al instante
      safeSet(CACHE_KEY, JSON.stringify(cache));
      sync(prev, next);
    }

    /** ¿Esta persona puede editar o borrar el reporte? */
    function canModify(report) {
      if (mode !== 'shared') return true;
      return !!report && (report.mine === true || mine.has(report.id));
    }

    function start() {
      const first = refresh();
      if (!timer) timer = o.setInterval(() => { if (mode !== 'local' && o.isVisible()) refresh(); }, o.pollMs);
      return first;
    }
    function stop() { if (timer) { o.clearInterval(timer); timer = null; } }

    return {
      getItem, setItem, canModify, refresh, start, stop,
      mode: () => mode,
      texts: () => TEXTS[mode] || TEXTS.connecting,
      whenIdle: () => queue
    };
  }

  return { createStore, diffReports, TEXTS, LOCAL_KEY, CACHE_KEY, TOKEN_KEY };
});
