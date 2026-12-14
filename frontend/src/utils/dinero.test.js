import { test } from 'node:test'
import assert from 'node:assert/strict'
import { redondearEfectivo, montoSugerido, descuentoRedondeo } from './dinero.js'

test('redondearEfectivo baja a favor del cliente hasta el múltiplo de S/ 0.10', () => {
  assert.equal(redondearEfectivo(102.21), 102.2)
  assert.equal(redondearEfectivo(102.29), 102.2)
  assert.equal(redondearEfectivo(102.25), 102.2)
})

test('redondearEfectivo deja intacto un monto que ya es múltiplo de S/ 0.10', () => {
  assert.equal(redondearEfectivo(102.2), 102.2)
  assert.equal(redondearEfectivo(50), 50)
  assert.equal(redondearEfectivo(1.1), 1.1)
})

test('redondearEfectivo de menos de S/ 0.10 es cero', () => {
  assert.equal(redondearEfectivo(0.09), 0)
})

test('montoSugerido redondea solo en efectivo', () => {
  assert.equal(montoSugerido(102.21, 'EFECTIVO'), '102.20')
  assert.equal(montoSugerido(102.21, 'YAPE'), '102.21')
  assert.equal(montoSugerido(102.21, 'TRANSFERENCIA'), '102.21')
})

test('montoSugerido no deja en cero un total menor a S/ 0.10', () => {
  assert.equal(montoSugerido(0.05, 'EFECTIVO'), '0.05')
})

test('descuentoRedondeo es la diferencia a favor del cliente solo en efectivo y con el monto redondeado', () => {
  assert.equal(descuentoRedondeo({ seleccionado: 102.21, monto: 102.2, medio: 'EFECTIVO' }), 0.01)
  assert.equal(descuentoRedondeo({ seleccionado: 102.25, monto: 102.2, medio: 'EFECTIVO' }), 0.05)
  assert.equal(descuentoRedondeo({ seleccionado: 102.21, monto: 102.2, medio: 'YAPE' }), 0)
  assert.equal(descuentoRedondeo({ seleccionado: 102.21, monto: 50, medio: 'EFECTIVO' }), 0)
  assert.equal(descuentoRedondeo({ seleccionado: 102.2, monto: 102.2, medio: 'EFECTIVO' }), 0)
  assert.equal(descuentoRedondeo({ seleccionado: 0, monto: 0, medio: 'EFECTIVO' }), 0)
})
