import { useCallback, useEffect, useRef, useState } from 'react'
import { listarCuotas, verificarCuotas } from '../../services/cuotas.js'
import { crearSecuencia, fusionarCuotas } from '../../utils/tablaCuotas.js'

const REFRESCO_MS = 30_000
const MAX_VERIFICAR = 50

function enGrupos(ids, tamano) {
  const grupos = []
  for (let i = 0; i < ids.length; i += tamano) grupos.push(ids.slice(i, i + tamano))
  return grupos
}

// Carga la tabla de cuotas y la mantiene al día: al montar, cada 30 s y al
// volver a la pestaña. Las filas que ya no llegan del servidor se verifican
// antes de pintarlas de negro (solo si el servidor confirma el pago).
// todas: incluye las cuotas de otras sucursales. Cambiarlo exige montar el hook de nuevo (key).
export function useCuotasEnVivo({ todas = false } = {}) {
  const [tabla, setTabla] = useState({ filas: [], hoy: null, truncado: false })
  const [cargando, setCargando] = useState(true)
  const [error, setError] = useState(null)

  const filasRef = useRef([])
  const secuenciaRef = useRef(null)
  const montadoRef = useRef(false)
  if (secuenciaRef.current === null) secuenciaRef.current = crearSecuencia()

  const recargar = useCallback(async () => {
    const secuencia = secuenciaRef.current
    const n = secuencia.siguiente()
    const actuales = filasRef.current

    // Descarta esta recarga (sin tocar filas) y deja el error a la vista.
    const fallar = (mensaje) => {
      if (!montadoRef.current || !secuencia.esVigente(n)) return
      setError(mensaje)
      setCargando(false)
    }

    const lista = await listarCuotas({ todas })
    if (!lista.ok) {
      fallar(lista.error.message)
      return
    }
    const recibidas = lista.data.filas
    const recibidasIds = new Set(recibidas.map((f) => f.cuotaId))

    const ausentes = actuales
      .filter((f) => f.semaforo !== 'NEGRO' && !recibidasIds.has(f.cuotaId))
      .map((f) => f.cuotaId)

    const pagadasIds = new Set()
    if (ausentes.length > 0) {
      const respuestas = await Promise.all(
        enGrupos(ausentes, MAX_VERIFICAR).map((grupo) => verificarCuotas(grupo)),
      )
      const fallida = respuestas.find((r) => !r.ok)
      if (fallida) {
        fallar(fallida.error.message)
        return
      }
      for (const r of respuestas) {
        for (const c of r.data.cuotas) if (c.pagada === true) pagadasIds.add(c.cuotaId)
      }
    }

    if (!montadoRef.current || !secuencia.esVigente(n)) return
    const filas = fusionarCuotas(actuales, recibidas, pagadasIds)
    filasRef.current = filas
    setTabla({ filas, hoy: lista.data.hoy ?? null, truncado: lista.data.truncado === true })
    setError(null)
    setCargando(false)
  }, [todas])

  useEffect(() => {
    montadoRef.current = true
    recargar()

    const intervalo = setInterval(() => {
      if (!document.hidden) recargar()
    }, REFRESCO_MS)
    const alVolver = () => {
      if (!document.hidden) recargar()
    }
    document.addEventListener('visibilitychange', alVolver)

    return () => {
      montadoRef.current = false
      clearInterval(intervalo)
      document.removeEventListener('visibilitychange', alVolver)
    }
  }, [recargar])

  return { filas: tabla.filas, hoy: tabla.hoy, truncado: tabla.truncado, cargando, error, recargar }
}
