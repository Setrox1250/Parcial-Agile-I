import { useCallback, useEffect, useState } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { listarCartera } from '../../services/cartera.js'
import { soles } from '../../utils/dinero.js'
import './cartera.css'

const SEMAFORO = {
  ROJO: 'Moroso',
  AMARILLO: 'Vence hoy',
  VERDE: 'Vence esta semana',
  NEGRO: 'Pagado',
}

function fecha(iso) {
  if (!iso) return '—'
  const [a, m, d] = iso.slice(0, 10).split('-')
  return `${d}/${m}/${a}`
}

// Cartera de la sucursal con semáforo: rojo moroso · amarillo vence hoy ·
// verde vence esta semana · negro pagado. Al buscar por DNI/RUC/nombre se ven
// también los pagados, los judiciales y los clientes de otras sucursales.
export default function CarteraPage() {
  const navegar = useNavigate()
  // `?q=` (desde el buscador de Inicio) abre la cartera con esa búsqueda aplicada.
  const [searchParams] = useSearchParams()
  const [texto, setTexto] = useState(() => (searchParams.get('q') ?? '').trim())
  const [consulta, setConsulta] = useState(() => (searchParams.get('q') ?? '').trim())
  const [datos, setDatos] = useState(null)
  const [error, setError] = useState(null)
  const [cargando, setCargando] = useState(true)
  const [filtro, setFiltro] = useState(null)

  const cargar = useCallback(async (q) => {
    setCargando(true)
    setError(null)
    const r = await listarCartera(q)
    if (r.ok) setDatos(r.data)
    else setError(r.error.message)
    setCargando(false)
  }, [])

  useEffect(() => {
    cargar(consulta)
  }, [cargar, consulta])

  // Búsqueda en vivo: al dejar de escribir (o con Enter) se consulta sola.
  useEffect(() => {
    const q = texto.trim()
    if (q === consulta) return undefined
    if (q.length > 0 && q.length < 3) return undefined
    const espera = setTimeout(() => setConsulta(q), 350)
    return () => clearTimeout(espera)
  }, [texto, consulta])

  function buscar(e) {
    e.preventDefault()
    setConsulta(texto.trim())
  }

  function limpiar() {
    setTexto('')
    setConsulta('')
  }

  const todas = datos?.prestamos ?? []
  const filas = filtro ? todas.filter((f) => f.semaforo === filtro) : todas
  const buscando = datos?.modo === 'BUSQUEDA'
  const conteo = (c) => todas.filter((f) => f.semaforo === c).length

  return (
    <section className="modulo-operativo cartera">
      <header className="modulo-cabecera">
        <div>
          <p className="modulo-eyebrow">OPERACIÓN DE CARTERA</p>
          <h1>Cartera de préstamos</h1>
          <p>
            {buscando
              ? 'Resultado de la búsqueda en todas las sucursales (incluye pagados y judiciales).'
              : 'Préstamos vigentes y morosos de tu sucursal. Los pagados, judiciales y de otras sucursales aparecen al buscarlos.'}
          </p>
        </div>
        <span className="modulo-contador">{filas.length} préstamos</span>
      </header>

      {datos?.fondos?.length > 0 && (
        <section className="cartera-fondos" aria-label="Fondo por sucursal">
          <h2>Fondo para prestar{datos.fondos.length > 1 ? ' por sucursal' : ''}</h2>
          <div className="cartera-fondos-grid">
            {datos.fondos.map((f) => {
              const usado = f.capitalAsignado > 0 ? Math.min(100, Math.max(0, ((f.capitalAsignado - f.disponible) / f.capitalAsignado) * 100)) : 100
              return (
                <article key={f.sucursalId} className={`tarjeta cartera-fondo${f.propia ? ' cartera-fondo--propia' : ''}`}>
                  <header>
                    <strong>{f.nombre}</strong>
                    {f.propia && <span className="cartera-fondo-tu">Tu sucursal</span>}
                  </header>
                  <span className="cartera-fondo-etiqueta">Disponible</span>
                  <strong className={f.disponible <= 0 ? 'cartera-fondo-valor cartera-fondo-valor--agotado' : 'cartera-fondo-valor'}>
                    {soles(f.disponible)}
                  </strong>
                  <div className="cartera-fondo-barra" role="img" aria-label={`${Math.round(usado)} % del fondo utilizado`}>
                    <span style={{ width: `${usado}%` }} />
                  </div>
                  <dl>
                    <div><dt>Asignado</dt><dd>{soles(f.capitalAsignado)}</dd></div>
                    <div><dt>Prestado</dt><dd>{soles(f.desembolsado)}</dd></div>
                    <div><dt>Reservado</dt><dd>{soles(f.reservado)}</dd></div>
                    <div><dt>Cobrado</dt><dd>{soles(f.cobrado)}</dd></div>
                  </dl>
                </article>
              )
            })}
          </div>
        </section>
      )}

      <form className="tarjeta cartera-busqueda" onSubmit={buscar} role="search">
        <label htmlFor="cartera-q">Buscar cliente</label>
        <input
          id="cartera-q"
          type="search"
          value={texto}
          onChange={(e) => setTexto(e.target.value)}
          placeholder="DNI (8 dígitos), RUC (11 dígitos) o nombre"
          maxLength={80}
          autoFocus
        />
        <button type="submit" className="btn">Buscar</button>
        {consulta && <button type="button" className="btn btn-secundario" onClick={limpiar}>Ver mi cartera</button>}
      </form>

      <ul className="cartera-leyenda" aria-label="Leyenda de colores">
        {Object.entries(SEMAFORO).map(([clave, etiqueta]) => (
          <li key={clave}>
            <button
              type="button"
              className={`cartera-chip cartera-chip--${clave.toLowerCase()}${filtro === clave ? ' cartera-chip--activo' : ''}`}
              aria-pressed={filtro === clave}
              title={filtro === clave ? 'Quitar filtro' : `Ver solo: ${etiqueta}`}
              onClick={() => setFiltro(filtro === clave ? null : clave)}
            >
              {etiqueta}{!cargando && datos ? ` · ${conteo(clave)}` : ''}
            </button>
          </li>
        ))}
      </ul>

      {error && <div className="aviso aviso-error">{error}</div>}

      <div className="tarjeta">
        {cargando ? (
          <p className="cargando">Cargando cartera…</p>
        ) : filas.length === 0 ? (
          <p className="cargando">{buscando ? 'No se encontraron préstamos para esa búsqueda.' : 'No hay préstamos vigentes ni morosos en tu sucursal.'}</p>
        ) : (
          <div className="cobranza-tabla-envoltura">
            <table className="tabla cartera-tabla">
              <thead>
                <tr>
                  <th>Estado</th>
                  <th>Cliente</th>
                  <th>Vence</th>
                  <th>Saldo</th>
                  <th>Mora</th>
                  <th>Total adeudado</th>
                  {buscando && <th>Sucursal</th>}
                  <th>Acciones</th>
                </tr>
              </thead>
              <tbody>
                {filas.map((f) => {
                  const clase = f.semaforo ? `cartera-fila--${f.semaforo.toLowerCase()}` : ''
                  const cobrable = f.estado === 'ACTIVO' && !f.otraSucursal && !f.judicial
                  return (
                    <tr key={f.id} className={clase}>
                      <td>
                        <span className={`cartera-chip cartera-chip--${(f.semaforo ?? 'normal').toLowerCase()}`}>
                          {f.judicial ? 'Judicial' : SEMAFORO[f.semaforo] ?? 'Vigente'}
                        </span>
                      </td>
                      <td>
                        {f.prestatario.nombre ?? '—'}
                        <small className="cartera-detalle">{f.prestatario.documento ?? '—'}</small>
                      </td>
                      <td className="cartera-vence">
                        {fecha(f.proximoVencimiento)}
                        {f.diasAtraso > 0 && <small className="cartera-detalle">{f.diasAtraso} d de atraso</small>}
                      </td>
                      <td>{soles(f.saldo)}</td>
                      <td>{f.mora > 0 ? soles(f.mora) : '—'}</td>
                      <td><strong>{soles(f.totalAdeudado)}</strong></td>
                      {buscando && <td>{f.sucursal ?? '—'}{f.otraSucursal ? ' (otra sucursal)' : ''}</td>}
                      <td className="cartera-acciones">
                        {cobrable && (
                          <button type="button" className="btn" onClick={() => navegar(`/cobranzas/registrar?prestamo=${f.id}`)}>
                            Cobrar
                          </button>
                        )}{' '}
                        {!f.otraSucursal && (
                          <button type="button" className="btn btn-secundario" onClick={() => navegar(`/contratos/${f.id}`)}>
                            Contrato
                          </button>
                        )}
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </section>
  )
}
