import { llamarFuncion } from './supabase.js'

// Pasarela de pagos Culqi. El token de tarjeta se genera en el navegador con la
// llave pública (Culqi Checkout); el cargo lo crea la Edge Function `pasarela`
// con la llave secreta, que nunca llega al frontend.
export async function configuracionPasarela() {
  try {
    const cuerpo = await llamarFuncion('pasarela')
    return { ok: true, data: cuerpo }
  } catch {
    return { ok: false, error: { code: 'FALLO_RED', message: 'No se pudo consultar la pasarela de pagos.' } }
  }
}

export async function cobrarConTarjeta({ prestamoId, monto, tokenId, email, idempotencyKey }) {
  try {
    const cuerpo = await llamarFuncion('pasarela', {
      method: 'POST',
      body: { prestamoId, monto: Number(monto), tokenId, email, idempotencyKey },
    })
    return { ok: true, data: cuerpo }
  } catch (error) {
    if (typeof error?.payload?.code === 'string') {
      return { ok: false, error: { ...error.payload, message: error.message } }
    }
    return { ok: false, error: { code: 'FALLO_RED', message: 'No se pudo procesar el pago con tarjeta.' } }
  }
}

let cargaScript = null
// Carga el script oficial de Culqi Checkout una sola vez.
export function cargarCulqiCheckout() {
  if (window.Culqi) return Promise.resolve(window.Culqi)
  if (!cargaScript) {
    cargaScript = new Promise((resolver, rechazar) => {
      const s = document.createElement('script')
      s.src = 'https://checkout.culqi.com/js/v4'
      s.async = true
      s.onload = () => resolver(window.Culqi)
      s.onerror = () => {
        cargaScript = null
        rechazar(new Error('No se pudo cargar Culqi Checkout'))
      }
      document.head.appendChild(s)
    })
  }
  return cargaScript
}

// Abre el checkout y resuelve con el id del token (tkn_…) o rechaza si se cierra
// o la tarjeta es inválida. Culqi invoca `window.culqi` al terminar.
export async function obtenerTokenTarjeta({ publicKey, monto, titulo }) {
  const Culqi = await cargarCulqiCheckout()
  return new Promise((resolver, rechazar) => {
    Culqi.publicKey = publicKey
    Culqi.settings({ title: titulo, currency: 'PEN', amount: Math.round(Number(monto) * 100) })
    Culqi.options({ lang: 'auto', modal: true, paymentMethods: { tarjeta: true } })
    window.culqi = () => {
      if (Culqi.token?.id) {
        const id = Culqi.token.id
        Culqi.close()
        resolver(id)
      } else {
        rechazar(new Error(Culqi.error?.user_message ?? 'No se pudo validar la tarjeta.'))
      }
    }
    Culqi.open()
  })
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
