import { soles } from './dinero.js'
import { hoyLima } from './fechasPrestamo.js'

// Utilidades puras de la tabla de cuotas de Inicio.

export const ETIQUETAS = {
  ROJO: 'Vencida',
  AMARILLO: 'Vence hoy',
  VERDE: 'Vence esta semana',
  NEGRO: 'Pagada',
}

const SIN_COLOR = 'Por vencer'

export function etiquetaDe(semaforo) {
  return Object.hasOwn(ETIQUETAS, semaforo) ? ETIQUETAS[semaforo] : SIN_COLOR
}

const ETIQUETAS_PRESTAMO = {
  PAGADA: 'Pagada',
  JUDICIAL: 'Judicial',
  OTRA_SUCURSAL: 'Otra sucursal',
}

// Texto de las etiquetas de préstamo que devuelve la búsqueda de cuotas.
export function etiquetaTexto(etiqueta) {
  return Object.hasOwn(ETIQUETAS_PRESTAMO, etiqueta) ? ETIQUETAS_PRESTAMO[etiqueta] : etiqueta
}

// Textos de las etiquetas de la fila; "Pagada" se omite si el chip de estado
// ya dice "Pagada" (fila NEGRO).
export function etiquetasVisibles(fila) {
  return (fila.etiquetas ?? [])
    .filter((e) => !(e === 'PAGADA' && fila.semaforo === 'NEGRO'))
    .map(etiquetaTexto)
}

// "Cobrar" en la tabla de cuotas se oculta en las pagadas (NEGRO); en los
// resultados de búsqueda solo se ofrece si el servidor marcó la fila cobrable.
export function puedeCobrar(fila, modo) {
  return modo === 'resultados' ? fila.cobrable === true : fila.semaforo !== 'NEGRO'
}

// Al pasar a pagada, lo que la fila debía se suma a lo que ya se había pagado
// (el servidor corrige la cifra exacta en la siguiente recarga).
function aNegro(fila) {
  const pagado = Math.round((Number(fila.pagado ?? 0) + Number(fila.totalAdeudado ?? 0)) * 100) / 100
  return { ...fila, semaforo: 'NEGRO', saldo: 0, mora: 0, totalAdeudado: 0, diasAtraso: 0, pagado }
}

// Combina la tabla que ve el usuario con lo que devolvió el servidor.
//  - Las recibidas mandan, en el orden del servidor.
//  - Una fila actual ausente pasa a NEGRO solo si ya era NEGRO o el servidor
//    confirmó el pago (pagadasIds); vuelve a la posición que tenía.
//  - Cualquier otra ausente (p. ej. pasó a judicial) se descarta.
export function fusionarCuotas(actuales, recibidas, pagadasIds) {
  const resultado = [...recibidas]
  const recibidasIds = new Set(recibidas.map((f) => f.cuotaId))
  actuales.forEach((fila, indice) => {
    if (recibidasIds.has(fila.cuotaId)) return
    if (fila.semaforo !== 'NEGRO' && !pagadasIds.has(fila.cuotaId)) return
    resultado.splice(Math.min(indice, resultado.length), 0, aNegro(fila))
  })
  return resultado
}

export function contarPorSemaforo(filas) {
  const cuentas = { ROJO: 0, AMARILLO: 0, VERDE: 0, NEGRO: 0 }
  for (const fila of filas) {
    if (Object.hasOwn(cuentas, fila.semaforo)) cuentas[fila.semaforo] += 1
  }
  return cuentas
}

// Con un color activo (ROJO/AMARILLO/VERDE) también se conservan las ya pagadas
// (NEGRO): una fila cobrada no debe desaparecer de la vista filtrada.
export function filtrarPorSemaforo(filas, filtro) {
  if (filtro == null) return filas
  if (filtro === 'NEGRO') return filas.filter((fila) => fila.semaforo === 'NEGRO')
  return filas.filter((fila) => fila.semaforo === filtro || fila.semaforo === 'NEGRO')
}

// Cuota pendiente más antigua del mismo préstamo anterior a `numero` (la de
// menor número que no esté pagada), o null si no hay ninguna.
export function cuotaAnteriorPendiente(filas, prestamoId, numero) {
  let anterior = null
  for (const f of filas) {
    if (f.prestamoId !== prestamoId || f.semaforo === 'NEGRO' || !(f.numero < numero)) continue
    if (anterior === null || f.numero < anterior.numero) anterior = f
  }
  return anterior
}

// Control de solicitudes: solo la última emitida es vigente, para que una
// respuesta tardía no pise a una más nueva.
export function crearSecuencia() {
  let ultimo = 0
  return {
    siguiente: () => ++ultimo,
    esVigente: (n) => n === ultimo && n > 0,
  }
}

// «En verificación · S/ 150.00»: pagos por transferencia o Yape que aún no se confirman
// y por eso no bajan la deuda de la fila. null si no hay ninguno.
export function textoVerificacion(verificacion) {
  if (!verificacion || !(verificacion.cantidad > 0)) return null
  const monto = soles(verificacion.monto)
  return verificacion.cantidad > 1
    ? `En verificación · ${verificacion.cantidad} pagos · ${monto}`
    : `En verificación · ${monto}`
}

// «7/12»: número de la cuota sobre el total de cuotas de su préstamo (si el servidor lo envía).
export function numeroDeCuota(fila) {
  return fila.totalCuotas > 0 ? `${fila.numero}/${fila.totalCuotas}` : String(fila.numero)
}

// La cuota tiene un abono pero aún debe saldo: «abono parcial».
export function esAbonoParcial(fila) {
  return fila.semaforo !== 'NEGRO' && Number(fila.abonado) > 0 && Number(fila.saldo) > 0
}

// Totales de lo que se está viendo (las filas ya pagadas no suman deuda).
export function totalesDe(filas) {
  const total = { cuotas: 0, saldo: 0, mora: 0, adeudado: 0 }
  for (const f of filas) {
    if (f.semaforo === 'NEGRO') continue
    total.cuotas += 1
    total.saldo += Number(f.saldo) || 0
    total.mora += Number(f.mora) || 0
    total.adeudado += Number(f.totalAdeudado) || 0
  }
  const r = (n) => Math.round(n * 100) / 100
  return { cuotas: total.cuotas, saldo: r(total.saldo), mora: r(total.mora), adeudado: r(total.adeudado) }
}

// Avance del cronograma de un préstamo (Expediente): cuotas pagadas y vencidas.
// `estadoCuotaDerivado` del expediente usa los mismos nombres: PAGADA, VENCIDA, PARCIAL, PENDIENTE.
export function resumirCronograma(cuotas, hoy = hoyLima()) {
  let pagadas = 0
  let vencidas = 0
  for (const c of cuotas ?? []) {
    const saldo = Number(c.saldo) || 0
    if (saldo <= 0.005) pagadas += 1
    else if (String(c.vencimiento ?? '').slice(0, 10) < hoy) vencidas += 1
  }
  return { pagadas, vencidas }
}

// «Pagado S/ 450.00» en las filas pagadas, donde saldo, mora y total quedan en cero.
export function textoPagado(fila) {
  if (fila.semaforo !== 'NEGRO' || !(Number(fila.pagado) > 0)) return null
  return `Pagado ${soles(fila.pagado)}`
}
