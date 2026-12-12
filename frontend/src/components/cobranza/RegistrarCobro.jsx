import { useRef, useState } from 'react'
import Dialogo from '../ui/Dialogo.jsx'
import { useEffect } from 'react'
import { useNavigate } from 'react-router-dom'
import { registrarPago } from '../../services/pagos.js'
import { cobrarConTarjeta, configuracionPasarela, obtenerTokenTarjeta } from '../../services/pasarela.js'
import { buscarPrestatario, obtenerHistorial } from '../../services/consulta.js'
import { normalizarCuotas } from '../../utils/cobranza.js'

const PEN = new Intl.NumberFormat('es-PE', { style: 'currency', currency: 'PEN' })

const NOMBRE_MEDIO = { EFECTIVO: 'Efectivo', YAPE: 'Yape', TRANSFERENCIA: 'Transferencia', PASARELA: 'Tarjeta (Culqi)' }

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
export default function RegistrarCobro({ prestamos, prestamoInicial, onRegistrado, onCerrar }) {
  const inicial = prestamos.find((p) => p.id === prestamoInicial) ?? null
  const cuotasIniciales = inicial?.cuotas ?? []
  const siguienteInicial = cuotasIniciales.find((c) => c.totalAdeudado > 0)

  const [paso, setPaso] = useState('datos')
  const [prestamoId, setPrestamoId] = useState(inicial?.id ?? '')
  const [cuotas, setCuotas] = useState(cuotasIniciales)
  const [cargandoCuotas, setCargandoCuotas] = useState(false)
  const [seleccion, setSeleccion] = useState(siguienteInicial ? [siguienteInicial.numero] : [])
  const [monto, setMonto] = useState(siguienteInicial ? siguienteInicial.totalAdeudado.toFixed(2) : '')
  const [medio, setMedio] = useState('EFECTIVO')
  const [referencia, setReferencia] = useState('')
  const [email, setEmail] = useState('')
  const [pasarela, setPasarela] = useState(null)
  const navegar = useNavigate()
  const [error, setError] = useState(null)
  const [enviando, setEnviando] = useState(false)
  const [dialogo, setDialogo] = useState(null)
  const [resultado, setResultado] = useState(null)
  // RN-31: mismo cobro reenviado -> un solo pago (se renueva tras cada cobro).
  const [claveIdempotencia, setClaveIdempotencia] = useState(() => crypto.randomUUID())
  const solicitudCuotas = useRef(0)

  useEffect(() => {
    configuracionPasarela().then((r) => r.ok && setPasarela(r.data))
  }, [])

  const prestamo = prestamos.find((p) => p.id === prestamoId) ?? inicial
  const cuotasPendientes = cuotas.filter((c) => c.totalAdeudado > 0)
  const seleccionado = cuotasPendientes
    .filter((c) => seleccion.includes(c.numero))
    .reduce((total, c) => total + c.totalAdeudado, 0)
  const saldoPendiente = cuotas.reduce((total, c) => total + c.totalAdeudado, 0)
  const siguienteCuota = cuotasPendientes[0]
  const requiereReferencia = medio === 'TRANSFERENCIA' || medio === 'YAPE'
  const tarjeta = medio === 'PASARELA'
  // Saldo restante tras el pago registrado (para distinguir pago total vs abono).
  const saldoRestante = resultado?.pago
    ? Math.max(0, Math.round((saldoPendiente - Number(resultado.pago.monto)) * 100) / 100)
    : 0
  const pagoTotal = saldoRestante <= 0.005

  function aplicarCuotas(lista) {
    const sig = lista.find((c) => c.totalAdeudado > 0)
    setCuotas(lista)
    setSeleccion(sig ? [sig.numero] : [])
    setMonto(sig ? sig.totalAdeudado.toFixed(2) : '')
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
    setMonto(total ? total.toFixed(2) : '')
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
    if (tarjeta && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) {
      setError('Ingrese un correo válido para el pago con tarjeta.')
      return
    }
    setError(null)
    setPaso('confirmar')
  }

  async function confirmar() {
    setEnviando(true)
    try {
      let respuesta
      if (tarjeta) {
        // Culqi Checkout genera el token en el navegador; el cargo lo hace el servidor.
        let tokenId
        if (pasarela.modo === 'simulada') {
          // Modo demostración: no hay formulario de tarjeta ni dinero real.
          tokenId = `tkn_sim_${crypto.randomUUID().replaceAll('-', '')}`
        } else {
          try {
            tokenId = await obtenerTokenTarjeta({ publicKey: pasarela.publicKey, monto: Number(monto), titulo: 'Pago de préstamo' })
          } catch (e) {
            setDialogo({ titulo: 'Pago con tarjeta no completado', mensaje: e.message })
            return
          }
        }
        const cobro = await cobrarConTarjeta({
          prestamoId, monto: Number(monto), tokenId, email: email.trim(), idempotencyKey: claveIdempotencia,
        })
        if (!cobro.ok) {
          setDialogo({ titulo: 'No se pudo cobrar con tarjeta', mensaje: cobro.error.message })
          return
        }
        respuesta = { ok: true, data: { pago: { id: cobro.data.pagoId, estado: 'CONFIRMADO', monto: Number(monto) }, idempotente: cobro.data.idempotente } }
      } else {
        respuesta = await registrarPago({
          prestamoId,
          monto: Number(monto),
          medio,
          referencia: requiereReferencia ? referencia.trim() : '',
          idempotencyKey: claveIdempotencia,
        })
      }
      if (!respuesta.ok) {
        setDialogo({
          titulo: 'No se pudo registrar el cobro',
          mensaje: respuesta.error.message,
        })
        return
      }
      const { pago, idempotente } = respuesta.data
      setResultado({ pago, idempotente, comprobante: respuesta.data.comprobante ?? null })
      setPaso('listo')
      setClaveIdempotencia(crypto.randomUUID())
      onRegistrado?.(pago)
    } finally {
      setEnviando(false)
    }
  }

  const titulo = paso === 'datos'
    ? 'Registrar cobro'
    : paso === 'confirmar'
      ? 'Confirmación del cobro'
      : 'Cobro registrado'

  return (
    <>
      <section className="pagina registro-cobro" aria-busy={enviando || cargandoCuotas}>
        <header className="pagina-cabecera">
          <p className="modulo-eyebrow">OPERACIÓN DE CARTERA</p>
          <h1>{titulo}</h1>
          <p>{prestamo ? `${etiquetaPrestamo(prestamo)} · ${prestamo.sucursal ?? '—'}` : 'Seleccione el préstamo y las cuotas a registrar.'}</p>
        </header>
        <div className="tarjeta registro-cobro-contenido">
        <ol className="flujo-credito" aria-label="Progreso del registro de cobro">
          {PASOS.map((p, i) => {
            const actual = (paso === 'datos' && i === 0) || (paso === 'confirmar' && i === 1) || (paso === 'listo' && i === 2)
            const hecho = (paso === 'confirmar' && i === 0) || (paso === 'listo' && i < 2)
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
                <select value={prestamoId} onChange={cambiarPrestamo} required>
                  <option value="">— Seleccione un préstamo activo —</option>
                  {prestamos.map((p) => (
                    <option key={p.id} value={p.id}>
                      {etiquetaPrestamo(p)} · Saldo {PEN.format(p.capitalInsoluto ?? p.principal)} · {p.sucursal ?? '—'}
                    </option>
                  ))}
                </select>
              </label>
            )}

            {prestamo && (
              <>
                <p className="cargando cobranza-saldo-prestamo">
                  Capital insoluto: {PEN.format(prestamo.capitalInsoluto ?? prestamo.principal)} · Desembolsado el{' '}
                  {fecha(prestamo.desembolsadoEn)} · Estado {prestamo.estado ?? '—'}
                </p>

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
                              <td>{cuota.vencimiento}</td>
                              <td>{PEN.format(cuota.montoProgramado)}</td>
                              <td>{PEN.format(cuota.montoAbonado)}</td>
                              <td>{cuota.mora > 0 ? <span className="cobranza-mora">{PEN.format(cuota.mora)}</span> : '—'}</td>
                              <td><strong>{PEN.format(cuota.totalAdeudado)}</strong></td>
                              <td>
                                <span className={`cobranza-estado-cuota cobranza-estado-cuota--${cuota.estado.toLowerCase()}`}>
                                  {cuota.estado}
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
            </label>

            <label>
              Medio
              <select value={medio} onChange={(e) => setMedio(e.target.value)} disabled={enviando}>
                <option value="EFECTIVO">Efectivo</option>
                <option value="YAPE">Yape</option>
                <option value="TRANSFERENCIA">Transferencia</option>
                {pasarela?.habilitada && (
                  <option value="PASARELA">{pasarela.modo === 'simulada' ? 'Tarjeta (simulado)' : 'Tarjeta (Culqi)'}</option>
                )}
              </select>
            </label>

            {tarjeta && (
              <label>
                Correo del pagador (para el recibo de la tarjeta)
                <input type="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="cliente@correo.com" required disabled={enviando} />
              </label>
            )}

            {requiereReferencia && (
              <label>
                {medio === 'YAPE' ? 'Número de operación Yape' : 'Referencia del abono'}
                <input
                  type="text"
                  value={referencia}
                  onChange={(e) => setReferencia(e.target.value)}
                  placeholder={medio === 'YAPE' ? 'N.° de operación del Yape' : 'CCI, operación o voucher'}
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
                : tarjeta
                  ? (pasarela?.modo === 'simulada'
                    ? 'Modo demostración: el cobro con tarjeta se simula, no se mueve dinero real. El pago queda confirmado y se emite el comprobante.'
                    : 'Se abrirá el formulario seguro de Culqi para ingresar la tarjeta; al aprobarse el cargo el pago queda confirmado.')
                  : 'Yape y transferencia quedan pendientes de verificación del abono; el saldo y el comprobante se generan al confirmar (RN-23).'}
            </p>
            <dl className="datos cobranza-confirmacion-datos">
              <div><dt>Préstamo</dt><dd>{etiquetaPrestamo(prestamo)}</dd></div>
              <div><dt>Sucursal</dt><dd>{prestamo.sucursal ?? '—'}</dd></div>
              <div><dt>Cuotas incluidas</dt><dd>{seleccion.length ? seleccion.join(', ') : 'Abono a cuenta (sin selección)'}</dd></div>
              <div><dt>Monto</dt><dd>{PEN.format(Number(monto))}</dd></div>
              <div><dt>Medio</dt><dd>{NOMBRE_MEDIO[medio]}</dd></div>
              {requiereReferencia && <div><dt>Referencia</dt><dd>{referencia.trim()}</dd></div>}
              <div><dt>Saldo restante</dt><dd>{PEN.format(Math.max(0, Math.round((saldoPendiente - Number(monto)) * 100) / 100))}</dd></div>
            </dl>
          </div>
        )}

        {paso === 'listo' && resultado && (
          <div className="cobranza-confirmacion">
            <p className="aviso aviso-ok">
              {resultado.idempotente
                ? 'Este cobro ya estaba registrado: no se duplicó (idempotencia).'
                : resultado.pago.estado === 'CONFIRMADO'
                  ? pagoTotal
                    ? `Cobro de ${PEN.format(resultado.pago.monto)} registrado y confirmado. El préstamo quedó PAGADO (visible en Cartera → «Ver pagados»).`
                    : `Cobro de ${PEN.format(resultado.pago.monto)} registrado y confirmado. Abono parcial: saldo restante ${PEN.format(saldoRestante)}.`
                  : `Cobro de ${PEN.format(resultado.pago.monto)} registrado: aguarda verificación del abono.`}
            </p>
            <p className="cargando">
              Cada cobro confirmado se aplica primero a la mora, luego al capital y a los intereses, y genera un comprobante para el cliente.
            </p>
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
            {paso === 'confirmar' && (
              <button type="button" className="btn" onClick={confirmar} disabled={enviando} autoFocus>{enviando ? 'Registrando…' : 'Confirmar registro'}</button>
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
