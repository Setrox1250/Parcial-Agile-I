import { llamarFuncion } from './supabase.js'

// Configuración del negocio: firma del contrato y modo demo/producción.
async function llamar(opciones, campo, mensaje) {
  try {
    const cuerpo = await llamarFuncion('configuracion', opciones)
    if (cuerpo && campo in cuerpo) return { ok: true, data: cuerpo }
    return { ok: false, error: { code: 'RESPUESTA_INESPERADA', message: mensaje } }
  } catch (error) {
    if (typeof error?.payload?.code === 'string') return { ok: false, error: error.payload }
    return { ok: false, error: { code: 'FALLO_RED', message: mensaje } }
  }
}

// { ok, data: { firma: string|null, modoDemo: boolean } }
export const obtenerConfiguracion = () =>
  llamar({}, 'modoDemo', 'No se pudo cargar la configuración.')

export const guardarFirma = (firma) =>
  llamar({ method: 'PATCH', path: '/firma', body: { firma } }, 'firma', 'No se pudo guardar la firma.')

export const quitarFirma = () =>
  llamar({ method: 'DELETE', path: '/firma' }, 'firma', 'No se pudo quitar la firma.')

export const fijarModo = (demo) =>
  llamar({ method: 'PATCH', path: '/modo', body: { demo } }, 'modoDemo', 'No se pudo cambiar el modo.')
