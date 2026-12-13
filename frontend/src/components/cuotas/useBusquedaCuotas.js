import { useCallback, useEffect, useRef, useState } from 'react'
import { buscarCuotas } from '../../services/cuotas.js'
import { crearSecuencia } from '../../utils/tablaCuotas.js'

const VACIO = { texto: null, filas: [], truncado: false, error: null }

// Resultados de buscar cuotas por cliente. Pide al montar y cuando cambia el
// texto; descarta respuestas viejas. Sin sondeo: recargar() vuelve a pedir.
// El resultado guarda el texto al que pertenece: con otro texto se está
// cargando y no se muestran filas del anterior.
export function useBusquedaCuotas(texto) {
  const [resultado, setResultado] = useState(VACIO)

  const secuenciaRef = useRef(null)
  const montadoRef = useRef(false)
  if (secuenciaRef.current === null) secuenciaRef.current = crearSecuencia()

  const recargar = useCallback(async () => {
    const secuencia = secuenciaRef.current
    const n = secuencia.siguiente()
    const respuesta = await buscarCuotas(texto)
    if (!montadoRef.current || !secuencia.esVigente(n)) return
    setResultado((previo) => respuesta.ok
      ? { texto, filas: respuesta.data.filas, truncado: respuesta.data.truncado === true, error: null }
      // Un fallo al recargar conserva las filas ya mostradas del mismo texto.
      : { ...(previo.texto === texto ? previo : VACIO), texto, error: respuesta.error.message })
  }, [texto])

  useEffect(() => {
    montadoRef.current = true
    recargar()
    return () => {
      montadoRef.current = false
      // Invalida la solicitud en curso.
      secuenciaRef.current.siguiente()
    }
  }, [recargar])

  const vigente = resultado.texto === texto
  return {
    filas: vigente ? resultado.filas : [],
    truncado: vigente ? resultado.truncado : false,
    cargando: !vigente,
    error: vigente ? resultado.error : null,
    recargar,
  }
}
