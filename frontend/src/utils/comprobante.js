// Nombre con el que se guarda el comprobante en PDF: el navegador propone el
// título de la página al elegir "Guardar como PDF".
export function nombreArchivoComprobante(comp) {
  const { monto, prestatario } = comp.datos ?? {}
  const limpiar = (texto) => String(texto ?? '').replace(/[\\/:*?"<>|]+/g, ' ').replace(/\s+/g, ' ').trim()
  return [
    comp.codigo,
    limpiar(prestatario?.nombre),
    prestatario?.documento && `${prestatario.tipo === 'EMPRESA' ? 'RUC' : 'DNI'} ${prestatario.documento}`,
    monto != null && `${Number(monto).toFixed(2)} soles`,
    comp.emitidoEn && new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Lima' }).format(new Date(comp.emitidoEn)),
  ].filter(Boolean).join(' - ')
}

// Las fechas del comprobante vienen como 'AAAA-MM-DD[ HH:MM]' en hora de Lima.
export function fechaPeru(texto) {
  return texto ? String(texto).replace(/^(\d{4})-(\d{2})-(\d{2})/, '$3/$2/$1') : '—'
}

export function totalCuota({ mora = 0, interes = 0, capital = 0 }) {
  return Math.round((Number(mora) + Number(interes) + Number(capital)) * 100) / 100
}
