import { useEffect, useState } from 'react'
import Alerta from '../../components/ui/Alerta.jsx'
import Dialogo from '../../components/ui/Dialogo.jsx'
import FirmaModal from '../../components/firma/FirmaModal.jsx'
import { useAuth } from '../../context/AuthContext.jsx'
import { fijarModo, guardarFirma, obtenerConfiguracion, quitarFirma } from '../../services/configuracion.js'
import './configuracion.css'

// Configuración del negocio (solo ADMIN): firma que se imprime en el contrato.
export default function ConfiguracionPage() {
  const { recargarPerfil } = useAuth()
  const [config, setConfig] = useState(null)
  const [error, setError] = useState(null)
  const [mensaje, setMensaje] = useState(null)
  const [dibujando, setDibujando] = useState(false)
  const [confirmandoQuitar, setConfirmandoQuitar] = useState(false)
  const [confirmandoModo, setConfirmandoModo] = useState(false)
  const [ocupado, setOcupado] = useState(false)

  useEffect(() => {
    let vigente = true
    obtenerConfiguracion().then((r) => {
      if (!vigente) return
      if (r.ok) setConfig(r.data)
      else setError(r.error.message)
    })
    return () => { vigente = false }
  }, [])

  async function alGuardarFirma(png) {
    setOcupado(true)
    setError(null)
    const r = await guardarFirma(png)
    setOcupado(false)
    if (!r.ok) { setError(r.error.message); return }
    setConfig((c) => ({ ...c, firma: r.data.firma }))
    setDibujando(false)
    setMensaje('Firma guardada. Aparecerá en los contratos.')
  }

  async function alQuitarFirma() {
    setOcupado(true)
    setError(null)
    const r = await quitarFirma()
    setOcupado(false)
    setConfirmandoQuitar(false)
    if (!r.ok) { setError(r.error.message); return }
    setConfig((c) => ({ ...c, firma: null }))
    setMensaje('Firma quitada. Los contratos quedan con la línea en blanco.')
  }

  async function alCambiarModo() {
    setOcupado(true)
    setError(null)
    const destino = !config.modoDemo
    const r = await fijarModo(destino)
    setOcupado(false)
    setConfirmandoModo(false)
    if (!r.ok) { setError(r.error.message); return }
    setConfig((c) => ({ ...c, modoDemo: r.data.modoDemo }))
    await recargarPerfil?.()
    setMensaje(r.data.modoDemo ? 'Modo demostración activado.' : 'Modo producción activado.')
  }

  if (!config && !error) return <section className="pagina"><p className="cargando">Cargando configuración…</p></section>

  return (
    <section className="pagina">
      <h1>Configuración</h1>
      {error && <Alerta tipo="error">{error}</Alerta>}
      {mensaje && <Alerta tipo="ok">{mensaje}</Alerta>}

      {config && (
        <article className="config-tarjeta" aria-labelledby="titulo-firma">
          <h2 id="titulo-firma">Firma del negocio</h2>
          <p>Se imprime sobre la línea de «LA EMPRESA PRESTAMISTA» en el contrato (pantalla y PDF).</p>
          <div className={`firma-vista${config.firma ? '' : ' firma-vista--vacia'}`}>
            {config.firma
              ? <img src={config.firma} alt="Firma del negocio configurada" />
              : 'Sin firma configurada: el contrato muestra la línea en blanco.'}
          </div>
          <div className="config-acciones">
            <button type="button" className="btn" onClick={() => { setMensaje(null); setDibujando(true) }}>
              {config.firma ? 'Cambiar firma' : 'Configurar firma'}
            </button>
            {config.firma && (
              <button type="button" className="btn btn-secundario" onClick={() => setConfirmandoQuitar(true)}>
                Quitar firma
              </button>
            )}
          </div>
        </article>
      )}

      {config && (
        <article className="config-tarjeta" aria-labelledby="titulo-modo">
          <h2 id="titulo-modo">Modo de operación</h2>
          <p>
            Estado actual:{' '}
            <strong className={`modo-rotulo ${config.modoDemo ? 'modo-rotulo--demo' : 'modo-rotulo--produccion'}`}>
              {config.modoDemo ? 'Modo demostración' : 'Modo producción'}
            </strong>
          </p>
          <ul className="modo-lista">
            <li><strong>Demostración:</strong> «Nuevo crédito» permite elegir una fecha de préstamo desde el 01/01/2000 y continuar sin la revisión presencial del DNI. Sirve para probar mora, colores y judiciales.</li>
            <li><strong>Producción:</strong> la fecha de originación es siempre la de hoy y se exige la revisión presencial del DNI.</li>
          </ul>
          <div className="config-acciones">
            <button type="button" className="btn btn-secundario" onClick={() => { setMensaje(null); setConfirmandoModo(true) }}>
              {config.modoDemo ? 'Pasar a modo producción' : 'Pasar a modo demostración'}
            </button>
          </div>
        </article>
      )}

      {confirmandoModo && config && (
        <Dialogo
          tipo="confirmacion"
          titulo={config.modoDemo ? 'Pasar a modo producción' : 'Pasar a modo demostración'}
          mensaje={config.modoDemo
            ? 'Desde ahora «Nuevo crédito» solo permite la fecha de hoy y exige la revisión presencial del DNI. Los préstamos ya registrados no cambian.'
            : 'Desde ahora «Nuevo crédito» permite fechas anteriores y no exige la revisión presencial del DNI. Úsalo solo para pruebas.'}
          textoAceptar={config.modoDemo ? 'Pasar a producción' : 'Pasar a demostración'}
          ocupado={ocupado}
          onAceptar={alCambiarModo}
          onCancelar={() => setConfirmandoModo(false)}
        />
      )}

      {dibujando && (
        <FirmaModal guardando={ocupado} onGuardar={alGuardarFirma} onCerrar={() => setDibujando(false)} />
      )}
      {confirmandoQuitar && (
        <Dialogo
          tipo="confirmacion"
          titulo="Quitar la firma"
          mensaje="Los contratos volverán a mostrar la línea de firma del negocio en blanco."
          textoAceptar="Quitar firma"
          ocupado={ocupado}
          onAceptar={alQuitarFirma}
          onCancelar={() => setConfirmandoQuitar(false)}
        />
      )}
    </section>
  )
}
