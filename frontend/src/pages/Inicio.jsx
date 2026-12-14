import { useState } from 'react'
import { useAuth } from '../context/AuthContext'
import { Link, useSearchParams } from 'react-router-dom'
import CuotasPorCobrar from '../components/cuotas/CuotasPorCobrar.jsx'
import FondosSucursal from '../components/cuotas/FondosSucursal.jsx'
import { nombreRol } from '../utils/etiquetas.js'

const MIN_BUSQUEDA = 3

export default function Inicio() {
  const { usuario } = useAuth()
  const puedeGestionarCartera = ['ADMIN', 'SUPERVISOR_FINANCIERO'].includes(usuario.rol)
  const [params, setParams] = useSearchParams()
  const qUrl = params.get('q') ?? ''
  const [busqueda, setBusqueda] = useState(qUrl)
  // La caja sigue a la URL (Volver a mis cuotas, botón Atrás): ajuste durante el render.
  const [qPrevia, setQPrevia] = useState(qUrl)
  if (qUrl !== qPrevia) {
    setQPrevia(qUrl)
    setBusqueda(qUrl)
  }
  const [ayuda, setAyuda] = useState(false)
  // Sube al buscar otra vez el mismo texto: la URL no cambia, pero los resultados se piden de nuevo.
  const [recarga, setRecarga] = useState(0)

  function buscar(e) {
    e.preventDefault()
    const q = busqueda.trim()
    if (q.length < MIN_BUSQUEDA) {
      setAyuda(true)
      return
    }
    setAyuda(false)
    if (q === qUrl.trim()) {
      setRecarga((n) => n + 1)
      return
    }
    const siguiente = new URLSearchParams(params)
    siguiente.set('q', q)
    setParams(siguiente)
  }

  return (
    <section className="inicio">
      <div className="inicio-cabecera">
        <div>
          <p className="inicio-eyebrow">RESUMEN</p>
          <h1>Buenos días, {usuario.nombre_visible}</h1>
          <p className="inicio-descripcion">
            Cuotas vencidas y las que vencen este mes: cobra desde la tabla o busca a un cliente.
          </p>
        </div>
        <div className="inicio-saludo" aria-hidden="true">{usuario.nombre_visible?.trim()?.[0]?.toUpperCase() ?? 'P'}</div>
      </div>

      {puedeGestionarCartera && (
        <>
          <FondosSucursal />

          <form className="inicio-busqueda" onSubmit={buscar} role="search">
            <label htmlFor="inicio-q">Buscar cliente por DNI, RUC o nombre</label>
            <input
              id="inicio-q"
              type="search"
              value={busqueda}
              onChange={(e) => { setBusqueda(e.target.value); setAyuda(false) }}
              placeholder="DNI (8 dígitos), RUC (11 dígitos) o nombre"
              maxLength={80}
            />
            <button type="submit" className="btn">Buscar</button>
            {ayuda && <p className="inicio-busqueda-ayuda" role="alert">Escriba al menos 3 caracteres.</p>}
          </form>

          <CuotasPorCobrar recarga={recarga} />
        </>
      )}

      <section className="inicio-acciones" aria-labelledby="inicio-acciones-titulo">
        <div className="inicio-seccion-cabecera">
          <div>
            <p className="inicio-eyebrow">ACCIONES RÁPIDAS</p>
            <h2 id="inicio-acciones-titulo">¿Qué necesitas gestionar?</h2>
          </div>
          <p>Inicia una operación o retoma un expediente existente.</p>
        </div>
        <div className="inicio-acciones-grid">
          <Link className="inicio-accion inicio-accion--primaria" to="/identidad">
            <span className="inicio-accion-icono" aria-hidden="true">+</span>
            <span><strong>Nuevo crédito</strong><small>Persona natural con DNI</small></span>
            <b aria-hidden="true">→</b>
          </Link>
          <Link className="inicio-accion" to="/empresa">
            <span className="inicio-accion-icono" aria-hidden="true">▦</span>
            <span><strong>Crédito empresa</strong><small>RUC y representación legal</small></span>
            <b aria-hidden="true">→</b>
          </Link>
          <Link className="inicio-accion" to="/consulta">
            <span className="inicio-accion-icono" aria-hidden="true">◫</span>
            <span><strong>Buscar expediente</strong><small>Cliente, crédito, pagos y cupo</small></span>
            <b aria-hidden="true">→</b>
          </Link>
          {puedeGestionarCartera && (
            <Link className="inicio-accion" to="/desembolsos">
              <span className="inicio-accion-icono" aria-hidden="true">↗</span>
              <span><strong>Historial de desembolsos</strong><small>Últimas entregas registradas</small></span>
              <b aria-hidden="true">→</b>
            </Link>
          )}
        </div>
      </section>

      <div className="inicio-resumen" aria-label="Resumen de tu cuenta">
        <article className="inicio-resumen-card">
          <span className="inicio-icono" aria-hidden="true">⌂</span>
          <div><p>Tu rol</p><strong>{nombreRol(usuario.rol)}</strong></div>
        </article>
        <article className="inicio-resumen-card">
          <span className="inicio-icono" aria-hidden="true">⌖</span>
          <div><p>Sucursal</p><strong>{usuario.sucursal_nombre ?? 'Global'}</strong></div>
        </article>
        <article className="inicio-resumen-card">
          <span className="inicio-icono inicio-icono--estado" aria-hidden="true">✓</span>
          <div><p>Estado de cuenta</p><strong>{usuario.activo ? 'Activo' : 'Inactivo'}</strong></div>
        </article>
      </div>

      <div className="inicio-info">
        <span className="inicio-info-icono" aria-hidden="true">i</span>
        <p>Tu acceso determina el ámbito operativo de las consultas y acciones disponibles.</p>
      </div>
    </section>
  )
}
