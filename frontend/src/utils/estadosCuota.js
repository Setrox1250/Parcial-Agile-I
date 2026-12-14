// Estado de una cuota del cronograma (PAGADA, VENCIDA, PARCIAL, PENDIENTE…): un solo texto y
// un solo color en todas las tablas. Las pagadas van en negro, como en la tabla de Inicio.
const ESTADOS = {
  PAGADA: { texto: 'Pagada', clave: 'negro' },
  VENCIDA: { texto: 'Vencida', clave: 'rojo' },
  PARCIAL: { texto: 'Abono parcial', clave: 'parcial' },
  PENDIENTE: { texto: 'Pendiente', clave: 'normal' },
}

export function estadoCuota(estado) {
  return Object.hasOwn(ESTADOS, estado)
    ? ESTADOS[estado]
    : { texto: estado ? String(estado) : '—', clave: 'normal' }
}
