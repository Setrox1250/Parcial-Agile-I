// Cliente mínimo de Flow Perú (https://developers.flow.cl/api). Sin dependencias;
// `fetchImpl` es inyectable para probar sin red.
//
// Uso en el sistema: cobro con PagoEfectivo (QR que el cliente escanea con Yape,
// banca móvil por "pago de servicios" o agentes) y QR interoperable. Flow genera
// el QR en su página de pago; el sistema crea la orden y recibe la confirmación.
//
// Firma (`s`): todos los parámetros excepto `s`, ordenados alfabéticamente,
// concatenados como nombre+valor sin separadores; HMAC-SHA256 con la SecretKey,
// en hexadecimal.

export const FLOW_API_PRODUCCION = "https://www.flow.cl/api";
export const FLOW_API_SANDBOX = "https://sandbox.flow.cl/api";

// Flow Perú exige un monto mayor a S/ 2,00.
export const MONTO_MINIMO_FLOW = 2.0;

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

// Estados de payment/getStatus: 1 pendiente, 2 pagada, 3 rechazada, 4 anulada.
const ESTADOS = { 1: "PENDIENTE", 2: "PAGADA", 3: "RECHAZADA", 4: "ANULADA" };
export const estadoFlow = (status) => ESTADOS[Number(status)] ?? "DESCONOCIDO";

const aTexto = (params) =>
  Object.fromEntries(
    Object.entries(params)
      .filter(([, v]) => v !== undefined && v !== null)
      .map(([k, v]) => [k, String(v)]),
  );

export function cadenaAFirmar(params) {
  return Object.keys(params)
    .filter((k) => k !== "s")
    .sort()
    .map((k) => `${k}${params[k]}`)
    .join("");
}

export async function firmar(params, secretKey) {
  const enc = new TextEncoder();
  const llave = await crypto.subtle.importKey(
    "raw",
    enc.encode(secretKey),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const firma = await crypto.subtle.sign("HMAC", llave, enc.encode(cadenaAFirmar(params)));
  return [...new Uint8Array(firma)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

export async function firmarParametros(params, secretKey) {
  const texto = aTexto(params);
  return { ...texto, s: await firmar(texto, secretKey) };
}

// Configuración desde variables de entorno. Devuelve null si falta algo.
export function configFlow(env) {
  const apiKey = env.get("FLOW_API_KEY");
  const secretKey = env.get("FLOW_SECRET_KEY");
  if (!apiKey || !secretKey) return null;
  const apiUrl = (env.get("FLOW_API_URL") || FLOW_API_SANDBOX).replace(/\/+$/, "");
  return {
    apiKey,
    secretKey,
    apiUrl,
    sandbox: apiUrl === FLOW_API_SANDBOX,
    paymentMethod: Number(env.get("FLOW_PAYMENT_METHOD") || 9),
    timeoutSeg: Number(env.get("FLOW_TIMEOUT_SEG") || 3600),
    emailPorDefecto: env.get("FLOW_EMAIL_PAGADOR") || null,
  };
}

// Body del POST /pasarela para crear una orden de Flow.
export function parseOrdenFlow(body, emailPorDefecto = null) {
  const b = body && typeof body === "object" ? body : {};
  const monto = Number(b.monto);
  if (!Number.isFinite(monto) || Math.round(monto * 100) / 100 !== monto) {
    return { error: "Monto inválido: máximo 2 decimales" };
  }
  if (monto <= MONTO_MINIMO_FLOW) {
    return { error: "Flow exige un monto mayor a S/ 2,00" };
  }
  if (typeof b.prestamoId !== "string" || !UUID_RE.test(b.prestamoId)) {
    return { error: "prestamoId inválido" };
  }
  const email = String(b.email ?? "").trim() || emailPorDefecto || "";
  if (!EMAIL_RE.test(email) || email.length > 120) {
    return { error: "Correo del pagador inválido (Flow lo exige para enviar el código de pago)" };
  }
  const clave = String(b.idempotencyKey ?? "").trim();
  if (clave.length < 8 || clave.length > 80) {
    return { error: "idempotencyKey requerida (8 a 80 caracteres)" };
  }
  return { prestamoId: b.prestamoId, monto, email, idempotencyKey: clave, error: null };
}

async function leerJson(r) {
  return await r.json().catch(() => ({}));
}

// POST payment/create. Éxito: { url, token, flowOrder }; se paga en url?token=…
export async function crearOrden({
  config,
  commerceOrder,
  subject,
  monto,
  email,
  urlConfirmation,
  urlReturn,
  optional,
  fetchImpl = fetch,
}) {
  const params = await firmarParametros({
    apiKey: config.apiKey,
    commerceOrder,
    subject,
    currency: "PEN",
    amount: Number(monto).toFixed(2),
    email,
    paymentMethod: config.paymentMethod,
    urlConfirmation,
    urlReturn,
    timeout: config.timeoutSeg,
    optional: optional ? JSON.stringify(optional) : undefined,
  }, config.secretKey);

  const r = await fetchImpl(`${config.apiUrl}/payment/create`, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams(params).toString(),
  });
  const data = await leerJson(r);
  const ok = r.ok && typeof data?.url === "string" && typeof data?.token === "string";
  return {
    ok,
    http: r.status,
    token: ok ? data.token : null,
    flowOrder: ok ? data.flowOrder ?? null : null,
    urlPago: ok ? `${data.url}?token=${data.token}` : null,
    mensaje: ok ? null : (data?.message ?? "Flow rechazó la creación de la orden"),
    codigo: ok ? null : (data?.code ?? null),
  };
}

// GET payment/getStatus. Es la única fuente de verdad: la notificación de Flow
// solo trae el token y nunca se confía en ella sin consultar aquí.
export async function consultarEstado({ config, token, fetchImpl = fetch }) {
  const params = await firmarParametros({ apiKey: config.apiKey, token }, config.secretKey);
  const r = await fetchImpl(`${config.apiUrl}/payment/getStatus?${new URLSearchParams(params)}`, {
    method: "GET",
  });
  const data = await leerJson(r);
  if (!r.ok || data?.status === undefined) {
    return { ok: false, http: r.status, mensaje: data?.message ?? "No se pudo consultar Flow" };
  }
  const montoPagado = Number(data?.paymentData?.amount ?? data?.amount);
  return {
    ok: true,
    http: r.status,
    estado: estadoFlow(data.status),
    flowOrder: data.flowOrder ?? null,
    commerceOrder: data.commerceOrder ?? null,
    monto: Number(data.amount),
    montoPagado: Number.isFinite(montoPagado) ? montoPagado : null,
    medio: data?.paymentData?.media ?? null,
    datos: data,
  };
}
