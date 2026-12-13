// Búsqueda de prestatarios por DNI, RUC o palabras del nombre (cualquier sucursal).
// Es una COPIA de `buscarPrestatarios` de `cartera/index.js` (ese archivo llama a
// Deno.serve y no se puede importar), con una diferencia: las palabras del nombre se
// limpian con `palabrasNombre`, que además quita `_` (comodín de LIKE) y descarta
// lo que quede vacío, para que un texto de solo comodines no coincida con cualquiera.
import { palabrasBusqueda } from "../cartera/logica.js";

// Palabras del nombre sin comodines de LIKE ni caracteres que alteren el filtro .or()
// de PostgREST (coma, paréntesis, comillas y dos puntos). Vacío si no queda ninguna.
export function palabrasNombre(texto) {
  return palabrasBusqueda(String(texto ?? "").replace(/[%_*\\,():"]/g, " ").replace(/\s+/g, " ").trim());
}

// Un nombre es buscable si tras limpiarlo quedan al menos 3 letras en total.
export function nombreBuscable(texto) {
  return palabrasNombre(texto).join("").length >= 3;
}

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
  for (const palabra of palabrasNombre(busqueda.texto)) {
    const t = `%${palabra}%`;
    personas = personas.or(`nombres.ilike.${t},apellido_paterno.ilike.${t},apellido_materno.ilike.${t}`);
    empresas = empresas.ilike("razon_social", t);
  }
  const [pn, em] = await Promise.all([personas.limit(100), empresas.limit(100)]);
  if (pn.error || em.error) throw new Error("busqueda");
  return [...(pn.data ?? []), ...(em.data ?? [])].map((r) => r.prestatario_id);
}
