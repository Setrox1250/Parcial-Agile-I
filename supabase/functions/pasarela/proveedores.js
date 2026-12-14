// Registro de pasarelas. Una pasarela está disponible cuando tiene sus dos
// llaves configuradas. PASARELA_PROVEEDORES (opcional, p. ej. "culqi" o
// "culqi,mercadopago") limita y ordena; la primera de la lista es la principal.
// "simulada" no pide llaves y por eso queda fuera del orden por defecto.
import { mercadopago } from './mercadopago.js';
import { culqi } from './culqi.js';
import { simulada } from './simulada.js';
import { CORREO_VALIDO as EMAIL } from '../_shared/correo.js';

const TODOS = { mercadopago, culqi, simulada };
const ORDEN_POR_DEFECTO = 'mercadopago,culqi';

export function proveedoresDisponibles(env) {
  const orden = (env('PASARELA_PROVEEDORES')?.trim() || ORDEN_POR_DEFECTO)
    .split(',').map((id) => id.trim().toLowerCase());
  return [...new Set(orden)]
    .map((id) => TODOS[id])
    .filter((p) => p && (!p.secretoEnv || (env(p.secretoEnv) && env(p.publicaEnv))));
}

// Valida el cuerpo de un cobro en línea contra las pasarelas disponibles.
export function parseCobro(body, disponibles) {
  const b = body && typeof body === 'object' ? body : {};
  const proveedor = disponibles.find((p) => p.id === b.proveedor);
  if (!proveedor) return { error: 'Pasarela no disponible' };
  const metodo = String(b.metodo ?? '').toUpperCase();
  if (!proveedor.metodos.includes(metodo)) return { error: `${proveedor.nombre} no admite ese medio` };

  const monto = Number(b.monto);
  if (!Number.isFinite(monto) || monto <= 0 || Math.round(monto * 100) / 100 !== monto) {
    return { error: 'Monto inválido: debe ser mayor que cero y con máximo 2 decimales' };
  }
  const minimo = proveedor.montosMinimos?.[metodo];
  if (minimo && monto < minimo) {
    const importe = `S/ ${minimo.toFixed(2).replace('.', ',')}`;
    return { error: `El monto mínimo para pagar con ${metodo === 'YAPE' ? 'Yape' : 'este medio'} por ${proveedor.nombre} es ${importe}. Para un monto menor use efectivo o transferencia.` };
  }
  if (typeof b.prestamoId !== 'string' || !/^[0-9a-f-]{36}$/i.test(b.prestamoId)) {
    return { error: 'prestamoId inválido' };
  }
  if (typeof b.tokenId !== 'string' || !proveedor.tokenValido(b.tokenId)) {
    return { error: 'Token de pago inválido' };
  }
  const email = String(b.email ?? '').trim();
  if (!EMAIL.test(email) || email.length > 120) return { error: 'Correo del pagador inválido' };
  const clave = String(b.idempotencyKey ?? '').trim();
  if (clave.length < 8 || clave.length > 80) return { error: 'idempotencyKey requerida (8 a 80 caracteres)' };

  const { datos, error } = proveedor.leerDatos(b, metodo);
  if (error) return { error };
  return {
    proveedor, metodo, datos, prestamoId: b.prestamoId, monto, tokenId: b.tokenId,
    email, idempotencyKey: clave, error: null,
  };
}
