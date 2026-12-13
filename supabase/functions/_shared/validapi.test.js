import { assertEquals } from "jsr:@std/assert@1";
import {
  accionPorResultado,
  configValidApi,
  disponibilidadValidApi,
  limpiarImagen,
  perfilParaPago,
  validarVoucher,
} from "./validapi.js";

const env = (obj) => ({ get: (k) => obj[k] });
const config = configValidApi(env({
  VALIDAPI_API_KEY: "vapi_x",
  VALIDAPI_CONFIG_BCP: "cfg_bcp",
  VALIDAPI_MODEL_BCP: "bcp_transfer",
  VALIDAPI_CONFIG_INTERBANK: "cfg_ibk",
  VALIDAPI_MODEL_INTERBANK: "interbank_transfer",
}));
const perfilBcp = { configId: "cfg_bcp", modelKey: "bcp_transfer" };
const PNG = "iVBORw0KGgo" + "A".repeat(200);

const falso = (status, cuerpo) => {
  const f = (url, init) => {
    f.ultimo = { url, init };
    return Promise.resolve(new Response(JSON.stringify(cuerpo), { status }));
  };
  return f;
};

Deno.test("configuración: sin API Key es null; un perfil exige configId y modelo", () => {
  assertEquals(configValidApi(env({})), null);
  assertEquals(config.perfiles.BCP, perfilBcp);
  assertEquals(config.perfiles.INTERBANK, { configId: "cfg_ibk", modelKey: "interbank_transfer" });
  assertEquals(config.perfiles.YAPE, null); // sin VALIDAPI_CONFIG_YAPE
  const soloModelo = configValidApi(env({ VALIDAPI_API_KEY: "k", VALIDAPI_MODEL_BCP: "bcp_transfer" }));
  assertEquals(soloModelo.perfiles.BCP, null);
  const yape = configValidApi(env({ VALIDAPI_API_KEY: "k", VALIDAPI_CONFIG_YAPE: "cfg_y" }));
  assertEquals(yape.perfiles.YAPE, { configId: "cfg_y", modelKey: "yape" });
});

Deno.test("disponibilidad: canales activos", () => {
  assertEquals(disponibilidadValidApi(null), { habilitada: false, yape: false, bancos: [] });
  assertEquals(disponibilidadValidApi(config), { habilitada: true, yape: false, bancos: ["BCP", "INTERBANK"] });
});

Deno.test("perfil por pago: medio y banco de origen", () => {
  assertEquals(perfilParaPago(config, "TRANSFERENCIA", "bcp"), { canal: "BCP", perfil: perfilBcp });
  assertEquals(perfilParaPago(config, "TRANSFERENCIA", "INTERBANK").canal, "INTERBANK");
  assertEquals(perfilParaPago(config, "TRANSFERENCIA", "").error, "BANCO_ORIGEN_REQUERIDO");
  assertEquals(perfilParaPago(config, "TRANSFERENCIA", "BBVA").error, "CANAL_SIN_VALIDACION");
  assertEquals(perfilParaPago(config, "YAPE", null).error, "CANAL_SIN_VALIDACION");
  assertEquals(perfilParaPago(config, "EFECTIVO", null).error, "MEDIO_NO_VALIDABLE");
  const sinIbk = configValidApi(env({ VALIDAPI_API_KEY: "k", VALIDAPI_CONFIG_BCP: "c", VALIDAPI_MODEL_BCP: "m" }));
  assertEquals(perfilParaPago(sinIbk, "TRANSFERENCIA", "INTERBANK").error, "CANAL_SIN_VALIDACION");
});

Deno.test("imagen: acepta data URL y base64; rechaza vacía o no base64", () => {
  assertEquals(limpiarImagen(`data:image/png;base64,${PNG}`).base64, PNG);
  assertEquals(limpiarImagen(PNG).error, null);
  assertEquals(limpiarImagen("abc").error !== null, true);
  assertEquals(limpiarImagen("#".repeat(200)).error !== null, true);
  assertEquals(limpiarImagen(undefined).error !== null, true);
});

Deno.test("acción por resultado", () => {
  assertEquals(accionPorResultado("valid"), "CONFIRMAR");
  assertEquals(accionPorResultado("invalid"), "RECHAZAR");
  assertEquals(accionPorResultado("duplicate"), "RECHAZAR");
  assertEquals(accionPorResultado("suspicious"), "REVISION_MANUAL");
});

Deno.test("validarVoucher: header X-API-Key, monto, modelo y configId del perfil", async () => {
  const f = falso(200, { success: true, data: { estado: "valid", puntaje: 95 } });
  const r = await validarVoucher({ config, perfil: perfilBcp, imagen: PNG, montoEsperado: 3.5, fetchImpl: f });
  assertEquals(r.ok, true);
  assertEquals(r.resultado, "valid");
  assertEquals(r.puntaje, 95);
  assertEquals(f.ultimo.url, "https://apivalidape.com/api/v1/voucher/validate");
  assertEquals(f.ultimo.init.headers["X-API-Key"], "vapi_x");
  const cuerpo = JSON.parse(f.ultimo.init.body);
  assertEquals([cuerpo.modelKey, cuerpo.expectedAmount, cuerpo.configId], ["bcp_transfer", 3.5, "cfg_bcp"]);
});

Deno.test("validarVoucher: errores HTTP y respuestas sin resultado", async () => {
  const base = { config, perfil: perfilBcp, imagen: PNG, montoEsperado: 3 };
  const r401 = await validarVoucher({ ...base, fetchImpl: falso(401, {}) });
  assertEquals([r401.ok, r401.resultado], [false, "error"]);
  const raro = await validarVoucher({ ...base, fetchImpl: falso(200, { success: true, data: {} }) });
  assertEquals(raro.ok, false);
  const caida = await validarVoucher({ ...base, fetchImpl: () => Promise.reject(new Error("red")) });
  assertEquals(caida.http, 0);
});
