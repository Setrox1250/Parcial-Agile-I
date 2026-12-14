import test from 'node:test'
import assert from 'node:assert/strict'
import { nombreRol } from './etiquetas.js'

test('nombre legible del rol', () => {
  assert.equal(nombreRol('ADMIN'), 'Administrador')
  assert.equal(nombreRol('SUPERVISOR_FINANCIERO'), 'Supervisor financiero')
  assert.equal(nombreRol('OTRO'), 'OTRO')
  assert.equal(nombreRol(undefined), '—')
})

test('estados internos legibles', async () => {
  const { textoEstado } = await import('./etiquetas.js')
  assert.equal(textoEstado('ABIERTO'), 'Abierto')
  assert.equal(textoEstado('PENDIENTE_VERIFICACION'), 'Por verificar')
  assert.equal(textoEstado('EN_REVISION_MANUAL'), 'En revision manual')
  assert.equal(textoEstado(null), '—')
  assert.equal(textoEstado('toString'), 'Tostring')
})
