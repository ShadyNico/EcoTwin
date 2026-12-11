/*
 * EcoTwin · Agente de riesgo con IA
 * ---------------------------------
 * POST /api/agent  → recibe el resumen del escenario (sin datos personales) y devuelve un
 * análisis en lenguaje simple, con acciones priorizadas. Proveedor de IA:
 *   - Claude (Anthropic), si existe el secreto ANTHROPIC_API_KEY  → mejor calidad, de pago.
 *   - Cloudflare Workers AI (Llama 3.3 70B), si existe el enlace AI → gratis con cuota diaria.
 *   (AGENT_PROVIDER = "claude" | "workers-ai" fuerza uno de los dos.)
 *
 * Seguridad y costo:
 *  - Las credenciales viven solo en el servidor (secreto o enlace de Cloudflare).
 *  - Se acepta solo un resumen con campos conocidos: números acotados y textos cortos.
 *    No se envían textos de reportes ciudadanos (solo cuántos hay por tipo).
 *  - Límite por conexión (hash de la IP) y límite diario total; respuestas iguales en caché 15 min.
 *  - Claude solo explica y prioriza: los números y el nivel de riesgo vienen del simulador.
 * Usa solo APIs web estándar + el SDK oficial, así que se prueba en Node con un cliente simulado.
 */
// El SDK de Claude se carga solo cuando se usa Claude: Workers AI (gratis) no lo necesita,
// y las pruebas y la validación del equipo corren sin instalar dependencias.
let anthropicSdk;
async function loadAnthropic() {
  if (anthropicSdk === undefined) {
    try { anthropicSdk = (await import('@anthropic-ai/sdk')).default; } catch (e) { anthropicSdk = null; }
  }
  return anthropicSdk;
}

export const MODEL = 'claude-opus-5-5';
export const WORKERS_MODEL = '@cf/meta/llama-3.3-70b-instruct-fp8-fast';   // admite respuesta JSON con esquema
export const LIMITS = Object.freeze({
  perIpPerHour: 12,
  perDay: 400,                 // tope total diario con Claude (protege la factura)
  perDayFree: 60,              // con Workers AI: dentro de la cuota gratis (~70 análisis al día)
  cacheMs: 15 * 60 * 1000,
  maxBodyBytes: 20000,
  maxPoints: 8,
  maxText: 120
});
const LEVELS = ['bajo', 'medio', 'alto', 'critico'];
const SEMAFORO = ['verde', 'amarillo', 'naranja', 'rojo'];

// ---------------------------------------------------------------------------
// Utilidades
// ---------------------------------------------------------------------------
function json(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status, headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' }
  });
}
const fail = (status, message, code) => json({ error: message, code: code || 'error' }, status);

export async function sha256(text) {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return [...new Uint8Array(buf)].map(b => b.toString(16).padStart(2, '0')).join('');
}
const num = (v, min, max, d = 2) => { const n = Number(v); if (!Number.isFinite(n)) return null; const f = 10 ** d; return Math.round(Math.min(max, Math.max(min, n)) * f) / f; };
const int = (v, min, max) => { const n = num(v, min, max, 0); return n == null ? 0 : n; };
const text = v => (typeof v === 'string' ? v.replace(/[\u0000-\u001f<>`{}]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, LIMITS.maxText) : '');
const oneOf = (v, list) => (list.includes(v) ? v : null);

// ---------------------------------------------------------------------------
// Resumen aceptado (todo lo demás se descarta)
// ---------------------------------------------------------------------------
export function sanitizeSummary(input) {
  const i = input && typeof input === 'object' ? input : {};
  const sc = i.scenario || {}, rules = i.rules || {}, f = i.forecast, pop = i.people || {}, al = i.alerts || {}, rep = i.reports || {};
  const out = {
    sector: text(i.sector) || 'Sector seleccionado',
    nivel_reglas: oneOf(rules.level, LEVELS),
    escenario: {
      lluvia_mm_h: num(sc.rain, 0, 500, 1), duracion_h: num(sc.duration, 0, 72, 1), profundidad_max_m: num(sc.maxDepth, 0, 5),
      reduccion_mitigacion_pct: int(sc.reduction, 0, 100), drenaje_activo: sc.drain !== false, sumideros_obstruidos: !!sc.blockage,
      mitigacion: { pavimento_permeable: !!sc.permeable, jardines_de_lluvia: !!sc.rainGardens, drenaje_mejorado: !!sc.drainUpgrade },
      simulado: !!sc.simulated, zonas_bajas: int(sc.zones, 0, 500)
    },
    puntos_inundados: (Array.isArray(i.points) ? i.points : []).slice(0, LIMITS.maxPoints).map(p => ({
      n: int(p.n, 1, 999), lugar: text(p.place), barrio: text(p.barrio), profundidad_m: num(p.depth, 0, 5),
      nivel: oneOf(p.level, LEVELS), edificios_cerca: int(p.buildings, 0, 100000), personas_cerca: int(p.people, 0, 1000000)
    })).filter(p => p.lugar),
    personas_sector: { edificios: int(pop.buildings, 0, 100000), hogares: int(pop.homes, 0, 1000000), personas: int(pop.people, 0, 5000000) },
    pronostico_real: f && typeof f === 'object' ? {
      semaforo: oneOf(f.level, SEMAFORO), lluvia_24h_mm: num(f.accumulated24h, 0, 2000, 1), hora_mas_lluviosa: text(f.peakHour).slice(0, 5)
    } : null,
    lluvia_ahora_mm_h: num(i.liveRain, 0, 300, 1),
    centro_de_alertas: { alertas_preparadas: int(al.prepared, 0, 1000), apoyos_pendientes: int(al.pending, 0, 1000) },
    reportes_ciudadanos_sin_verificar: { calle_inundada: int(rep.flood, 0, 1000), alcantarilla_tapada: int(rep.drain, 0, 1000), deslizamiento: int(rep.landslide, 0, 1000) }
  };
  if (!out.nivel_reglas || out.escenario.profundidad_max_m == null) return { error: 'Faltan datos del escenario.' };
  return { value: out };
}

// ---------------------------------------------------------------------------
// Instrucciones y formato de respuesta
// ---------------------------------------------------------------------------
export const SYSTEM = `Eres el asistente de gestión de riesgos de EcoTwin, un simulador educativo de inundaciones de Santo Domingo de los Tsáchilas (Ecuador).
Recibes un resumen JSON de un escenario: lluvia simulada, profundidad estimada, puntos inundados con calles y barrios reales, pronóstico real (Open-Meteo), personas estimadas, estado del centro de alertas y reportes ciudadanos sin verificar.

Tu tarea: explicar el escenario a personas no técnicas (vecinos, brigadas, técnicos del municipio) y proponer qué hacer, en orden.

Reglas:
- Usa solo los datos del resumen. No inventes cifras, calles, lugares ni recursos. Si citas un número, que sea exactamente uno del resumen.
- El nivel de riesgo ya está decidido por el simulador (campo nivel_reglas): no lo cambies ni lo contradigas.
- Es una simulación educativa: nunca digas que es una alerta oficial ni una predicción segura. Ante una emergencia real, la referencia es el ECU 911 y la Secretaría de Gestión de Riesgos.
- Los reportes ciudadanos no están verificados: trátalos como algo a confirmar en sitio.
- Lenguaje simple, frases cortas, español de Ecuador, sin tecnicismos. Profundidades en centímetros cuando ayude (0,30 m = 30 cm).
- Si no hay puntos inundados (no se simuló), sugiere simular y da acciones preventivas generales.
- Prioridad «ahora» solo para riesgo alto o crítico, o si está lloviendo con fuerza.
- Usa el número n de cada punto inundado tal como viene en el resumen.`;

export const SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['resumen', 'acciones', 'puntos_prioritarios', 'advertencia'],
  properties: {
    resumen: { type: 'string', description: '2 o 3 frases que expliquen el escenario.' },
    acciones: {
      type: 'array', description: 'Entre 3 y 6 acciones, de la más urgente a la menos.',
      items: {
        type: 'object', additionalProperties: false, required: ['prioridad', 'accion', 'motivo'],
        properties: {
          prioridad: { type: 'string', enum: ['ahora', 'pronto', 'preventiva'] },
          accion: { type: 'string', description: 'Qué hacer, en una frase.' },
          motivo: { type: 'string', description: 'Por qué, con un dato del resumen.' }
        }
      }
    },
    puntos_prioritarios: {
      type: 'array', description: 'Hasta 3 puntos inundados para atender primero.',
      items: {
        type: 'object', additionalProperties: false, required: ['n', 'razon'],
        properties: { n: { type: 'integer' }, razon: { type: 'string' } }
      }
    },
    advertencia: { type: 'string', description: 'Una frase: qué tener en cuenta o qué confirmar.' }
  }
};

/** Revisa la respuesta de Claude: solo campos esperados, tamaños razonables y puntos que existan. */
export function validateAnswer(a, summary) {
  if (!a || typeof a !== 'object') return null;
  const s = v => (typeof v === 'string' ? v.trim().slice(0, 600) : '');
  const ns = new Set(summary.puntos_inundados.map(p => p.n));
  const acciones = (Array.isArray(a.acciones) ? a.acciones : []).slice(0, 6)
    .map(x => ({ prioridad: ['ahora', 'pronto', 'preventiva'].includes(x && x.prioridad) ? x.prioridad : 'pronto', accion: s(x && x.accion), motivo: s(x && x.motivo) }))
    .filter(x => x.accion);
  const puntos = (Array.isArray(a.puntos_prioritarios) ? a.puntos_prioritarios : []).slice(0, 3)
    .filter(p => p && Number.isInteger(p.n) && ns.has(p.n)).map(p => ({ n: p.n, razon: s(p.razon) }));
  const resumen = s(a.resumen);
  if (!resumen || !acciones.length) return null;
  return { resumen, acciones, puntos_prioritarios: puntos, advertencia: s(a.advertencia) };
}

// ---------------------------------------------------------------------------
// Petición
// ---------------------------------------------------------------------------
async function ipHash(request, env) {
  const ip = request.headers.get('CF-Connecting-IP') || request.headers.get('X-Forwarded-For') || 'desconocida';
  return sha256(((env && env.HASH_SALT) || 'ecotwin-santo-domingo') + ':ip:' + ip.split(',')[0].trim());
}

/** Llama a Claude y devuelve el análisis validado (o un error con código). */
export async function askClaude(client, summary) {
  const response = await client.beta.messages.create({
    model: MODEL,
    max_tokens: 8000,
    betas: ['server-side-fallback-2026-07-01'],
    fallbacks: 'default',                                   // si el modelo rechaza, la API reintenta con el recomendado
    output_config: { effort: 'low', format: { type: 'json_schema', schema: SCHEMA } },
    system: SYSTEM,
    messages: [{ role: 'user', content: 'Resumen del escenario (JSON):\n' + JSON.stringify(summary) }]
  });
  if (response.stop_reason === 'refusal') return { error: 'refusal' };
  if (response.stop_reason === 'max_tokens') return { error: 'truncated' };
  const block = (response.content || []).find(b => b.type === 'text');
  let parsed = null;
  try { parsed = JSON.parse(block ? block.text : ''); } catch (e) { return { error: 'invalid' }; }
  const answer = validateAnswer(parsed, summary);
  return answer ? { answer, model: response.model } : { error: 'invalid' };
}

/** Qué IA usar: la forzada por AGENT_PROVIDER, o Claude si hay clave, o Workers AI si hay enlace. */
export function pickProvider(env) {
  const hasClaude = !!(env && env.ANTHROPIC_API_KEY), hasWai = !!(env && env.AI && typeof env.AI.run === 'function');
  const forced = env && env.AGENT_PROVIDER;
  if (forced === 'claude') return hasClaude ? 'claude' : null;
  if (forced === 'workers-ai') return hasWai ? 'workers-ai' : null;
  return hasClaude ? 'claude' : hasWai ? 'workers-ai' : null;
}

/** Ejemplo del formato pedido (para el segundo intento, sin modo JSON). */
const EXAMPLE = '{"resumen":"…","acciones":[{"prioridad":"ahora|pronto|preventiva","accion":"…","motivo":"…"}],"puntos_prioritarios":[{"n":1,"razon":"…"}],"advertencia":"…"}';

/** Saca el primer objeto JSON de un texto (con o sin ```json, con texto antes o después). */
export function extractJson(text) {
  if (text && typeof text === 'object') return text;
  if (typeof text !== 'string') return null;
  const t = text.trim().replace(/^```(?:json)?\s*/i, '').replace(/```\s*$/, '');
  try { return JSON.parse(t); } catch (e) { /* busca el bloque { … } */ }
  const a = t.indexOf('{'), b = t.lastIndexOf('}');
  if (a < 0 || b <= a) return null;
  try { return JSON.parse(t.slice(a, b + 1)); } catch (e) { return null; }
}

/** Acepta variantes comunes de modelos abiertos: acciones como texto, claves en inglés, objeto envuelto. */
export function normalizeAnswer(raw) {
  let a = raw;
  if (a && typeof a === 'object' && !a.resumen) {
    const inner = Object.values(a).find(v => v && typeof v === 'object' && !Array.isArray(v) && (v.resumen || v.summary));
    if (inner) a = inner;
  }
  if (!a || typeof a !== 'object') return null;
  const pick = (...k) => { for (const x of k) if (a[x] != null) return a[x]; return undefined; };
  const acc = pick('acciones', 'actions', 'recomendaciones') || [];
  return {
    resumen: pick('resumen', 'summary', 'analisis'),
    acciones: (Array.isArray(acc) ? acc : []).map(x => (typeof x === 'string'
      ? { prioridad: 'pronto', accion: x, motivo: '' }
      : { prioridad: String(x.prioridad || x.priority || 'pronto').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, ''),
          accion: x.accion || x.action || x.texto || '', motivo: x.motivo || x.reason || x.razon || '' })),
    puntos_prioritarios: (pick('puntos_prioritarios', 'puntos', 'priority_points') || []).map(p => ({ n: Number(p && (p.n != null ? p.n : p.numero)), razon: (p && (p.razon || p.reason)) || '' })),
    advertencia: pick('advertencia', 'warning', 'nota') || ''
  };
}

/** Llama a Workers AI (Llama 3.3 70B). Primero con modo JSON; si falla, un segundo intento pidiendo JSON en texto. */
export async function askWorkersAI(ai, summary) {
  const user = { role: 'user', content: 'Resumen del escenario (JSON):\n' + JSON.stringify(summary) };
  const attempts = [
    { stage: 'wai_json', params: { response_format: { type: 'json_schema', json_schema: SCHEMA } },
      system: SYSTEM + '\n- Responde únicamente en español y solo con el JSON pedido.' },
    { stage: 'wai_text', params: {},
      system: SYSTEM + '\n- Responde únicamente en español.\n- Tu respuesta debe ser SOLO un objeto JSON válido, sin texto antes ni después, con esta forma exacta:\n' + EXAMPLE }
  ];
  let lastError = 'wai_parse';
  for (const at of attempts) {
    let r;
    try {
      r = await ai.run(WORKERS_MODEL, Object.assign({ messages: [{ role: 'system', content: at.system }, user], max_tokens: 1500, temperature: 0.2 }, at.params));
    } catch (e) {
      const m = String((e && e.message) || e);
      if (/4006|neuron|allocation|quota/i.test(m)) return { error: 'quota' };
      lastError = /JSON Mode couldn't be met/i.test(m) ? 'wai_json_mode' : 'wai_api';
      continue;                                   // segundo intento sin modo JSON
    }
    const parsed = extractJson(r && r.response);
    if (!parsed) { lastError = 'wai_parse'; continue; }
    const answer = validateAnswer(normalizeAnswer(parsed), summary);
    if (answer) return { answer, model: WORKERS_MODEL, stage: at.stage };
    lastError = 'wai_shape';
  }
  return { error: lastError === 'wai_api' ? 'api' : 'invalid', detail: lastError };
}

export async function handleAgent(request, env, opts = {}) {
  const now = opts.now || Date.now();
  const provider = pickProvider(env);
  if (!provider) return fail(503, 'La IA no está configurada en este sitio. Se muestran las reglas del simulador.', 'no_key');
  if (!env.DB) return fail(503, 'Falta la base de datos para limitar el uso de la IA.', 'no_db');

  const len = Number(request.headers.get('Content-Length') || 0);
  if (len > LIMITS.maxBodyBytes) return fail(413, 'El resumen es demasiado grande.', 'too_big');
  let body;
  try { const t = await request.text(); if (t.length > LIMITS.maxBodyBytes) return fail(413, 'El resumen es demasiado grande.', 'too_big'); body = JSON.parse(t || '{}'); }
  catch (e) { return fail(400, 'El contenido enviado no es válido.', 'bad_json'); }
  const { value: summary, error } = sanitizeSummary(body);
  if (error) return fail(400, error, 'bad_summary');

  // Caché: el mismo escenario en los últimos 15 minutos no vuelve a gastar
  const key = await sha256(provider + ':' + JSON.stringify(summary));
  const hit = await env.DB.prepare('SELECT result FROM agent_cache WHERE key = ? AND created_at > ?').bind(key, now - LIMITS.cacheMs).first();
  if (hit) { try { return json(Object.assign(JSON.parse(hit.result), { cached: true })); } catch (e) { /* se recalcula */ } }

  // Límites de uso
  const ip = await ipHash(request, env);
  const mine = await env.DB.prepare('SELECT COUNT(*) AS n FROM agent_calls WHERE ip_hash = ? AND created_at > ?').bind(ip, now - 3600 * 1000).first();
  if (mine && Number(mine.n) >= LIMITS.perIpPerHour) return fail(429, 'Llegaste al límite de análisis con IA por hora. Intenta más tarde.', 'limit_ip');
  const all = await env.DB.prepare('SELECT COUNT(*) AS n FROM agent_calls WHERE created_at > ?').bind(now - 24 * 3600 * 1000).first();
  const perDay = Number(env.AGENT_DAILY_LIMIT) > 0 ? Number(env.AGENT_DAILY_LIMIT) : provider === 'claude' ? LIMITS.perDay : LIMITS.perDayFree;
  if (all && Number(all.n) >= perDay) return fail(429, 'Se alcanzó el límite diario de análisis con IA del sitio. Vuelve mañana.', 'limit_day');
  await env.DB.prepare('INSERT INTO agent_calls (ip_hash, created_at) VALUES (?, ?)').bind(ip, now).run();

  let r;
  if (provider === 'workers-ai') {
    r = await askWorkersAI(env.AI, summary);
    if (r.error === 'quota') return fail(429, 'Se acabó la cuota gratuita de IA de hoy. Vuelve mañana; mientras tanto se muestran las reglas.', 'quota');
    if (r.error === 'api') return fail(502, 'La IA no respondió. Se muestran las reglas del simulador.', 'api');
  } else {
    const Anthropic = await loadAnthropic();
    if (!Anthropic && !opts.client) return fail(503, 'Falta el SDK de Claude en el servidor. Se muestran las reglas del simulador.', 'no_sdk');
    try { r = await askClaude(opts.client || new Anthropic({ apiKey: env.ANTHROPIC_API_KEY }), summary); }
    catch (e) {
      if (!Anthropic) return fail(502, 'No se pudo contactar a la IA.', 'network');
      if (e instanceof Anthropic.RateLimitError) return fail(429, 'La IA está ocupada en este momento. Intenta en un minuto.', 'busy');
      if (e instanceof Anthropic.AuthenticationError) return fail(503, 'La clave de la IA no es válida. Revisa la configuración del sitio.', 'bad_key');
      if (e instanceof Anthropic.APIError) return fail(502, 'La IA no respondió. Se muestran las reglas del simulador.', 'api');
      return fail(502, 'No se pudo contactar a la IA.', 'network');
    }
  }
  if (r.error === 'refusal') return fail(502, 'La IA no pudo analizar este escenario. Se muestran las reglas del simulador.', 'refusal');
  if (r.error) return fail(502, 'La respuesta de la IA no fue válida. Intenta de nuevo.' + (r.detail ? ` (código: ${r.detail})` : ''), r.detail || r.error);

  const result = Object.assign({}, r.answer, { modelo: r.model || MODEL, proveedor: provider, generado: now, nivel: summary.nivel_reglas });
  await env.DB.prepare('INSERT OR REPLACE INTO agent_cache (key, result, created_at) VALUES (?, ?, ?)').bind(key, JSON.stringify(result), now).run();
  await env.DB.prepare('DELETE FROM agent_cache WHERE created_at < ?').bind(now - 24 * 3600 * 1000).run();
  return json(Object.assign(result, { cached: false }));
}
