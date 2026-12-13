// Correo del pagador para el cobro en línea. Igual que la validación del
// servidor (pasarela/proveedores.js): Mercado Pago rechaza dominios .test,
// puntos finales o dobles, terminaciones de una letra y comas.
const CORREO = /^[^\s@,]+@(?:[a-z0-9-]+\.)+(?!test$)[a-z]{2,}$/i

export function correoValido(correo) {
  return CORREO.test(String(correo ?? '').trim())
}
