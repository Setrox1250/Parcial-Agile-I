// HU-05 5.7 + lineamiento 12/2026: pruebas unitarias del motor de cronograma
// (préstamo a 30 días, una sola cuota, TEA fija 30 %).
import { assertEquals, assertThrows } from 'jsr:@std/assert@1';
import {
  TEA,
  PLAZO_DIAS,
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

Deno.test('solo se acepta el plazo de 30 días (plazo_meses = 1)', () => {
  for (const plazo of [0, 2, 3, 12, 24, 60, 61, -1, 1.5, '1', null, undefined]) {
    assertThrows(() => generarCronograma(1000, plazo, '2026-03-15'), Error, 'PLAZO_INVALIDO');
  }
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
