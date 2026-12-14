import { useCallback, useEffect, useRef, useState } from 'react'
import { anularDesembolso, confirmarDesembolso, listarDesembolsos } from '../../services/desembolso'
import TablaDatos from '../../components/ui/TablaDatos.jsx'
import Dialogo from '../../components/ui/Dialogo.jsx'
import { soles } from '../../utils/dinero.js'
import { nombreMedio } from '../../utils/medios.js'
import { Link } from 'react-router-dom'

const fecha = (texto) => (texto ? new Date(texto).toLocaleString('es-PE') : '—')

export default function DesembolsosPage() {
  const [historial, setHistorial] = useState([])
  const [pendientes, setPendientes] = useState([])
  const [formas, setFormas] = useState({})
  const [error, setError] = useState(null)
  const [mensaje, setMensaje] = useState(null)
  const [enCurso, setEnCurso] = useState(null)
  const [cargando, setCargando] = useState(true)
  const [porAnular, setPorAnular] = useState(null)
  // Clave idempotente por préstamo: un reintento no duplica la entrega.
  const claves = useRef(new Map())

  const cargar = useCallback(async () => {
    const respuesta = await listarDesembolsos()
    if (respuesta.ok) {
      setHistorial(respuesta.data.historial)
      setPendientes(respuesta.data.pendientes)
      setFormas(Object.fromEntries(respuesta.data.pendientes.map((p) => [p.id, { metodo: 'EFECTIVO', referencia: '' }])))
      setError(null)
    } else setError(respuesta.error.message)
    setCargando(false)
  }, [])

  useEffect(() => {
    let vigente = true
    listarDesembolsos().then((respuesta) => {
      if (!vigente) return
      if (respuesta.ok) {
        setHistorial(respuesta.data.historial)
        setPendientes(respuesta.data.pendientes)
        setFormas(Object.fromEntries(respuesta.data.pendientes.map((p) => [p.id, { metodo: 'EFECTIVO', referencia: '' }])))
      } else setError(respuesta.error.message)
      setCargando(false)
    })
    return () => { vigente = false }
  }, [])

  const cambiar = (id) => (e) => setFormas((actual) => ({ ...actual, [id]: { ...actual[id], [e.target.name]: e.target.value } }))

  async function confirmar(prestamo) {
    const forma = formas[prestamo.id]
    setError(null); setMensaje(null); setEnCurso(prestamo.id)
    if (!claves.current.has(prestamo.id)) claves.current.set(prestamo.id, crypto.randomUUID())
    const respuesta = await confirmarDesembolso(prestamo.id, { ...forma, idempotencyKey: claves.current.get(prestamo.id) })
    setEnCurso(null)
    if (!respuesta.ok) { setError(respuesta.error.message); return }
    claves.current.delete(prestamo.id)
    setMensaje(`Entrega de ${soles(prestamo.principal)} confirmada; el préstamo quedó activo.`)
    await cargar()
  }

  async function anular(prestamo) {
    setPorAnular(null)
    setError(null); setMensaje(null); setEnCurso(prestamo.id)
    const respuesta = await anularDesembolso(prestamo.id)
    setEnCurso(null)
    if (!respuesta.ok) { setError(respuesta.error.message); return }
    setMensaje('Préstamo anulado; el cupo reservado se liberó.')
    await cargar()
  }

  return (
    <section className="modulo-operativo">
      <header className="modulo-cabecera">
        <div>
          <p className="modulo-eyebrow">CARTERA</p>
          <h1>Historial de desembolsos</h1>
          <p>La entrega se registra al confirmar el préstamo.</p>
        </div>
      </header>
      {mensaje && <div className="aviso aviso-ok">{mensaje}</div>}
      {!cargando && error && pendientes.length > 0 && <div className="aviso aviso-error">{error}</div>}
      {pendientes.length > 0 && (
        <div className="tarjeta cola-operativa">
          <div className="cola-operativa-cabecera">
            <h2>Pendientes de entrega</h2>
            <span>Préstamos registrados antes de unir el alta y la entrega: confirma la entrega o anula la reserva.</span>
          </div>
          <TablaDatos
            filas={pendientes}
            columnas={['Cliente', 'Principal', 'Sucursal', 'Registrado', 'Medio', 'Referencia', 'Acciones']}
            clave={(p) => p.id}
            buscarEn={(p) => `${p.prestatario?.nombre ?? ''} ${p.prestatario?.documento ?? ''} ${p.principal}`}
            renderFila={(p) => {
              const forma = formas[p.id] ?? { metodo: 'EFECTIVO', referencia: '' }
              const ocupado = enCurso === p.id
              return (
                <tr key={p.id}>
                  <td><strong>{p.prestatario?.nombre ?? '—'}</strong><br />{p.prestatario?.documento ?? '—'}</td>
                  <td>{soles(p.principal)}</td>
                  <td>{p.sucursal ?? '—'}</td>
                  <td>{fecha(p.creadoEn)}</td>
                  <td>
                    <select name="metodo" value={forma.metodo} onChange={cambiar(p.id)} disabled={ocupado}>
                      <option value="EFECTIVO">Efectivo</option>
                      <option value="TRANSFERENCIA">Transferencia</option>
                    </select>
                  </td>
                  <td>
                    {forma.metodo === 'TRANSFERENCIA'
                      ? <input type="text" name="referencia" value={forma.referencia} onChange={cambiar(p.id)} placeholder="N.º de operación" disabled={ocupado} />
                      : '—'}
                  </td>
                  <td className="desembolso-acciones-celda">
                    <div className="desembolso-acciones">
                      <button type="button" className="btn" disabled={ocupado || (forma.metodo === 'TRANSFERENCIA' && !forma.referencia.trim())} onClick={() => confirmar(p)}>
                        {ocupado ? 'Procesando…' : 'Confirmar entrega'}
                      </button>
                      <button type="button" className="btn btn-secundario" disabled={ocupado} onClick={() => setPorAnular(p)}>Anular</button>
                    </div>
                  </td>
                </tr>
              )
            }}
          />
        </div>
      )}
      <div className="tarjeta cola-operativa">
        <div className="cola-operativa-cabecera">
          <h2>Últimos desembolsos</h2>
          <span>Hasta 20 operaciones</span>
        </div>
        {cargando ? (
          <p className="cargando">Cargando…</p>
        ) : error && pendientes.length === 0 ? (
          <div className="aviso aviso-error">{error}</div>
        ) : historial.length === 0 ? (
          <p>Sin desembolsos registrados todavía.</p>
        ) : (
          <TablaDatos
            filas={historial}
            columnas={['Fecha', 'Cliente', 'Importe', 'Método', 'Referencia', 'Sucursal']}
            clave={(d) => d.id}
            buscarEn={(d) => `${d.prestatario?.nombre ?? ''} ${d.prestatario?.documento ?? ''} ${d.importe} ${d.metodo} ${d.referencia ?? ''} ${d.sucursal ?? ''}`}
            filtros={[
              { id: 'metodo', etiqueta: 'Método', todas: 'Todos los métodos', opciones: [{ valor: 'EFECTIVO', etiqueta: 'Efectivo' }, { valor: 'TRANSFERENCIA', etiqueta: 'Transferencia' }], coincide: (d, valor) => d.metodo === valor },
            ]}
            renderFila={(d) => (
                <tr key={d.id}>
                  <td>{fecha(d.fecha)}</td>
                  <td>
                    <strong>{d.prestatario?.nombre ?? '—'}</strong>
                    <small className="cartera-detalle">
                      {d.prestatario?.documento ?? '—'}{d.cuotas > 1 ? ` · ${d.cuotas} cuotas` : ''}
                    </small>
                    {d.prestatario?.documento && (
                      <Link className="cartera-detalle" to={`/inicio?q=${encodeURIComponent(d.prestatario.documento)}`}>Ver cuotas</Link>
                    )}
                  </td>
                  <td>{soles(d.importe)}</td>
                  <td>{nombreMedio(d.metodo)}</td>
                  <td>{d.referencia ?? '—'}</td>
                  <td>{d.sucursal ?? '—'}</td>
                </tr>
            )}
          />
        )}
      </div>
      {porAnular && (
        <Dialogo
          tipo="confirmacion"
          titulo="Anular préstamo"
          mensaje={`¿Anular el préstamo de ${soles(porAnular.principal)}${porAnular.prestatario?.nombre ? ` a ${porAnular.prestatario.nombre}` : ''}? Se libera la reserva de cupo y no se entrega dinero.`}
          textoAceptar="Anular préstamo"
          onAceptar={() => anular(porAnular)}
          onCancelar={() => setPorAnular(null)}
        />
      )}
    </section>
  )
}
