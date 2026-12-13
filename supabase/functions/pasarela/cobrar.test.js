import { assertEquals } from "jsr:@std/assert@1";
import { cobrar } from "./cobrar.js";

const PRESTAMO = "3f1d2a8e-6b4c-4f9a-9e2d-1c7b8a9d0e11";
const SUCURSAL = "9a9a9a9a-0000-4000-8000-000000000001";
const supervisor = { auth_user_id: "u-1", rol: "SUPERVISOR_FINANCIERO", sucursal_id: SUCURSAL };
const cuerpo = {
  proveedor: "prueba", metodo: "TARJETA", prestamoId: PRESTAMO, monto: 50,
  tokenId: "token-de-prueba", email: "cliente@correo.pe", idempotencyKey: "intento-0001",
};

// Pasarela y base de datos falsas que anotan lo que se les pide.
function escenario({ cargo, prestamo, previo = null, cabe = true, registro, reembolso = true } = {}) {
  const hechos = { cobros: [], reembolsos: [], registros: [], auditoria: [] };
  const proveedor = {
    id: "prueba", nombre: "Pasarela de prueba", secretoEnv: "SECRETO", metodos: ["TARJETA"],
    tokenValido: () => true,
    leerDatos: () => ({ datos: {}, error: null }),
    cobrar(pedido) {
      hechos.cobros.push(pedido);
      const r = cargo ?? { ok: true, cargoId: "C-1", referencia: "REF-1" };
      return r instanceof Error ? Promise.reject(r) : Promise.resolve(r);
    },
    reembolsar(pedido) {
      hechos.reembolsos.push(pedido);
      return reembolso instanceof Error ? Promise.reject(reembolso) : Promise.resolve({ ok: reembolso });
    },
  };
  const filas = {
    prestamos: prestamo === undefined ? { id: PRESTAMO, sucursal_id: SUCURSAL, estado: "ACTIVO" } : prestamo,
    pagos: previo,
  };
  const admin = {
    from(tabla) {
      if (tabla === "auditoria") {
        return { insert: (fila) => (hechos.auditoria.push(fila.metadatos), Promise.resolve({ error: null })) };
      }
      const consulta = {
        select: () => consulta,
        eq: () => consulta,
        maybeSingle: () => Promise.resolve({ data: filas[tabla], error: null }),
      };
      return consulta;
    },
    rpc(nombre, args) {
      if (nombre === "distribuir_pago") return Promise.resolve({ data: { ok: cabe }, error: null });
      hechos.registros.push(args);
      return Promise.resolve(registro ?? { data: { ok: true, pago_id: "P-1" }, error: null });
    },
  };
  const correr = async (cambios = {}, perfil = supervisor) => {
    const r = await cobrar(admin, perfil, { ...cuerpo, ...cambios }, "corr-1", {
      disponibles: [proveedor],
      env: (k) => (k === "SECRETO" ? "llave" : undefined),
    });
    return { status: r.status, body: await r.json() };
  };
  return { correr, hechos };
}

Deno.test("aprobado: cobra una vez y registra el pago como PASARELA", async () => {
  const { correr, hechos } = escenario();
  const r = await correr();
  assertEquals([r.status, r.body.pagoId, r.body.referencia], [201, "P-1", "REF-1"]);
  assertEquals(hechos.cobros.length, 1);
  assertEquals([hechos.cobros[0].secretKey, hechos.cobros[0].clave], ["llave", "pasarela-intento-0001"]);
  assertEquals(
    [hechos.registros[0].p_medio, hechos.registros[0].p_monto, hechos.registros[0].p_idempotency_key],
    ["PASARELA", 50, "pasarela-intento-0001"],
  );
  assertEquals(hechos.reembolsos.length, 0);
});

Deno.test("sin pasarelas configuradas responde 503", async () => {
  const r = await cobrar({}, supervisor, cuerpo, "c", { disponibles: [], env: () => undefined });
  assertEquals(r.status, 503);
});

Deno.test("nunca cobra si la validación previa falla", async () => {
  const casos = [
    [escenario(), { monto: -1 }, 400],
    [escenario({ prestamo: null }), {}, 404],
    [escenario({ prestamo: { id: PRESTAMO, sucursal_id: SUCURSAL, estado: "PAGADO" } }), {}, 409],
    [escenario({ cabe: false }), {}, 409],
  ];
  for (const [{ correr, hechos }, cambios, status] of casos) {
    assertEquals((await correr(cambios)).status, status);
    assertEquals(hechos.cobros.length, 0);
  }
});

Deno.test("cobra el préstamo de otra sucursal (lineamiento del profesor)", async () => {
  const { correr, hechos } = escenario({ prestamo: { id: PRESTAMO, sucursal_id: "otra-sucursal", estado: "ACTIVO" } });
  const r = await correr();
  assertEquals([r.status, r.body.pagoId], [201, "P-1"]);
  assertEquals(hechos.cobros.length, 1);
});

Deno.test("el mismo intento repetido no vuelve a cobrar", async () => {
  const { correr, hechos } = escenario({ previo: { id: "P-anterior" } });
  const r = await correr();
  assertEquals([r.status, r.body.pagoId, r.body.idempotente], [200, "P-anterior", true]);
  assertEquals(hechos.cobros.length, 0);
});

Deno.test("rechazado: 402 con el motivo y sin registrar el pago", async () => {
  const { correr, hechos } = escenario({ cargo: { ok: false, mensaje: "Saldo insuficiente.", codigo: "x" } });
  const r = await correr();
  assertEquals([r.status, r.body.error.code, r.body.error.message], [402, "PAGO_RECHAZADO", "Saldo insuficiente."]);
  assertEquals(hechos.registros.length, 0);
  assertEquals(hechos.auditoria[0].resultado, "RECHAZADO");
});

Deno.test("sin respuesta de la pasarela: resultado incierto, no se da por rechazado", async () => {
  for (const cargo of [new Error("red"), { ok: false, incierto: true, cargoId: "C-9" }]) {
    const { correr, hechos } = escenario({ cargo });
    const r = await correr();
    assertEquals([r.status, r.body.error.code], [502, "RESULTADO_INCIERTO"]);
    assertEquals(hechos.registros.length, 0);
    assertEquals(hechos.auditoria[0].resultado, "INCIERTO");
  }
});

Deno.test("cobrado pero no registrado: reembolsa e informa el cargo", async () => {
  const registro = { data: null, error: { message: "fallo" } };
  for (const [reembolso, esperado] of [[true, true], [false, false], [new Error("red"), false]]) {
    const { correr, hechos } = escenario({ registro, reembolso });
    const r = await correr();
    assertEquals([r.status, r.body.error.code, r.body.error.cargo, r.body.error.reembolsado], [502, "COBRADO_SIN_REGISTRO", "C-1", esperado]);
    assertEquals(hechos.reembolsos.length, 1);
    assertEquals(hechos.auditoria[0].resultado, "COBRADO_SIN_REGISTRO");
  }
});
