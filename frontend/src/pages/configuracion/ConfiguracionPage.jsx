import { useCallback, useEffect, useState } from 'react'
import Alerta from '../../components/ui/Alerta.jsx'
import Dialogo from '../../components/ui/Dialogo.jsx'
import FirmaModal from './FirmaModal.jsx'
import { guardarFirma, obtenerConfiguracion, quitarFirma } from '../../services/configuracion.js'
import './configuracion.css'

// Configuración del negocio (solo ADMIN): firma que se imprime en el contrato.
export default function ConfiguracionPage() {
  const [config, setConfig] = useState(null)
  const [error, setError] = useState(null)
  const [mensaje, setMensaje] = useState(null)
  const [dibujando, setDibujando] = useState(false)
  const [confirmandoQuitar, setConfirmandoQuitar] = useState(false)
  const [ocupado, setOcupado] = useState(false)

  const cargar = useCallback(async () => {
    const r = await obtenerConfiguracion()
    if (r.ok) setConfig(r.data)
    else setError(r.error.message)
  }, [])

  useEffect(() => {
    cargar()
  }, [cargar])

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
