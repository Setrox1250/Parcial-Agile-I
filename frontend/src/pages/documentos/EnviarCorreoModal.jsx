import { useState } from 'react'
import Modal from '../../components/ui/Modal.jsx'
import { enviarComprobante } from '../../services/documentos.js'
import { correoValido } from '../../utils/correo.js'

// Pide (o confirma) el correo del cliente; el servidor lo guarda para la próxima.
export default function EnviarCorreoModal({ pagoId, correoGuardado, configurado, onCerrar, onGuardado, onEnviado }) {
  const [correo, setCorreo] = useState(correoGuardado ?? '')
  const [enviando, setEnviando] = useState(false)
  const [error, setError] = useState(null)

  async function enviar(evento) {
    evento.preventDefault()
    const destino = correo.trim()
    if (!correoValido(destino)) {
      setError('Escribe un correo válido, por ejemplo cliente@gmail.com.')
      return
    }
    setEnviando(true)
    setError(null)
    const r = await enviarComprobante(pagoId, destino)
    setEnviando(false)
    if (r.ok) {
      onEnviado(r.data.correo)
      return
    }
    if (r.error.correoGuardado) onGuardado(destino.toLowerCase())
    setError(r.error.message)
  }

  return (
    <Modal
      className="dialogo-modal"
      eyebrow="COMPROBANTE"
      titulo="Enviar por correo"
      onCerrar={onCerrar}
      bloquearCierre={enviando}
      busy={enviando}
      acciones={(
        <>
          <button type="button" className="btn btn-secundario" onClick={onCerrar} disabled={enviando}>Cerrar</button>
          <button type="submit" form="form-correo-comprobante" className="btn" disabled={enviando}>
            {enviando ? 'Enviando…' : 'Enviar'}
          </button>
        </>
      )}
    >
      <form id="form-correo-comprobante" className="campo doc-correo" onSubmit={enviar} noValidate>
        <label htmlFor="correo-cliente">Correo del cliente</label>
        <input
          id="correo-cliente"
          type="email"
          autoComplete="off"
          placeholder="cliente@gmail.com"
          value={correo}
          onChange={(e) => setCorreo(e.target.value)}
          disabled={enviando}
        />
        <small>{correoGuardado ? 'Puedes cambiarlo; quedará guardado para la próxima.' : 'El cliente aún no tiene correo registrado. Se guardará para la próxima.'}</small>
      </form>
      {!configurado && !error && (
        <div className="aviso aviso-error">El envío aún no está configurado en el servidor. Al enviar se guardará el correo, pero no saldrá el mensaje.</div>
      )}
      {error && <div className="aviso aviso-error" role="alert">{error}</div>}
    </Modal>
  )
}
