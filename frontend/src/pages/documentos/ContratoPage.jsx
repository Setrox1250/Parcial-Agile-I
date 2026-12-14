import { useEffect, useState } from 'react'
import { useNavigate, useParams } from 'react-router-dom'
import { obtenerContrato } from '../../services/documentos.js'
import { obtenerConfiguracion } from '../../services/configuracion.js'
import { soles } from '../../utils/dinero.js'
import './documentos.css'

function fechaLarga(iso) {
  if (!iso) return '—'
  const [a, m, d] = String(iso).slice(0, 10).split('-').map(Number)
  return new Date(Date.UTC(a, m - 1, d)).toLocaleDateString('es-PE', { dateStyle: 'long', timeZone: 'UTC' })
}

// Contrato de mutuo (préstamo de dinero) en una o varias cuotas de 30 días.
// Es un formato base para imprimir y firmar; debe ser revisado por asesoría
// legal de la institución antes de su uso oficial.
export default function ContratoPage() {
  const { prestamoId } = useParams()
  const navegar = useNavigate()
  const [c, setC] = useState(null)
  const [error, setError] = useState(null)
  const [firma, setFirma] = useState(null)

  useEffect(() => {
    obtenerContrato(prestamoId).then((r) => (r.ok ? setC(r.data) : setError(r.error.message)))
  }, [prestamoId])

  // La firma del negocio es opcional: si no se puede cargar, queda la línea en blanco.
  useEffect(() => {
    obtenerConfiguracion().then((r) => { if (r.ok) setFirma(r.data.firma) })
  }, [])

  if (error) return <section className="pagina"><div className="aviso aviso-error">{error}</div><button className="btn btn-secundario" onClick={() => navegar(-1)}>Volver</button></section>
  if (!c) return <section className="pagina"><p className="cargando">Cargando contrato…</p></section>

  const empresa = c.prestatario.tipo === 'EMPRESA'
  const tea = `${(c.tea * 100).toFixed(2)} %`
  const mora = `${(c.tasaMoraDiaria * 100).toFixed(0)} %`
  const doc = empresa ? 'RUC' : 'DNI'
  const unaCuota = (c.cuotas ?? c.cronograma.length) === 1
  const cantidad = c.cuotas ?? c.cronograma.length

  return (
    <section className="pagina">
      <div className="doc-acciones">
        <button className="btn" onClick={() => window.print()}>Imprimir contrato</button>
        <button className="btn btn-secundario" onClick={() => navegar(-1)}>Volver</button>
      </div>
      <article className="documento" aria-label="Contrato de préstamo">
        <h1>CONTRATO DE PRÉSTAMO DE DINERO (MUTUO)</h1>
        <p className="doc-sub">Sucursal {c.sucursal ?? '—'} · {fechaLarga(c.fechaOriginacion)}</p>

        <p>
          Conste por el presente documento el contrato de préstamo de dinero que celebran, de una parte, <strong>LA
          EMPRESA PRESTAMISTA</strong>, a través de su sucursal {c.sucursal ?? '—'}, y de la otra parte{' '}
          <strong>{c.prestatario.nombre}</strong>, identificado con {doc} N.° <strong>{c.prestatario.documento}</strong>
          {empresa && c.representante && (
            <>, debidamente representada por <strong>{c.representante.nombre}</strong>, identificado con DNI N.° {c.representante.documento}</>
          )}
          , en adelante <strong>EL PRESTATARIO</strong>, bajo los siguientes términos:
        </p>

        <h2>Condiciones del préstamo</h2>
        <table><tbody>
          <tr><th>Monto del préstamo (capital)</th><td className="doc-importe">{soles(c.principal)}</td></tr>
          <tr><th>Plazo</th><td>{unaCuota ? `${c.plazoDias} días, en una sola cuota` : `${c.plazoDias} días, en ${cantidad} cuotas de 30 días`}</td></tr>
          <tr><th>Tasa efectiva anual (TEA)</th><td>{tea}</td></tr>
          <tr><th>{unaCuota ? 'Interés del plazo' : 'Interés total'}</th><td className="doc-importe">{soles(c.interes)}</td></tr>
          <tr><th>Total a pagar</th><td className="doc-importe"><strong>{soles(c.totalAPagar)}</strong></td></tr>
          <tr><th>{unaCuota ? 'Fecha de vencimiento' : 'Vencimiento de la última cuota'}</th><td>{fechaLarga(c.vencimiento)}</td></tr>
        </tbody></table>

        {!unaCuota && (
          <>
            <h2>Cronograma de pagos</h2>
            <table>
              <thead><tr><th>Cuota</th><th>Vencimiento</th><th>Capital</th><th>Interés</th><th>Total</th></tr></thead>
              <tbody>
                {c.cronograma.map((f) => (
                  <tr key={f.numero}>
                    <td>{f.numero}</td><td>{fechaLarga(f.vencimiento)}</td>
                    <td className="doc-importe">{soles(f.capital)}</td>
                    <td className="doc-importe">{soles(f.interes)}</td>
                    <td className="doc-importe">{soles(f.total)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </>
        )}

        <h2>Cláusulas</h2>
        <ol>
          <li><strong>Objeto.</strong> LA EMPRESA PRESTAMISTA entrega a EL PRESTATARIO la suma de {soles(c.principal)} en calidad de préstamo, que EL PRESTATARIO declara recibir a su entera satisfacción.</li>
          <li><strong>Plazo y forma de pago.</strong> EL PRESTATARIO devolverá el capital más los intereses, ascendentes a {soles(c.totalAPagar)}, {unaCuota ? `en una sola cuota a los ${c.plazoDias} días, el ${fechaLarga(c.vencimiento)}` : `en ${cantidad} cuotas de 30 días según el cronograma de pagos, la última el ${fechaLarga(c.vencimiento)}`}. Los pagos podrán efectuarse en efectivo, por Yape o por transferencia bancaria, y cada pago dará lugar a un comprobante.</li>
          <li><strong>Intereses.</strong> El préstamo devenga una TEA de {tea}, aplicada al plazo pactado. El plazo del préstamo es de {c.plazoDias} días y no admite prórroga automática.</li>
          <li><strong>Mora.</strong> Vencida una cuota sin que se haya pagado, se aplicará una mora de {mora} diario, calculada cada día sobre el saldo vencido más la mora ya acumulada (mora compuesta, con capitalización diaria). Si EL PRESTATARIO realiza un abono parcial, se detiene el cobro de mora durante el resto de ese mes; al mes siguiente la mora se aplica nuevamente sobre el saldo y la mora que queden pendientes.</li>
          <li><strong>Imputación de pagos.</strong> Todo pago se aplicará primero a la mora, luego al capital y finalmente a los intereses.</li>
          <li><strong>Cobranza.</strong> En caso de incumplimiento, LA EMPRESA PRESTAMISTA podrá iniciar las acciones de cobranza extrajudicial y judicial que correspondan, siendo de cargo de EL PRESTATARIO los gastos que se generen.</li>
          <li><strong>Veracidad de datos.</strong> EL PRESTATARIO declara que sus datos de identificación y de contacto son verdaderos y autoriza su tratamiento para la evaluación, el seguimiento y la cobranza del préstamo, conforme a la Ley N.° 29733 de Protección de Datos Personales.</li>
          {empresa && (
            <li><strong>Representación.</strong> El representante que suscribe declara contar con facultades suficientes para obligar a la empresa en este contrato.</li>
          )}
          <li><strong>Jurisdicción.</strong> Para cualquier controversia las partes se someten a los jueces y tribunales del lugar donde se suscribe este contrato.</li>
        </ol>

        <p>En señal de conformidad, las partes firman en dos ejemplares el {fechaLarga(c.fechaOriginacion)}.</p>

        <div className="doc-firmas">
          <div>
            {firma && <img className="doc-firma-img" src={firma} alt="Firma del negocio" />}
            LA EMPRESA PRESTAMISTA<br />Sucursal {c.sucursal ?? '—'}<br />Firma y sello</div>
          <div>
            {c.firmaPrestatario && <img className="doc-firma-img" src={c.firmaPrestatario} alt="Firma del prestatario" />}
            EL PRESTATARIO<br />{empresa && c.representante ? c.representante.nombre : c.prestatario.nombre}<br />
            {empresa && c.representante ? `DNI ${c.representante.documento}` : `${doc} ${c.prestatario.documento}`}<br />Firma
          </div>
        </div>
        <p className="doc-nota">Formato base de contrato; debe ser revisado por asesoría legal antes de su uso oficial.</p>
      </article>
    </section>
  )
}
