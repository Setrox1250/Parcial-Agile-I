// Fusión de listas de pagos de la bandeja de cobranza, sin side effects.

// Une varias listas de pagos (filas con `id` y `registrado_en`), quita los
// repetidos por id, ordena por fecha de registro descendente y recorta al límite.
// El orden es estable ante empates: manda la primera lista en que aparece el pago.
export function fusionarPagos(listas, limite) {
  const vistos = new Set();
  const unidos = [];
  for (const lista of listas) {
    for (const pago of lista ?? []) {
      if (vistos.has(pago.id)) continue;
      vistos.add(pago.id);
      unidos.push(pago);
    }
  }
  const tiempo = (p) => {
    const t = Date.parse(p.registrado_en);
    return Number.isNaN(t) ? 0 : t;
  };
  return unidos
    .map((pago, orden) => ({ pago, orden }))
    .sort((a, b) => tiempo(b.pago) - tiempo(a.pago) || a.orden - b.orden)
    .slice(0, limite)
    .map(({ pago }) => pago);
}
