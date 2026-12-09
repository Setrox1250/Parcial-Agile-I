import { useCallback, useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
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
  const [texto, setTexto] = useState('')
  const [consulta, setConsulta] = useState('')
  const [datos, setDatos] = useState(null)
  const [error, setError] = useState(null)
  const [cargando, setCargando] = useState(true)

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

  function buscar(e) {
    e.preventDefault()
    setConsulta(texto.trim())
  }

  function limpiar() {
    setTexto('')
    setConsulta('')
  }

  const filas = datos?.prestamos ?? []
  const buscando = datos?.modo === 'BUSQUEDA'
  const conteo = (c) => filas.filter((f) => f.semaforo === c).length

  return (
    <section className="modulo-operativo cartera">
      <header className="modulo-cabecera">
        <div>
          <p className="modulo-eyebrow">OPERACIÓN DE CARTERA</p>
          <h1>Cartera de préstamos</h1>
          <p>
            {buscando
              ? 'Resultado de la búsqueda en todas las sucursales (incluye pagados y judiciales).'
              : 'Préstamos vigentes del mes en tu sucursal y morosos. Los pagados, judiciales y de otras sucursales aparecen al buscarlos.'}
          </p>
        </div>
        <span className="modulo-contador">{filas.length} préstamos</span>
      </header>

      <form className="tarjeta cartera-busqueda" onSubmit={buscar} role="search">
        <label htmlFor="cartera-q">Buscar cliente</label>
        <input
          id="cartera-q"
          type="search"
          value={texto}
          onChange={(e) => setTexto(e.target.value)}
          placeholder="DNI (8 dígitos), RUC (11 dígitos) o nombre"
          maxLength={80}
        />
        <button type="submit" className="btn">Buscar</button>
        {consulta && <button type="button" className="btn btn-secundario" onClick={limpiar}>Ver mi cartera</button>}
      </form>

      <ul className="cartera-leyenda" aria-label="Leyenda de colores">
        {Object.entries(SEMAFORO).map(([clave, etiqueta]) => (
          <li key={clave} className={`cartera-chip cartera-chip--${clave.toLowerCase()}`}>
            {etiqueta}{!cargando && datos ? ` · ${conteo(clave)}` : ''}
          </li>
        ))}
      </ul>

      {error && <div className="aviso aviso-error">{error}</div>}

      <div className="tarjeta">
        {cargando ? (
          <p className="cargando">Cargando cartera…</p>
        ) : filas.length === 0 ? (
          <p className="cargando">{buscando ? 'No se encontraron préstamos para esa búsqueda.' : 'No hay préstamos vigentes este mes ni morosos en tu sucursal.'}</p>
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
