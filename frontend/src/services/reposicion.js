import { llamarFuncion } from './supabase.js'

// Solicitud de reposición de caja al administrador (el dueño del negocio).
//   solicitarReposicion(clave) → { ok: true, data: { idempotente } }
//                              | { ok: false, error: { code, message } }
// La clave idempotente permite reintentar sin crear dos solicitudes.
const AVISOS = {
  REPOSICION_PENDIENTE: 'Ya tienes una reposición pendiente. El administrador la atenderá; revisa Reposiciones.',
  CAJA_SIN_DIFERENCIA: 'Tu caja ya está completa: el préstamo supera el monto con el que la abriste. Usa transferencia.',
  CAJA_NO_ABIERTA: 'Abre tu caja de hoy para solicitar una reposición.',
}

export async function solicitarReposicion(clave) {
  try {
    const cuerpo = await llamarFuncion('reposicion', { method: 'POST', body: { accion: 'SOLICITAR', clave } })
    return { ok: true, data: { idempotente: cuerpo?.resultado?.idempotente === true } }
  } catch (error) {
    const code = error?.payload?.code ?? 'FALLO_REPOSICION'
    return { ok: false, error: { code, message: AVISOS[code] ?? 'No se pudo solicitar la reposición.' } }
  }
}
