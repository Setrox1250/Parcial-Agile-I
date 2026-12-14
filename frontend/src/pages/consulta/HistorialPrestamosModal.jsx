import Modal from '../../components/ui/Modal.jsx'
import Boton from '../../components/ui/Boton.jsx'
import { soles } from '../../utils/dinero.js'
import { fechaCorta } from '../../utils/formatos.js'

const ESTADOS = {
  ACTIVO: 'Activo',
  PAGADO: 'Pagado',
  PENDIENTE_DESEMBOLSO: 'Pendiente de desembolso',
  ANULADO_SIN_DESEMBOLSO: 'Anulado sin desembolso',
}

// Historial de préstamos del cliente, del más reciente al más antiguo, con acceso
// al contrato de cada uno. `prestamos` viene ordenado así desde el servidor.
export default function HistorialPrestamosModal({ prestamos, nombre, onVerContrato, onCerrar }) {
  return (
    <Modal
      eyebrow="EXPEDIENTE 360"
      titulo="Historial de préstamos"
      subtitulo={`${nombre} · ${prestamos.length} ${prestamos.length === 1 ? 'préstamo' : 'préstamos'}`}
      onCerrar={onCerrar}
      acciones={<Boton type="button" variante="secundario" onClick={onCerrar}>Cerrar</Boton>}
    >
      {prestamos.length === 0 ? (
        <p className="consulta-vacio">Este cliente no tiene préstamos registrados.</p>
      ) : (
        <div className="consulta-tabla-envoltura">
          <table className="consulta-tabla" aria-label="Historial de préstamos">
            <thead>
              <tr>
                <th scope="col">Fecha</th>
                <th scope="col">Sucursal</th>
                <th scope="col">Principal</th>
                <th scope="col">Cuotas</th>
                <th scope="col">Estado</th>
                <th scope="col">Contrato</th>
              </tr>
            </thead>
            <tbody>
              {prestamos.map((p) => (
                <tr key={p.id}>
                  <td>{fechaCorta(p.fechaOriginacion)}</td>
                  <td>{p.sucursal ?? '—'}</td>
                  <td><strong>{soles(p.principal)}</strong></td>
                  <td>{(p.cuotas ?? []).length || '—'}</td>
                  <td>{ESTADOS[p.estado] ?? p.estado ?? '—'}</td>
                  <td>
                    <Boton type="button" variante="secundario" onClick={() => onVerContrato(p.id)}>
                      Ver contrato
                    </Boton>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </Modal>
  )
}
