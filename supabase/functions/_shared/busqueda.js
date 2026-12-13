// Búsqueda de prestatarios por DNI, RUC o palabras del nombre (cualquier sucursal).
// Es una COPIA de `buscarPrestatarios` de `cartera/index.js`: ese archivo llama a
// Deno.serve y no se puede importar. Si cambia allí, cambiar aquí también.
import { palabrasBusqueda } from "../cartera/logica.js";

// IDs de prestatarios que coinciden con la búsqueda (resultado de `parseBusqueda`).
export async function buscarPrestatarios(admin, busqueda) {
  if (busqueda.dni) {
    const { data, error } = await admin.from("personas_naturales").select("prestatario_id").eq("dni", busqueda.dni);
    if (error) throw new Error("busqueda");
    return (data ?? []).map((r) => r.prestatario_id);
  }
  if (busqueda.ruc) {
    const { data, error } = await admin.from("empresas").select("prestatario_id").eq("ruc", busqueda.ruc);
    if (error) throw new Error("busqueda");
    return (data ?? []).map((r) => r.prestatario_id);
  }
  // Cada palabra debe aparecer en algún campo del nombre, así "Ana Pérez"
  // encuentra aunque nombres y apellidos estén en columnas distintas.
  let personas = admin.from("personas_naturales").select("prestatario_id");
  let empresas = admin.from("empresas").select("prestatario_id");
  for (const palabra of palabrasBusqueda(busqueda.texto)) {
    const t = `%${palabra}%`;
    personas = personas.or(`nombres.ilike.${t},apellido_paterno.ilike.${t},apellido_materno.ilike.${t}`);
    empresas = empresas.ilike("razon_social", t);
  }
  const [pn, em] = await Promise.all([personas.limit(100), empresas.limit(100)]);
  if (pn.error || em.error) throw new Error("busqueda");
  return [...(pn.data ?? []), ...(em.data ?? [])].map((r) => r.prestatario_id);
}
