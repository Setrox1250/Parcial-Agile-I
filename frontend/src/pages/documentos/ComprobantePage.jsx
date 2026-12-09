import { useEffect, useState } from 'react'
import { useNavigate, useParams } from 'react-router-dom'
import { obtenerComprobante } from '../../services/documentos.js'
import { soles } from '../../utils/dinero.js'
import './documentos.css'

const MEDIOS = { EFECTIVO: 'Efectivo', YAPE: 'Yape', TRANSFERENCIA: 'Transferencia', PASARELA: 'Tarjeta (Culqi)' }

function fechaHora(iso) {
  return iso ? new Date(iso).toLocaleString('es-PE', { dateStyle: 'short', timeStyle: 'short', timeZone: 'America/Lima' }) : '—'
}

// Comprobante interno de pago para entregar al cliente. No es un comprobante
// electrónico SUNAT: es la constancia del abono, inmutable y numerada (R001-N).
export default function ComprobantePage() {
  const { pagoId } = useParams()
  const navegar = useNavigate()
  const [comp, setComp] = useState(null)
  const [error, setError] = useState(null)

  useEffect(() => {
    obtenerComprobante(pagoId).then((r) => (r.ok ? setComp(r.data) : setError(r.error.message)))
  }, [pagoId])

  if (error) return <section className="pagina"><div className="aviso aviso-error">{error}</div><button className="btn btn-secundario" onClick={() => navegar(-1)}>Volver</button></section>
  if (!comp) return <section className="pagina"><p className="cargando">Cargando comprobante…</p></section>

  const d = comp.datos ?? {}
  const desglose = d.desglose ?? {}
  const saldo = d.saldo_pendiente ?? {}
  return (
    <section className="pagina">
      <div className="doc-acciones">
        <button className="btn" onClick={() => window.print()}>Imprimir comprobante</button>
        <button className="btn btn-secundario" onClick={() => navegar(-1)}>Volver</button>
      </div>
      <article className="documento" aria-label="Comprobante de pago">
        <h1>COMPROBANTE DE PAGO</h1>
        <p className="doc-sub">N.° {comp.codigo} · {fechaHora(comp.emitidoEn)}</p>

        <h2>Cliente</h2>
        <table><tbody>
          <tr><th>Nombre / Razón social</th><td>{d.prestatario?.nombre ?? '—'}</td></tr>
          <tr><th>{d.prestatario?.tipo === 'EMPRESA' ? 'RUC' : 'DNI'}</th><td>{d.prestatario?.documento ?? '—'}</td></tr>
          <tr><th>Sucursal</th><td>{comp.sucursal ?? '—'}</td></tr>
        </tbody></table>

        <h2>Pago recibido</h2>
        <table><tbody>
          <tr><th>Medio de pago</th><td>{MEDIOS[d.medio] ?? d.medio ?? '—'}</td></tr>
          {d.referencia && <tr><th>Referencia / N.° de operación</th><td>{d.referencia}</td></tr>}
          <tr><th>Monto recibido</th><td className="doc-importe"><strong>{soles(d.monto ?? 0)}</strong></td></tr>
        </tbody></table>

        <h2>Aplicación del pago</h2>
        <table><tbody>
          <tr><th>Mora</th><td className="doc-importe">{soles(desglose.mora ?? 0)}</td></tr>
          <tr><th>Interés</th><td className="doc-importe">{soles(desglose.interes ?? 0)}</td></tr>
          <tr><th>Capital</th><td className="doc-importe">{soles(desglose.capital ?? 0)}</td></tr>
          <tr><th>Saldo pendiente tras el pago</th><td className="doc-importe"><strong>{soles(saldo.total ?? 0)}</strong></td></tr>
        </tbody></table>

        <p className="doc-nota">Documento interno de constancia de pago; no sustituye a un comprobante electrónico de SUNAT.</p>
      </article>
    </section>
  )
}
