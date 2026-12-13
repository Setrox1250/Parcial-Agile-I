// Procesa el resultado de una orden de Flow: la usa tanto la notificación de Flow
// (flow-confirmacion) como la consulta periódica del cajero (pasarela GET ?orden=).
// Es idempotente: el pago se registra con la clave `flow-<flowOrder>` y una orden
// ya cerrada no se vuelve a procesar.
import { auditar } from "./auditoria.js";
import { consultarEstado } from "./flow.js";

const CERRADAS = new Set(["PAGADA", "RECHAZADA", "ANULADA", "PAGADA_SIN_REGISTRO"]);

export const SELECT_ORDEN =
  "id, prestamo_id, sucursal_id, monto, estado, flow_token, flow_order, url_pago, " +
  "pago_id, monto_pagado, medio_pago, motivo, registra, creado_en, actualizado_en";

export function formatearOrden(o) {
  if (!o) return null;
  return {
    id: o.id,
    prestamoId: o.prestamo_id,
    monto: Number(o.monto),
    estado: o.estado,
    urlPago: o.url_pago,
    flowOrder: o.flow_order,
    pagoId: o.pago_id,
    montoPagado: o.monto_pagado === null ? null : Number(o.monto_pagado),
    medioPago: o.medio_pago,
    motivo: o.motivo,
    creadoEn: o.creado_en,
    actualizadoEn: o.actualizado_en,
  };
}

async function actualizar(admin, id, cambios) {
  const { data } = await admin
    .from("ordenes_pasarela")
    .update({ ...cambios, actualizado_en: new Date().toISOString() })
    .eq("id", id)
    .select(SELECT_ORDEN)
    .single();
  return data;
}

// Consulta Flow por el token y aplica el resultado a la orden.
export async function sincronizarOrden(admin, config, orden, { correlacion, fetchImpl } = {}) {
  if (!orden || CERRADAS.has(orden.estado) || !orden.flow_token) return orden;

  const estado = await consultarEstado({ config, token: orden.flow_token, fetchImpl });
  if (!estado.ok) return orden;
  if (estado.commerceOrder && estado.commerceOrder !== orden.id) {
    // El token no corresponde a esta orden: no se toca nada.
    return orden;
  }

  if (estado.estado === "RECHAZADA" || estado.estado === "ANULADA") {
    return await actualizar(admin, orden.id, { estado: estado.estado, flow_order: estado.flowOrder ?? orden.flow_order }) ?? orden;
  }
  if (estado.estado !== "PAGADA") return orden;

  const monto = estado.montoPagado ?? estado.monto;
  const flowOrder = estado.flowOrder ?? orden.flow_order;
  const { data, error } = await admin.rpc("registrar_pago", {
    p_prestamo_id: orden.prestamo_id,
    p_monto: monto,
    p_medio: "PASARELA",
    p_referencia: `FLOW-${flowOrder}`,
    p_registra: orden.registra,
    p_idempotency_key: `flow-${flowOrder}`,
  });

  if (error || !data?.ok) {
    // Flow cobró pero el sistema no pudo registrar (p. ej. el monto ya no cabe en
    // la deuda): queda para conciliación manual con el número de orden de Flow.
    const motivo = error?.message ?? data?.motivo ?? "NO_REGISTRADO";
    const cerrada = await actualizar(admin, orden.id, {
      estado: "PAGADA_SIN_REGISTRO",
      flow_order: flowOrder,
      monto_pagado: monto,
      medio_pago: estado.medio,
      motivo,
    });
    await auditar(admin, {
      perfil: null, correlacion, accion: "CREAR", entidad: "pagos", entidadId: orden.prestamo_id,
      resultado: "FALLIDO",
      metadatos: { medio: "PASARELA", proveedor: "FLOW", flow_order: flowOrder, motivo },
    });
    return cerrada ?? orden;
  }

  const cerrada = await actualizar(admin, orden.id, {
    estado: "PAGADA",
    flow_order: flowOrder,
    pago_id: data.pago_id,
    monto_pagado: monto,
    medio_pago: estado.medio,
    motivo: monto === Number(orden.monto) ? null : "MONTO_DISTINTO_AL_COBRO",
  });
  if (!data.idempotente) {
    await auditar(admin, {
      perfil: null, correlacion, accion: "CREAR", entidad: "pagos", entidadId: data.pago_id,
      metadatos: { medio: "PASARELA", proveedor: "FLOW", flow_order: flowOrder, medio_flow: estado.medio },
    });
  }
  return cerrada ?? orden;
}
