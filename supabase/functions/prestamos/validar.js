import { parseConfirmacion } from '../desembolso/validar.js';
import { MAX_CUOTAS } from '../_shared/cronograma.js';
import { parseFirma } from '../configuracion/validar.js';

// HU-05: validación del cuerpo de originación/preview de préstamos (CA-13).
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const FECHA_RE = /^\d{4}-\d{2}-\d{2}$/;

function hoyLima() {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Lima' }).format(new Date());
}

function esFechaCalendario(valor) {
  if (typeof valor !== 'string' || !FECHA_RE.test(valor)) return false;
  const [anio, mes, dia] = valor.split('-').map(Number);
  const fecha = new Date(Date.UTC(anio, mes - 1, dia));
  return fecha.getUTCFullYear() === anio && fecha.getUTCMonth() === mes - 1 && fecha.getUTCDate() === dia;
}

export function esUuid(valor) {
  return typeof valor === 'string' && UUID_RE.test(valor);
}

// Monto en PEN con hasta 2 decimales; > 0 sin mínimo comercial (CA-13/CP-09).
export function parseMonto(valor) {
  const monto = typeof valor === 'number' ? valor : Number(valor);
  if (!Number.isFinite(monto) || monto <= 0) {
    return { monto: null, error: 'El monto debe ser un número mayor a cero.' };
  }
  if (Math.round(monto * 100) / 100 !== monto) {
    return { monto: null, error: 'El monto admite como máximo 2 decimales.' };
  }
  if (monto > 10000) {
    return { monto: null, error: 'El monto no puede exceder S/ 10000.00 (cupo global).' };
  }
  return { monto, error: null };
}

// El préstamo se paga en 1 a MAX_CUOTAS cuotas de 30 días cada una. El número de
// cuotas se guarda en plazo_meses. Sin dato, es una sola cuota (30 días).
export const PLAZO_DIAS = 30;
export { MAX_CUOTAS };
const MENSAJE_PLAZO = `El préstamo se paga en 1 a ${MAX_CUOTAS} cuotas de 30 días.`;

export function parsePlazo(valor) {
  if (valor === undefined || valor === null || valor === '') {
    return { plazo: 1, error: null };
  }
  const plazo = typeof valor === 'number' ? valor : Number(valor);
  if (!Number.isInteger(plazo) || plazo < 1 || plazo > MAX_CUOTAS) {
    return { plazo: null, error: MENSAJE_PLAZO };
  }
  return { plazo, error: null };
}

// Lee la cantidad de cuotas del cuerpo: `cuotas` (o `plazoMeses`, nombre anterior).
// Si llega `plazoDias` (cliente anterior) debe ser coherente: 30 días por cuota.
export function parsePlazoCuerpo(cuerpo) {
  const hayCuotas = [cuerpo.cuotas, cuerpo.plazoMeses].some((v) => v !== undefined && v !== null && v !== '');
  const resultado = parsePlazo(cuerpo.cuotas ?? cuerpo.plazoMeses);
  if (resultado.error) return resultado;
  if (cuerpo.plazoDias !== undefined && cuerpo.plazoDias !== null && cuerpo.plazoDias !== '') {
    const esperado = hayCuotas ? PLAZO_DIAS * resultado.plazo : PLAZO_DIAS;
    if (Number(cuerpo.plazoDias) !== esperado) return { plazo: null, error: MENSAJE_PLAZO };
  }
  return resultado;
}

// Fecha de originación en Lima. La fecha histórica solo se admite en modo demo.
export function parseFecha(valor, permitirFechaAnterior = false) {
  const hoy = hoyLima();
  if (valor === undefined || valor === null || valor === '') {
    return { fecha: hoy, error: null };
  }
  if (!esFechaCalendario(valor) || Number(valor.slice(0, 4)) < 2000) {
    return { fecha: null, error: 'La fecha de originación debe ser una fecha válida (YYYY-MM-DD).' };
  }
  if (!permitirFechaAnterior && valor < hoy) {
    return { fecha: null, error: 'La fecha de originación no puede ser anterior a hoy.' };
  }
  if (valor > hoy) {
    return { fecha: null, error: 'La fecha de originación no puede ser futura.' };
  }
  return { fecha: valor, error: null };
}

// Cuerpo del POST /prestamos. esAdmin controla si sucursalId es requerido.
export function parseCuerpoOriginacion(cuerpo, esAdmin, permitirFechaAnterior = false) {
  if (!cuerpo || typeof cuerpo !== 'object') {
    return { error: 'Cuerpo JSON inválido.' };
  }

  if (!esUuid(cuerpo.prestatarioId)) {
    return { error: 'Falta el identificador del prestatario (UUID).' };
  }
  if (cuerpo.representanteId != null && !esUuid(cuerpo.representanteId)) {
    return { error: 'El representante debe identificarse con un UUID válido.' };
  }

  const { monto, error: errorMonto } = parseMonto(cuerpo.monto);
  if (errorMonto) return { error: errorMonto };

  const { plazo, error: errorPlazo } = parsePlazoCuerpo(cuerpo);
  if (errorPlazo) return { error: errorPlazo };

  const { fecha, error: errorFecha } = parseFecha(cuerpo.fechaOriginacion, permitirFechaAnterior);
  if (errorFecha) return { error: errorFecha };

  if (typeof cuerpo.idempotencyKey !== 'string' || cuerpo.idempotencyKey.trim().length < 8) {
    return { error: 'Falta la clave de idempotencia (idempotencyKey, mínimo 8 caracteres).' };
  }

  if (!cuerpo.metodo) return { error: 'Actualiza la página y selecciona el medio de desembolso.' };
  if (cuerpo.referencia != null && typeof cuerpo.referencia !== 'string') {
    return { error: 'La referencia de transferencia debe ser texto.' };
  }
  const { metodo, referencia, error: errorEntrega } = parseConfirmacion({
    metodo: cuerpo.metodo, referencia: cuerpo.referencia,
  });
  if (errorEntrega) return { error: errorEntrega };

  // La firma del prestatario es opcional; si viene, debe ser un PNG de hasta 300 KB.
  let firmaPrestatario = null;
  if (cuerpo.firmaPrestatario != null) {
    const { firma, error: errorFirma } = parseFirma(cuerpo.firmaPrestatario);
    if (errorFirma) return { error: errorFirma };
    firmaPrestatario = firma;
  }

  let sucursalId = null;
  if (esAdmin) {
    if (!esUuid(cuerpo.sucursalId)) {
      return { error: 'ADMIN debe indicar sucursalId (UUID de una sede ACTIVA).' };
    }
    sucursalId = cuerpo.sucursalId;
  }

  return {
    datos: {
      metodo,
      referencia: referencia || null,
      prestatarioId: cuerpo.prestatarioId,
      representanteId: cuerpo.representanteId ?? null,
      monto,
      plazo,
      fecha,
      idempotencyKey: cuerpo.idempotencyKey,
      firmaPrestatario,
      sucursalId,
    },
    error: null,
  };
}

// Cuerpo del POST /prestamos/preview (sin idempotencia ni sucursal).
export function parseCuerpoPreview(cuerpo, permitirFechaAnterior = false) {
  if (!cuerpo || typeof cuerpo !== 'object') {
    return { error: 'Cuerpo JSON inválido.' };
  }

  const { monto, error: errorMonto } = parseMonto(cuerpo.monto);
  if (errorMonto) return { error: errorMonto };

  const { plazo, error: errorPlazo } = parsePlazoCuerpo(cuerpo);
  if (errorPlazo) return { error: errorPlazo };

  const { fecha, error: errorFecha } = parseFecha(cuerpo.fechaOriginacion, permitirFechaAnterior);
  if (errorFecha) return { error: errorFecha };

  return { datos: { monto, plazo, fecha }, error: null };
}

// Motivos de rechazo de negocio → status HTTP (conflictos de elegibilidad 409).
const MOTIVOS_CONFLICTO = new Set([
  'CUPO_INSUFICIENTE',
  'FONDOS_INSUFICIENTES_SUCURSAL',
  'BLOQUEADO_AUDITADO',
  'BLOQUEADO_INCIDENCIA_IDENTIDAD',
  'BLOQUEADO_REPRESENTACION_EMPRESA',
  'BLOQUEADO_TITULAR_RUC10',
  'BLOQUEADO_REPRESENTANTE_CON_CREDITO_EMPRESA',
  'REPRESENTANTE_SELECCION_REQUERIDA',
  'REPRESENTANTE_NO_HABILITADO',
  'DNI_REVISION_PRESENCIAL_PENDIENTE',
  'MOROSO',
  'EXTRAJUDICIAL',
]);

export function statusDeMotivo(motivo) {
  if (motivo === 'PRESTATARIO_INEXISTENTE') return 404;
  return MOTIVOS_CONFLICTO.has(motivo) ? 409 : 400;
}
