// Envío del comprobante interno al correo del cliente (API HTTPS de Brevo:
// las Edge Functions no pueden usar los puertos SMTP 25/587). El contenido se
// arma aquí desde el comprobante guardado; el navegador solo manda la dirección.
import { CORREO_VALIDO } from "../_shared/correo.js";

const MARCA = "Préstamos Castillo";
const LEYENDA = "Documento interno de constancia de pago; no sustituye a un comprobante electrónico de SUNAT.";

export const codigoComprobante = (serie, numero) => `${serie}-${String(numero).padStart(8, "0")}`;

// --- Importe en letras -------------------------------------------------------

const UNIDADES = ["", "UNO", "DOS", "TRES", "CUATRO", "CINCO", "SEIS", "SIETE", "OCHO", "NUEVE",
  "DIEZ", "ONCE", "DOCE", "TRECE", "CATORCE", "QUINCE", "DIECISÉIS", "DIECISIETE", "DIECIOCHO", "DIECINUEVE",
  "VEINTE", "VEINTIUNO", "VEINTIDÓS", "VEINTITRÉS", "VEINTICUATRO", "VEINTICINCO", "VEINTISÉIS", "VEINTISIETE", "VEINTIOCHO", "VEINTINUEVE"];
const DECENAS = ["", "", "", "TREINTA", "CUARENTA", "CINCUENTA", "SESENTA", "SETENTA", "OCHENTA", "NOVENTA"];
const CENTENAS = ["", "CIENTO", "DOSCIENTOS", "TRESCIENTOS", "CUATROCIENTOS", "QUINIENTOS", "SEISCIENTOS", "SETECIENTOS", "OCHOCIENTOS", "NOVECIENTOS"];

function hastaMil(n) {
  if (n === 100) return "CIEN";
  const resto = n % 100;
  const bajo = resto < 30
    ? UNIDADES[resto]
    : [DECENAS[Math.floor(resto / 10)], UNIDADES[resto % 10]].filter(Boolean).join(" Y ");
  return [CENTENAS[Math.floor(n / 100)], bajo].filter(Boolean).join(" ");
}

// "UNO" se apocopa delante de MIL y MILLONES.
const apocopar = (texto) => texto.replace(/VEINTIUNO$/, "VEINTIÚN").replace(/UNO$/, "UN");

function enLetras(n) {
  if (n === 0) return "CERO";
  const millones = Math.floor(n / 1e6);
  const miles = Math.floor((n % 1e6) / 1000);
  const partes = [];
  if (millones) partes.push(millones === 1 ? "UN MILLÓN" : `${apocopar(enLetras(millones))} MILLONES`);
  if (miles) partes.push(miles === 1 ? "MIL" : `${apocopar(hastaMil(miles))} MIL`);
  if (n % 1000) partes.push(hastaMil(n % 1000));
  return partes.join(" ");
}

export function montoEnLetras(monto) {
  const centimos = Math.round(Number(monto) * 100);
  if (!Number.isFinite(centimos) || centimos < 0 || centimos >= 1e11) return null;
  return `${enLetras(Math.floor(centimos / 100))} CON ${String(centimos % 100).padStart(2, "0")}/100 SOLES`;
}

// --- Contenido del correo ----------------------------------------------------

const soles = (v) => `S/ ${Number(v ?? 0).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const fecha = (texto) => String(texto ?? "").replace(/^(\d{4})-(\d{2})-(\d{2})/, "$3/$2/$1") || "—";
const ENTIDADES = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };
const escapar = (v) => String(v ?? "—").replace(/[&<>"']/g, (c) => ENTIDADES[c]);

function nombreMedio(medio, referencia) {
  if (medio !== "PASARELA") return { EFECTIVO: "Efectivo", YAPE: "Yape", TRANSFERENCIA: "Transferencia" }[medio] ?? medio ?? "—";
  const r = referencia ?? "";
  if (r.startsWith("MP-YAPE-")) return "Yape (Mercado Pago)";
  if (r.startsWith("MP-")) return "Tarjeta (Mercado Pago)";
  if (r.startsWith("chr_")) return "Tarjeta (Culqi)";
  if (r.startsWith("SIM-")) return "Tarjeta (simulado)";
  return "Pago en línea";
}

export function componerCorreo(comp) {
  const d = comp.datos ?? {};
  const saldo = d.saldo_pendiente ?? {};
  const desglose = d.desglose ?? {};
  const emitido = comp.emitidoEn
    ? new Date(comp.emitidoEn).toLocaleString("es-PE", { dateStyle: "short", timeStyle: "short", timeZone: "America/Lima" })
    : "—";

  const secciones = [
    ["Datos de la operación", [
      ["Fecha y hora del pago", fecha(d.fecha_pago)],
      ["Medio de pago", nombreMedio(d.medio, d.referencia)],
      d.referencia && ["N.° de operación / referencia", d.referencia],
      ["Sucursal", comp.sucursal],
      comp.atendidoPor && ["Atendido por", comp.atendidoPor],
    ]],
    ["Cliente", [
      [d.prestatario?.tipo === "EMPRESA" ? "Razón social" : "Nombre", d.prestatario?.nombre],
      [d.prestatario?.tipo === "EMPRESA" ? "RUC" : "DNI", d.prestatario?.documento],
    ]],
    ["Aplicación del pago", [
      ...(d.cuotas ?? []).map((c) => [
        `Cuota ${c.cuota} (vence ${fecha(c.vencimiento)})`,
        `mora ${soles(c.mora)} · interés ${soles(c.interes)} · capital ${soles(c.capital)}`,
      ]),
      ["Total mora", soles(desglose.mora)],
      ["Total interés", soles(desglose.interes)],
      ["Total capital", soles(desglose.capital)],
      Number(d.ajuste_redondeo) > 0 && ["Ajuste por redondeo (a favor del cliente)", soles(d.ajuste_redondeo)],
    ]],
    ["Saldo después de este pago", [
      ["Cuotas pendientes", soles(saldo.cuotas)],
      ["Mora pendiente", soles(saldo.mora)],
      ["Saldo total", soles(saldo.total)],
    ]],
  ].map(([titulo, filas]) => [titulo, filas.filter(Boolean)]);

  const letras = montoEnLetras(d.monto ?? 0);
  const asunto = `Comprobante de pago ${comp.codigo} - ${soles(d.monto)} - ${MARCA}`;

  const html = `<!doctype html><html lang="es"><body style="margin:0;padding:16px;background:#f3f5f8;font-family:Arial,Helvetica,sans-serif;color:#111">
<div style="max-width:600px;margin:0 auto;background:#fff;border:1px solid #d3dae4;border-radius:8px;padding:24px">
<p style="margin:0;font-size:14px;color:#4b5563">${MARCA}</p>
<h1 style="margin:4px 0 0;font-size:20px">Comprobante de pago N.° ${escapar(comp.codigo)}</h1>
<p style="margin:4px 0 16px;font-size:13px;color:#4b5563">Emitido: ${escapar(emitido)}</p>
<div style="border:1px solid #d3dae4;border-radius:8px;padding:12px;text-align:center">
<p style="margin:0;font-size:13px;color:#4b5563">Importe pagado</p>
<p style="margin:4px 0;font-size:28px;font-weight:bold">${soles(d.monto)}</p>
<p style="margin:0;font-size:12px">Son: ${escapar(letras)}</p></div>
${secciones.map(([titulo, filas]) => `<h2 style="font-size:14px;margin:18px 0 4px">${titulo}</h2>
<table style="width:100%;border-collapse:collapse;font-size:13px">${filas.map(([k, v]) => `<tr>
<td style="border-bottom:1px solid #e5e9f0;padding:5px 0;color:#4b5563">${escapar(k)}</td>
<td style="border-bottom:1px solid #e5e9f0;padding:5px 0;text-align:right">${escapar(v)}</td></tr>`).join("")}</table>`).join("\n")}
<p style="margin:20px 0 0;font-size:12px;color:#4b5563;text-align:center">${LEYENDA}</p>
</div></body></html>`;

  const texto = [
    `${MARCA} - Comprobante de pago N.° ${comp.codigo}`,
    `Emitido: ${emitido}`,
    `Importe pagado: ${soles(d.monto)} (Son: ${letras})`,
    ...secciones.flatMap(([titulo, filas]) => ["", titulo.toUpperCase(), ...filas.map(([k, v]) => `${k}: ${v ?? "—"}`)]),
    "",
    LEYENDA,
  ].join("\n");

  return { asunto, html, texto };
}

// --- Proveedor ---------------------------------------------------------------

export function leerConfig(env) {
  const llave = env("BREVO_API_KEY")?.trim();
  const remitente = env("CORREO_REMITENTE")?.trim();
  if (!llave || !remitente) return null;
  return { llave, remitente, nombre: env("CORREO_REMITENTE_NOMBRE")?.trim() || MARCA };
}

export async function enviarConBrevo({ para, nombre, asunto, html, texto }, config, pedir = fetch) {
  let respuesta;
  try {
    respuesta = await pedir("https://api.brevo.com/v3/smtp/email", {
      method: "POST",
      headers: { "api-key": config.llave, "content-type": "application/json", accept: "application/json" },
      body: JSON.stringify({
        sender: { email: config.remitente, name: config.nombre },
        to: [nombre ? { email: para, name: nombre } : { email: para }],
        subject: asunto,
        htmlContent: html,
        textContent: texto,
      }),
      signal: AbortSignal.timeout(15000),
    });
  } catch {
    return { ok: false, codigo: "CORREO_SIN_RESPUESTA", mensaje: "El servicio de correo no respondió. Inténtalo de nuevo en unos minutos." };
  }
  const cuerpo = await respuesta.json().catch(() => ({}));
  if (respuesta.ok) return { ok: true, id: cuerpo.messageId ?? null };
  const detalle = String(cuerpo.message ?? `HTTP ${respuesta.status}`);
  if (respuesta.status === 401) {
    return { ok: false, codigo: "CORREO_LLAVE_RECHAZADA", mensaje: `Brevo rechazó la llave configurada: ${detalle}` };
  }
  return { ok: false, codigo: "CORREO_RECHAZADO", mensaje: `Brevo no aceptó el envío: ${detalle}` };
}

// --- Caso de uso -------------------------------------------------------------

const fallo = (status, code, message, extra = {}) => ({ status, body: { error: { code, message, ...extra } } });

// El comprobante llega ya autorizado (rol y sucursal) desde index.js.
export async function procesarEnvio({ correo, comprobante }, { config, guardarCorreo, enviar, auditar }) {
  const destino = String(correo ?? "").trim().toLowerCase();
  if (destino.length > 254 || !CORREO_VALIDO.test(destino)) {
    return fallo(400, "CORREO_INVALIDO", "Escribe un correo válido, por ejemplo cliente@gmail.com.");
  }
  if (comprobante.estadoPago === "REVERSADO") {
    return fallo(409, "PAGO_REVERSADO", "Este pago fue reversado: su comprobante no se puede enviar.");
  }

  try {
    await guardarCorreo(destino);
  } catch {
    return fallo(500, "INTERNAL_ERROR", "No se pudo guardar el correo del cliente.");
  }

  if (!config) {
    await auditar("RECHAZADO", { motivo: "CORREO_NO_CONFIGURADO" });
    return fallo(
      503,
      "CORREO_NO_CONFIGURADO",
      "El envío por correo aún no está configurado (faltan BREVO_API_KEY y CORREO_REMITENTE). El correo del cliente quedó guardado.",
      { correoGuardado: true },
    );
  }

  const r = await enviar({ para: destino, nombre: comprobante.datos?.prestatario?.nombre ?? null, ...componerCorreo(comprobante) });
  if (!r.ok) {
    await auditar("ERROR", { motivo: r.codigo });
    return fallo(502, r.codigo, r.mensaje, { correoGuardado: true });
  }
  await auditar("EXITOSO", { mensaje_id: r.id });
  return { status: 200, body: { enviado: true, correo: destino, correoGuardado: true } };
}
