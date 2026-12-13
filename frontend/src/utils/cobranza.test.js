import test from 'node:test'
import assert from 'node:assert/strict'
import { estadoCuota, normalizarCuotas, normalizarPrestamo } from './cobranza.js'

const AYER = '2020-01-01'
const FUTURO = '2999-01-01'
const cuota = (cambios) => normalizarCuotas([{ numero: 1, vencimiento: FUTURO, totalProgramado: 100, ...cambios }])[0]

test('el total adeudado suma el saldo y la mora', () => {
  const c = cuota({ vencimiento: AYER, abonado: 30, mora: 12.5 })
  assert.deepEqual([c.saldo, c.mora, c.totalAdeudado, c.estado], [70, 12.5, 82.5, 'VENCIDA'])
})

test('sin errores de coma flotante en los importes', () => {
  const c = cuota({ totalProgramado: 100.3, abonado: 0.1, mora: 0.2 })
  assert.deepEqual([c.saldo, c.totalAdeudado], [100.2, 100.4])
})

test('estados de la cuota', () => {
  assert.equal(cuota({}).estado, 'PENDIENTE')
  assert.equal(cuota({ abonado: 10 }).estado, 'PARCIAL')
  assert.equal(cuota({ abonado: 100 }).estado, 'PAGADA')
  assert.equal(cuota({ vencimiento: AYER }).estado, 'VENCIDA')
  assert.equal(cuota({ vencimiento: AYER, abonado: 100, mora: 5 }).estado, 'VENCIDA', 'la mora impaga mantiene la deuda')
})

test('acepta los nombres de campo de cobranza y del historial', () => {
  const [c] = normalizarCuotas([{ numero: 2, vencimiento: '2999-01-01T00:00:00Z', montoProgramado: '50', montoAbonado: '20' }])
  assert.deepEqual([c.numero, c.vencimiento, c.saldo], [2, FUTURO, 30])
})

test('préstamo sin cronograma cargado', () => {
  const p = normalizarPrestamo({ id: 'a', principal: '500' })
  assert.deepEqual([p.principal, p.capitalInsoluto, p.cuotas], [500, null, null])
})

test('estado en el expediente', () => {
  assert.equal(estadoCuota({ saldo: 0, vencimiento: AYER }), 'PAGADA')
  assert.equal(estadoCuota({ saldo: 10, vencimiento: AYER }), 'VENCIDA')
  assert.equal(estadoCuota({ saldo: 10, abonado: 5, vencimiento: FUTURO }), 'PARCIAL')
  assert.equal(estadoCuota({ saldo: 10, abonado: 0, vencimiento: FUTURO }), 'PENDIENTE')
})
