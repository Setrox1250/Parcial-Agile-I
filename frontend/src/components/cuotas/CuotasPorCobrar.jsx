import { useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { useCuotasEnVivo } from './useCuotasEnVivo.js'
import { useBusquedaCuotas } from './useBusquedaCuotas.js'
import TablaCuotas from './TablaCuotas.jsx'
import PanelCobro from './PanelCobro.jsx'
import { useAuth } from '../../context/AuthContext.jsx'

const MIN_BUSQUEDA = 3

// Tabla de cuotas por cobrar de Inicio con cobro en el sitio. Al registrarse un
// pago solo se refresca la tabla; el panel se cierra únicamente con onCerrar,
// para que el usuario vea el resultado y pueda abrir el comprobante.
// Con ?q=<texto> (≥3 caracteres) muestra los resultados de buscar cuotas por cliente;
// `recarga` sube cuando se busca otra vez el mismo texto, para volver a pedirlos.
export default function CuotasPorCobrar({ recarga = 0 }) {
  const [params, setParams] = useSearchParams()
  const q = (params.get('q') ?? '').trim()
  const [todas, setTodas] = useState(false)
  const { usuario } = useAuth()

  if (q.length >= MIN_BUSQUEDA) {
    const volver = () => {
      const siguiente = new URLSearchParams(params)
      siguiente.delete('q')
      setParams(siguiente)
    }
    return <ResultadosCuotas key={q} q={q} recarga={recarga} onVolver={volver} />
  }
  // El ADMIN ya ve todas las sucursales; el resto puede ampliar la lista.
  const puedeAmpliar = usuario?.rol !== 'ADMIN'
  return (
    <CuotasEnVivo
      key={todas ? 'todas' : 'propia'}
      todas={todas}
      onAlternar={puedeAmpliar ? () => setTodas((v) => !v) : null}
    />
  )
}

function CuotasEnVivo({ todas, onAlternar }) {
  const { filas, truncado, cargando, error, recargar } = useCuotasEnVivo({ todas })
  const [cobro, setCobro] = useState(null)

  return (
    <div className="inicio-cuotas">
      {onAlternar && (
        <div className="cuotas-alcance">
          <span>{todas ? 'Mostrando también las cuotas de otras sucursales y los préstamos judiciales.' : 'Mostrando las cuotas de tu sucursal. Los judiciales y las otras sucursales se ven con «Ver más» o al buscar un cliente.'}</span>
          <button type="button" className="btn btn-secundario" onClick={onAlternar} disabled={cargando}>
            {todas ? 'Ver menos' : 'Ver más'}
          </button>
        </div>
      )}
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
          cuotaNumero={cobro.numero}
          filas={filas}
          onRegistrado={() => recargar()}
          onCerrar={() => setCobro(null)}
        />
      )}
    </div>
  )
}

function ResultadosCuotas({ q, recarga, onVolver }) {
  const { filas, truncado, cargando, error, recargar } = useBusquedaCuotas(q, recarga)
  const [cobro, setCobro] = useState(null)

  return (
    <div className="inicio-cuotas">
      <div className="cuotas-resultados-cabecera">
        <h2>Resultados para «{q}»</h2>
        <button type="button" className="btn" onClick={onVolver}>Volver a mis cuotas</button>
      </div>
      <TablaCuotas
        modo="resultados"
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
          cuotaNumero={cobro.numero}
          filas={filas}
          onRegistrado={() => recargar()}
          onCerrar={() => setCobro(null)}
        />
      )}
    </div>
  )
}
