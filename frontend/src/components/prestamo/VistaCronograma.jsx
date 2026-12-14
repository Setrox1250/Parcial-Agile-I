import { fechaCorta } from '../../utils/formatos.js'
import CampoTexto from '../ui/CampoTexto.jsx'
import Alerta from '../ui/Alerta.jsx'
import Boton from '../ui/Boton.jsx'
import { soles } from '../../utils/dinero.js'
import './prestamo.css'

// Vista previa del cronograma francés (HU-05 5.5): tabla de cuotas, totales y
// gráfico simple de capital vs interés. Reutilizable en HU-09 (historial).
export default function VistaCronograma({
  cuotas,
  totalAPagar,
  onConfirmar,
  onVolver,
  cargandoConfirmacion,
  resultado,
  metodo,
  onMetodo,
  referencia,
  onReferencia,
  permiteEfectivo,
  firmaPrestatario,
  onFirmar,
  onQuitarFirma,
}) {
  if (!cuotas?.length) return null

  const totalCapital = cuotas.reduce((s, c) => s + c.capital, 0)
  const totalInteres = cuotas.reduce((s, c) => s + c.interes, 0)
  const mayorTotal = Math.max(...cuotas.map((c) => c.total))
  const pctCapital = (totalCapital / totalAPagar) * 100
  const prestamoRegistrado = resultado?.data?.prestamo

  return (
    <div className="cronograma">
      <div className="cronograma-totales">
        <div className="cronograma-total-dato">
          <span>Total capital</span>
          <strong>{soles(totalCapital)}</strong>
        </div>
        <div className="cronograma-total-dato">
          <span>Total interés (TEA 30 %)</span>
          <strong>{soles(totalInteres)}</strong>
        </div>
        <div className="cronograma-total-dato cronograma-total-dato--principal">
          <span>Total a pagar</span>
          <strong>{soles(totalAPagar)}</strong>
        </div>
      </div>

      {/* Gráfico simple: proporción capital vs interés del contrato (5.5.2). */}
      <div
        className="cronograma-grafico"
        role="img"
        aria-label={`Composición: ${pctCapital.toFixed(0)} % capital y ${(100 - pctCapital).toFixed(0)} % interés`}
      >
        <div className="cronograma-grafico-barra">
          <div className="cronograma-grafico-capital" style={{ width: `${pctCapital}%` }} />
        </div>
        <div className="cronograma-grafico-leyenda">
          <span className="cronograma-leyenda-cap">
            Capital {soles(totalCapital)} ({pctCapital.toFixed(1)} %)
          </span>
          <span className="cronograma-leyenda-int">
            Interés {soles(totalInteres)} ({(100 - pctCapital).toFixed(1)} %)
          </span>
        </div>
      </div>

      <div className="cronograma-tabla-envoltura">
        <table className="cronograma-tabla">
          <thead>
            <tr>
              <th scope="col">N.º</th>
              <th scope="col">Vencimiento</th>
              <th scope="col">Capital</th>
              <th scope="col">Interés</th>
              <th scope="col">Total</th>
              <th scope="col" aria-label="Proporción" className="cronograma-col-grafico" />
            </tr>
          </thead>
          <tbody>
            {cuotas.map((c) => (
              <tr key={c.numero}>
                <td>{c.numero}</td>
                <td>{fechaCorta(c.vencimiento)}</td>
                <td>{soles(c.capital)}</td>
                <td>{soles(c.interes)}</td>
                <td>{soles(c.total)}</td>
                <td className="cronograma-col-grafico">
                  <div className="cronograma-mini-barra" aria-hidden="true">
                    <div
                      className="cronograma-mini-capital"
                      style={{ width: `${(c.capital / mayorTotal) * 100}%` }}
                    />
                    <div
                      className="cronograma-mini-interes"
                      style={{ width: `${(c.interes / mayorTotal) * 100}%` }}
                    />
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {resultado?.ok ? (
        <Alerta tipo="ok">
          {resultado.data?.idempotente
            ? 'Este préstamo ya había sido registrado con la misma clave (idempotente).'
            : prestamoRegistrado
              ? `Préstamo originado: ${soles(prestamoRegistrado.principal)} en ${prestamoRegistrado.plazoMeses > 1 ? `${prestamoRegistrado.plazoMeses} cuotas de 30 días` : 'una sola cuota a 30 días'}, estado ${prestamoRegistrado.estado}.`
              : 'Préstamo originado correctamente.'}
        </Alerta>
      ) : resultado?.error ? (
        <Alerta tipo="error">{resultado.error.message}</Alerta>
      ) : null}

      <div className="campo">
        <label htmlFor="metodo-entrega">Medio de desembolso</label>
        <select id="metodo-entrega" value={metodo} disabled={cargandoConfirmacion || !permiteEfectivo}
          onChange={(evento) => onMetodo(evento.target.value)}>
          {permiteEfectivo && <option value="EFECTIVO">Efectivo</option>}
          <option value="TRANSFERENCIA">Transferencia</option>
        </select>
        <small className="campo-mensaje">
          {metodo === 'EFECTIVO'
            ? `Al confirmar se descuentan ${soles(totalCapital)} de tu caja y se activa el préstamo.`
            : 'Al confirmar se registra la transferencia y se activa el préstamo. El sistema no envía dinero.'}
        </small>
      </div>
      {metodo === 'TRANSFERENCIA' && (
        <CampoTexto id="referencia-entrega" etiqueta="N.º de operación de la transferencia"
          value={referencia} onChange={(evento) => onReferencia(evento.target.value)}
          disabled={cargandoConfirmacion} required />
      )}

      {onFirmar && (
        <div className="campo">
          <span className="campo-fijo-etiqueta">Firma del prestatario</span>
          <div className={`prestamo-firma${firmaPrestatario ? '' : ' prestamo-firma--vacia'}`}>
            {firmaPrestatario
              ? <img src={firmaPrestatario} alt="Firma del prestatario" />
              : 'Aún sin firma: el contrato queda con la línea en blanco.'}
          </div>
          <div className="prestamo-acciones">
            <Boton type="button" variante="secundario" disabled={cargandoConfirmacion} onClick={onFirmar}>
              {firmaPrestatario ? 'Cambiar firma' : 'Registrar firma'}
            </Boton>
            {firmaPrestatario && (
              <Boton type="button" variante="secundario" disabled={cargandoConfirmacion} onClick={onQuitarFirma}>
                Quitar firma
              </Boton>
            )}
          </div>
        </div>
      )}

      <div className="cronograma-acciones">
        {onVolver && (
          <Boton
            type="button"
            variante="secundario"
            onClick={onVolver}
            disabled={cargandoConfirmacion}
          >
            Volver a condiciones
          </Boton>
        )}
        <Boton onClick={onConfirmar} cargando={cargandoConfirmacion} disabled={!!resultado?.ok || (metodo === 'TRANSFERENCIA' && !referencia.trim())}>
          {resultado?.ok ? 'Préstamo confirmado' : 'Confirmar préstamo y desembolso'}
        </Boton>
      </div>
    </div>
  )
}
