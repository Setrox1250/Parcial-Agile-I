// HU-05 5.7: pruebas unitarias del motor de cronograma (1 a 12 cuotas de 30 días, TEA fija 30 %).
import { assertEquals, assertThrows } from 'jsr:@std/assert@1';
import {
  TEA,
  PLAZO_DIAS,
  MAX_CUOTAS,
  vencimientoCuota,
  tasaPeriodo,
  vencimiento30Dias,
  generarCronograma,
  totalAPagar,
} from './cronograma.js';

Deno.test('la tasa de 30 días de la TEA 30 % es exacta', () => {
  assertEquals(TEA, 0.30);
  assertEquals(PLAZO_DIAS, 30);
  const i = tasaPeriodo();
  // (1.30)^(30/360) − 1 ≈ 0.022104450… (§4.2)
  assertEquals(Math.abs(i - 0.02210445) < 1e-7, true);
});

Deno.test('el préstamo es de UNA cuota que vence a los 30 días', () => {
  const cuotas = generarCronograma(1000, 1, '2026-03-15');
  assertEquals(cuotas.length, 1);
  assertEquals(cuotas[0].numero, 1);
  assertEquals(cuotas[0].vencimiento, '2026-04-14');
  assertEquals(cuotas[0].capital, 1000);
  assertEquals(cuotas[0].interes, 22.1); // 1000 × 2.2104 %
  assertEquals(cuotas[0].total, 1022.1);
  assertEquals(totalAPagar(cuotas), 1022.1);
});

Deno.test('30 días corridos: cruce de mes, de año y año bisiesto', () => {
  assertEquals(vencimiento30Dias('2026-01-31'), '2026-03-02'); // feb de 28 días
  assertEquals(vencimiento30Dias('2028-01-31'), '2028-03-01'); // 2028 bisiesto
  assertEquals(vencimiento30Dias('2026-12-15'), '2027-01-14');
  assertEquals(vencimiento30Dias('2026-06-01'), '2026-07-01');
});

Deno.test('capital + interés = total y capital = principal (centavos exactos)', () => {
  for (const p of [0.01, 1, 99.99, 1234.56, 10000]) {
    const [c] = generarCronograma(p, 1, '2026-03-15');
    assertEquals(c.capital, p);
    assertEquals(Math.round((c.capital + c.interes) * 100), Math.round(c.total * 100));
    assertEquals(c.interes >= 0, true);
  }
});

Deno.test('CP-10: cronograma reproducible (misma entrada, misma salida)', () => {
  assertEquals(
    generarCronograma(2500, 1, '2026-06-01'),
    generarCronograma(2500, 1, '2026-06-01'),
  );
});

Deno.test('el número de cuotas va de 1 a 12 y debe ser entero', () => {
  assertEquals(MAX_CUOTAS, 12);
  for (const n of [1, 2, 6, 12]) assertEquals(generarCronograma(1000, n, '2026-03-15').length, n);
  for (const n of [0, 13, 24, 60, -1, 1.5, '1', null, undefined]) {
    assertThrows(() => generarCronograma(1000, n, '2026-03-15'), Error, 'PLAZO_INVALIDO');
  }
});

Deno.test('cada cuota vence 30 días después de la anterior', () => {
  const cuotas = generarCronograma(1000, 4, '2026-03-15');
  assertEquals(cuotas.map((c) => c.vencimiento), ['2026-04-14', '2026-05-14', '2026-06-13', '2026-07-13']);
  assertEquals(cuotas.map((c) => c.numero), [1, 2, 3, 4]);
  assertEquals(vencimientoCuota('2026-03-15', 2), '2026-05-14');
});

Deno.test('en varias cuotas el capital suma el principal y la cuota es casi constante', () => {
  for (const [monto, n] of [[1000, 3], [1234.56, 6], [10000, 12], [0.05, 2], [99.99, 5]]) {
    const cuotas = generarCronograma(monto, n, '2026-03-15');
    const capital = cuotas.reduce((s, c) => s + Math.round(c.capital * 100), 0);
    assertEquals(capital, Math.round(monto * 100), `${monto} en ${n}`);
    for (const c of cuotas) {
      assertEquals(Math.round((c.capital + c.interes) * 100), Math.round(c.total * 100));
      assertEquals(c.capital >= 0 && c.interes >= 0, true);
    }
    // Todas menos la última tienen el mismo total.
    const totales = new Set(cuotas.slice(0, -1).map((c) => c.total));
    assertEquals(totales.size <= 1, true, `cuota constante ${monto} en ${n}`);
  }
});

Deno.test('3 cuotas de S/ 1 000: el interés baja al amortizar capital', () => {
  const cuotas = generarCronograma(1000, 3, '2026-03-15');
  // Interés del primer periodo = 1000 × 2.2104 % = 22.10; el total de la cuota es el mismo todo el plazo.
  assertEquals(cuotas[0].interes, 22.1);
  assertEquals(cuotas[0].interes > cuotas[1].interes && cuotas[1].interes > cuotas[2].interes, true);
  assertEquals(cuotas[0].total, 348.18);
  assertEquals(cuotas[1].total, 348.18);
  assertEquals(Math.abs(totalAPagar(cuotas) - 1044.53) < 0.05, true); // 3 × 348.18 (± ajuste de centavos)
});

Deno.test('validación de monto y fecha', () => {
  assertThrows(() => generarCronograma(0, 1, '2026-03-15'), Error, 'MONTO_INVALIDO');
  assertThrows(() => generarCronograma(-5, 1, '2026-03-15'), Error, 'MONTO_INVALIDO');
  assertThrows(() => generarCronograma(1000, 1, 'no-fecha'), Error, 'FECHA_INVALIDA');
  assertThrows(() => generarCronograma(1000, 1, '2026-02-30'), Error, 'FECHA_INVALIDA');
});

Deno.test('CP-09: principal mínimo S/ 0.01', () => {
  const cuotas = generarCronograma(0.01, 1, '2026-03-15');
  assertEquals(cuotas[0].capital, 0.01);
  assertEquals(cuotas[0].interes, 0); // 0.000221… redondea a 0 centavos
  assertEquals(cuotas[0].total, 0.01);
});
