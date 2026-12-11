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
