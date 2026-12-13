import test from 'node:test'
import assert from 'node:assert/strict'
import { nombreMedio } from './medios.js'

test('medios directos', () => {
  assert.equal(nombreMedio('EFECTIVO'), 'Efectivo')
  assert.equal(nombreMedio('YAPE', 'OP-1'), 'Yape')
  assert.equal(nombreMedio('TRANSFERENCIA', 'CCI'), 'Transferencia')
})

test('en la pasarela la referencia dice qué proveedor cobró', () => {
  assert.equal(nombreMedio('PASARELA', 'MP-YAPE-123'), 'Yape (Mercado Pago)')
  assert.equal(nombreMedio('PASARELA', 'MP-123'), 'Tarjeta (Mercado Pago)')
  assert.equal(nombreMedio('PASARELA', 'chr_test_1'), 'Tarjeta (Culqi)')
  assert.equal(nombreMedio('PASARELA', 'SIM-ABC'), 'Tarjeta (simulado)')
  assert.equal(nombreMedio('PASARELA', null), 'Pago en línea')
})
