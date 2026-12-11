import test from 'node:test'
import assert from 'node:assert/strict'
import { correoValido } from './correo.js'

test('rechaza los formatos que Mercado Pago no admite', () => {
  for (const correo of ['rosa@castillo.test', 'rosa@gmail.com.', 'rosa@gmail..com', 'rosa@gmail.c', 'rosa@correo,com.pe', 'rosa@gmail', 'rosa gmail.com', '']) {
    assert.equal(correoValido(correo), false, correo)
  }
})

test('acepta correos normales, con o sin espacios alrededor', () => {
  for (const correo of ['comprador.prueba@example.com', 'rosa@gmail.com', 'maría@correo.com', ' r.q+1@mi-correo.com.pe ']) {
    assert.equal(correoValido(correo), true, correo)
  }
})
