import { assertEquals } from "jsr:@std/assert";
import { esTokenSimulado, PREFIJO_SIMULADO, simulada } from "./simulada.js";
import { proveedoresDisponibles } from "./proveedores.js";

const env = (obj) => (k) => obj[k];
const ids = (obj) => proveedoresDisponibles(env(obj)).map((p) => p.id);

Deno.test("la simulada nunca se activa sola", () => {
  assertEquals(ids({}), []);
  assertEquals(ids({ MERCADOPAGO_ACCESS_TOKEN: "a", MERCADOPAGO_PUBLIC_KEY: "b" }), ["mercadopago"]);
});

Deno.test("la simulada se activa si PASARELA_PROVEEDORES la nombra", () => {
  assertEquals(ids({ PASARELA_PROVEEDORES: "simulada" }), ["simulada"]);
  assertEquals(
    ids({ PASARELA_PROVEEDORES: "mercadopago,simulada", MERCADOPAGO_ACCESS_TOKEN: "a", MERCADOPAGO_PUBLIC_KEY: "b" }),
    ["mercadopago", "simulada"],
  );
});

Deno.test("solo acepta tokens tkn_sim_", () => {
  assertEquals(esTokenSimulado("tkn_sim_abcdef123456"), true);
  assertEquals(esTokenSimulado("tkn_live_abcdef123456"), false);
  assertEquals(esTokenSimulado(undefined), false);
});

Deno.test("el cargo simulado marca la referencia con SIM- y depende de la clave", async () => {
  const a = await simulada.cobrar({ clave: "pasarela-11111111-aaaa" });
  const b = await simulada.cobrar({ clave: "pasarela-22222222-bbbb" });
  assertEquals(a.ok, true);
  assertEquals(a.referencia.startsWith(PREFIJO_SIMULADO), true);
  assertEquals(a.referencia === b.referencia, false);
});

Deno.test("la simulada no pide datos extra y su reembolso siempre procede", async () => {
  assertEquals(simulada.leerDatos(), { datos: {}, error: null });
  assertEquals((await simulada.reembolsar()).ok, true);
});
