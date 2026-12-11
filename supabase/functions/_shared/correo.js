// Igual que frontend/src/utils/correo.js: Mercado Pago rechaza dominios .test,
// puntos finales o dobles, terminaciones de una letra y comas.
export const CORREO_VALIDO = /^[^\s@,]+@(?:[a-z0-9-]+\.)+(?!test$)[a-z]{2,}$/i;
