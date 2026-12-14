// Cartera de préstamos con semáforo (lineamientos 12/2026).
//
//   GET /cartera            -> listado inicial de la sucursal de la sesión:
//                              vigentes (con saldo por cobrar) + morosos. Oculta
//                              pagados, judiciales y otras sucursales.
//   GET /cartera?q=<texto>  -> búsqueda por DNI, RUC o nombre en TODAS las
//                              sucursales y todos los estados (pagados y
//                              judiciales incluidos). Los de otra sucursal se
//                              marcan `otraSucursal` y no admiten cobro.
//
// Colores: ROJO moroso · AMARILLO vence hoy · VERDE vence esta semana · NEGRO pagado.
import { handleCors } from "../_shared/cors.js";
import { json, errorResponse } from "../_shared/response.js";
import { requireAuth, requireRole } from "../_shared/auth.js";
import { createAdminClient } from "../_shared/supabase.js";
import {
  clasificarPrestamo, compararFilas, esVisibleEnListadoInicial, hoyLima, palabrasBusqueda, parseBusqueda,
  rangoMes, tieneCuotaPagadaDelMes,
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
      visible: esVisibleEnListadoInicial({
        estado: p.estado, judicial, clasificacion, pagadaDelMes: tieneCuotaPagadaDelMes(cs, hoy),
      }),
    };
  });
}

// Préstamos PAGADOS con alguna cuota que vence en el mes en curso (de la sucursal de la sesión).
async function prestamosPagadosDelMes(admin, perfil, hoy) {
  const mes = rangoMes(hoy);
  let cuotas = admin.from("cuotas").select("prestamo_id, prestamos!inner(estado, sucursal_id)")
    .eq("prestamos.estado", "PAGADO").gte("vencimiento", mes.inicio).lte("vencimiento", mes.fin).limit(LIMITE);
  if (perfil.rol !== "ADMIN") cuotas = cuotas.eq("prestamos.sucursal_id", perfil.sucursal_id);
  const { data: filas, error } = await cuotas;
  if (error) throw new Error(`cuotas pagadas del mes: ${error.message}`);
  const ids = [...new Set((filas ?? []).map((f) => f.prestamo_id))];
  if (ids.length === 0) return [];
  const { data, error: errorPrestamos } = await admin.from("prestamos").select(SELECT_PRESTAMO).in("id", ids);
  if (errorPrestamos) throw new Error(`prestamos pagados: ${errorPrestamos.message}`);
  return data ?? [];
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

  const busqueda = parseBusqueda(new URL(req.url).searchParams.get("q"));
  if (busqueda.error) return errorResponse(busqueda.error, 400, "VALIDATION_ERROR");

  const admin = createAdminClient();
  const hoy = hoyLima();
  try {
    let consulta = admin.from("prestamos").select(SELECT_PRESTAMO)
      .neq("estado", "PENDIENTE_DESEMBOLSO").order("creado_en", { ascending: false }).limit(LIMITE);

    if (busqueda.vacio) {
      // Listado inicial: solo la sucursal de la sesión y solo préstamos ACTIVOS.
      consulta = consulta.eq("estado", "ACTIVO");
      if (perfil.rol !== "ADMIN") consulta = consulta.eq("sucursal_id", perfil.sucursal_id);
    } else {
      const prestatarios = [...new Set(await buscarPrestatarios(admin, busqueda))];
      if (prestatarios.length === 0) return json({ modo: "BUSQUEDA", hoy, prestamos: [] });
      consulta = consulta.in("prestatario_id", prestatarios);
    }

    const { data, error: errorConsulta } = await consulta;
    if (errorConsulta) throw new Error(`prestamos: ${errorConsulta.message}`);

    const prestamos = [...(data ?? [])];
    // Listado inicial: los préstamos ya pagados con una cuota del mes siguen visibles como pagados.
    if (busqueda.vacio) prestamos.push(...await prestamosPagadosDelMes(admin, perfil, hoy));

    const armadas = await armarFilas(admin, prestamos, hoy, perfil);
    const filas = (busqueda.vacio ? armadas.filter((a) => a.visible) : armadas)
      .map((a) => a.fila).sort(compararFilas);

    // Fondos: de ahí sale el dinero que se presta. El administrador ve todas las
    // sucursales activas; el supervisor, la suya.
    const fondos = await obtenerFondos(admin, perfil);

    return json({ modo: busqueda.vacio ? "INICIAL" : "BUSQUEDA", hoy, prestamos: filas, fondos });
  } catch (e) {
    console.error("cartera:", e?.message ?? e);
    return errorResponse("No se pudo cargar la cartera", 500, "INTERNAL_ERROR");
  }
});
