import { estadoCuota } from '../../utils/estadosCuota.js'
import { fechaCorta } from '../../utils/formatos.js'
import '../../pages/cartera/cartera.css'
import { useEffect, useRef, useState } from 'react'
import Dialogo from '../ui/Dialogo.jsx'
import ValidarVoucher from './ValidarVoucher.jsx'
import SelectorMedio from './SelectorMedio.jsx'
import { useNavigate } from 'react-router-dom'
import { useAuth } from '../../context/AuthContext.jsx'
import { disponibilidadVouchers } from '../../services/vouchers.js'
import { registrarPago } from '../../services/pagos.js'
import {
  cobrarEnLinea, configuracionPasarela, consultarOrdenFlow, crearOrdenFlow,
} from '../../services/pasarela.js'
import PagoEnLinea from './PagoEnLinea.jsx'
import { buscarPrestatario, obtenerHistorial } from '../../services/consulta.js'
import { normalizarCuotas } from '../../utils/cobranza.js'
import { correoValido } from '../../utils/correo.js'
import { montoSugerido, descuentoRedondeo } from '../../utils/dinero.js'
import { EMPRESA, RECEPTOR } from '../../utils/receptor.js'

const PEN = new Intl.NumberFormat('es-PE', { style: 'currency', currency: 'PEN' })

const NOMBRE_MEDIO = {
  EFECTIVO: 'Efectivo',
  FLOW: 'QR / banca móvil / agente (Flow)',
  YAPE: 'Yape (número de operación)',
  TRANSFERENCIA: 'Transferencia CCI',
}
// Pasarelas en línea: Yape (celular + código de aprobación de la app) y tarjeta.
const NOMBRE_METODO = { TARJETA: 'Tarjeta', YAPE: 'Yape' }
// Yape va primero entre los medios en línea.
const ORDEN_METODO = { YAPE: 0, TARJETA: 1 }

const MINIMO_FLOW = 2
// Mínimo del Yape por Mercado Pago (rechazó S/ 1,00 en producción); el servidor lo vuelve a validar.
const MINIMO_YAPE_ENLINEA = 2
const ESPERA_FLOW_MS = 4000

const PASOS = [
  { titulo: 'Datos del cobro', descripcion: 'Cuotas, monto y medio' },
  { titulo: 'Confirmación', descripcion: 'Revisar antes de registrar' },
  { titulo: 'Resultado', descripcion: 'Estado del cobro' },
]

function fecha(iso) {
  if (!iso) return '—'
  return new Date(iso).toLocaleString('es-PE', { dateStyle: 'short', timeStyle: 'short' })
}

function etiquetaPrestamo(prestamo) {
  const ficha = prestamo?.prestatario
  if (ficha) return `${ficha.documento ?? '—'} · ${ficha.nombre ?? '—'}`
  return `${prestamo?.sucursal ?? '—'} · ${PEN.format(prestamo?.capitalInsoluto ?? prestamo?.principal ?? 0)}`
}

// Registro de cobro (HU-07) compartido entre Cobranza y la vista 360.
//   prestamos       -> lista de préstamos cobrables (ya normalizados)
//   prestamoInicial -> id preseleccionado (expediente 360); si existe no se muestra select
//   onRegistrado    -> se invoca tras registrar el pago (recargar datos)
//   onCerrar        -> vuelve a la página de cobranza
// Flujo por pasos de página completa: Datos -> Confirmación -> Resultado.
export default function RegistrarCobro({ prestamos, prestamoInicial, onRegistrado, onCerrar, onPaso, compacto = false }) {
  const inicial = prestamos.find((p) => p.id === prestamoInicial) ?? null
  const cuotasIniciales = inicial?.cuotas ?? []
  const siguienteInicial = cuotasIniciales.find((c) => c.totalAdeudado > 0)

  const { usuario } = useAuth()
  // El efectivo sale de la caja de un supervisor: el administrador no puede abrir caja.
  const puedeEfectivo = usuario?.rol !== 'ADMIN'
  const [paso, setPaso] = useState('datos')
  // El modal del panel solo se deja cerrar (× / Escape) mientras no hay nada a medias.
  useEffect(() => { onPaso?.(paso) }, [paso, onPaso])
  const [prestamoId, setPrestamoId] = useState(inicial?.id ?? '')
  const [cuotas, setCuotas] = useState(cuotasIniciales)
  const [cargandoCuotas, setCargandoCuotas] = useState(false)
  const [seleccion, setSeleccion] = useState(siguienteInicial ? [siguienteInicial.numero] : [])
  const medioInicial = usuario?.rol === 'ADMIN' ? 'TRANSFERENCIA' : 'EFECTIVO'
  const [monto, setMonto] = useState(siguienteInicial ? montoSugerido(siguienteInicial.totalAdeudado, medioInicial) : '')
  const [medio, setMedio] = useState(medioInicial)
  const [referencia, setReferencia] = useState('')
  const [email, setEmail] = useState('')
  const [opcionesEnLinea, setOpcionesEnLinea] = useState([])
  const [flowConfig, setFlowConfig] = useState(null)
  // El Yape con número de operación solo se ofrece si ValidApi lo valida solo (M4).
  const [yapeValidable, setYapeValidable] = useState(false)
  const [orden, setOrden] = useState(null)
  const navegar = useNavigate()
  const [filtroPrestamo, setFiltroPrestamo] = useState('')
  const [error, setError] = useState(null)
  const [enviando, setEnviando] = useState(false)
  const [dialogo, setDialogo] = useState(null)
  const [resultado, setResultado] = useState(null)
  // RN-31: mismo cobro reenviado -> un solo pago (se renueva tras cada cobro).
  const [claveIdempotencia, setClaveIdempotencia] = useState(() => crypto.randomUUID())
  const solicitudCuotas = useRef(0)

  useEffect(() => {
    let vigente = true
    disponibilidadVouchers().then((d) => { if (vigente) setYapeValidable(d?.yape === true) })
    return () => { vigente = false }
  }, [])

  useEffect(() => {
    configuracionPasarela().then((r) => {
      if (!r.ok) return
      setOpcionesEnLinea((r.data.proveedores ?? []).flatMap((p) => p.metodos.map((metodo) => ({
        valor: `${p.id}:${metodo}`,
        proveedor: p.id,
        metodo,
        publicKey: p.publicKey,
        proveedorNombre: p.nombre,
        etiqueta: `${NOMBRE_METODO[metodo] ?? metodo} (${p.nombre})`,
      }))).sort((a, b) => (ORDEN_METODO[a.metodo] ?? 9) - (ORDEN_METODO[b.metodo] ?? 9)))
      setFlowConfig(r.data.flow ?? null)
    })
  }, [])

  const prestamo = prestamos.find((p) => p.id === prestamoId) ?? inicial
  // El filtro de búsqueda nunca oculta el préstamo ya elegido.
  const textoFiltro = filtroPrestamo.trim().toLowerCase()
  const prestamosVisibles = textoFiltro
    ? prestamos.filter((p) => p.id === prestamoId || etiquetaPrestamo(p).toLowerCase().includes(textoFiltro))
    : prestamos
  const cuotasPendientes = cuotas.filter((c) => c.totalAdeudado > 0)
  const seleccionado = cuotasPendientes
    .filter((c) => seleccion.includes(c.numero))
    .reduce((total, c) => total + c.totalAdeudado, 0)
  const saldoPendiente = cuotas.reduce((total, c) => total + c.totalAdeudado, 0)
  // Efectivo: el cobro se redondea hacia abajo a S/ 0.10 y la diferencia no se cobra.
  const redondeo = descuentoRedondeo({ seleccionado, monto, medio })
  const siguienteCuota = cuotasPendientes[0]
  const requiereReferencia = medio === 'TRANSFERENCIA' || medio === 'YAPE'
  const enLinea = opcionesEnLinea.find((o) => o.valor === medio) ?? null
  const flow = medio === 'FLOW'
  const nombreMedioElegido = enLinea?.etiqueta ?? NOMBRE_MEDIO[medio]
  // Medios que se ofrecen, en el orden en que se muestran como botones.
  const opcionesMedio = [
    ...(puedeEfectivo ? [{ valor: 'EFECTIVO', titulo: 'Efectivo', icono: 'efectivo' }] : []),
    ...opcionesEnLinea.map((o) => ({
      valor: o.valor,
      titulo: NOMBRE_METODO[o.metodo] ?? o.metodo,
      detalle: o.proveedorNombre,
      icono: o.metodo === 'YAPE' ? 'yape' : 'tarjeta',
    })),
    { valor: 'TRANSFERENCIA', titulo: 'Transferencia', detalle: 'CCI', icono: 'transferencia' },
    ...(yapeValidable ? [{ valor: 'YAPE', titulo: 'Yape', detalle: 'N.° de operación', icono: 'yape' }] : []),
    ...(flowConfig?.habilitada
      ? [{ valor: 'FLOW', titulo: 'QR', detalle: `Flow${flowConfig.sandbox ? ' · pruebas' : ''}`, icono: 'qr' }]
      : []),
  ]

  // Mientras la orden de Flow está pendiente se consulta su estado; el servidor
  // también consulta a Flow por si la notificación no llegó.
  useEffect(() => {
    if (paso !== 'esperando' || !orden?.id) return undefined
    let activo = true
    const id = setInterval(async () => {
      const r = await consultarOrdenFlow(orden.id)
      if (!activo || !r.ok) return
      setOrden(r.data)
      if (r.data.estado === 'PAGADA') {
        clearInterval(id)
        const pago = { id: r.data.pagoId, estado: 'CONFIRMADO', monto: r.data.montoPagado ?? r.data.monto }
        setResultado({ pago, idempotente: false, comprobante: null, flow: r.data })
        setPaso('listo')
        setClaveIdempotencia(crypto.randomUUID())
        onRegistrado?.(pago)
      } else if (['RECHAZADA', 'ANULADA', 'PAGADA_SIN_REGISTRO'].includes(r.data.estado)) {
        clearInterval(id)
        setDialogo({
          titulo: r.data.estado === 'PAGADA_SIN_REGISTRO' ? 'Pago recibido sin registrar' : 'Pago no completado',
          mensaje: r.data.estado === 'PAGADA_SIN_REGISTRO'
            ? `Flow cobró la orden ${r.data.flowOrder}, pero el sistema no pudo imputarla (${r.data.motivo}). Concílielo manualmente.`
            : `La orden de Flow quedó ${r.data.estado.toLowerCase()}. Genere un nuevo cobro.`,
        })
        setClaveIdempotencia(crypto.randomUUID())
      }
    }, ESPERA_FLOW_MS)
    return () => {
      activo = false
      clearInterval(id)
    }
  }, [paso, orden?.id, onRegistrado])

  function aplicarCuotas(lista) {
    const sig = lista.find((c) => c.totalAdeudado > 0)
    setCuotas(lista)
    setSeleccion(sig ? [sig.numero] : [])
    setMonto(sig ? montoSugerido(sig.totalAdeudado, medio) : '')
  }

  async function cambiarPrestamo(evento) {
    const id = evento.target.value
    const candidato = prestamos.find((p) => p.id === id)
    const solicitud = ++solicitudCuotas.current
    setError(null)
    setPrestamoId(id)
    setSeleccion([])
    setCuotas([])
    setMonto('')

    if (!candidato) return
    if (candidato.cuotas?.length) {
      aplicarCuotas(candidato.cuotas)
      return
    }

    setCargandoCuotas(true)
    const esEmpresa = candidato.prestatario?.tipo === 'EMPRESA'
    const documento = candidato.prestatario?.documento
    const busqueda = documento
      ? await buscarPrestatario(esEmpresa ? { ruc: documento } : { dni: documento })
      : { ok: false, error: { message: 'No se encontró el documento del prestatario.' } }
    if (solicitud !== solicitudCuotas.current) return
    if (!busqueda.ok) {
      setError(busqueda.error?.message ?? 'No se pudo cargar el cronograma de cuotas.')
      setCargandoCuotas(false)
      return
    }
    const historial = await obtenerHistorial(busqueda.data.prestatarioId)
    if (solicitud !== solicitudCuotas.current) return
    setCargandoCuotas(false)
    if (!historial.ok) {
      setError(historial.error?.message ?? 'No se pudo cargar el cronograma de cuotas.')
      return
    }
    const prestamoHistorial = historial.data.prestamos.find((p) => p.id === id)
    if (!prestamoHistorial?.cuotas?.length) {
      setError('Este préstamo no tiene un cronograma de cuotas disponible.')
      return
    }
    aplicarCuotas(normalizarCuotas(prestamoHistorial.cuotas))
  }

  function seleccionarCuota(numero, marcada) {
    const indice = cuotasPendientes.findIndex((c) => c.numero === numero)
    const nuevaSeleccion = marcada
      ? cuotasPendientes.slice(0, indice + 1).map((c) => c.numero)
      : cuotasPendientes.slice(0, indice).map((c) => c.numero)
    setSeleccion(nuevaSeleccion)
    const total = cuotasPendientes
      .filter((c) => nuevaSeleccion.includes(c.numero))
      .reduce((suma, c) => suma + c.totalAdeudado, 0)
    setMonto(total ? montoSugerido(total, medio) : '')
  }

  // Al cambiar de medio, si el monto es el sugerido (no lo editó el usuario) se recalcula.
  function cambiarMedio(nuevo) {
    if (monto === montoSugerido(seleccionado, medio)) setMonto(montoSugerido(seleccionado, nuevo))
    setMedio(nuevo)
  }

  function revisar(evento) {
    evento.preventDefault()
    const montoNum = Number(monto)
    if (!prestamoId) {
      setError('Seleccione el préstamo que se está cobrando.')
      return
    }
    if (!cuotas.length) {
      setError('Este préstamo no tiene un cronograma de cuotas disponible.')
      return
    }
    if (!Number.isFinite(montoNum) || montoNum <= 0) {
      setError('El monto debe ser mayor que cero.')
      return
    }
    if (montoNum > saldoPendiente + 0.005) {
      setError(`El monto supera el total adeudado, incluida la mora (${PEN.format(saldoPendiente)}).`)
      return
    }
    if (requiereReferencia && !referencia.trim()) {
      setError(medio === 'YAPE' ? 'El pago por Yape requiere el número de operación.' : 'La transferencia requiere la referencia del abono.')
      return
    }
    if (flow && montoNum <= MINIMO_FLOW) {
      setError('Con Flow el monto debe ser mayor a S/ 2,00. Use efectivo para montos menores.')
      return
    }
    if (enLinea?.metodo === 'YAPE' && montoNum < MINIMO_YAPE_ENLINEA) {
      setError('Con Yape por Mercado Pago el monto mínimo es S/ 2,00. Para un monto menor use efectivo o transferencia.')
      return
    }
    if (flow && email.trim() && !correoValido(email)) {
      setError('Ingrese un correo válido o déjelo vacío.')
      return
    }
    if (flow && !email.trim() && !flowConfig?.emailPorDefecto) {
      setError('Flow necesita un correo del pagador para enviar el código de pago.')
      return
    }
    if (enLinea && !correoValido(email)) {
      setError('Ingrese un correo real del cliente (por ejemplo, nombre@gmail.com). La pasarela no admite dominios .test.')
      return
    }
    setError(null)
    setPaso('confirmar')
  }

  function terminar(pago, idempotente, comprobante = null) {
    setResultado({ pago, idempotente, comprobante })
    setPaso('listo')
    setClaveIdempotencia(crypto.randomUUID())
    onRegistrado?.(pago)
  }

  async function cobrarConFlow() {
    // La pestaña se abre en el clic para que el navegador no la bloquee.
    const ventana = window.open('', '_blank')
    if (ventana) ventana.opener = null
    const r = await crearOrdenFlow({
      prestamoId, monto: Number(monto), email: email.trim(), idempotencyKey: claveIdempotencia,
    })
    if (!r.ok) {
      ventana?.close()
      setDialogo({ titulo: 'No se pudo crear el cobro en Flow', mensaje: r.error.message })
      setClaveIdempotencia(crypto.randomUUID())
      return
    }
    if (ventana) ventana.location.href = r.data.urlPago
    setOrden(r.data)
    setPaso('esperando')
  }

  // Efectivo, Yape con número de operación, transferencia y Flow.
  async function confirmar() {
    if (flow) {
      await cobrarConFlow()
      return
    }
    setEnviando(true)
    try {
      const respuesta = await registrarPago({
        prestamoId,
        monto: Number(monto),
        medio,
        referencia: requiereReferencia ? referencia.trim() : '',
        idempotencyKey: claveIdempotencia,
      })
      if (!respuesta.ok) {
        setDialogo({ titulo: 'No se pudo registrar el cobro', mensaje: respuesta.error.message })
        return
      }
      const { pago, idempotente } = respuesta.data
      terminar(pago, idempotente, respuesta.data.comprobante ?? null)
    } finally {
      setEnviando(false)
    }
  }

  // La pasarela entrega el token; el servidor cobra y registra.
  async function confirmarEnLinea(datosToken) {
    setEnviando(true)
    try {
      const cobro = await cobrarEnLinea({
        email: email.trim(),
        ...datosToken,
        proveedor: enLinea.proveedor,
        metodo: enLinea.metodo,
        prestamoId,
        monto: Number(monto),
        idempotencyKey: claveIdempotencia,
      })
      if (!cobro.ok) {
        // Tras un rechazo definitivo el siguiente intento es otra operación; si
        // el resultado es incierto se conserva la clave para no cobrar dos veces.
        if (cobro.error.code === 'PAGO_RECHAZADO') setClaveIdempotencia(crypto.randomUUID())
        setDialogo({ titulo: 'No se pudo completar el cobro', mensaje: cobro.error.message })
        return
      }
      terminar({ id: cobro.data.pagoId, estado: 'CONFIRMADO', monto: Number(monto) }, cobro.data.idempotente)
    } finally {
      setEnviando(false)
    }
  }

  const titulo = paso === 'datos'
    ? 'Registrar cobro'
    : paso === 'confirmar'
      ? 'Confirmación del cobro'
      : paso === 'esperando'
        ? 'Esperando el pago'
        : 'Cobro registrado'

  return (
    <>
      <section className="pagina registro-cobro" aria-busy={enviando || cargandoCuotas}>
        <header className={`pagina-cabecera${compacto ? ' pagina-cabecera--oculta' : ''}`}>
          <p className="modulo-eyebrow">OPERACIÓN DE CARTERA</p>
          <h1>{titulo}</h1>
          <p>{prestamo ? `${etiquetaPrestamo(prestamo)} · ${prestamo.sucursal ?? '—'}` : 'Seleccione el préstamo y las cuotas a registrar.'}</p>
        </header>
        <div className="tarjeta registro-cobro-contenido">
        <ol className="flujo-credito" aria-label="Progreso del registro de cobro">
          {PASOS.map((p, i) => {
            const actual = (paso === 'datos' && i === 0) || (paso === 'confirmar' && i === 1) || ((paso === 'listo' || paso === 'esperando') && i === 2)
            const hecho = (paso === 'confirmar' && i === 0) || ((paso === 'listo' || paso === 'esperando') && i < 2)
            const estado = hecho ? 'completado' : actual ? 'actual' : 'pendiente'
            return (
              <li className={`flujo-credito-paso flujo-credito-paso--${estado}`} key={p.titulo}>
                <span className="flujo-credito-indice" aria-hidden="true">{hecho ? '✓' : i + 1}</span>
                <span><strong>{p.titulo}</strong><small>{p.descripcion}</small></span>
              </li>
            )
          })}
        </ol>

        {paso === 'datos' && (
          <form id="form-cobro" className="formulario" onSubmit={revisar} noValidate>
            {!inicial && (
              <label>
                Préstamo a cobrar
                {prestamos.length > 5 && (
                  <input
                    type="search"
                    value={filtroPrestamo}
                    onChange={(e) => setFiltroPrestamo(e.target.value)}
                    placeholder="Buscar por nombre o documento…"
                    aria-label="Buscar préstamo por nombre o documento"
                  />
                )}
                <select value={prestamoId} onChange={cambiarPrestamo} required>
                  <option value="">— Seleccione un préstamo activo —</option>
                  {prestamosVisibles.map((p) => (
                    <option key={p.id} value={p.id}>
                      {etiquetaPrestamo(p)} · Capital {PEN.format(p.capitalInsoluto ?? p.principal)} · {p.sucursal ?? '—'}
                    </option>
                  ))}
                </select>
              </label>
            )}

            {prestamo && (
              <>
                {(prestamo.capitalInsoluto ?? prestamo.principal) > 0 && (
                  <p className="cargando cobranza-saldo-prestamo">
                    Capital insoluto: {PEN.format(prestamo.capitalInsoluto ?? prestamo.principal)} · Desembolsado el{' '}
                    {fecha(prestamo.desembolsadoEn)}
                  </p>
                )}

                <div className="cobranza-cronograma">
                  <div className="cobranza-cronograma-cabecera">
                    <div>
                      <h3>Cuotas del préstamo</h3>
                      <p>Marca una o varias cuotas pendientes para sumar el monto del pago.</p>
                    </div>
                    {seleccionado > 0 && (
                      <span className="cobranza-monto-sugerido">Seleccionado: {PEN.format(seleccionado)}</span>
                    )}
                  </div>
                  {cargandoCuotas ? (
                    <p className="cargando">Cargando el cronograma del cliente…</p>
                  ) : cuotas.length === 0 ? (
                    <p className="cargando">Este préstamo no tiene un cronograma de cuotas disponible.</p>
                  ) : (
                    <div className="cobranza-tabla-envoltura">
                      <table className="tabla cobranza-tabla-cuotas">
                        <thead>
                          <tr>
                            <th>Incluir</th>
                            <th>Cuota</th>
                            <th>Vencimiento</th>
                            <th>Programado</th>
                            <th>Abonado</th>
                            <th>Mora (1 % diario)</th>
                            <th>Total a pagar</th>
                            <th>Estado</th>
                          </tr>
                        </thead>
                        <tbody>
                          {cuotas.map((cuota) => (
                            <tr
                              key={cuota.numero}
                              className={cuota.numero === siguienteCuota?.numero ? 'cobranza-cuota-siguiente' : ''}
                            >
                              <td>
                                {cuota.totalAdeudado > 0 && (
                                  <input
                                    type="checkbox"
                                    aria-label={`Incluir cuota ${cuota.numero}`}
                                    checked={seleccion.includes(cuota.numero)}
                                    onChange={(e) => seleccionarCuota(cuota.numero, e.target.checked)}
                                  />
                                )}
                              </td>
                              <td>{cuota.numero}</td>
                              <td>{fechaCorta(cuota.vencimiento)}</td>
                              <td>{PEN.format(cuota.montoProgramado)}</td>
                              <td>{PEN.format(cuota.montoAbonado)}</td>
                              <td>{cuota.mora > 0 ? <span className="cobranza-mora">{PEN.format(cuota.mora)}</span> : '—'}</td>
                              <td><strong>{PEN.format(cuota.totalAdeudado)}</strong></td>
                              <td>
                                <span className={`cartera-chip cartera-chip--${estadoCuota(cuota.estado).clave}`}>
                                  {estadoCuota(cuota.estado).texto}
                                </span>
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                  <p className="cobranza-nota-cuotas">
                    {seleccion.length} cuota(s) seleccionada(s). El pago se imputa por antigüedad, por eso solo se
                    pueden seleccionar cuotas consecutivas. Puedes ajustar el monto para registrar un abono parcial.
                  </p>
                </div>
              </>
            )}

            <label>
              Monto (PEN)
              <input
                type="number"
                min="0.01"
                step="0.01"
                value={monto}
                onChange={(e) => setMonto(e.target.value)}
                disabled={cargandoCuotas || enviando}
                autoFocus
                onFocus={(e) => e.target.select()}
                required
              />
              {redondeo > 0 && (
                <span className="cobranza-monto-sugerido">
                  Redondeo a favor del cliente: − {PEN.format(redondeo)} (la cuota queda pagada)
                </span>
              )}
            </label>

            <SelectorMedio
              opciones={opcionesMedio}
              valor={medio}
              onChange={cambiarMedio}
              disabled={enviando}
            />

            {flow && (
              <label>
                Correo del pagador (Flow le envía el código de pago){flowConfig?.emailPorDefecto ? ' — opcional' : ''}
                <input type="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="cliente@correo.com" disabled={enviando} />
              </label>
            )}

            {medio === 'TRANSFERENCIA' && RECEPTOR.cci && (
              <div className="aviso cobranza-receptor">
                <strong>Cuenta para la transferencia — {EMPRESA}</strong>
                <span>Titular: {RECEPTOR.titular || '—'} · Banco: {RECEPTOR.banco || '—'}</span>
                <span>CCI: {RECEPTOR.cci}</span>
              </div>
            )}

            {enLinea && (
              <label>
                Correo del pagador (lo exige la pasarela)
                <input type="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="cliente@correo.com" required disabled={enviando} />
              </label>
            )}

            {requiereReferencia && (
              <label>
                {medio === 'YAPE' ? 'Número de operación Yape' : 'Número de operación de la transferencia'}
                <input
                  type="text"
                  value={referencia}
                  onChange={(e) => setReferencia(e.target.value)}
                  placeholder={medio === 'YAPE' ? 'N.° de operación del Yape' : 'N.° de operación que figura en el voucher'}
                  required
                  disabled={enviando}
                />
              </label>
            )}

            {error && <div className="aviso aviso-error cobranza-aviso-formulario">{error}</div>}
            {prestamos.length === 0 && (
              <p className="cargando cobranza-aviso-formulario">No hay préstamos activos en tu sucursal para cobrar.</p>
            )}
          </form>
        )}

        {paso === 'confirmar' && prestamo && (
          <div className="cobranza-confirmacion">
            <p className="cobranza-confirmacion-nota">
              {medio === 'EFECTIVO'
                ? 'El efectivo se confirma al registrarlo y el saldo se actualiza de inmediato.'
                : flow
                  ? 'Se abrirá la página de pago de Flow en otra pestaña con el QR: el cliente lo escanea con Yape, Plin o su banca móvil y confirma el pago. El pago se confirma solo cuando Flow lo notifica.'
                  : enLinea
                    ? 'Los datos se ingresan en el formulario seguro de la pasarela; al aprobarse el cargo el pago queda confirmado.'
                    : 'Yape y transferencia quedan pendientes hasta que se verifique el abono en el banco; el saldo y el comprobante se generan al confirmar.'}
            </p>
            <dl className="datos cobranza-confirmacion-datos">
              <div><dt>Préstamo</dt><dd>{etiquetaPrestamo(prestamo)}</dd></div>
              <div><dt>Sucursal</dt><dd>{prestamo.sucursal ?? '—'}</dd></div>
              <div><dt>Cuotas incluidas</dt><dd>{seleccion.length ? seleccion.join(', ') : 'Abono a cuenta (sin selección)'}</dd></div>
              <div><dt>Monto</dt><dd>{PEN.format(Number(monto))}</dd></div>
              <div><dt>Medio</dt><dd>{nombreMedioElegido}</dd></div>
              {requiereReferencia && <div><dt>Referencia</dt><dd>{referencia.trim()}</dd></div>}
              <div><dt>Saldo restante</dt><dd>{PEN.format(Math.max(0, Math.round((saldoPendiente - Number(monto) - redondeo) * 100) / 100))}</dd></div>
            </dl>
            {enLinea && (
              <PagoEnLinea
                opcion={enLinea}
                monto={Number(monto)}
                email={email.trim()}
                enviando={enviando}
                onToken={confirmarEnLinea}
                onFallo={(mensaje) => setDialogo({ titulo: 'Pago en línea no completado', mensaje })}
              />
            )}
          </div>
        )}

        {paso === 'esperando' && orden && (
          <div className="cobranza-confirmacion cobranza-flow">
            <p className="tarjeta-eyebrow">{EMPRESA}</p>
            <h2>Cobro de {PEN.format(orden.monto)}</h2>
            <ol>
              <li>En la pestaña de Flow se muestra el <strong>QR</strong> de pago. Si Flow pide elegir un medio, elija el QR interoperable (o PagoEfectivo).</li>
              <li>El cliente escanea el QR con Yape, Plin o la app de su banco, revisa el monto y confirma el pago.</li>
              <li>Con PagoEfectivo también puede pagar con el código CIP en su banca móvil (pago de servicios) o en un agente.</li>
            </ol>
            <p className="cargando" aria-live="polite">
              Estado: {orden.estado === 'PENDIENTE' ? 'esperando el pago…' : orden.estado}
            </p>
            <a className="btn btn-secundario" href={orden.urlPago} target="_blank" rel="noreferrer">
              Abrir de nuevo la página de pago
            </a>
          </div>
        )}

        {paso === 'listo' && resultado && (
          <div className="cobranza-confirmacion">
            <p className="aviso aviso-ok">
              {resultado.idempotente
                ? 'Este cobro ya estaba registrado: no se duplicó.'
                : resultado.pago.estado === 'CONFIRMADO'
                  ? `Cobro de ${PEN.format(resultado.pago.monto)} registrado y confirmado.`
                  : `Cobro de ${PEN.format(resultado.pago.monto)} registrado: queda pendiente hasta verificar el abono en el banco.`}
            </p>
            <p className="cargando">
              Cada cobro confirmado se aplica primero a la mora, luego al capital y a los intereses, y genera un comprobante para el cliente.
            </p>
            {resultado.flow && (
              <p className="cargando">
                Pagado por Flow{resultado.flow.medioPago ? ` (${resultado.flow.medioPago})` : ''} · Orden {resultado.flow.flowOrder}
              </p>
            )}
            {resultado.pago.estado === 'PENDIENTE_VERIFICACION' && (
              <ValidarVoucher
                pagoId={resultado.pago.id}
                medio={resultado.pago.medio ?? medio}
                onValidado={(v) => {
                  setResultado((actual) => ({ ...actual, pago: { ...actual.pago, estado: v.estado } }))
                  onRegistrado?.(resultado.pago)
                }}
              />
            )}
            {resultado.pago.estado === 'CONFIRMADO' && (
              <button type="button" className="btn" autoFocus onClick={() => navegar(`/comprobantes/${resultado.pago.id}`)}>
                Ver e imprimir comprobante
              </button>
            )}
          </div>
        )}
          <footer className="registro-cobro-acciones">
            {paso === 'datos' && (
              <button type="button" className="btn btn-secundario" onClick={onCerrar} disabled={enviando}>Cancelar</button>
            )}
            {paso === 'datos' && (
              <button type="submit" form="form-cobro" className="btn" disabled={enviando || cargandoCuotas}>Revisar y confirmar</button>
            )}
            {paso === 'confirmar' && (
              <button type="button" className="btn btn-secundario" onClick={() => setPaso('datos')} disabled={enviando}>Volver a modificar</button>
            )}
            {paso === 'confirmar' && !enLinea && (
              <button type="button" className="btn" onClick={confirmar} disabled={enviando} autoFocus>
                {enviando ? 'Registrando…' : flow ? 'Generar cobro en Flow' : 'Confirmar registro'}
              </button>
            )}
            {paso === 'esperando' && (
              <button type="button" className="btn btn-secundario" onClick={onCerrar}>Salir (si el cliente paga, el cobro aparece en el historial de Cobranza)</button>
            )}
            {paso === 'listo' && <button type="button" className="btn" onClick={onCerrar}>Listo</button>}
          </footer>
        </div>
      </section>

      {dialogo && (
        <Dialogo
          tipo="advertencia"
          titulo={dialogo.titulo}
          mensaje={dialogo.mensaje}
          textoAceptar="Entendido"
          onAceptar={() => {
            setDialogo(null)
            setPaso('datos')
          }}
        />
      )}
    </>
  )
}
