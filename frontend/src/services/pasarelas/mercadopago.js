import { cargarScript } from './cargarScript.js'

// SDK JS de Mercado Pago: los datos de la tarjeta y el código de Yape van
// directo a Mercado Pago; a nuestro servidor solo llega el token.
async function instancia(publicKey) {
  const MercadoPago = await cargarScript('https://sdk.mercadopago.com/js/v2', 'MercadoPago')
  return new MercadoPago(publicKey, { locale: 'es-PE' })
}

export async function crearTokenYape({ publicKey, celular, otp }) {
  const mp = await instancia(publicKey)
  try {
    const token = await mp.yape({ phoneNumber: celular, otp }).create()
    if (token?.id) return token.id
  } catch {
    // El SDK no entrega un mensaje apto para el cajero.
  }
  throw new Error('Yape no aceptó el celular o el código de aprobación. Genere un código nuevo en la app e intente otra vez.')
}

// Card Payment Brick. `alEnviar` recibe los datos del formulario ya tokenizados.
// Se montan de uno en uno: si dos se crean a la vez (React monta, desmonta y
// vuelve a montar en desarrollo), el SDK falla con "removeChild". Un montaje que
// ya se descartó (`cancelado`) no crea nada y devuelve undefined.
let turno = Promise.resolve()

export function montarFormularioTarjeta({ publicKey, contenedorId, monto, email, alEnviar, alError, cancelado }) {
  const montaje = turno.then(async () => {
    const mp = await instancia(publicKey)
    if (cancelado()) return undefined
    const formulario = await mp.bricks().create('cardPayment', contenedorId, {
      initialization: { amount: monto, payer: { email } },
      customization: { paymentMethods: { maxInstallments: 1 } },
      callbacks: { onReady: () => {}, onSubmit: alEnviar, onError: alError },
    })
    if (!cancelado()) return formulario
    formulario?.unmount()
    return undefined
  })
  turno = montaje.catch(() => {})
  return montaje
}
