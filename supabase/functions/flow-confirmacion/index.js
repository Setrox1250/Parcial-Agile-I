// Notificación de Flow (urlConfirmation) y retorno del pagador (urlReturn).
// Pública (verify_jwt = false): Flow no envía JWT. No se confía en el cuerpo:
// solo trae el token y el estado real se consulta a Flow con la firma secreta.
//
//   POST /flow-confirmacion            -> token=… (form) desde Flow; responde 200.
//   GET|POST /flow-confirmacion?retorno -> redirige al sistema web (FRONTEND_URL).
import { createAdminClient } from "../_shared/supabase.js";
import { configFlow } from "../_shared/flow.js";
import { SELECT_ORDEN, sincronizarOrden } from "../_shared/flowOrden.js";

const texto = (cuerpo, status = 200) =>
  new Response(cuerpo, { status, headers: { "Content-Type": "text/plain; charset=utf-8" } });

async function leerToken(req, url) {
  const desdeQuery = url.searchParams.get("token");
  if (desdeQuery) return desdeQuery;
  if (req.method !== "POST") return null;
  const tipo = req.headers.get("content-type") ?? "";
  try {
    if (tipo.includes("application/json")) return (await req.json())?.token ?? null;
    return new URLSearchParams(await req.text()).get("token");
  } catch {
    return null;
  }
}

Deno.serve(async (req) => {
  const url = new URL(req.url);

  if (url.searchParams.has("retorno")) {
    const frontend = (Deno.env.get("FRONTEND_URL") ?? "").replace(/\/+$/, "");
    const orden = url.searchParams.get("orden") ?? "";
    const destino = frontend ? `${frontend}/cobranzas?flow=${encodeURIComponent(orden)}` : null;
    return destino
      ? new Response(null, { status: 303, headers: { Location: destino } })
      : texto("Pago recibido. Puede cerrar esta pestaña y volver al sistema.");
  }

  if (req.method !== "POST") return texto("Use POST", 405);

  const config = configFlow(Deno.env);
  if (!config) return texto("Flow no configurado", 503);

  const token = await leerToken(req, url);
  if (!token || token.length > 200) return texto("Token requerido", 400);

  const admin = createAdminClient();
  const { data: orden } = await admin
    .from("ordenes_pasarela").select(SELECT_ORDEN).eq("flow_token", token).maybeSingle();
  // Token desconocido: 200 para que Flow no reintente indefinidamente.
  if (!orden) return texto("OK");

  await sincronizarOrden(admin, config, orden, { correlacion: crypto.randomUUID() });
  return texto("OK");
});
