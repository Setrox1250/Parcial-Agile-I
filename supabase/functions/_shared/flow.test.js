import { assertEquals } from "jsr:@std/assert@1";
import {
  cadenaAFirmar,
  configFlow,
  consultarEstado,
  crearOrden,
  estadoFlow,
  FLOW_API_SANDBOX,
  firmar,
  parseOrdenFlow,
} from "./flow.js";

const UUID = "3f1d2a8e-6b4c-4f9a-9e2d-1c7b8a9d0e11";
const env = (obj) => ({ get: (k) => obj[k] });
const config = configFlow(env({ FLOW_API_KEY: "KEY-1", FLOW_SECRET_KEY: "secreto" }));

const falso = (status, cuerpo) => {
  const f = (url, init) => {
    f.ultimo = { url, init };
    return Promise.resolve(new Response(JSON.stringify(cuerpo), { status }));
  };
  return f;
};

Deno.test("cadena a firmar: orden alfabético, sin separadores y sin s", () => {
  assertEquals(cadenaAFirmar({ currency: "PEN", amount: "5.00", apiKey: "K", s: "x" }), "amount5.00apiKeyKcurrencyPEN");
});

Deno.test("firma HMAC-SHA256 en hexadecimal (vector conocido)", async () => {
  // HMAC-SHA256("key", "The quick brown fox jumps over the lazy dog")
  const firma = await firmar({ "The quick brown fox jumps over the lazy do": "g" }, "key");
  assertEquals(firma, "f7bc83f430538424b13298e6aa6fb143ef4d59a14946175997479dbc2d1a3cd8");
});

Deno.test("configuración: sin llaves es null; sandbox por defecto", () => {
  assertEquals(configFlow(env({})), null);
  assertEquals(config.apiUrl, FLOW_API_SANDBOX);
  assertEquals(config.sandbox, true);
  assertEquals(config.paymentMethod, 9);
});

Deno.test("orden: monto mayor a S/ 2, correo y clave obligatorios", () => {
  const base = { prestamoId: UUID, monto: 3, email: "a@b.pe", idempotencyKey: "orden-12345678" };
  assertEquals(parseOrdenFlow(base).error, null);
  assertEquals(parseOrdenFlow({ ...base, email: "" }, "caja@empresa.pe").email, "caja@empresa.pe");
  for (const mal of [
    { ...base, monto: 2 }, { ...base, monto: 1.5 }, { ...base, monto: 3.123 },
    { ...base, prestamoId: "x" }, { ...base, email: "sin-arroba" }, { ...base, idempotencyKey: "corta" },
  ]) assertEquals(parseOrdenFlow(mal).error !== null, true);
});

Deno.test("crearOrden: envía form firmado en PEN y arma el link de pago", async () => {
  const f = falso(200, { url: "https://sandbox.flow.cl/app/web/pay.php", token: "TOK123", flowOrder: 99 });
  const r = await crearOrden({
    config, commerceOrder: UUID, subject: "Pago", monto: 3, email: "a@b.pe",
    urlConfirmation: "https://x/c", urlReturn: "https://x/r", fetchImpl: f,
  });
  assertEquals(r.ok, true);
  assertEquals(r.urlPago, "https://sandbox.flow.cl/app/web/pay.php?token=TOK123");
  assertEquals(r.flowOrder, 99);
  assertEquals(f.ultimo.url, `${FLOW_API_SANDBOX}/payment/create`);
  const enviado = new URLSearchParams(f.ultimo.init.body);
  assertEquals(enviado.get("currency"), "PEN");
  assertEquals(enviado.get("amount"), "3.00");
  assertEquals(enviado.get("commerceOrder"), UUID);
  const sinFirma = Object.fromEntries([...enviado].filter(([k]) => k !== "s"));
  assertEquals(enviado.get("s"), await firmar(sinFirma, "secreto"));
});

Deno.test("crearOrden: error de Flow devuelve mensaje", async () => {
  const r = await crearOrden({
    config, commerceOrder: UUID, subject: "Pago", monto: 3, email: "a@b.pe",
    urlConfirmation: "https://x/c", urlReturn: "https://x/r",
    fetchImpl: falso(400, { code: 108, message: "Invalid amount" }),
  });
  assertEquals(r.ok, false);
  assertEquals(r.mensaje, "Invalid amount");
});

Deno.test("consultarEstado: firma en query y traduce el estado", async () => {
  const f = falso(200, {
    flowOrder: 99, commerceOrder: UUID, status: 2, amount: 3,
    paymentData: { amount: 3, media: "PagoEfectivo" },
  });
  const r = await consultarEstado({ config, token: "TOK123", fetchImpl: f });
  assertEquals(r.ok, true);
  assertEquals(r.estado, "PAGADA");
  assertEquals(r.montoPagado, 3);
  assertEquals(r.medio, "PagoEfectivo");
  const q = new URL(f.ultimo.url).searchParams;
  assertEquals(q.get("token"), "TOK123");
  assertEquals(q.get("s"), await firmar({ apiKey: "KEY-1", token: "TOK123" }, "secreto"));
});

Deno.test("estados de Flow", () => {
  assertEquals([1, 2, 3, 4, 7].map(estadoFlow), ["PENDIENTE", "PAGADA", "RECHAZADA", "ANULADA", "DESCONOCIDO"]);
});
