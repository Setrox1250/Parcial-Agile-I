import { useEffect, useState } from 'react'
import { listarFondos } from '../../services/cuotas.js'
import { soles } from '../../utils/dinero.js'
import '../../pages/cartera/cartera.css'

// Fondo para prestar por sucursal (Inicio, ADMIN y SUPERVISOR_FINANCIERO).
// Si no carga o no hay fondos no muestra nada: nunca debe estorbar a la tabla de cuotas.
export default function FondosSucursal() {
  const [fondos, setFondos] = useState([])

  useEffect(() => {
    let vigente = true
    listarFondos().then((respuesta) => {
      if (vigente && respuesta.ok) setFondos(respuesta.data.fondos)
    })
    return () => { vigente = false }
  }, [])

  if (fondos.length === 0) return null

  return (
    <section className="cartera-fondos" aria-label="Fondo por sucursal">
      <h2>Fondo para prestar{fondos.length > 1 ? ' por sucursal' : ''}</h2>
      <div className="cartera-fondos-grid">
        {fondos.map((f) => {
          const usado = f.capitalAsignado > 0
            ? Math.min(100, Math.max(0, ((f.capitalAsignado - f.disponible) / f.capitalAsignado) * 100))
            : 100
          return (
            <article key={f.sucursalId} className={`tarjeta cartera-fondo${f.propia ? ' cartera-fondo--propia' : ''}`}>
              <header>
                <strong>{f.nombre}</strong>
                {f.propia && <span className="cartera-fondo-tu">Tu sucursal</span>}
              </header>
              <span className="cartera-fondo-etiqueta">Disponible</span>
              <strong className={f.disponible <= 0 ? 'cartera-fondo-valor cartera-fondo-valor--agotado' : 'cartera-fondo-valor'}>
                {soles(f.disponible)}
              </strong>
              <div className="cartera-fondo-barra" role="img" aria-label={`${Math.round(usado)} % del fondo utilizado`}>
                <span style={{ width: `${usado}%` }} />
              </div>
              <dl>
                <div><dt>Asignado</dt><dd>{soles(f.capitalAsignado)}</dd></div>
                <div><dt>Prestado</dt><dd>{soles(f.desembolsado)}</dd></div>
                <div><dt>Reservado</dt><dd>{soles(f.reservado)}</dd></div>
                <div><dt>Cobrado</dt><dd>{soles(f.cobrado)}</dd></div>
              </dl>
            </article>
          )
        })}
      </div>
    </section>
  )
}
