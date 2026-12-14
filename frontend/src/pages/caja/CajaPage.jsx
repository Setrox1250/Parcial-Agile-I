import { useCallback, useEffect, useState } from 'react'
import { llamarFuncion } from '../../services/supabase.js'
import Tarjeta from '../../components/ui/Tarjeta.jsx'
import Alerta from '../../components/ui/Alerta.jsx'
import Boton from '../../components/ui/Boton.jsx'
import Dialogo from '../../components/ui/Dialogo.jsx'
import { soles } from '../../utils/dinero.js'

export default function CajaPage() {
  const [caja, setCaja] = useState(null)
  const [monto, setMonto] = useState('')
  const [error, setError] = useState('')
  const [cargando, setCargando] = useState(true)
  const [confirmandoCierre, setConfirmandoCierre] = useState(false)
  const [cierre, setCierre] = useState(null)
  const cargar = useCallback(async () => {
    try { const respuesta = await llamarFuncion('caja'); setCaja(respuesta.caja); setError('') }
    catch (e) { setError(e.message) } finally { setCargando(false) }
  }, [])
  useEffect(() => {
    let vigente = true
    llamarFuncion('caja').then((respuesta) => { if (vigente) setCaja(respuesta.caja) })
      .catch((e) => { if (vigente) setError(e.message) })
      .finally(() => { if (vigente) setCargando(false) })
    return () => { vigente = false }
  }, [])
  async function abrir(evento) {
    evento.preventDefault()
    setCargando(true)
    try { await llamarFuncion('caja', { method: 'POST', body: { montoInicial: Number(monto) } }); await cargar() }
    catch (e) { setError(e.message); setCargando(false) }
  }
  async function cerrar() {
    setConfirmandoCierre(false)
    setCargando(true)
    try {
      const respuesta = await llamarFuncion('caja', { method: 'POST', body: { accion: 'CERRAR' } })
      setCierre(respuesta.saldoCierre)
      await cargar()
    } catch (e) { setError(e.message); setCargando(false) }
  }
  return <section className="pagina">
    <header className="pagina-cabecera"><p className="modulo-eyebrow">EFECTIVO</p><h1>Mi caja</h1><p>La caja se abre y se cierra a diario: cada día se abre una nueva con su monto inicial (hasta S/ 50 000).</p></header>
    {cierre != null && <Alerta tipo="ok">Caja cerrada. Saldo al cierre: {soles(cierre)}. Abre la caja de mañana al empezar el día.</Alerta>}
    {error && <Alerta tipo="error">{error}</Alerta>}
    {cargando ? <p>Consultando caja…</p> : caja ?
      <Tarjeta titulo="Caja abierta"><p>Monto fijado: {soles(caja.monto_inicial)}</p><p>Disponible para desembolsar: <strong>{soles(caja.saldo)}</strong></p><p>Los cobros no aumentan el disponible; solo una reposición lo recupera, hasta el monto fijado.</p><p>Abierta: {new Date(caja.abierta_en).toLocaleString('es-PE')}</p>{caja.deAyer && <Alerta tipo="error">Esta caja es de un día anterior y sigue abierta porque tiene una reposición en camino. Recíbela en Reposiciones y ciérrala para abrir la de hoy.</Alerta>}
        <Boton type="button" onClick={cargar}>Actualizar saldo</Boton> <Boton type="button" variante="secundario" onClick={() => setConfirmandoCierre(true)}>Cerrar caja</Boton>
        <h3>Últimos movimientos</h3>
        {(caja.historial ?? []).length === 0 ? <p>Sin movimientos todavía.</p> : <ul>{caja.historial.map((m) => <li key={m.id}>{new Date(m.fecha).toLocaleString('es-PE')} · {m.tipo.replaceAll('_', ' ')} · {soles(m.importe)}{m.tipo.endsWith('COBRO') && ' (no cambia el disponible)'}</li>)}</ul>}
      </Tarjeta> :
      <Tarjeta titulo="Apertura"><form onSubmit={abrir}><label>Monto inicial (S/) <input type="number" min="0" max="50000" step="0.01" required value={monto} onChange={(e) => setMonto(e.target.value)} /></label><Boton type="submit">Abrir caja</Boton></form></Tarjeta>}
    {confirmandoCierre && <Dialogo tipo="confirmacion" titulo="Cerrar la caja"
      mensaje="Se registra el saldo disponible como saldo de cierre y ya no podrás cobrar en efectivo ni entregar efectivo hasta abrir una caja nueva. ¿Cerrar la caja?"
      textoAceptar="Cerrar caja" onAceptar={cerrar} onCancelar={() => setConfirmandoCierre(false)} />}
  </section>
}
