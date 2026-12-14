import { resumirCronograma } from '../../utils/tablaCuotas.js'
import { fechaCorta } from '../../utils/formatos.js'
import { estadoCuota } from '../../utils/estadosCuota.js'
import '../cartera/cartera.css'
import { useEffect, useMemo, useRef, useState } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { useAuth } from '../../context/AuthContext.jsx'
import Tarjeta from '../../components/ui/Tarjeta.jsx'
import HistorialPrestamosModal from './HistorialPrestamosModal.jsx'
import Alerta from '../../components/ui/Alerta.jsx'
import Boton from '../../components/ui/Boton.jsx'
import Spinner from '../../components/ui/Spinner.jsx'
import TablaDatos from '../../components/ui/TablaDatos.jsx'
import PrestamoForm from '../../components/prestamo/PrestamoForm.jsx'
import RevisionPresencial from '../../components/identidad/RevisionPresencial.jsx'
import TarjetaElegibilidad from '../../components/elegibilidad/TarjetaElegibilidad.jsx'
import { listarPrestatarios, obtenerHistorial } from '../../services/consulta.js'
import { estadoCuota as estadoCuotaDerivado } from '../../utils/cobranza.js'
import { soles } from '../../utils/dinero.js'
import { descargarContrato } from '../../utils/contrato.js'
import { obtenerConfiguracion } from '../../services/configuracion.js'
import { obtenerContrato } from '../../services/documentos.js'
import './consulta.css'

const MOTIVOS_BLOQUEO = {
  MOROSO: 'El prestatario tiene cuotas vencidas en mora.',
  EXTRAJUDICIAL: 'Tiene un expediente de cobranza extrajudicial abierto.',
  BLOQUEADO_INCIDENCIA_IDENTIDAD: 'Tiene una incidencia de identidad pendiente.',
  BLOQUEADO_REPRESENTANTE_CON_CREDITO_EMPRESA:
    'Representante de una empresa con crédito vigente: no puede tomar un préstamo personal.',
  BLOQUEADO_REPRESENTACION_EMPRESA:
    'Empresa sin representante con DNI validado y facultades comprobadas.',
  BLOQUEADO_TITULAR_RUC10: 'Verifica el DNI y las facultades acreditadas del titular del RUC 10.',
  DNI_REVISION_PRESENCIAL_PENDIENTE: 'Se requiere la revisión presencial del DNI de hoy.',
  BLOQUEADO_AUDITADO: 'La ficha está bloqueada por decisión autorizada.',
}

function nombreCompleto(prestatario) {
  return prestatario?.identidad?.nombreCompleto ?? prestatario?.identidad?.razonSocial ?? 'Sin nombre registrado'
}

function documentoDe(prestatario) {
  return prestatario?.identidad?.dni ?? prestatario?.identidad?.ruc ?? '—'
}

function fechaHora(valor) {
  return valor ? new Date(valor).toLocaleString('es-PE', { dateStyle: 'short', timeStyle: 'short' }) : '—'
}

const ESTADOS_PRESTAMO = {
  ACTIVO: { badge: 'ok', texto: 'Activo', detalle: 'Tiene saldo pendiente y permite registrar cobros.' },
  PAGADO: { badge: 'ok', texto: 'Pagado', detalle: 'El préstamo ya no tiene saldo pendiente.' },
  ANULADO_SIN_DESEMBOLSO: { badge: 'error', texto: 'Anulado sin desembolso', detalle: 'No se desembolsó el préstamo; no corresponde registrar cobros.' },
}

function estadoPrestamo(estado) {
  return ESTADOS_PRESTAMO[estado] ?? {
    badge: 'muted',
    texto: estado ?? 'Sin estado',
    detalle: 'Este estado no permite registrar cobros desde el expediente.',
  }
}

function PrestamoFila({ prestamo, cliente, expandido, onAlternar, onCobrar }) {
  const [errorPdf, setErrorPdf] = useState(false)
  const { sucursal, principal, tea, fechaOriginacion, estado, desembolso } = prestamo
  const cuotas = prestamo.cuotas ?? []
  const pagos = prestamo.pagos ?? []
  const interesTotal = cuotas.reduce((total, cuota) => total + Number(cuota.interesProgramado ?? 0), 0)
  const totalProgramado = cuotas.reduce((total, cuota) => total + Number(cuota.totalProgramado ?? 0), 0)
  const saldoPendiente = cuotas.reduce((total, c) => total + Number(c.saldo), 0)
  const cobrable = estado === 'ACTIVO' && saldoPendiente > 0.005
  const resumen = resumirCronograma(cuotas)
  const estadoActual = estadoPrestamo(estado)

  return (
    <>
      <tr className="consulta-fila" onClick={onAlternar}>
        <td className="consulta-expandir">
          <button
            type="button"
            className="consulta-expandir-boton"
            aria-expanded={expandido}
            aria-label={expandido ? 'Ocultar cuotas del préstamo' : 'Ver cuotas del préstamo'}
            onClick={(e) => { e.stopPropagation(); onAlternar() }}
          >
            {expandido ? '▾' : '▸'}
          </button>
        </td>
        <td>{sucursal ?? '—'}</td>
        <td><strong>{soles(principal)}</strong></td>
        <td>{cuotas.length > 1 ? `${cuotas.length} cuotas` : '30 días'}</td>
        <td>{(Number(tea) * 100).toFixed(2)} %</td>
        <td>{fechaCorta(fechaOriginacion)}</td>
        <td>
          <span className={`consulta-badge consulta-badge--${estadoActual.badge}`} title={estadoActual.detalle}>
            {estadoActual.texto}
          </span>
        </td>
        <td>{soles(saldoPendiente)}</td>
      </tr>
      {expandido && (
        <tr className="consulta-detalle">
          <td colSpan={8}>
            <div className="consulta-detalle-cabecera">
              <h4>Cuotas del préstamo</h4>
              <Boton type="button" variante="secundario" onClick={async () => {
                setErrorPdf(false)
                try {
                  // Si la firma no se puede cargar, el PDF sale con la línea en blanco.
                  const [configuracion, contrato] = await Promise.all([obtenerConfiguracion(), obtenerContrato(prestamo.id)])
                  await descargarContrato(
                    prestamo, cliente,
                    configuracion.ok ? configuracion.data.firma : null,
                    contrato.ok ? contrato.data.firmaPrestatario ?? null : null,
                  )
                } catch { setErrorPdf(true) }
              }}>
                Descargar borrador PDF
              </Boton>
              {cobrable && (
                <Boton
                  type="button"
                  onClick={(evento) => {
                    evento.stopPropagation()
                    onCobrar()
                  }}
                >
                  Registrar cobro
                </Boton>
              )}
            </div>
            {errorPdf && <Alerta tipo="error">No se pudo generar el PDF. Inténtelo nuevamente.</Alerta>}
            {prestamo.representante && <p>Representante registrado: {prestamo.representante.nombre} · DNI {prestamo.representante.dni} · Evidencia: {prestamo.representante.evidenciaReferencia}</p>}
            <div className={`consulta-estado-prestamo consulta-estado-prestamo--${estadoActual.badge}`}>
              <span>Estado del préstamo</span>
              <strong>{estadoActual.texto}</strong>
              <small>{cobrable ? 'Cobro habilitado mientras exista saldo pendiente.' : estadoActual.detalle}</small>
            </div>
            {cuotas.length > 0 && (
              <div className="consulta-interes-resumen" aria-label="Resumen de intereses del préstamo">
                <span>Interés total calculado <strong>{soles(interesTotal)}</strong></span>
                <span>Total del cronograma <strong>{soles(totalProgramado)}</strong></span>
                <small>TEA fija {(Number(tea) * 100).toFixed(2)} %</small>
              </div>
            )}
            {desembolso && (
              <p className="consulta-desembolso">
                Desembolsado {soles(desembolso.importe)} · {desembolso.metodo}
                {desembolso.referencia ? ` · Ref. ${desembolso.referencia}` : ''} ·{' '}
                {fechaCorta(desembolso.fecha)}
              </p>
            )}
            {cuotas.length === 0 ? (
              <p className="consulta-vacio">Este préstamo no tiene un cronograma de cuotas disponible.</p>
            ) : (
              <>
              <p className="consulta-progreso" role="status">
                <strong>{resumen.pagadas}</strong> de {cuotas.length} cuotas pagadas
                {resumen.vencidas > 0 && <> · <span className="consulta-progreso--vencidas">{resumen.vencidas} vencida{resumen.vencidas === 1 ? '' : 's'}</span></>}
                {' '}· Saldo {soles(saldoPendiente)}
              </p>
              <div className="consulta-tabla-envoltura consulta-cronograma-scroll">
                <table className="consulta-cronograma">
                  <thead>
                    <tr>
                      <th scope="col">N.º</th>
                      <th scope="col">Vencimiento</th>
                      <th scope="col">Capital</th>
                      <th scope="col">Interés</th>
                      <th scope="col">Total</th>
                      <th scope="col">Abonado</th>
                      <th scope="col">Saldo</th>
                      <th scope="col">Estado</th>
                    </tr>
                  </thead>
                  <tbody>
                    {cuotas.map((c) => {
                      const estadoCuotaActual = estadoCuotaDerivado(c)
                      return (
                        <tr key={c.numero}>
                          <td>{c.numero}</td>
                          <td>{fechaCorta(c.vencimiento)}</td>
                          <td>{soles(c.capitalProgramado)}</td>
                          <td>{soles(c.interesProgramado)}</td>
                          <td>{soles(c.totalProgramado)}</td>
                          <td>{soles(c.abonado)}</td>
                          <td><strong>{soles(c.saldo)}</strong></td>
                          <td>
                            <span className={`cartera-chip cartera-chip--${estadoCuota(estadoCuotaActual).clave}`}>
                              {estadoCuota(estadoCuotaActual).texto}
                            </span>
                          </td>
                        </tr>
                      )
                    })}
                  </tbody>
                </table>
              </div>
              </>
            )}

            <h4>Pagos del préstamo ({pagos.length})</h4>
            {pagos.length === 0 ? (
              <p className="consulta-vacio">Sin cobros registrados para este préstamo.</p>
            ) : (
              <ul className="consulta-timeline">
                {pagos.map((pago) => (
                  <li key={pago.id}>
                    <span className="consulta-timeline-fecha">{fechaHora(pago.confirmadoEn ?? pago.registradoEn)}</span>
                    <strong>{soles(pago.monto)}</strong>
                    <span>{pago.medio}</span>
                    {pago.referencia && <span className="consulta-ref">Ref. {pago.referencia}</span>}
                    <span
                      className={`consulta-badge consulta-badge--${pago.estado === 'CONFIRMADO' ? 'ok' : pago.estado === 'RECHAZADO' || pago.estado === 'REVERSADO' ? 'muted' : 'info'}`}
                    >
                      {pago.estado}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </td>
        </tr>
      )}
    </>
  )
}

export default function ConsultaPage() {
  const { usuario } = useAuth()
  const navegar = useNavigate()
  const [searchParams] = useSearchParams()
  const filtroURL = searchParams.get('q') ?? searchParams.get('dni') ?? searchParams.get('ruc') ?? ''
  const filtro = filtroURL
  // Solo se lee al entrar: ?abrir=<id> reabre el expediente tras cobrar desde él.
  const abrirURL = useRef(searchParams.get('abrir') ?? '').current
  const [prestatarios, setPrestatarios] = useState([])
  const [cargando, setCargando] = useState(true)
  const [error, setError] = useState(null)
  const [errorDetalle, setErrorDetalle] = useState(null)
  const [seleccion, setSeleccion] = useState(null)
  const [cargandoHistorial, setCargandoHistorial] = useState(false)
  const [pestana, setPestana] = useState('prestamos')
  const [verHistorial, setVerHistorial] = useState(false)
  const [expandido, setExpandido] = useState(null)
  const [revisionDni, setRevisionDni] = useState(0)
  const solicitud = useRef(0)

  useEffect(() => {
    let vigente = true
    async function cargar() {
      const respuesta = await listarPrestatarios()
      if (!vigente) return
      if (respuesta.ok) {
        setPrestatarios(respuesta.data)
        // Volver de cobrar: se reabre el expediente del cliente (pestaña de pagos).
        const abrir = abrirURL && respuesta.data.find((p) => p.id === abrirURL)
        if (abrir) abrirPrestatario(abrir, 'pagos')
      } else setError(respuesta.error)
      setCargando(false)
    }
    cargar()
    return () => { vigente = false }
  }, [abrirURL])

  async function abrirPrestatario(prestatario, modo) {
    const idSolicitud = ++solicitud.current
    setError(null)
    setErrorDetalle(null)
    setCargandoHistorial(true)
    setExpandido(null)
    setPestana(modo === 'prestamo' ? 'originacion' : 'pagos')
    setSeleccion({ prestatario, modo, historial: null })
    const respuesta = await obtenerHistorial(prestatario.id)
    if (idSolicitud !== solicitud.current) return
    setCargandoHistorial(false)
    if (!respuesta.ok) {
      setErrorDetalle(respuesta.error)
      return
    }
    setSeleccion({ prestatario, modo, historial: respuesta.data })
  }

  function cerrarDetalle() {
    solicitud.current += 1
    setSeleccion(null)
    setCargandoHistorial(false)
    setErrorDetalle(null)
    setExpandido(null)
    setVerHistorial(false)
  }

  async function actualizarHistorial() {
    if (!seleccion?.prestatario) return
    const respuesta = await obtenerHistorial(seleccion.prestatario.id)
    if (respuesta.ok) {
      setSeleccion((actual) => actual
        ? { ...actual, historial: respuesta.data }
        : actual)
    }
  }

  const historial = seleccion?.historial
  const cliente = historial?.prestatario
  const elegibilidad = historial?.elegibilidad
  const prestamos = useMemo(() => historial?.prestamos ?? [], [historial])
  const expedientes = historial?.expedientes ?? []
  const pagos = prestamos
    .flatMap((p) => (p.pagos ?? []).map((pago) => ({ ...pago, prestamo: p })))
    .sort((a, b) => String(b.confirmadoEn ?? b.registradoEn).localeCompare(String(a.confirmadoEn ?? a.registradoEn)))

  const pestanas = [
    ...(seleccion?.modo === 'prestamo' ? [{ id: 'originacion', texto: 'Nuevo préstamo' }] : []),
    { id: 'prestamos', texto: `Préstamos (${prestamos.length})` },
    { id: 'pagos', texto: `Pagos (${pagos.length})` },
    { id: 'expedientes', texto: `Expedientes (${expedientes.length})` },
  ]

  return (
    <section className="pagina consulta">
      <header className="pagina-cabecera">
        <p className="modulo-eyebrow">EXPEDIENTES</p>
        <h1>Directorio y vista 360</h1>
        <p>Encuentra por nombre, DNI o RUC y consulta el contexto de crédito, cupo y pagos de cada cliente.</p>
      </header>

      {error && <Alerta tipo="error">{error.message}</Alerta>}

      {!seleccion && <Tarjeta className="consulta-directorio" titulo={`Expedientes registrados (${prestatarios.length})`}>
        {cargando ? (
          <p className="consulta-cargando"><Spinner /> Cargando directorio de clientes...</p>
        ) : prestatarios.length === 0 ? (
          <p className="consulta-vacio">Aun no hay prestatarios registrados.</p>
        ) : (
          <TablaDatos
            filas={prestatarios}
            busquedaInicial={filtro}
            columnas={['Cliente', 'Documento', 'Tipo', 'Estado', 'Acciones']}
            clave={(p) => p.id}
            buscarEn={(p) => `${nombreCompleto(p)} ${documentoDe(p)} ${p.tipo} ${p.estadoFicha}`}
            filtros={[
              { id: 'tipo', etiqueta: 'Tipo', opciones: [{ valor: 'EMPRESA', etiqueta: 'Empresa' }, { valor: 'PERSONA_NATURAL', etiqueta: 'Persona natural' }], coincide: (p, valor) => p.tipo === valor },
              { id: 'estado', etiqueta: 'Estado', opciones: [...new Set(prestatarios.map((p) => p.estadoFicha).filter(Boolean))].map((valor) => ({ valor, etiqueta: valor })), coincide: (p, valor) => p.estadoFicha === valor },
            ]}
            className="consulta-tabla consulta-tabla-directorio"
            textoVacio="No hay clientes que coincidan con el filtro."
            renderFila={(p) => (
                  <tr key={p.id}>
                    <td><strong>{nombreCompleto(p)}</strong></td>
                    <td>{documentoDe(p)}</td>
                    <td>{p.tipo === 'EMPRESA' ? 'Empresa' : 'Persona natural'}</td>
                    <td><span className="consulta-badge consulta-badge--muted">{p.estadoFicha}</span></td>
                    <td>
                      <div className="consulta-acciones-fila">
                        <Boton
                          type="button"
                          variante="secundario"
                          onClick={() => abrirPrestatario(p, 'pagos')}
                          disabled={cargandoHistorial}
                        >Consultar pagos</Boton>
                        <Boton
                          type="button"
                          onClick={() => abrirPrestatario(p, 'prestamo')}
                          disabled={cargandoHistorial}
                        >Nuevo préstamo</Boton>
                      </div>
                    </td>
                  </tr>
            )}
          />
        )}
      </Tarjeta>}

      {seleccion && (
        <section className="consulta-expediente-pagina" aria-busy={cargandoHistorial}>
          <header className="pagina-cabecera consulta-expediente-cabecera">
            <div><p className="modulo-eyebrow">{seleccion.modo === 'pagos' ? 'EXPEDIENTE 360' : 'ORIGINACIÓN'}</p><h1>{nombreCompleto(seleccion.prestatario)}</h1><p>{documentoDe(seleccion.prestatario)}</p></div>
            <div className="consulta-expediente-acciones">
              {seleccion.modo === 'pagos' && historial && (
                <Boton type="button" onClick={() => setVerHistorial(true)}>Ver historial de préstamos</Boton>
              )}
              <Boton type="button" variante="secundario" onClick={cerrarDetalle}>Volver al directorio</Boton>
            </div>
          </header>
          {verHistorial && historial && (
            <HistorialPrestamosModal
              prestamos={prestamos}
              nombre={nombreCompleto(seleccion.prestatario)}
              onVerContrato={(id) => navegar(`/contratos/${id}`)}
              onCerrar={() => setVerHistorial(false)}
            />
          )}
          <Tarjeta>
          {errorDetalle && <Alerta tipo="error">{errorDetalle.message}</Alerta>}
          {cargandoHistorial && <p className="consulta-cargando"><Spinner /> Cargando datos del cliente...</p>}

          {historial && cliente && (
            <>
              <div className="ficha-resumen">
                <div className="consulta-cabecera">
                  <div>
                    <h3>{nombreCompleto({ identidad: cliente.identidad })}</h3>
                    <p className="consulta-documento">
                      {cliente.tipo === 'PERSONA_NATURAL' ? 'DNI' : 'RUC'} {documentoDe({ identidad: cliente.identidad })}
                      {' · '}Ficha {cliente.estadoFicha}
                      {cliente.tipo === 'EMPRESA' && cliente.identidad?.estadoRuc ? ` · RUC ${cliente.identidad.estadoRuc}` : ''}
                    </p>
                    <span className={`consulta-badge consulta-badge--${elegibilidad?.clasificacion === 'NUEVO' ? 'ok' : 'info'}`}>
                      {elegibilidad?.clasificacion ?? '—'}
                    </span>
                  </div>
                  <dl className="consulta-cupo">
                    <div><dt>Límite</dt><dd>{soles(elegibilidad?.limite ?? 0)}</dd></div>
                    <div><dt>Ocupado</dt><dd>{soles(elegibilidad?.ocupado ?? 0)}</dd></div>
                    <div className="consulta-cupo-disponible"><dt>Disponible</dt><dd>{soles(elegibilidad?.disponible ?? 0)}</dd></div>
                  </dl>
                </div>
                {elegibilidad?.bloqueos?.length > 0 && (
                  <Alerta tipo="error">
                    {elegibilidad.bloqueos.map((b) => MOTIVOS_BLOQUEO[b] ?? b).join(' ')}
                  </Alerta>
                )}
                {cliente.tipo === 'PERSONA_NATURAL' && (
                  <Alerta tipo="info">
                    La consulta de identidad no comprueba la vigencia registral del DNI.
                  </Alerta>
                )}
                {!usuario?.originacion_modo_demo && cliente.tipo === 'PERSONA_NATURAL' && <RevisionPresencial personaId={cliente.id} onGuardado={() => { setRevisionDni((r) => r + 1); actualizarHistorial() }} />}
                <TarjetaElegibilidad key={`${cliente.id}-${elegibilidad?.ocupado}-${revisionDni}`} prestatarioId={cliente.id} />
              </div>

              <nav className="ficha-pestanas" aria-label="Secciones del expediente">
                {pestanas.map((p) => (
                  <button
                    key={p.id}
                    type="button"
                    className={`ficha-pestana ${pestana === p.id ? 'ficha-pestana--activa' : ''}`}
                    aria-current={pestana === p.id ? 'page' : undefined}
                    onClick={() => setPestana(p.id)}
                  >
                    {p.texto}
                  </button>
                ))}
              </nav>

              <div className="ficha-panel">
                {pestana === 'originacion' && (
                  <section className="ficha-seccion">
                    {elegibilidad?.elegible ? (
                      <>
                        <h3>Elegibilidad aprobada</h3>
                        <p className="consulta-vacio">
                          El cliente puede solicitar un préstamo de hasta {soles(elegibilidad.disponible)} según su cupo disponible.
                        </p>
                        <PrestamoForm prestatarioId={cliente.id} documento={documentoDe({ identidad: cliente.identidad })} onOrigenExitoso={actualizarHistorial} />
                      </>
                    ) : (
                      <>
                        <h3>Sin elegibilidad para nuevo préstamo</h3>
                        <Alerta tipo="error">
                          {MOTIVOS_BLOQUEO[elegibilidad?.motivo] ?? elegibilidad?.motivo ?? 'El cliente no es elegible actualmente.'}
                        </Alerta>
                      </>
                    )}
                  </section>
                )}

                {pestana === 'prestamos' && (
                  <section className="ficha-seccion">
                    <h3>Préstamos registrados ({prestamos.length})</h3>
                    <p className="ficha-seccion-nota">
                      El cupo anterior considera todas las sedes. El historial operativo puede estar limitado a su sucursal. Expande un préstamo para ver sus cuotas y registrar un cobro.
                    </p>
                    {prestamos.length === 0 ? (
                      <p className="consulta-vacio">Sin préstamos registrados.</p>
                    ) : (
                      <div className="consulta-tabla-envoltura">
                        <table className="consulta-tabla">
                          <thead>
                            <tr>
                              <th scope="col" aria-label="Expandir" />
                              <th scope="col">Sucursal</th>
                              <th scope="col">Principal</th>
                              <th scope="col">Plazo</th>
                              <th scope="col">TEA</th>
                              <th scope="col">Origen</th>
                              <th scope="col">Estado</th>
                              <th scope="col">Saldo</th>
                            </tr>
                          </thead>
                          <tbody>
                            {prestamos.map((p) => (
                              <PrestamoFila
                                key={p.id}
                                prestamo={p}
                                cliente={cliente}
                                expandido={expandido === p.id}
                                onAlternar={() => setExpandido(expandido === p.id ? null : p.id)}
                                onCobrar={() => navegar(
                                  `/cobranzas/registrar?prestamo=${encodeURIComponent(p.id)}`
                                  + `&volver=${encodeURIComponent(`/consulta?abrir=${cliente.id}`)}`,
                                )}
                              />
                            ))}
                          </tbody>
                        </table>
                      </div>
                    )}
                  </section>
                )}

                {pestana === 'pagos' && (
                  <section className="ficha-seccion">
                    <h3>Pagos registrados ({pagos.length})</h3>
                    {pagos.length === 0 ? (
                      <p className="consulta-vacio">Este cliente todavía no tiene pagos registrados.</p>
                    ) : (
                      <div className="consulta-tabla-envoltura">
                        <table className="consulta-tabla">
                          <thead><tr><th>Fecha</th><th>Préstamo</th><th>Monto</th><th>Medio</th><th>Referencia</th><th>Estado</th><th>Comprobante</th></tr></thead>
                          <tbody>
                            {pagos.map((pago) => (
                              <tr key={pago.id}>
                                <td>{fechaHora(pago.confirmadoEn ?? pago.registradoEn)}</td>
                                <td>{soles(pago.prestamo.principal)} · {pago.prestamo.estado}</td>
                                <td><strong>{soles(pago.monto)}</strong></td>
                                <td>{pago.medio}</td>
                                <td>{pago.referencia ?? '—'}</td>
                                <td>
                                  <span className={`consulta-badge consulta-badge--${pago.estado === 'CONFIRMADO' ? 'ok' : pago.estado === 'RECHAZADO' || pago.estado === 'REVERSADO' ? 'muted' : 'info'}`}>
                                    {pago.estado}
                                  </span>
                                </td>
                                <td>
                                  {pago.estado === 'CONFIRMADO' ? (
                                    <Boton type="button" variante="secundario" onClick={() => navegar(`/comprobantes/${pago.id}`)}>Ver</Boton>
                                  ) : '—'}
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    )}
                  </section>
                )}

                {pestana === 'expedientes' && (
                  <section className="ficha-seccion">
                    <h3>Expedientes de cobranza ({expedientes.length})</h3>
                    {expedientes.length === 0 ? (
                      <p className="consulta-vacio">Sin expedientes extrajudiciales registrados.</p>
                    ) : (
                      <>
                        <Alerta tipo="info">
                          Seguimiento interno de cobranza; no equivale a un proceso judicial. El expediente
                          es inmutable y permanece en el historial aunque se regularice.
                        </Alerta>
                        <ul className="consulta-expedientes">
                          {expedientes.map((x) => (
                            <li key={x.id}>
                              <div><dt>Inicio de mora</dt><dd>{x.inicioMora ?? '—'}</dd></div>
                              <div><dt>Escalamiento (1 año)</dt><dd>{x.fechaEscalamiento}</dd></div>
                              <div><dt>Estado</dt><dd>{x.estado}</dd></div>
                              <div><dt>Responsable</dt><dd>{x.responsable ?? 'Sin asignar'}</dd></div>
                              {x.accion && <div><dt>Acción</dt><dd>{x.accion}</dd></div>}
                              {x.resultado && <div><dt>Resultado</dt><dd>{x.resultado}</dd></div>}
                            </li>
                          ))}
                        </ul>
                      </>
                    )}
                  </section>
                )}
              </div>
            </>
          )}
          </Tarjeta>
        </section>
      )}
    </section>
  )
}
