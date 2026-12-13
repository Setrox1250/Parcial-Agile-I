// Pasarelas de pago (Mercado Pago principal, Culqi de respaldo y un modo de
// demostración que solo se activa a propósito) y Flow Perú como cobro por orden
// (Yape con QR interoperable, banca móvil y agentes vía PagoEfectivo).
//
//   GET  /pasarela              -> { habilitada, proveedores: [{ id, nombre, metodos, publicKey }], flow }
//   GET  /pasarela?orden=<uuid> -> estado de la orden de Flow; si sigue pendiente
//                                  consulta a Flow por si la notificación no llegó.
//   POST /pasarela             -> { proveedor, metodo, prestamoId, monto, tokenId, email,
//                                  idempotencyKey, ...datos del proveedor }
//                                 Cobra y registra el pago como medio PASARELA, que queda
//                                 CONFIRMADO e imputado de inmediato, con comprobante.
//   POST /pasarela { proveedor: "FLOW", prestamoId, monto, email?, idempotencyKey }
//                              -> crea la orden y devuelve { orden: { id, urlPago, estado } }.
//                                 El cajero abre urlPago en la PC; el cliente escanea el QR.
//
// Secretos (supabase secrets set), por pasarela:
//   MERCADOPAGO_ACCESS_TOKEN y MERCADOPAGO_PUBLIC_KEY
//   CULQI_SECRET_KEY y CULQI_PUBLIC_KEY
//   PASARELA_PROVEEDORES (opcional; ver proveedores.js). "simulada" no pide llaves,
//   no mueve dinero y marca la referencia con SIM-.
//   FLOW_API_KEY, FLOW_SECRET_KEY, FLOW_API_URL (sandbox por defecto),
//   FLOW_PAYMENT_METHOD (9 = todos), FLOW_TIMEOUT_SEG, FLOW_EMAIL_PAGADOR.
// Las llaves secretas nunca salen de aquí.
import { handleCors } from "../_shared/cors.js";
import { json, errorResponse } from "../_shared/response.js";
import { requireAuth, requireRole, assertSucursalPropia } from "../_shared/auth.js";
import { createAdminClient } from "../_shared/supabase.js";
import { auditar, obtenerCorrelacion } from "../_shared/auditoria.js";
import { configFlow, crearOrden, parseOrdenFlow } from "../_shared/flow.js";
import { formatearOrden, SELECT_ORDEN, sincronizarOrden } from "../_shared/flowOrden.js";
import { proveedoresDisponibles } from "./proveedores.js";
import { cobrar } from "./cobrar.js";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const ROLES = ["ADMIN", "SUPERVISOR_FINANCIERO"];
const env = (nombre) => Deno.env.get(nombre);

async function crearOrdenFlow(admin, perfil, body, correlacion) {
  const config = configFlow(Deno.env);
  if (!config) return errorResponse("Flow no está configurado", 503, "PASARELA_NO_CONFIGURADA");
  const datos = parseOrdenFlow(body, config.emailPorDefecto);
  if (datos.error) return errorResponse(datos.error, 400, "VALIDATION_ERROR");

  const { data: prestamo, error: errorLectura } = await admin
    .from("prestamos").select("id, sucursal_id, estado").eq("id", datos.prestamoId).maybeSingle();
  if (errorLectura) return errorResponse("No se pudo leer el préstamo", 500, "INTERNAL_ERROR");
  if (!prestamo) return errorResponse("Préstamo no encontrado", 404, "PRESTAMO_INEXISTENTE");
  const errorSucursal = assertSucursalPropia(perfil, prestamo.sucursal_id);
  if (errorSucursal) return errorSucursal;
  if (prestamo.estado !== "ACTIVO") {
    return errorResponse("Solo se cobra un préstamo desembolsado (ACTIVO)", 409, "PRESTAMO_NO_ACTIVO");
  }

  const clave = `flow-${datos.idempotencyKey}`;
  const { data: previa } = await admin
    .from("ordenes_pasarela").select(SELECT_ORDEN).eq("idempotency_key", clave).maybeSingle();
  if (previa?.url_pago) return json({ orden: formatearOrden(previa), idempotente: true }, 200);
  if (previa) {
    return errorResponse("La orden anterior no se pudo crear en Flow; genere una nueva", 409, "ORDEN_FALLIDA");
  }

  const { data: simulacion, error: errorSim } = await admin.rpc("distribuir_pago", {
    p_prestamo_id: datos.prestamoId, p_monto: datos.monto, p_fecha: null,
  });
  if (errorSim || !simulacion) return errorResponse("No se pudo validar el monto", 500, "INTERNAL_ERROR");
  if (!simulacion.ok) {
    return errorResponse("El monto supera lo adeudado (saldo + mora) del préstamo", 409, "MONTO_EXCEDE_SALDO");
  }

  const { data: orden, error: errorInsert } = await admin
      .from("ordenes_pasarela")
      .insert({
        prestamo_id: datos.prestamoId,
        sucursal_id: prestamo.sucursal_id,
        monto: datos.monto,
        email_pagador: datos.email,
        registra: perfil.auth_user_id,
        idempotency_key: clave,
      })
      .select(SELECT_ORDEN)
      .single();
  if (errorInsert || !orden) return errorResponse("No se pudo crear la orden de pago", 500, "INTERNAL_ERROR");

  const base = Deno.env.get("SUPABASE_URL").replace(/\/+$/, "");
  const creada = await crearOrden({
    config,
    commerceOrder: orden.id,
    subject: "Pago de préstamo",
    monto: datos.monto,
    email: datos.email,
    urlConfirmation: `${base}/functions/v1/flow-confirmacion`,
    urlReturn: `${base}/functions/v1/flow-confirmacion?retorno=1&orden=${orden.id}`,
    optional: { prestamo_id: datos.prestamoId },
  });
  if (!creada.ok) {
    await admin.from("ordenes_pasarela")
      .update({ estado: "ANULADA", motivo: creada.mensaje, actualizado_en: new Date().toISOString() })
      .eq("id", orden.id);
    return errorResponse(creada.mensaje, 502, "FLOW_RECHAZO", { codigo: creada.codigo });
  }

  const { data: lista } = await admin
    .from("ordenes_pasarela")
    .update({
      flow_token: creada.token,
      flow_order: creada.flowOrder,
      url_pago: creada.urlPago,
      actualizado_en: new Date().toISOString(),
    })
    .eq("id", orden.id)
    .select(SELECT_ORDEN)
    .single();

  await auditar(admin, {
    perfil, correlacion, accion: "CREAR", entidad: "ordenes_pasarela", entidadId: orden.id,
    metadatos: { proveedor: "FLOW", prestamo_id: datos.prestamoId, monto: datos.monto, sandbox: config.sandbox },
  });
  return json({ orden: formatearOrden(lista), idempotente: false }, 201);
}

async function estadoOrdenFlow(admin, perfil, ordenId, correlacion) {
  if (!UUID_RE.test(ordenId)) return errorResponse("Identificador de orden inválido", 400, "VALIDATION_ERROR");
  const { data: orden, error } = await admin
    .from("ordenes_pasarela").select(SELECT_ORDEN).eq("id", ordenId).maybeSingle();
  if (error) return errorResponse("No se pudo leer la orden", 500, "INTERNAL_ERROR");
  if (!orden) return errorResponse("Orden no encontrada", 404, "ORDEN_INEXISTENTE");
  const errorSucursal = assertSucursalPropia(perfil, orden.sucursal_id);
  if (errorSucursal) return errorSucursal;

  const config = configFlow(Deno.env);
  const actual = config ? await sincronizarOrden(admin, config, orden, { correlacion }) : orden;
  return json({ orden: formatearOrden(actual) });
}

Deno.serve(async (req) => {
  const preflight = handleCors(req);
  if (preflight) return preflight;

  const { perfil, error } = await requireAuth(req);
  if (error) return error;
  const errorRol = requireRole(perfil, ROLES);
  if (errorRol) return errorRol;

  if (req.method === "GET") {
    const ordenId = new URL(req.url).searchParams.get("orden");
    if (ordenId) return estadoOrdenFlow(createAdminClient(), perfil, ordenId, obtenerCorrelacion(req));
    const proveedores = proveedoresDisponibles(env).map((p) => ({
      id: p.id, nombre: p.nombre, metodos: p.metodos,
      publicKey: p.publicaEnv ? env(p.publicaEnv) : null,
    }));
    const flow = configFlow(Deno.env);
    return json({
      habilitada: proveedores.length > 0 || Boolean(flow),
      proveedores,
      flow: {
        habilitada: Boolean(flow),
        sandbox: flow?.sandbox ?? null,
        emailPorDefecto: Boolean(flow?.emailPorDefecto),
      },
    });
  }
  if (req.method !== "POST") return errorResponse("Use GET o POST", 405, "METHOD_NOT_ALLOWED");

  let body;
  try {
    body = await req.json();
  } catch {
    return errorResponse("Cuerpo JSON inválido", 400, "INVALID_JSON");
  }
  if (body?.proveedor === "FLOW") {
    return crearOrdenFlow(createAdminClient(), perfil, body, obtenerCorrelacion(req));
  }
  return cobrar(createAdminClient(), perfil, body, obtenerCorrelacion(req), {
    disponibles: proveedoresDisponibles(env), env,
  });
});
