import { useState } from 'react'
import { useCuotasEnVivo } from './useCuotasEnVivo.js'
import TablaCuotas from './TablaCuotas.jsx'
import PanelCobro from './PanelCobro.jsx'

// Tabla de cuotas por cobrar de Inicio con cobro en el sitio. Al registrarse un
// pago solo se refresca la tabla; el panel se cierra únicamente con onCerrar,
// para que el usuario vea el resultado y pueda abrir el comprobante.
export default function CuotasPorCobrar() {
  const { filas, truncado, cargando, error, recargar } = useCuotasEnVivo()
  const [cobro, setCobro] = useState(null)

  return (
    <div className="inicio-cuotas">
      <TablaCuotas
        filas={filas}
        cargando={cargando}
        error={error}
        truncado={truncado}
        onCobrar={setCobro}
      />
      {cobro && (
        <PanelCobro
          key={cobro.prestamoId}
          prestamoId={cobro.prestamoId}
          filas={filas}
          onRegistrado={() => recargar()}
          onCerrar={() => setCobro(null)}
        />
      )}
    </div>
  )
}
