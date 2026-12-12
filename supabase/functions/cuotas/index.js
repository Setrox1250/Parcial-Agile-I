// Cuotas por cobrar de la sucursal (tabla de Inicio).
//
//   GET /cuotas                    -> { hoy, filas, truncado? }: cuotas con deuda pendiente
//                                     (saldo + mora) de préstamos ACTIVOS no judiciales,
//                                     con vencimiento <= mayor entre fin de mes y fin de semana.
//   GET /cuotas?verificar=<id>,... -> { hoy, cuotas: [{ cuotaId, totalAdeudado, pagada }] }
//                                     para confirmar con el servidor qué cuotas quedaron pagadas.
//
// Colores (semaforoCuota): ROJO vencida · AMARILLO vence hoy · VERDE dentro de la semana.
import { handleCors } from "../_shared/cors.js";
import { json, errorResponse } from "../_shared/response.js";
import { requireAuth, requireRole } from "../_shared/auth.js";
import { createAdminClient } from "../_shared/supabase.js";
import { hoyLima, diasEntre } from "../cartera/logica.js";
import { limiteListado, semaforoCuota, esCuotaListable, compararCuotas } from "./logica.js";

const ROLES = ["ADMIN", "SUPERVISOR_FINANCIERO"];
const TOPE_FILAS = 2000;
const TAMANO_PAGINA = 1000;
const TAMANO_LOTE = 100; // ids por consulta .in() / rpc, para no exceder el largo de la URL
const MAX_VERIFICAR = 50;
const UMBRAL_PAGADA = 0.005;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const SELECT_CUOTA =
  "id, prestamo_id, numero, vencimiento, total_programado, " +
  "prestamos!inner(id, estado, sucursal_id, " +
  "prestatarios!inner(tipo, personas_naturales(dni, nombres, apellido_paterno, apellido_materno), " +
  "empresas(ruc, razon_social)), sucursales(nombre))";

const redondear = (n) => Math.round(Number(n) * 100) / 100;

function ficha(f) {
  if (f?.tipo === "EMPRESA") {
    return { tipo: "EMPRESA", documento: f.empresas?.ruc ?? null, nombre: f.empresas?.razon_social ?? null };
  }
  const pn = f?.personas_naturales;
  return {
    tipo: "PERSONA_NATURAL",
    documento: pn?.dni ?? null,
    nombre: pn ? `${pn.nombres} ${pn.apellido_paterno} ${pn.apellido_materno}`.trim() : null,
  };
}

function lotes(lista, tamano = TAMANO_LOTE) {
  const salida = [];
  for (let i = 0; i < lista.length; i += tamano) salida.push(lista.slice(i, i + tamano));
  return salida;
}

// Saldo y mora por cuota: { cuota_id -> { saldo, mora } }.
async function saldosYMora(admin, cuotas, hoy) {
  const resultado = new Map();
  for (const lote of lotes(cuotas.map((c) => c.id))) {
    const [tot, mor] = await Promise.all([
      admin.from("cuotas_totales_imputados").select("cuota_id, total_abonado").in("cuota_id", lote),
      admin.rpc("mora_cuotas", { p_cuota_ids: lote, p_fecha: hoy }),
    ]);
    if (tot.error || mor.error) throw new Error(`saldos: ${(tot.error ?? mor.error).message}`);
    const abonado = new Map((tot.data ?? []).map((t) => [t.cuota_id, Number(t.total_abonado)]));
    const mora = new Map((mor.data ?? []).map((m) => [m.cuota_id, Number(m.mora_pendiente)]));
    for (const id of lote) resultado.set(id, { abonado: abonado.get(id) ?? 0, mora: mora.get(id) ?? 0 });
  }
  return resultado;
}

function montos(cuota, detalle) {
  const saldo = Math.max(0, redondear(Number(cuota.total_programado) - (detalle?.abonado ?? 0)));
  const mora = redondear(detalle?.mora ?? 0);
  return { saldo, mora, totalAdeudado: redondear(saldo + mora) };
}

// Préstamos con expediente extrajudicial ABIERTO entre los dados.
async function prestamosJudiciales(admin, prestamoIds) {
  const judiciales = new Set();
  for (const lote of lotes(prestamoIds)) {
    const { data, error } = await admin.from("expedientes_extrajudicial")
      .select("prestamo_id").in("prestamo_id", lote).eq("estado", "ABIERTO");
    if (error) throw new Error(`expedientes: ${error.message}`);
    for (const e of data ?? []) judiciales.add(e.prestamo_id);
  }
  return judiciales;
}

async function listar(admin, perfil, hoy) {
  const limite = limiteListado(hoy);
  const filas = [];
  let truncado = false;

  for (let desde = 0; !truncado; desde += TAMANO_PAGINA) {
    let consulta = admin.from("cuotas").select(SELECT_CUOTA)
      .eq("prestamos.estado", "ACTIVO")
      .lte("vencimiento", limite)
      .order("vencimiento").order("id")
      .range(desde, desde + TAMANO_PAGINA - 1);
    if (perfil.rol !== "ADMIN") consulta = consulta.eq("prestamos.sucursal_id", perfil.sucursal_id);
    const { data, error } = await consulta;
    if (error) throw new Error(`cuotas: ${error.message}`);
    const pagina = data ?? [];
    if (pagina.length === 0) break;

    const [detalles, judiciales] = await Promise.all([
      saldosYMora(admin, pagina, hoy),
      prestamosJudiciales(admin, [...new Set(pagina.map((c) => c.prestamo_id))]),
    ]);

    for (const c of pagina) {
      if (judiciales.has(c.prestamo_id)) continue;
      const m = montos(c, detalles.get(c.id));
      if (!esCuotaListable({ vencimiento: c.vencimiento, totalAdeudado: m.totalAdeudado, hoy })) continue;
      if (filas.length >= TOPE_FILAS) { truncado = true; break; }
      filas.push({
        cuotaId: c.id,
        prestamoId: c.prestamo_id,
        numero: c.numero,
        prestatario: ficha(c.prestamos?.prestatarios),
        sucursal: c.prestamos?.sucursales?.nombre ?? null,
        vencimiento: c.vencimiento,
        saldo: m.saldo,
        mora: m.mora,
        totalAdeudado: m.totalAdeudado,
        diasAtraso: c.vencimiento < hoy ? diasEntre(c.vencimiento, hoy) : 0,
        semaforo: semaforoCuota({ vencimiento: c.vencimiento, hoy }),
      });
    }
    if (pagina.length < TAMANO_PAGINA) break;
  }

  filas.sort(compararCuotas);
  return { filas, truncado };
}

async function verificar(admin, perfil, ids, hoy) {
  const cuotas = [];
  for (const lote of lotes(ids)) {
    let consulta = admin.from("cuotas").select("id, total_programado, prestamos!inner(sucursal_id)").in("id", lote);
    if (perfil.rol !== "ADMIN") consulta = consulta.eq("prestamos.sucursal_id", perfil.sucursal_id);
    const { data, error } = await consulta;
    if (error) throw new Error(`verificar: ${error.message}`);
    cuotas.push(...(data ?? []));
  }
  const detalles = await saldosYMora(admin, cuotas, hoy);
  return cuotas.map((c) => {
    const { totalAdeudado } = montos(c, detalles.get(c.id));
    return { cuotaId: c.id, totalAdeudado, pagada: totalAdeudado <= UMBRAL_PAGADA };
  });
}

Deno.serve(async (req) => {
  const preflight = handleCors(req);
  if (preflight) return preflight;
  if (req.method !== "GET") return errorResponse("Use GET", 405, "METHOD_NOT_ALLOWED");

  const { perfil, error } = await requireAuth(req);
  if (error) return error;
  const errorRol = requireRole(perfil, ROLES);
  if (errorRol) return errorRol;
  if (perfil.rol !== "ADMIN" && !perfil.sucursal_id) {
    return errorResponse("La sesión no tiene sucursal asignada", 403, "FORBIDDEN_BRANCH");
  }

  const parametro = new URL(req.url).searchParams.get("verificar");
  let ids = null;
  if (parametro !== null) {
    ids = [...new Set(parametro.split(",").map((s) => s.trim()))];
    if (ids.length === 0 || ids.length > MAX_VERIFICAR || ids.some((id) => !UUID_RE.test(id))) {
      return errorResponse(
        `verificar requiere entre 1 y ${MAX_VERIFICAR} ids de cuota válidos`, 400, "VALIDATION_ERROR",
      );
    }
  }

  const admin = createAdminClient();
  const hoy = hoyLima();
  try {
    if (ids) return json({ hoy, cuotas: await verificar(admin, perfil, ids, hoy) });
    const { filas, truncado } = await listar(admin, perfil, hoy);
    return json(truncado ? { hoy, filas, truncado: true } : { hoy, filas });
  } catch (e) {
    console.error("cuotas:", e?.message ?? e);
    return errorResponse("No se pudieron cargar las cuotas", 500, "INTERNAL_ERROR");
  }
});
