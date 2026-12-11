// Proveedor Culqi (https://docs.culqi.com), de respaldo. El token de tarjeta
// (source_id) lo crea el navegador con la llave PÚBLICA (Culqi Checkout); aquí
// solo se usa la llave SECRETA (sk_*). `fetchImpl` es inyectable para pruebas.
//
// Verificar contra el sandbox de Culqi antes de usarlo: los nombres de campos
// siguen la documentación pública de la API v2 (cargos y reembolsos).

const API = 'https://api.culqi.com/v2';

export const aCentimos = (monto) => Math.round(Number(monto) * 100);

async function llamar(fetchImpl, secretKey, ruta, cuerpo) {
  const r = await fetchImpl(`${API}${ruta}`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${secretKey}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(cuerpo),
  });
  const data = await r.json().catch(() => ({}));
  return { http: r.status, data };
}

export const culqi = {
  id: 'culqi',
  nombre: 'Culqi',
  secretoEnv: 'CULQI_SECRET_KEY',
  publicaEnv: 'CULQI_PUBLIC_KEY',
  metodos: ['TARJETA'],
  tokenValido: (token) => /^(tkn|ord|chr)_[A-Za-z0-9_]+$/.test(token),
  leerDatos: () => ({ datos: {}, error: null }),

  // Éxito = objeto `charge` con resultado `venta_exitosa`.
  async cobrar({ secretKey, monto, email, tokenId, descripcion, prestamoId, clave, fetchImpl = fetch }) {
    const { http, data } = await llamar(fetchImpl, secretKey, '/charges', {
      amount: aCentimos(monto),
      currency_code: 'PEN',
      email,
      source_id: tokenId,
      description: descripcion,
      metadata: { prestamo_id: prestamoId, clave },
    });
    const exito = http >= 200 && http < 300 && data?.object === 'charge' && data?.outcome?.type === 'venta_exitosa';
    if (exito) return { ok: true, cargoId: data.id, referencia: data.id };
    return {
      ok: false,
      incierto: http >= 500,
      cargoId: null,
      // Mensaje apto para mostrar al cajero (Culqi trae `user_message`).
      mensaje: data?.user_message ?? data?.merchant_message ?? 'El cargo fue rechazado',
      codigo: data?.code ?? data?.decline_code ?? null,
    };
  },

  // Devuelve el dinero si el cargo se cobró pero no pudo registrarse.
  async reembolsar({ secretKey, cargoId, monto, fetchImpl = fetch }) {
    const { http, data } = await llamar(fetchImpl, secretKey, '/refunds', {
      amount: aCentimos(monto),
      charge_id: cargoId,
      reason: 'solicitud_comprador',
    });
    return { ok: http >= 200 && http < 300 && data?.object === 'refund' };
  },
};
