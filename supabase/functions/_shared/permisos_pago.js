// Reglas de acceso a un pago cuando se puede cobrar un préstamo de otra
// sucursal (lineamiento del profesor, dic-2026). Las reglas son funciones puras:
// sin base ni red. Las usan las funciones `pagos` y `documentos`.
//
// Una sucursal "coincide" solo si ambas son no nulas e iguales: un perfil sin
// sucursal no coincide con un préstamo sin sucursal.

function mismaSucursal(perfil, sucursalId) {
  return Boolean(perfil.sucursal_id) && perfil.sucursal_id === sucursalId;
}

// Ver el pago o su comprobante: ADMIN, quien lo registró, o alguien de la
// sucursal del préstamo o de la del registrante (quien puede verificar, puede ver).
export function puedeVerPago(perfil, { sucursalPrestamo, sucursalRegistrante = null, registra }) {
  if (perfil.rol === "ADMIN") return true;
  if (registra && perfil.auth_user_id === registra) return true;
  return mismaSucursal(perfil, sucursalPrestamo) || mismaSucursal(perfil, sucursalRegistrante);
}

// Confirmar o rechazar una transferencia: ADMIN, o alguien de la sucursal del
// préstamo o de la del registrante. Desde dic-2026 también puede quien la registró
// (ya no rige la separación de funciones R2).
export function puedeVerificarPago(perfil, { sucursalPrestamo, sucursalRegistrante, registra }) {
  if (registra && perfil.auth_user_id === registra) return true;
  if (perfil.rol === "ADMIN") return true;
  return mismaSucursal(perfil, sucursalPrestamo) || mismaSucursal(perfil, sucursalRegistrante);
}

// Sucursal del perfil que registró el pago; null si no hubo registrante o el
// perfil no tiene sucursal. Devuelve { sucursal, error }.
export async function sucursalDelRegistrante(admin, registra) {
  if (!registra) return { sucursal: null, error: null };
  const { data, error } = await admin
    .from("perfiles")
    .select("sucursal_id")
    .eq("auth_user_id", registra)
    .maybeSingle();
  if (error) return { sucursal: null, error };
  return { sucursal: data?.sucursal_id ?? null, error: null };
}
