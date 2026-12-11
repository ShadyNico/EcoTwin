// Cloudflare Pages Functions · /api/agent
// POST → análisis del escenario escrito por una IA. La lógica está en server/agent-core.mjs.
// Necesita UNO de estos (configuración del proyecto en Cloudflare):
//   - enlace Workers AI con el nombre AI   → gratis con cuota diaria (Llama 3.3 70B)
//   - secreto ANTHROPIC_API_KEY            → Claude (de pago)
// y la base D1 enlazada como DB (la misma de los reportes), para limitar el uso.
import { handleAgent } from '../../server/agent-core.mjs';

export const onRequestPost = ({ request, env }) => handleAgent(request, env);
