import test from 'node:test'
import assert from 'node:assert/strict'
import { nombreRol } from './etiquetas.js'

test('nombre legible del rol', () => {
  assert.equal(nombreRol('ADMIN'), 'Administrador')
  assert.equal(nombreRol('SUPERVISOR_FINANCIERO'), 'Supervisor financiero')
  assert.equal(nombreRol('OTRO'), 'OTRO')
  assert.equal(nombreRol(undefined), '—')
})
