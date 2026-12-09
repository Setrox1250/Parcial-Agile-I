import { assertEquals } from 'jsr:@std/assert@1';
import { aCentimos, parseCobroPasarela, crearCargo, reembolsar } from './culqi.js';

const UUID = '3f1d2a8e-6b4c-4f9a-9e2d-1c7b8a9d0e11';
const base = { prestamoId: UUID, monto: 122.1, tokenId: 'tkn_test_abc123', email: 'a@b.pe', idempotencyKey: 'cobro-12345678' };

const falso = (status, cuerpo) => (url, init) => {
  falso.ultimo = { url, init };
  return Promise.resolve(new Response(JSON.stringify(cuerpo), { status }));
};

Deno.test('céntimos sin errores de coma flotante', () => {
  assertEquals(aCentimos(122.1), 12210);
  assertEquals(aCentimos(0.29), 29);
});

Deno.test('validación del cobro por pasarela', () => {
  assertEquals(parseCobroPasarela(base).error, null);
  for (const mal of [
    { ...base, monto: 0 }, { ...base, monto: 10.123 }, { ...base, prestamoId: 'x' },
    { ...base, tokenId: 'abc' }, { ...base, email: 'sin-arroba' }, { ...base, idempotencyKey: 'corta' },
  ]) assertEquals(parseCobroPasarela(mal).error !== null, true);
});

Deno.test('cargo exitoso: monto en céntimos, PEN y llave secreta en Authorization', async () => {
  const r = await crearCargo({
    secretKey: 'sk_test_x', monto: 50.5, email: 'a@b.pe', tokenId: 'tkn_test_1',
    descripcion: 'Pago', metadata: { prestamo: UUID },
    fetchImpl: falso(201, { object: 'charge', id: 'chr_test_1', outcome: { type: 'venta_exitosa' } }),
  });
  assertEquals(r.ok, true);
  assertEquals(r.cargoId, 'chr_test_1');
  assertEquals(falso.ultimo.url, 'https://api.culqi.com/v2/charges');
  assertEquals(falso.ultimo.init.headers.Authorization, 'Bearer sk_test_x');
  const cuerpo = JSON.parse(falso.ultimo.init.body);
  assertEquals([cuerpo.amount, cuerpo.currency_code, cuerpo.source_id], [5050, 'PEN', 'tkn_test_1']);
});

Deno.test('cargo rechazado no es éxito y expone el mensaje', async () => {
  const r = await crearCargo({
    secretKey: 'sk', monto: 10, email: 'a@b.pe', tokenId: 'tkn_1', descripcion: 'x', metadata: {},
    fetchImpl: falso(400, { object: 'error', user_message: 'La tarjeta fue rechazada.', code: 'card_declined' }),
  });
  assertEquals([r.ok, r.cargoId, r.mensaje, r.codigo], [false, null, 'La tarjeta fue rechazada.', 'card_declined']);
  // 200 pero sin venta_exitosa (p. ej. requiere 3DS) tampoco cuenta
  const r2 = await crearCargo({
    secretKey: 'sk', monto: 10, email: 'a@b.pe', tokenId: 'tkn_1', descripcion: 'x', metadata: {},
    fetchImpl: falso(200, { object: 'charge', id: 'chr_2', outcome: { type: 'pendiente' } }),
  });
  assertEquals(r2.ok, false);
});

Deno.test('reembolso', async () => {
  const ok = await reembolsar({ secretKey: 'sk', cargoId: 'chr_1', monto: 20, fetchImpl: falso(201, { object: 'refund' }) });
  assertEquals(ok.ok, true);
  assertEquals(JSON.parse(falso.ultimo.init.body).amount, 2000);
  const mal = await reembolsar({ secretKey: 'sk', cargoId: 'chr_1', monto: 20, fetchImpl: falso(400, {}) });
  assertEquals(mal.ok, false);
});
