import { useCallback, useEffect, useState } from 'react'
import { useAuth } from '../../context/AuthContext.jsx'
import { llamarFuncion } from '../../services/supabase.js'
import Tarjeta from '../../components/ui/Tarjeta.jsx'
import Alerta from '../../components/ui/Alerta.jsx'
import Boton from '../../components/ui/Boton.jsx'
import { soles } from '../../utils/dinero.js'

function clavePendiente(accion, id, datos) {
  const nombre = `reposicion:${accion}:${id}:${JSON.stringify(datos)}`
  let clave = sessionStorage.getItem(nombre)
  if (!clave) { clave = crypto.randomUUID(); sessionStorage.setItem(nombre, clave) }
  return { nombre, clave }
}

// La reposición completa la caja hasta el monto con el que se abrió, nunca más.
const faltante = (r) => Math.max(0, Math.round((Number(r.cajas_asesor.monto_inicial) - Number(r.saldo)) * 100) / 100)

export default function ReposicionesPage() {
  const { usuario } = useAuth()
  const [filas, setFilas] = useState([])
  const [avisos, setAvisos] = useState([])
  const [formas, setFormas] = useState({})
  const [error, setError] = useState('')
  const [mensaje, setMensaje] = useState('')
  const [ocupado, setOcupado] = useState(false)
  const cargar = useCallback(async () => {
    try {
      const [res, notificaciones] = await Promise.all([llamarFuncion('reposicion'), llamarFuncion('reposicion', { path: '/notificaciones' })])
      setFilas(res.reposiciones); setAvisos(notificaciones.avisos); setError('')
    }
    catch (e) { setError(e.message) }
  }, [])
  useEffect(() => {
    let vigente = true
    Promise.all([llamarFuncion('reposicion'), llamarFuncion('reposicion', { path: '/notificaciones' })])
      .then(([res, notificaciones]) => { if (vigente) { setFilas(res.reposiciones); setAvisos(notificaciones.avisos) } })
      .catch((e) => { if (vigente) setError(e.message) })
    return () => { vigente = false }
  }, [])
  async function operar(accion, id, datos = {}) {
    setError(''); setMensaje(''); setOcupado(true)
    const pendiente = accion === 'ENVIAR' ? null : clavePendiente(accion, id ?? 'nueva', datos)
    try {
      await llamarFuncion('reposicion', { method: 'POST', body: { accion, ...(id ? { id } : {}), ...datos, ...(pendiente ? { clave: pendiente.clave } : {}) } })
      if (pendiente) sessionStorage.removeItem(pendiente.nombre)
      if (id) setFormas((actual) => ({ ...actual, [id]: {} }))
      setMensaje('Operación registrada.')
      await cargar()
      window.dispatchEvent(new Event('reposiciones-actualizadas'))
    } catch (e) { setError(e.message) } finally { setOcupado(false) }
  }
  function cambiar(id, nombre, valor) { setFormas((actual) => ({ ...actual, [id]: { ...actual[id], [nombre]: valor } })) }
  async function leerAviso(id) {
    setOcupado(true)
    try {
      await llamarFuncion('reposicion', { method: 'PATCH', path: '/notificaciones', body: { id } })
      await cargar()
      window.dispatchEvent(new Event('reposiciones-actualizadas'))
    } catch (e) { setError(e.message) } finally { setOcupado(false) }
  }
  const esAdmin = usuario.rol === 'ADMIN'
  const textos = { SOLICITADA: 'Nueva solicitud', ENVIADA: 'Envío registrado', PARCIAL: 'Recepción con faltante', COMPLETADA: 'Reposición completada' }
  return <section className="pagina">
    <header className="pagina-cabecera"><p className="modulo-eyebrow">CAJA</p><h1>Reposiciones</h1><p>Solicitudes, envíos y recepción de efectivo.</p></header>
    {error && <Alerta tipo="error">{error}</Alerta>}{mensaje && <Alerta tipo="ok">{mensaje}</Alerta>}
    {avisos.length > 0 && <Tarjeta titulo="Avisos internos">
      <ul>{avisos.map((a) => <li key={a.id}>{textos[a.tipo] ?? a.tipo} · {new Date(a.creado_en).toLocaleString('es-PE')} {a.leido_en ? '· Leído' : <Boton type="button" variante="secundario" disabled={ocupado} onClick={() => leerAviso(a.id)}>Marcar como leído</Boton>}</li>)}</ul>
    </Tarjeta>}
    {!esAdmin && <Boton type="button" disabled={ocupado} onClick={() => operar('SOLICITAR')}>Solicitar reposición</Boton>}
    <Boton type="button" variante="secundario" disabled={ocupado} onClick={cargar}>Actualizar</Boton>
    {filas.length === 0 && <p>No hay solicitudes registradas.</p>}
    {filas.map((r) => {
      const f = formas[r.id] ?? {}
      const recibido = r.entregas.reduce((suma, e) => suma + Number(e.monto), 0)
      return <Tarjeta key={r.id} titulo={`Reposición · ${r.estado}`}>
        <p>Sucursal: {r.cajas_asesor?.sucursales?.nombre ?? '—'} · Asesor: {r.asesorNombre}</p>
        <p>Disponible: {soles(r.saldo)} de {soles(r.cajas_asesor.monto_inicial)} · Falta reponer: {soles(faltante(r))}</p>
        {r.monto_enviado != null && <p>Enviado: {soles(r.monto_enviado)} · Recibido: {soles(recibido)} · Faltante: {soles(Number(r.monto_enviado) - recibido)} · Hermes: {r.codigo_hermes}</p>}
        {r.entregas.map((e, i) => <p key={`${e.recibido_en}-${i}`}>Entrega {i + 1}: {soles(e.monto)} · Precinto {e.precinto}</p>)}
        {esAdmin && r.estado === 'SOLICITADA' && <form onSubmit={(e) => { e.preventDefault(); operar('ENVIAR', r.id, { monto: Number(f.monto), codigo: f.codigo }) }}>
          <label>Monto a enviar <input type="number" required min="0.01" max={faltante(r)} step="0.01" value={f.monto ?? ''} onChange={(e) => cambiar(r.id, 'monto', e.target.value)} /></label>
          <label>Código Hermes (8 dígitos) <input required pattern="[0-9]{8}" value={f.codigo ?? ''} onChange={(e) => cambiar(r.id, 'codigo', e.target.value)} /></label>
          <Boton type="submit" disabled={ocupado}>Registrar envío</Boton>
        </form>}
        {!esAdmin && ['ENVIADA', 'PARCIAL'].includes(r.estado) && <form onSubmit={(e) => { e.preventDefault(); operar('RECIBIR', r.id, { monto: Number(f.monto), precinto: f.precinto }) }}>
          <label>Monto recibido <input type="number" required min="0" max={Number(r.monto_enviado) - recibido} step="0.01" value={f.monto ?? ''} onChange={(e) => cambiar(r.id, 'monto', e.target.value)} /></label>
          <label>Número de precinto <input required maxLength="100" value={f.precinto ?? ''} onChange={(e) => cambiar(r.id, 'precinto', e.target.value)} /></label>
          <Boton type="submit" disabled={ocupado}>Registrar recepción</Boton>
        </form>}
      </Tarjeta>
    })}
  </section>
}
