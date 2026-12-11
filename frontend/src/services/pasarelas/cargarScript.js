const cargas = new Map()

// Carga una sola vez el script oficial de una pasarela y devuelve su global.
export function cargarScript(src, global) {
  if (window[global]) return Promise.resolve(window[global])
  if (!cargas.has(src)) {
    cargas.set(src, new Promise((resolver, rechazar) => {
      const s = document.createElement('script')
      s.src = src
      s.async = true
      s.onload = () => resolver(window[global])
      s.onerror = () => {
        cargas.delete(src)
        s.remove()
        rechazar(new Error('No se pudo cargar la pasarela de pagos. Revise la conexión.'))
      }
      document.head.appendChild(s)
    }))
  }
  return cargas.get(src)
}
