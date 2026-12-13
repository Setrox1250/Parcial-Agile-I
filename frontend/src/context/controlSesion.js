// Supabase vuelve a emitir SIGNED_IN al recuperar una pestaña visible.
// Solo la entrada inicial o un cambio de cuenta deben ocultar la pantalla.
export function crearControlSesion(leerPerfil, publicar) {
  let cuenta = null
  let solicitud = 0
  let pendiente = false

  function invalidar() {
    solicitud++
    cuenta = null
    pendiente = false
  }

  async function recargar() {
    if (!cuenta || pendiente) return
    const turno = ++solicitud
    pendiente = true
    try {
      const { usuario } = await leerPerfil()
      if (turno !== solicitud) return
      if (usuario?.auth_user_id !== cuenta) {
        publicar({ usuario: null, cargando: false, errorSesion: 'La sesión cambió.' })
        return
      }
      publicar({ usuario, cargando: false, errorSesion: null })
    } catch (error) {
      if (turno !== solicitud) return
      // Un corte de red durante la revalidación no debe borrar un borrador.
      const temporal = !error.status || error.status >= 500 || error.status === 429
      publicar((previo) => ({
        usuario: temporal ? previo.usuario : null,
        cargando: false,
        errorSesion: error.message,
      }))
    } finally {
      if (turno === solicitud) pendiente = false
    }
  }

  function notificar(evento, sesion) {
    if (evento !== 'INITIAL_SESSION' && evento !== 'SIGNED_IN' && evento !== 'SIGNED_OUT') return
    const id = sesion?.user?.id
    if (evento === 'SIGNED_OUT' || !id) {
      invalidar()
      publicar({ usuario: null, cargando: false, errorSesion: null })
      return
    }
    if (id !== cuenta) {
      invalidar()
      cuenta = id
      publicar({ usuario: null, cargando: true, errorSesion: null })
    }
    // El callback de autenticación debe terminar sin esperar otra llamada a Auth.
    void recargar()
  }

  return { notificar, recargar, invalidar }
}
