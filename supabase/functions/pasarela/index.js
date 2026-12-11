// Pasarelas de pago (Mercado Pago principal, Culqi de respaldo y un modo de
// demostración que solo se activa a propósito).
//
//   GET  /pasarela -> { habilitada, proveedores: [{ id, nombre, metodos, publicKey }] }
//   POST /pasarela -> { proveedor, metodo, prestamoId, monto, tokenId, email,
//                       idempotencyKey, ...datos del proveedor }
//                     Cobra y registra el pago como medio PASARELA, que queda
//                     CONFIRMADO e imputado de inmediato, con comprobante.
//
// Secretos (supabase secrets set), por pasarela:
//   MERCADOPAGO_ACCESS_TOKEN y MERCADOPAGO_PUBLIC_KEY
//   CULQI_SECRET_KEY y CULQI_PUBLIC_KEY
//   PASARELA_PROVEEDORES (opcional; ver proveedores.js). "simulada" no pide llaves,
//   no mueve dinero y marca la referencia con SIM-.
// Las llaves secretas nunca salen de aquí.
import { handleCors } from "../_shared/cors.js";
import { json, errorResponse } from "../_shared/response.js";
import { requireAuth, requireRole } from "../_shared/auth.js";
import { createAdminClient } from "../_shared/supabase.js";
import { obtenerCorrelacion } from "../_shared/auditoria.js";
import { proveedoresDisponibles } from "./proveedores.js";
import { cobrar } from "./cobrar.js";

const ROLES = ["ADMIN", "SUPERVISOR_FINANCIERO"];
const env = (nombre) => Deno.env.get(nombre);

Deno.serve(async (req) => {
  const preflight = handleCors(req);
  if (preflight) return preflight;

  const { perfil, error } = await requireAuth(req);
  if (error) return error;
  const errorRol = requireRole(perfil, ROLES);
  if (errorRol) return errorRol;

  if (req.method === "GET") {
    const proveedores = proveedoresDisponibles(env).map((p) => ({
      id: p.id, nombre: p.nombre, metodos: p.metodos,
      publicKey: p.publicaEnv ? env(p.publicaEnv) : null,
    }));
    return json({ habilitada: proveedores.length > 0, proveedores });
  }
  if (req.method !== "POST") return errorResponse("Use GET o POST", 405, "METHOD_NOT_ALLOWED");

  let body;
  try {
    body = await req.json();
  } catch {
    return errorResponse("Cuerpo JSON inválido", 400, "INVALID_JSON");
  }
  return cobrar(createAdminClient(), perfil, body, obtenerCorrelacion(req), {
    disponibles: proveedoresDisponibles(env), env,
  });
});
