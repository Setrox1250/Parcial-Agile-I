import { useEffect, useId, useRef, useState } from 'react'
import { crearTokenYape, montarFormularioTarjeta } from '../../services/pasarelas/mercadopago.js'
import { obtenerTokenTarjeta } from '../../services/pasarelas/culqi.js'

// Captura del medio en la pasarela elegida. Cada variante termina entregando a
// `onToken` el token y los datos que necesita el servidor para cobrar.
//   opcion: { proveedor, metodo, publicKey }
export default function PagoEnLinea({ opcion, monto, email, enviando, onToken, onFallo }) {
  if (opcion.proveedor === 'mercadopago' && opcion.metodo === 'TARJETA') {
    return <TarjetaMercadoPago opcion={opcion} monto={monto} email={email} onToken={onToken} onFallo={onFallo} />
  }
  if (opcion.proveedor === 'mercadopago') {
    return <YapeMercadoPago opcion={opcion} enviando={enviando} onToken={onToken} onFallo={onFallo} />
  }
  if (opcion.proveedor === 'simulada') {
    return <TarjetaSimulada enviando={enviando} onToken={onToken} />
  }
  return <TarjetaCulqi opcion={opcion} monto={monto} enviando={enviando} onToken={onToken} onFallo={onFallo} />
}

function TarjetaMercadoPago({ opcion, monto, email, onToken, onFallo }) {
  const contenedor = useRef(null)
  const id = `brick-${useId().replace(/[^a-zA-Z0-9]/g, '')}`
  // El Brick guarda sus callbacks al crearse: se leen siempre los vigentes.
  const manejadores = useRef({ onToken, onFallo })
  useEffect(() => {
    manejadores.current = { onToken, onFallo }
  })

  useEffect(() => {
    let cancelado = false
    let formulario = null
    // Un hijo propio por montaje evita formularios duplicados al remontar.
    const hijo = document.createElement('div')
    hijo.id = `${id}-${Date.now()}`
    contenedor.current.appendChild(hijo)

    montarFormularioTarjeta({
      publicKey: opcion.publicKey,
      contenedorId: hijo.id,
      monto,
      email,
      alEnviar: (datos) => manejadores.current.onToken({
        tokenId: datos.token,
        paymentMethodId: datos.payment_method_id,
        issuerId: datos.issuer_id,
        documento: datos.payer?.identification,
        email: datos.payer?.email || email,
      }),
      alError: (e) => {
        // Un formulario descartado a medio crear avisa de un error: se ignora.
        if (!cancelado && e?.type === 'critical') manejadores.current.onFallo('No se pudo mostrar el formulario de Mercado Pago.')
      },
      cancelado: () => cancelado,
    })
      .then((creado) => {
        formulario = creado
        // Con una llave pública inválida el SDK devuelve null sin avisar.
        if (!cancelado && !creado) manejadores.current.onFallo('No se pudo mostrar el formulario de Mercado Pago. Revise la llave pública.')
      })
      .catch((e) => {
        if (!cancelado) manejadores.current.onFallo(e.message)
      })

    return () => {
      cancelado = true
      formulario?.unmount()
      hijo.remove()
    }
  }, [id, opcion.publicKey, monto, email])

  return <div ref={contenedor} />
}

function YapeMercadoPago({ opcion, enviando, onToken, onFallo }) {
  const [celular, setCelular] = useState('')
  const [otp, setOtp] = useState('')
  const [generando, setGenerando] = useState(false)
  const ocupado = enviando || generando
  const completo = /^9\d{8}$|^1{8}\d$/.test(celular) && /^\d{6}$/.test(otp)

  async function cobrar(evento) {
    evento.preventDefault()
    setGenerando(true)
    try {
      const tokenId = await crearTokenYape({ publicKey: opcion.publicKey, celular, otp })
      await onToken({ tokenId })
    } catch (e) {
      onFallo(e.message)
    } finally {
      setGenerando(false)
    }
  }

  return (
    <form className="formulario" onSubmit={cobrar} noValidate>
      <label>
        Celular afiliado a Yape
        <input
          type="tel"
          inputMode="numeric"
          maxLength={9}
          value={celular}
          onChange={(e) => setCelular(e.target.value.replace(/\D/g, ''))}
          disabled={ocupado}
        />
      </label>
      <label>
        Código de aprobación (6 dígitos, en la app Yape)
        <input
          type="text"
          inputMode="numeric"
          autoComplete="one-time-code"
          maxLength={6}
          value={otp}
          onChange={(e) => setOtp(e.target.value.replace(/\D/g, ''))}
          disabled={ocupado}
        />
      </label>
      <p className="cargando">El monto máximo por operación lo define la cuenta Yape del cliente.</p>
      <button type="submit" className="btn" disabled={ocupado || !completo}>
        {ocupado ? 'Cobrando…' : 'Cobrar con Yape'}
      </button>
    </form>
  )
}

function TarjetaCulqi({ opcion, monto, enviando, onToken, onFallo }) {
  async function pagar() {
    try {
      const tokenId = await obtenerTokenTarjeta({ publicKey: opcion.publicKey, monto, titulo: 'Pago de préstamo' })
      await onToken({ tokenId })
    } catch (e) {
      onFallo(e.message)
    }
  }

  return (
    <button type="button" className="btn" onClick={pagar} disabled={enviando}>
      {enviando ? 'Cobrando…' : 'Pagar con tarjeta'}
    </button>
  )
}

// Modo demostración: no pide datos de tarjeta ni mueve dinero.
function TarjetaSimulada({ enviando, onToken }) {
  return (
    <>
      <p className="aviso">Modo demostración: el cobro se simula y no se mueve dinero real.</p>
      <button type="button" className="btn" disabled={enviando} onClick={() => onToken({ tokenId: `tkn_sim_${crypto.randomUUID().replaceAll('-', '')}` })}>
        {enviando ? 'Cobrando…' : 'Simular pago con tarjeta'}
      </button>
    </>
  )
}
