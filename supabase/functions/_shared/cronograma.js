// HU-05: motor de cronograma con TEA fija 30 % (§4.2, RN-06/41, CA-14).
// Lineamiento del profesor (dic-2026): el préstamo es a 30 DÍAS, en UNA sola
// cuota (capital + interés de 30 días), para limitar los intereses.
//
// Módulo puro sin I/O: lo consumen preview y originación (EF prestamos) y las
// pruebas unitarias (cronograma.test.js). Los importes se calculan en centavos
// enteros (5.1.4).

export const TEA = 0.30;
export const PLAZO_DIAS = 30;
export const PLAZO_MESES = 1; // se conserva la columna plazo_meses = 1 (30 días)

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

// Vencimiento = fecha de originación + 30 días corridos (UTC, sin husos).
export function vencimiento30Dias(fechaOriginacion) {
  const [anio, mes, dia] = fechaOriginacion.split('-').map(Number);
  const f = new Date(Date.UTC(anio, mes - 1, dia + PLAZO_DIAS));
  const mm = String(f.getUTCMonth() + 1).padStart(2, '0');
  const dd = String(f.getUTCDate()).padStart(2, '0');
  return `${f.getUTCFullYear()}-${mm}-${dd}`;
}

// Cronograma de una cuota: interés = capital × tasa de 30 días (redondeado a
// centavos). Devuelve [{ numero, vencimiento, capital, interes, total }].
// `plazoMeses` solo admite 1 (= 30 días); cualquier otro valor se rechaza.
export function generarCronograma(principal, plazoMeses, fechaOriginacion) {
  if (typeof principal !== 'number' || !(principal > 0)) {
    throw new Error('MONTO_INVALIDO');
  }
  if (plazoMeses !== PLAZO_MESES) {
    throw new Error('PLAZO_INVALIDO');
  }
  if (!esFechaCalendario(fechaOriginacion)) {
    throw new Error('FECHA_INVALIDA');
  }

  const capitalC = Math.round(principal * 100);
  const interesC = Math.round(capitalC * tasaPeriodo());
  return [{
    numero: 1,
    vencimiento: vencimiento30Dias(fechaOriginacion),
    capital: capitalC / 100,
    interes: interesC / 100,
    total: (capitalC + interesC) / 100,
  }];
}

// Utilidad compartida: total a pagar del cronograma.
export function totalAPagar(cuotas) {
  return cuotas.reduce((suma, c) => suma + c.total, 0);
}

// Mora del lineamiento del profesor: 1 % diario compuesto, redondeado a céntimos cada día (informativo para
// vistas previas; el cálculo autoritativo vive en SQL: mora_generada_cuota).
export const TASA_MORA_DIARIA = 0.01;
