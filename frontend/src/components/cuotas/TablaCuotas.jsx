import { useState } from 'react'
import { soles } from '../../utils/dinero.js'
import { contarPorSemaforo, etiquetaDe, ETIQUETAS, filtrarPorSemaforo } from '../../utils/tablaCuotas.js'
import '../../pages/cartera/cartera.css'
import './cuotas.css'

function fecha(iso) {
  if (!iso) return '—'
  const [a, m, d] = iso.slice(0, 10).split('-')
  return `${d}/${m}/${a}`
}

// Tabla de cuotas por cobrar: leyenda con conteos que filtra al pulsar y una
// fila por cuota. "Cobrar" se oculta en las filas ya pagadas (NEGRO).
export default function TablaCuotas({ filas, cargando, error, truncado, onCobrar }) {
  const [filtro, setFiltro] = useState(null)

  const conteo = contarPorSemaforo(filas)
  const visibles = filtrarPorSemaforo(filas, filtro)
  const variasSucursales = new Set(filas.map((f) => f.sucursal)).size > 1

  return (
    <section className="cuotas-tabla" aria-label="Cuotas por cobrar">
      <h2>Cuotas por cobrar</h2>

      <ul className="cartera-leyenda" aria-label="Leyenda de colores">
        {Object.entries(ETIQUETAS).map(([clave, etiqueta]) => (
          <li key={clave}>
            <button
              type="button"
              className={`cartera-chip cartera-chip--${clave.toLowerCase()}${filtro === clave ? ' cartera-chip--activo' : ''}`}
              aria-pressed={filtro === clave}
              title={filtro === clave ? 'Quitar filtro' : `Ver solo: ${etiqueta}`}
              onClick={() => setFiltro(filtro === clave ? null : clave)}
            >
              {etiqueta}{!cargando ? ` · ${conteo[clave]}` : ''}
            </button>
          </li>
        ))}
      </ul>

      {error && <div className="aviso aviso-error" role="alert">{error}</div>}
      {truncado && (
        <div className="aviso" role="status">
          Hay más cuotas de las que se pueden mostrar: solo se ven las primeras filas.
        </div>
      )}

      <div className="tarjeta">
        {cargando ? (
          <p className="cargando">Cargando cuotas…</p>
        ) : filas.length === 0 ? (
          !error && <p className="cargando">No hay cuotas por cobrar este mes ni vencidas en tu sucursal.</p>
        ) : visibles.length === 0 ? (
          <p className="cargando">No hay cuotas con ese estado.</p>
        ) : (
          <div className="cobranza-tabla-envoltura">
            <table className="tabla cartera-tabla" aria-label="Cuotas por cobrar">
              <thead>
                <tr>
                  <th>Estado</th>
                  <th>Cliente</th>
                  <th>Vence</th>
                  <th>Cuota</th>
                  <th>Saldo</th>
                  <th>Mora</th>
                  <th>Total adeudado</th>
                  <th>Acciones</th>
                </tr>
              </thead>
              <tbody>
                {visibles.map((f) => {
                  const clave = f.semaforo ? f.semaforo.toLowerCase() : 'normal'
                  return (
                    <tr key={f.cuotaId} className={f.semaforo ? `cartera-fila--${clave}` : ''}>
                      <td>
                        <span className={`cartera-chip cartera-chip--${clave}`}>{etiquetaDe(f.semaforo)}</span>
                      </td>
                      <td>
                        {f.prestatario?.nombre ?? '—'}
                        <small className="cartera-detalle">{f.prestatario?.documento ?? '—'}</small>
                        {variasSucursales && <small className="cartera-detalle">{f.sucursal ?? '—'}</small>}
                      </td>
                      <td className="cartera-vence">
                        {fecha(f.vencimiento)}
                        {f.diasAtraso > 0 && <small className="cartera-detalle">{f.diasAtraso} d de atraso</small>}
                      </td>
                      <td>{f.numero}</td>
                      <td>{soles(f.saldo)}</td>
                      <td>{f.mora > 0 ? soles(f.mora) : '—'}</td>
                      <td><strong>{soles(f.totalAdeudado)}</strong></td>
                      <td className="cartera-acciones">
                        {f.semaforo !== 'NEGRO' && (
                          <button type="button" className="btn" onClick={() => onCobrar(f)}>
                            Cobrar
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
