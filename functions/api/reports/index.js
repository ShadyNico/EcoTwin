// Cloudflare Pages Functions · /api/reports
// GET → lista de reportes · POST → crear reporte. La lógica está en server/reports-core.mjs.
import { handleList, handleCreate } from '../../../server/reports-core.mjs';

export const onRequestGet = ({ request, env }) => handleList(request, env);
export const onRequestPost = ({ request, env }) => handleCreate(request, env);
