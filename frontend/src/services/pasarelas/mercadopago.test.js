import test from 'node:test'
import assert from 'node:assert/strict'
import { montarFormularioTarjeta } from './mercadopago.js'

// SDK falso: apunta cuántos formularios se crean y cuántos a la vez.
const registro = { creados: [], desmontados: [], enCurso: 0, maximo: 0 }
globalThis.window = {
  MercadoPago: class {
    bricks() {
      return {
        create: async (_tipo, contenedor) => {
          registro.enCurso += 1
          registro.maximo = Math.max(registro.maximo, registro.enCurso)
          await new Promise((r) => setTimeout(r, 10))
          registro.enCurso -= 1
          if (contenedor === 'falla') throw new Error('sin formulario')
          registro.creados.push(contenedor)
          return { unmount: () => registro.desmontados.push(contenedor) }
        },
      }
    }
  },
}
const montar = (contenedorId, cancelado = () => false) =>
  montarFormularioTarjeta({ publicKey: 'TEST-x', contenedorId, monto: 5, email: 'a@b.pe', cancelado })

test('un montaje descartado enseguida no llega a crear formulario', async () => {
  let descartado = false
  const primero = montar('a', () => descartado)
  descartado = true // así desmonta React en desarrollo
  const segundo = montar('b')
  await Promise.all([primero, segundo])
  assert.deepEqual(registro.creados, ['b'])
})

test('nunca se crean dos formularios a la vez', async () => {
  registro.maximo = 0
  await Promise.all([montar('c'), montar('d')])
  assert.equal(registro.maximo, 1)
})

test('si se descarta mientras se crea, se desmonta', async () => {
  let descartado = false
  const turno = montar('e', () => descartado)
  setTimeout(() => { descartado = true }, 5)
  assert.equal(await turno, undefined)
  assert.ok(registro.desmontados.includes('e'))
})

test('un fallo no bloquea el siguiente formulario', async () => {
  await assert.rejects(montar('falla'), /sin formulario/)
  assert.ok(await montar('f'))
})
