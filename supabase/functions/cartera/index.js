// Cartera de préstamos con semáforo (lineamientos 12/2026).
//
//   GET /cartera            -> listado inicial de la sucursal de la sesión:
//                              vigentes del mes actual + morosos. Oculta
//                              pagados, judiciales y otras sucursales.
//   GET /cartera?sucursal=<uuid>|todas
//                           -> elegir la sucursal del listado (ADMIN y
//                              supervisores). No afecta la búsqueda.
//   GET /cartera?pagados=1  -> listado de préstamos PAGADOS de la sucursal
//                              elegida (chip "Pagados").
//   GET /cartera?q=<texto>  -> búsqueda por DNI, RUC o nombre en TODAS las
//                              sucursales y todos los estados (pagados y
//                              judiciales incluidos). Ignora sucursal/pagados.
//                              Los de otra sucursal se marcan `otraSucursal` y
//                              no admiten cobro.
//
// Colores: ROJO moroso · AMARILLO vence hoy · VERDE vence esta semana · NEGRO pagado.
import { handleCors } from "../_shared/cors.js";
import { json, errorResponse } from "../_shared/response.js";
import { requireAuth, requireRole } from "../_shared/auth.js";
import { createAdminClient } from "../_shared/supabase.js";
import {
  clasificarPrestamo, compararFilas, esVisibleEnListadoInicial, hoyLima,
  parseBusqueda, parseModoPagados, parseSucursal,
} from "./logica.js";

const ROLES = ["ADMIN", "SUPERVISOR_FINANCIERO"];
const LIMITE = 200;

const SELECT_PRESTAMO =
  "id, prestatario_id, sucursal_id, principal, plazo_meses, estado, desembolsado_en, " +
  "prestatarios!inner(tipo, personas_naturales(dni, nombres, apellido_paterno, apellido_materno), " +
  "empresas(ruc, razon_social)), sucursales(nombre)";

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

// IDs de prestatarios que coinciden con la búsqueda (cualquier sucursal).
async function buscarPrestatarios(admin, busqueda) {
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
  const t = `%${busqueda.texto}%`;
  const [pn, em] = await Promise.all([
    admin.from("personas_naturales").select("prestatario_id")
      .or(`nombres.ilike.${t},apellido_paterno.ilike.${t},apellido_materno.ilike.${t}`).limit(100),
    admin.from("empresas").select("prestatario_id").ilike("razon_social", t).limit(100),
  ]);
  if (pn.error || em.error) throw new Error("busqueda");
  return [...(pn.data ?? []), ...(em.data ?? [])].map((r) => r.prestatario_id);
}

// Sedes ACTIVAS para el selector de sucursal (ADMIN y supervisores).
async function listarSucursales(admin) {
  const { data, error } = await admin.from("sucursales").select("id, codigo, nombre")
    .eq("estado", "ACTIVA").order("nombre");
  return error ? [] : (data ?? []);
}

async function sucursalActiva(admin, sucursalId) {
  const { data, error } = await admin.from("sucursales").select("id")
    .eq("id", sucursalId).eq("estado", "ACTIVA").maybeSingle();
  return !error && Boolean(data);
}

async function obtenerFondos(admin, perfil) {
  let consulta = admin.from("sucursales").select("id, codigo, nombre").eq("estado", "ACTIVA").order("nombre");
  if (perfil.rol !== "ADMIN") consulta = consulta.eq("id", perfil.sucursal_id);
  const { data: sucursales, error } = await consulta;
  if (error || !sucursales) return [];
  const filas = await Promise.all(sucursales.map(async (s) => {
    const { data: f } = await admin.rpc("fondo_sucursal", { p_sucursal_id: s.id });
    if (!f) return null;
    return {
      sucursalId: s.id,
      codigo: s.codigo,
      nombre: s.nombre,
      propia: s.id === perfil.sucursal_id,
      capitalAsignado: Number(f.capital_asignado),
      desembolsado: Number(f.desembolsado),
      reservado: Number(f.reservado),
      cobrado: Number(f.cobrado),
      disponible: Number(f.disponible),
    };
  }));
  return filas.filter(Boolean);
}

async function armarFilas(admin, prestamos, hoy, perfil) {
  if (prestamos.length === 0) return [];
  const ids = prestamos.map((p) => p.id);

  const [cuotasRes, expRes] = await Promise.all([
    admin.from("cuotas").select("id, prestamo_id, numero, vencimiento, total_programado").in("prestamo_id", ids).order("numero"),
    admin.from("expedientes_extrajudicial").select("prestamo_id").in("prestamo_id", ids).eq("estado", "ABIERTO"),
  ]);
  if (cuotasRes.error || expRes.error) throw new Error(`detalle: ${(cuotasRes.error ?? expRes.error).message}`);
  const cuotas = cuotasRes.data ?? [];
  const judiciales = new Set((expRes.data ?? []).map((e) => e.prestamo_id));

  const idsCuotas = cuotas.map((c) => c.id);
  let abonado = new Map();
  let mora = new Map();
  if (idsCuotas.length > 0) {
    const [tot, mor] = await Promise.all([
      admin.from("cuotas_totales_imputados").select("cuota_id, total_abonado").in("cuota_id", idsCuotas),
      admin.rpc("mora_cuotas", { p_cuota_ids: idsCuotas, p_fecha: hoy }),
    ]);
    if (tot.error || mor.error) throw new Error(`saldos: ${(tot.error ?? mor.error).message}`);
    abonado = new Map((tot.data ?? []).map((t) => [t.cuota_id, Number(t.total_abonado)]));
    mora = new Map((mor.data ?? []).map((m) => [m.cuota_id, Number(m.mora_pendiente)]));
  }

  const porPrestamo = new Map();
  for (const c of cuotas) {
    const saldo = Math.max(0, redondear(Number(c.total_programado) - (abonado.get(c.id) ?? 0)));
    if (!porPrestamo.has(c.prestamo_id)) porPrestamo.set(c.prestamo_id, []);
    porPrestamo.get(c.prestamo_id).push({
      vencimiento: c.vencimiento, saldo, mora: redondear(mora.get(c.id) ?? 0), numero: c.numero,
    });
  }

  return prestamos.map((p) => {
    const cs = porPrestamo.get(p.id) ?? [];
    const judicial = judiciales.has(p.id);
    const clasificacion = clasificarPrestamo({ estado: p.estado, cuotas: cs, hoy });
    const saldo = redondear(cs.reduce((s, c) => s + c.saldo, 0));
    const moraPendiente = redondear(cs.reduce((s, c) => s + c.mora, 0));
    return {
      fila: {
        id: p.id,
        prestatario: ficha(p.prestatarios),
        sucursal: p.sucursales?.nombre ?? null,
        otraSucursal: perfil.rol !== "ADMIN" && p.sucursal_id !== perfil.sucursal_id,
        principal: Number(p.principal),
        estado: p.estado,
        judicial,
        semaforo: clasificacion.semaforo,
        moroso: clasificacion.moroso,
        diasAtraso: clasificacion.diasAtraso,
        proximoVencimiento: clasificacion.proximoVencimiento,
        saldo,
        mora: moraPendiente,
        totalAdeudado: redondear(saldo + moraPendiente),
      },
      visible: esVisibleEnListadoInicial({ estado: p.estado, judicial, clasificacion, cuotas: cs, hoy }),
    };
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

  const params = new URL(req.url).searchParams;
  const busqueda = parseBusqueda(params.get("q"));
  if (busqueda.error) return errorResponse(busqueda.error, 400, "VALIDATION_ERROR");
  const seleccion = parseSucursal(params.get("sucursal"));
  if (seleccion.error) return errorResponse(seleccion.error, 400, "VALIDATION_ERROR");
  const modoPagados = parseModoPagados(params.get("pagados"));

  const admin = createAdminClient();
  const hoy = hoyLima();
  try {
    // La búsqueda es global: ignora sucursal y pagados.
    const esListado = busqueda.vacio;
    if (esListado && seleccion.tipo === "SUCURSAL"
        && !(await sucursalActiva(admin, seleccion.sucursalId))) {
      return errorResponse("La sucursal no existe o no está activa", 400, "SUCURSAL_INVALIDA");
    }

    let consulta = admin.from("prestamos").select(SELECT_PRESTAMO)
      .neq("estado", "PENDIENTE_DESEMBOLSO")
      .order(modoPagados && esListado ? "actualizado_en" : "creado_en", { ascending: false })
      .limit(LIMITE);

    if (esListado) {
      // Listado: activos del mes/semana + morosos; o los pagados bajo demanda.
      consulta = consulta.eq("estado", modoPagados ? "PAGADO" : "ACTIVO");
      if (seleccion.tipo === "SUCURSAL") {
        consulta = consulta.eq("sucursal_id", seleccion.sucursalId);
      } else if (seleccion.tipo !== "TODAS" && perfil.rol !== "ADMIN") {
        // Sin selector: el supervisor queda en su sede; el ADMIN ve todas.
        consulta = consulta.eq("sucursal_id", perfil.sucursal_id);
      }
    } else {
      const prestatarios = [...new Set(await buscarPrestatarios(admin, busqueda))];
      if (prestatarios.length === 0) return json({ modo: "BUSQUEDA", hoy, prestamos: [] });
      consulta = consulta.in("prestatario_id", prestatarios);
    }

    const { data, error: errorConsulta } = await consulta;
    if (errorConsulta) throw new Error(`prestamos: ${errorConsulta.message}`);

    const armadas = await armarFilas(admin, data ?? [], hoy, perfil);
    const filas = (esListado && !modoPagados ? armadas.filter((a) => a.visible) : armadas)
      .map((a) => a.fila).sort(compararFilas);

    // Fondos: de ahí sale el dinero que se presta. El administrador ve todas las
    // sucursales activas; el supervisor, la suya.
    const [fondos, sucursales] = await Promise.all([
      obtenerFondos(admin, perfil),
      listarSucursales(admin),
    ]);

    const modo = esListado ? (modoPagados ? "PAGADOS" : "INICIAL") : "BUSQUEDA";
    return json({ modo, hoy, prestamos: filas, fondos, sucursales });
  } catch (e) {
    console.error("cartera:", e?.message ?? e);
    return errorResponse(`No se pudo cargar la cartera (${e?.message ?? "error"})`, 500, "INTERNAL_ERROR");
  }
});
