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
// Solo para pagos PENDIENTE_VERIFICACION que el usuario puede ver: los de su
// sucursal, los del préstamo (aunque sea de otra sucursal; el lineamiento del
// profesor permite cobrar entre sucursales) o los que él mismo registró.
// Según el resultado de ValidApi:
//   valid               -> confirma el pago (imputa y emite comprobante)
//   invalid | duplicate -> rechaza el pago
//   suspicious          -> queda pendiente para verificación manual
// La confirmación automática usa `confirmar_pago_voucher`, que no aplica la
// regla «quien registra no confirma»: la valida un tercero (ValidApi), no el
// cajero. El rechazo mantiene `verificar_pago` (rechazar sí lo puede hacer el
// registrante). La imagen no se guarda; la respuesta del proveedor queda en
// validaciones_voucher.
//
// Secretos: VALIDAPI_API_KEY y, por canal, el configId aprobado y el modelKey
// (GET https://apivalidape.com/api/v1/voucher/models):
//   VALIDAPI_CONFIG_BCP + VALIDAPI_MODEL_BCP
//   VALIDAPI_CONFIG_INTERBANK + VALIDAPI_MODEL_INTERBANK
//   VALIDAPI_CONFIG_YAPE (+ VALIDAPI_MODEL_YAPE, por defecto "yape")
import { handleCors } from "../_shared/cors.js";
import { json, errorResponse } from "../_shared/response.js";
import { requireAuth, requireRole } from "../_shared/auth.js";
import { createAdminClient } from "../_shared/supabase.js";
import { auditar, obtenerCorrelacion } from "../_shared/auditoria.js";
import { puedeVerPago, sucursalDelRegistrante } from "../_shared/permisos_pago.js";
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
    .select("id, monto, medio, referencia, estado, registra, prestamos!inner(sucursal_id)")
    .eq("id", pagoId)
    .maybeSingle();
  if (errorLectura) return errorResponse("No se pudo leer el pago", 500, "INTERNAL_ERROR");
  if (!pago) return errorResponse("Pago no encontrado", 404, "PAGO_INEXISTENTE");
  const registrante = await sucursalDelRegistrante(admin, pago.registra);
  if (registrante.error) return errorResponse("No se pudo leer el pago", 500, "INTERNAL_ERROR");
  if (!puedeVerPago(perfil, {
    sucursalPrestamo: pago.prestamos?.sucursal_id ?? null,
    sucursalRegistrante: registrante.sucursal,
    registra: pago.registra ?? null,
  })) {
    return errorResponse("Operación no permitida fuera de su sucursal", 403, "FORBIDDEN_BRANCH");
  }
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
    // La confirmación automática no la hace el cajero: usa la función que
    // permite validar aunque quien subió el voucher sea el registrante.
    const { data, error } = await admin.rpc(
      accion === "CONFIRMAR" ? "confirmar_pago_voucher" : "verificar_pago",
      accion === "CONFIRMAR"
        ? { p_pago_id: pago.id, p_solicita: perfil.auth_user_id }
        : { p_pago_id: pago.id, p_accion: accion, p_confirma: perfil.auth_user_id },
    );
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
