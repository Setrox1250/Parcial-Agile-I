import { assertEquals } from "jsr:@std/assert";
import { cargoSimulado, esTokenSimulado, modoPasarela, PREFIJO_SIMULADO } from "./simulada.js";

const env = (obj) => ({ get: (k) => obj[k] });

Deno.test("modoPasarela: explícito, por llave de Culqi o simulada por defecto", () => {
  assertEquals(modoPasarela(env({ PASARELA_MODO: "culqi" })), "culqi");
  assertEquals(modoPasarela(env({ PASARELA_MODO: "simulada", CULQI_SECRET_KEY: "sk" })), "simulada");
  assertEquals(modoPasarela(env({ CULQI_SECRET_KEY: "sk_test_x" })), "culqi");
  assertEquals(modoPasarela(env({})), "simulada");
});

Deno.test("esTokenSimulado solo acepta tkn_sim_", () => {
  assertEquals(esTokenSimulado("tkn_sim_abcdef123456"), true);
  assertEquals(esTokenSimulado("tkn_live_abcdef123456"), false);
  assertEquals(esTokenSimulado(undefined), false);
});

Deno.test("cargoSimulado marca la referencia con SIM-", () => {
  const c = cargoSimulado("pasarela-1234-abcd-5678");
  assertEquals(c.ok, true);
  assertEquals(c.cargoId.startsWith(PREFIJO_SIMULADO), true);
});
