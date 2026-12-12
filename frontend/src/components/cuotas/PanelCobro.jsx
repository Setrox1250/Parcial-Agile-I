import { useState } from 'react'
import Modal from '../ui/Modal.jsx'
import RegistrarCobro from '../cobranza/RegistrarCobro.jsx'
import { normalizarPrestamo } from '../../utils/cobranza.js'

// Arma el préstamo que necesita RegistrarCobro con las cuotas con deuda de la
// tabla (mismo saldo y mora que ve el usuario). null si no queda ninguna.
function armarPrestamo(filas, prestamoId) {
  const propias = filas
    .filter((f) => f.prestamoId === prestamoId && f.semaforo !== 'NEGRO')
    .sort((a, b) => a.numero - b.numero)
  if (propias.length === 0) return null
  return normalizarPrestamo({
    id: prestamoId,
    prestatario: propias[0].prestatario,
    sucursal: propias[0].sucursal,
    cuotas: propias.map((f) => ({
      numero: f.numero,
      vencimiento: f.vencimiento,
      montoProgramado: f.saldo,
      montoAbonado: 0,
      mora: f.mora,
    })),
  })
}

// Cobro sobre la tabla de cuotas: abre RegistrarCobro en un modal con el
// préstamo elegido ya seleccionado, armado con las filas de la tabla (sin
// pedirlo al servidor).
//   prestamoId   -> préstamo de la fila elegida
//   filas        -> filas actuales de la tabla de cuotas
//   onRegistrado -> se invoca con el pago apenas se registra (antes de "Listo")
//   onCerrar     -> cierra el panel
export default function PanelCobro({ prestamoId, filas, onRegistrado, onCerrar }) {
  // Se arma una sola vez al abrir: al registrar el pago la tabla se refresca y
  // sus filas pasan a pagadas, pero el formulario debe conservar su préstamo.
  const [prestamo] = useState(() => armarPrestamo(filas, prestamoId))

  // Sin onCerrar el Modal solo se cierra con los botones de RegistrarCobro,
  // para no perder un pago a medias.
  if (!prestamo) {
    return (
      <Modal titulo="Registrar cobro" eyebrow="COBRANZA">
        <div className="aviso">Esta cuota ya no tiene deuda pendiente.</div>
        <div>
          <button type="button" className="btn btn-secundario" onClick={onCerrar}>
            Cerrar
          </button>
        </div>
      </Modal>
    )
  }

  const nombre = prestamo.prestatario?.nombre

  return (
    <Modal titulo={nombre ? `Cobrar a ${nombre}` : 'Registrar cobro'} eyebrow="COBRANZA">
      <div className="aviso">El pago se aplica primero a las cuotas más antiguas.</div>
      <RegistrarCobro
        prestamos={[prestamo]}
        prestamoInicial={prestamoId}
        onRegistrado={onRegistrado}
        onCerrar={onCerrar}
      />
    </Modal>
  )
}
