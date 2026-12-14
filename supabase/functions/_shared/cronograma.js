// HU-05: motor de cronograma con TEA fija 30 % (§4.2, RN-06/41, CA-14).
// El préstamo se paga en 1 a MAX_CUOTAS (60, RN-07) cuotas, una cada 30 días (año comercial de
// 360 días). Con una sola cuota el cronograma es el de siempre: capital + interés de
// 30 días. Con varias, cuota constante (sistema francés) y la última liquida el
// capital restante.
//
// Módulo puro sin I/O: lo consumen preview y originación (EF prestamos) y las
// pruebas unitarias (cronograma.test.js). Los importes se calculan en centavos
// enteros (5.1.4).

export const TEA = 0.30;
export const PLAZO_DIAS = 30;
export const MAX_CUOTAS = 60; // la columna plazo_meses guarda el número de cuotas

// Tasa del periodo de 30 días: (1 + TEA)^(30/360) − 1 = (1 + TEA)^(1/12) − 1
// ≈ 0.02210445 (año comercial de 360 días, 12 periodos de 30 días).
export function tasaPeriodo(tea = TEA) {
  return Math.pow(1 + tea, PLAZO_DIAS / 360) - 1;
}

// Compatibilidad con consumidores anteriores (tasa mensual = tasa de 30 días).
export const tasaMensual = tasaPeriodo;

function esFechaCalendario(valor) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(valor ?? '')) return false;
  const [anio, mes, dia] = valor.split('-').map(Number);
  const fecha = new Date(Date.UTC(anio, mes - 1, dia));
  return fecha.getUTCFullYear() === anio && fecha.getUTCMonth() === mes - 1 && fecha.getUTCDate() === dia;
}

// Vencimiento de la cuota k = fecha de originación + 30·k días corridos (UTC, sin husos).
export function vencimientoCuota(fechaOriginacion, k) {
  const [anio, mes, dia] = fechaOriginacion.split('-').map(Number);
  const f = new Date(Date.UTC(anio, mes - 1, dia + PLAZO_DIAS * k));
  const mm = String(f.getUTCMonth() + 1).padStart(2, '0');
  const dd = String(f.getUTCDate()).padStart(2, '0');
  return `${f.getUTCFullYear()}-${mm}-${dd}`;
}

// Vencimiento de un préstamo de una sola cuota (30 días).
export const vencimiento30Dias = (fechaOriginacion) => vencimientoCuota(fechaOriginacion, 1);

// Cronograma: cuota constante; interés = saldo × tasa de 30 días (redondeado a
// centavos); la última cuota liquida el capital restante (ajuste de centavos).
// Devuelve [{ numero, vencimiento, capital, interes, total }] en soles.
export function generarCronograma(principal, cantidadCuotas, fechaOriginacion) {
  if (typeof principal !== 'number' || !(principal > 0)) {
    throw new Error('MONTO_INVALIDO');
  }
  if (!Number.isInteger(cantidadCuotas) || cantidadCuotas < 1 || cantidadCuotas > MAX_CUOTAS) {
    throw new Error('PLAZO_INVALIDO');
  }
  if (!esFechaCalendario(fechaOriginacion)) {
    throw new Error('FECHA_INVALIDA');
  }

  const i = tasaPeriodo();
  const capitalTotalC = Math.round(principal * 100);
  const cuotaC = Math.round((capitalTotalC * i) / (1 - Math.pow(1 + i, -cantidadCuotas)));

  const cuotas = [];
  let insolutoC = capitalTotalC;
  for (let n = 1; n <= cantidadCuotas; n++) {
    const interesC = Math.round(insolutoC * i);
    const capitalC = n === cantidadCuotas ? insolutoC : Math.max(0, cuotaC - interesC);
    insolutoC -= capitalC;
    cuotas.push({
      numero: n,
      vencimiento: vencimientoCuota(fechaOriginacion, n),
      capital: capitalC / 100,
      interes: interesC / 100,
      total: (capitalC + interesC) / 100,
    });
  }
  return cuotas;
}

// Utilidad compartida: total a pagar del cronograma.
export function totalAPagar(cuotas) {
  return cuotas.reduce((suma, c) => suma + c.total, 0);
}

// Mora del lineamiento del profesor: 1 % diario compuesto, redondeado a céntimos cada día (informativo para
// vistas previas; el cálculo autoritativo vive en SQL: mora_generada_cuota).
export const TASA_MORA_DIARIA = 0.01;
