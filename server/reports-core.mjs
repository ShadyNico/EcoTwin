/*
 * EcoTwin · API de reportes ciudadanos compartidos
 * -------------------------------------------------
 * Lógica del servidor (Cloudflare Pages Functions + D1). Usa solo APIs web estándar
 * (Request, Response, crypto.subtle), así que también se prueba en Node.
 *
 *   GET    /api/reports            → últimos reportes (30 días, máx. 200), sin fotos
 *   POST   /api/reports            → crear (requiere clave anónima X-EcoTwin-Author)
 *   PUT    /api/reports/:id        → editar un reporte PROPIO
 *   DELETE /api/reports/:id        → borrar un reporte PROPIO
 *   GET    /api/reports/:id/photo  → foto JPEG del reporte
 *
 * Seguridad: tipos y textos validados, ubicación dentro del cantón, límite de
 * reportes por hora por conexión, IP y clave guardadas solo como hash.
 */

export const LIMITS = Object.freeze({
  maxDescription: 280,
  maxPhotoChars: 1_400_000,          // ~1 MB de imagen en base64
  maxBodyBytes: 1_600_000,
  maxCreatesPerHour: 10,
  listLimit: 200,
  retentionMs: 30 * 24 * 3600 * 1000,
  bounds: { minLat: -0.75, maxLat: 0.15, minLng: -79.7, maxLng: -78.8 }, // cantón Santo Domingo y alrededores
  maxXZ: 20000
});
export const TYPES = Object.freeze(['flood', 'drain', 'landslide']);
const ID_RE = /^report-\d{10,16}-[a-z0-9]{4,10}$/;
const TOKEN_RE = /^[a-f0-9]{32,64}$/;
const PHOTO_RE = /^data:image\/jpeg;base64,[A-Za-z0-9+/]+=*$/;

// ---------------------------------------------------------------------------
// Utilidades
// ---------------------------------------------------------------------------
function json(body, status = 200, extra = {}) {
  return new Response(body === null ? null : JSON.stringify(body), {
    status,
    headers: Object.assign({ 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' }, extra)
  });
}
const fail = (status, message) => json({ error: message }, status);

export async function sha256(text) {
  const data = new TextEncoder().encode(text);
  const buf = await crypto.subtle.digest('SHA-256', data);
  return [...new Uint8Array(buf)].map(b => b.toString(16).padStart(2, '0')).join('');
}
const salt = env => (env && env.HASH_SALT) || 'ecotwin-santo-domingo';
async function authorHash(request, env) {
  const token = (request.headers.get('X-EcoTwin-Author') || '').toLowerCase();
  return TOKEN_RE.test(token) ? sha256(salt(env) + ':author:' + token) : null;
}
async function ipHash(request, env) {
  const ip = request.headers.get('CF-Connecting-IP') || request.headers.get('X-Forwarded-For') || 'desconocida';
  return sha256(salt(env) + ':ip:' + ip.split(',')[0].trim());
}
function isNum(v) { return typeof v === 'number' && Number.isFinite(v); }

async function readJson(request) {
  const len = Number(request.headers.get('Content-Length') || 0);
  if (len > LIMITS.maxBodyBytes) return { error: fail(413, 'El reporte es demasiado grande. Usa una foto más liviana.') };
  try {
    const text = await request.text();
    if (text.length > LIMITS.maxBodyBytes) return { error: fail(413, 'El reporte es demasiado grande. Usa una foto más liviana.') };
    return { body: JSON.parse(text || '{}') };
  } catch (e) {
    return { error: fail(400, 'El contenido enviado no es válido.') };
  }
}

/** Valida y normaliza los datos de un reporte. `partial` permite omitir campos (edición). */
export function validateReport(input, partial = false) {
  const out = {};
  if (!input || typeof input !== 'object') return { error: 'Faltan los datos del reporte.' };
  if (!partial || input.type !== undefined) {
    if (!TYPES.includes(input.type)) return { error: 'Tipo de incidente no válido.' };
    out.type = input.type;
  }
  if (!partial || input.description !== undefined) {
    const d = input.description == null ? '' : String(input.description).trim();
    if (d.length > LIMITS.maxDescription) return { error: 'La descripción supera los 280 caracteres.' };
    out.description = d;
  }
  if (!partial || input.location !== undefined) {
    const l = input.location || {};
    const lat = Number(l.lat), lng = Number(l.lng), x = Number(l.x), z = Number(l.z);
    const b = LIMITS.bounds;
    if (![lat, lng, x, z].every(isNum)) return { error: 'La ubicación no es válida.' };
    if (lat < b.minLat || lat > b.maxLat || lng < b.minLng || lng > b.maxLng) return { error: 'La ubicación está fuera del cantón Santo Domingo.' };
    if (Math.abs(x) > LIMITS.maxXZ || Math.abs(z) > LIMITS.maxXZ) return { error: 'La ubicación está fuera del modelo 3D.' };
    out.location = { lat, lng, x, z };
  }
  if (input.photo !== undefined) {
    if (input.photo === null) out.photo = null;
    else if (typeof input.photo === 'string' && input.photo.startsWith('data:')) {
      if (!PHOTO_RE.test(input.photo)) return { error: 'La foto debe ser una imagen JPEG válida.' };
      if (input.photo.length > LIMITS.maxPhotoChars) return { error: 'La foto es muy grande para compartir. Usa una más liviana.' };
      out.photo = input.photo;
    }
    // Una URL de foto ya publicada (/api/reports/…/photo) significa «sin cambios».
  }
  return { value: out };
}

/** Fila de la base → reporte público (sin fotos en línea ni hashes). */
export function rowToReport(row, myHash) {
  return {
    id: row.id, type: row.type, description: row.description || '',
    location: { lat: row.lat, lng: row.lng, x: row.x, z: row.z },
    photo: row.has_photo ? `/api/reports/${row.id}/photo?v=${row.updated_at}` : null,
    createdAt: row.created_at, updatedAt: row.updated_at, verified: false,
    mine: !!myHash && row.author_hash === myHash
  };
}

const SELECT_PUBLIC = 'SELECT id, type, description, lat, lng, x, z, (photo IS NOT NULL) AS has_photo, author_hash, created_at, updated_at FROM reports';
function noDb(env) { return !env || !env.DB ? fail(503, 'La base de datos de reportes no está configurada.') : null; }

// ---------------------------------------------------------------------------
// Manejadores
// ---------------------------------------------------------------------------
export async function handleList(request, env, now = Date.now()) {
  const missing = noDb(env); if (missing) return missing;
  const me = await authorHash(request, env);
  const { results } = await env.DB.prepare(SELECT_PUBLIC + ' WHERE created_at > ? ORDER BY created_at DESC LIMIT ?')
    .bind(now - LIMITS.retentionMs, LIMITS.listLimit).all();
  return json({ reports: (results || []).map(r => rowToReport(r, me)), serverTime: now });
}

export async function handleCreate(request, env, now = Date.now()) {
  const missing = noDb(env); if (missing) return missing;
  const me = await authorHash(request, env);
  if (!me) return fail(401, 'Falta la clave anónima del navegador.');
  const { body, error } = await readJson(request); if (error) return error;
  const { value, error: invalid } = validateReport(body, false);
  if (invalid) return fail(400, invalid);

  const ip = await ipHash(request, env);
  const recent = await env.DB.prepare('SELECT COUNT(*) AS n FROM reports WHERE ip_hash = ? AND created_at > ?').bind(ip, now - 3600 * 1000).first();
  if (recent && Number(recent.n) >= LIMITS.maxCreatesPerHour) return fail(429, 'Llegaste al límite de reportes por hora. Intenta más tarde.');

  const id = typeof body.id === 'string' && ID_RE.test(body.id) ? body.id : `report-${now}-${Math.random().toString(36).slice(2, 8)}`;
  const exists = await env.DB.prepare('SELECT id FROM reports WHERE id = ?').bind(id).first();
  if (exists) return fail(409, 'Ese reporte ya existe.');

  await env.DB.prepare('INSERT INTO reports (id, type, description, lat, lng, x, z, photo, author_hash, ip_hash, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
    .bind(id, value.type, value.description, value.location.lat, value.location.lng, value.location.x, value.location.z,
      value.photo || null, me, ip, now, now).run();
  const row = await env.DB.prepare(SELECT_PUBLIC + ' WHERE id = ?').bind(id).first();
  return json({ report: rowToReport(row, me) }, 201);
}

async function loadOwned(request, env, id) {
  const missing = noDb(env); if (missing) return { error: missing };
  if (!ID_RE.test(id || '')) return { error: fail(400, 'Identificador de reporte no válido.') };
  const me = await authorHash(request, env);
  if (!me) return { error: fail(401, 'Falta la clave anónima del navegador.') };
  const row = await env.DB.prepare(SELECT_PUBLIC + ' WHERE id = ?').bind(id).first();
  if (!row) return { error: fail(404, 'El reporte ya no existe.') };
  if (row.author_hash !== me) return { error: fail(403, 'Solo quien creó el reporte puede modificarlo.') };
  return { row, me };
}

export async function handleUpdate(request, env, id, now = Date.now()) {
  const { row, me, error } = await loadOwned(request, env, id); if (error) return error;
  const { body, error: bad } = await readJson(request); if (bad) return bad;
  const { value, error: invalid } = validateReport(body, true);
  if (invalid) return fail(400, invalid);
  const next = {
    type: value.type || row.type,
    description: value.description !== undefined ? value.description : row.description,
    location: value.location || { lat: row.lat, lng: row.lng, x: row.x, z: row.z }
  };
  const updatedAt = Math.max(now, row.updated_at + 1);
  if (value.photo !== undefined) {
    await env.DB.prepare('UPDATE reports SET type = ?, description = ?, lat = ?, lng = ?, x = ?, z = ?, photo = ?, updated_at = ? WHERE id = ?')
      .bind(next.type, next.description, next.location.lat, next.location.lng, next.location.x, next.location.z, value.photo, updatedAt, id).run();
  } else {
    await env.DB.prepare('UPDATE reports SET type = ?, description = ?, lat = ?, lng = ?, x = ?, z = ?, updated_at = ? WHERE id = ?')
      .bind(next.type, next.description, next.location.lat, next.location.lng, next.location.x, next.location.z, updatedAt, id).run();
  }
  const fresh = await env.DB.prepare(SELECT_PUBLIC + ' WHERE id = ?').bind(id).first();
  return json({ report: rowToReport(fresh, me) });
}

export async function handleDelete(request, env, id) {
  const { error } = await loadOwned(request, env, id); if (error) return error;
  await env.DB.prepare('DELETE FROM reports WHERE id = ?').bind(id).run();
  return json(null, 204);
}

export async function handlePhoto(request, env, id) {
  const missing = noDb(env); if (missing) return missing;
  if (!ID_RE.test(id || '')) return fail(400, 'Identificador de reporte no válido.');
  const row = await env.DB.prepare('SELECT photo FROM reports WHERE id = ?').bind(id).first();
  if (!row || !row.photo) return fail(404, 'Este reporte no tiene foto.');
  const b64 = row.photo.slice(row.photo.indexOf(',') + 1);
  const bin = atob(b64), bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return new Response(bytes, { headers: {
    'Content-Type': 'image/jpeg', 'X-Content-Type-Options': 'nosniff',
    'Cache-Control': 'public, max-age=31536000, immutable'   // la URL lleva ?v=updated_at
  } });
}
