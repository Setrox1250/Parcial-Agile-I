// Validación automática de la constancia de un pago por transferencia CCI o Yape
// con ValidApi.
//
//   POST /validar-voucher { pagoId, imagen, bancoOrigen? }  (imagen: base64 o data URL)
//   GET  /validar-voucher                    -> canales con validación automática
//
// bancoOrigen (solo transferencias): BCP | INTERBANK. Cada banco usa su propia
// configuración aprobada en ValidApi. Otro banco, o un canal sin configuración,
// responde 409 VALIDACION_MANUAL: el cajero confirma el abono a mano.
//
// Solo para pagos PENDIENTE_VERIFICACION de la sucursal de la sesión. Según el
// resultado de ValidApi:
//   valid               -> verificar_pago CONFIRMAR (imputa y emite comprobante)
//   invalid | duplicate -> verificar_pago RECHAZAR
//   suspicious          -> queda pendiente para verificación manual
// La imagen no se guarda; la respuesta del proveedor queda en validaciones_voucher.
//
// Secretos: VALIDAPI_API_KEY y, por canal, el configId aprobado y el modelKey
// (GET https://apivalidape.com/api/v1/voucher/models):
//   VALIDAPI_CONFIG_BCP + VALIDAPI_MODEL_BCP
//   VALIDAPI_CONFIG_INTERBANK + VALIDAPI_MODEL_INTERBANK
//   VALIDAPI_CONFIG_YAPE (+ VALIDAPI_MODEL_YAPE, por defecto "yape")
import { handleCors } from "../_shared/cors.js";
import { json, errorResponse } from "../_shared/response.js";
import { requireAuth, requireRole, assertSucursalPropia } from "../_shared/auth.js";
import { createAdminClient } from "../_shared/supabase.js";
import { auditar, obtenerCorrelacion } from "../_shared/auditoria.js";
import {
  accionPorResultado,
  configValidApi,
  disponibilidadValidApi,
  limpiarImagen,
  perfilParaPago,
  validarVoucher,
} from "../_shared/validapi.js";

const ROLES = ["ADMIN", "SUPERVISOR_FINANCIERO"];
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MENSAJE_PERFIL = {
  BANCO_ORIGEN_REQUERIDO: ["Indique el banco desde el que se hizo la transferencia", 400, "VALIDATION_ERROR"],
  CANAL_SIN_VALIDACION: [
    "Ese canal no tiene validación automática: verifique el abono en la banca y confirme el pago manualmente",
    409,
    "VALIDACION_MANUAL",
  ],
  MEDIO_NO_VALIDABLE: ["Solo se validan constancias de Yape o transferencia", 409, "MEDIO_NO_VALIDABLE"],
};
const ACCION_REGISTRADA = { CONFIRMAR: "CONFIRMADO", RECHAZAR: "RECHAZADO", REVISION_MANUAL: "REVISION_MANUAL" };

async function validar(admin, perfil, body, correlacion) {
  const config = configValidApi(Deno.env);
  if (!config) return errorResponse("ValidApi no está configurado", 503, "VALIDADOR_NO_CONFIGURADO");

  const pagoId = String(body?.pagoId ?? "");
  if (!UUID_RE.test(pagoId)) return errorResponse("pagoId inválido", 400, "VALIDATION_ERROR");
  const imagen = limpiarImagen(body?.imagen);
  if (imagen.error) return errorResponse(imagen.error, 400, "VALIDATION_ERROR");

  const { data: pago, error: errorLectura } = await admin
    .from("pagos")
    .select("id, monto, medio, referencia, estado, prestamos!inner(sucursal_id)")
    .eq("id", pagoId)
    .maybeSingle();
  if (errorLectura) return errorResponse("No se pudo leer el pago", 500, "INTERNAL_ERROR");
  if (!pago) return errorResponse("Pago no encontrado", 404, "PAGO_INEXISTENTE");
  const errorSucursal = assertSucursalPropia(perfil, pago.prestamos?.sucursal_id);
  if (errorSucursal) return errorSucursal;
  if (pago.estado !== "PENDIENTE_VERIFICACION") {
    return errorResponse("El pago ya no está pendiente de verificación", 409, "ESTADO_NO_VERIFICABLE", { estado: pago.estado });
  }

  const eleccion = perfilParaPago(config, pago.medio, body?.bancoOrigen);
  if (eleccion.error) {
    const [mensaje, status, codigo] = MENSAJE_PERFIL[eleccion.error];
    return errorResponse(mensaje, status, codigo);
  }
  const { canal, perfil: perfilVa } = eleccion;
  const modelo = perfilVa.modelKey;

  const r = await validarVoucher({ config, perfil: perfilVa, imagen: imagen.base64, montoEsperado: pago.monto });
  if (!r.ok) {
    await admin.from("validaciones_voucher").insert({
      pago_id: pago.id, canal, config_id: perfilVa.configId, modelo, resultado: "error", accion: "SIN_ACCION",
      respuesta: r.datos ?? {}, solicitado_por: perfil.auth_user_id,
    });
    return errorResponse(r.mensaje, 502, "VALIDADOR_ERROR", { http: r.http });
  }

  const accion = accionPorResultado(r.resultado);
  let estadoPago = pago.estado;
  let motivo = null;
  if (accion !== "REVISION_MANUAL") {
    const { data, error } = await admin.rpc("verificar_pago", {
      p_pago_id: pago.id,
      p_accion: accion,
      p_confirma: perfil.auth_user_id,
    });
    if (error || !data) return errorResponse("No se pudo actualizar el pago", 500, "INTERNAL_ERROR");
    if (data.ok) estadoPago = data.estado;
    else motivo = data.motivo ?? "NO_ACTUALIZADO";
  }

  const accionRegistrada = motivo ? "SIN_ACCION" : ACCION_REGISTRADA[accion];
  await admin.from("validaciones_voucher").insert({
    pago_id: pago.id, canal, config_id: perfilVa.configId, modelo, resultado: r.resultado, puntaje: r.puntaje,
    accion: accionRegistrada, respuesta: r.datos ?? {}, solicitado_por: perfil.auth_user_id,
  });
  await auditar(admin, {
    perfil, correlacion, accion: "ACTUALIZAR", entidad: "pagos", entidadId: pago.id,
    metadatos: { operacion: "VALIDAR_VOUCHER", proveedor: "VALIDAPI", canal, resultado: r.resultado, accion: accionRegistrada, motivo },
  });

  return json({
    pagoId: pago.id,
    canal,
    resultado: r.resultado,
    puntaje: r.puntaje,
    accion: accionRegistrada,
    estado: estadoPago,
    motivo,
  });
}

Deno.serve(async (req) => {
  const preflight = handleCors(req);
  if (preflight) return preflight;
  if (req.method !== "POST" && req.method !== "GET") return errorResponse("Use GET o POST", 405, "METHOD_NOT_ALLOWED");

  const { perfil, error } = await requireAuth(req);
  if (error) return error;
  const errorRol = requireRole(perfil, ROLES);
  if (errorRol) return errorRol;

  if (req.method === "GET") return json(disponibilidadValidApi(configValidApi(Deno.env)));

  let body;
  try {
    body = await req.json();
  } catch {
    return errorResponse("Cuerpo JSON inválido", 400, "INVALID_JSON");
  }
  return validar(createAdminClient(), perfil, body, obtenerCorrelacion(req));
});
