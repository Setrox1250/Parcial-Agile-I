import { useState } from 'react'
import { soles } from '../../utils/dinero.js'
import {
  contarPorSemaforo,
  etiquetaDe,
  ETIQUETAS,
  etiquetasVisibles,
  textoVerificacion,
  filtrarPorSemaforo,
  puedeCobrar,
  numeroDeCuota,
  esAbonoParcial,
  textoPagado,
  totalesDe,
} from '../../utils/tablaCuotas.js'
import '../../pages/cartera/cartera.css'
import './cuotas.css'

function fecha(iso) {
  if (!iso) return '—'
  const [a, m, d] = iso.slice(0, 10).split('-')
  return `${d}/${m}/${a}`
}

// Tabla de cuotas por cobrar: leyenda con conteos que filtra al pulsar y una
// fila por cuota. "Cobrar" se oculta en las filas ya pagadas (NEGRO).
// modo 'resultados': búsqueda por cliente; "Cobrar" solo en filas cobrables,
// con las etiquetas del préstamo y sin leyenda si no hay filas coloreadas.
export default function TablaCuotas({ filas, cargando, error, truncado, onCobrar, modo = 'cuotas' }) {
  const [filtro, setFiltro] = useState(null)
  const resultados = modo === 'resultados'

  const conteo = contarPorSemaforo(filas)
  const hayColor = conteo.ROJO + conteo.AMARILLO + conteo.VERDE > 0
  const verLeyenda = !resultados || hayColor
  const visibles = filtrarPorSemaforo(filas, verLeyenda ? filtro : null)
  const totales = totalesDe(visibles)
  const mostrarSucursal = resultados || new Set(filas.map((f) => f.sucursal)).size > 1

  return (
    <section className="cuotas-tabla" aria-label={resultados ? 'Resultados de la búsqueda' : 'Cuotas por cobrar'}>
      {!resultados && <h2>Cuotas por cobrar</h2>}

      {verLeyenda && (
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
      )}

      {!cargando && visibles.length > 0 && (
        <p className="cuotas-totales" role="status" aria-label="Totales de la tabla">
          <span><strong>{totales.cuotas}</strong> {totales.cuotas === 1 ? 'cuota con deuda' : 'cuotas con deuda'}</span>
          <span>Saldo <strong>{soles(totales.saldo)}</strong></span>
          <span>Mora <strong>{soles(totales.mora)}</strong></span>
          <span>Total adeudado <strong>{soles(totales.adeudado)}</strong></span>
        </p>
      )}

      {error && <div className="aviso aviso-error" role="alert">{error}</div>}
      {truncado && (
        <div className="aviso" role="status">
          {resultados
            ? 'Hay más resultados; afine la búsqueda (DNI, RUC o nombre completo).'
            : 'Hay más cuotas de las que se pueden mostrar: solo se ven las primeras filas.'}
        </div>
      )}

      <div className="tarjeta">
        {cargando ? (
          <p className="cargando">Cargando cuotas…</p>
        ) : filas.length === 0 ? (
          !error && (
            <p className="cargando">
              {resultados
                ? 'No se encontraron cuotas para esta búsqueda.'
                : 'No hay cuotas por cobrar este mes ni vencidas.'}
            </p>
          )
        ) : visibles.length === 0 ? (
          <p className="cargando">No hay cuotas con ese estado.</p>
        ) : (
          <div className="cobranza-tabla-envoltura cuotas-scroll">
            <table className="tabla cartera-tabla" aria-label={resultados ? 'Resultados de la búsqueda' : 'Cuotas por cobrar'}>
              <thead>
                <tr>
                  <th>Estado</th>
                  <th>Cliente</th>
                  {mostrarSucursal && <th>Sucursal</th>}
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
                        {resultados && etiquetasVisibles(f).map((texto) => (
                          <span key={texto} className="cuotas-etiqueta">{texto}</span>
                        ))}
                        {!resultados && f.otraSucursal && (
                          <span className="cuotas-etiqueta">Otra sucursal</span>
                        )}
                        {esAbonoParcial(f) && (
                          <span className="cuotas-etiqueta cuotas-etiqueta--parcial">Abono parcial</span>
                        )}
                        {textoVerificacion(f.verificacion) && (
                          <span
                            className="cuotas-etiqueta cuotas-etiqueta--verificacion"
                            title="Aún no baja la deuda: se descuenta cuando un responsable confirma el abono."
                          >
                            {textoVerificacion(f.verificacion)}
                          </span>
                        )}
                      </td>
                      <td>
                        {f.prestatario?.nombre ?? '—'}
                        <small className="cartera-detalle">{f.prestatario?.documento ?? '—'}</small>
                      </td>
                      {mostrarSucursal && <td>{f.sucursal ?? '—'}</td>}
                      <td className="cartera-vence">
                        {fecha(f.vencimiento)}
                        {f.diasAtraso > 0 && <small className="cartera-detalle">{f.diasAtraso} d de atraso</small>}
                      </td>
                      <td className="cartera-cuota">{numeroDeCuota(f)}</td>
                      <td>{soles(f.saldo)}</td>
                      <td>
                        {f.mora > 0 ? soles(f.mora) : '—'}
                        {f.moraPausada && (
                          <small
                            className="cartera-detalle cuotas-pausa"
                            title="Hubo un pago con atraso este mes: la mora no crece hasta el mes siguiente."
                          >
                            ⏸ Mora en pausa
                          </small>
                        )}
                      </td>
                      <td>
                        <strong>{soles(f.totalAdeudado)}</strong>
                        {textoPagado(f) && <small className="cartera-detalle cuotas-pagado">{textoPagado(f)}</small>}
                      </td>
                      <td className="cartera-acciones">
                        {puedeCobrar(f, modo) && (
                          <button
                            type="button"
                            className="btn"
                            aria-label={`Cobrar cuota ${f.numero} de ${f.prestatario?.nombre ?? 'cliente'}`}
                            onClick={() => onCobrar(f)}
                          >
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
