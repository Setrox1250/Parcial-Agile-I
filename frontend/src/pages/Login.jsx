import { useState } from 'react'
import { Navigate, useNavigate } from 'react-router-dom'
import { useAuth } from '../context/AuthContext'
import logo from '../assets/logo-prestamos.png'

// Siempre se entra por el resumen (Inicio, donde está la lista de cuotas),
// sin volver al último módulo visitado.
const DESTINO_TRAS_LOGIN = '/inicio'

export default function Login() {
  const { usuario, cargando, entrar } = useAuth()
  const navigate = useNavigate()

  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [claveVisible, setClaveVisible] = useState(false)
  const [error, setError] = useState(null)
  const [enviando, setEnviando] = useState(false)

  if (!cargando && usuario) {
    return <Navigate to={DESTINO_TRAS_LOGIN} replace />
  }

  const enviar = async (e) => {
    e.preventDefault()
    setError(null)
    setEnviando(true)
    try {
      await entrar(email.trim(), password)
      navigate(DESTINO_TRAS_LOGIN, { replace: true })
    } catch (err) {
      setError(err.message)
    } finally {
      setEnviando(false)
    }
  }

  return (
    <main className="acceso">
      <div className="acceso-portada">
        <span className="acceso-senal" aria-hidden="true" />
        <img className="acceso-mascota" src={logo} alt="" aria-hidden="true" />
        <div className="acceso-portada-interior">
          <div className="acceso-logotipo">
            <img src={logo} alt="" />
            <div>
              Préstamos Castillo
              <small>Operaciones multisucursal</small>
            </div>
          </div>

          <div>
            <h1 className="acceso-titular">
              <span>Cartera</span>
              <span className="acento">al día</span>
            </h1>
            <p className="acceso-bajada">
              Originación, desembolsos, cobranza y mora de cada sucursal, en un solo lugar.
            </p>
          </div>
        </div>
      </div>

      <section className="acceso-panel" aria-labelledby="acceso-titulo">
        <div className="acceso-contenido">
          <div className="acceso-intro">
            <h2 id="acceso-titulo">Inicia sesión</h2>
            <p>Accede con la cuenta que te dio tu administrador.</p>
          </div>

          <div>
            <form className="acceso-form" onSubmit={enviar} aria-busy={enviando}>
              <div>
                <label htmlFor="email">Correo electrónico</label>
                <div className="acceso-campo">
                  <input
                    id="email"
                    type="email"
                    autoComplete="username"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    required
                  />
                </div>
              </div>

              <div>
                <label htmlFor="password">Contraseña</label>
                <div className="acceso-campo">
                  <input
                    id="password"
                    type={claveVisible ? 'text' : 'password'}
                    autoComplete="current-password"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    required
                  />
                  <button
                    type="button"
                    className="acceso-ver"
                    aria-controls="password"
                    aria-label={claveVisible ? 'Ocultar contraseña' : 'Mostrar contraseña'}
                    onClick={() => setClaveVisible((v) => !v)}
                  >
                    {claveVisible ? 'Ocultar' : 'Ver'}
                  </button>
                </div>
              </div>

              <button type="submit" className="acceso-ingresar" disabled={enviando}>
                <span>{enviando ? 'Ingresando…' : 'Ingresar'}</span>
                <span aria-hidden="true">→</span>
              </button>

              {error && <p role="alert" className="acceso-error">{error}</p>}
            </form>

            <p className="acceso-ayuda">¿Problemas de acceso? Contacta a tu administrador.</p>
          </div>
        </div>
      </section>
    </main>
  )
}
