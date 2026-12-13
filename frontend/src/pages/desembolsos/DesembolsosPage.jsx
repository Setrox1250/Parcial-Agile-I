import { useEffect, useState } from 'react'
import { listarDesembolsos } from '../../services/desembolso'
import TablaDatos from '../../components/ui/TablaDatos.jsx'
import { soles } from '../../utils/dinero.js'

const fecha = (texto) => (texto ? new Date(texto).toLocaleString('es-PE') : '—')

export default function DesembolsosPage() {
  const [historial, setHistorial] = useState([])
  const [error, setError] = useState(null)
  const [cargando, setCargando] = useState(true)

  useEffect(() => {
    let vigente = true
    listarDesembolsos().then((respuesta) => {
      if (!vigente) return
      if (respuesta.ok) setHistorial(respuesta.data.historial)
      else setError(respuesta.error.message)
      setCargando(false)
    })
    return () => { vigente = false }
  }, [])

  return (
    <section className="modulo-operativo">
      <header className="modulo-cabecera">
        <div>
          <p className="modulo-eyebrow">CARTERA</p>
          <h1>Historial de desembolsos</h1>
          <p>La entrega se registra al confirmar el préstamo.</p>
        </div>
      </header>
      <div className="tarjeta cola-operativa">
        <div className="cola-operativa-cabecera">
          <h2>Últimos desembolsos</h2>
          <span>Hasta 20 operaciones</span>
        </div>
        {cargando ? (
          <p className="cargando">Cargando…</p>
        ) : error ? (
          <div className="aviso aviso-error">{error}</div>
        ) : historial.length === 0 ? (
          <p>Sin desembolsos registrados todavía.</p>
        ) : (
          <TablaDatos
            filas={historial}
            columnas={['Fecha', 'Préstamo', 'Importe', 'Método', 'Referencia', 'Sucursal']}
            clave={(d) => d.id}
            buscarEn={(d) => `${d.prestamoId} ${d.importe} ${d.metodo} ${d.referencia ?? ''} ${d.sucursal ?? ''}`}
            filtros={[
              { id: 'metodo', etiqueta: 'Método', todas: 'Todos los métodos', opciones: [{ valor: 'EFECTIVO', etiqueta: 'Efectivo' }, { valor: 'TRANSFERENCIA', etiqueta: 'Transferencia' }], coincide: (d, valor) => d.metodo === valor },
            ]}
            renderFila={(d) => (
                <tr key={d.id}>
                  <td>{fecha(d.fecha)}</td>
                  <td title={d.prestamoId}>{d.prestamoId.slice(0, 8)}</td>
                  <td>{soles(d.importe)}</td>
                  <td>{d.metodo}</td>
                  <td>{d.referencia ?? '—'}</td>
                  <td>{d.sucursal ?? '—'}</td>
                </tr>
            )}
          />
        )}
      </div>
    </section>
  )
}
