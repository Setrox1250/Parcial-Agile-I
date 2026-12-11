// Pruebas unitarias del semáforo y del listado inicial (lineamientos 12/2026).
import { assertEquals } from 'jsr:@std/assert@1';
import {
  rangoSemana, diasEntre, clasificarPrestamo,
  esVisibleEnListadoInicial, compararFilas, parseBusqueda, hoyLima, palabrasBusqueda,
} from './logica.js';

// Miércoles 2026-12-09: semana lun 7-dic … dom 13-dic.
const HOY = '2026-12-09';
const cuota = (vencimiento, saldo = 100) => ({ vencimiento, saldo });

Deno.test('rango de semana (lunes a domingo)', () => {
  assertEquals(rangoSemana(HOY), { inicio: '2026-12-07', fin: '2026-12-13' });
  assertEquals(rangoSemana('2026-12-13'), { inicio: '2026-12-07', fin: '2026-12-13' }, 'domingo');
  assertEquals(rangoSemana('2026-12-07'), { inicio: '2026-12-07', fin: '2026-12-13' }, 'lunes');
  assertEquals(rangoSemana('2026-12-31'), { inicio: '2026-12-28', fin: '2027-01-03' }, 'cruce de año');
  assertEquals(diasEntre('2026-12-01', '2026-12-09'), 8);
});

Deno.test('ROJO: moroso (cuota vencida con saldo)', () => {
  const r = clasificarPrestamo({ estado: 'ACTIVO', cuotas: [cuota('2026-12-08')], hoy: HOY });
  assertEquals(r.semaforo, 'ROJO');
  assertEquals(r.moroso, true);
  assertEquals(r.diasAtraso, 1);
});

Deno.test('AMARILLO: vence hoy (aún no es moroso)', () => {
  const r = clasificarPrestamo({ estado: 'ACTIVO', cuotas: [cuota(HOY)], hoy: HOY });
  assertEquals(r.semaforo, 'AMARILLO');
  assertEquals(r.moroso, false);
  assertEquals(r.venceHoy, true);
});

Deno.test('VERDE: vence más tarde en la semana actual', () => {
  assertEquals(clasificarPrestamo({ estado: 'ACTIVO', cuotas: [cuota('2026-12-10')], hoy: HOY }).semaforo, 'VERDE');
  assertEquals(clasificarPrestamo({ estado: 'ACTIVO', cuotas: [cuota('2026-12-13')], hoy: HOY }).semaforo, 'VERDE', 'domingo cuenta');
  assertEquals(clasificarPrestamo({ estado: 'ACTIVO', cuotas: [cuota('2026-12-14')], hoy: HOY }).semaforo, null, 'lunes siguiente no');
});

Deno.test('NEGRO: pagado (estado PAGADO o sin saldo en las cuotas)', () => {
  assertEquals(clasificarPrestamo({ estado: 'PAGADO', cuotas: [cuota('2026-11-01', 0)], hoy: HOY }).semaforo, 'NEGRO');
  assertEquals(clasificarPrestamo({ estado: 'ACTIVO', cuotas: [cuota('2026-12-01', 0)], hoy: HOY }).semaforo, 'NEGRO');
  // pagar una cuota vencida la pasa de ROJO a NEGRO
  const antes = clasificarPrestamo({ estado: 'ACTIVO', cuotas: [cuota('2026-12-01', 100)], hoy: HOY });
  const despues = clasificarPrestamo({ estado: 'PAGADO', cuotas: [cuota('2026-12-01', 0)], hoy: HOY });
  assertEquals([antes.semaforo, despues.semaforo], ['ROJO', 'NEGRO']);
});

Deno.test('un abono parcial no cambia el color: sigue ROJO mientras quede saldo vencido', () => {
  const r = clasificarPrestamo({ estado: 'ACTIVO', cuotas: [cuota('2026-12-01', 40)], hoy: HOY });
  assertEquals(r.semaforo, 'ROJO');
});

Deno.test('listado inicial: vigentes + morosos; sin pagados ni judiciales', () => {
  const visible = (estado, cuotas, judicial = false) =>
    esVisibleEnListadoInicial({
      estado, judicial,
      clasificacion: clasificarPrestamo({ estado, cuotas, hoy: HOY }),
    });
  assertEquals(visible('ACTIVO', [cuota('2026-12-20')]), true, 'vence este mes');
  assertEquals(visible('ACTIVO', [cuota('2027-01-08')]), true, 'desembolsado hoy, vence el mes siguiente');
  assertEquals(visible('ACTIVO', [cuota('2026-09-01')]), true, 'moroso de meses anteriores');
  assertEquals(visible('PAGADO', [cuota('2026-12-05', 0)]), false, 'pagado oculto');
  assertEquals(visible('ACTIVO', [cuota('2026-09-01')], true), false, 'judicial oculto aunque sea moroso');
  assertEquals(visible('PENDIENTE_DESEMBOLSO', [cuota('2026-12-20')]), false, 'sin desembolsar no es cartera');
});

Deno.test('orden: morosos más atrasados, hoy, semana, resto y pagados al final', () => {
  const filas = [
    { id: 'pagado', semaforo: 'NEGRO', diasAtraso: 0, proximoVencimiento: null },
    { id: 'resto', semaforo: null, diasAtraso: 0, proximoVencimiento: '2026-12-25' },
    { id: 'semana', semaforo: 'VERDE', diasAtraso: 0, proximoVencimiento: '2026-12-11' },
    { id: 'hoy', semaforo: 'AMARILLO', diasAtraso: 0, proximoVencimiento: HOY },
    { id: 'mora-5', semaforo: 'ROJO', diasAtraso: 5, proximoVencimiento: '2026-12-04' },
    { id: 'mora-40', semaforo: 'ROJO', diasAtraso: 40, proximoVencimiento: '2026-10-30' },
  ].sort(compararFilas).map((f) => f.id);
  assertEquals(filas, ['mora-40', 'mora-5', 'hoy', 'semana', 'resto', 'pagado']);
});

Deno.test('búsqueda: DNI, RUC, nombre y entradas peligrosas', () => {
  assertEquals(parseBusqueda('12345678').dni, '12345678');
  assertEquals(parseBusqueda('20123456789').ruc, '20123456789');
  assertEquals(parseBusqueda('1234').error !== null, true);
  assertEquals(parseBusqueda('ab').error !== null, true);
  assertEquals(parseBusqueda('   ').vacio, true);
  assertEquals(parseBusqueda('Pérez, Juan').texto, 'Pérez Juan');
  assertEquals(parseBusqueda('a),dni.eq.1(b').texto, 'a dni.eq.1 b');
  assertEquals(parseBusqueda('x'.repeat(81)).error !== null, true);
});

Deno.test('búsqueda por nombre completo: una condición por palabra', () => {
  assertEquals(palabrasBusqueda(parseBusqueda('  Ana   Pérez, Soto ').texto), ['Ana', 'Pérez', 'Soto']);
  assertEquals(palabrasBusqueda('a b c d e f g h').length, 6);
});

Deno.test('hoyLima respeta America/Lima (UTC-5)', () => {
  assertEquals(hoyLima(new Date('2026-12-09T03:00:00Z')), '2026-12-08');
  assertEquals(hoyLima(new Date('2026-12-09T05:00:00Z')), '2026-12-09');
});
