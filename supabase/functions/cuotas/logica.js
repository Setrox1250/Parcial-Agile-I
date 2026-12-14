// Reglas puras de la lista de cuotas por cobrar (sin I/O, testeable).
// Fechas de negocio en America/Lima como texto 'YYYY-MM-DD'; la semana es lunes–domingo.
//
//   * Entra una cuota pagada cuyo vencimiento cae en el mes en curso (se muestra NEGRO).
//   * Entra una cuota con deuda pendiente cuyo vencimiento sea <= al mayor entre
//     el fin del mes y el fin de la semana.
//   * Colores: ROJO vencida · AMARILLO vence hoy · VERDE vence después de hoy y
//     dentro de la semana · sin color el resto.

import { rangoMes, rangoSemana } from '../cartera/logica.js';

export { rangoMes };

const UMBRAL = 0.005;

// Último vencimiento que se lista: el mayor entre el fin del mes y el fin de la semana.
export function limiteListado(hoy) {
  const finMes = rangoMes(hoy).fin;
  const finSemana = rangoSemana(hoy).fin;
  return finMes > finSemana ? finMes : finSemana;
}

export function semaforoCuota({ vencimiento, hoy }) {
  if (vencimiento < hoy) return 'ROJO';
  if (vencimiento === hoy) return 'AMARILLO';
  if (vencimiento <= rangoSemana(hoy).fin) return 'VERDE';
  return null;
}

// totalAdeudado = saldo + mora de la cuota. Una cuota ya pagada sigue en la lista, como
// «Pagada» (NEGRO), mientras su vencimiento caiga en el mes en curso.
export function esCuotaListable({ vencimiento, totalAdeudado, hoy }) {
  if (Number(totalAdeudado) > UMBRAL) return vencimiento <= limiteListado(hoy);
  const mes = rangoMes(hoy);
  return vencimiento >= mes.inicio && vencimiento <= mes.fin;
}

// ¿La mora de la cuota está en pausa hoy? Un pago confirmado con atraso (posterior al
// vencimiento) hecho este mes la detiene hasta fin de mes; el mes siguiente se reanuda.
// `pagos`: [{ fecha: 'YYYY-MM-DD' (Lima), total }] con lo imputado a la cuota (capital +
// interés + mora). Es la misma regla de mora_generada_cuota, para mostrarla en la tabla.
export function moraEnPausa({ vencimiento, hoy, pagos }) {
  if (!(vencimiento < hoy)) return false;
  const inicioMes = `${hoy.slice(0, 7)}-01`;
  return (pagos ?? []).some((p) =>
    Number(p.total) > 0 && p.fecha > vencimiento && p.fecha >= inicioMes && p.fecha <= hoy);
}

const ORDEN = { ROJO: 0, AMARILLO: 1, VERDE: 2, NEGRO: 4 };

// Filas { semaforo, diasAtraso, vencimiento }: rojas (más atrasadas primero),
// amarillas, verdes y el resto; dentro de cada grupo, por vencimiento.
export function compararCuotas(a, b) {
  const oa = ORDEN[a.semaforo] ?? 3;
  const ob = ORDEN[b.semaforo] ?? 3;
  if (oa !== ob) return oa - ob;
  if (a.semaforo === 'ROJO' && a.diasAtraso !== b.diasAtraso) return b.diasAtraso - a.diasAtraso;
  return a.vencimiento < b.vencimiento ? -1 : a.vencimiento > b.vencimiento ? 1 : 0;
}

// --- Búsqueda de cuotas por cliente (cualquier sucursal y estado de préstamo) ---

// Etiquetas de la fila, en orden fijo: PAGADA, JUDICIAL, OTRA_SUCURSAL.
export function etiquetasCuota({ judicial, otraSucursal, totalAdeudado }) {
  const etiquetas = [];
  if (Number(totalAdeudado) <= UMBRAL) etiquetas.push('PAGADA');
  if (judicial) etiquetas.push('JUDICIAL');
  if (otraSucursal) etiquetas.push('OTRA_SUCURSAL');
  return etiquetas;
}

// Pagos PENDIENTE_VERIFICACION agrupados por préstamo: { cantidad, monto, desde }.
// `desde` es el registro más antiguo (ISO); sirve para mostrar cuánto lleva esperando.
export function resumirPendientes(pagos) {
  const porPrestamo = new Map();
  for (const p of pagos ?? []) {
    const actual = porPrestamo.get(p.prestamo_id) ?? { cantidad: 0, monto: 0, desde: null };
    actual.cantidad += 1;
    actual.monto = Math.round((actual.monto + Number(p.monto)) * 100) / 100;
    if (!actual.desde || p.registrado_en < actual.desde) actual.desde = p.registrado_en;
    porPrestamo.set(p.prestamo_id, actual);
  }
  return porPrestamo;
}

// Se cobra una cuota con deuda de un préstamo ACTIVO. «Judicial» (expediente
// extrajudicial) es seguimiento interno: los pagos posteriores se registran con normalidad.
export function esCobrable({ estadoPrestamo, totalAdeudado }) {
  return estadoPrestamo === 'ACTIVO' && Number(totalAdeudado) > UMBRAL;
}

// NEGRO: sin deuda; si no, el semáforo normal (ROJO/AMARILLO/VERDE/null).
export function semaforoBusqueda({ vencimiento, totalAdeudado, hoy }) {
  if (Number(totalAdeudado) <= UMBRAL) return 'NEGRO';
  return semaforoCuota({ vencimiento, hoy });
}

// Orden y tope de la búsqueda: primero las filas con deuda (compararCuotas), luego las
// pagadas (NEGRO) por vencimiento; empate final por cuotaId para que el corte sea estable.
export function ordenarBusqueda(filas, tope) {
  const porId = (a, b) => (a.cuotaId < b.cuotaId ? -1 : a.cuotaId > b.cuotaId ? 1 : 0);
  const conDeuda = filas.filter((f) => f.semaforo !== 'NEGRO')
    .sort((a, b) => compararCuotas(a, b) || porId(a, b));
  const pagadas = filas.filter((f) => f.semaforo === 'NEGRO').sort((a, b) =>
    (a.vencimiento < b.vencimiento ? -1 : a.vencimiento > b.vencimiento ? 1 : 0) || porId(a, b));
  const todas = [...conDeuda, ...pagadas];
  return { filas: todas.slice(0, tope), truncado: todas.length > tope };
}

// Tarjeta del fondo para prestar de una sucursal a partir de `fondo_sucursal`.
// null si la función no devolvió datos para esa sucursal.
export function armarFondo(sucursal, fondo, sucursalPropiaId) {
  if (!fondo) return null;
  return {
    sucursalId: sucursal.id,
    codigo: sucursal.codigo,
    nombre: sucursal.nombre,
    propia: sucursal.id === sucursalPropiaId,
    capitalAsignado: Number(fondo.capital_asignado),
    desembolsado: Number(fondo.desembolsado),
    reservado: Number(fondo.reservado),
    cobrado: Number(fondo.cobrado),
    disponible: Number(fondo.disponible),
  };
}

// Los préstamos judiciales (expediente extrajudicial abierto) no se ven en el listado
// inicial; sí al pulsar «ver más» (todas) y en la búsqueda por cliente.
export function esVisibleJudicial({ judicial, todas }) {
  return !judicial || todas === true;
}

// La cuota es de una sucursal distinta a la de quien consulta (el ADMIN ve todas como propias).
export function esOtraSucursal({ rol, sucursalPerfil, sucursalCuota }) {
  return rol !== "ADMIN" && sucursalCuota !== sucursalPerfil;
}

// Total pagado a una cuota: suma de lo imputado (capital + interés + mora) por sus pagos
// confirmados, en céntimos. `pagos` es [{ fecha, total }]; sin pagos, 0.
export function totalPagado(pagos) {
  const centimos = (pagos ?? []).reduce((suma, p) => suma + Math.round(Number(p.total) * 100), 0);
  return centimos / 100;
}
