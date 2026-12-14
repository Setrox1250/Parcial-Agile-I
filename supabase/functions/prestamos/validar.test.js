// HU-05: validación del cuerpo de originación (CA-13/CP-08/CP-09).
import { assertEquals } from 'jsr:@std/assert@1';
import {
  esUuid,
  parseMonto,
  parsePlazo,
  parsePlazoCuerpo,
  parseFecha,
  parseCuerpoOriginacion,
  parseCuerpoPreview,
  statusDeMotivo,
} from './validar.js';

const UUID = '3f1d2a8e-6b4c-4f9a-9e2d-1c7b8a9d0e11';

Deno.test('CP-09: montos', () => {
  assertEquals(parseMonto(0).error !== null, true);
  assertEquals(parseMonto(-1).error !== null, true);
  assertEquals(parseMonto(0.01).monto, 0.01);
  assertEquals(parseMonto(10000).monto, 10000);
  assertEquals(parseMonto(10000.01).error !== null, true);
  assertEquals(parseMonto(10.123).error !== null, true, 'máximo 2 decimales');
  assertEquals(parseMonto('250.50').monto, 250.5);
});

Deno.test('CP-08: el préstamo se paga en 1 a 60 cuotas de 30 días', () => {
  assertEquals(parsePlazo(1).plazo, 1);
  assertEquals(parsePlazo(undefined).plazo, 1, 'sin dato = una cuota');
  assertEquals(parsePlazo(6).plazo, 6);
  assertEquals(parsePlazo('60').plazo, 60);
  for (const invalido of [0, 61, 100, -1, 1.5, 'x']) {
    assertEquals(parsePlazo(invalido).error !== null, true, `cuotas ${invalido} rechazadas`);
  }
  assertEquals(parsePlazoCuerpo({ plazoDias: 30 }).plazo, 1);
  assertEquals(parsePlazoCuerpo({ plazoDias: 30, plazoMeses: 1 }).plazo, 1);
  assertEquals(parsePlazoCuerpo({ cuotas: 4 }).plazo, 4);
  assertEquals(parsePlazoCuerpo({ cuotas: 4, plazoDias: 120 }).plazo, 4);
  assertEquals(parsePlazoCuerpo({ cuotas: 4, plazoDias: 30 }).error !== null, true, 'días incoherentes');
  assertEquals(parsePlazoCuerpo({ plazoDias: 60 }).error !== null, true);
  assertEquals(parsePlazoCuerpo({ cuotas: 61 }).error !== null, true);
});

Deno.test('fechas de originación', () => {
  const hoy = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Lima' }).format(new Date());
  assertEquals(parseFecha(undefined).fecha, hoy);
  assertEquals(parseFecha(hoy).fecha, hoy, 'hoy aceptado');
  const fechaAnterior = new Date(`${hoy}T00:00:00.000Z`);
  fechaAnterior.setUTCDate(fechaAnterior.getUTCDate() - 1);
  const ayer = fechaAnterior.toISOString().slice(0, 10);
  assertEquals(parseFecha(ayer).error !== null, true, 'fecha anterior rechazada');
  assertEquals(parseFecha(ayer, true).fecha, ayer, 'demo admite fecha anterior');
  assertEquals(parseFecha('2099-01-01', true).error !== null, true, 'demo rechaza fechas futuras');
  assertEquals(parseFecha('2026-02-31', true).error !== null, true, 'demo rechaza días inexistentes');
  assertEquals(parseFecha('2099-01-01').error !== null, true, 'futura rechazada');
  assertEquals(parseFecha('2026-02-31').error !== null, true, 'día inexistente rechazado');
  assertEquals(parseFecha('no').error !== null, true);
});

Deno.test('cuerpo de originación', () => {
  const base = {
    prestatarioId: UUID,
    monto: 1500,
    metodo: 'EFECTIVO',
    plazoDias: 30,
    idempotencyKey: 'clave-12345678',
  };

  // SUPERVISOR: sin sucursal explícita.
  const sup = parseCuerpoOriginacion(base, false);
  assertEquals(sup.error, null);
  assertEquals(sup.datos.sucursalId, null);

  // ADMIN: sucursal obligatoria.
  assertEquals(parseCuerpoOriginacion(base, true).error !== null, true);
  const admin = parseCuerpoOriginacion({ ...base, sucursalId: UUID }, true);
  assertEquals(admin.error, null);
  assertEquals(admin.datos.sucursalId, UUID);

  // IdempotencyKey obligatoria y >= 8 caracteres (RN-31).
  assertEquals(parseCuerpoOriginacion({ ...base, idempotencyKey: 'corta' }, false).error !== null, true);
  assertEquals(parseCuerpoOriginacion({ ...base, idempotencyKey: undefined }, false).error !== null, true);

  assertEquals(parseCuerpoOriginacion({ ...base, prestatarioId: 'x' }, false).error !== null, true);
  assertEquals(parseCuerpoOriginacion(null, false).error !== null, true);
});

Deno.test('cuerpo de preview', () => {
  const ok = parseCuerpoPreview({ monto: 0.01, plazoMeses: 1 });
  assertEquals(ok.error, null);
  assertEquals(ok.datos.plazo, 1);
  assertEquals(parseCuerpoPreview({ monto: -1, plazoMeses: 1 }).error !== null, true);
  assertEquals(parseCuerpoPreview({ monto: 100, plazoMeses: 61 }).error !== null, true);
  assertEquals(parseCuerpoPreview({ monto: 100, plazoDias: 30 }).datos.plazo, 1);
  assertEquals(parseCuerpoOriginacion({ prestatarioId: UUID, monto: 100, plazoMeses: 61, idempotencyKey: 'clave-12345678' }, false).error !== null, true, 'originar a 61 cuotas se rechaza');
});

Deno.test('la fecha histórica se admite en preview y registro solo si el servidor habilita la demo', () => {
  const fechaOriginacion = '2020-12-10';
  const cuerpo = { prestatarioId: UUID, monto: 100, metodo: 'EFECTIVO', fechaOriginacion, idempotencyKey: 'demo-12345678' };
  assertEquals(parseCuerpoPreview(cuerpo).datos, undefined);
  assertEquals(parseCuerpoOriginacion(cuerpo, false).datos, undefined);
  assertEquals(parseCuerpoPreview(cuerpo, true).datos.fecha, fechaOriginacion);
  assertEquals(parseCuerpoOriginacion(cuerpo, false, true).datos.fecha, fechaOriginacion);
});

Deno.test('motivos → status HTTP', () => {
  assertEquals(statusDeMotivo('CUPO_INSUFICIENTE'), 409);
  assertEquals(statusDeMotivo('FONDOS_INSUFICIENTES_SUCURSAL'), 409);
  assertEquals(statusDeMotivo('MOROSO'), 409);
  assertEquals(statusDeMotivo('BLOQUEADO_REPRESENTANTE_CON_CREDITO_EMPRESA'), 409);
  assertEquals(statusDeMotivo('PRESTATARIO_INEXISTENTE'), 404);
  assertEquals(statusDeMotivo('MONTO_INVALIDO'), 400);
  assertEquals(statusDeMotivo('CRONOGRAMA_INVALIDO'), 400);
});

Deno.test('esUuid', () => {
  assertEquals(esUuid(UUID), true);
  assertEquals(esUuid('no-uuid'), false);
  assertEquals(esUuid(42), false);
});

Deno.test('el alta incluye el medio de desembolso y solo la transferencia lleva referencia', () => {
  const cuerpo = { prestatarioId: UUID, monto: 100, idempotencyKey: 'clave-de-prueba' };
  const validar = (metodo, referencia) => parseCuerpoOriginacion({ ...cuerpo, metodo, referencia }, false);
  assertEquals(validar('EFECTIVO').datos.referencia, null);
  assertEquals(validar('TRANSFERENCIA', '  TX123 ').datos.referencia, 'TX123');
  for (const invalido of [validar(), validar('OTRO'), validar('TRANSFERENCIA', ' '),
    validar('EFECTIVO', 'TX123'), validar('TRANSFERENCIA', {})]) {
    assertEquals(invalido.datos, undefined);
  }
});

Deno.test('originación: la firma del prestatario es opcional y debe ser un PNG', () => {
  const base = { prestatarioId: UUID, monto: 1500, metodo: 'EFECTIVO', plazoDias: 30, idempotencyKey: 'clave-12345678' };
  assertEquals(parseCuerpoOriginacion(base, false).datos.firmaPrestatario, null);
  assertEquals(parseCuerpoOriginacion({ ...base, firmaPrestatario: null }, false).datos.firmaPrestatario, null);

  const png = 'data:image/png;base64,iVBORw0KGgo=';
  assertEquals(parseCuerpoOriginacion({ ...base, firmaPrestatario: png }, false).datos.firmaPrestatario, png);

  for (const mala of ['data:image/svg+xml;base64,AAAA', 'javascript:alert(1)', 123, '', 'data:image/png;base64,' + 'A'.repeat(300000)]) {
    assertEquals(parseCuerpoOriginacion({ ...base, firmaPrestatario: mala }, false).error !== null, true, String(mala).slice(0, 30));
  }
});
