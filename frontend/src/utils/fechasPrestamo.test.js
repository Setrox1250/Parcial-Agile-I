import { test } from 'node:test'
import assert from 'node:assert/strict'
import { fechasDemo, hoyLima } from './fechasPrestamo.js'

test('la fecha del préstamo cambia a medianoche en Lima', () => {
  assert.equal(hoyLima(new Date('2026-12-13T04:59:59Z')), '2026-12-12')
  assert.equal(hoyLima(new Date('2026-12-13T05:00:00Z')), '2026-12-13')
})

test('las fechas rápidas respetan el plazo y los cambios de mes y año', () => {
  assert.deepEqual(fechasDemo('2026-12-13').map(caso => caso.fecha),
    ['2026-12-13', '2026-11-14', '2026-11-13', '2026-11-12', '2025-11-08'])
  assert.equal(fechasDemo('2024-03-30')[2].fecha, '2024-02-29')
})
