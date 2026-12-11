import test from 'node:test'
import assert from 'node:assert/strict'
import { fechaPeru, nombreArchivoComprobante, totalCuota } from './comprobante.js'

const comp = {
  codigo: 'R001-00000003',
  emitidoEn: '2026-12-11T00:30:19Z', // 10 de diciembre en Lima
  datos: { monto: 6, prestatario: { tipo: 'PERSONA_NATURAL', documento: '90000005', nombre: 'Carmen Soto Paredes' } },
}

test('dice qué comprobante es, de quién, cuánto y cuándo', () => {
  assert.equal(nombreArchivoComprobante(comp),
    'R001-00000003 - Carmen Soto Paredes - DNI 90000005 - 6.00 soles - 2026-12-10')
})

test('una empresa se identifica por RUC y sin caracteres que un archivo no admite', () => {
  const datos = { monto: '1250.5', prestatario: { tipo: 'EMPRESA', documento: '20999999991', nombre: 'A/B "Norte": S.A.C.' } }
  assert.equal(nombreArchivoComprobante({ ...comp, datos }),
    'R001-00000003 - A B Norte S.A.C. - RUC 20999999991 - 1250.50 soles - 2026-12-10')
})

test('con datos incompletos no escribe huecos', () => {
  assert.equal(nombreArchivoComprobante({ codigo: 'R001-00000009', datos: {} }), 'R001-00000009')
})

test('fechaPeru: fechas guardadas en el comprobante como día/mes/año', () => {
  assert.equal(fechaPeru('2026-12-01'), '01/12/2026')
  assert.equal(fechaPeru('2026-12-10 10:30'), '10/12/2026 10:30')
  assert.equal(fechaPeru(null), '—')
})

test('totalCuota: suma sin errores de coma flotante', () => {
  assert.equal(totalCuota({ mora: 0.1, interes: 0.2, capital: 0 }), 0.3)
  assert.equal(totalCuota({ interes: 2, capital: '3.50' }), 5.5)
})
