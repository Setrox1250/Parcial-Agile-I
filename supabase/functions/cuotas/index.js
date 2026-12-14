// Cuotas por cobrar de la sucursal (tabla de Inicio).
//
//   GET /cuotas                    -> { hoy, filas, truncado? }: cuotas con deuda pendiente
//                                     (saldo + mora) de préstamos ACTIVOS no judiciales,
//                                     con vencimiento <= mayor entre fin de mes y fin de semana.
//   GET /cuotas?todas=1            -> «ver más»: el listado con las cuotas de todas las sucursales (para quien
//                                     no es ADMIN) y de los préstamos judiciales. Cada fila trae etiquetas
//                                     (OTRA_SUCURSAL, JUDICIAL).
//                                     Se pueden cobrar desde cualquier sede (RN-30).
//   GET /cuotas?q=<texto>          -> { hoy, filas, truncado? }: cuotas de los clientes que coinciden
//                                     (DNI, RUC o nombre) en cualquier sucursal y estado de préstamo,
//                                     con estadoPrestamo, etiquetas y cobrable. Máximo 200 filas
//                                     y, por nombre, 30 clientes (truncado: true si hay más).
//                                     No incluye préstamos PENDIENTE_DESEMBOLSO ni ANULADO_SIN_DESEMBOLSO.
//                                     Cada fila trae además totalCuotas (de cuántas es el préstamo),
//                                     abonado, pagado (total imputado, mora incluida) y moraPausada (un pago con atraso detiene la mora el resto del mes).
//   GET /cuotas?verificar=<id>,... -> { hoy, cuotas: [{ cuotaId, totalAdeudado, pagada }] }
//                                     para confirmar con el servidor qué cuotas quedaron pagadas.
//   GET /cuotas?fondos=1           -> { fondos: [...] }: fondo para prestar por sucursal (ADMIN: todas las
//                                     activas; resto: la propia), con la misma forma que GET /cartera.
//                                     Prioridad: verificar > q > fondos > listado.
//
// Colores (semaforoCuota): ROJO vencida · AMARILLO vence hoy · VERDE dentro de la semana.
import { handleCors } from "../_shared/cors.js";
import { json, errorResponse } from "../_shared/response.js";
import { requireAuth, requireRole } from "../_shared/auth.js";
import { createAdminClient } from "../_shared/supabase.js";
import { buscarPrestatarios, nombreBuscable } from "../_shared/busqueda.js";
import { hoyLima, diasEntre, parseBusqueda } from "../cartera/logica.js";
import {
  moraEnPausa, totalPagado, esOtraSucursal, esVisibleJudicial, limiteListado, rangoMes, esCuotaListable, compararCuotas,
  etiquetasCuota, esCobrable, semaforoBusqueda, ordenarBusqueda, armarFondo, resumirPendientes,
} from "./logica.js";

const ROLES = ["ADMIN", "SUPERVISOR_FINANCIERO"];
const TOPE_FILAS = 2000;
const TAMANO_PAGINA = 1000;
const TAMANO_LOTE = 100; // ids por consulta .in() / rpc, para no exceder el largo de la URL
const MAX_VERIFICAR = 50;
const TOPE_BUSQUEDA = 200;
const TOPE_CLIENTES_NOMBRE = 30; // clientes máximos en una búsqueda por nombre
// Préstamos cuyo dinero nunca se entregó: sus cuotas no son deuda y no se buscan.
const ESTADOS_SIN_DESEMBOLSO = "(PENDIENTE_DESEMBOLSO,ANULADO_SIN_DESEMBOLSO)";
const UMBRAL_PAGADA = 0.005;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const SELECT_CUOTA =
  "id, prestamo_id, numero, vencimiento, total_programado, " +
  "prestamos!inner(id, estado, sucursal_id, plazo_meses, " +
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

// Pagos confirmados imputados a cada cuota: { cuota_id -> [{ fecha, total }] }, para saber
// si la mora está en pausa (un pago con atraso la detiene hasta fin de mes).
async function pagosPorCuota(admin, ids) {
  const resultado = new Map();
  for (const lote of lotes(ids)) {
    const { data, error } = await admin.from("pagos_imputaciones")
      .select("cuota_id, importe_capital, importe_interes, importe_mora, pagos!inner(estado, registrado_en)")
      .in("cuota_id", lote).eq("pagos.estado", "CONFIRMADO");
    if (error) throw new Error(`imputaciones: ${error.message}`);
    for (const r of data ?? []) {
      const lista = resultado.get(r.cuota_id) ?? [];
      lista.push({
        fecha: hoyLima(new Date(r.pagos.registrado_en)),
        total: Number(r.importe_capital) + Number(r.importe_interes) + Number(r.importe_mora),
      });
      resultado.set(r.cuota_id, lista);
    }
  }
  return resultado;
}

// Saldo y mora por cuota: { cuota_id -> { abonado, mora, pagos } }.
async function saldosYMora(admin, cuotas, hoy) {
  const resultado = new Map();
  for (const lote of lotes(cuotas.map((c) => c.id))) {
    const [tot, mor, pagos] = await Promise.all([
      admin.from("cuotas_totales_imputados").select("cuota_id, total_abonado").in("cuota_id", lote),
      admin.rpc("mora_cuotas", { p_cuota_ids: lote, p_fecha: hoy }),
      pagosPorCuota(admin, lote),
    ]);
    if (tot.error || mor.error) throw new Error(`saldos: ${(tot.error ?? mor.error).message}`);
    const abonado = new Map((tot.data ?? []).map((t) => [t.cuota_id, Number(t.total_abonado)]));
    const mora = new Map((mor.data ?? []).map((m) => [m.cuota_id, Number(m.mora_pendiente)]));
    for (const id of lote) {
      resultado.set(id, { abonado: abonado.get(id) ?? 0, mora: mora.get(id) ?? 0, pagos: pagos.get(id) ?? [] });
    }
  }
  return resultado;
}

function montos(cuota, detalle) {
  const saldo = Math.max(0, redondear(Number(cuota.total_programado) - (detalle?.abonado ?? 0)));
  const mora = redondear(detalle?.mora ?? 0);
  return { saldo, mora, abonado: redondear(detalle?.abonado ?? 0), totalAdeudado: redondear(saldo + mora) };
}

// Datos de la fila que dependen del préstamo y de los pagos de la cuota: de cuántas cuotas
// es el préstamo (plazo_meses = cantidad de cuotas), cuánto se abonó y si la mora está en pausa.
function contexto(c, m, detalle, hoy) {
  return {
    totalCuotas: c.prestamos?.plazo_meses ?? null,
    abonado: m.abonado,
    pagado: totalPagado(detalle?.pagos),
    moraPausada: m.totalAdeudado > UMBRAL_PAGADA
      && moraEnPausa({ vencimiento: c.vencimiento, hoy, pagos: detalle?.pagos }),
  };
}

// Pagos por transferencia o Yape que esperan verificación, por préstamo.
// Mientras esperan no bajan la deuda: la fila los muestra como «en verificación».
async function pagosEnVerificacion(admin, prestamoIds) {
  const pagos = [];
  for (const lote of lotes(prestamoIds)) {
    const { data, error } = await admin.from("pagos")
      .select("prestamo_id, monto, registrado_en").in("prestamo_id", lote).eq("estado", "PENDIENTE_VERIFICACION");
    if (error) throw new Error(`pagos pendientes: ${error.message}`);
    pagos.push(...(data ?? []));
  }
  return resumirPendientes(pagos);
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

async function listar(admin, perfil, hoy, todas = false) {
  const limite = limiteListado(hoy);
  const mes = rangoMes(hoy);
  const filas = [];
  let truncado = false;
  // Préstamos ACTIVOS: hasta el límite del listado. Préstamos ya PAGADOS: solo las cuotas
  // del mes en curso, que siguen visibles como «Pagada» (NEGRO).
  const fuentes = [
    { estado: "ACTIVO", desde: null, hasta: limite },
    { estado: "PAGADO", desde: mes.inicio, hasta: mes.fin },
  ];

  for (const fuente of fuentes) {
    for (let desde = 0; !truncado; desde += TAMANO_PAGINA) {
      let consulta = admin.from("cuotas").select(SELECT_CUOTA)
        .eq("prestamos.estado", fuente.estado)
        .lte("vencimiento", fuente.hasta)
        .order("vencimiento").order("id")
        .range(desde, desde + TAMANO_PAGINA - 1);
      if (fuente.desde) consulta = consulta.gte("vencimiento", fuente.desde);
      if (perfil.rol !== "ADMIN" && !todas) consulta = consulta.eq("prestamos.sucursal_id", perfil.sucursal_id);
      const { data, error } = await consulta;
      if (error) throw new Error(`cuotas: ${error.message}`);
      const pagina = data ?? [];
      if (pagina.length === 0) break;

      const idsPrestamo = [...new Set(pagina.map((c) => c.prestamo_id))];
      const [detalles, judiciales, enVerificacion] = await Promise.all([
        saldosYMora(admin, pagina, hoy),
        prestamosJudiciales(admin, idsPrestamo),
        pagosEnVerificacion(admin, idsPrestamo),
      ]);

      for (const c of pagina) {
        const judicial = judiciales.has(c.prestamo_id);
        if (!esVisibleJudicial({ judicial, todas })) continue;
        const m = montos(c, detalles.get(c.id));
        if (!esCuotaListable({ vencimiento: c.vencimiento, totalAdeudado: m.totalAdeudado, hoy })) continue;
        if (filas.length >= TOPE_FILAS) { truncado = true; break; }
        filas.push({
          cuotaId: c.id,
          prestamoId: c.prestamo_id,
          numero: c.numero,
          ...contexto(c, m, detalles.get(c.id), hoy),
          prestatario: ficha(c.prestamos?.prestatarios),
          sucursal: c.prestamos?.sucursales?.nombre ?? null,
          etiquetas: etiquetasCuota({
            judicial,
            otraSucursal: esOtraSucursal({ rol: perfil.rol, sucursalPerfil: perfil.sucursal_id, sucursalCuota: c.prestamos?.sucursal_id }),
            totalAdeudado: m.totalAdeudado,
          }),
          vencimiento: c.vencimiento,
          saldo: m.saldo,
          mora: m.mora,
          totalAdeudado: m.totalAdeudado,
          diasAtraso: c.vencimiento < hoy && m.totalAdeudado > UMBRAL_PAGADA ? diasEntre(c.vencimiento, hoy) : 0,
          semaforo: semaforoBusqueda({ vencimiento: c.vencimiento, totalAdeudado: m.totalAdeudado, hoy }),
          verificacion: m.totalAdeudado > UMBRAL_PAGADA ? enVerificacion.get(c.prestamo_id) ?? null : null,
        });
      }
      if (pagina.length < TAMANO_PAGINA) break;
    }
  }

  filas.sort(compararCuotas);
  return { filas, truncado };
}

// Cuotas de los clientes que coinciden con la búsqueda: cualquier sucursal y estado de
// préstamo. Las de préstamos judiciales se muestran pero no son cobrables.
async function buscar(admin, perfil, busqueda, hoy) {
  let prestatarios = [...new Set(await buscarPrestatarios(admin, busqueda))];
  if (prestatarios.length === 0) return { filas: [], truncado: false };
  // Una búsqueda por nombre puede coincidir con cientos de clientes: se atienden pocos.
  const porNombre = !busqueda.dni && !busqueda.ruc;
  const clientesTruncado = porNombre && prestatarios.length > TOPE_CLIENTES_NOMBRE;
  if (clientesTruncado) prestatarios = prestatarios.sort().slice(0, TOPE_CLIENTES_NOMBRE);

  const cuotas = [];
  for (const lote of lotes(prestatarios)) {
    for (let desde = 0; ; desde += TAMANO_PAGINA) {
      const { data, error } = await admin.from("cuotas").select(SELECT_CUOTA)
        .in("prestamos.prestatario_id", lote)
        .not("prestamos.estado", "in", ESTADOS_SIN_DESEMBOLSO)
        .order("vencimiento").order("id")
        .range(desde, desde + TAMANO_PAGINA - 1);
      if (error) throw new Error(`cuotas: ${error.message}`);
      cuotas.push(...(data ?? []));
      if ((data ?? []).length < TAMANO_PAGINA) break;
    }
  }

  const idsPrestamo = [...new Set(cuotas.map((c) => c.prestamo_id))];
  const [detalles, judiciales, enVerificacion] = await Promise.all([
    saldosYMora(admin, cuotas, hoy),
    prestamosJudiciales(admin, idsPrestamo),
    pagosEnVerificacion(admin, idsPrestamo),
  ]);

  const filas = cuotas.map((c) => {
    const m = montos(c, detalles.get(c.id));
    const estadoPrestamo = c.prestamos?.estado ?? null;
    const judicial = judiciales.has(c.prestamo_id);
    const otraSucursal = esOtraSucursal({ rol: perfil.rol, sucursalPerfil: perfil.sucursal_id, sucursalCuota: c.prestamos?.sucursal_id });
    return {
      cuotaId: c.id,
      prestamoId: c.prestamo_id,
      numero: c.numero,
      ...contexto(c, m, detalles.get(c.id), hoy),
      prestatario: ficha(c.prestamos?.prestatarios),
      sucursal: c.prestamos?.sucursales?.nombre ?? null,
      vencimiento: c.vencimiento,
      saldo: m.saldo,
      mora: m.mora,
      totalAdeudado: m.totalAdeudado,
      diasAtraso: c.vencimiento < hoy && m.totalAdeudado > UMBRAL_PAGADA ? diasEntre(c.vencimiento, hoy) : 0,
      semaforo: semaforoBusqueda({ vencimiento: c.vencimiento, totalAdeudado: m.totalAdeudado, hoy }),
      verificacion: m.totalAdeudado > UMBRAL_PAGADA ? enVerificacion.get(c.prestamo_id) ?? null : null,
      estadoPrestamo,
      etiquetas: etiquetasCuota({ estadoPrestamo, judicial, otraSucursal, totalAdeudado: m.totalAdeudado }),
      cobrable: esCobrable({ estadoPrestamo, judicial, totalAdeudado: m.totalAdeudado }),
    };
  });

  const ordenadas = ordenarBusqueda(filas, TOPE_BUSQUEDA);
  return { filas: ordenadas.filas, truncado: ordenadas.truncado || clientesTruncado };
}

// Fondo para prestar por sucursal (`fondo_sucursal`). ADMIN ve todas las activas; el resto, la propia.
async function obtenerFondos(admin, perfil) {
  let consulta = admin.from("sucursales").select("id, codigo, nombre").eq("estado", "ACTIVA").order("nombre");
  if (perfil.rol !== "ADMIN") consulta = consulta.eq("id", perfil.sucursal_id);
  const { data: sucursales, error } = await consulta;
  if (error) throw new Error(`sucursales: ${error.message}`);
  const filas = await Promise.all((sucursales ?? []).map(async (s) => {
    const { data } = await admin.rpc("fondo_sucursal", { p_sucursal_id: s.id });
    return armarFondo(s, data, perfil.sucursal_id);
  }));
  return filas.filter(Boolean);
}

async function verificar(admin, ids, hoy) {
  const cuotas = [];
  for (const lote of lotes(ids)) {
    const { data, error } = await admin.from("cuotas").select("id, total_programado").in("id", lote);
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

  const params = new URL(req.url).searchParams;
  const parametro = params.get("verificar");
  let ids = null;
  if (parametro !== null) {
    ids = [...new Set(parametro.split(",").map((s) => s.trim()))];
    if (ids.length === 0 || ids.length > MAX_VERIFICAR || ids.some((id) => !UUID_RE.test(id))) {
      return errorResponse(
        `verificar requiere entre 1 y ${MAX_VERIFICAR} ids de cuota válidos`, 400, "VALIDATION_ERROR",
      );
    }
  }

  // verificar > q > fondos > listado.
  let busqueda = null;
  if (!ids && params.get("q") !== null) {
    busqueda = parseBusqueda(params.get("q"));
    if (busqueda.error) return errorResponse(busqueda.error, 400, "VALIDATION_ERROR");
    if (busqueda.vacio) return errorResponse("Escriba qué buscar", 400, "VALIDATION_ERROR");
    // Un texto de solo comodines o signos pasa el largo mínimo pero queda vacío al limpiarlo.
    if (!busqueda.dni && !busqueda.ruc && !nombreBuscable(busqueda.texto)) {
      return errorResponse("Escriba al menos 3 letras o un documento válido.", 400, "VALIDATION_ERROR");
    }
  }

  const admin = createAdminClient();
  const hoy = hoyLima();
  try {
    if (ids) return json({ hoy, cuotas: await verificar(admin, ids, hoy) });
    if (!busqueda && params.get("fondos") !== null) return json({ fondos: await obtenerFondos(admin, perfil) });
    if (busqueda) {
      const { filas, truncado } = await buscar(admin, perfil, busqueda, hoy);
      return json(truncado ? { hoy, filas, truncado: true } : { hoy, filas });
    }
    const { filas, truncado } = await listar(admin, perfil, hoy, params.get("todas") === "1");
    return json(truncado ? { hoy, filas, truncado: true } : { hoy, filas });
  } catch (e) {
    console.error("cuotas:", e?.message ?? e);
    return errorResponse("No se pudieron cargar las cuotas", 500, "INTERNAL_ERROR");
  }
});
