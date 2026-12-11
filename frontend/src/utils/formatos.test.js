import test from 'node:test'
import assert from 'node:assert/strict'
import { hoyLocal, soles } from './dinero.js'
import { esDniCompleto, normalizarDni } from './dni.js'
import { calcularDigitoVerificadorRuc, esRucPersonaNatural, esRucValido, normalizarRuc } from './ruc.js'

test('importes en soles con dos decimales', () => {
  assert.equal(soles(1234.5), 'S/ 1,234.50')
  assert.equal(soles('0'), 'S/ 0.00')
  assert.match(hoyLocal(), /^\d{4}-\d{2}-\d{2}$/)
})

test('DNI: solo 8 dígitos y conserva ceros a la izquierda', () => {
  assert.equal(normalizarDni(' 00-123456 78'), '00123456')
  assert.equal(normalizarDni(null), '')
  assert.equal(esDniCompleto('00123456'), true)
  assert.equal(esDniCompleto('1234567'), false)
})

test('RUC: dígito verificador de SUNAT', () => {
  assert.equal(normalizarRuc('20.131.312.955'), '20131312955')
  assert.equal(calcularDigitoVerificadorRuc('2013131295'), 5)
  assert.equal(esRucValido('20131312955'), true)
  assert.equal(esRucValido('20131312954'), false)
  assert.equal(esRucValido('2013131295'), false)
  assert.equal(esRucPersonaNatural('10123456789'), true)
  assert.equal(esRucPersonaNatural('20131312955'), false)
})
