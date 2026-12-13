import { llamarFuncion } from './supabase.js'

// Pasarelas de pago. El token se genera en el navegador con la llave pública
// (ver ./pasarelas/); el cargo lo crea la Edge Function `pasarela` con la llave
// secreta, que nunca llega al frontend.

// { ok, data: { habilitada, proveedores: [{ id, nombre, metodos, publicKey }] } }
export async function configuracionPasarela() {
  try {
    const cuerpo = await llamarFuncion('pasarela')
    return { ok: true, data: cuerpo }
  } catch {
    return { ok: false, error: { code: 'FALLO_RED', message: 'No se pudo consultar la pasarela de pagos.' } }
  }
}

export async function cobrarEnLinea(cobro) {
  try {
    const cuerpo = await llamarFuncion('pasarela', { method: 'POST', body: cobro })
    return { ok: true, data: cuerpo }
  } catch (error) {
    if (typeof error?.payload?.code === 'string') {
      return { ok: false, error: { ...error.payload, message: error.message } }
    }
    return {
      ok: false,
      error: { code: 'FALLO_RED', message: 'No se pudo confirmar el cobro. Revise el historial antes de volver a cobrar.' },
    }
  }
}

// Flow Perú: Yape con QR, banca móvil o agente (PagoEfectivo). El servidor crea la
// orden y devuelve el link de pago de Flow, que se abre en la PC para que el
// cliente escanee el QR. El pago se registra solo cuando Flow lo confirma.
function errorTipado(error, mensajeRed) {
  if (typeof error?.payload?.code === 'string') {
    return { ok: false, error: { ...error.payload, message: error.message } }
  }
  return { ok: false, error: { code: 'FALLO_RED', message: mensajeRed } }
}

export async function crearOrdenFlow({ prestamoId, monto, email, idempotencyKey }) {
  try {
    const cuerpo = await llamarFuncion('pasarela', {
      method: 'POST',
      body: { proveedor: 'FLOW', prestamoId, monto: Number(monto), email: email || undefined, idempotencyKey },
    })
    if (cuerpo?.orden?.urlPago) return { ok: true, data: cuerpo.orden }
    return { ok: false, error: { code: 'RESPUESTA_INESPERADA', message: 'Flow no devolvió el link de pago.' } }
  } catch (error) {
    return errorTipado(error, 'No se pudo crear la orden de pago en Flow.')
  }
}

export async function consultarOrdenFlow(ordenId) {
  try {
    const cuerpo = await llamarFuncion('pasarela', { path: `?orden=${encodeURIComponent(ordenId)}` })
    if (cuerpo?.orden) return { ok: true, data: cuerpo.orden }
    return { ok: false, error: { code: 'RESPUESTA_INESPERADA', message: 'Respuesta inesperada al consultar la orden.' } }
  } catch (error) {
    return errorTipado(error, 'No se pudo consultar la orden de Flow.')
  }
}
