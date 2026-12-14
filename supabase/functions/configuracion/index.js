// Configuración del negocio.
//   GET    /configuracion        -> { firma, modoDemo }            (ADMIN y SUPERVISOR_FINANCIERO)
//   PATCH  /configuracion/firma  -> { firma }  guarda la firma     (solo ADMIN)
//   DELETE /configuracion/firma  -> { firma: null }                (solo ADMIN)
//   PATCH  /configuracion/modo   -> { modoDemo } alterna el modo   (solo ADMIN)
// (PATCH y no PUT: el CORS compartido solo permite GET, POST, PATCH y DELETE.)
// La firma se imprime en el contrato. Cada cambio queda en auditoría (sin guardar la imagen).
import { handleCors } from "../_shared/cors.js";
import { json, errorResponse } from "../_shared/response.js";
import { requireAuth, requireRole } from "../_shared/auth.js";
import { createAdminClient } from "../_shared/supabase.js";
import { auditar, obtenerCorrelacion } from "../_shared/auditoria.js";
import { parseFirma, parseModo } from "./validar.js";

const LECTORES = ["ADMIN", "SUPERVISOR_FINANCIERO"];

function subruta(pathname) {
  const segmentos = pathname.split("/").filter(Boolean);
  const idx = segmentos.lastIndexOf("configuracion");
  return idx === -1 ? null : segmentos.slice(idx + 1).join("/");
}

Deno.serve(async (req) => {
  const preflight = handleCors(req);
  if (preflight) return preflight;

  const { perfil, error: errorAuth } = await requireAuth(req);
  if (errorAuth) return errorAuth;
  const errorRol = requireRole(perfil, LECTORES);
  if (errorRol) return errorRol;

  const ruta = subruta(new URL(req.url).pathname);
  const admin = createAdminClient();
  const correlacion = obtenerCorrelacion(req);

  if (ruta === "" && req.method === "GET") {
    const [firma, modo] = await Promise.all([
      admin.rpc("obtener_firma_negocio"),
      admin.rpc("originacion_modo_demo"),
    ]);
    if (firma.error || modo.error) {
      return errorResponse("No se pudo cargar la configuración", 500, "INTERNAL_ERROR");
    }
    return json({ firma: firma.data ?? null, modoDemo: modo.data === true });
  }

  const esEscritura = (ruta === "firma" && (req.method === "PATCH" || req.method === "DELETE"))
    || (ruta === "modo" && req.method === "PATCH");
  if (!esEscritura) return errorResponse("Ruta o método no permitido", 405, "METHOD_NOT_ALLOWED");

  const errorAdmin = requireRole(perfil, ["ADMIN"]);
  if (errorAdmin) return errorAdmin;

  if (ruta === "modo") {
    const cuerpo = await req.json().catch(() => null);
    const { demo, error } = parseModo(cuerpo);
    if (error) return errorResponse(error, 400, "VALIDATION_ERROR");
    const { data, error: errorRpc } = await admin.rpc("fijar_modo_demo", { p_activo: demo });
    if (errorRpc || typeof data !== "boolean") {
      return errorResponse("No se pudo cambiar el modo", 500, "INTERNAL_ERROR");
    }
    await auditar(admin, {
      perfil, correlacion, accion: "ACTUALIZAR", entidad: "configuracion",
      metadatos: { campo: "modo_demo", demo: data },
    });
    return json({ modoDemo: data });
  }

  if (req.method === "DELETE") {
    const { error } = await admin.rpc("quitar_firma_negocio", { p_usuario: perfil.auth_user_id });
    if (error) return errorResponse("No se pudo quitar la firma", 500, "INTERNAL_ERROR");
    await auditar(admin, {
      perfil, correlacion, accion: "ACTUALIZAR", entidad: "configuracion",
      metadatos: { campo: "firma", accion: "QUITAR" },
    });
    return json({ firma: null });
  }

  const cuerpo = await req.json().catch(() => null);
  const { firma, error } = parseFirma(cuerpo?.firma);
  if (error) return errorResponse(error, 400, "VALIDATION_ERROR");
  const { error: errorRpc } = await admin.rpc("guardar_firma_negocio", {
    p_firma: firma, p_usuario: perfil.auth_user_id,
  });
  if (errorRpc) return errorResponse("No se pudo guardar la firma", 500, "INTERNAL_ERROR");
  await auditar(admin, {
    perfil, correlacion, accion: "ACTUALIZAR", entidad: "configuracion",
    metadatos: { campo: "firma", accion: "GUARDAR", bytes: firma.length },
  });
  return json({ firma });
});
