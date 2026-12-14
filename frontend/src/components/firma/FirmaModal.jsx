import { useEffect, useRef, useState } from 'react'
import Modal from '../ui/Modal.jsx'
import { limitesDelTrazo } from '../../utils/firma.js'
import './firma.css'

const ANCHO = 600
const ALTO = 200
const MARGEN = 8
const MAX_CARACTERES = 300000 // mismo tope que valida el servidor

// Ventana para dibujar la firma con mouse, dedo o lápiz. Entrega un PNG de fondo
// transparente recortado al trazo (onGuardar(dataUrl)).
export default function FirmaModal({
  onGuardar,
  onCerrar,
  guardando = false,
  titulo = 'Firma del negocio',
  eyebrow = 'CONFIGURACIÓN',
  textoGuardar = 'Guardar firma',
}) {
  const lienzoRef = useRef(null)
  const dibujandoRef = useRef(false)
  const ultimoRef = useRef(null)
  const [dpr] = useState(() => Math.max(1, Math.min(3, window.devicePixelRatio || 1)))
  const [error, setError] = useState(null)

  useEffect(() => {
    const ctx = lienzoRef.current.getContext('2d')
    ctx.lineCap = 'round'
    ctx.lineJoin = 'round'
    ctx.lineWidth = 2.5 * dpr
    ctx.strokeStyle = '#111111'
  }, [dpr])

  function posicion(evento) {
    const caja = lienzoRef.current.getBoundingClientRect()
    return {
      x: ((evento.clientX - caja.left) / caja.width) * ANCHO * dpr,
      y: ((evento.clientY - caja.top) / caja.height) * ALTO * dpr,
    }
  }

  function empezar(evento) {
    evento.preventDefault()
    lienzoRef.current.setPointerCapture(evento.pointerId)
    dibujandoRef.current = true
    const punto = posicion(evento)
    ultimoRef.current = punto
    // Un toque sin movimiento deja un punto.
    const ctx = lienzoRef.current.getContext('2d')
    ctx.beginPath()
    ctx.moveTo(punto.x, punto.y)
    ctx.lineTo(punto.x + 0.01, punto.y)
    ctx.stroke()
    setError(null)
  }

  function trazar(evento) {
    if (!dibujandoRef.current) return
    const punto = posicion(evento)
    const ctx = lienzoRef.current.getContext('2d')
    ctx.beginPath()
    ctx.moveTo(ultimoRef.current.x, ultimoRef.current.y)
    ctx.lineTo(punto.x, punto.y)
    ctx.stroke()
    ultimoRef.current = punto
  }

  function terminar() {
    dibujandoRef.current = false
    ultimoRef.current = null
  }

  function borrar() {
    const lienzo = lienzoRef.current
    lienzo.getContext('2d').clearRect(0, 0, lienzo.width, lienzo.height)
    setError(null)
  }

  function guardar() {
    const lienzo = lienzoRef.current
    const ctx = lienzo.getContext('2d')
    const caja = limitesDelTrazo(ctx.getImageData(0, 0, lienzo.width, lienzo.height).data, lienzo.width, lienzo.height)
    if (!caja) {
      setError('Dibuja tu firma antes de guardar.')
      return
    }
    const margen = MARGEN * dpr
    const x = Math.max(0, caja.x - margen)
    const y = Math.max(0, caja.y - margen)
    const ancho = Math.min(lienzo.width - x, caja.ancho + 2 * margen)
    const alto = Math.min(lienzo.height - y, caja.alto + 2 * margen)
    const recorte = document.createElement('canvas')
    recorte.width = ancho
    recorte.height = alto
    recorte.getContext('2d').drawImage(lienzo, x, y, ancho, alto, 0, 0, ancho, alto)
    const png = recorte.toDataURL('image/png')
    if (png.length > MAX_CARACTERES) {
      setError('La firma es demasiado grande. Hazla más simple o más pequeña.')
      return
    }
    onGuardar(png)
  }

  return (
    <Modal
      titulo={titulo}
      eyebrow={eyebrow}
      subtitulo="Dibuja la firma con el mouse, el dedo o un lápiz táctil."
      onCerrar={guardando ? undefined : onCerrar}
      bloquearCierre={guardando}
      busy={guardando}
      acciones={(
        <>
          <button type="button" className="btn btn-secundario" onClick={borrar} disabled={guardando}>Borrar</button>
          <button type="button" className="btn btn-secundario" onClick={onCerrar} disabled={guardando}>Cancelar</button>
          <button type="button" className="btn" onClick={guardar} disabled={guardando}>
            {guardando ? 'Guardando…' : textoGuardar}
          </button>
        </>
      )}
    >
      <div className="firma-lienzo-caja">
        <canvas
          ref={lienzoRef}
          className="firma-lienzo"
          width={ANCHO * dpr}
          height={ALTO * dpr}
          aria-label="Área para dibujar la firma"
          onPointerDown={empezar}
          onPointerMove={trazar}
          onPointerUp={terminar}
          onPointerCancel={terminar}
        />
        <span className="firma-lienzo-linea" aria-hidden="true" />
      </div>
      {error && <p className="alerta alerta--error" role="alert">{error}</p>}
    </Modal>
  )
}
