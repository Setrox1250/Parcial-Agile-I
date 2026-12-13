import { llamarFuncion } from './supabase.js'

// Comprobante interno de pago y contrato de préstamo (imprimibles).
async function leer(path, campo, mensaje) {
  try {
    const cuerpo = await llamarFuncion('documentos', { path })
    if (cuerpo?.[campo]) return { ok: true, data: cuerpo[campo] }
    return { ok: false, error: { code: 'RESPUESTA_INESPERADA', message: mensaje } }
  } catch (error) {
    if (typeof error?.payload?.code === 'string') return { ok: false, error: error.payload }
    return { ok: false, error: { code: 'FALLO_RED', message: mensaje } }
  }
}

export const obtenerComprobante = (pagoId) =>
  leer(`/comprobante/${pagoId}`, 'comprobante', 'No se pudo cargar el comprobante.')

export const obtenerContrato = (prestamoId) =>
  leer(`/contrato/${prestamoId}`, 'contrato', 'No se pudo cargar el contrato.')

// El servidor arma el correo desde el comprobante guardado; aquí solo viaja la dirección.
export async function enviarComprobante(pagoId, correo) {
  const generico = { code: 'FALLO_RED', message: 'No se pudo enviar el comprobante. Inténtalo de nuevo.' }
  try {
    const cuerpo = await llamarFuncion('documentos', { method: 'POST', path: `/comprobante/${pagoId}/correo`, body: { correo } })
    return cuerpo?.enviado ? { ok: true, data: cuerpo } : { ok: false, error: generico }
  } catch (error) {
    return { ok: false, error: typeof error?.payload?.code === 'string' ? error.payload : generico }
  }
}
