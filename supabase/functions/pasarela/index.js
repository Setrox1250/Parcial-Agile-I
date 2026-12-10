// Pasarela de pagos Culqi.
//
//   GET  /pasarela -> { publicKey } llave pública para el checkout (si está configurada).
//   POST /pasarela -> { prestamoId, monto, tokenId, email, idempotencyKey }
//                     Cobra con tarjeta (Culqi) y registra el pago como medio PASARELA,
//                     que queda CONFIRMADO e imputado de inmediato, con comprobante.
//
// Orden para no perder dinero: (1) validar préstamo, sucursal y que el monto no
// supere saldo + mora; (2) crear el cargo; (3) registrar el pago con una clave de
// idempotencia derivada del cargo. Si (3) falla tras cobrar, se intenta reembolsar
// y se informa el id del cargo para conciliación manual.
//
// Modo: PASARELA_MODO=simulada|culqi. Sin definirlo, usa Culqi si hay CULQI_SECRET_KEY y,
// si no, el modo simulado de demostración (no mueve dinero; referencia "SIM-…").
//
// Secretos (supabase secrets set): CULQI_SECRET_KEY (sk_test_… / sk_live_…) y
// CULQI_PUBLIC_KEY (pk_test_… / pk_live_…). La llave secreta nunca sale de aquí.
import { handleCors } from "../_shared/cors.js";
import { json, errorResponse } from "../_shared/response.js";
import { requireAuth, requireRole, assertSucursalPropia } from "../_shared/auth.js";
import { createAdminClient } from "../_shared/supabase.js";
import { auditar, obtenerCorrelacion } from "../_shared/auditoria.js";
import { crearCargo, parseCobroPasarela, reembolsar } from "./culqi.js";
import { cargoSimulado, esTokenSimulado, modoPasarela, reembolsoSimulado } from "./simulada.js";

const ROLES = ["ADMIN", "SUPERVISOR_FINANCIERO"];

async function cobrar(admin, perfil, body, correlacion) {
  const modo = modoPasarela(Deno.env);
  const secretKey = Deno.env.get("CULQI_SECRET_KEY");
  if (modo === "culqi" && !secretKey) {
    return errorResponse("La pasarela de pagos no está configurada", 503, "PASARELA_NO_CONFIGURADA");
  }
  const datos = parseCobroPasarela(body);
  if (datos.error) return errorResponse(datos.error, 400, "VALIDATION_ERROR");
  if (modo === "simulada" && !esTokenSimulado(datos.tokenId)) {
    return errorResponse("Token de pago simulado inválido", 400, "VALIDATION_ERROR");
  }

  const { data: prestamo, error: errorLectura } = await admin
    .from("prestamos").select("id, sucursal_id, estado").eq("id", datos.prestamoId).maybeSingle();
  if (errorLectura) return errorResponse("No se pudo leer el préstamo", 500, "INTERNAL_ERROR");
  if (!prestamo) return errorResponse("Préstamo no encontrado", 404, "PRESTAMO_INEXISTENTE");
  const errorSucursal = assertSucursalPropia(perfil, prestamo.sucursal_id);
  if (errorSucursal) return errorSucursal;
  if (prestamo.estado !== "ACTIVO") {
    return errorResponse("Solo se cobra un préstamo desembolsado (ACTIVO)", 409, "PRESTAMO_NO_ACTIVO");
  }

  // Idempotencia: si ya se registró un cobro con esta clave, no se vuelve a cobrar.
  const claveInterna = `pasarela-${datos.idempotencyKey}`;
  const { data: previo } = await admin
    .from("pagos").select("id").eq("idempotency_key", claveInterna).maybeSingle();
  if (previo) return json({ pagoId: previo.id, idempotente: true }, 200);

  // Verificación previa (sin escribir): el monto debe caber en saldo + mora.
  const { data: simulacion, error: errorSim } = await admin.rpc("distribuir_pago", {
    p_prestamo_id: datos.prestamoId, p_monto: datos.monto, p_fecha: null,
  });
  if (errorSim || !simulacion) return errorResponse("No se pudo validar el monto", 500, "INTERNAL_ERROR");
  if (!simulacion.ok) {
    return errorResponse("El monto supera lo adeudado (saldo + mora) del préstamo", 409, "MONTO_EXCEDE_SALDO");
  }

  const cargo = modo === "simulada"
    ? cargoSimulado(claveInterna)
    : await crearCargo({
      secretKey, monto: datos.monto, email: datos.email, tokenId: datos.tokenId,
      descripcion: "Pago de préstamo a 30 días",
      metadata: { prestamo_id: datos.prestamoId, clave: datos.idempotencyKey },
    });
  if (!cargo.ok) {
    await auditar(admin, {
      perfil, correlacion, accion: "CREAR", entidad: "pagos", entidadId: datos.prestamoId,
      metadatos: { medio: "PASARELA", resultado: "RECHAZADO", codigo: cargo.codigo },
    });
    return errorResponse(cargo.mensaje, 402, "PAGO_RECHAZADO", { codigo: cargo.codigo });
  }

  const { data, error: rpcError } = await admin.rpc("registrar_pago", {
    p_prestamo_id: datos.prestamoId,
    p_monto: datos.monto,
    p_medio: "PASARELA",
    p_referencia: cargo.cargoId,
    p_registra: perfil.auth_user_id,
    p_idempotency_key: claveInterna,
  });
  if (rpcError || !data?.ok) {
    // Se cobró pero no se registró: devolver el dinero y avisar con el id del cargo.
    const devolucion = modo === "simulada"
      ? reembolsoSimulado()
      : await reembolsar({ secretKey, cargoId: cargo.cargoId, monto: datos.monto });
    await auditar(admin, {
      perfil, correlacion, accion: "CREAR", entidad: "pagos", entidadId: datos.prestamoId,
      metadatos: { medio: "PASARELA", resultado: "COBRADO_SIN_REGISTRO", cargo: cargo.cargoId, reembolsado: devolucion.ok },
    });
    return errorResponse(
      devolucion.ok
        ? "No se pudo registrar el pago; el cargo fue reembolsado a la tarjeta"
        : "No se pudo registrar el pago y el reembolso falló: concilie el cargo manualmente",
      502, "COBRADO_SIN_REGISTRO", { cargo: cargo.cargoId, reembolsado: devolucion.ok },
    );
  }

  await auditar(admin, {
    perfil, correlacion, accion: "CREAR", entidad: "pagos", entidadId: data.pago_id,
    metadatos: { medio: "PASARELA", modo, cargo: cargo.cargoId },
  });
  return json({ pagoId: data.pago_id, cargo: cargo.cargoId, idempotente: false }, 201);
}

Deno.serve(async (req) => {
  const preflight = handleCors(req);
  if (preflight) return preflight;

  const { perfil, error } = await requireAuth(req);
  if (error) return error;
  const errorRol = requireRole(perfil, ROLES);
  if (errorRol) return errorRol;

  if (req.method === "GET") {
    const modo = modoPasarela(Deno.env);
    const publicKey = Deno.env.get("CULQI_PUBLIC_KEY") ?? null;
    const habilitada = modo === "simulada" || Boolean(publicKey && Deno.env.get("CULQI_SECRET_KEY"));
    return json({ habilitada, modo, publicKey: modo === "culqi" ? publicKey : null });
  }
  if (req.method !== "POST") return errorResponse("Use GET o POST", 405, "METHOD_NOT_ALLOWED");

  let body;
  try {
    body = await req.json();
  } catch {
    return errorResponse("Cuerpo JSON inválido", 400, "INVALID_JSON");
  }
  return cobrar(createAdminClient(), perfil, body, obtenerCorrelacion(req));
});
