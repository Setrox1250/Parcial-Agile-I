// Reglas de acceso a un pago cuando se puede cobrar un préstamo de otra
// sucursal (lineamiento del profesor, dic-2026). Funciones puras: sin base ni red.
//
// Una sucursal "coincide" solo si ambas son no nulas e iguales: un perfil sin
// sucursal no coincide con un préstamo sin sucursal.

function mismaSucursal(perfil, sucursalId) {
  return Boolean(perfil.sucursal_id) && perfil.sucursal_id === sucursalId;
}

// Ver el pago o su comprobante: ADMIN, quien lo registró o la sucursal del préstamo.
export function puedeVerPago(perfil, { sucursalPrestamo, registra }) {
  if (perfil.rol === "ADMIN") return true;
  if (registra && perfil.auth_user_id === registra) return true;
  return mismaSucursal(perfil, sucursalPrestamo);
}

// Confirmar o rechazar una transferencia: ADMIN o alguien de la sucursal del
// préstamo o de la del registrante, nunca quien la registró.
export function puedeVerificarPago(perfil, { sucursalPrestamo, sucursalRegistrante, registra }) {
  if (registra && perfil.auth_user_id === registra) return false;
  if (perfil.rol === "ADMIN") return true;
  return mismaSucursal(perfil, sucursalPrestamo) || mismaSucursal(perfil, sucursalRegistrante);
}
