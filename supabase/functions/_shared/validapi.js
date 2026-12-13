// Cliente mínimo de ValidApi (https://apivalidape.com/docs): valida la constancia
// (voucher) de un pago por Yape o transferencia contra la cuenta receptora
// configurada en su panel (Vouchers -> Configuración -> configId). Hay un
// perfil (configId + modelKey) por canal: Yape, transferencia desde BCP y
// transferencia desde Interbank.
// `fetchImpl` es inyectable para probar sin red.
//
// La documentación publica el sobre { success, data, usage, meta } y los
// resultados valid | suspicious | invalid | duplicate, pero no el nombre exacto
// de cada campo del detalle: se guarda la respuesta completa como evidencia.

export const VALIDAPI_URL = "https://apivalidape.com/api/v1";

// ~3 MB de imagen (base64 ocupa 4/3 del binario).
export const MAX_BASE64 = 4 * 1024 * 1024;

const RESULTADOS = new Set(["valid", "suspicious", "invalid", "duplicate"]);

// Bancos de origen con validación automática de transferencias. Cada uno
// tiene su propia configuración aprobada en ValidApi (Vouchers ->
// Configuración) y su propio modelo (GET /api/v1/voucher/models).
export const BANCOS_ORIGEN = ["BCP", "INTERBANK"];

// Un perfil = configId aprobado + modelKey del comprobante. Sin ambos datos el
// canal no se valida automáticamente (el pago queda para confirmación manual).
function perfil(configId, modelKey) {
  const c = (configId ?? "").trim();
  const m = (modelKey ?? "").trim();
  return c && m ? { configId: c, modelKey: m } : null;
}

export function configValidApi(env) {
  const apiKey = env.get("VALIDAPI_API_KEY");
  if (!apiKey) return null;
  return {
    apiKey,
    apiUrl: (env.get("VALIDAPI_URL") || VALIDAPI_URL).replace(/\/+$/, ""),
    perfiles: {
      YAPE: perfil(env.get("VALIDAPI_CONFIG_YAPE"), env.get("VALIDAPI_MODEL_YAPE") || "yape"),
      BCP: perfil(env.get("VALIDAPI_CONFIG_BCP"), env.get("VALIDAPI_MODEL_BCP")),
      INTERBANK: perfil(env.get("VALIDAPI_CONFIG_INTERBANK"), env.get("VALIDAPI_MODEL_INTERBANK")),
    },
  };
}

// Canales con validación automática activa (para mostrarlos en la interfaz).
export function disponibilidadValidApi(config) {
  if (!config) return { habilitada: false, yape: false, bancos: [] };
  const bancos = BANCOS_ORIGEN.filter((b) => config.perfiles[b]);
  const yape = Boolean(config.perfiles.YAPE);
  return { habilitada: yape || bancos.length > 0, yape, bancos };
}

// Elige el perfil según el medio del pago y el banco desde el que se
// transfirió. Devuelve { canal, perfil } o { error } con un código estable.
export function perfilParaPago(config, medio, bancoOrigen) {
  if (medio === "YAPE") {
    return config.perfiles.YAPE
      ? { canal: "YAPE", perfil: config.perfiles.YAPE }
      : { error: "CANAL_SIN_VALIDACION" };
  }
  if (medio !== "TRANSFERENCIA") return { error: "MEDIO_NO_VALIDABLE" };
  const banco = String(bancoOrigen ?? "").trim().toUpperCase();
  if (!banco) return { error: "BANCO_ORIGEN_REQUERIDO" };
  if (!BANCOS_ORIGEN.includes(banco)) return { error: "CANAL_SIN_VALIDACION" };
  return config.perfiles[banco]
    ? { canal: banco, perfil: config.perfiles[banco] }
    : { error: "CANAL_SIN_VALIDACION" };
}

// Acepta base64 puro o data URL (data:image/png;base64,...).
export function limpiarImagen(valor) {
  if (typeof valor !== "string") return { error: "Imagen requerida" };
  const base64 = valor.replace(/^data:image\/[a-z+.-]+;base64,/i, "").replace(/\s+/g, "");
  if (base64.length < 100) return { error: "Imagen inválida o vacía" };
  if (base64.length > MAX_BASE64) return { error: "Imagen demasiado grande (máximo 3 MB)" };
  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(base64)) return { error: "La imagen no está en base64" };
  return { base64, error: null };
}

// Resultado -> acción sobre el pago pendiente.
export function accionPorResultado(resultado) {
  if (resultado === "valid") return "CONFIRMAR";
  if (resultado === "invalid" || resultado === "duplicate") return "RECHAZAR";
  return "REVISION_MANUAL";
}

export async function validarVoucher({ config, perfil, imagen, montoEsperado, fetchImpl = fetch }) {
  const cuerpo = {
    image: imagen,
    modelKey: perfil.modelKey,
    expectedAmount: Number(montoEsperado),
    configId: perfil.configId,
  };
  let r;
  try {
    r = await fetchImpl(`${config.apiUrl}/voucher/validate`, {
      method: "POST",
      headers: { "X-API-Key": config.apiKey, "Content-Type": "application/json" },
      body: JSON.stringify(cuerpo),
    });
  } catch {
    return { ok: false, http: 0, resultado: "error", mensaje: "No se pudo conectar con ValidApi", datos: null };
  }
  const datos = await r.json().catch(() => ({}));
  const detalle = datos?.data ?? {};
  const resultado = String(detalle.estado ?? detalle.status ?? "").toLowerCase();
  if (!r.ok || datos?.success === false || !RESULTADOS.has(resultado)) {
    const mensajes = {
      400: "ValidApi rechazó la solicitud (datos inválidos o saldo insuficiente)",
      401: "API Key de ValidApi inválida",
      429: "Demasiadas validaciones por minuto; intente en un momento",
    };
    return {
      ok: false,
      http: r.status,
      resultado: "error",
      mensaje: datos?.error?.message ?? datos?.message ?? mensajes[r.status] ?? "ValidApi no devolvió un resultado",
      datos,
    };
  }
  const puntaje = Number(detalle.puntaje ?? detalle.score);
  return {
    ok: true,
    http: r.status,
    resultado,
    puntaje: Number.isFinite(puntaje) ? puntaje : null,
    datos,
  };
}
