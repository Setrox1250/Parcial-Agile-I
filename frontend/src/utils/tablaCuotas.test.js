import test from 'node:test'
import assert from 'node:assert/strict'
import {
  ETIQUETAS,
  etiquetaDe,
  etiquetaTexto,
  puedeCobrar,
  etiquetasVisibles,
  fusionarCuotas,
  textoPagado,
  contarPorSemaforo,
  filtrarPorSemaforo,
  crearSecuencia,
  cuotaAnteriorPendiente,
  textoVerificacion,
  numeroDeCuota,
  esAbonoParcial,
  totalesDe,
  resumirCronograma,
} from './tablaCuotas.js'

const fila = (cuotaId, semaforo, cambios = {}) => ({
  cuotaId,
  prestamoId: `p-${cuotaId}`,
  numero: 1,
  vencimiento: '2026-12-12',
  saldo: 100,
  mora: 5,
  totalAdeudado: 105,
  diasAtraso: 3,
  semaforo,
  ...cambios,
})

const NEGRO_EN_CERO = { semaforo: 'NEGRO', saldo: 0, mora: 0, totalAdeudado: 0, diasAtraso: 0 }

test('las etiquetas de texto acompañan a cada color', () => {
  assert.deepEqual(ETIQUETAS, { ROJO: 'Vencida', AMARILLO: 'Vence hoy', VERDE: 'Vence esta semana', NEGRO: 'Pagada' })
  assert.equal(etiquetaDe('ROJO'), 'Vencida')
  assert.equal(etiquetaDe('NEGRO'), 'Pagada')
  assert.equal(etiquetaDe(null), 'Por vencer')
  assert.equal(etiquetaDe('OTRO'), 'Por vencer')
})

test('fusionar: una ausente confirmada como pagada se vuelve NEGRO con totales en 0', () => {
  const r = fusionarCuotas([fila('a', 'ROJO'), fila('b', 'VERDE')], [fila('b', 'VERDE')], new Set(['a']))
  assert.deepEqual(r.map((f) => f.cuotaId), ['a', 'b'])
  // Lo que debía (105) pasa a figurar como pagado.
  assert.deepEqual(r[0], { ...fila('a', 'ROJO'), ...NEGRO_EN_CERO, pagado: 105 })
  assert.equal(r[1].semaforo, 'VERDE')
})

test('fusionar: una ausente no confirmada (pasó a judicial) se descarta', () => {
  const r = fusionarCuotas([fila('a', 'ROJO'), fila('b', 'VERDE')], [fila('b', 'VERDE')], new Set())
  assert.deepEqual(r.map((f) => f.cuotaId), ['b'])
})

test('fusionar: una fila NEGRO previa se conserva aunque no venga', () => {
  const negra = { ...fila('a', 'ROJO'), ...NEGRO_EN_CERO, pagado: 105 }
  const r = fusionarCuotas([negra, fila('b', 'VERDE')], [fila('b', 'VERDE')], new Set())
  assert.deepEqual(r.map((f) => f.cuotaId), ['a', 'b'])
  assert.deepEqual(r[0], negra)
})

test('fusionar: una fila recibida reemplaza a la actual con el mismo cuotaId', () => {
  const nueva = fila('a', 'AMARILLO', { saldo: 40, totalAdeudado: 45 })
  const r = fusionarCuotas([fila('a', 'ROJO')], [nueva], new Set(['a']))
  assert.deepEqual(r, [nueva])
})

test('fusionar: la recibida gana incluso si la actual era NEGRO', () => {
  const negra = { ...fila('a', 'ROJO'), ...NEGRO_EN_CERO }
  const nueva = fila('a', 'ROJO')
  assert.deepEqual(fusionarCuotas([negra], [nueva], new Set()), [nueva])
})

test('fusionar: la fila pagada queda en la posición en que el usuario la veía', () => {
  const actuales = [fila('a', 'ROJO'), fila('b', 'ROJO'), fila('c', 'AMARILLO'), fila('d', 'VERDE')]
  const recibidas = [fila('a', 'ROJO'), fila('c', 'AMARILLO'), fila('d', 'VERDE')]
  const r = fusionarCuotas(actuales, recibidas, new Set(['b']))
  assert.deepEqual(r.map((f) => f.cuotaId), ['a', 'b', 'c', 'd'])
  assert.equal(r[1].semaforo, 'NEGRO')
})

test('fusionar: varias pagadas vuelven a su posición, ajustada al largo disponible', () => {
  const actuales = [fila('a', 'ROJO'), fila('b', 'ROJO'), fila('c', 'ROJO'), fila('d', 'VERDE')]
  const r = fusionarCuotas(actuales, [fila('d', 'VERDE')], new Set(['a', 'c']))
  assert.deepEqual(r.map((f) => f.cuotaId), ['a', 'd', 'c'])
  assert.deepEqual(r.map((f) => f.semaforo), ['NEGRO', 'VERDE', 'NEGRO'])
})

test('fusionar: sin cambios devuelve las recibidas y no muta las entradas', () => {
  const actuales = [fila('a', 'ROJO')]
  const recibidas = [fila('a', 'ROJO'), fila('b', 'VERDE')]
  const copia = structuredClone(actuales)
  const r = fusionarCuotas(actuales, recibidas, new Set(['a']))
  assert.deepEqual(r, recibidas)
  assert.notEqual(r, recibidas)
  assert.deepEqual(actuales, copia)
  assert.deepEqual(fusionarCuotas([], [], new Set()), [])
})

const MIXTA = [
  fila('a', 'ROJO'),
  fila('b', 'ROJO'),
  fila('c', 'AMARILLO'),
  fila('d', 'VERDE'),
  fila('e', null),
  fila('f', 'NEGRO'),
]

test('contar por semáforo incluye ceros y no cuenta las sin color', () => {
  assert.deepEqual(contarPorSemaforo(MIXTA), { ROJO: 2, AMARILLO: 1, VERDE: 1, NEGRO: 1 })
  assert.deepEqual(contarPorSemaforo([]), { ROJO: 0, AMARILLO: 0, VERDE: 0, NEGRO: 0 })
})

test('filtrar por semáforo', () => {
  assert.deepEqual(filtrarPorSemaforo(MIXTA, 'ROJO').map((f) => f.cuotaId), ['a', 'b', 'f'])
  assert.deepEqual(filtrarPorSemaforo(MIXTA, 'NEGRO').map((f) => f.cuotaId), ['f'])
  assert.deepEqual(filtrarPorSemaforo(MIXTA, 'AMARILLO').map((f) => f.cuotaId), ['c', 'f'])
  assert.deepEqual(filtrarPorSemaforo(MIXTA, 'VERDE').map((f) => f.cuotaId), ['d', 'f'])
  assert.deepEqual(filtrarPorSemaforo(MIXTA, null), MIXTA)
  assert.deepEqual(filtrarPorSemaforo(MIXTA, undefined), MIXTA)
})

test('filtrar: un color conserva las pagadas y el filtro NEGRO muestra solo pagadas', () => {
  const filas = [fila('a', 'ROJO'), fila('b', 'NEGRO'), fila('c', 'VERDE'), fila('d', 'NEGRO')]
  assert.deepEqual(filtrarPorSemaforo(filas, 'ROJO').map((f) => f.cuotaId), ['a', 'b', 'd'])
  assert.deepEqual(filtrarPorSemaforo(filas, 'NEGRO').map((f) => f.cuotaId), ['b', 'd'])
  assert.deepEqual(filtrarPorSemaforo(filas, 'AMARILLO').map((f) => f.cuotaId), ['b', 'd'])
})

test('secuencia: solo el último número emitido es vigente', () => {
  const s = crearSecuencia()
  assert.equal(s.esVigente(0), false)
  const primero = s.siguiente()
  assert.equal(primero, 1)
  assert.equal(s.esVigente(primero), true)
  const segundo = s.siguiente()
  assert.equal(segundo, 2)
  assert.equal(s.esVigente(primero), false)
  assert.equal(s.esVigente(segundo), true)
})

test('secuencia: cada secuencia es independiente', () => {
  const a = crearSecuencia()
  const b = crearSecuencia()
  a.siguiente()
  const n = b.siguiente()
  a.siguiente()
  assert.equal(b.esVigente(n), true)
})

test('etiquetaTexto: texto de cada etiqueta de préstamo en los resultados', () => {
  assert.equal(etiquetaTexto('PAGADA'), 'Pagada')
  assert.equal(etiquetaTexto('JUDICIAL'), 'Judicial')
  assert.equal(etiquetaTexto('OTRA_SUCURSAL'), 'Otra sucursal')
  assert.equal(etiquetaTexto('DESCONOCIDA'), 'DESCONOCIDA')
})

test('puedeCobrar: en cuotas se oculta en NEGRO; en resultados manda cobrable', () => {
  assert.equal(puedeCobrar(fila('a', 'ROJO'), 'cuotas'), true)
  assert.equal(puedeCobrar(fila('a', null), 'cuotas'), true)
  assert.equal(puedeCobrar(fila('a', 'NEGRO'), 'cuotas'), false)
  assert.equal(puedeCobrar(fila('a', 'ROJO', { cobrable: true }), 'resultados'), true)
  assert.equal(puedeCobrar(fila('a', 'ROJO', { cobrable: false }), 'resultados'), false)
  assert.equal(puedeCobrar(fila('a', 'ROJO'), 'resultados'), false)
})

test('etiquetasVisibles: textos de las etiquetas sin repetir el chip "Pagada"', () => {
  assert.deepEqual(etiquetasVisibles(fila('a', 'ROJO', { etiquetas: ['JUDICIAL', 'OTRA_SUCURSAL'] })), ['Judicial', 'Otra sucursal'])
  assert.deepEqual(etiquetasVisibles(fila('a', 'NEGRO', { etiquetas: ['PAGADA'] })), [])
  assert.deepEqual(etiquetasVisibles(fila('a', 'NEGRO', { etiquetas: ['PAGADA', 'OTRA_SUCURSAL'] })), ['Otra sucursal'])
  assert.deepEqual(etiquetasVisibles(fila('a', 'ROJO')), [])
})

test('cuotaAnteriorPendiente: sin cuotas anteriores devuelve null', () => {
  const filas = [fila('a', 'ROJO', { prestamoId: 'P', numero: 2 }), fila('b', 'VERDE', { prestamoId: 'P', numero: 3 })]
  assert.equal(cuotaAnteriorPendiente(filas, 'P', 2), null)
})

test('cuotaAnteriorPendiente: devuelve la cuota anterior pendiente', () => {
  const anterior = fila('a', 'ROJO', { prestamoId: 'P', numero: 1 })
  const filas = [anterior, fila('b', 'VERDE', { prestamoId: 'P', numero: 2 })]
  assert.equal(cuotaAnteriorPendiente(filas, 'P', 2), anterior)
})

test('cuotaAnteriorPendiente: ignora la anterior ya pagada (NEGRO)', () => {
  const filas = [fila('a', 'NEGRO', { prestamoId: 'P', numero: 1 }), fila('b', 'VERDE', { prestamoId: 'P', numero: 2 })]
  assert.equal(cuotaAnteriorPendiente(filas, 'P', 2), null)
})

test('cuotaAnteriorPendiente: con varias anteriores devuelve la de menor número', () => {
  const primera = fila('a', 'ROJO', { prestamoId: 'P', numero: 1 })
  const filas = [
    fila('c', 'ROJO', { prestamoId: 'P', numero: 2 }),
    primera,
    fila('d', 'VERDE', { prestamoId: 'P', numero: 3 }),
  ]
  assert.equal(cuotaAnteriorPendiente(filas, 'P', 3), primera)
})

test('cuotaAnteriorPendiente: ignora las filas de otros préstamos', () => {
  const filas = [fila('a', 'ROJO', { prestamoId: 'Q', numero: 1 }), fila('b', 'VERDE', { prestamoId: 'P', numero: 2 })]
  assert.equal(cuotaAnteriorPendiente(filas, 'P', 2), null)
})

test('cuotaAnteriorPendiente: la primera cuota no tiene anterior', () => {
  const filas = [fila('a', 'ROJO', { prestamoId: 'P', numero: 1 }), fila('b', 'VERDE', { prestamoId: 'P', numero: 2 })]
  assert.equal(cuotaAnteriorPendiente(filas, 'P', 1), null)
})

test('textoVerificacion describe los pagos que esperan confirmación', () => {
  assert.equal(textoVerificacion(null), null)
  assert.equal(textoVerificacion({ cantidad: 0, monto: 0 }), null)
  assert.equal(textoVerificacion({ cantidad: 1, monto: 150.1 }), 'En verificación · S/ 150.10')
  assert.equal(textoVerificacion({ cantidad: 2, monto: 300 }), 'En verificación · 2 pagos · S/ 300.00')
})

test('número de cuota con el total del préstamo', () => {
  assert.equal(numeroDeCuota({ numero: 7, totalCuotas: 12 }), '7/12')
  assert.equal(numeroDeCuota({ numero: 1, totalCuotas: 1 }), '1/1')
  assert.equal(numeroDeCuota({ numero: 3 }), '3')
  assert.equal(numeroDeCuota({ numero: 3, totalCuotas: null }), '3')
})

test('abono parcial: hubo abono y todavía hay saldo', () => {
  assert.equal(esAbonoParcial({ semaforo: 'ROJO', abonado: 50, saldo: 100 }), true)
  assert.equal(esAbonoParcial({ semaforo: 'ROJO', abonado: 0, saldo: 100 }), false)
  assert.equal(esAbonoParcial({ semaforo: 'ROJO', abonado: 50, saldo: 0 }), false)
  assert.equal(esAbonoParcial({ semaforo: 'NEGRO', abonado: 50, saldo: 100 }), false)
  assert.equal(esAbonoParcial({ semaforo: 'ROJO', saldo: 100 }), false)
})

test('totales de la tabla: suman la deuda y omiten las pagadas', () => {
  const filas = [
    { semaforo: 'ROJO', saldo: 100.1, mora: 5.05, totalAdeudado: 105.15 },
    { semaforo: 'VERDE', saldo: 200, mora: 0, totalAdeudado: 200 },
    { semaforo: 'NEGRO', saldo: 0, mora: 0, totalAdeudado: 0 },
  ]
  assert.deepEqual(totalesDe(filas), { cuotas: 2, saldo: 300.1, mora: 5.05, adeudado: 305.15 })
  assert.deepEqual(totalesDe([]), { cuotas: 0, saldo: 0, mora: 0, adeudado: 0 })
})

test('avance del cronograma: pagadas y vencidas', () => {
  const cuotas = [
    { saldo: 0, vencimiento: '2026-11-01' },
    { saldo: 50, vencimiento: '2026-12-01' },
    { saldo: 50, vencimiento: '2026-12-30' },
    { saldo: 0.001, vencimiento: '2026-12-02' },
  ]
  assert.deepEqual(resumirCronograma(cuotas, '2026-12-14'), { pagadas: 2, vencidas: 1 })
  assert.deepEqual(resumirCronograma([], '2026-12-14'), { pagadas: 0, vencidas: 0 })
})

test('textoPagado muestra lo pagado solo en filas pagadas', () => {
  assert.equal(textoPagado({ semaforo: 'NEGRO', pagado: 450 }), 'Pagado S/ 450.00')
  assert.equal(textoPagado({ semaforo: 'ROJO', pagado: 450 }), null)
  assert.equal(textoPagado({ semaforo: 'NEGRO', pagado: 0 }), null)
  assert.equal(textoPagado({ semaforo: 'NEGRO' }), null)
})

test('una fila que pasa a pagada suma lo que debía a lo ya pagado', () => {
  const actual = { ...fila('a', 'ROJO'), pagado: 100, totalAdeudado: 350 }
  const [negra] = fusionarCuotas([actual], [], new Set(['a']))
  assert.equal(negra.pagado, 450)
  assert.equal(negra.totalAdeudado, 0)
})
