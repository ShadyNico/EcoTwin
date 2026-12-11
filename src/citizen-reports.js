/* EcoTwin citizen incident reports. Demo data stays in this browser only. */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.EcoTwinCitizenReports = api;
})(typeof window !== 'undefined' ? window : globalThis, function () {
  'use strict';
  const STORAGE_KEY = 'ecotwin-citizen-reports-v1';
  const TYPES = Object.freeze({
    flood: { label: 'Calle inundada', color: '#1676d2', icon: '≈' },
    drain: { label: 'Alcantarilla tapada', color: '#d97706', icon: '▤' },
    landslide: { label: 'Deslizamiento', color: '#b42318', icon: '▲' }
  });
  const MAX_PHOTO_BYTES = 5 * 1024 * 1024;
  const MAX_PHOTO_DIMENSION = 1280;

  function validLocation(point) {
    return !!point && Number.isFinite(Number(point.lat)) && Number(point.lat) >= -90 && Number(point.lat) <= 90 &&
      Number.isFinite(Number(point.lng)) && Number(point.lng) >= -180 && Number(point.lng) <= 180 &&
      Number.isFinite(Number(point.x)) && Number.isFinite(Number(point.z));
  }
  function validatePhotoInfo(file, maxBytes = MAX_PHOTO_BYTES) {
    if (!file) return { ok: true };
    if (!/^image\/(jpeg|png|webp)$/i.test(file.type || '')) return { ok: false, reason: 'Usa una imagen JPG, PNG o WebP.' };
    if (Number(file.size) > maxBytes) return { ok: false, reason: 'La imagen supera el límite de 5 MB.' };
    return { ok: true };
  }
  // Foto válida: JPEG en base64 (guardada en el navegador) o la URL de una foto ya publicada en la API compartida.
  const SHARED_PHOTO_URL = /^\/api\/reports\/report-[0-9]+-[a-z0-9]+\/photo(\?v=[0-9]+)?$/;
  function validPhotoData(photo) { return photo == null || (typeof photo === 'string' && ((/^data:image\/jpeg;base64,[a-z0-9+/]+=*$/i.test(photo) && photo.length <= Math.ceil(MAX_PHOTO_BYTES * 1.4)) || SHARED_PHOTO_URL.test(photo))); }
  function drainageMultiplierAt(reports, x, z, radius = 150) {
    let multiplier = 1;
    for (const report of reports || []) {
      if (report.type !== 'drain' || !report.location) continue;
      const distance = Math.hypot(Number(x) - report.location.x, Number(z) - report.location.z);
      if (distance > radius * 2.5) continue;
      const influence = Math.exp(-0.5 * (distance / radius) ** 2);
      multiplier += 0.35 * influence;
    }
    return Math.min(1.8, multiplier);
  }
  function safeRead(storage) {
    try { const value = JSON.parse(storage.getItem(STORAGE_KEY) || '[]'); return Array.isArray(value) ? value.filter(r => TYPES[r.type] && validLocation(r.location) && validPhotoData(r.photo)).map(r => ({...r,description:String(r.description||'').slice(0,280),createdAt:Number.isFinite(Number(r.createdAt))?Number(r.createdAt):Date.now(),updatedAt:Number.isFinite(Number(r.updatedAt))?Number(r.updatedAt):Date.now(),verified:false})) : []; }
    catch (_) { return []; }
  }
  function makePhoto(file) {
    const check = validatePhotoInfo(file);
    if (!check.ok) return Promise.reject(new Error(check.reason));
    if (!file) return Promise.resolve(null);
    return new Promise((resolve, reject) => {
      const objectUrl = URL.createObjectURL(file), image = new Image();
      image.onload = () => {
        URL.revokeObjectURL(objectUrl);
        const scale = Math.min(1, MAX_PHOTO_DIMENSION / Math.max(image.naturalWidth, image.naturalHeight));
        const canvas = document.createElement('canvas');
        canvas.width = Math.max(1, Math.round(image.naturalWidth * scale));
        canvas.height = Math.max(1, Math.round(image.naturalHeight * scale));
        canvas.getContext('2d').drawImage(image, 0, 0, canvas.width, canvas.height);
        resolve(canvas.toDataURL('image/jpeg', 0.78));
      };
      image.onerror = () => { URL.revokeObjectURL(objectUrl); reject(new Error('No se pudo leer la imagen.')); };
      image.src = objectUrl;
    });
  }

  function create(options = {}) {
    const storage = options.storage || (typeof localStorage !== 'undefined' ? localStorage : { getItem: () => '[]', setItem: () => {} });
    const onChange = typeof options.onChange === 'function' ? options.onChange : () => {};
    const onPlaceRequest = typeof options.onPlaceRequest === 'function' ? options.onPlaceRequest : () => {};
    const onSelect = typeof options.onSelect === 'function' ? options.onSelect : () => {};
    // Opcional: «Usar mi ubicación». geo = { inZone(lat, lng) → bool, toScene(lat, lng) → { x, z } }
    const geo = options.geo && typeof options.geo.toScene === 'function' ? options.geo : null;
    const onLocated = typeof options.onLocated === 'function' ? options.onLocated : () => {};
    const geolocation = options.geolocation || (typeof navigator !== 'undefined' && navigator.geolocation ? navigator.geolocation : null);
    // Opcional: ¿se puede editar/borrar este reporte? (en modo compartido, solo los propios)
    const canModify = typeof options.canModify === 'function' ? options.canModify : () => true;
    // Opcional: textos según dónde se guardan los reportes (este navegador o compartidos)
    let texts = Object.assign({
      callout: '📍 Marca el punto en el mapa superior. Los reportes se guardan solo en este navegador.',
      saved: 'Reporte guardado en este navegador. Recuerda: es una observación no verificada.',
      photoHint: 'JPG, PNG o WebP · máx. 5 MB. Se reduce y se queda en este dispositivo.'
    }, options.texts || {});
    let reports = safeRead(storage), placement = null, selectedId = null, placing = false, host = null, refs = {}, lastPersistOk = true;
    function emit(type, report) { try { onChange({ type, report: report || null, reports: getReports() }); } catch (_) {} }
    function persist() {
      try { storage.setItem(STORAGE_KEY, JSON.stringify(reports)); return true; }
      catch (_) { showMessage('No se pudo guardar: el almacenamiento local del navegador está lleno. Reduce o elimina alguna foto.'); return false; }
    }
    function getReports() { return reports.map(r => ({ ...r, location: { ...r.location } })); }
    function showMessage(message, kind = 'info') {
      if (!refs.message) return;
      refs.message.textContent = message;
      refs.message.dataset.kind = kind;
      refs.message.hidden = !message;
    }
    function render() {
      if (!refs.list) return;
      refs.count.textContent = String(reports.length);
      refs.place.textContent = placing ? 'Haz clic en el mapa superior para ubicar el reporte…' : placement ? `${placement.lat.toFixed(5)}, ${placement.lng.toFixed(5)} · ubicación lista` : (geo && geolocation ? 'Usa tu ubicación o marca el punto en el mapa.' : 'Primero marca el punto en el mapa superior.');
      refs.list.replaceChildren();
      if (!reports.length) {
        const empty = document.createElement('p'); empty.className = 'ecr-empty'; empty.textContent = 'Aún no hay reportes. Marca un punto y registra el primer incidente.'; refs.list.append(empty);
      }
      reports.slice().sort((a, b) => b.createdAt - a.createdAt).forEach(report => {
        const card = document.createElement('article'); card.className = `ecr-report${report.id === selectedId ? ' is-selected' : ''}`;
        const top = document.createElement('div'); top.className = 'ecr-report-top';
        const badge = document.createElement('span'); badge.className = `ecr-badge ecr-badge-${report.type}`; badge.textContent = TYPES[report.type].label;
        const time = document.createElement('time'); time.dateTime = new Date(report.createdAt).toISOString(); time.textContent = new Date(report.createdAt).toLocaleString('es-EC', { dateStyle: 'short', timeStyle: 'short' });
        top.append(badge, time); card.append(top);
        const description = document.createElement('p'); description.className = 'ecr-description'; description.textContent = report.description || 'Sin descripción adicional.'; card.append(description);
        const location = document.createElement('small'); location.textContent = `${report.location.lat.toFixed(5)}, ${report.location.lng.toFixed(5)} · reporte no verificado`; card.append(location);
        if (report.photo) { const image = document.createElement('img'); image.className = 'ecr-photo'; image.src = report.photo; image.alt = `Foto adjunta: ${TYPES[report.type].label}`; card.append(image); }
        const actions = document.createElement('div'); actions.className = 'ecr-report-actions';
        const focus = document.createElement('button'); focus.type = 'button'; focus.textContent = 'Ver en el mapa'; focus.addEventListener('click', () => select(report.id));
        actions.append(focus);
        if (canModify(report)) {
          const edit = document.createElement('button'); edit.type = 'button'; edit.textContent = 'Editar'; edit.addEventListener('click', () => beginEdit(report.id));
          const remove = document.createElement('button'); remove.type = 'button'; remove.className = 'ecr-delete'; remove.textContent = 'Eliminar'; remove.addEventListener('click', () => removeReport(report.id));
          actions.append(edit, remove);
        } else {
          const other = document.createElement('small'); other.className = 'ecr-other'; other.textContent = 'Reporte de otra persona'; actions.append(other);
        }
        card.append(actions); refs.list.append(card);
      });
    }
    function select(id) { const report = reports.find(r => r.id === id); if (!report) return false; selectedId = id; render(); onSelect({ ...report, location: { ...report.location } }); return true; }
    /** «Usar mi ubicación»: toma la posición del dispositivo y la deja como punto del reporte. */
    function useMyLocation() {
      if (!geo || !geolocation) { showMessage('Este navegador no puede dar tu ubicación. Marca el punto en el mapa.', 'error'); return Promise.resolve(false); }
      if (refs.locate) { refs.locate.disabled = true; refs.locate.textContent = 'Buscando tu ubicación…'; }
      showMessage('Buscando tu ubicación…');
      const done = () => { if (refs.locate) { refs.locate.disabled = false; refs.locate.textContent = '◎ Usar mi ubicación'; } };
      return new Promise(resolve => {
        geolocation.getCurrentPosition(pos => {
          done();
          const lat = pos.coords.latitude, lng = pos.coords.longitude, accuracy = Math.round(pos.coords.accuracy || 0);
          if (typeof geo.inZone === 'function' && !geo.inZone(lat, lng)) {
            showMessage('Tu ubicación está fuera de la zona del mapa 3D (recuadro verde). Marca el punto en el mapa.', 'error');
            return resolve(false);
          }
          const s = geo.toScene(lat, lng);
          if (!setPlacement({ lat, lng, x: s.x, z: s.z })) return resolve(false);
          showMessage(`Ubicación lista${accuracy ? ` (precisión ±${accuracy} m)` : ''}. Completa el reporte y guárdalo.`);
          onLocated({ lat, lng, x: s.x, z: s.z, accuracy });
          resolve(true);
        }, err => {
          done();
          const msg = err && err.code === 1 ? 'Permiso de ubicación denegado. Actívalo en el candado de la barra de direcciones o marca el punto en el mapa.'
            : err && err.code === 3 ? 'Tardó demasiado en encontrar tu ubicación. Intenta de nuevo o marca el punto en el mapa.'
            : 'No se pudo obtener tu ubicación. Revisa el GPS o marca el punto en el mapa.';
          showMessage(msg, 'error');
          resolve(false);
        }, { enableHighAccuracy: true, timeout: 12000, maximumAge: 60000 });
      });
    }
    function requestPlacement() { placing = true; showMessage('Haz clic dentro de la cobertura verde en el mapa para ubicar el incidente.'); render(); onPlaceRequest(); }
    function setPlacement(point) {
      if (!validLocation(point)) { showMessage('La ubicación no es válida.', 'error'); return false; }
      placement = { lat: Number(point.lat), lng: Number(point.lng), x: Number(point.x), z: Number(point.z) };
      placing = false; render(); showMessage('Punto marcado. Completa el reporte y pulsa «Guardar reporte».'); return true;
    }
    function add(input) {
      if (!TYPES[input.type]) throw new Error('Selecciona un tipo de incidente válido.');
      const location = input.location || placement;
      if (!validLocation(location)) throw new Error('Marca primero la ubicación en el mapa.');
      const report = { id: input.id || `report-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`, type: input.type,
        description: String(input.description || '').trim().slice(0, 280), location: { lat: Number(location.lat), lng: Number(location.lng), x: Number(location.x), z: Number(location.z) },
      photo: input.photo || null, createdAt: Number(input.createdAt) || Date.now(), updatedAt: Date.now(), verified: false };
      if (!validPhotoData(report.photo)) throw new Error('La foto procesada no es válida o supera el tamaño permitido.');
      reports.push(report); selectedId = report.id; lastPersistOk = persist(); render(); emit('created', report); return { ...report, location: { ...report.location } };
    }
    function update(id, patch) {
      const report = reports.find(r => r.id === id); if (!report) return null;
      if (patch.type && !TYPES[patch.type]) throw new Error('Tipo de incidente no válido.');
      const location = patch.location || report.location, photo = patch.photo === undefined ? report.photo : patch.photo;
      if (!validLocation(location)) throw new Error('La ubicación no es válida.');
      if (!validPhotoData(photo)) throw new Error('La foto procesada no es válida o supera el tamaño permitido.');
      Object.assign(report, { type: patch.type || report.type, description: patch.description == null ? report.description : String(patch.description).trim().slice(0, 280),
        location: { lat: Number(location.lat), lng: Number(location.lng), x: Number(location.x), z: Number(location.z) }, photo, updatedAt: Date.now() });
      lastPersistOk = persist(); render(); emit('updated', report); return { ...report, location: { ...report.location } };
    }
    function removeReport(id) { const index = reports.findIndex(r => r.id === id); if (index < 0) return false; const [report] = reports.splice(index, 1); if (selectedId === id) selectedId = null; lastPersistOk = persist(); render(); emit('deleted', report); return true; }
    function beginEdit(id) { const report = reports.find(r => r.id === id); if (!report) return; selectedId = id; placement = { ...report.location }; refs.type.value = report.type; refs.description.value = report.description; refs.file.value = ''; refs.submit.textContent = 'Guardar cambios'; refs.form.dataset.editId = id; refs.cancel.hidden = false; refs.relocate.hidden = false; render(); refs.form.scrollIntoView({ behavior: 'smooth', block: 'center' }); }
    function mount(target = options.container) {
      host = typeof target === 'string' ? document.querySelector(target) : target;
      if (!host) throw new Error('EcoTwinCitizenReports: falta un contenedor.');
      host.innerHTML = '<section class="ecr-root" aria-label="Reportes ciudadanos"><div class="ecr-heading"><div><span class="ecr-kicker">PARTICIPACIÓN CIUDADANA · DEMO</span><h2 id="citizenReportsTitle">Reporta un incidente</h2><p>Reporte ciudadano de demostración · no verificado. No son alertas oficiales.</p></div><span class="ecr-count" aria-label="Cantidad de reportes">0</span></div><div class="ecr-callout"></div><div class="ecr-place-row"><button type="button" class="ecr-locate" hidden>◎ Usar mi ubicación</button><button type="button" class="ecr-place">＋ Marcar en el mapa</button></div><p class="ecr-placement" aria-live="polite"></p><form class="ecr-form"><label>Tipo de incidente<select name="type" required><option value="flood">Calle inundada</option><option value="drain">Alcantarilla tapada</option><option value="landslide">Deslizamiento</option></select></label><label>Descripción opcional<textarea name="description" maxlength="280" rows="2" placeholder="¿Qué observaste? (máx. 280 caracteres)"></textarea></label><label>Foto opcional<input name="photo" type="file" accept="image/jpeg,image/png,image/webp"><small class="ecr-photo-hint"></small></label><div class="ecr-form-actions"><button type="submit" class="ecr-submit">Guardar reporte</button><button type="button" class="ecr-relocate" hidden>Cambiar punto en el mapa</button><button type="button" class="ecr-cancel" hidden>Cancelar edición</button></div></form><p class="ecr-message" role="status" aria-live="polite" hidden></p><div class="ecr-list-heading"><h3>Reportes del sector</h3><span>Selecciónalos para ver su pin 3D</span></div><div class="ecr-list"></div></section>';
      refs = { root: host.querySelector('.ecr-root'), place: host.querySelector('.ecr-placement'), placeButton: host.querySelector('.ecr-place'), form: host.querySelector('.ecr-form'), type: host.querySelector('[name=type]'), description: host.querySelector('[name=description]'), file: host.querySelector('[name=photo]'), submit: host.querySelector('.ecr-submit'), relocate: host.querySelector('.ecr-relocate'), cancel: host.querySelector('.ecr-cancel'), message: host.querySelector('.ecr-message'), list: host.querySelector('.ecr-list'), count: host.querySelector('.ecr-count'), callout: host.querySelector('.ecr-callout'), photoHint: host.querySelector('.ecr-photo-hint') };
      applyTexts();
      refs.placeButton.addEventListener('click', requestPlacement);
      refs.locate = host.querySelector('.ecr-locate');
      if (refs.locate && geo && geolocation) { refs.locate.hidden = false; refs.locate.addEventListener('click', useMyLocation); }
      refs.form.addEventListener('submit', async event => {
        event.preventDefault();
        try {
          const file = refs.file.files[0] || null, check = validatePhotoInfo(file);
          if (!check.ok) throw new Error(check.reason);
          const photo = file ? await makePhoto(file) : (refs.form.dataset.editId ? undefined : null);
          const input = { type: refs.type.value, description: refs.description.value, photo, location: placement || undefined };
          if (refs.form.dataset.editId) update(refs.form.dataset.editId, input); else add(input);
          refs.form.reset(); delete refs.form.dataset.editId; placement = null; refs.submit.textContent = 'Guardar reporte'; refs.cancel.hidden = true; refs.relocate.hidden = true; if(lastPersistOk)showMessage(texts.saved);
        } catch (error) { showMessage(error.message || 'No se pudo guardar el reporte.', 'error'); }
      });
      refs.relocate.addEventListener('click', requestPlacement);
      refs.cancel.addEventListener('click', () => { refs.form.reset(); delete refs.form.dataset.editId; refs.submit.textContent = 'Guardar reporte'; refs.cancel.hidden = true; refs.relocate.hidden = true; placement = null; render(); });
      render(); return instance;
    }
    function applyTexts() {
      if (refs.callout) refs.callout.textContent = texts.callout;
      if (refs.photoHint) refs.photoHint.textContent = texts.photoHint;
    }
    /** Cambia los textos (p. ej. al pasar de «compartido» a «solo este navegador»). */
    function setTexts(next) { texts = Object.assign({}, texts, next || {}); applyTexts(); }
    /** Vuelve a leer el almacenamiento (p. ej. llegaron reportes de otras personas) sin perder el formulario. */
    function reload() {
      reports = safeRead(storage);
      if (selectedId && !reports.some(r => r.id === selectedId)) selectedId = null;
      render(); emit('synced'); return getReports();
    }
    const instance = { mount, add, update, remove: removeReport, select, setPlacement, requestPlacement, useMyLocation, isPlacing: () => placing, getReports, getSelected: () => reports.find(r => r.id === selectedId) || null, wasPersisted: () => lastPersistOk,
      reload, setTexts,
      drainageMultiplierAt: (x, z, radius) => drainageMultiplierAt(reports, x, z, radius),
      destroy: () => { if (host) host.replaceChildren(); host = null; refs = {}; } };
    return instance;
  }
  return { STORAGE_KEY, TYPES, MAX_PHOTO_BYTES, MAX_PHOTO_DIMENSION, create, validLocation, validatePhotoInfo, validPhotoData, drainageMultiplierAt };
});
