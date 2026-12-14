import { useState } from 'react'
import Modal from '../ui/Modal.jsx'
import RegistrarCobro from '../cobranza/RegistrarCobro.jsx'
import { normalizarPrestamo } from '../../utils/cobranza.js'
import { cuotaAnteriorPendiente } from '../../utils/tablaCuotas.js'

// 'YYYY-MM-DD' -> 'dd/mm/yyyy' sin pasar por Date (evita desfases de zona horaria).
function formatearFecha(iso) {
  const [a, m, d] = String(iso).slice(0, 10).split('-')
  return d && m && a ? `${d}/${m}/${a}` : String(iso)
}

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
//   cuotaNumero  -> número de la cuota elegida (para avisar si hay una anterior pendiente)
//   filas        -> filas actuales de la tabla de cuotas
//   onRegistrado -> se invoca con el pago apenas se registra (antes de "Listo")
//   onCerrar     -> cierra el panel
export default function PanelCobro({ prestamoId, cuotaNumero, filas, onRegistrado, onCerrar }) {
  // Se arma una sola vez al abrir: al registrar el pago la tabla se refresca y
  // sus filas pasan a pagadas, pero el formulario debe conservar su préstamo.
  const [prestamo] = useState(() => armarPrestamo(filas, prestamoId))
  // También se calcula una sola vez: tras el pago la cuota anterior pasaría a
  // pagada y el aviso desaparecería antes de que el usuario lo lea.
  const [paso, setPaso] = useState('datos')
  const [anterior] = useState(() => cuotaAnteriorPendiente(filas, prestamoId, cuotaNumero))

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
    <Modal
      titulo={nombre ? `Cobrar a ${nombre}` : 'Registrar cobro'}
      eyebrow="COBRANZA"
      onCerrar={paso === 'datos' ? onCerrar : undefined}
    >
      <div className="aviso">El pago se aplica primero a las cuotas más antiguas.</div>
      {anterior && (
        <div className="aviso aviso--atencion" role="alert">
          Este préstamo tiene la cuota {anterior.numero} pendiente (vence el {formatearFecha(anterior.vencimiento)}).
          El pago se aplicará primero a esa cuota antes que a la cuota {cuotaNumero}.
        </div>
      )}
      <RegistrarCobro
        prestamos={[prestamo]}
        prestamoInicial={prestamoId}
        onRegistrado={onRegistrado}
        onCerrar={onCerrar}
        onPaso={setPaso}
        compacto
      />
    </Modal>
  )
}
