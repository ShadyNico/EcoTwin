// Cloudflare Pages Functions · /api/reports/:id
// PUT → editar un reporte propio · DELETE → borrar un reporte propio.
import { handleUpdate, handleDelete } from '../../../server/reports-core.mjs';

export const onRequestPut = ({ request, env, params }) => handleUpdate(request, env, params.id);
export const onRequestDelete = ({ request, env, params }) => handleDelete(request, env, params.id);
