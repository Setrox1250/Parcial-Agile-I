import { handleCors } from '../_shared/cors.js'
import { json, errorResponse } from '../_shared/response.js'
import { requireAuth, requireRole } from '../_shared/auth.js'
import { createAdminClient } from '../_shared/supabase.js'
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

Deno.serve(async (req) => {
  const preflight = handleCors(req)
  if (preflight) return preflight
  const { perfil, error } = await requireAuth(req)
  if (error) return error
  const roleError = requireRole(perfil, ['ADMIN', 'SUPERVISOR_FINANCIERO'])
  if (roleError) return roleError
  const admin = createAdminClient()
  if (new URL(req.url).pathname.endsWith('/notificaciones')) {
    if (req.method === 'GET') {
      const [lista, conteo] = await Promise.all([
        admin.from('avisos_reposicion').select('id,reposicion_id,tipo,creado_en,leido_en').eq('destinatario_id', perfil.auth_user_id).order('creado_en', { ascending: false }).limit(30),
        admin.from('avisos_reposicion').select('id', { count: 'exact', head: true }).eq('destinatario_id', perfil.auth_user_id).is('leido_en', null),
      ])
      if (lista.error || conteo.error) return errorResponse('No se pudieron consultar los avisos.', 500, 'INTERNAL_ERROR')
      return json({ avisos: lista.data ?? [], noLeidos: conteo.count ?? 0 })
    }
    if (req.method !== 'PATCH') return errorResponse('Use GET o PATCH.', 405, 'METHOD_NOT_ALLOWED')
    let body
    try { body = await req.json() } catch { return errorResponse('JSON inválido.', 400, 'INVALID_JSON') }
    if (!UUID.test(body?.id ?? '')) return errorResponse('Aviso inválido.', 400, 'VALIDATION_ERROR')
    const { data, error: fallo } = await admin.from('avisos_reposicion').update({ leido_en: new Date().toISOString() })
      .eq('id', body.id).eq('destinatario_id', perfil.auth_user_id).select('id').maybeSingle()
    if (fallo) return errorResponse('No se pudo marcar el aviso.', 500, 'INTERNAL_ERROR')
    if (!data) return errorResponse('Aviso no encontrado.', 404, 'NOT_FOUND')
    return json({ ok: true })
  }
  if (req.method === 'GET') {
    let consulta = admin.from('reposiciones_caja').select('id, estado, solicitada_en, monto_enviado, codigo_hermes, enviado_en, caja_id, cajas_asesor!inner(asesor_id, sucursal_id, monto_inicial, sucursales(nombre))').order('solicitada_en', { ascending: false }).limit(100)
    if (perfil.rol !== 'ADMIN') consulta = consulta.eq('cajas_asesor.asesor_id', perfil.auth_user_id)
    const { data, error: fallo } = await consulta
    if (fallo) return errorResponse('No se pudieron consultar reposiciones.', 500, 'INTERNAL_ERROR')
    const ids = (data ?? []).map((r) => r.id)
    const entregas = ids.length ? await admin.from('reposiciones_entregas').select('reposicion_id, monto, precinto, recibido_en').in('reposicion_id', ids).order('recibido_en') : { data: [], error: null }
    if (entregas.error) return errorResponse('No se pudieron consultar entregas.', 500, 'INTERNAL_ERROR')
    const cajas = [...new Set((data ?? []).map((r) => r.caja_id))]
    const saldos = await Promise.all(cajas.map((id) => admin.rpc('saldo_caja', { p_caja: id })))
    if (saldos.some((r) => r.error)) return errorResponse('No se pudo consultar el saldo.', 500, 'INTERNAL_ERROR')
    const porCaja = new Map(cajas.map((id, i) => [id, saldos[i].data]))
    const asesores = [...new Set((data ?? []).map((r) => r.cajas_asesor.asesor_id))]
    const perfiles = asesores.length ? await admin.from('perfiles').select('auth_user_id,nombre_visible').in('auth_user_id', asesores) : { data: [], error: null }
    if (perfiles.error) return errorResponse('No se pudieron consultar asesores.', 500, 'INTERNAL_ERROR')
    const nombres = new Map((perfiles.data ?? []).map((p) => [p.auth_user_id, p.nombre_visible]))
    return json({ reposiciones: (data ?? []).map((r) => ({ ...r, asesorNombre: nombres.get(r.cajas_asesor.asesor_id) ?? 'Asesor', saldo: porCaja.get(r.caja_id), entregas: (entregas.data ?? []).filter((e) => e.reposicion_id === r.id) })) })
  }
  if (req.method !== 'POST') return errorResponse('Use GET o POST.', 405, 'METHOD_NOT_ALLOWED')
  let body
  try { body = await req.json() } catch { return errorResponse('JSON inválido.', 400, 'INVALID_JSON') }
  let nombre, parametros
  if (body?.accion === 'SOLICITAR' && perfil.rol === 'SUPERVISOR_FINANCIERO' && UUID.test(body.clave ?? '')) {
    nombre = 'solicitar_reposicion'; parametros = { p_actor: perfil.auth_user_id, p_clave: body.clave }
  } else if (body?.accion === 'ENVIAR' && perfil.rol === 'ADMIN' && UUID.test(body.id ?? '') && typeof body.monto === 'number' && Number.isFinite(body.monto) && typeof body.codigo === 'string') {
    nombre = 'enviar_reposicion'; parametros = { p_actor: perfil.auth_user_id, p_id: body.id, p_monto: body.monto, p_codigo: body.codigo }
  } else if (body?.accion === 'RECIBIR' && perfil.rol === 'SUPERVISOR_FINANCIERO' && UUID.test(body.id ?? '') && UUID.test(body.clave ?? '') && typeof body.monto === 'number' && Number.isFinite(body.monto) && typeof body.precinto === 'string') {
    nombre = 'recibir_reposicion'; parametros = { p_actor: perfil.auth_user_id, p_id: body.id, p_entrega: body.clave, p_monto: body.monto, p_precinto: body.precinto }
  } else return errorResponse('Datos o permisos inválidos.', 400, 'VALIDATION_ERROR')
  const { data, error: fallo } = await admin.rpc(nombre, parametros)
  if (fallo || !data) return errorResponse('No se pudo procesar la reposición.', 500, 'INTERNAL_ERROR')
  if (!data.ok) return errorResponse(`No se pudo procesar: ${data.motivo}`, 409, data.motivo, { disponible: data.disponible })
  return json({ resultado: data })
})
