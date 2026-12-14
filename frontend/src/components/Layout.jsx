import { listarCobranza } from '../services/pagos.js'
import { useEffect, useState } from 'react'
import { NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom'
import { useAuth } from '../context/AuthContext'
import { llamarFuncion } from '../services/supabase.js'
import logo from '../assets/logo-prestamos.png'

// Iconos de trazo (24x24). Se dibujan en línea para no depender de librerías.
const ICONOS = {
  '/inicio': 'M3 11.5 12 4l9 7.5M5 10v10h14V10M10 20v-6h4v6',
  '/caja': 'M3 9h18v10a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V9Zm3 0V5h12v4M9 14h6',
  '/reposiciones': 'M4 8h13l-3-3M20 16H7l3 3',
  '/identidad': 'M12 8v8M8 12h8M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18Z',
  '/empresa': 'M4 21V5l8-2v18M12 8h8v13M4 21h16M8 8h1M8 12h1M8 16h1M16 12h1M16 16h1',
  '/consulta': 'M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7Z',
  '/desembolsos': 'M7 17 17 7M9 7h8v8',
  '/cobranzas': 'M3 7h16a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7Zm0 0V6a2 2 0 0 1 2-2h12M16 14h2',
  '/mora': 'M12 4 2.5 20h19L12 4Zm0 6v5m0 3h.01',
  '/auditoria': 'M12 3 4 6v6c0 4.5 3.2 8 8 9 4.8-1 8-4.5 8-9V6l-8-3Zm-3 9 2 2 4-4',
  '/usuarios': 'M16 19v-1a4 4 0 0 0-4-4H7a4 4 0 0 0-4 4v1M9.5 10a3 3 0 1 0 0-6 3 3 0 0 0 0 6ZM21 19v-1a4 4 0 0 0-3-3.9M15 4.2a3 3 0 0 1 0 5.6',
  buscar: 'M11 18a7 7 0 1 0 0-14 7 7 0 0 0 0 14Zm9 3-4.5-4.5',
  salir: 'M15 4h3a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2h-3M10 16l-4-4 4-4M6 12h10',
  menu: 'M4 6h16M4 12h16M4 18h16',
  cerrar: 'M6 6l12 12M18 6 6 18',
}

function Icono({ nombre }) {
  return (
    <svg className="icono" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d={ICONOS[nombre] ?? ICONOS['/inicio']} />
    </svg>
  )
}

// Menú por rol: solo secciones realmente implementadas (1.8.1).
const MENU = {
  ADMIN: [
    { etiqueta: 'Inicio', items: [{ a: '/inicio', texto: 'Resumen' }] },
    {
      etiqueta: 'Originación',
      items: [
        { a: '/identidad', texto: 'Nuevo crédito' },
        { a: '/empresa', texto: 'Empresa' },
        { a: '/consulta', texto: 'Expedientes' },
      ],
    },
    {
      etiqueta: 'Cartera',
      items: [
        { a: '/desembolsos', texto: 'Desembolsos' },
        { a: '/cobranzas', texto: 'Cobranza' },
        { a: '/mora', texto: 'Mora' },
      ],
    },
    {
      etiqueta: 'Control',
      items: [
        { a: '/reposiciones', texto: 'Reposiciones' },
        { a: '/auditoria', texto: 'Auditoría' },
        { a: '/usuarios', texto: 'Usuarios' },
        { a: '/configuracion', texto: 'Configuración' },
      ],
    },
  ],
  SUPERVISOR_FINANCIERO: [
    { etiqueta: 'Inicio', items: [{ a: '/inicio', texto: 'Resumen' }] },
    {
      etiqueta: 'Originación',
      items: [
        { a: '/identidad', texto: 'Nuevo crédito' },
        { a: '/empresa', texto: 'Empresa' },
        { a: '/consulta', texto: 'Expedientes' },
      ],
    },
    {
      etiqueta: 'Cartera',
      items: [
        { a: '/caja', texto: 'Mi caja' },
        { a: '/reposiciones', texto: 'Reposiciones' },
        { a: '/desembolsos', texto: 'Desembolsos' },
        { a: '/cobranzas', texto: 'Cobranza' },
        { a: '/mora', texto: 'Mora' },
      ],
    },
  ],
}

const ROL = { ADMIN: 'Administrador', SUPERVISOR_FINANCIERO: 'Supervisor financiero' }

export default function Layout() {
  const { usuario, salir } = useAuth()
  const navigate = useNavigate()
  const location = useLocation()
  const [avisos, setAvisos] = useState(0)
  // Transferencias y Yape que esperan verificación: insignia en «Cobranza».
  const [porVerificar, setPorVerificar] = useState(0)
  // Búsqueda global: abre el directorio de Consulta con el mismo filtro.
  const [busquedaGlobal, setBusquedaGlobal] = useState('')
  const [busquedaCorta, setBusquedaCorta] = useState(false)
  const [menuAbierto, setMenuAbierto] = useState(false)

  useEffect(() => {
    let vigente = true
    async function actualizarAvisos() {
      try {
        const res = await llamarFuncion('reposicion', { path: '/notificaciones' })
        if (vigente) setAvisos(res.noLeidos ?? 0)
      } catch { if (vigente) setAvisos(0) }
    }
    actualizarAvisos()
    const intervalo = window.setInterval(actualizarAvisos, 30000)
    window.addEventListener('reposiciones-actualizadas', actualizarAvisos)
    return () => { vigente = false; window.clearInterval(intervalo); window.removeEventListener('reposiciones-actualizadas', actualizarAvisos) }
  }, [usuario.auth_user_id, location.pathname])

  useEffect(() => {
    let vigente = true
    async function contarPendientes() {
      const res = await listarCobranza()
      if (vigente) setPorVerificar(res.ok ? res.data.pendientes?.length ?? 0 : 0)
    }
    contarPendientes()
    const intervalo = window.setInterval(contarPendientes, 60000)
    window.addEventListener('pagos-actualizados', contarPendientes)
    return () => { vigente = false; window.clearInterval(intervalo); window.removeEventListener('pagos-actualizados', contarPendientes) }
  }, [usuario.auth_user_id])

  const cerrarSesion = async () => {
    await salir()
    navigate('/login', { replace: true })
  }

  const buscarGlobal = (evento) => {
    evento.preventDefault()
    const termino = busquedaGlobal.trim()
    setBusquedaCorta(termino.length > 0 && termino.length < 3)
    if (termino.length >= 3) {
      // Inicio busca cuotas de todas las sucursales (R1, R4.1); Consulta solo ve la propia.
      navigate(`/inicio?q=${encodeURIComponent(termino)}`)
      setBusquedaGlobal('')
    }
  }

  const inicial = usuario.nombre_visible?.trim()?.[0]?.toUpperCase() ?? 'U'

  return (
    <div className="app-shell">
      <a className="salto-contenido" href="#contenido">Ir al contenido</a>

      <aside className="lateral" data-abierto={menuAbierto}>
        <div className="lateral-marca">
          <img className="lateral-marca-logo" src={logo} alt="" />
          <div>
            <strong>Préstamos Castillo</strong>
            <small>Operaciones multisucursal</small>
          </div>
          <button type="button" className="lateral-cerrar" aria-label="Cerrar menú" onClick={() => setMenuAbierto(false)}>
            <Icono nombre="cerrar" />
          </button>
        </div>

        <nav className="lateral-nav" aria-label="Navegación principal">
          {(MENU[usuario.rol] ?? []).map((grupo) => (
            <div className="lateral-grupo" key={grupo.etiqueta}>
              <span className="lateral-grupo-etiqueta">{grupo.etiqueta}</span>
              {grupo.items.map((item) => (
                <NavLink key={item.a} to={item.a} onClick={() => setMenuAbierto(false)}>
                  <Icono nombre={item.a} />
                  <span>{item.texto}</span>
                  {item.a === '/cobranzas' && porVerificar > 0 && (
                    <span className="lateral-avisos" aria-label={`${porVerificar} pagos por verificar`}>{porVerificar}</span>
                  )}
                  {item.a === '/reposiciones' && avisos > 0 && (
                    <span className="lateral-avisos" aria-label={`${avisos} avisos sin leer`}>{avisos}</span>
                  )}
                </NavLink>
              ))}
            </div>
          ))}
        </nav>

        <div className="lateral-perfil">
          <span className="lateral-avatar" aria-hidden="true">{inicial}</span>
          <div className="lateral-perfil-datos">
            <strong>{usuario.nombre_visible}</strong>
            <span>{ROL[usuario.rol] ?? usuario.rol}</span>
          </div>
          <button type="button" className="lateral-salir" onClick={cerrarSesion} aria-label="Cerrar sesión" title="Cerrar sesión">
            <Icono nombre="salir" />
          </button>
        </div>
      </aside>

      {menuAbierto && <button type="button" className="lateral-fondo" aria-label="Cerrar menú" onClick={() => setMenuAbierto(false)} />}

      <div className="principal">
        <header className="barra-superior">
          <button type="button" className="barra-menu" aria-label="Abrir menú" onClick={() => setMenuAbierto(true)}>
            <Icono nombre="menu" />
          </button>
          <form className="buscador-global" onSubmit={buscarGlobal} noValidate role="search">
            <Icono nombre="buscar" />
            <input
              type="search"
              aria-label="Buscar clientes por nombre, DNI o RUC"
              autoComplete="off"
              placeholder="Buscar cliente por nombre, DNI o RUC…"
              value={busquedaGlobal}
              onChange={(e) => { setBusquedaGlobal(e.target.value); setBusquedaCorta(false) }}
              aria-invalid={busquedaCorta}
            />
            {busquedaCorta && <small className="busqueda-global-ayuda" role="alert">Escriba al menos 3 caracteres.</small>}
          </form>
          <div className="barra-sucursal">
            <span>Sucursal</span>
            <strong>{usuario.sucursal_nombre ?? 'Global'}</strong>
          </div>
        </header>

        <main className="contenido" id="contenido">
          <Outlet />
        </main>
      </div>
    </div>
  )
}
