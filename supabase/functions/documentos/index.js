// Documentos imprimibles para el cliente.
//
//   GET /documentos/comprobante/<pagoId>  -> comprobante interno del pago
//                                            (R001-N), inmutable (RN-33).
//   GET /documentos/contrato/<prestamoId> -> datos del contrato de préstamo a
//                                            30 días, para imprimir y firmar.
//
// La sucursal se valida contra la sesión (RN-30). El comprobante existe solo
// cuando el pago fue imputado (efectivo/pasarela al registrar; Yape y
// transferencia al verificarlos).
import { handleCors } from "../_shared/cors.js";
import { json, errorResponse } from "../_shared/response.js";
import { requireAuth, requireRole, assertSucursalPropia } from "../_shared/auth.js";
import { createAdminClient } from "../_shared/supabase.js";
import { generarCronograma, TEA, TASA_MORA_DIARIA, PLAZO_DIAS } from "../_shared/cronograma.js";

const ROLES = ["ADMIN", "SUPERVISOR_FINANCIERO"];
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const SELECT_FICHA =
  "tipo, personas_naturales(dni, nombres, apellido_paterno, apellido_materno), empresas(ruc, razon_social)";

function identidad(f) {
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

async function comprobante(admin, perfil, pagoId) {
  const { data: comp, error } = await admin
    .from("comprobantes")
    .select("id, serie, numero, emitido_en, datos, pagos!inner(estado, medio, referencia, prestamos!inner(sucursal_id, sucursales(nombre)))")
    .eq("pago_id", pagoId)
    .maybeSingle();
  if (error) return errorResponse("No se pudo leer el comprobante", 500, "INTERNAL_ERROR");
  if (!comp) {
    return errorResponse("El pago aún no tiene comprobante (puede estar pendiente de verificación)", 404, "COMPROBANTE_INEXISTENTE");
  }
  const errorSucursal = assertSucursalPropia(perfil, comp.pagos?.prestamos?.sucursal_id);
  if (errorSucursal) return errorSucursal;
  return json({
    comprobante: {
      id: comp.id,
      serie: comp.serie,
      numero: Number(comp.numero),
      codigo: `${comp.serie}-${String(comp.numero).padStart(8, "0")}`,
      emitidoEn: comp.emitido_en,
      sucursal: comp.pagos?.prestamos?.sucursales?.nombre ?? null,
      estadoPago: comp.pagos?.estado ?? null,
      datos: comp.datos,
    },
  });
}

async function contrato(admin, perfil, prestamoId) {
  const { data: p, error } = await admin
    .from("prestamos")
    .select(`id, prestatario_id, sucursal_id, principal, estado, fecha_originacion, desembolsado_en, tea, prestatarios!inner(${SELECT_FICHA}), sucursales(nombre)`)
    .eq("id", prestamoId)
    .maybeSingle();
  if (error) return errorResponse("No se pudo leer el préstamo", 500, "INTERNAL_ERROR");
  if (!p) return errorResponse("Préstamo no encontrado", 404, "PRESTAMO_INEXISTENTE");
  const errorSucursal = assertSucursalPropia(perfil, p.sucursal_id);
  if (errorSucursal) return errorSucursal;
  if (!["PENDIENTE_DESEMBOLSO", "ACTIVO", "PAGADO"].includes(p.estado)) {
    return errorResponse("El préstamo no admite contrato en su estado actual", 409, "ESTADO_NO_VALIDO", { estado: p.estado });
  }

  const { data: cuotas, error: errorCuotas } = await admin
    .from("cuotas")
    .select("numero, vencimiento, capital_programado, interes_programado, total_programado")
    .eq("prestamo_id", prestamoId)
    .order("numero");
  if (errorCuotas) return errorResponse("No se pudo leer el cronograma", 500, "INTERNAL_ERROR");

  let cronograma = (cuotas ?? []).map((c) => ({
    numero: c.numero,
    vencimiento: c.vencimiento,
    capital: Number(c.capital_programado),
    interes: Number(c.interes_programado),
    total: Number(c.total_programado),
  }));
  if (cronograma.length === 0) {
    cronograma = generarCronograma(Number(p.principal), 1, p.fecha_originacion);
  }

  // Si el prestatario es una empresa, el contrato lo firma su representante.
  let representante = null;
  if (p.prestatarios?.tipo === "EMPRESA") {
    const { data: reps, error: errorRep } = await admin
      .from("representantes_empresa")
      .select("rol, autorizacion_comprobada, prestatarios:persona_id(personas_naturales(dni, nombres, apellido_paterno, apellido_materno))")
      .eq("empresa_id", p.prestatario_id)
      .order("autorizacion_comprobada", { ascending: false });
    if (errorRep) return errorResponse("No se pudo leer el representante", 500, "INTERNAL_ERROR");
    const r = (reps ?? [])[0];
    const pn = r?.prestatarios?.personas_naturales;
    if (pn) {
      representante = {
        rol: r.rol,
        documento: pn.dni,
        nombre: `${pn.nombres} ${pn.apellido_paterno} ${pn.apellido_materno}`.trim(),
      };
    }
  }

  const fila = cronograma[0];
  return json({
    contrato: {
      prestamoId: p.id,
      estado: p.estado,
      sucursal: p.sucursales?.nombre ?? null,
      fechaOriginacion: p.fecha_originacion,
      fechaDesembolso: p.desembolsado_en,
      prestatario: identidad(p.prestatarios),
      representante,
      principal: Number(p.principal),
      interes: fila.interes,
      totalAPagar: fila.total,
      vencimiento: fila.vencimiento,
      plazoDias: PLAZO_DIAS,
      tea: Number(p.tea ?? TEA),
      tasaMoraDiaria: TASA_MORA_DIARIA,
      cronograma,
    },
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

  const partes = new URL(req.url).pathname.split("/").filter(Boolean);
  const i = partes.indexOf("documentos");
  const [tipo, id] = i >= 0 ? partes.slice(i + 1) : [];
  if (!["comprobante", "contrato"].includes(tipo) || !id || !UUID.test(id)) {
    return errorResponse("Ruta inválida: use /documentos/comprobante/<pagoId> o /documentos/contrato/<prestamoId>", 400, "VALIDATION_ERROR");
  }

  const admin = createAdminClient();
  return tipo === "comprobante" ? comprobante(admin, perfil, id) : contrato(admin, perfil, id);
});
