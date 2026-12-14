// Formato monetario en soles (PEN) — reutilizable en HU-05, HU-07 y HU-09.
export function soles(valor) {
  return `S/ ${Number(valor).toLocaleString('es-PE', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`
}

// Fecha local YYYY-MM-DD (evita el desfase UTC de toISOString).
export function hoyLocal() {
  const d = new Date()
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(
    d.getDate(),
  ).padStart(2, '0')}`
}

// Cobro en efectivo: sin monedas menores a S/ 0.10, se baja a favor del cliente al
// múltiplo de S/ 0.10 (102.21 → 102.20). Cálculo en céntimos enteros.
export function redondearEfectivo(valor) {
  const centimos = Math.round(Number(valor) * 100)
  return Math.floor(centimos / 10) * 10 / 100
}

// Monto que se propone en el formulario de cobro (texto con 2 decimales): en efectivo el
// total se baja a S/ 0.10; un total menor a S/ 0.10 se deja tal cual para no proponer cero.
export function montoSugerido(total, medio) {
  const redondeado = medio === 'EFECTIVO' ? redondearEfectivo(total) : Number(total)
  return (redondeado > 0 ? redondeado : Number(total)).toFixed(2)
}

// Redondeo a favor del cliente que el servidor condona: solo en efectivo y cuando el monto
// es el total seleccionado redondeado (liquida las cuotas elegidas). Si no, 0.
export function descuentoRedondeo({ seleccionado, monto, medio }) {
  if (medio !== 'EFECTIVO' || !(seleccionado > 0)) return 0
  const redondeado = redondearEfectivo(seleccionado)
  if (!(redondeado > 0) || Math.round(Number(monto) * 100) !== Math.round(redondeado * 100)) return 0
  return Math.round((seleccionado - redondeado) * 100) / 100
}
