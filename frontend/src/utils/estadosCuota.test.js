import test from 'node:test'
import assert from 'node:assert/strict'
import { estadoCuota } from './estadosCuota.js'

test('estado de cuota: texto y color únicos', () => {
  assert.deepEqual(estadoCuota('PAGADA'), { texto: 'Pagada', clave: 'negro' })
  assert.deepEqual(estadoCuota('VENCIDA'), { texto: 'Vencida', clave: 'rojo' })
  assert.deepEqual(estadoCuota('PARCIAL'), { texto: 'Abono parcial', clave: 'parcial' })
  assert.deepEqual(estadoCuota('PENDIENTE'), { texto: 'Pendiente', clave: 'normal' })
})

test('estado de cuota desconocido o ausente no rompe la tabla', () => {
  assert.deepEqual(estadoCuota('OTRO'), { texto: 'OTRO', clave: 'normal' })
  assert.deepEqual(estadoCuota(undefined), { texto: '—', clave: 'normal' })
  assert.equal(estadoCuota('toString').clave, 'normal')
})
