import { useCallback, useEffect, useState } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { listarCobranza, verificarPago } from '../../services/pagos'
import RegistrarCobro from '../../components/cobranza/RegistrarCobro.jsx'
import ValidarVoucher from '../../components/cobranza/ValidarVoucher.jsx'
import Dialogo from '../../components/ui/Dialogo.jsx'
import TablaDatos from '../../components/ui/TablaDatos.jsx'
import { normalizarPrestamo } from '../../utils/cobranza.js'
import { nombreMedio } from '../../utils/medios.js'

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
  const [searchParams] = useSearchParams()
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
    const respuesta = await listarCobranza()
    if (!respuesta.ok) {
      setError(respuesta.error.message)
    } else {
      setPrestamos(respuesta.data.prestamos.map(normalizarPrestamo))
      setPendientes(respuesta.data.pendientes)
      setRecientes(respuesta.data.recientes)
    }
    setCargando(false)
  }, [])

  useEffect(() => {
    cargar()
  }, [cargar])

  const verificar = (pago, accion) => {
    const confirma = accion === 'CONFIRMAR'
    setDialogo({
      tipo: 'confirmacion',
      titulo: confirma ? 'Confirmar abono' : 'Rechazar abono',
      mensaje: confirma
        ? `Se confirmará el abono de ${PEN.format(pago.monto)} y el saldo del préstamo se actualizará.`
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
        onCerrar={() => navegar('/cobranzas')}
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
            Efectivo y pagos en línea se confirman al registrarlos; Yape con QR (Flow) se confirma cuando Flow
            notifica el pago; Yape con número de operación y transferencia CCI quedan pendientes hasta que otro
            usuario verifique el abono (RN-23). Cada pago confirmado genera su comprobante.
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
            columnas={['Registrado', 'Prestatario', 'Monto', 'Referencia', 'Acciones']}
            clave={(p) => p.id}
            buscarEn={(p) => `${p.prestatario?.nombre ?? ''} ${p.referencia ?? ''} ${p.monto}`}
            renderFila={(p) => (
                <tr key={p.id}>
                  <td>{fecha(p.registradoEn)}</td>
                  <td>{p.prestatario?.nombre ?? '—'}</td>
                  <td>{PEN.format(p.monto)}</td>
                  <td>{p.medio === 'YAPE' ? 'Yape · ' : ''}{p.referencia ?? '—'}</td>
                  <td>
                    <ValidarVoucher compacto pagoId={p.id} medio={p.medio} onValidado={() => cargar()} />
                    {p.registradoPorMi ? (
                      <span className="etiqueta">Lo confirma otro usuario</span>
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
            columnas={['Registrado', 'Prestatario', 'Monto', 'Medio', 'Estado', 'Confirmado', 'Imputado', 'Comprobante']}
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
                </tr>
            )}
          />
        )}
        <p className="cargando">
          Los cobros confirmados se aplican primero a la mora y luego a capital e intereses.
          Los pagos por Yape o transferencia pendientes no reducen el saldo hasta que se verifique el abono.
        </p>
      </div>

      {dialogo && (
        <Dialogo
          tipo={dialogo.tipo}
          titulo={dialogo.titulo}
          mensaje={dialogo.mensaje}
          textoAceptar={dialogo.textoAceptar}
          textoCancelar={dialogo.textoCancelar}
          onAceptar={dialogo.onAceptar}
          onCancelar={dialogo.onCancelar ?? dialogo.onAceptar}
          ocupado={ocupado}
        />
      )}
    </section>
  )
}
