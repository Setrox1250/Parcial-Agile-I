import { llamarFuncion } from './supabase.js'

export async function listarDesembolsos() {
  try {
    const cuerpo = await llamarFuncion('desembolso')
    if (!Array.isArray(cuerpo?.historial)) throw new Error('Historial no disponible.')
    return { ok: true, data: { historial: cuerpo.historial } }
  } catch (error) {
    return { ok: false, error: { message: error.message || 'No se pudo consultar el historial.' } }
  }
}
