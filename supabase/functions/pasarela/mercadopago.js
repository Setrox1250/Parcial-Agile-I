// Proveedor Mercado Pago Perú (Checkout API, POST /v1/payments).
// El navegador crea el token con la llave PÚBLICA (Card Payment Brick para
// tarjeta, mp.yape() para Yape); aquí solo se usa el Access Token, que nunca
// llega al frontend. `fetchImpl` es inyectable para probar sin red.
//   https://www.mercadopago.com.pe/developers/es/docs/checkout-api-payments/integration-configuration/yape

const API = 'https://api.mercadopago.com';

// Monto mínimo por medio. Yape: S/ 2,00. La documentación de la API no declara mínimo; en
// producción Mercado Pago rechazó S/ 1,00 con «Invalid value for transaction_amount» y aceptó
// S/ 5,00. S/ 2,00 está por encima de lo que cubre la comisión (≈ S/ 1,23); si rechaza montos
// mayores, este valor debe subirse.
export const MONTO_MINIMO = { YAPE: 2 };

const MENSAJES = {
  cc_rejected_insufficient_amount: 'Saldo o línea insuficiente.',
  cc_rejected_bad_filled_security_code: 'El código de seguridad o de aprobación es incorrecto.',
  cc_rejected_bad_filled_date: 'La fecha de vencimiento es incorrecta.',
  cc_rejected_bad_filled_card_number: 'El número de tarjeta es incorrecto.',
  cc_rejected_bad_filled_other: 'Revise los datos ingresados.',
  cc_rejected_form_error: 'Revise los datos ingresados.',
  cc_rejected_call_for_authorize: 'El titular debe autorizar el pago con su entidad antes de reintentar.',
  cc_rejected_card_type_not_allowed: 'Ese medio no admite este pago.',
  cc_rejected_max_attempts: 'Se superó el número de intentos. Use otro medio.',
};

function leerDocumento(documento) {
  const tipo = String(documento?.type ?? '').trim();
  const numero = String(documento?.number ?? '').trim();
  if (!/^[A-Za-z0-9.]{1,10}$/.test(tipo) || !/^[A-Za-z0-9-]{5,20}$/.test(numero)) return undefined;
  return { type: tipo, number: numero };
}

// Mercado Pago explica el motivo en `cause[].description`; se añade al aviso para no adivinar.
function detalleCausa(data) {
  const causa = Array.isArray(data?.cause) ? data.cause.find((c) => c?.description) : null;
  return causa ? ` (${String(causa.description).slice(0, 160)})` : '';
}

async function enviar(fetchImpl, secretKey, ruta, claveIdempotencia, cuerpo) {
  const r = await fetchImpl(`${API}${ruta}`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${secretKey}`,
      'Content-Type': 'application/json',
      'X-Idempotency-Key': claveIdempotencia,
    },
    body: JSON.stringify(cuerpo),
  });
  const data = await r.json().catch(() => ({}));
  return { http: r.status, data };
}

export const mercadopago = {
  id: 'mercadopago',
  nombre: 'Mercado Pago',
  secretoEnv: 'MERCADOPAGO_ACCESS_TOKEN',
  publicaEnv: 'MERCADOPAGO_PUBLIC_KEY',
  metodos: ['TARJETA', 'YAPE'],
  montosMinimos: MONTO_MINIMO,
  tokenValido: (token) => /^[A-Za-z0-9_-]{16,80}$/.test(token),

  // Datos propios del proveedor que acompañan al token.
  leerDatos(body, metodo) {
    if (metodo === 'YAPE') return { datos: { paymentMethodId: 'yape' }, error: null };
    const paymentMethodId = String(body.paymentMethodId ?? '').trim();
    if (!/^[a-z_]{3,30}$/.test(paymentMethodId) || paymentMethodId === 'yape') {
      return { datos: null, error: 'Medio de la tarjeta inválido' };
    }
    const issuer = String(body.issuerId ?? '').trim();
    return {
      datos: {
        paymentMethodId,
        issuerId: /^\d{1,10}$/.test(issuer) ? Number(issuer) : undefined,
        documento: leerDocumento(body.documento),
      },
      error: null,
    };
  },

  // `binary_mode` obliga a una respuesta final (aprobado o rechazado).
  async cobrar({ secretKey, monto, email, tokenId, metodo, datos, descripcion, prestamoId, clave, fetchImpl = fetch }) {
    const { http, data } = await enviar(fetchImpl, secretKey, '/v1/payments', clave, {
      token: tokenId,
      transaction_amount: monto,
      installments: 1,
      payment_method_id: datos.paymentMethodId,
      issuer_id: datos.issuerId,
      description: descripcion,
      payer: { email, identification: datos.documento },
      binary_mode: true,
      external_reference: prestamoId,
      metadata: { prestamo_id: prestamoId, clave },
    });

    const creado = http >= 200 && http < 300;
    if (creado && data?.status === 'approved') {
      const id = String(data.id);
      return { ok: true, cargoId: id, referencia: metodo === 'YAPE' ? `MP-YAPE-${id}` : `MP-${id}` };
    }
    // Sin una respuesta final no se sabe si hubo cobro: no se da por rechazado.
    const incierto = http >= 500 || (creado && data?.status !== 'rejected');
    return {
      ok: false,
      incierto,
      cargoId: data?.id ? String(data.id) : null,
      mensaje: MENSAJES[data?.status_detail] ??
        (/payer\.email/.test(data?.message ?? '') ? 'Mercado Pago no aceptó el correo del pagador. Revíselo o use otro.' : null) ??
        (creado ? 'El pago fue rechazado.' : `Mercado Pago no aceptó la solicitud: ${data?.message ?? `HTTP ${http}`}${detalleCausa(data)}`),
      codigo: data?.status_detail ?? data?.error ?? null,
    };
  },

  // Reembolso total (sin `amount`).
  async reembolsar({ secretKey, cargoId, fetchImpl = fetch }) {
    const { http } = await enviar(
      fetchImpl, secretKey, `/v1/payments/${encodeURIComponent(cargoId)}/refunds`, `reembolso-${cargoId}`, {},
    );
    return { ok: http >= 200 && http < 300 };
  },
};
