import { useCallback, useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { useAuth } from '../../context/AuthContext'
import { listarMora, reprocesarMora, resolverRevisionExpediente } from '../../services/mora'
import Modal from '../../components/ui/Modal.jsx'
import TablaDatos from '../../components/ui/TablaDatos.jsx'
import { soles } from '../../utils/dinero.js'
import { fechaCorta } from '../../utils/formatos.js'
import { textoEstado } from '../../utils/etiquetas.js'

const fecha = fechaCorta

function prestatario(prestamo) {
  const ficha = prestamo?.prestatario
  if (!ficha) return '—'
  return `${ficha.documento ?? '—'} · ${ficha.nombre ?? '—'}`
}

export default function MoraPage() {
  const navegar = useNavigate()
  const { usuario } = useAuth()
  const [moras, setMoras] = useState([])
  const [expedientes, setExpedientes] = useState([])
  const [cargando, setCargando] = useState(true)
  const [procesando, setProcesando] = useState(false)
  const [error, setError] = useState(null)
  const [mensaje, setMensaje] = useState(null)
  const [decision, setDecision] = useState(null)
  const [guardando, setGuardando] = useState(false)

  const cargar = useCallback(async () => {
    setError(null)
    const respuesta = await listarMora()
    if (!respuesta.ok) {
      setError(respuesta.error.message)
    } else {
      setMoras(respuesta.data.moras)
      setExpedientes(respuesta.data.expedientes)
    }
    setCargando(false)
  }, [])

  useEffect(() => {
    cargar()
  }, [cargar])

  const decidir = async () => {
    setGuardando(true)
    const respuesta = await resolverRevisionExpediente(decision.expediente.id, decision.accion, decision.motivo.trim())
    setGuardando(false)
    if (!respuesta.ok) { setDecision({ ...decision, error: respuesta.error.message }); return }
    setMensaje(decision.accion === 'CONFIRMAR_CIERRE'
      ? 'Cierre confirmado: el expediente queda cerrado y revisado. El histórico se conserva.'
      : 'Expediente reabierto: seguirá abierto por tiempo indefinido y el cliente queda bloqueado para un préstamo nuevo.')
    setDecision(null)
    await cargar()
  }

  const reprocesar = async () => {
    setProcesando(true)
    setError(null)
    setMensaje(null)
    try {
      const respuesta = await reprocesarMora()
      if (!respuesta.ok) {
        setError(respuesta.error.message)
        return
      }
      const proceso = respuesta.data
      const morasNuevas = Number(proceso.moras_abiertas ?? 0)
      const morasActualizadas = Number(proceso.moras_actualizadas ?? 0)
      const morasActivasProcesadas = morasNuevas + morasActualizadas
      setMensaje(
        `Proceso ${proceso.fecha}: ${morasActivasProcesadas} moras activas (${morasNuevas} nuevas y ${morasActualizadas} actualizadas), ${proceso.moras_cerradas} cerradas y ${proceso.expedientes_creados} expedientes creados.`,
      )
      await cargar()
    } finally {
      setProcesando(false)
    }
  }

  return (
    <section className="modulo-operativo">
      <header className="modulo-cabecera">
        <div>
          <p className="modulo-eyebrow">SEGUIMIENTO DE CARTERA</p>
          <h1>Mora y cobranza extrajudicial</h1>
          <p>Identifica cuotas vencidas, protege nuevas originaciones y da seguimiento a los casos escalados.</p>
        </div>
        <span className="modulo-contador modulo-contador--alerta">{moras.length} en mora</span>
      </header>

      {error && <div className="aviso aviso-error">{error}</div>}
      {mensaje && <div className="aviso aviso-ok">{mensaje}</div>}

      {usuario?.rol === 'ADMIN' && (
        <div className="tarjeta proceso-sistema">
          <div><p className="tarjeta-eyebrow">CONTROL DEL SISTEMA</p><h2>Proceso diario</h2></div>
          <p className="nota">
            Se ejecuta automáticamente cada día a las 00:05 (America/Lima). Úselo solo para
            reprocesar después de una incidencia.
          </p>
          <button type="button" className="btn" onClick={reprocesar} disabled={procesando}>
            {procesando ? 'Reprocesando…' : 'Reprocesar mora'}
          </button>
        </div>
      )}

      <div className="tarjeta cola-operativa">
        <div className="cola-operativa-cabecera"><div><p className="tarjeta-eyebrow">CASOS ACTIVOS</p><h2>Moras activas</h2></div><span>Bloquean nuevas originaciones</span></div>
        {cargando ? (
          <p className="cargando">Cargando…</p>
        ) : moras.length === 0 ? (
          <p>No hay cuotas vencidas con saldo en su ámbito.</p>
        ) : (
          <TablaDatos
            filas={moras}
            columnas={['Prestatario', 'Sucursal', 'Inicio de mora', 'Monto vencido', 'Cuotas vencidas', 'Acciones']}
            clave={(mora) => mora.id}
            buscarEn={(mora) => `${prestatario(mora.prestamo)} ${mora.prestamo?.sucursal ?? ''} ${mora.montoVencido}`}
            filtros={[
              { id: 'sucursal', etiqueta: 'Sucursal', opciones: [...new Set(moras.map((mora) => mora.prestamo?.sucursal).filter(Boolean))].map((valor) => ({ valor, etiqueta: valor })), coincide: (mora, valor) => mora.prestamo?.sucursal === valor },
            ]}
            renderFila={(mora) => (
                <tr key={mora.id}>
                  <td>{prestatario(mora.prestamo)}</td>
                  <td>{mora.prestamo?.sucursal ?? '—'}</td>
                  <td>{fecha(mora.inicioMora)}</td>
                  <td>{soles(mora.montoVencido)}</td>
                  <td>{mora.evidencia?.length ?? 0}</td>
                  <td>
                    {mora.prestamo?.prestatario?.documento && (
                      <button
                        type="button"
                        className="btn btn-secundario"
                        onClick={() => navegar(`/inicio?q=${encodeURIComponent(mora.prestamo.prestatario.documento)}`)}
                      >
                        Ver cuotas y cobrar
                      </button>
                    )}
                  </td>
                </tr>
            )}
          />
        )}
      </div>

      <div className="tarjeta cola-operativa">
        <div className="cola-operativa-cabecera"><div><p className="tarjeta-eyebrow">ESCALAMIENTO</p><h2>Expedientes extrajudiciales</h2></div><span>{expedientes.length} expedientes</span></div>
        <p className="nota">
          El expediente conserva la traza de la racha; no elimina deuda ni ejecuta acciones de
          cobranza fuera del sistema. Cuando el préstamo se paga, el expediente se cierra y queda
          marcado «cerrado sin revisar» hasta que un supervisor confirme el cierre o lo reabra
          (reabierto sigue abierto por tiempo indefinido y bloquea al cliente).
        </p>
        {expedientes.some((e) => e.cierreSinRevisar) && (
          <div className="aviso aviso-error">{expedientes.filter((e) => e.cierreSinRevisar).length} expediente(s) cerrado(s) sin revisar.</div>
        )}
        {cargando ? (
          <p className="cargando">Cargando…</p>
        ) : expedientes.length === 0 ? (
          <p>Sin expedientes extrajudiciales registrados.</p>
        ) : (
          <TablaDatos
            filas={expedientes}
            columnas={['Prestatario', 'Sucursal', 'Escalado', 'Estado', 'Acción / resultado', 'Revisión']}
            clave={(expediente) => expediente.id}
            buscarEn={(expediente) => `${prestatario(expediente.prestamo)} ${expediente.prestamo?.sucursal ?? ''} ${expediente.accion ?? ''} ${expediente.resultado ?? ''} ${expediente.estado}`}
            filtros={[
              { id: 'estado', etiqueta: 'Estado', opciones: [...new Set(expedientes.map((expediente) => expediente.estado).filter(Boolean))].map((valor) => ({ valor, etiqueta: textoEstado(valor) })), coincide: (expediente, valor) => expediente.estado === valor },
            ]}
            renderFila={(expediente) => (
                <tr key={expediente.id}>
                  <td>{prestatario(expediente.prestamo)}</td>
                  <td>{expediente.prestamo?.sucursal ?? '—'}</td>
                  <td>{fecha(expediente.fechaEscalamiento)}</td>
                  <td>
                    <span className="etiqueta">{textoEstado(expediente.estado)}</span>
                    {expediente.cierreSinRevisar && <> <span className="etiqueta">Cerrado sin revisar</span></>}
                  </td>
                  <td>{expediente.accion ?? expediente.resultado ?? 'Sin gestión registrada'}</td>
                  <td>
                    {expediente.cierreSinRevisar ? (
                      <>
                        <small className="cartera-detalle">Se cerró al pagarse el préstamo{expediente.cerradoEn ? ` (${fecha(expediente.cerradoEn)})` : ''}</small>
                        <button type="button" className="btn" onClick={() => setDecision({ expediente, accion: 'CONFIRMAR_CIERRE', motivo: '', error: null })}>Confirmar cierre</button>{' '}
                        <button type="button" className="btn btn-secundario" onClick={() => setDecision({ expediente, accion: 'REABRIR', motivo: '', error: null })}>Reabrir</button>
                      </>
                    ) : expediente.decisionRevision ? (
                      <small className="cartera-detalle">
                        {expediente.decisionRevision === 'CONFIRMAR_CIERRE' ? 'Cierre confirmado' : 'Reabierto'} tras revisión: {expediente.motivoRevision}
                      </small>
                    ) : '—'}
                  </td>
                </tr>
            )}
          />
        )}
      </div>

      {decision && (
        <Modal
          className="dialogo-modal"
          eyebrow="REVISIÓN DE EXPEDIENTE"
          titulo={decision.accion === 'CONFIRMAR_CIERRE' ? 'Confirmar el cierre' : 'Reabrir el expediente'}
          onCerrar={guardando ? undefined : () => setDecision(null)}
          bloquearCierre={guardando}
          busy={guardando}
          acciones={(
            <>
              <button type="button" className="btn btn-secundario" disabled={guardando} onClick={() => setDecision(null)}>Cancelar</button>
              <button type="button" className="btn" disabled={guardando || decision.motivo.trim().length < 5} onClick={decidir}>
                {decision.accion === 'CONFIRMAR_CIERRE' ? 'Confirmar cierre' : 'Reabrir'}
              </button>
            </>
          )}
        >
          <p>
            {prestatario(decision.expediente.prestamo)}. Su préstamo ya está pagado.{' '}
            {decision.accion === 'CONFIRMAR_CIERRE'
              ? 'El expediente queda cerrado y revisado; el cliente puede volver a pedir un préstamo. El histórico se conserva.'
              : 'El expediente vuelve a abrirse por tiempo indefinido y el cliente queda sin poder pedir un préstamo.'}
          </p>
          <label>
            Motivo (mínimo 5 caracteres)
            <input type="text" value={decision.motivo} maxLength={200} onChange={(e) => setDecision({ ...decision, motivo: e.target.value, error: null })} />
          </label>
          {decision.error && <div className="aviso aviso-error">{decision.error}</div>}
        </Modal>
      )}
    </section>
  )
}
