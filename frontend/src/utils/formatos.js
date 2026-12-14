// Formatos compartidos por las tablas y diálogos (una sola forma de mostrar fechas).

// 'YYYY-MM-DD' (o ISO con hora) -> 'dd/mm/aaaa' sin pasar por Date, para evitar desfases de zona horaria.
export function fechaCorta(iso) {
  if (!iso) return '—'
  const [a, m, d] = String(iso).slice(0, 10).split('-')
  return d && m && a ? `${d}/${m}/${a}` : String(iso)
}
