import { handleCors } from '../_shared/cors.js'
import { json, errorResponse } from '../_shared/response.js'
import { requireAuth, requireRole } from '../_shared/auth.js'
import { createAdminClient } from '../_shared/supabase.js'

Deno.serve(async (req) => {
  const preflight = handleCors(req)
  if (preflight) return preflight
  if (req.method !== 'POST') return errorResponse('Use POST', 405, 'METHOD_NOT_ALLOWED')
  const { perfil, error } = await requireAuth(req)
  if (error) return error
  const roleError = requireRole(perfil, ['ADMIN', 'SUPERVISOR_FINANCIERO'])
  if (roleError) return roleError
  let body
  try { body = await req.json() } catch { return errorResponse('JSON inválido', 400, 'INVALID_JSON') }
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(body?.personaId ?? '') ||
      body?.cotejoPresencial !== true || typeof body?.noCaduca !== 'boolean' ||
      (perfil.rol === 'ADMIN' && !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(body?.sucursalId ?? '')) ||
      (body.noCaduca ? body.fechaCaducidad !== null : !/^\d{4}-\d{2}-\d{2}$/.test(body.fechaCaducidad ?? ''))) {
    return errorResponse('Confirme el cotejo y la fecha impresa o indique que no caduca.', 400, 'VALIDATION_ERROR')
  }
  const admin = createAdminClient()
  const { data, error: rpcError } = await admin.rpc('registrar_revision_dni', {
    p_persona_id: body.personaId, p_fecha_caducidad: body.fechaCaducidad,
    p_no_caduca: body.noCaduca, p_actor: perfil.auth_user_id, p_sucursal_id: perfil.rol === 'ADMIN' ? body.sucursalId : null,
  })
  if (rpcError || !data) return errorResponse('No se pudo registrar la revisión.', 400, 'REVISION_INVALIDA')
  if (!data.ok) return errorResponse(data.motivo === 'DNI_CADUCADO' ? 'El DNI está vencido. La revisión quedó registrada y bloquea nuevos préstamos.' : 'No se pudo registrar la revisión; compruebe la fecha y la sucursal.', 400, data.motivo)
  return json({ revision: data }, 201)
})
