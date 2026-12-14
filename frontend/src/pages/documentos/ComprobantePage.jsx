import { useEffect, useState } from 'react'
import { useNavigate, useParams } from 'react-router-dom'
import Dialogo from '../../components/ui/Dialogo.jsx'
import { obtenerComprobante } from '../../services/documentos.js'
import { soles } from '../../utils/dinero.js'
import { nombreMedio } from '../../utils/medios.js'
import { fechaPeru, nombreArchivoComprobante, totalCuota } from '../../utils/comprobante.js'
import EnviarCorreoModal from './EnviarCorreoModal.jsx'
import './documentos.css'

function fechaHora(iso) {
  return iso ? new Date(iso).toLocaleString('es-PE', { dateStyle: 'short', timeStyle: 'short', timeZone: 'America/Lima' }) : '—'
}

function Datos({ filas }) {
  return (
    <dl className="comp-datos">
      {filas.filter(Boolean).map(([etiqueta, valor]) => (
        <div key={etiqueta}><dt>{etiqueta}</dt><dd>{valor ?? '—'}</dd></div>
      ))}
    </dl>
  )
}

// Comprobante interno de pago para entregar al cliente. No es un comprobante
// electrónico SUNAT: es la constancia del abono, inmutable y numerada (R001-N).
// Orden de lectura: emisor y número, importe, operación y cliente, aplicación
// del pago por cuota y saldo que queda.
export default function ComprobantePage() {
  const { pagoId } = useParams()
  const navegar = useNavigate()
  const [comp, setComp] = useState(null)
  const [error, setError] = useState(null)
  const [dialogo, setDialogo] = useState(null) // 'correo' | 'sin-servicio'
  const [enviadoA, setEnviadoA] = useState(null)

  useEffect(() => {
    obtenerComprobante(pagoId).then((r) => (r.ok ? setComp(r.data) : setError(r.error.message)))
  }, [pagoId])

  // Al guardar como PDF, el archivo toma el título de la página.
  useEffect(() => {
    if (!comp) return undefined
    const anterior = document.title
    document.title = nombreArchivoComprobante(comp)
    return () => { document.title = anterior }
  }, [comp])

  if (error) return <section className="pagina"><div className="aviso aviso-error">{error}</div><button className="btn btn-secundario" onClick={() => navegar(-1)}>Volver</button></section>
  if (!comp) return <section className="pagina"><p className="cargando">Cargando comprobante…</p></section>

  const d = comp.datos ?? {}
  const desglose = d.desglose ?? {}
  const saldo = d.saldo_pendiente ?? {}
  const cuotas = d.cuotas ?? []
  const esEmpresa = d.prestatario?.tipo === 'EMPRESA'
  const reversado = comp.estadoPago === 'REVERSADO'
  const guardarCorreoLocal = (correo) => setComp((c) => ({ ...c, envioCorreo: { ...c.envioCorreo, correo } }))

  return (
    <section className="pagina">
      <div className="doc-acciones">
        <button className="btn" onClick={() => window.print()}>Imprimir o guardar PDF</button>
        {!reversado && (
          <button
            className="btn btn-secundario"
            onClick={() => { setEnviadoA(null); setDialogo(comp.envioCorreo ? 'correo' : 'sin-servicio') }}
          >
            Enviar por correo
          </button>
        )}
        <button className="btn btn-secundario" onClick={() => navegar(-1)}>Volver</button>
      </div>
      {enviadoA && (
        <div className="aviso aviso-ok doc-aviso" role="status">
          Comprobante enviado a {enviadoA}. Si no aparece, el cliente debe revisar la carpeta de spam.
        </div>
      )}

      <article className="documento comprobante" aria-label="Comprobante de pago">
        <header className="comp-cabecera">
          <div>
            <p className="comp-marca">Préstamos Castillo</p>
            <p>Sucursal {comp.sucursal ?? '—'}</p>
          </div>
          <div className="comp-numero">
            <h1>COMPROBANTE DE PAGO</h1>
            <p><strong>N.° {comp.codigo}</strong></p>
            <p>Emitido: {fechaHora(comp.emitidoEn)}</p>
          </div>
        </header>

        {reversado && <p className="comp-anulado">PAGO REVERSADO — este comprobante ya no acredita un pago.</p>}

        <div className="comp-importe">
          <span>Importe pagado</span>
          <strong>{soles(d.monto ?? 0)}</strong>
          {comp.montoEnLetras && <small>Son: {comp.montoEnLetras}</small>}
        </div>

        <div className="comp-dos">
          <section>
            <h2>Datos de la operación</h2>
            <Datos filas={[
              d.fecha_pago && ['Fecha y hora del pago', fechaPeru(d.fecha_pago)],
              ['Medio de pago', nombreMedio(d.medio, d.referencia)],
              d.referencia && ['N.° de operación / referencia', d.referencia],
              comp.atendidoPor && ['Atendido por', comp.atendidoPor],
            ]} />
          </section>
          <section>
            <h2>Cliente</h2>
            <Datos filas={[
              [esEmpresa ? 'Razón social' : 'Nombre', d.prestatario?.nombre],
              [esEmpresa ? 'RUC' : 'DNI', d.prestatario?.documento],
            ]} />
          </section>
        </div>

        <h2>Aplicación del pago</h2>
        <div className="comp-tabla">
          <table>
            <thead>
              <tr>
                <th>Cuota</th><th>Vencimiento</th>
                <th className="doc-importe">Mora</th><th className="doc-importe">Interés</th>
                <th className="doc-importe">Capital</th><th className="doc-importe">Total</th>
              </tr>
            </thead>
            <tbody>
              {cuotas.map((c) => (
                <tr key={c.cuota}>
                  <td>{c.cuota}</td><td>{fechaPeru(c.vencimiento)}</td>
                  <td className="doc-importe">{soles(c.mora ?? 0)}</td>
                  <td className="doc-importe">{soles(c.interes ?? 0)}</td>
                  <td className="doc-importe">{soles(c.capital ?? 0)}</td>
                  <td className="doc-importe">{soles(totalCuota(c))}</td>
                </tr>
              ))}
            </tbody>
            <tfoot>
              <tr>
                <th colSpan={2}>Total aplicado</th>
                <td className="doc-importe">{soles(desglose.mora ?? 0)}</td>
                <td className="doc-importe">{soles(desglose.interes ?? 0)}</td>
                <td className="doc-importe">{soles(desglose.capital ?? 0)}</td>
                <td className="doc-importe"><strong>{soles(totalCuota(desglose))}</strong></td>
              </tr>
              {Number(d.ajuste_redondeo) > 0 && (
                <tr>
                  <th colSpan={5}>Ajuste por redondeo (a favor del cliente)</th>
                  <td className="doc-importe">{soles(d.ajuste_redondeo)}</td>
                </tr>
              )}
            </tfoot>
          </table>
        </div>

        <h2>Saldo después de este pago</h2>
        <Datos filas={[
          saldo.cuotas != null && ['Cuotas pendientes', soles(saldo.cuotas)],
          saldo.mora != null && ['Mora pendiente', soles(saldo.mora)],
          ['Saldo total', <strong key="total">{soles(saldo.total ?? 0)}</strong>],
        ]} />

        <p className="doc-nota">Documento interno de constancia de pago; no sustituye a un comprobante electrónico de SUNAT.</p>
      </article>

      {dialogo === 'correo' && (
        <EnviarCorreoModal
          pagoId={pagoId}
          correoGuardado={comp.envioCorreo?.correo}
          configurado={comp.envioCorreo?.configurado}
          onCerrar={() => setDialogo(null)}
          onGuardado={guardarCorreoLocal}
          onEnviado={(correo) => { guardarCorreoLocal(correo); setEnviadoA(correo); setDialogo(null) }}
        />
      )}
      {dialogo === 'sin-servicio' && (
        <Dialogo
          titulo="Envío por correo no disponible"
          mensaje="Este servidor todavía no tiene el envío por correo. Puedes imprimir el comprobante o guardarlo como PDF."
          onAceptar={() => setDialogo(null)}
        />
      )}
    </section>
  )
}
