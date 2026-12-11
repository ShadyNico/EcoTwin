/*!
 * EcoTwinSatelliteGround v1.0.0
 * Pone una foto satelital real de Santo Domingo sobre el suelo del mapa 3D.
 *
 *  - Arma la foto con mosaicos (tiles) de la zona exacta del modelo y la usa como textura del terreno.
 *  - Fuente principal: Esri World Imagery (alta resolución). Si falla: Sentinel-2 cloudless (EOX, 10 m).
 *  - Botón «Satélite» junto a las capas del mapa, créditos visibles y preferencia recordada.
 *  - Al apagarlo, el terreno vuelve exactamente a como estaba.
 * No modifica app.js: recibe el terreno y el resto por parámetro.
 * Convención del modelo (igual que app.js): x = este, z = −norte, 1 unidad = 1 m.
 */
(function (root, factory) {
  'use strict';
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.EcoTwinSatelliteGround = api;
})(typeof window !== 'undefined' ? window : null, function () {
  'use strict';

  const CENTER = { lat: -0.253734, lng: -79.176284 };   // centro del modelo (SD_CENTER en app.js)
  const M_PER_DEG = 111320;
  const TILE = 256;
  const KEY = 'ecotwin-satellite';

  const SOURCES = {
    esri: {
      name: 'Esri World Imagery',
      credit: 'Imágenes: Esri, Maxar, Earthstar Geographics',
      url: (z, x, y) => `https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/${z}/${y}/${x}`
    },
    sentinel: {
      name: 'Sentinel-2 cloudless 2023',
      credit: 'Sentinel-2 cloudless (s2maps.eu) by EOX · Copernicus Sentinel 2023',
      url: (z, x, y) => `https://tiles.maps.eox.at/wmts/1.0.0/s2cloudless-2023_3857/default/g/${z}/${y}/${x}.jpg`
    }
  };
  // Capas planas del modelo que taparían la foto (se ocultan mientras el satélite está activo)
  const GROUND_COVERS = ['Paved areas', 'Trails', 'Sports fields', 'Sports courts'];

  // ---------------------------------------------------------------------------
  // Geografía
  // ---------------------------------------------------------------------------
  const cosC = Math.cos(CENTER.lat * Math.PI / 180);

  /** Punto del modelo (x, z en metros) → latitud/longitud. Inverso de la fórmula de app.js. */
  function modelToLatLng(x, z, center) {
    const c = center || CENTER;
    return { lat: c.lat - z / M_PER_DEG, lng: c.lng + x / (M_PER_DEG * Math.cos(c.lat * Math.PI / 180)) };
  }

  /** Recuadro del modelo {minX,maxX,minZ,maxZ} → recuadro geográfico {north,south,west,east}. */
  function boundsToLatLng(b, center) {
    const nw = modelToLatLng(b.minX, b.minZ, center), se = modelToLatLng(b.maxX, b.maxZ, center);
    return { north: nw.lat, south: se.lat, west: nw.lng, east: se.lng };
  }

  /** Latitud/longitud → píxel global de Web Mercator en el zoom z. */
  function worldPx(lat, lng, z) {
    const scale = TILE * Math.pow(2, z), r = lat * Math.PI / 180;
    return { x: (lng + 180) / 360 * scale, y: (1 - Math.log(Math.tan(r) + 1 / Math.cos(r)) / Math.PI) / 2 * scale };
  }

  /** Qué mosaicos hay que bajar y qué parte recortar para cubrir exactamente el recuadro. */
  function plan(geo, z) {
    const nw = worldPx(geo.north, geo.west, z), se = worldPx(geo.south, geo.east, z);
    const tx0 = Math.floor(nw.x / TILE), tx1 = Math.floor((se.x - 1e-9) / TILE);
    const ty0 = Math.floor(nw.y / TILE), ty1 = Math.floor((se.y - 1e-9) / TILE);
    const tiles = [];
    for (let ty = ty0; ty <= ty1; ty++) for (let tx = tx0; tx <= tx1; tx++) tiles.push({ x: tx, y: ty, dx: (tx - tx0) * TILE, dy: (ty - ty0) * TILE });
    return {
      z, tiles, cols: tx1 - tx0 + 1, rows: ty1 - ty0 + 1,
      crop: { x: nw.x - tx0 * TILE, y: nw.y - ty0 * TILE, w: se.x - nw.x, h: se.y - nw.y }
    };
  }

  /** Coordenada de textura de un punto: oeste→este = 0→1, sur→norte = 0→1 (la foto va con el norte arriba). */
  function uvFor(x, z, b) {
    return [(x - b.minX) / (b.maxX - b.minX), (b.maxZ - z) / (b.maxZ - b.minZ)];
  }

  /** Calidad según el dispositivo: menos datos y memoria en celular. */
  function quality(mobile, maxTexture) {
    const size = Math.min(mobile ? 1024 : 2048, maxTexture || 2048);
    return { zoom: mobile ? 16 : 17, size };
  }

  // ---------------------------------------------------------------------------
  // Instancia
  // ---------------------------------------------------------------------------
  function create(options) {
    const o = Object.assign({
      THREE: null, renderer: null, terrain: null, cityRoot: null,
      toolbar: null, overlay: null, sources: ['esri', 'sentinel'],
      center: CENTER, mobile: null, storage: null, enabled: null,
      loadImage: null, makeCanvas: null, onChange: null, concurrency: 6, failRatio: 0.3
    }, options || {});
    const THREE = o.THREE, terrain = o.terrain;
    if (!THREE || !terrain || !terrain.geometry || !terrain.material) throw new Error('EcoTwinSatelliteGround: faltan THREE o el terreno.');
    const doc = typeof document !== 'undefined' ? document : null;
    const win = typeof window !== 'undefined' ? window : null;
    const storage = o.storage || (win && (() => { try { return win.localStorage; } catch (e) { return null; } })());
    const notify = () => { if (typeof o.onChange === 'function') { try { o.onChange(); } catch (e) { /* noop */ } } };
    const mobile = o.mobile != null ? !!o.mobile
      : !!(win && win.matchMedia && win.matchMedia('(max-width: 640px), (pointer: coarse)').matches);
    const caps = o.renderer && o.renderer.capabilities;
    const q = quality(mobile, caps && caps.maxTextureSize);

    const mat = terrain.material, geo = terrain.geometry;
    const original = {
      map: mat.map || null, vertexColors: mat.vertexColors, color: mat.color ? mat.color.getHex() : null,
      roughness: mat.roughness, uv: geo.getAttribute ? geo.getAttribute('uv') : null
    };
    const state = { enabled: false, loading: false, texture: null, source: null, error: null, token: 0, hidden: [] };

    // Recuadro real del terreno en metros (con su posición en la escena)
    const box = terrainBox();
    const geoBox = boundsToLatLng(box, o.center);

    // ---------- interfaz: botón y créditos ----------
    let button = null, credit = null;
    if (doc && o.toolbar) {
      button = doc.createElement('button');
      button.type = 'button'; button.className = 'tool-button sat-toggle'; button.id = 'satelliteLayer';
      button.title = 'Foto satelital del suelo';
      button.innerHTML = '<span class="sat-icon" aria-hidden="true">▦</span> <span class="sat-label">Satélite</span>';
      button.addEventListener('click', () => toggle());
      const reset = o.toolbar.querySelector('#resetView');
      o.toolbar.insertBefore(button, reset || null);
    }
    if (doc && o.overlay) {
      credit = doc.createElement('div');
      credit.className = 'map-credit sat-credit'; credit.hidden = true; credit.setAttribute('role', 'status');
      let box = o.overlay.querySelector('.map-credits');
      if (!box) { box = doc.createElement('div'); box.className = 'map-credits'; o.overlay.appendChild(box); }
      box.appendChild(credit);
    }
    function paintUI() {
      if (button) {
        button.classList.toggle('active', state.enabled);
        button.setAttribute('aria-pressed', String(state.enabled));
        button.toggleAttribute('aria-busy', state.loading);
        const label = button.querySelector('.sat-label');
        if (label) label.textContent = state.loading ? 'Cargando…' : 'Satélite';
      }
      if (credit) {
        const text = state.error ? state.error : (state.enabled && state.source ? SOURCES[state.source].credit : '');
        credit.textContent = text; credit.hidden = !text;
        credit.classList.toggle('is-error', !!state.error);
      }
    }

    // ---------- carga de la foto ----------
    function loadImageDefault(url) {
      return new Promise((resolve, reject) => {
        const img = new Image();
        img.crossOrigin = 'anonymous';           // necesario para usarla como textura
        const t = setTimeout(() => { img.src = ''; reject(new Error('tiempo')); }, 15000);
        img.onload = () => { clearTimeout(t); resolve(img); };
        img.onerror = () => { clearTimeout(t); reject(new Error('error')); };
        img.src = url;
      });
    }
    const loadImage = o.loadImage || loadImageDefault;
    const makeCanvas = o.makeCanvas || ((w, h) => { const c = doc.createElement('canvas'); c.width = w; c.height = h; return c; });

    async function buildFrom(sourceId) {
      const src = SOURCES[sourceId];
      const p = plan(geoBox, q.zoom);
      const work = makeCanvas(p.cols * TILE, p.rows * TILE), ctx = work.getContext('2d');
      ctx.fillStyle = '#6d7a58'; ctx.fillRect(0, 0, work.width, work.height);   // relleno si falta algún mosaico
      let failed = 0, i = 0;
      async function worker() {
        while (i < p.tiles.length) {
          const t = p.tiles[i++];
          try { ctx.drawImage(await loadImage(src.url(p.z, t.x, t.y)), t.dx, t.dy, TILE, TILE); } catch (e) { failed++; }
        }
      }
      await Promise.all(Array.from({ length: Math.min(o.concurrency, p.tiles.length) }, worker));
      if (failed / p.tiles.length > o.failRatio) throw new Error(src.name + ': faltan ' + failed + ' de ' + p.tiles.length + ' mosaicos');
      const out = makeCanvas(q.size, q.size);
      out.getContext('2d').drawImage(work, p.crop.x, p.crop.y, p.crop.w, p.crop.h, 0, 0, q.size, q.size);
      return { canvas: out, tiles: p.tiles.length, failed };
    }

    async function enable() {
      if (state.enabled || state.loading) return state.enabled;
      const token = ++state.token;
      state.loading = true; state.error = null; paintUI();
      for (const id of o.sources) {
        try {
          const r = await buildFrom(id);
          if (token !== state.token) return false;   // se apagó mientras cargaba
          apply(r.canvas, id);
          state.loading = false; paintUI(); save(true);
          return true;
        } catch (e) { /* probar la siguiente fuente */ }
      }
      if (token !== state.token) return false;
      state.loading = false;
      state.error = 'No se pudo cargar la foto satelital. Se mantiene el mapa base.';
      paintUI();
      setTimeout(() => { if (state.error) { state.error = null; paintUI(); } }, 6000);
      return false;
    }

    function apply(canvas, sourceId) {
      const tex = new THREE.CanvasTexture(canvas);
      if (THREE.sRGBEncoding != null) tex.encoding = THREE.sRGBEncoding;
      if (caps && caps.getMaxAnisotropy) tex.anisotropy = Math.min(8, caps.getMaxAnisotropy());
      // Coordenadas de textura según la posición real de cada vértice
      const pos = geo.getAttribute('position'), uv = new Float32Array(pos.count * 2);
      forEachWorldVertex((x, z, i) => { const t = uvFor(x, z, box); uv[i * 2] = t[0]; uv[i * 2 + 1] = t[1]; });
      geo.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
      mat.map = tex; mat.vertexColors = false;
      if (mat.color) mat.color.setHex(0xffffff);
      mat.roughness = 0.95; mat.needsUpdate = true;
      if (state.texture) state.texture.dispose();
      state.texture = tex; state.source = sourceId; state.enabled = true;
      setCovers(false);
      notify();
    }

    function disable() {
      state.token++;                                  // cancela una carga en curso
      const was = state.enabled || state.loading;
      state.loading = false; state.error = null;
      if (state.enabled) {
        mat.map = original.map; mat.vertexColors = original.vertexColors;
        if (mat.color && original.color != null) mat.color.setHex(original.color);
        mat.roughness = original.roughness; mat.needsUpdate = true;
        if (original.uv) geo.setAttribute('uv', original.uv); else if (geo.deleteAttribute) geo.deleteAttribute('uv');
        if (state.texture) { state.texture.dispose(); state.texture = null; }
        state.enabled = false; state.source = null;
        setCovers(true);
        notify();
      }
      if (was) save(false);
      paintUI();
      return false;
    }
    function toggle() { return state.enabled || state.loading ? disable() : enable(); }

    function setCovers(visible) {
      if (!o.cityRoot || !o.cityRoot.traverse) return;
      if (!visible) {
        state.hidden = [];
        o.cityRoot.traverse(m => { if (m.isMesh && GROUND_COVERS.includes(m.name) && m.visible) { m.visible = false; state.hidden.push(m); } });
      } else {
        state.hidden.forEach(m => { m.visible = true; }); state.hidden = [];
      }
    }

    function forEachWorldVertex(fn) {
      const pos = geo.getAttribute('position');
      if (terrain.updateMatrixWorld) terrain.updateMatrixWorld(true);
      const v = THREE.Vector3 ? new THREE.Vector3() : { x: 0, y: 0, z: 0, set(a, b, c) { this.x = a; this.y = b; this.z = c; return this; } };
      for (let i = 0; i < pos.count; i++) {
        v.set(pos.getX(i), pos.getY(i), pos.getZ(i));
        if (terrain.localToWorld) terrain.localToWorld(v);
        fn(v.x, v.z, i);
      }
    }
    function terrainBox() {
      const b = { minX: Infinity, maxX: -Infinity, minZ: Infinity, maxZ: -Infinity };
      forEachWorldVertex((x, z) => { b.minX = Math.min(b.minX, x); b.maxX = Math.max(b.maxX, x); b.minZ = Math.min(b.minZ, z); b.maxZ = Math.max(b.maxZ, z); });
      return b;
    }

    function save(on) { try { if (storage) storage.setItem(KEY, on ? '1' : '0'); } catch (e) { /* noop */ } }
    function wanted() {
      if (o.enabled != null) return !!o.enabled;
      let v = null; try { v = storage ? storage.getItem(KEY) : null; } catch (e) { /* noop */ }
      if (v === '0') return false;
      if (v === '1') return true;
      const saveData = win && win.navigator && win.navigator.connection && win.navigator.connection.saveData;
      return !saveData;                               // encendido por defecto, salvo «ahorro de datos»
    }

    paintUI();
    const ready = wanted() ? enable() : Promise.resolve(false);

    return {
      enable, disable, toggle, ready,
      isEnabled: () => state.enabled,
      getState: () => ({ enabled: state.enabled, loading: state.loading, source: state.source, error: state.error, zoom: q.zoom, size: q.size, bounds: geoBox }),
      destroy() { disable(); if (button) button.remove(); if (credit) credit.remove(); }
    };
  }

  return { version: '1.0.0', create, SOURCES, CENTER, modelToLatLng, boundsToLatLng, worldPx, plan, uvFor, quality, GROUND_COVERS };
});
