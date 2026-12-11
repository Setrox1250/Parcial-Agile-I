const DIRECTOS = { EFECTIVO: 'Efectivo', YAPE: 'Yape', TRANSFERENCIA: 'Transferencia' }

// Nombre del medio de un pago. En PASARELA la referencia identifica al proveedor:
// MP-YAPE-<id> y MP-<id> (Mercado Pago), chr_… (Culqi), SIM-… (demostración).
export function nombreMedio(medio, referencia) {
  if (medio !== 'PASARELA') return DIRECTOS[medio] ?? medio ?? '—'
  const r = referencia ?? ''
  if (r.startsWith('MP-YAPE-')) return 'Yape (Mercado Pago)'
  if (r.startsWith('MP-')) return 'Tarjeta (Mercado Pago)'
  if (r.startsWith('chr_')) return 'Tarjeta (Culqi)'
  if (r.startsWith('SIM-')) return 'Tarjeta (simulado)'
  return 'Pago en línea'
}
