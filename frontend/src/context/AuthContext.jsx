import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react'
import { supabase, llamarFuncion } from '../services/supabase'
import { crearControlSesion } from './controlSesion.js'

const AuthContext = createContext(null)

// La sesión viene de Supabase Auth; el rol y la sucursal desde quien-soy.
export function AuthProvider({ children }) {
  const [sesion, setSesion] = useState({ usuario: null, cargando: true, errorSesion: null })
  const control = useMemo(() => crearControlSesion(() => llamarFuncion('quien-soy'), setSesion), [])

  useEffect(() => {
    // INITIAL_SESSION entrega también la sesión recuperada al abrir la aplicación.
    const { data } = supabase.auth.onAuthStateChange(control.notificar)
    return () => {
      data.subscription.unsubscribe()
      control.invalidar()
    }
  }, [control])

  const entrar = useCallback(async (email, password) => {
    const { error } = await supabase.auth.signInWithPassword({ email, password })
    if (error) throw new Error('Credenciales inválidas')
  }, [])

  const salir = useCallback(async () => {
    const { error } = await supabase.auth.signOut()
    if (error) throw error
  }, [])

  const valor = useMemo(
    () => ({ ...sesion, entrar, salir, recargarPerfil: control.recargar }),
    [sesion, entrar, salir, control],
  )

  return <AuthContext.Provider value={valor}>{children}</AuthContext.Provider>
}

export function useAuth() {
  return useContext(AuthContext)
}
