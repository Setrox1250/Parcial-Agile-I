// Documentos imprimibles para el cliente.
//
//   GET /documentos/comprobante/<pagoId>  -> comprobante interno del pago
//                                            (R001-N), inmutable (RN-33).
//   POST /documentos/comprobante/<pagoId>/correo {correo}
//                                         -> guarda el correo del cliente y le
//                                            envía el comprobante (correo.js).
//   GET /documentos/contrato/<prestamoId> -> datos del contrato de préstamo a
//                                            30 días, para imprimir y firmar.
//
// RN-30 (ajustada por el profesor, dic-2026): un préstamo de otra sucursal se
// puede cobrar, así que el comprobante lo ve ADMIN, quien registró el pago o
// gente de la sucursal del préstamo o de la del registrante (../_shared/
// permisos_pago.js, la misma regla del detalle del pago). El contrato sigue
// limitado a la sucursal del préstamo. El comprobante existe solo
// cuando el pago fue imputado (efectivo/pasarela al registrar; Yape y
// transferencia al verificarlos).
import { handleCors } from "../_shared/cors.js";
import { json, errorResponse } from "../_shared/response.js";
import { requireAuth, requireRole, assertSucursalPropia } from "../_shared/auth.js";
import { puedeVerPago, sucursalDelRegistrante } from "../_shared/permisos_pago.js";
import { createAdminClient } from "../_shared/supabase.js";
import { generarCronograma, TEA, TASA_MORA_DIARIA, PLAZO_DIAS } from "../_shared/cronograma.js";
import { auditar, obtenerCorrelacion } from "../_shared/auditoria.js";
import { codigoComprobante, enviarConBrevo, leerConfig, montoEnLetras, procesarEnvio } from "./correo.js";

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

// Comprobante guardado, ya validada la sucursal. Lo que se añade a `datos`
// (quién atendió) se consulta al leer: el comprobante emitido no se modifica.
async function cargarComprobante(admin, perfil, pagoId) {
  const { data: comp, error } = await admin
    .from("comprobantes")
    .select("id, serie, numero, emitido_en, datos, pagos!inner(estado, registra, prestamos!inner(sucursal_id, prestatario_id, sucursales(nombre)))")
    .eq("pago_id", pagoId)
    .maybeSingle();
  if (error) return { error: errorResponse("No se pudo leer el comprobante", 500, "INTERNAL_ERROR") };
  if (!comp) {
    return { error: errorResponse("El pago aún no tiene comprobante (puede estar pendiente de verificación)", 404, "COMPROBANTE_INEXISTENTE") };
  }
  const registrante = await sucursalDelRegistrante(admin, comp.pagos?.registra);
  if (registrante.error) return { error: errorResponse("No se pudo leer el comprobante", 500, "INTERNAL_ERROR") };
  if (!puedeVerPago(perfil, {
    sucursalPrestamo: comp.pagos?.prestamos?.sucursal_id ?? null,
    sucursalRegistrante: registrante.sucursal,
    registra: comp.pagos?.registra ?? null,
  })) {
    return { error: errorResponse("Operación no permitida fuera de su sucursal", 403, "FORBIDDEN_BRANCH") };
  }

  let atendidoPor = null;
  if (UUID.test(comp.datos?.registrado_por ?? "")) {
    const { data } = await admin.from("perfiles").select("nombre_visible").eq("auth_user_id", comp.datos.registrado_por).maybeSingle();
    atendidoPor = data?.nombre_visible ?? null;
  }

  return {
    prestatarioId: comp.pagos?.prestamos?.prestatario_id,
    comprobante: {
      id: comp.id,
      serie: comp.serie,
      numero: Number(comp.numero),
      codigo: codigoComprobante(comp.serie, comp.numero),
      emitidoEn: comp.emitido_en,
      sucursal: comp.pagos?.prestamos?.sucursales?.nombre ?? null,
      estadoPago: comp.pagos?.estado ?? null,
      montoEnLetras: montoEnLetras(comp.datos?.monto),
      atendidoPor,
      datos: comp.datos,
    },
  };
}

async function comprobante(admin, perfil, pagoId) {
  const { comprobante: comp, prestatarioId, error } = await cargarComprobante(admin, perfil, pagoId);
  if (error) return error;
  // Sin la tabla de contacto (migración pendiente) el comprobante se sigue
  // mostrando; solo se omite el envío por correo.
  const { data: contacto, error: errorContacto } = await admin
    .from("prestatarios_contacto").select("correo").eq("prestatario_id", prestatarioId).maybeSingle();
  const envioCorreo = errorContacto
    ? null
    : { correo: contacto?.correo ?? null, configurado: Boolean(leerConfig((n) => Deno.env.get(n))) };
  return json({ comprobante: { ...comp, envioCorreo } });
}

async function enviarPorCorreo(req, admin, perfil, pagoId) {
  const { comprobante: comp, prestatarioId, error } = await cargarComprobante(admin, perfil, pagoId);
  if (error) return error;
  const body = await req.json().catch(() => null);
  const config = leerConfig((n) => Deno.env.get(n));
  const correlacion = obtenerCorrelacion(req);

  const r = await procesarEnvio({ correo: body?.correo, comprobante: comp }, {
    config,
    guardarCorreo: async (correo) => {
      const { error: errorGuardar } = await admin.from("prestatarios_contacto").upsert({
        prestatario_id: prestatarioId,
        correo,
        actualizado_por: perfil.auth_user_id,
        actualizado_en: new Date().toISOString(),
      });
      if (errorGuardar) {
        console.error("correo_no_guardado", { correlacion, error: errorGuardar.message });
        throw new Error("CORREO_NO_GUARDADO");
      }
    },
    enviar: (mensaje) => enviarConBrevo(mensaje, config),
    // RN-34: la traza no lleva la dirección ni datos del cliente.
    auditar: (resultado, metadatos) => auditar(admin, {
      perfil, correlacion, entidad: "envio_comprobante", entidadId: comp.id, resultado,
      metadatos: { pago_id: pagoId, ...metadatos },
    }),
  });
  return json(r.body, r.status);
}

async function contrato(admin, perfil, prestamoId) {
  const { data: p, error } = await admin
    .from("prestamos")
    .select(`id, prestatario_id, sucursal_id, principal, estado, fecha_originacion, desembolsado_en, tea, representante_persona_id, representante_evidencia, firma_prestatario, prestatarios!inner(${SELECT_FICHA}), sucursales(nombre)`)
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

  // El representante se toma de la evidencia congelada al originar el préstamo
  // (RUC 20). No se infiere de la ficha actual de la empresa: los préstamos
  // históricos sin evidencia por préstamo se quedan sin atribución.
  const evidencia = p.representante_evidencia;
  const representante = evidencia
    ? {
        rol: evidencia.rol ?? null,
        documento: evidencia.dni ?? null,
        nombre: evidencia.nombre ?? null,
        fuente: evidencia.fuente ?? null,
        evidenciaReferencia: evidencia.evidencia_referencia ?? null,
      }
    : null;

  // Totales de todo el cronograma (una o varias cuotas).
  const centavos = (valor) => Math.round(valor * 100);
  const interesTotal = cronograma.reduce((suma, c) => suma + centavos(c.interes), 0) / 100;
  const totalAPagar = cronograma.reduce((suma, c) => suma + centavos(c.total), 0) / 100;
  const ultima = cronograma[cronograma.length - 1];
  return json({
    contrato: {
      prestamoId: p.id,
      estado: p.estado,
      sucursal: p.sucursales?.nombre ?? null,
      fechaOriginacion: p.fecha_originacion,
      fechaDesembolso: p.desembolsado_en,
      prestatario: identidad(p.prestatarios),
      representante,
      firmaPrestatario: p.firma_prestatario ?? null,
      principal: Number(p.principal),
      interes: interesTotal,
      totalAPagar,
      vencimiento: ultima.vencimiento,
      cuotas: cronograma.length,
      plazoDias: PLAZO_DIAS * cronograma.length,
      tea: Number(p.tea ?? TEA),
      tasaMoraDiaria: TASA_MORA_DIARIA,
      cronograma,
    },
  });
}

Deno.serve(async (req) => {
  const preflight = handleCors(req);
  if (preflight) return preflight;
  if (req.method !== "GET" && req.method !== "POST") return errorResponse("Use GET o POST", 405, "METHOD_NOT_ALLOWED");

  const { perfil, error } = await requireAuth(req);
  if (error) return error;
  const errorRol = requireRole(perfil, ROLES);
  if (errorRol) return errorRol;

  const partes = new URL(req.url).pathname.split("/").filter(Boolean);
  const i = partes.indexOf("documentos");
  const [tipo, id, accion] = i >= 0 ? partes.slice(i + 1) : [];
  if (!["comprobante", "contrato"].includes(tipo) || !id || !UUID.test(id)) {
    return errorResponse("Ruta inválida: use /documentos/comprobante/<pagoId> o /documentos/contrato/<prestamoId>", 400, "VALIDATION_ERROR");
  }

  const admin = createAdminClient();
  if (req.method === "POST") {
    if (tipo !== "comprobante" || accion !== "correo") {
      return errorResponse("Use POST /documentos/comprobante/<pagoId>/correo", 405, "METHOD_NOT_ALLOWED");
    }
    return enviarPorCorreo(req, admin, perfil, id);
  }
  return tipo === "comprobante" ? comprobante(admin, perfil, id) : contrato(admin, perfil, id);
});
