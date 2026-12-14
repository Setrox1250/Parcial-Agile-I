import { handleCors } from '../_shared/cors.js'
import { json, errorResponse } from '../_shared/response.js'
import { requireAuth, requireRole } from '../_shared/auth.js'
import { createAdminClient } from '../_shared/supabase.js'

Deno.serve(async (req) => {
  const preflight = handleCors(req)
  if (preflight) return preflight
  const { perfil, error } = await requireAuth(req)
  if (error) return error
  const roleError = requireRole(perfil, ['SUPERVISOR_FINANCIERO'])
  if (roleError) return roleError
  const admin = createAdminClient()
  if (req.method === 'GET') {
    // Una caja de un día anterior se cierra antes de mostrarla (nuevo día, nueva caja).
    await admin.rpc('cerrar_cajas_vencidas', { p_asesor: perfil.auth_user_id })
    const { data, error: lecturaError } = await admin.from('cajas_asesor')
      .select('id, monto_inicial, abierta_en, sucursal_id').eq('asesor_id', perfil.auth_user_id)
      .is('cerrada_en', null).maybeSingle()
    if (lecturaError) return errorResponse('No se pudo consultar la caja.', 500, 'INTERNAL_ERROR')
    if (!data) return json({ caja: null })
    const { data: saldo, error: saldoError } = await admin.rpc('saldo_caja', { p_caja: data.id })
    if (saldoError) return errorResponse('No se pudo consultar el saldo.', 500, 'INTERNAL_ERROR')
    const [movimientos, entregas] = await Promise.all([
      admin.from('movimientos_caja').select('id,tipo,importe,creado_en').eq('caja_id', data.id).order('creado_en', { ascending: false }).limit(30),
      admin.from('reposiciones_entregas').select('id,monto,recibido_en,reposiciones_caja!inner(caja_id)').eq('reposiciones_caja.caja_id', data.id).order('recibido_en', { ascending: false }).limit(30),
    ])
    if (movimientos.error || entregas.error) return errorResponse('No se pudieron consultar los movimientos.', 500, 'INTERNAL_ERROR')
    const historial = [
      ...(movimientos.data ?? []).map((m) => ({ id: m.id, tipo: m.tipo, importe: m.importe, fecha: m.creado_en })),
      ...(entregas.data ?? []).map((e) => ({ id: e.id, tipo: 'REPOSICION', importe: e.monto, fecha: e.recibido_en })),
    ].sort((a, b) => b.fecha.localeCompare(a.fecha)).slice(0, 30)
    const hoyLima = (instante) => new Intl.DateTimeFormat('sv-SE', { timeZone: 'America/Lima' }).format(instante)
    const deAyer = hoyLima(new Date(data.abierta_en)) < hoyLima(new Date())
    return json({ caja: { ...data, saldo, historial, deAyer } })
  }
  if (req.method !== 'POST') return errorResponse('Use GET o POST.', 405, 'METHOD_NOT_ALLOWED')
  let body
  try { body = await req.json() } catch { return errorResponse('JSON inválido.', 400, 'INVALID_JSON') }
  if (body?.accion === 'CERRAR') {
    const { data: cierre, error: cierreError } = await admin.rpc('cerrar_caja_asesor', { p_asesor_id: perfil.auth_user_id })
    if (cierreError || !cierre) return errorResponse('No se pudo cerrar la caja.', 500, 'INTERNAL_ERROR')
    if (!cierre.ok) {
      const avisos = {
        CAJA_NO_ABIERTA: 'No tienes una caja abierta.',
        REPOSICION_EN_CURSO: 'Tienes una reposición en camino: recíbela antes de cerrar la caja.',
      }
      return errorResponse(avisos[cierre.motivo] ?? 'No se pudo cerrar la caja.', 409, cierre.motivo)
    }
    return json({ cajaId: cierre.caja_id, saldoCierre: cierre.saldo_cierre })
  }
  if (typeof body?.montoInicial !== 'number' || !Number.isFinite(body.montoInicial) ||
      body.montoInicial < 0 || body.montoInicial > 50000 || Math.abs(Math.round(body.montoInicial * 100) - body.montoInicial * 100) > 1e-7) {
    return errorResponse('Indique un monto inicial entre S/ 0 y S/ 50 000 con hasta dos decimales.', 400, 'MONTO_INICIAL_INVALIDO')
  }
  const { data, error: rpcError } = await admin.rpc('abrir_caja_asesor', {
    p_asesor_id: perfil.auth_user_id, p_monto_inicial: body.montoInicial,
  })
  if (rpcError || !data) return errorResponse('No se pudo abrir la caja.', 500, 'INTERNAL_ERROR')
  if (!data.ok) {
    const avisos = {
      CAJA_YA_ABIERTA: 'Ya tienes una caja abierta hoy.',
      CAJA_ANTERIOR_PENDIENTE: 'Tu caja de un día anterior sigue abierta porque tiene una reposición en camino. Recíbela y ciérrala para abrir la de hoy.',
    }
    return errorResponse(avisos[data.motivo] ?? 'No se pudo abrir la caja.', 409, data.motivo)
  }
  return json({ cajaId: data.caja_id }, 201)
})
