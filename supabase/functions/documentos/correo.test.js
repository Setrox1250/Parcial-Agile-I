// deno test supabase/functions/documentos/correo.test.js
import assert from "node:assert/strict";
import {
  codigoComprobante, componerCorreo, enviarConBrevo, leerConfig, montoEnLetras, procesarEnvio,
} from "./correo.js";

const comprobante = {
  id: "c1",
  codigo: "R001-00000003",
  emitidoEn: "2026-12-10T15:30:00Z",
  sucursal: "Trujillo",
  estadoPago: "CONFIRMADO",
  atendidoPor: "Supervisor Demo",
  datos: {
    prestamo_id: "3f9a12c4-0000-4000-8000-000000000001",
    prestatario: { tipo: "PERSONA_NATURAL", documento: "90000005", nombre: "Carmen <b>Soto</b> & Cía" },
    monto: 6,
    medio: "YAPE",
    referencia: "OP-1234",
    fecha_pago: "2026-12-10 10:30",
    desglose: { mora: 1, interes: 2, capital: 3 },
    cuotas: [{ cuota: 1, vencimiento: "2026-12-01", mora: 1, interes: 2, capital: 3 }],
    saldo_pendiente: { cuotas: 100, mora: 0.5, total: 100.5 },
  },
};

const config = { llave: "llave-secreta", remitente: "cobranzas@gmail.com", nombre: "Préstamos Castillo" };

function dependencias(extra = {}) {
  const llamadas = { guardados: [], enviados: [], trazas: [] };
  return {
    llamadas,
    config,
    guardarCorreo: async (correo) => { llamadas.guardados.push(correo); },
    enviar: async (mensaje) => { llamadas.enviados.push(mensaje); return { ok: true, id: "m1" }; },
    auditar: async (resultado, metadatos) => { llamadas.trazas.push({ resultado, metadatos }); },
    ...extra,
  };
}

Deno.test("montoEnLetras: importes en soles", () => {
  const casos = [
    [0.5, "CERO CON 50/100 SOLES"],
    [1, "UNO CON 00/100 SOLES"],
    [6, "SEIS CON 00/100 SOLES"],
    [16.05, "DIECISÉIS CON 05/100 SOLES"],
    [21.1, "VEINTIUNO CON 10/100 SOLES"],
    [100, "CIEN CON 00/100 SOLES"],
    [101, "CIENTO UNO CON 00/100 SOLES"],
    [1000, "MIL CON 00/100 SOLES"],
    [21000, "VEINTIÚN MIL CON 00/100 SOLES"],
    [31500.75, "TREINTA Y UN MIL QUINIENTOS CON 75/100 SOLES"],
    [1000000, "UN MILLÓN CON 00/100 SOLES"],
    [5.999, "SEIS CON 00/100 SOLES"],
  ];
  for (const [monto, texto] of casos) assert.equal(montoEnLetras(monto), texto, String(monto));
  assert.equal(montoEnLetras(-1), null);
  assert.equal(montoEnLetras("abc"), null);
});

Deno.test("codigoComprobante: serie y correlativo de 8 dígitos", () => {
  assert.equal(codigoComprobante("R001", 3), "R001-00000003");
});

Deno.test("componerCorreo: datos del comprobante, escapados, con la leyenda interna", () => {
  const { asunto, html, texto } = componerCorreo(comprobante);
  assert.equal(asunto, "Comprobante de pago R001-00000003 - S/ 6.00 - Préstamos Castillo");
  assert.ok(!html.includes("<b>Soto</b>"));
  assert.ok(html.includes("Carmen &lt;b&gt;Soto&lt;/b&gt; &amp; Cía"));
  for (const dato of ["R001-00000003", "90000005", "Yape", "OP-1234", "SEIS CON 00/100 SOLES", "S/ 100.50", "10/12/2026 10:30", "01/12/2026", "Supervisor Demo"]) {
    assert.ok(html.includes(dato), `falta en html: ${dato}`);
    assert.ok(texto.includes(dato), `falta en texto: ${dato}`);
  }
  assert.ok(html.includes("no sustituye a un comprobante electrónico de SUNAT"));
  assert.ok(texto.includes("no sustituye a un comprobante electrónico de SUNAT"));
});

Deno.test("componerCorreo: el ajuste por redondeo solo aparece cuando existe", () => {
  const sin = componerCorreo(comprobante);
  assert.ok(!sin.texto.includes("Ajuste por redondeo"));
  const con = componerCorreo({ ...comprobante, datos: { ...comprobante.datos, ajuste_redondeo: 0.01 } });
  assert.ok(con.texto.includes("Ajuste por redondeo (a favor del cliente): S/ 0.01"), con.texto);
});

Deno.test("leerConfig: sin llave o sin remitente no hay configuración", () => {
  const env = (valores) => (nombre) => valores[nombre];
  assert.equal(leerConfig(env({})), null);
  assert.equal(leerConfig(env({ BREVO_API_KEY: "x" })), null);
  assert.equal(leerConfig(env({ CORREO_REMITENTE: "a@gmail.com" })), null);
  assert.deepEqual(leerConfig(env({ BREVO_API_KEY: " x ", CORREO_REMITENTE: " a@gmail.com " })), {
    llave: "x", remitente: "a@gmail.com", nombre: "Préstamos Castillo",
  });
});

Deno.test("enviarConBrevo: petición a la API de Brevo", async () => {
  let pedido;
  const fetchFalso = async (url, opciones) => {
    pedido = { url, opciones };
    return new Response(JSON.stringify({ messageId: "<abc>" }), { status: 201 });
  };
  const r = await enviarConBrevo({ para: "c@gmail.com", nombre: "Carmen", asunto: "A", html: "<p/>", texto: "t" }, config, fetchFalso);
  assert.deepEqual(r, { ok: true, id: "<abc>" });
  assert.equal(pedido.url, "https://api.brevo.com/v3/smtp/email");
  assert.equal(pedido.opciones.headers["api-key"], "llave-secreta");
  assert.deepEqual(JSON.parse(pedido.opciones.body), {
    sender: { email: "cobranzas@gmail.com", name: "Préstamos Castillo" },
    to: [{ email: "c@gmail.com", name: "Carmen" }],
    subject: "A",
    htmlContent: "<p/>",
    textContent: "t",
  });
});

Deno.test("enviarConBrevo: llave rechazada, rechazo del proveedor y fallo de red", async () => {
  const responde = (status, cuerpo) => async () => new Response(JSON.stringify(cuerpo), { status });
  const mensaje = { para: "c@gmail.com", asunto: "A", html: "<p/>", texto: "t" };

  const llave = await enviarConBrevo(mensaje, config, responde(401, { message: "Key not found" }));
  assert.equal(llave.codigo, "CORREO_LLAVE_RECHAZADA");
  const rechazo = await enviarConBrevo(mensaje, config, responde(400, { message: "sender is not valid" }));
  assert.equal(rechazo.codigo, "CORREO_RECHAZADO");
  assert.ok(rechazo.mensaje.includes("sender is not valid"));
  const red = await enviarConBrevo(mensaje, config, async () => { throw new TypeError("sin red"); });
  assert.equal(red.codigo, "CORREO_SIN_RESPUESTA");
  for (const r of [llave, rechazo, red]) assert.ok(!JSON.stringify(r).includes("llave-secreta"));
});

Deno.test("procesarEnvio: correo inválido no guarda ni envía", async () => {
  for (const correo of ["", "sin-arroba", "a@b.test", "a@gmail.com, b@gmail.com", undefined]) {
    const deps = dependencias();
    const r = await procesarEnvio({ correo, comprobante }, deps);
    assert.equal(r.status, 400, String(correo));
    assert.equal(r.body.error.code, "CORREO_INVALIDO");
    assert.deepEqual([deps.llamadas.guardados, deps.llamadas.enviados], [[], []]);
  }
});

Deno.test("procesarEnvio: un pago reversado no se envía", async () => {
  const deps = dependencias();
  const r = await procesarEnvio({ correo: "c@gmail.com", comprobante: { ...comprobante, estadoPago: "REVERSADO" } }, deps);
  assert.equal(r.status, 409);
  assert.equal(r.body.error.code, "PAGO_REVERSADO");
  assert.deepEqual(deps.llamadas.enviados, []);
});

Deno.test("procesarEnvio: sin llaves guarda el correo y avisa", async () => {
  const deps = dependencias({ config: null });
  const r = await procesarEnvio({ correo: " C@Gmail.com ", comprobante }, deps);
  assert.equal(r.status, 503);
  assert.equal(r.body.error.code, "CORREO_NO_CONFIGURADO");
  assert.equal(r.body.error.correoGuardado, true);
  assert.deepEqual(deps.llamadas.guardados, ["c@gmail.com"]);
  assert.deepEqual(deps.llamadas.enviados, []);
});

Deno.test("procesarEnvio: envío correcto guarda, envía y audita sin datos personales", async () => {
  const deps = dependencias();
  const r = await procesarEnvio({ correo: "c@gmail.com", comprobante }, deps);
  assert.equal(r.status, 200);
  assert.deepEqual(r.body, { enviado: true, correo: "c@gmail.com", correoGuardado: true });
  assert.deepEqual(deps.llamadas.guardados, ["c@gmail.com"]);
  assert.equal(deps.llamadas.enviados[0].para, "c@gmail.com");
  assert.ok(deps.llamadas.enviados[0].asunto.includes("R001-00000003"));
  assert.equal(deps.llamadas.trazas[0].resultado, "EXITOSO");
  assert.ok(!JSON.stringify(deps.llamadas.trazas).includes("c@gmail.com"));
});

Deno.test("procesarEnvio: si el proveedor falla se audita el error", async () => {
  const deps = dependencias({ enviar: async () => ({ ok: false, codigo: "CORREO_RECHAZADO", mensaje: "No" }) });
  const r = await procesarEnvio({ correo: "c@gmail.com", comprobante }, deps);
  assert.equal(r.status, 502);
  assert.deepEqual(r.body.error, { code: "CORREO_RECHAZADO", message: "No", correoGuardado: true });
  assert.equal(deps.llamadas.trazas[0].resultado, "ERROR");
});

Deno.test("procesarEnvio: si no se puede guardar el correo no se envía", async () => {
  const deps = dependencias({ guardarCorreo: async () => { throw new Error("tabla"); } });
  const r = await procesarEnvio({ correo: "c@gmail.com", comprobante }, deps);
  assert.equal(r.status, 500);
  assert.deepEqual(deps.llamadas.enviados, []);
});

Deno.test("el correo no muestra identificadores internos del préstamo", () => {
  assert.equal(/3f9a12c4/i.test(JSON.stringify(componerCorreo(comprobante))), false);
});
