// Caja (x, y, ancho, alto) que contiene todos los píxeles con algo de opacidad en un
// lienzo RGBA de ancho×alto; null si no hay ninguno (no se dibujó nada).
export function limitesDelTrazo(rgba, ancho, alto) {
  let minX = ancho
  let minY = alto
  let maxX = -1
  let maxY = -1
  for (let y = 0; y < alto; y += 1) {
    for (let x = 0; x < ancho; x += 1) {
      if (rgba[(y * ancho + x) * 4 + 3] > 0) {
        if (x < minX) minX = x
        if (x > maxX) maxX = x
        if (y < minY) minY = y
        if (y > maxY) maxY = y
      }
    }
  }
  if (maxX < 0) return null
  return { x: minX, y: minY, ancho: maxX - minX + 1, alto: maxY - minY + 1 }
}
