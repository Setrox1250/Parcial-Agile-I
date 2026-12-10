// Pasarelas de pago (Mercado Pago principal, Culqi de respaldo y un modo de
// demostración que solo se activa a propósito).
//
//   GET  /pasarela -> { habilitada, proveedores: [{ id, nombre, metodos, publicKey }] }
//   POST /pasarela -> { proveedor, metodo, prestamoId, monto, tokenId, email,
//                       idempotencyKey, ...datos del proveedor }
//                     Cobra y registra el pago como medio PASARELA, que queda
//                     CONFIRMADO e imputado de inmediato, con comprobante.
//
// Orden para no perder dinero: (1) validar préstamo, sucursal y que el monto no
// supere saldo + mora; (2) crear el cargo; (3) registrar el pago con una clave de
// idempotencia del intento. Si (3) falla tras cobrar, se intenta reembolsar y se
// informa el id del cargo para conciliación manual.
//
// Secretos (supabase secrets set), por pasarela:
//   MERCADOPAGO_ACCESS_TOKEN y MERCADOPAGO_PUBLIC_KEY
//   CULQI_SECRET_KEY y CULQI_PUBLIC_KEY
//   PASARELA_PROVEEDORES (opcional; ver proveedores.js). "simulada" no pide llaves,
//   no mueve dinero y marca la referencia con SIM-.
// Las llaves secretas nunca salen de aquí.
import { handleCors } from "../_shared/cors.js";
import { json, errorResponse } from "../_shared/response.js";
import { requireAuth, requireRole, assertSucursalPropia } from "../_shared/auth.js";
import { createAdminClient } from "../_shared/supabase.js";
import { auditar, obtenerCorrelacion } from "../_shared/auditoria.js";
import { parseCobro, proveedoresDisponibles } from "./proveedores.js";

const ROLES = ["ADMIN", "SUPERVISOR_FINANCIERO"];
const env = (nombre) => Deno.env.get(nombre);

async function cobrar(admin, perfil, body, correlacion) {
  const disponibles = proveedoresDisponibles(env);
  if (disponibles.length === 0) {
    return errorResponse("La pasarela de pagos no está configurada", 503, "PASARELA_NO_CONFIGURADA");
  }
  const datos = parseCobro(body, disponibles);
  if (datos.error) return errorResponse(datos.error, 400, "VALIDATION_ERROR");
  const { proveedor } = datos;
  const secretKey = proveedor.secretoEnv ? env(proveedor.secretoEnv) : null;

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

  const auditarIntento = (entidadId, metadatos) => auditar(admin, {
    perfil, correlacion, accion: "CREAR", entidad: "pagos", entidadId,
    metadatos: { medio: "PASARELA", proveedor: proveedor.id, ...metadatos },
  });

  let cargo;
  try {
    cargo = await proveedor.cobrar({
      secretKey, monto: datos.monto, email: datos.email, tokenId: datos.tokenId,
      metodo: datos.metodo, datos: datos.datos, descripcion: "Pago de préstamo a 30 días",
      prestamoId: datos.prestamoId, clave: claveInterna,
    });
  } catch {
    cargo = { ok: false, incierto: true, codigo: "SIN_RESPUESTA" };
  }
  if (!cargo.ok) {
    await auditarIntento(datos.prestamoId, {
      resultado: cargo.incierto ? "INCIERTO" : "RECHAZADO", codigo: cargo.codigo, cargo: cargo.cargoId ?? null,
    });
    if (cargo.incierto) {
      return errorResponse(
        `No se pudo confirmar el resultado con ${proveedor.nombre}. Revise en su panel si el cobro se hizo antes de volver a cobrar.`,
        502, "RESULTADO_INCIERTO", { cargo: cargo.cargoId ?? null },
      );
    }
    return errorResponse(cargo.mensaje, 402, "PAGO_RECHAZADO", { codigo: cargo.codigo });
  }

  const { data, error: rpcError } = await admin.rpc("registrar_pago", {
    p_prestamo_id: datos.prestamoId,
    p_monto: datos.monto,
    p_medio: "PASARELA",
    p_referencia: cargo.referencia,
    p_registra: perfil.auth_user_id,
    p_idempotency_key: claveInterna,
  });
  if (rpcError || !data?.ok) {
    // Se cobró pero no se registró: devolver el dinero y avisar con el id del cargo.
    const devolucion = await proveedor
      .reembolsar({ secretKey, cargoId: cargo.cargoId, monto: datos.monto })
      .catch(() => ({ ok: false }));
    await auditarIntento(datos.prestamoId, {
      resultado: "COBRADO_SIN_REGISTRO", cargo: cargo.cargoId, reembolsado: devolucion.ok,
    });
    return errorResponse(
      devolucion.ok
        ? "No se pudo registrar el pago; el cargo fue reembolsado"
        : "No se pudo registrar el pago y el reembolso falló: concilie el cargo manualmente",
      502, "COBRADO_SIN_REGISTRO", { cargo: cargo.cargoId, reembolsado: devolucion.ok },
    );
  }

  await auditarIntento(data.pago_id, { cargo: cargo.cargoId });
  return json({
    pagoId: data.pago_id, cargo: cargo.cargoId, referencia: cargo.referencia, idempotente: false,
  }, 201);
}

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
  return cobrar(createAdminClient(), perfil, body, obtenerCorrelacion(req));
});
