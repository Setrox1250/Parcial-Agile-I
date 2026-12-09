import { llamarFuncion } from './supabase.js'

// Cartera de la sucursal con semáforo (lineamientos 12/2026).
//   listarCartera()        → listado inicial: vigentes del mes + morosos de la sucursal.
//   listarCartera('texto') → búsqueda por DNI, RUC o nombre en todas las sucursales,
//                            incluidos pagados y judiciales.
// Resultado: { ok: true, data: { modo, hoy, prestamos: [fila] } } | { ok: false, error }
// fila: { id, prestatario, sucursal, otraSucursal, principal, estado, judicial,
//         semaforo: 'ROJO'|'AMARILLO'|'VERDE'|'NEGRO'|null, moroso, diasAtraso,
//         proximoVencimiento, saldo, mora, totalAdeudado }
export async function listarCartera(q = '') {
  try {
    const texto = q.trim()
    const cuerpo = await llamarFuncion('cartera', {
      path: texto ? `?q=${encodeURIComponent(texto)}` : '',
    })
    if (Array.isArray(cuerpo?.prestamos)) return { ok: true, data: cuerpo }
    return { ok: false, error: { code: 'RESPUESTA_INESPERADA', message: 'Respuesta inesperada del servicio de cartera.' } }
  } catch (error) {
    const e = error?.payload
    if (typeof e?.code === 'string') return { ok: false, error: e }
    return { ok: false, error: { code: 'FALLO_RED', message: 'No se pudo cargar la cartera.' } }
  }
}
