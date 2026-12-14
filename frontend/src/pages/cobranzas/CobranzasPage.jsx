import { useCallback, useEffect, useState } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { listarCobranza, verificarPago } from '../../services/pagos'
import RegistrarCobro from '../../components/cobranza/RegistrarCobro.jsx'
import ValidarVoucher from '../../components/cobranza/ValidarVoucher.jsx'
import Dialogo from '../../components/ui/Dialogo.jsx'
import Modal from '../../components/ui/Modal.jsx'
import { useAuth } from '../../context/AuthContext.jsx'
import TablaDatos from '../../components/ui/TablaDatos.jsx'
import { antiguedadPago, normalizarPrestamo } from '../../utils/cobranza.js'
import { nombreMedio } from '../../utils/medios.js'
import { RECEPTOR } from '../../utils/receptor.js'

const PEN = new Intl.NumberFormat('es-PE', { style: 'currency', currency: 'PEN' })

const ESTADOS = {
  PENDIENTE_VERIFICACION: 'Pendiente de verificación',
  CONFIRMADO: 'Confirmado',
  RECHAZADO: 'Rechazado',
  REVERSADO: 'Revertido',
  REGISTRADO: 'Registrado',
}

function fecha(iso) {
  if (!iso) return '—'
  return new Date(iso).toLocaleString('es-PE', { dateStyle: 'short', timeStyle: 'short' })
}

export default function CobranzasPage({ registro = false }) {
  const navegar = useNavigate()
  const { usuario } = useAuth()
  const esAdmin = usuario?.rol === 'ADMIN'
  const [searchParams] = useSearchParams()
  const prestamoPedido = registro ? searchParams.get('prestamo') : null
  const [reverso, setReverso] = useState(null)
  const [prestamos, setPrestamos] = useState([])
  const [pendientes, setPendientes] = useState([])
  const [recientes, setRecientes] = useState([])
  const [error, setError] = useState(null)
  const [cargando, setCargando] = useState(true)
  // Diálogos: confirmación de acciones y mensajes pequeños (aviso/información).
  const [dialogo, setDialogo] = useState(null)
  const [ocupado, setOcupado] = useState(false)

  const cargar = useCallback(async () => {
    setError(null)
    const respuesta = await listarCobranza({ prestamo: prestamoPedido ?? undefined })
    if (!respuesta.ok) {
      setError(respuesta.error.message)
    } else {
      setPrestamos(respuesta.data.prestamos.map(normalizarPrestamo))
      // Los que más llevan esperando, primero.
      setPendientes([...respuesta.data.pendientes].sort((a, b) => String(a.registradoEn).localeCompare(String(b.registradoEn))))
      setRecientes(respuesta.data.recientes)
    }
    setCargando(false)
    window.dispatchEvent(new Event('pagos-actualizados'))
  }, [prestamoPedido])

  useEffect(() => {
    cargar()
  }, [cargar])

  const verificar = (pago, accion) => {
    const confirma = accion === 'CONFIRMAR'
    setDialogo({
      tipo: 'confirmacion',
      titulo: confirma ? 'Confirmar abono' : 'Rechazar abono',
      mensaje: confirma
        ? `Confirma solo si el abono de ${PEN.format(pago.monto)}${pago.referencia ? ` (operación ${pago.referencia})` : ''} ya aparece acreditado en ${RECEPTOR.cci ? `la cuenta CCI ${RECEPTOR.cci}${RECEPTOR.banco ? ` de ${RECEPTOR.banco}` : ''}` : 'la cuenta que recibe las transferencias'}, revisada en la banca. Al confirmar, el saldo del préstamo se actualiza y se emite el comprobante.`
        : `Se rechazará el abono de ${PEN.format(pago.monto)}; el pago no reducirá saldo.`,
      textoAceptar: confirma ? 'Confirmar abono' : 'Rechazar',
      textoCancelar: 'Cancelar',
      onAceptar: async () => {
        setOcupado(true)
        const respuesta = await verificarPago(pago.id, accion)
        setOcupado(false)
        if (!respuesta.ok) {
          setDialogo({
            tipo: 'advertencia',
            titulo: 'No se pudo actualizar el pago',
            mensaje: respuesta.error.message,
            onAceptar: () => setDialogo(null),
          })
          return
        }
        setDialogo({
          tipo: 'informacion',
          titulo: confirma ? 'Abono confirmado' : 'Abono rechazado',
          // El comprobante se emite al confirmar: se ofrece abrirlo de inmediato.
          accionesExtra: confirma
            ? [{ texto: 'Ver comprobante', onClick: () => { setDialogo(null); navegar(`/comprobantes/${pago.id}`) } }]
            : undefined,
          mensaje: confirma
            ? `Abono de ${PEN.format(pago.monto)} confirmado; el saldo ya refleja la imputación.`
            : `Abono de ${PEN.format(pago.monto)} rechazado.`,
          onAceptar: () => setDialogo(null),
        })
        await cargar()
      },
      onCancelar: () => setDialogo(null),
    })
  }

  const reversar = async () => {
    setOcupado(true)
    const respuesta = await verificarPago(reverso.pago.id, 'REVERSAR', reverso.motivo.trim())
    setOcupado(false)
    const pago = reverso.pago
    if (!respuesta.ok) { setReverso({ ...reverso, error: respuesta.error.message }); return }
    setReverso(null)
    setDialogo({
      tipo: 'informacion',
      titulo: 'Pago reversado',
      mensaje: `El cobro de ${PEN.format(pago.monto)} quedó reversado: el saldo y la mora se recalculan. Si el dinero ya se cobró por una pasarela, devuélvelo desde el panel de la pasarela.`,
      onAceptar: () => setDialogo(null),
    })
    await cargar()
  }

  if (registro && cargando) {
    return (
      <section className="pagina registro-cobro">
        <header className="pagina-cabecera">
          <p className="modulo-eyebrow">OPERACIÓN DE CARTERA</p>
          <h1>Registrar cobro</h1>
          <p>Cargando los préstamos activos…</p>
        </header>
      </section>
    )
  }

  if (registro) {
    return (
      <RegistrarCobro
        prestamos={prestamos}
        prestamoInicial={searchParams.get('prestamo') ?? undefined}
        onRegistrado={cargar}
        onCerrar={() => navegar(searchParams.get('volver') ?? '/cobranzas')}
      />
    )
  }

  return (
    <section className="modulo-operativo">
      <header className="modulo-cabecera">
        <div>
          <p className="modulo-eyebrow">OPERACIÓN DE CARTERA</p>
          <h1>Cobranza</h1>
          <p>Registra pagos, valida abonos por transferencia y conserva una traza por préstamo.</p>
        </div>
        <span className="modulo-contador">{pendientes.length} por verificar</span>
      </header>

      {error && <div className="aviso aviso-error">{error}</div>}
      {searchParams.get('flow') && (
        <div className="aviso aviso-ok">
          Flow devolvió al pagador. Si el pago se completó, ya figura en el historial de cobros.
        </div>
      )}

      <div className="tarjeta cobranza-abrir accion-destacada">
        <div>
          <h2>Registrar cobro</h2>
          <p className="cargando">
            Elige el préstamo y las cuotas. Efectivo, tarjeta y Yape por Mercado Pago se confirman al instante;
            la transferencia queda por verificar más abajo y no baja la deuda hasta confirmarla.
            Cada pago confirmado genera su comprobante.
          </p>
        </div>
        <button
          type="button"
          className="btn"
          onClick={() => navegar('/cobranzas/registrar')}
          disabled={cargando || prestamos.length === 0}
        >
          Registrar cobro
        </button>
      </div>

      <div className="tarjeta cola-operativa">
        <div className="cola-operativa-cabecera"><div><p className="tarjeta-eyebrow">VALIDACIÓN</p><h2>Yape y transferencias por verificar</h2></div><span>El saldo cambia solo al confirmar</span></div>
        {cargando ? (
          <p className="cargando">Cargando…</p>
        ) : pendientes.length === 0 ? (
          <p className="cargando">Sin pagos por Yape o transferencia pendientes de verificación.</p>
        ) : (
          <TablaDatos
            filas={pendientes}
            columnas={['Registrado', 'Espera', 'Prestatario', 'Monto', 'Referencia', 'Acciones']}
            clave={(p) => p.id}
            buscarEn={(p) => `${p.prestatario?.nombre ?? ''} ${p.referencia ?? ''} ${p.monto}`}
            renderFila={(p) => (
                <tr key={p.id}>
                  <td>{fecha(p.registradoEn)}</td>
                  <td>
                    {(() => {
                      const espera = antiguedadPago(p.registradoEn)
                      return espera.urgente
                        ? <span className="etiqueta etiqueta--alerta" title="Lleva más de 24 h sin verificar: el cliente ya transfirió y su deuda no baja.">{espera.texto} · revisar</span>
                        : espera.texto
                    })()}
                  </td>
                  <td>{p.prestatario?.nombre ?? '—'}</td>
                  <td>{PEN.format(p.monto)}</td>
                  <td>{p.medio === 'YAPE' ? 'Yape · ' : ''}{p.referencia ?? '—'}</td>
                  <td>
                    <ValidarVoucher compacto pagoId={p.id} medio={p.medio} onValidado={() => cargar()} />
                    {p.medio === 'YAPE' ? (
                      <span className="etiqueta">Yape: se confirma al validar el voucher</span>
                    ) : (
                      <button
                        type="button"
                        className="btn"
                        onClick={() => verificar(p, 'CONFIRMAR')}
                      >
                        Confirmar abono
                      </button>
                    )}{' '}
                    <button
                      type="button"
                      className="btn btn-secundario"
                      onClick={() => verificar(p, 'RECHAZAR')}
                    >
                      Rechazar
                    </button>
                  </td>
                </tr>
            )}
          />
        )}
      </div>

      <div className="tarjeta cola-operativa">
        <div className="cola-operativa-cabecera"><div><p className="tarjeta-eyebrow">MOVIMIENTOS RECIENTES</p><h2>Historial de cobros</h2></div><span>{recientes.length} registros</span></div>
        {cargando ? (
          <p className="cargando">Cargando…</p>
        ) : recientes.length === 0 ? (
          <p className="cargando">Todavía no hay cobros registrados.</p>
        ) : (
          <TablaDatos
            filas={recientes}
            columnas={['Registrado', 'Prestatario', 'Monto', 'Medio', 'Estado', 'Confirmado', 'Imputado', 'Comprobante', ...(esAdmin ? ['Corrección'] : [])]}
            clave={(p) => p.id}
            buscarEn={(p) => `${p.prestatario?.nombre ?? ''} ${p.referencia ?? ''} ${p.monto} ${ESTADOS[p.estado] ?? p.estado}`}
            filtros={[
              { id: 'medio', etiqueta: 'Medio', todas: 'Todos los medios', opciones: [{ valor: 'EFECTIVO', etiqueta: 'Efectivo' }, { valor: 'YAPE', etiqueta: 'Yape' }, { valor: 'TRANSFERENCIA', etiqueta: 'Transferencia' }, { valor: 'PASARELA', etiqueta: 'Pasarela (Flow o tarjeta)' }], coincide: (p, valor) => p.medio === valor },
              { id: 'estado', etiqueta: 'Estado', opciones: Object.entries(ESTADOS).map(([valor, etiqueta]) => ({ valor, etiqueta })), coincide: (p, valor) => p.estado === valor },
            ]}
            renderFila={(p) => (
                <tr key={p.id}>
                  <td>{fecha(p.registradoEn)}</td>
                  <td>{p.prestatario?.nombre ?? '—'}</td>
                  <td>{PEN.format(p.monto)}</td>
                  <td>
                    {nombreMedio(p.medio, p.referencia)}
                    {p.referencia ? ` (${p.referencia})` : ''}
                  </td>
                  <td>
                    <span className="etiqueta">{ESTADOS[p.estado] ?? p.estado}</span>
                  </td>
                  <td>{fecha(p.confirmadoEn)}</td>
                  <td>{p.imputadoEn ? fecha(p.imputadoEn) : 'Por imputar'}</td>
                  <td>
                    {p.imputadoEn && p.estado === 'CONFIRMADO' ? (
                      <button type="button" className="btn btn-secundario" onClick={() => navegar(`/comprobantes/${p.id}`)}>Ver</button>
                    ) : '—'}
                  </td>
                  {esAdmin && (
                    <td>
                      {p.estado === 'CONFIRMADO' ? (
                        <button type="button" className="btn btn-secundario" onClick={() => setReverso({ pago: p, motivo: '', error: null })}>Reversar</button>
                      ) : '—'}
                    </td>
                  )}
                </tr>
            )}
          />
        )}
        <p className="cargando">
          Los cobros confirmados se aplican primero a la mora y luego a capital e intereses.
          Los pagos por Yape o transferencia pendientes no reducen el saldo hasta que se verifique el abono.
        </p>
      </div>

      {reverso && (
        <Modal
          className="dialogo-modal"
          eyebrow="CORRECCIÓN"
          titulo="Reversar un cobro confirmado"
          onCerrar={ocupado ? undefined : () => setReverso(null)}
          bloquearCierre={ocupado}
          busy={ocupado}
          acciones={(
            <>
              <button type="button" className="btn btn-secundario" disabled={ocupado} onClick={() => setReverso(null)}>Cancelar</button>
              <button type="button" className="btn" disabled={ocupado || reverso.motivo.trim().length < 5} onClick={reversar}>Reversar cobro</button>
            </>
          )}
        >
          <p>
            Cobro de {PEN.format(reverso.pago.monto)} de {reverso.pago.prestatario?.nombre ?? 'el cliente'}. El saldo
            vuelve a la cuota, la mora se recalcula y queda registrado quién lo hizo.
          </p>
          <label>
            Motivo (mínimo 5 caracteres)
            <input type="text" value={reverso.motivo} maxLength={200} onChange={(e) => setReverso({ ...reverso, motivo: e.target.value, error: null })} />
          </label>
          {reverso.error && <div className="aviso aviso-error">{reverso.error}</div>}
        </Modal>
      )}

      {dialogo && (
        <Dialogo
          tipo={dialogo.tipo}
          titulo={dialogo.titulo}
          mensaje={dialogo.mensaje}
          textoAceptar={dialogo.textoAceptar}
          textoCancelar={dialogo.textoCancelar}
          accionesExtra={dialogo.accionesExtra}
          onAceptar={dialogo.onAceptar}
          onCancelar={dialogo.onCancelar ?? dialogo.onAceptar}
          ocupado={ocupado}
        />
      )}
    </section>
  )
}
