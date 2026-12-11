// Cloudflare Pages Functions · /api/reports/:id/photo → foto JPEG del reporte.
import { handlePhoto } from '../../../../server/reports-core.mjs';

export const onRequestGet = ({ request, env, params }) => handlePhoto(request, env, params.id);
