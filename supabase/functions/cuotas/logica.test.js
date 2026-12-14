// Pruebas de las reglas puras de la lista de cuotas por cobrar.
import { assertEquals } from 'jsr:@std/assert@1';
import {
  moraEnPausa, rangoMes, limiteListado, semaforoCuota, esCuotaListable, compararCuotas,
  etiquetasCuota, esCobrable, semaforoBusqueda, ordenarBusqueda, armarFondo, resumirPendientes, totalPagado, esOtraSucursal, esVisibleJudicial,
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
  assertEquals(esCuotaListable({ vencimiento: '2026-12-30', totalAdeudado: 0, hoy }), true, 'pagada del mes sigue en la lista');
  assertEquals(esCuotaListable({ vencimiento: '2026-11-30', totalAdeudado: 50, hoy }), true, 'vencida con deuda');
});

Deno.test('cuotas pagadas: solo las que vencen en el mes en curso siguen en la lista', () => {
  const pagada = (vencimiento) => esCuotaListable({ vencimiento, totalAdeudado: 0, hoy: HOY });
  assertEquals(pagada('2026-12-16'), true, 'vence hoy');
  assertEquals(pagada('2026-12-01'), true, 'primer día del mes');
  assertEquals(pagada('2026-12-31'), true, 'último día del mes');
  assertEquals(pagada('2026-11-30'), false, 'mes anterior');
  assertEquals(pagada('2027-01-05'), false, 'mes siguiente');
  assertEquals(esCuotaListable({ vencimiento: '2026-12-20', totalAdeudado: 50, hoy: HOY }), true, 'con deuda, sin cambios');
  assertEquals(esCuotaListable({ vencimiento: '2027-01-20', totalAdeudado: 50, hoy: HOY }), false, 'con deuda fuera de rango, sin cambios');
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

Deno.test('orden: las pagadas (NEGRO) van al final, después de las sin color', () => {
  const negra = { semaforo: 'NEGRO', diasAtraso: 0, vencimiento: '2026-12-01' };
  const sinColor = { semaforo: null, diasAtraso: 0, vencimiento: '2026-12-28' };
  const amarilla = { semaforo: 'AMARILLO', diasAtraso: 0, vencimiento: HOY };
  assertEquals([negra, sinColor, amarilla].sort(compararCuotas), [amarilla, sinColor, negra]);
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

Deno.test('esCobrable: activo y con deuda, también si es judicial', () => {
  assertEquals(esCobrable({ estadoPrestamo: 'ACTIVO', judicial: false, totalAdeudado: 50 }), true);
  assertEquals(esCobrable({ estadoPrestamo: 'ACTIVO', judicial: true, totalAdeudado: 50 }), true, 'judicial se cobra con normalidad');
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

Deno.test('orden de la búsqueda: con deuda primero, pagadas al final por vencimiento', () => {
  const f = (cuotaId, semaforo, vencimiento, diasAtraso = 0) => ({ cuotaId, semaforo, vencimiento, diasAtraso });
  const filas = [
    f('p2', 'NEGRO', '2026-10-01'), f('v1', 'VERDE', '2026-12-18'), f('p1', 'NEGRO', '2026-09-01'),
    f('r2', 'ROJO', '2026-12-10', 6), f('r1', 'ROJO', '2026-11-10', 36), f('a1', 'AMARILLO', '2026-12-16'),
    f('n1', null, '2027-03-01'),
  ];
  const { filas: orden, truncado } = ordenarBusqueda(filas, 200);
  assertEquals(orden.map((x) => x.cuotaId), ['r1', 'r2', 'a1', 'v1', 'n1', 'p1', 'p2']);
  assertEquals(truncado, false);
});

Deno.test('orden de la búsqueda: empates por cuotaId', () => {
  const filas = ['c', 'a', 'b'].map((cuotaId) => ({ cuotaId, semaforo: 'ROJO', vencimiento: '2026-12-01', diasAtraso: 15 }));
  const negras = ['z', 'y'].map((cuotaId) => ({ cuotaId, semaforo: 'NEGRO', vencimiento: '2026-01-01', diasAtraso: 0 }));
  assertEquals(ordenarBusqueda([...negras, ...filas], 10).filas.map((x) => x.cuotaId), ['a', 'b', 'c', 'y', 'z']);
});

Deno.test('tope de la búsqueda: corta primero las pagadas y marca truncado', () => {
  const rojas = Array.from({ length: 150 }, (_, i) => ({
    cuotaId: `r${String(i).padStart(3, '0')}`, semaforo: 'ROJO', vencimiento: '2026-12-01', diasAtraso: 15,
  }));
  const negras = Array.from({ length: 100 }, (_, i) => ({
    cuotaId: `n${String(i).padStart(3, '0')}`, semaforo: 'NEGRO', vencimiento: '2026-01-01', diasAtraso: 0,
  }));
  const r = ordenarBusqueda([...negras, ...rojas], 200);
  assertEquals(r.filas.length, 200);
  assertEquals(r.truncado, true);
  assertEquals(r.filas.filter((x) => x.semaforo === 'ROJO').length, 150);
  assertEquals(ordenarBusqueda([...negras.slice(0, 50), ...rojas], 200).truncado, false, 'justo 200 no trunca');
  assertEquals(ordenarBusqueda([...negras.slice(0, 50), ...rojas], 200).filas.length, 200);
});

Deno.test('armarFondo: convierte a número y marca la sucursal propia', () => {
  const suc = { id: 's1', codigo: 'LIM', nombre: 'Lima' };
  const fondo = { capital_asignado: '50000', desembolsado: '12000.5', reservado: 0, cobrado: '300', disponible: '38299.5' };
  assertEquals(armarFondo(suc, fondo, 's1'), {
    sucursalId: 's1', codigo: 'LIM', nombre: 'Lima', propia: true,
    capitalAsignado: 50000, desembolsado: 12000.5, reservado: 0, cobrado: 300, disponible: 38299.5,
  });
  assertEquals(armarFondo(suc, fondo, 's2').propia, false);
  assertEquals(armarFondo(suc, null, 's1'), null);
});

Deno.test('pagos en verificación agrupados por préstamo', () => {
  const r = resumirPendientes([
    { prestamo_id: 'A', monto: '100.10', registrado_en: '2026-12-16T15:00:00Z' },
    { prestamo_id: 'A', monto: 50, registrado_en: '2026-12-15T09:00:00Z' },
    { prestamo_id: 'B', monto: 20, registrado_en: '2026-12-16T10:00:00Z' },
  ]);
  assertEquals(r.get('A'), { cantidad: 2, monto: 150.1, desde: '2026-12-15T09:00:00Z' });
  assertEquals(r.get('B'), { cantidad: 1, monto: 20, desde: '2026-12-16T10:00:00Z' });
  assertEquals(r.get('C'), undefined);
  assertEquals(resumirPendientes(undefined).size, 0);
});

Deno.test('mora en pausa: un pago con atraso este mes la detiene hasta fin de mes', () => {
  const base = { vencimiento: '2026-12-05', hoy: '2026-12-14' };
  assertEquals(moraEnPausa({ ...base, pagos: [{ fecha: '2026-12-10', total: 50 }] }), true);
  assertEquals(moraEnPausa({ ...base, pagos: [{ fecha: '2026-12-14', total: 50 }] }), true);
  // Sin pagos, o un pago de otro mes, no pausa.
  assertEquals(moraEnPausa({ ...base, pagos: [] }), false);
  assertEquals(moraEnPausa({ ...base, pagos: [{ fecha: '2026-11-20', total: 50 }] }), false);
  // Un pago anterior al vencimiento (adelantado) no es «con atraso».
  assertEquals(moraEnPausa({ ...base, pagos: [{ fecha: '2026-12-01', total: 50 }] }), false);
  // Un pago de importe cero no pausa.
  assertEquals(moraEnPausa({ ...base, pagos: [{ fecha: '2026-12-10', total: 0 }] }), false);
  // La cuota aún no vencida no tiene mora que pausar.
  assertEquals(moraEnPausa({ vencimiento: '2026-12-20', hoy: '2026-12-14', pagos: [{ fecha: '2026-12-10', total: 5 }] }), false);
});

Deno.test('mora en pausa: el mes siguiente se reanuda', () => {
  const pagos = [{ fecha: '2026-11-25', total: 50 }];
  assertEquals(moraEnPausa({ vencimiento: '2026-11-05', hoy: '2026-11-28', pagos }), true);
  assertEquals(moraEnPausa({ vencimiento: '2026-11-05', hoy: '2026-12-02', pagos }), false);
});

Deno.test('total pagado: suma capital, interés y mora de los pagos confirmados', () => {
  assertEquals(totalPagado([{ fecha: '2026-12-01', total: 100.1 }, { fecha: '2026-12-10', total: 200.2 }]), 300.3);
});

Deno.test('total pagado: sin pagos es cero y se redondea a céntimos', () => {
  assertEquals(totalPagado([]), 0);
  assertEquals(totalPagado(undefined), 0);
  assertEquals(totalPagado([{ total: 0.1 }, { total: 0.2 }]), 0.3);
});

Deno.test('otra sucursal: solo para quien no es ADMIN y la cuota es de otra sede', () => {
  assertEquals(esOtraSucursal({ rol: 'SUPERVISOR_FINANCIERO', sucursalPerfil: 'A', sucursalCuota: 'B' }), true);
  assertEquals(esOtraSucursal({ rol: 'SUPERVISOR_FINANCIERO', sucursalPerfil: 'A', sucursalCuota: 'A' }), false);
  assertEquals(esOtraSucursal({ rol: 'ADMIN', sucursalPerfil: null, sucursalCuota: 'B' }), false);
});

Deno.test('judiciales: ocultos en el listado inicial y visibles con «ver más»', () => {
  assertEquals(esVisibleJudicial({ judicial: true, todas: false }), false);
  assertEquals(esVisibleJudicial({ judicial: true, todas: true }), true);
  assertEquals(esVisibleJudicial({ judicial: false, todas: false }), true);
  assertEquals(esVisibleJudicial({ judicial: false, todas: true }), true);
});
