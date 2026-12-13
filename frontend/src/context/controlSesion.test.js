import test from 'node:test'
import assert from 'node:assert/strict'
import { crearControlSesion } from './controlSesion.js'

function preparar() {
  const consultas = []
  const cambios = []
  const control = crearControlSesion(
    () => {
      const consulta = Promise.withResolvers()
      consultas.push(consulta)
      return consulta.promise
    },
    (cambio) => cambios.push(typeof cambio === 'function' ? cambio(cambios.at(-1)) : cambio),
  )
  return { control, consultas, cambios }
}

const sesion = { user: { id: 'a' } }
const usuario = { auth_user_id: 'a', rol: 'ADMIN' }

test('al volver a la pestaña se revalida el perfil sin desmontar el formulario', async () => {
  const { control, consultas, cambios } = preparar()
  control.notificar('INITIAL_SESSION', sesion)
  control.notificar('SIGNED_IN', sesion)
  assert.equal(consultas.length, 1)
  assert.equal(cambios[0].cargando, true)
  consultas[0].resolve({ usuario })
  await Promise.resolve()
  control.notificar('SIGNED_IN', sesion)
  assert.equal(cambios.length, 2)
  assert.equal(cambios.at(-1).usuario, usuario)
  consultas[1].resolve({ usuario: { ...usuario, nombre_visible: 'Actualizado' } })
  await Promise.resolve()
  assert.equal(cambios.at(-1).usuario.nombre_visible, 'Actualizado')
  assert.ok(cambios.slice(1).every((c) => !c.cargando && c.usuario))
})

test('un fallo transitorio conserva el perfil, un rechazo de acceso lo retira', async () => {
  const { control, consultas, cambios } = preparar()
  control.notificar('SIGNED_IN', sesion)
  consultas[0].resolve({ usuario })
  await Promise.resolve()
  for (const status of [503, 403]) {
    control.notificar('SIGNED_IN', sesion)
    consultas.at(-1).reject({ status, message: 'error' })
    await Promise.resolve()
    assert.equal(cambios.at(-1).usuario, status === 503 ? usuario : null)
  }
})

test('al cambiar de cuenta o salir se ignoran las respuestas anteriores', async () => {
  const { control, consultas, cambios } = preparar()
  control.notificar('INITIAL_SESSION', null)
  assert.equal(cambios.at(-1).cargando, false)
  control.notificar('SIGNED_IN', sesion)
  consultas[0].resolve({ usuario })
  await Promise.resolve()
  control.notificar('SIGNED_IN', sesion)
  control.notificar('SIGNED_IN', { user: { id: 'b' } })
  consultas[1].resolve({ usuario })
  await Promise.resolve()
  assert.equal(cambios.at(-1).usuario, null)
  assert.equal(cambios.at(-1).cargando, true)
  control.notificar('SIGNED_OUT', null)
  consultas[2].resolve({ usuario: { auth_user_id: 'b' } })
  await Promise.resolve()
  assert.deepEqual(cambios.at(-1), { usuario: null, cargando: false, errorSesion: null })
})
