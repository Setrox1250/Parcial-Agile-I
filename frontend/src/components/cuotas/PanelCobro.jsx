import { useEffect, useState } from 'react'
import Modal from '../ui/Modal.jsx'
import RegistrarCobro from '../cobranza/RegistrarCobro.jsx'
import { listarCobranza } from '../../services/pagos.js'
import { normalizarPrestamo } from '../../utils/cobranza.js'

// Cobro sobre la tabla de cuotas: abre RegistrarCobro en un modal con el
// préstamo elegido ya seleccionado.
//   prestamoId   -> préstamo de la fila elegida
//   onRegistrado -> se invoca con el pago apenas se registra (antes de "Listo")
//   onCerrar     -> cierra el panel
// Limitación conocida: listarCobranza() devuelve los préstamos de la sucursal
// del propio usuario; un préstamo fuera de ella se informa como no encontrado.
export default function PanelCobro({ prestamoId, onRegistrado, onCerrar }) {
  const [estado, setEstado] = useState({ cargando: true, prestamos: [], error: null })

  useEffect(() => {
    // Evita fijar estado tras desmontar (también cubre el doble efecto de StrictMode).
    let activo = true
    listarCobranza().then((respuesta) => {
      if (!activo) return
      if (!respuesta.ok) {
        setEstado({ cargando: false, prestamos: [], error: respuesta.error.message })
        return
      }
      setEstado({
        cargando: false,
        prestamos: respuesta.data.prestamos.map(normalizarPrestamo),
        error: null,
      })
    })
    return () => {
      activo = false
    }
  }, [])

  const { cargando, prestamos, error } = estado
  const encontrado = prestamos.some((p) => p.id === prestamoId)
  const mensajeError = error ?? (!cargando && !encontrado ? 'No se encontró este préstamo entre los cobrables.' : null)

  // Mientras carga (aún no hay formulario) el Modal se cierra libremente con Escape,
  // fondo o ×, para no dejar al usuario atrapado si la petición tarda. Una vez montado
  // RegistrarCobro, sin onCerrar el Modal solo se cierra con los botones de
  // RegistrarCobro, para no perder un pago a medias.
  return (
    <Modal titulo="Registrar cobro" eyebrow="COBRANZA" onCerrar={cargando ? onCerrar : undefined}>
      {cargando ? (
        <p className="cargando">Cargando el préstamo…</p>
      ) : mensajeError ? (
        <>
          <div className="aviso aviso-error">{mensajeError}</div>
          <div>
            <button type="button" className="btn btn-secundario" onClick={onCerrar}>
              Cerrar
            </button>
          </div>
        </>
      ) : (
        <>
          <div className="aviso">El pago se aplica primero a las cuotas más antiguas.</div>
          <RegistrarCobro
            prestamos={prestamos}
            prestamoInicial={prestamoId}
            onRegistrado={onRegistrado}
            onCerrar={onCerrar}
          />
        </>
      )}
    </Modal>
  )
}
