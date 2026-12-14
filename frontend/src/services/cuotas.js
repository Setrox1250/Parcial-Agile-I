import { llamarFuncion } from './supabase.js'

// Cuotas por cobrar de la sucursal (tabla de Inicio).
//   listarCuotas()          → { ok: true, data: { hoy, filas, truncado? } } | { ok: false, error }
//   buscarCuotas(texto)     → igual que listarCuotas, con todas las cuotas del cliente (cualquier sucursal/estado);
//                             la fila añade estadoPrestamo, etiquetas, cobrable y semaforo puede ser 'NEGRO'
//   listarFondos()          → { ok: true, data: { fondos: [{ sucursalId, codigo, nombre, propia, capitalAsignado,
//                             desembolsado, reservado, cobrado, disponible }] } } (ADMIN y SUPERVISOR_FINANCIERO)
//   verificarCuotas([ids])  → { ok: true, data: { hoy, cuotas: [{ cuotaId, totalAdeudado, pagada }] } }
// fila: { cuotaId, prestamoId, numero, prestatario: { tipo, documento, nombre }, sucursal,
//         vencimiento, saldo, mora, totalAdeudado, diasAtraso,
//         semaforo: 'ROJO'|'AMARILLO'|'VERDE'|null }

function errorDe(error, mensaje) {
  const e = error?.payload
  if (typeof e?.code === 'string') return { ok: false, error: e }
  return { ok: false, error: { code: 'FALLO_RED', message: mensaje } }
}

const INESPERADA = {
  ok: false,
  error: { code: 'RESPUESTA_INESPERADA', message: 'Respuesta inesperada del servicio de cuotas.' },
}

// todas: también las cuotas de las demás sucursales (para quien no es ADMIN).
export async function listarCuotas({ todas = false } = {}) {
  try {
    const cuerpo = await llamarFuncion('cuotas', { path: todas ? '?todas=1' : '' })
    if (Array.isArray(cuerpo?.filas)) return { ok: true, data: cuerpo }
    return INESPERADA
  } catch (error) {
    return errorDe(error, 'No se pudieron cargar las cuotas.')
  }
}

export async function buscarCuotas(texto) {
  try {
    const cuerpo = await llamarFuncion('cuotas', { path: `?q=${encodeURIComponent(texto)}` })
    if (Array.isArray(cuerpo?.filas)) return { ok: true, data: cuerpo }
    return INESPERADA
  } catch (error) {
    return errorDe(error, 'No se pudo buscar las cuotas.')
  }
}

export async function listarFondos() {
  try {
    const cuerpo = await llamarFuncion('cuotas', { path: '?fondos=1' })
    if (Array.isArray(cuerpo?.fondos)) return { ok: true, data: cuerpo }
    return INESPERADA
  } catch (error) {
    return errorDe(error, 'No se pudo cargar el fondo para prestar.')
  }
}

export async function verificarCuotas(ids) {
  if (ids.length === 0) return { ok: true, data: { hoy: null, cuotas: [] } }
  try {
    const cuerpo = await llamarFuncion('cuotas', { path: `?verificar=${ids.join(',')}` })
    if (Array.isArray(cuerpo?.cuotas)) return { ok: true, data: cuerpo }
    return INESPERADA
  } catch (error) {
    return errorDe(error, 'No se pudo verificar el pago de las cuotas.')
  }
}
