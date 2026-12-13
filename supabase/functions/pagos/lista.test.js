// Pruebas de la fusión de listas de pagos (bandeja de cobranza).
// Ejecutar: deno test --node-modules-dir=none supabase/functions/pagos/

import { fusionarPagos } from "./lista.js";

const p = (id, registrado_en) => ({ id, registrado_en });

function igual(a, b) {
  if (JSON.stringify(a) !== JSON.stringify(b)) {
    throw new Error(`esperaba ${JSON.stringify(b)} y fue ${JSON.stringify(a)}`);
  }
}

Deno.test("fusionarPagos quita repetidos por id y ordena de más reciente a más antiguo", () => {
  const propios = [p("a", "2026-12-12T10:00:00Z"), p("c", "2026-12-10T10:00:00Z")];
  const registrados = [p("b", "2026-12-11T10:00:00Z"), p("a", "2026-12-12T10:00:00Z")];
  igual(fusionarPagos([propios, registrados], 50).map((x) => x.id), ["a", "b", "c"]);
});

Deno.test("fusionarPagos recorta al límite quedándose con los más recientes", () => {
  const l1 = [p("a", "2026-12-12T10:00:00Z"), p("d", "2026-12-01T10:00:00Z")];
  const l2 = [p("b", "2026-12-11T10:00:00Z"), p("c", "2026-12-10T10:00:00Z")];
  igual(fusionarPagos([l1, l2], 3).map((x) => x.id), ["a", "b", "c"]);
});

Deno.test("fusionarPagos tolera listas vacías o nulas y empates estables", () => {
  igual(fusionarPagos([null, []], 5), []);
  const mismo = "2026-12-12T10:00:00Z";
  igual(fusionarPagos([[p("x", mismo)], [p("y", mismo)]], 5).map((x) => x.id), ["x", "y"]);
});
