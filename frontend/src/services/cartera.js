import { llamarFuncion } from './supabase.js'

// Cartera de la sucursal con semáforo (lineamientos 12/2026).
//   listarCartera()                    → listado inicial: vigentes del mes + morosos.
//   listarCartera({ sucursal })        → listado de la sucursal elegida (ADMIN y
//                                        supervisores); 'todas' para no filtrar.
//   listarCartera({ pagados: true })   → préstamos pagados de la sucursal elegida.
//   listarCartera({ q: 'texto' })      → búsqueda por DNI, RUC o nombre en todas
//                                        las sucursales (ignora sucursal/pagados).
// Resultado: { ok: true, data: { modo, hoy, prestamos: [fila], sucursales } } | { ok: false, error }
// fila: { id, prestatario, sucursal, otraSucursal, principal, estado, judicial,
//         semaforo: 'ROJO'|'AMARILLO'|'VERDE'|'NEGRO'|null, moroso, diasAtraso,
//         proximoVencimiento, saldo, mora, totalAdeudado }
export async function listarCartera(opciones = {}) {
  const opciones2 = typeof opciones === 'string' ? { q: opciones } : (opciones ?? {})
  const params = new URLSearchParams()
  const texto = String(opciones2.q ?? '').trim()
  if (texto) params.set('q', texto)
  if (opciones2.sucursal) params.set('sucursal', opciones2.sucursal)
  if (opciones2.pagados) params.set('pagados', '1')
  const qs = params.toString()

  try {
    const cuerpo = await llamarFuncion('cartera', { path: qs ? `?${qs}` : '' })
    if (Array.isArray(cuerpo?.prestamos)) return { ok: true, data: cuerpo }
    return { ok: false, error: { code: 'RESPUESTA_INESPERADA', message: 'Respuesta inesperada del servicio de cartera.' } }
  } catch (error) {
    const e = error?.payload
    if (typeof e?.code === 'string') return { ok: false, error: e }
    return { ok: false, error: { code: 'FALLO_RED', message: 'No se pudo cargar la cartera.' } }
  }
}
