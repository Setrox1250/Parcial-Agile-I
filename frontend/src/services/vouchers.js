import { llamarFuncion } from './supabase.js'

// Validación automática de la constancia (voucher) de un pago por transferencia
// (desde BCP o Interbank) o Yape con ValidApi. La imagen viaja en base64 a la
// Edge Function `validar-voucher`; no se guarda.
export const MAX_BYTES_VOUCHER = 3 * 1024 * 1024

export function leerComoDataUrl(archivo) {
  return new Promise((resolver, rechazar) => {
    const lector = new FileReader()
    lector.onload = () => resolver(lector.result)
    lector.onerror = () => rechazar(new Error('No se pudo leer la imagen.'))
    lector.readAsDataURL(archivo)
  })
}

// Bancos de origen de una transferencia. OTRO no tiene validación automática.
export const BANCOS_ORIGEN = [
  { valor: 'BCP', texto: 'BCP' },
  { valor: 'INTERBANK', texto: 'Interbank' },
  { valor: 'OTRO', texto: 'Otro banco (confirmación manual)' },
]

// Canales con validación automática activa: { habilitada, yape, bancos: [] }.
export async function disponibilidadVouchers() {
  try {
    return await llamarFuncion('validar-voucher')
  } catch {
    return null
  }
}

export async function validarVoucher(pagoId, archivo, bancoOrigen) {
  if (!archivo) return { ok: false, error: { code: 'IMAGEN_REQUERIDA', message: 'Seleccione la imagen del voucher.' } }
  if (!/^image\/(png|jpe?g|webp)$/.test(archivo.type)) {
    return { ok: false, error: { code: 'FORMATO', message: 'Use una imagen PNG, JPG o WEBP.' } }
  }
  if (archivo.size > MAX_BYTES_VOUCHER) {
    return { ok: false, error: { code: 'TAMANO', message: 'La imagen supera 3 MB.' } }
  }
  try {
    const imagen = await leerComoDataUrl(archivo)
    const cuerpo = await llamarFuncion('validar-voucher', { method: 'POST', body: { pagoId, imagen, ...(bancoOrigen ? { bancoOrigen } : {}) } })
    return { ok: true, data: cuerpo }
  } catch (error) {
    if (typeof error?.payload?.code === 'string') {
      return { ok: false, error: { ...error.payload, message: error.message } }
    }
    return { ok: false, error: { code: 'FALLO_RED', message: 'No se pudo validar el voucher.' } }
  }
}
