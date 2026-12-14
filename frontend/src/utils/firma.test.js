import { test } from 'node:test'
import assert from 'node:assert/strict'
import { limitesDelTrazo } from './firma.js'

// RGBA de un lienzo ancho×alto con los píxeles opacos indicados como [x, y].
function lienzo(ancho, alto, opacos = []) {
  const datos = new Uint8ClampedArray(ancho * alto * 4)
  for (const [x, y] of opacos) datos[(y * ancho + x) * 4 + 3] = 255
  return datos
}

test('un lienzo sin trazos no tiene límites', () => {
  assert.equal(limitesDelTrazo(lienzo(4, 3), 4, 3), null)
})

test('un solo píxel opaco da una caja de 1×1 en su posición', () => {
  assert.deepEqual(limitesDelTrazo(lienzo(4, 3, [[2, 1]]), 4, 3), { x: 2, y: 1, ancho: 1, alto: 1 })
})

test('la caja abarca todos los píxeles opacos', () => {
  assert.deepEqual(limitesDelTrazo(lienzo(4, 3, [[0, 0], [3, 2]]), 4, 3), { x: 0, y: 0, ancho: 4, alto: 3 })
})

test('un píxel con alfa parcial también cuenta como trazo', () => {
  const datos = lienzo(3, 3)
  datos[(1 * 3 + 1) * 4 + 3] = 1
  assert.deepEqual(limitesDelTrazo(datos, 3, 3), { x: 1, y: 1, ancho: 1, alto: 1 })
})
