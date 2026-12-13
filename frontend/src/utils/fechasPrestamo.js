// La fecha de corte coincide con la del servidor, incluso fuera de Perú.
export function hoyLima(instante = new Date()) {
  return new Intl.DateTimeFormat('sv-SE', { timeZone: 'America/Lima' }).format(instante)
}

export function fechasDemo(hoy) {
  function hace(dias) {
    const fecha = new Date(hoy + 'T00:00:00Z')
    fecha.setUTCDate(fecha.getUTCDate() - dias)
    return fecha.toISOString().slice(0, 10)
  }
  return [
    { texto: 'Préstamo de hoy', fecha: hoy },
    { texto: 'Vence mañana', fecha: hace(29) },
    { texto: 'Vence hoy', fecha: hace(30) },
    { texto: '1 día de mora', fecha: hace(31) },
    // Una cuota de 30 días y más de un año completo de mora, incluso en bisiesto.
    { texto: 'Judicial', fecha: hace(400) },
  ]
}
