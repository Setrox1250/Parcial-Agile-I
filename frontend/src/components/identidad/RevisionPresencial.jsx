import { useEffect, useState } from 'react'
import { llamarFuncion, supabase } from '../../services/supabase.js'
import { useAuth } from '../../context/AuthContext.jsx'
import Tarjeta from '../ui/Tarjeta.jsx'
import Alerta from '../ui/Alerta.jsx'
import Boton from '../ui/Boton.jsx'

export default function RevisionPresencial({ personaId, onGuardado }) {
  const { usuario } = useAuth()
  const [sucursales, setSucursales] = useState([])
  const [sucursalId, setSucursalId] = useState('')
  const [fecha, setFecha] = useState('')
  const [noCaduca, setNoCaduca] = useState(false)
  const [cotejo, setCotejo] = useState(false)
  const [ocupado, setOcupado] = useState(false)
  const [mensaje, setMensaje] = useState(null)
  useEffect(() => {
    if (usuario?.rol !== 'ADMIN') return
    let vigente = true
    supabase.from('sucursales').select('id,nombre').eq('estado', 'ACTIVA').order('nombre').then(({ data }) => { if (vigente) setSucursales(data ?? []) })
    return () => { vigente = false }
  }, [usuario?.rol])
  async function guardar(evento) {
    evento.preventDefault()
    setOcupado(true)
    setMensaje(null)
    try {
      await llamarFuncion('revision-dni', { method: 'POST', body: {
        personaId, fechaCaducidad: noCaduca ? null : fecha, noCaduca, cotejoPresencial: cotejo, sucursalId,
      } })
      setMensaje({ tipo: 'ok', texto: 'Revisión presencial registrada para hoy.' })
      onGuardado?.()
    } catch (error) {
      setMensaje({ tipo: 'error', texto: error.message || 'No se pudo registrar la revisión.' })
      if (error?.payload?.code === 'DNI_CADUCADO') onGuardado?.()
    } finally { setOcupado(false) }
  }
  return (
    <Tarjeta titulo="Revisión presencial del DNI">
      <p className="nota">Revise el documento físico y coteje al titular. Esta revisión no consulta cancelaciones ni acredita vigencia registral.</p>
      {mensaje && <Alerta tipo={mensaje.tipo}>{mensaje.texto}</Alerta>}
      <form onSubmit={guardar}>
        {usuario?.rol === 'ADMIN' && <label>Sucursal de la revisión <select required value={sucursalId} onChange={(e) => setSucursalId(e.target.value)}><option value="">Seleccione una sede</option>{sucursales.map((s) => <option key={s.id} value={s.id}>{s.nombre}</option>)}</select></label>}
        <label><input type="checkbox" checked={noCaduca} onChange={(e) => setNoCaduca(e.target.checked)} /> El documento indica «No caduca»</label>
        {!noCaduca && <label>Fecha de caducidad impresa <input type="date" required value={fecha} onChange={(e) => setFecha(e.target.value)} /></label>}
        <label><input type="checkbox" required checked={cotejo} onChange={(e) => setCotejo(e.target.checked)} /> Confirmo que revisé el DNI físico y cotejé al titular presente.</label>
        <Boton type="submit" disabled={ocupado || !cotejo}>{ocupado ? 'Registrando…' : 'Registrar revisión'}</Boton>
      </form>
    </Tarjeta>
  )
}
