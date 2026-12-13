// Pruebas de las reglas puras de la lista de cuotas por cobrar.
import { assertEquals } from 'jsr:@std/assert@1';
import {
  rangoMes, limiteListado, semaforoCuota, esCuotaListable, compararCuotas,
  etiquetasCuota, esCobrable, semaforoBusqueda,
} from './logica.js';

// Miércoles 2026-12-16: semana lun 14-dic … dom 20-dic.
const HOY = '2026-12-16';

Deno.test('rango del mes', () => {
  assertEquals(rangoMes(HOY), { inicio: '2026-12-01', fin: '2026-12-31' });
  assertEquals(rangoMes('2026-02-10'), { inicio: '2026-02-01', fin: '2026-02-28' });
  assertEquals(rangoMes('2028-02-10'), { inicio: '2028-02-01', fin: '2028-02-29' }, 'bisiesto');
});

Deno.test('semáforo de la cuota', () => {
  const s = (vencimiento) => semaforoCuota({ vencimiento, hoy: HOY });
  assertEquals(s('2026-12-15'), 'ROJO');
  assertEquals(s('2026-12-16'), 'AMARILLO');
  assertEquals(s('2026-12-18'), 'VERDE');
  assertEquals(s('2026-12-20'), 'VERDE', 'domingo cuenta');
  assertEquals(s('2026-12-21'), null, 'lunes siguiente no');
  assertEquals(s('2026-12-22'), null);
});

Deno.test('semana que cruza de año', () => {
  assertEquals(semaforoCuota({ vencimiento: '2027-01-02', hoy: '2026-12-30' }), 'VERDE');
  assertEquals(semaforoCuota({ vencimiento: '2027-01-04', hoy: '2026-12-30' }), null);
});

Deno.test('límite del listado: el mayor entre fin de mes y fin de semana', () => {
  assertEquals(limiteListado(HOY), '2026-12-31', 'fin de mes');
  assertEquals(limiteListado('2026-12-30'), '2027-01-03', 'fin de semana');
});

Deno.test('qué cuotas se listan', () => {
  const hoy = '2026-12-30';
  assertEquals(esCuotaListable({ vencimiento: '2027-01-02', totalAdeudado: 50, hoy }), true);
  assertEquals(esCuotaListable({ vencimiento: '2027-01-04', totalAdeudado: 50, hoy }), false);
  assertEquals(esCuotaListable({ vencimiento: '2026-12-30', totalAdeudado: 0, hoy }), false, 'sin deuda');
  assertEquals(esCuotaListable({ vencimiento: '2026-11-30', totalAdeudado: 50, hoy }), true, 'vencida con deuda');
});

Deno.test('orden: rojas (más atrasadas primero), amarillas, verdes y el resto por vencimiento', () => {
  const roja10 = { semaforo: 'ROJO', diasAtraso: 10, vencimiento: '2026-12-06' };
  const roja2 = { semaforo: 'ROJO', diasAtraso: 2, vencimiento: '2026-12-14' };
  const amarilla = { semaforo: 'AMARILLO', diasAtraso: 0, vencimiento: HOY };
  const verde = { semaforo: 'VERDE', diasAtraso: 0, vencimiento: '2026-12-18' };
  const sinColorA = { semaforo: null, diasAtraso: 0, vencimiento: '2026-12-22' };
  const sinColorB = { semaforo: null, diasAtraso: 0, vencimiento: '2026-12-28' };
  const ordenadas = [sinColorB, verde, roja2, amarilla, sinColorA, roja10].sort(compararCuotas);
  assertEquals(ordenadas, [roja10, roja2, amarilla, verde, sinColorA, sinColorB]);
});

Deno.test('orden: dentro de un mismo color, por vencimiento', () => {
  const v1 = { semaforo: 'VERDE', diasAtraso: 0, vencimiento: '2026-12-17' };
  const v2 = { semaforo: 'VERDE', diasAtraso: 0, vencimiento: '2026-12-19' };
  assertEquals([v2, v1].sort(compararCuotas), [v1, v2]);
});

Deno.test('etiquetas de la cuota en la búsqueda', () => {
  assertEquals(
    etiquetasCuota({ estadoPrestamo: 'PAGADO', judicial: false, otraSucursal: false, totalAdeudado: 0 }),
    ['PAGADA'],
  );
  assertEquals(
    etiquetasCuota({ estadoPrestamo: 'ACTIVO', judicial: true, otraSucursal: true, totalAdeudado: 120.5 }),
    ['JUDICIAL', 'OTRA_SUCURSAL'],
  );
  assertEquals(
    etiquetasCuota({ estadoPrestamo: 'ACTIVO', judicial: false, otraSucursal: true, totalAdeudado: 10 }),
    ['OTRA_SUCURSAL'],
  );
  assertEquals(
    etiquetasCuota({ estadoPrestamo: 'ACTIVO', judicial: true, otraSucursal: true, totalAdeudado: 0.005 }),
    ['PAGADA', 'JUDICIAL', 'OTRA_SUCURSAL'],
    'orden PAGADA, JUDICIAL, OTRA_SUCURSAL',
  );
  assertEquals(
    etiquetasCuota({ estadoPrestamo: 'ACTIVO', judicial: false, otraSucursal: false, totalAdeudado: 50 }),
    [],
  );
});

Deno.test('esCobrable: activo, no judicial y con deuda', () => {
  assertEquals(esCobrable({ estadoPrestamo: 'ACTIVO', judicial: false, totalAdeudado: 50 }), true);
  assertEquals(esCobrable({ estadoPrestamo: 'ACTIVO', judicial: true, totalAdeudado: 50 }), false, 'judicial');
  assertEquals(esCobrable({ estadoPrestamo: 'PAGADO', judicial: false, totalAdeudado: 0 }), false);
  assertEquals(esCobrable({ estadoPrestamo: 'ACTIVO', judicial: false, totalAdeudado: 0.005 }), false, 'sin deuda');
  assertEquals(esCobrable({ estadoPrestamo: 'CANCELADO', judicial: false, totalAdeudado: 50 }), false);
});

Deno.test('semáforo de la búsqueda: negro si no hay deuda', () => {
  const s = (vencimiento, totalAdeudado) => semaforoBusqueda({ vencimiento, totalAdeudado, hoy: HOY });
  assertEquals(s('2026-12-01', 0), 'NEGRO', 'pagada vencida');
  assertEquals(s('2027-06-01', 0), 'NEGRO', 'pagada futura');
  assertEquals(s('2026-12-15', 30), 'ROJO');
  assertEquals(s('2026-12-16', 30), 'AMARILLO');
  assertEquals(s('2026-12-18', 30), 'VERDE');
  assertEquals(s('2027-03-01', 30), null, 'futura lejana con deuda');
});
