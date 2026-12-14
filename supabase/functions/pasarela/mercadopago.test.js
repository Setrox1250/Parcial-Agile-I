import { assertEquals } from 'jsr:@std/assert@1';
import { mercadopago } from './mercadopago.js';
import { parseCobro, proveedoresDisponibles } from './proveedores.js';

const UUID = '3f1d2a8e-6b4c-4f9a-9e2d-1c7b8a9d0e11';
const TOKEN = 'ff8080814c11e237014c1ff593b57b4d';
const base = {
  proveedor: 'mercadopago', metodo: 'YAPE', prestamoId: UUID, monto: 122.1,
  tokenId: TOKEN, email: 'a@b.pe', idempotencyKey: 'cobro-12345678',
};
const cobro = {
  secretKey: 'APP_x', monto: 50.5, email: 'a@b.pe', tokenId: TOKEN, metodo: 'YAPE',
  datos: { paymentMethodId: 'yape' }, descripcion: 'Pago', prestamoId: UUID, clave: 'pasarela-1',
};

const falso = (status, cuerpo) => (url, init) => {
  falso.ultimo = { url, init };
  return Promise.resolve(new Response(JSON.stringify(cuerpo), { status }));
};

const env = (valores) => (nombre) => valores[nombre];
const LLAVES = {
  MERCADOPAGO_ACCESS_TOKEN: 'a', MERCADOPAGO_PUBLIC_KEY: 'b', CULQI_SECRET_KEY: 'c', CULQI_PUBLIC_KEY: 'd',
};
const ids = (valores) => proveedoresDisponibles(env(valores)).map((p) => p.id);

Deno.test('pasarelas disponibles: Mercado Pago primero y solo con ambas llaves', () => {
  assertEquals(ids(LLAVES), ['mercadopago', 'culqi']);
  assertEquals(ids({}), []);
  assertEquals(ids({ ...LLAVES, MERCADOPAGO_PUBLIC_KEY: '' }), ['culqi']);
  assertEquals(ids({ ...LLAVES, PASARELA_PROVEEDORES: 'culqi' }), ['culqi'], 'retirar Mercado Pago');
  assertEquals(ids({ ...LLAVES, PASARELA_PROVEEDORES: ' Culqi, mercadopago,otra ' }), ['culqi', 'mercadopago']);
});

Deno.test('validación del cobro en línea', () => {
  const disponibles = proveedoresDisponibles(env(LLAVES));
  assertEquals(parseCobro(base, disponibles).error, null);
  const tarjeta = parseCobro({ ...base, metodo: 'TARJETA', paymentMethodId: 'visa', issuerId: '25' }, disponibles);
  assertEquals([tarjeta.error, tarjeta.datos.paymentMethodId, tarjeta.datos.issuerId], [null, 'visa', 25]);
  for (const mal of [
    { ...base, proveedor: 'otra' }, { ...base, metodo: 'EFECTIVO' }, { ...base, monto: 0 },
    { ...base, monto: 10.123 }, { ...base, prestamoId: 'x' }, { ...base, tokenId: 'abc' },
    { ...base, email: 'sin-arroba' }, { ...base, idempotencyKey: 'corta' },
    { ...base, metodo: 'TARJETA' }, { ...base, proveedor: 'culqi' },
  ]) assertEquals(parseCobro(mal, disponibles).error !== null, true, JSON.stringify(mal));
});

Deno.test('pago aprobado: cuerpo, llave de idempotencia y referencia según el medio', async () => {
  const r = await mercadopago.cobrar({ ...cobro, fetchImpl: falso(201, { id: 123, status: 'approved' }) });
  assertEquals([r.ok, r.cargoId, r.referencia], [true, '123', 'MP-YAPE-123']);
  assertEquals(falso.ultimo.url, 'https://api.mercadopago.com/v1/payments');
  assertEquals(falso.ultimo.init.headers.Authorization, 'Bearer APP_x');
  assertEquals(falso.ultimo.init.headers['X-Idempotency-Key'], 'pasarela-1');
  const cuerpo = JSON.parse(falso.ultimo.init.body);
  assertEquals(
    [cuerpo.transaction_amount, cuerpo.installments, cuerpo.payment_method_id, cuerpo.binary_mode, cuerpo.token],
    [50.5, 1, 'yape', true, TOKEN],
  );
  const t = await mercadopago.cobrar({
    ...cobro, metodo: 'TARJETA', datos: { paymentMethodId: 'visa' },
    fetchImpl: falso(201, { id: 9, status: 'approved' }),
  });
  assertEquals(t.referencia, 'MP-9');
});

Deno.test('rechazado, incierto y solicitud inválida', async () => {
  const con = (http, cuerpo) => mercadopago.cobrar({ ...cobro, fetchImpl: falso(http, cuerpo) });
  const rechazado = await con(201, { id: 1, status: 'rejected', status_detail: 'cc_rejected_insufficient_amount' });
  assertEquals([rechazado.ok, rechazado.incierto, rechazado.mensaje], [false, false, 'Saldo o línea insuficiente.']);
  assertEquals((await con(201, { id: 2, status: 'in_process' })).incierto, true);
  assertEquals((await con(500, {})).incierto, true);
  const invalida = await con(400, { message: 'Invalid card_token_id' });
  assertEquals([invalida.ok, invalida.incierto], [false, false]);
});

Deno.test('reembolso total', async () => {
  const ok = await mercadopago.reembolsar({ secretKey: 'k', cargoId: '123', fetchImpl: falso(201, { id: 1 }) });
  assertEquals(ok.ok, true);
  assertEquals(falso.ultimo.url, 'https://api.mercadopago.com/v1/payments/123/refunds');
  assertEquals(falso.ultimo.init.body, '{}');
  const mal = await mercadopago.reembolsar({ secretKey: 'k', cargoId: '123', fetchImpl: falso(400, {}) });
  assertEquals(mal.ok, false);
});

// Formatos que Mercado Pago rechazó con "payer.email must be a valid email".
Deno.test('correo del pagador: se rechaza antes de llamar a la pasarela', () => {
  const disponibles = proveedoresDisponibles(env(LLAVES));
  const error = (email) => parseCobro({ ...base, email }, disponibles).error;
  for (const email of ['rosa@castillo.test', 'rosa@gmail.com.', 'rosa@gmail..com', 'rosa@gmail.c', 'rosa@correo,com.pe']) {
    assertEquals(error(email), 'Correo del pagador inválido', email);
  }
  for (const email of ['comprador.prueba@example.com', 'rosa@gmail.com', 'maría@correo.com', 'a@b.pe', 'r.q+1@mi-correo.com.pe']) {
    assertEquals(error(email), null, email);
  }
});

Deno.test('si Mercado Pago rechaza el correo, el aviso es entendible', async () => {
  const r = await mercadopago.cobrar({ ...cobro, fetchImpl: falso(400, { message: 'payer.email must be a valid email', error: 'bad_request' }) });
  assertEquals(r.mensaje, 'Mercado Pago no aceptó el correo del pagador. Revíselo o use otro.');
});

Deno.test('Yape por Mercado Pago exige el monto mínimo; la tarjeta no', () => {
  const disponibles = [mercadopago];
  const yape = (monto) => parseCobro({ ...base, monto }, disponibles);
  const bajo = yape(1);
  assertEquals(bajo.error?.includes('monto mínimo'), true);
  assertEquals(bajo.error?.includes('S/ 2,00'), true);
  assertEquals(yape(1.99).error?.includes('monto mínimo'), true);
  assertEquals(yape(2).error, null);
  assertEquals(yape(5).error, null);
  const tarjeta = parseCobro({ ...base, metodo: 'TARJETA', paymentMethodId: 'visa', monto: 0.5 }, disponibles);
  assertEquals(tarjeta.error, null);
});

Deno.test('el aviso de una solicitud rechazada incluye la causa que explica Mercado Pago', async () => {
  const r = await mercadopago.cobrar({
    ...cobro,
    fetchImpl: falso(400, {
      message: 'Invalid value for transaction_amount',
      cause: [{ code: 4033, description: 'Amount below the minimum allowed' }],
    }),
  });
  assertEquals(r.ok, false);
  assertEquals(
    r.mensaje,
    'Mercado Pago no aceptó la solicitud: Invalid value for transaction_amount (Amount below the minimum allowed)',
  );
});
