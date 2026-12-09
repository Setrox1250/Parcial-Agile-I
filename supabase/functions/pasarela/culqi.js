// Cliente mínimo de Culqi (https://docs.culqi.com). Sin dependencias; `fetchImpl`
// es inyectable para probar sin red. El token de tarjeta (source_id) lo crea el
// navegador con la llave PÚBLICA (Culqi Checkout); aquí solo se usa la llave
// SECRETA (sk_*) para crear el cargo, nunca llega al frontend.
//
// Verificar contra el sandbox de Culqi antes de pasar a producción: los nombres
// de campos siguen la documentación pública de la API v2 (cargos y reembolsos).

const API = 'https://api.culqi.com/v2';
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export const aCentimos = (monto) => Math.round(Number(monto) * 100);

export function parseCobroPasarela(body) {
  const b = body && typeof body === 'object' ? body : {};
  const monto = Number(b.monto);
  if (!Number.isFinite(monto) || monto <= 0 || Math.round(monto * 100) / 100 !== monto) {
    return { error: 'Monto inválido: debe ser mayor que cero y con máximo 2 decimales' };
  }
  if (typeof b.prestamoId !== 'string' || !/^[0-9a-f-]{36}$/i.test(b.prestamoId)) {
    return { error: 'prestamoId inválido' };
  }
  if (typeof b.tokenId !== 'string' || !/^(tkn|ord|chr)_[A-Za-z0-9_]+$/.test(b.tokenId)) {
    return { error: 'Token de pago inválido' };
  }
  const email = String(b.email ?? '').trim();
  if (!EMAIL.test(email) || email.length > 120) return { error: 'Correo del pagador inválido' };
  const clave = String(b.idempotencyKey ?? '').trim();
  if (clave.length < 8 || clave.length > 80) return { error: 'idempotencyKey requerida (8 a 80 caracteres)' };
  return { prestamoId: b.prestamoId, monto, tokenId: b.tokenId, email, idempotencyKey: clave, error: null };
}

async function llamar(fetchImpl, secretKey, ruta, cuerpo) {
  const r = await fetchImpl(`${API}${ruta}`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${secretKey}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(cuerpo),
  });
  const data = await r.json().catch(() => ({}));
  return { http: r.status, data };
}

// Crea el cargo. Éxito = objeto `charge` con resultado `venta_exitosa`.
export async function crearCargo({ secretKey, monto, email, tokenId, descripcion, metadata, fetchImpl = fetch }) {
  const { http, data } = await llamar(fetchImpl, secretKey, '/charges', {
    amount: aCentimos(monto),
    currency_code: 'PEN',
    email,
    source_id: tokenId,
    description: descripcion,
    metadata,
  });
  const exito = http >= 200 && http < 300 && data?.object === 'charge' && data?.outcome?.type === 'venta_exitosa';
  return {
    ok: exito,
    cargoId: exito ? data.id : null,
    // Mensaje apto para mostrar al cajero (Culqi trae `user_message`).
    mensaje: exito ? null : (data?.user_message ?? data?.merchant_message ?? 'El cargo fue rechazado'),
    codigo: exito ? null : (data?.code ?? data?.decline_code ?? null),
    http,
  };
}

// Devuelve el dinero si el cargo se cobró pero no pudo registrarse en el sistema.
export async function reembolsar({ secretKey, cargoId, monto, fetchImpl = fetch }) {
  const { http, data } = await llamar(fetchImpl, secretKey, '/refunds', {
    amount: aCentimos(monto),
    charge_id: cargoId,
    reason: 'solicitud_comprador',
  });
  return { ok: http >= 200 && http < 300 && data?.object === 'refund', http };
}
