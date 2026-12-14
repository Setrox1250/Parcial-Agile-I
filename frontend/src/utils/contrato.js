import { soles } from './dinero.js'

// Imagen de la firma sobre su línea (x, y), dentro de 70×20 mm y conservando la proporción.
function ponerFirma(pdf, firma, x, y) {
  if (!firma) return
  const { width, height } = pdf.getImageProperties(firma)
  const escala = Math.min(70 / width, 20 / height)
  pdf.addImage(firma, 'PNG', x, y - 1 - height * escala, width * escala, height * escala)
}

// Borrador generado a partir de datos persistidos; no equivale a contrato firmado.
// firma / firmaPrestatario: PNG en data URL del negocio y del prestatario (o null: la línea queda en blanco).
export async function descargarContrato(prestamo, cliente, firma = null, firmaPrestatario = null) {
  const [{ jsPDF }, { default: autoTable }] = await Promise.all([
    import('jspdf'),
    import('jspdf-autotable'),
  ])
  const pdf = new jsPDF()
  const identidad = cliente.identidad ?? {}
  const nombre = identidad.nombreCompleto ?? identidad.razonSocial ?? 'No disponible'
  const documento = identidad.dni ? `DNI ${identidad.dni}` : `RUC ${identidad.ruc ?? 'No disponible'}`
  const cuotas = prestamo.cuotas ?? []

  pdf.setFontSize(16)
  pdf.text('Borrador de contrato de préstamo', 14, 18)
  pdf.setFontSize(10)
  pdf.text('Borrador sujeto a revisión; no acredita firma ni aceptación.', 14, 25)
  autoTable(pdf, {
    startY: 30,
    theme: 'plain',
    body: [
      ['Cliente', nombre],
      ['Documento', documento],
      ...(prestamo.representante ? [['Representante registrado', `${prestamo.representante.nombre} · DNI ${prestamo.representante.dni}`]] : []),
      ['Préstamo', prestamo.id],
      ['Sucursal', prestamo.sucursal ?? 'No disponible'],
      ['Fecha de préstamo', prestamo.fechaOriginacion ?? 'No disponible'],
      ['Monto', soles(prestamo.principal)],
      ['Plazo', Number(prestamo.plazoMeses) > 1 ? `${prestamo.plazoMeses} cuotas de 30 días` : '30 días (una cuota)'],
      ['Tasa efectiva anual', `${(Number(prestamo.tea) * 100).toFixed(2)} %`],
      ['Estado', prestamo.estado],
      ['Total programado', soles(cuotas.reduce((suma, c) => suma + Number(c.totalProgramado), 0))],
    ],
  })
  autoTable(pdf, {
    startY: pdf.lastAutoTable.finalY + 5,
    head: [['N.º', 'Vencimiento', 'Capital', 'Interés', 'Total']],
    body: cuotas.map((c) => [c.numero, c.vencimiento, soles(c.capitalProgramado), soles(c.interesProgramado), soles(c.totalProgramado)]),
  })
  let y = pdf.lastAutoTable.finalY + 10
  if (y > 225) { pdf.addPage(); y = 20 }
  pdf.setFontSize(10)
  const texto = pdf.splitTextToSize('El prestatario se comprometería a pagar el monto y los intereses según el cronograma indicado. La tasa efectiva anual pactada permanece fija; el adelanto de cuotas no elimina los intereses programados.', 180)
  pdf.text(texto, 14, y)
  y += texto.length * 5 + 18
  if (y > 255) { pdf.addPage(); y = 25 }
  ponerFirma(pdf, firma, 115, y)
  ponerFirma(pdf, firmaPrestatario, 14, y)
  pdf.text('_____________________________', 14, y)
  pdf.text('_____________________________', 115, y)
  pdf.text('Firma del prestatario o representante', 14, y + 6)
  pdf.text('LA EMPRESA PRESTAMISTA - firma y sello', 115, y + 6)
  pdf.text(`Sucursal ${prestamo.sucursal ?? '—'}`, 115, y + 12)
  pdf.text('Entidad y facultades: pendientes de completar y validar.', 14, y + 16)
  pdf.save(`prestamo-${prestamo.id}.pdf`)
}
