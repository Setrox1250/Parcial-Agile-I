import { cargarScript } from './cargarScript.js'

// Abre Culqi Checkout y resuelve con el id del token (tkn_…) o rechaza si la
// tarjeta es inválida. Culqi invoca `window.culqi` al terminar.
export async function obtenerTokenTarjeta({ publicKey, monto, titulo }) {
  const Culqi = await cargarScript('https://checkout.culqi.com/js/v4', 'Culqi')
  return new Promise((resolver, rechazar) => {
    Culqi.publicKey = publicKey
    Culqi.settings({ title: titulo, currency: 'PEN', amount: Math.round(Number(monto) * 100) })
    Culqi.options({ lang: 'auto', modal: true, paymentMethods: { tarjeta: true } })
    window.culqi = () => {
      if (Culqi.token?.id) {
        const id = Culqi.token.id
        Culqi.close()
        resolver(id)
      } else {
        rechazar(new Error(Culqi.error?.user_message ?? 'No se pudo validar la tarjeta.'))
      }
    }
    Culqi.open()
  })
}
