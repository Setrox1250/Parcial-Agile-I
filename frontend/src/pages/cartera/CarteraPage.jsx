import { useCallback, useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { listarCartera } from '../../services/cartera.js'
import { useAuth } from '../../context/AuthContext.jsx'
import { soles } from '../../utils/dinero.js'
import './cartera.css'

const SEMAFORO = {
  ROJO: 'Moroso',
  AMARILLO: 'Vence hoy',
  VERDE: 'Vence esta semana',
  NEGRO: 'Pagado',
}

// Chips de color del listado vigente (el "Pagado" se ve con su propio chip).
const LEYENDA = ['ROJO', 'AMARILLO', 'VERDE']

function fecha(iso) {
  if (!iso) return '—'
  const [a, m, d] = iso.slice(0, 10).split('-')
  return `${d}/${m}/${a}`
}

// Cartera de la sucursal con semáforo: rojo moroso · amarillo vence hoy ·
// verde vence esta semana · negro pagado. ADMIN y supervisores eligen la
// sucursal del listado; la búsqueda por DNI/RUC/nombre sigue siendo global.
// El chip "Pagados" muestra los préstamos ya pagados de la sucursal elegida.
export default function CarteraPage() {
  const navegar = useNavigate()
  const { usuario } = useAuth()
  const [texto, setTexto] = useState('')
  const [consulta, setConsulta] = useState('')
  const [sucursal, setSucursal] = useState('todas')
  const [sucursalInicializada, setSucursalInicializada] = useState(false)
  const [pagados, setPagados] = useState(false)
  const [datos, setDatos] = useState(null)
  const [error, setError] = useState(null)
  const [cargando, setCargando] = useState(true)
  const [filtro, setFiltro] = useState(null)

  // Supervisores parten en su propia sede; ADMIN en "Todas".
  useEffect(() => {
    if (sucursalInicializada || !usuario) return
    if (usuario.rol !== 'ADMIN' && usuario.sucursal_id) setSucursal(usuario.sucursal_id)
    setSucursalInicializada(true)
  }, [usuario, sucursalInicializada])

  const cargar = useCallback(async (q, suc, pag) => {
    setCargando(true)
    setError(null)
    const r = await listarCartera({ q, sucursal: suc, pagados: pag })
    if (r.ok) setDatos(r.data)
    else setError(r.error.message)
    setCargando(false)
  }, [])

  useEffect(() => {
    cargar(consulta, sucursal, pagados)
  }, [cargar, consulta, sucursal, pagados])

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

  function cambiarSucursal(e) {
    setSucursal(e.target.value)
    setFiltro(null)
  }

  function alternarPagados() {
    setPagados((valor) => !valor)
    setFiltro(null)
  }

  const todas = datos?.prestamos ?? []
  const filas = filtro ? todas.filter((f) => f.semaforo === filtro) : todas
  const buscando = datos?.modo === 'BUSQUEDA'
  const enBusqueda = consulta.length > 0
  const conteo = (c) => todas.filter((f) => f.semaforo === c).length
  const nombreSucursal = sucursal === 'todas'
    ? 'todas las sucursales'
    : (datos?.sucursales?.find((s) => s.id === sucursal)?.nombre ?? 'la sucursal elegida')

  const descripcion = buscando
    ? 'Resultado de la búsqueda en todas las sucursales (incluye pagados y judiciales).'
    : pagados
      ? `Préstamos pagados de ${nombreSucursal}.`
      : `Préstamos vigentes del mes en ${nombreSucursal} y morosos. Los pagados aparecen en el chip «Ver pagados»; los judiciales y de otras sucursales, al buscarlos.`

  return (
    <section className="modulo-operativo cartera">
      <header className="modulo-cabecera">
        <div>
          <p className="modulo-eyebrow">OPERACIÓN DE CARTERA</p>
          <h1>Cartera de préstamos</h1>
          <p>{descripcion}</p>
        </div>
        <span className="modulo-contador">{filas.length} préstamos</span>
      </header>

      <div className="tarjeta cartera-busqueda">
        <label htmlFor="cartera-sucursal">Sucursal</label>
        <select
          id="cartera-sucursal"
          value={sucursal}
          onChange={cambiarSucursal}
          disabled={enBusqueda}
        >
          <option value="todas">Todas las sucursales</option>
          {(datos?.sucursales ?? []).map((s) => (
            <option key={s.id} value={s.id}>{s.nombre} ({s.codigo})</option>
          ))}
        </select>
        {enBusqueda
          ? <small>La búsqueda es global; el filtro de sucursal aplica al listado.</small>
          : <small>Elige la sucursal que quieres ver en el listado.</small>}
      </div>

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
        {!pagados && LEYENDA.map((clave) => (
          <li key={clave}>
            <button
              type="button"
              className={`cartera-chip cartera-chip--${clave.toLowerCase()}${filtro === clave ? ' cartera-chip--activo' : ''}`}
              aria-pressed={filtro === clave}
              title={filtro === clave ? 'Quitar filtro' : `Ver solo: ${SEMAFORO[clave]}`}
              onClick={() => setFiltro(filtro === clave ? null : clave)}
            >
              {SEMAFORO[clave]}{!cargando && datos ? ` · ${conteo(clave)}` : ''}
            </button>
          </li>
        ))}
        <li>
          <button
            type="button"
            className={`cartera-chip cartera-chip--negro${pagados ? ' cartera-chip--activo' : ''}`}
            aria-pressed={pagados}
            disabled={enBusqueda}
            title={pagados ? 'Volver al listado vigente' : 'Ver los préstamos pagados de la sucursal'}
            onClick={alternarPagados}
          >
            {pagados ? `Pagados · ${todas.length}` : 'Ver pagados'}
          </button>
        </li>
      </ul>

      {error && <div className="aviso aviso-error">{error}</div>}

      <div className="tarjeta">
        {cargando ? (
          <p className="cargando">Cargando cartera…</p>
        ) : filas.length === 0 ? (
          <p className="cargando">
            {buscando
              ? 'No se encontraron préstamos para esa búsqueda.'
              : pagados
                ? 'No hay préstamos pagados en la sucursal elegida.'
                : 'No hay préstamos vigentes este mes ni morosos en la sucursal elegida.'}
          </p>
        ) : (
          <div className="cobranza-tabla-envoltura">
            <table className="tabla cartera-tabla">
              <thead>
                <tr>
                  <th>Estado</th>
                  <th>Cliente</th>
                  <th>Documento</th>
                  <th>Vence</th>
                  <th>Atraso</th>
                  <th>Saldo</th>
                  <th>Mora</th>
                  <th>Total adeudado</th>
                  <th>Sucursal</th>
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
                      <td>{f.prestatario.nombre ?? '—'}</td>
                      <td>{f.prestatario.documento ?? '—'}</td>
                      <td>{fecha(f.proximoVencimiento)}</td>
                      <td>{f.diasAtraso > 0 ? `${f.diasAtraso} d` : '—'}</td>
                      <td>{soles(f.saldo)}</td>
                      <td>{f.mora > 0 ? soles(f.mora) : '—'}</td>
                      <td><strong>{soles(f.totalAdeudado)}</strong></td>
                      <td>{f.sucursal ?? '—'}{f.otraSucursal ? ' (otra sucursal)' : ''}</td>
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
