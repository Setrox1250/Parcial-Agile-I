// Modo demostración de la pasarela: no mueve dinero ni llama a ningún proveedor.
// Sirve para presentar el flujo completo (cobro con tarjeta -> pago confirmado ->
// comprobante) sin cuenta de Culqi. La referencia empieza con "SIM-" para que un
// pago simulado nunca se confunda con uno real en el comprobante ni en la cartera.
export const PREFIJO_SIMULADO = "SIM-";

export function modoPasarela(env) {
  const modo = env.get("PASARELA_MODO");
  if (modo === "simulada" || modo === "culqi") return modo;
  return env.get("CULQI_SECRET_KEY") ? "culqi" : "simulada";
}

export function esTokenSimulado(tokenId) {
  return typeof tokenId === "string" && /^tkn_sim_[A-Za-z0-9]{8,}$/.test(tokenId);
}

export function cargoSimulado(idempotencyKey) {
  const sufijo = String(idempotencyKey).replace(/[^A-Za-z0-9]/g, "").slice(0, 12).toUpperCase();
  return { ok: true, cargoId: `${PREFIJO_SIMULADO}${sufijo}`, mensaje: null, codigo: null, http: 200 };
}

export const reembolsoSimulado = () => ({ ok: true, http: 200 });
