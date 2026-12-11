// Prueba local del agente con IA (Claude) usando un escenario de ejemplo.
// Cuesta aproximadamente US$ 0,02 por ejecución (Claude Opus 5.5).
//
// Credenciales (elige una):
//   ant auth login                 (inicio de sesión en el navegador, recomendado)
//   $env:ANTHROPIC_API_KEY = "…"   (clave de la Consola de Claude, en PowerShell)
//
// Uso:  node scripts/try-agent.mjs
import Anthropic from '@anthropic-ai/sdk';
import { askClaude, sanitizeSummary } from '../server/agent-core.mjs';

const example = {
  sector: 'Centro · radio 500 m',
  rules: { level: 'alto' },
  scenario: { rain: 60, duration: 2, maxDepth: 0.46, reduction: 0, drain: true, blockage: true, simulated: true, zones: 10 },
  points: [
    { n: 1, place: 'Av. Esmeraldas y Av. 29 de Mayo', barrio: 'Urb. Ciudad Jardín', depth: 0.42, level: 'alto', buildings: 372, people: 2100 },
    { n: 2, place: 'Antonio Ante y Antonio José de Sucre', barrio: 'Coop. 17 de Diciembre', depth: 0.34, level: 'alto', buildings: 40, people: 310 },
    { n: 3, place: 'Guayaquil y Atacazo', barrio: '', depth: 0.18, level: 'medio', buildings: 15, people: 120 }
  ],
  people: { buildings: 633, homes: 1254, people: 4389 },
  forecast: { level: 'amarillo', accumulated24h: 24.5, peakHour: '14:00' },
  liveRain: 1.2,
  alerts: { prepared: 0, pending: 0 },
  reports: { flood: 1, drain: 1, landslide: 0 }
};

const { value, error } = sanitizeSummary(example);
if (error) { console.error(error); process.exit(1); }
try {
  const r = await askClaude(new Anthropic(), value);
  if (r.error) { console.error('La IA no devolvió un análisis válido:', r.error); process.exit(1); }
  console.log(`Modelo: ${r.model}\n\n${r.answer.resumen}\n`);
  r.answer.acciones.forEach((a, i) => console.log(`${i + 1}. [${a.prioridad}] ${a.accion}\n   ${a.motivo}`));
  if (r.answer.puntos_prioritarios.length) console.log('\nAtender primero:', r.answer.puntos_prioritarios.map(p => `${p.n} (${p.razon})`).join(' · '));
  if (r.answer.advertencia) console.log('\nOjo:', r.answer.advertencia);
} catch (e) {
  if (e instanceof Anthropic.AuthenticationError) console.error('Sin credenciales válidas: ejecuta «ant auth login» o define ANTHROPIC_API_KEY.');
  else if (e instanceof Anthropic.APIError) console.error(`Error de la API (${e.status}):`, e.message);
  else console.error('No se pudo contactar a la API:', e.message);
  process.exit(1);
}
