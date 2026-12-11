import { assertEquals } from 'jsr:@std/assert@1';
import { aCentimos, culqi } from './culqi.js';

const UUID = '3f1d2a8e-6b4c-4f9a-9e2d-1c7b8a9d0e11';
const cobro = {
  secretKey: 'sk_test_x', monto: 50.5, email: 'a@b.pe', tokenId: 'tkn_test_1',
  descripcion: 'Pago', prestamoId: UUID, clave: 'pasarela-1',
};

const falso = (status, cuerpo) => (url, init) => {
  falso.ultimo = { url, init };
  return Promise.resolve(new Response(JSON.stringify(cuerpo), { status }));
};

Deno.test('céntimos sin errores de coma flotante', () => {
  assertEquals(aCentimos(122.1), 12210);
  assertEquals(aCentimos(0.29), 29);
});

Deno.test('cargo exitoso: monto en céntimos, PEN y llave secreta en Authorization', async () => {
  const r = await culqi.cobrar({
    ...cobro,
    fetchImpl: falso(201, { object: 'charge', id: 'chr_test_1', outcome: { type: 'venta_exitosa' } }),
  });
  assertEquals([r.ok, r.cargoId, r.referencia], [true, 'chr_test_1', 'chr_test_1']);
  assertEquals(falso.ultimo.url, 'https://api.culqi.com/v2/charges');
  assertEquals(falso.ultimo.init.headers.Authorization, 'Bearer sk_test_x');
  const cuerpo = JSON.parse(falso.ultimo.init.body);
  assertEquals([cuerpo.amount, cuerpo.currency_code, cuerpo.source_id], [5050, 'PEN', 'tkn_test_1']);
});

Deno.test('cargo rechazado no es éxito y expone el mensaje', async () => {
  const r = await culqi.cobrar({
    ...cobro,
    fetchImpl: falso(400, { object: 'error', user_message: 'La tarjeta fue rechazada.', code: 'card_declined' }),
  });
  assertEquals([r.ok, r.incierto, r.cargoId, r.mensaje, r.codigo], [false, false, null, 'La tarjeta fue rechazada.', 'card_declined']);
  // 200 pero sin venta_exitosa (p. ej. requiere 3DS) tampoco cuenta
  const r2 = await culqi.cobrar({ ...cobro, fetchImpl: falso(200, { object: 'charge', id: 'chr_2', outcome: { type: 'pendiente' } }) });
  assertEquals(r2.ok, false);
});

Deno.test('reembolso', async () => {
  const ok = await culqi.reembolsar({ secretKey: 'sk', cargoId: 'chr_1', monto: 20, fetchImpl: falso(201, { object: 'refund' }) });
  assertEquals(ok.ok, true);
  assertEquals(JSON.parse(falso.ultimo.init.body).amount, 2000);
  const mal = await culqi.reembolsar({ secretKey: 'sk', cargoId: 'chr_1', monto: 20, fetchImpl: falso(400, {}) });
  assertEquals(mal.ok, false);
});

Deno.test('error del servidor de Culqi: resultado incierto', async () => {
  const r = await culqi.cobrar({ ...cobro, fetchImpl: falso(500, {}) });
  assertEquals([r.ok, r.incierto, r.mensaje], [false, true, 'El cargo fue rechazado']);
});
