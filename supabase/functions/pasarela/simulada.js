// Modo demostración de la pasarela: no mueve dinero ni llama a ningún proveedor.
// Sirve para presentar el flujo completo (cobro -> pago confirmado -> comprobante)
// si no hay cuenta de pasarela. Solo se activa si PASARELA_PROVEEDORES lo nombra,
// para que en producción nunca se confirme un cobro falso por falta de llaves.
// La referencia empieza con "SIM-" para no confundirlo con un cobro real.
export const PREFIJO_SIMULADO = "SIM-";

export function esTokenSimulado(tokenId) {
  return typeof tokenId === "string" && /^tkn_sim_[A-Za-z0-9]{8,}$/.test(tokenId);
}

export const simulada = {
  id: "simulada",
  nombre: "simulado",
  metodos: ["TARJETA"],
  tokenValido: esTokenSimulado,
  leerDatos: () => ({ datos: {}, error: null }),
  cobrar({ clave }) {
    const sufijo = String(clave).replace(/^pasarela-/, "").replace(/[^A-Za-z0-9]/g, "").slice(0, 16).toUpperCase();
    const cargoId = `${PREFIJO_SIMULADO}${sufijo}`;
    return Promise.resolve({ ok: true, cargoId, referencia: cargoId });
  },
  reembolsar: () => Promise.resolve({ ok: true }),
};
