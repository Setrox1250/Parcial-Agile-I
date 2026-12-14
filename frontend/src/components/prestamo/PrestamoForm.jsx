import { useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import CampoTexto from '../ui/CampoTexto.jsx'
import Boton from '../ui/Boton.jsx'
import Alerta from '../ui/Alerta.jsx'
import Dialogo from '../ui/Dialogo.jsx'
import VistaCronograma from './VistaCronograma.jsx'
import FirmaModal from '../firma/FirmaModal.jsx'
import { previewCronograma, originarPrestamo } from '../../services/prestamos.js'
import { solicitarReposicion } from '../../services/reposicion.js'
import { consultarElegibilidad } from '../../services/elegibilidad.js'
import { supabase } from '../../services/supabase.js'
import { useAuth } from '../../context/AuthContext.jsx'
import { fechasDemo, hoyLima } from '../../utils/fechasPrestamo.js'
import { soles } from '../../utils/dinero.js'
import { fechaCorta } from '../../utils/formatos.js'
import './prestamo.css'

// Cuotas de 30 días cada una; el servidor valida el mismo rango.
const MAX_CUOTAS = 60

const PASOS = [
  { titulo: 'Condiciones', descripcion: 'Monto, número de cuotas y fecha' },
  { titulo: 'Cronograma', descripcion: 'Revisar y confirmar' },
]

// Formulario de originación (HU-05 5.4) en dos pasos: condiciones y
// confirmación del cronograma, con retorno al paso anterior y un único botón
// de confirmación. Monto PEN, número de cuotas (cada una a 30 días), fecha de originación y TEA 30 % fija.
// ADMIN elige sucursal (RN-30).
export default function PrestamoForm({ prestatarioId, documento, onOrigenExitoso }) {
  const { usuario } = useAuth()
  const navegar = useNavigate()
  const esAdmin = usuario?.rol === 'ADMIN'
  const permiteFechaAnterior = usuario?.originacion_modo_demo === true

  const [clave, setClave] = useState(() => crypto.randomUUID())
  const [claveReposicion, setClaveReposicion] = useState(() => crypto.randomUUID())
  const [solicitando, setSolicitando] = useState(false)
  const [metodo, setMetodo] = useState(esAdmin ? 'TRANSFERENCIA' : 'EFECTIVO')
  const [referencia, setReferencia] = useState('')
  const [paso, setPaso] = useState('datos')
  const [monto, setMonto] = useState('')
  const [cuotas, setCuotas] = useState('1')
  const hoy = hoyLima()
  const casos = permiteFechaAnterior ? fechasDemo(hoy) : []
  const [fecha, setFecha] = useState(hoy)
  const [sucursalId, setSucursalId] = useState('')
  const [sucursales, setSucursales] = useState([])
  const [errores, setErrores] = useState({})
  const [preview, setPreview] = useState(null)
  const [cargandoPreview, setCargandoPreview] = useState(false)
  const [cargandoConfirmacion, setCargandoConfirmacion] = useState(false)
  const [dialogo, setDialogo] = useState(null)
  const [datosRepresentacion, setDatosRepresentacion] = useState(null)
  const [representanteId, setRepresentanteId] = useState('')
  const [errorRepresentacion, setErrorRepresentacion] = useState('')
  const [firmaPrestatario, setFirmaPrestatario] = useState(null)
  const [firmando, setFirmando] = useState(false)

  useEffect(() => {
    let vigente = true
    consultarElegibilidad(prestatarioId).then((res) => {
      if (!vigente) return
      if (!res.ok) { setErrorRepresentacion('No se pudieron consultar los representantes.'); return }
      setDatosRepresentacion(res.data)
      if (res.data.representantes?.length === 1) setRepresentanteId(res.data.representantes[0].persona_id)
    })
    return () => { vigente = false }
  }, [prestatarioId])

  // Catálogo de sedes ACTIVAS solo para ADMIN (patrón Usuarios.jsx).
  useEffect(() => {
    if (!esAdmin) return
    let cancelado = false
    supabase
      .from('sucursales')
      .select('id, codigo, nombre')
      .eq('estado', 'ACTIVA')
      .order('nombre')
      .then(({ data }) => {
        if (!cancelado && data) setSucursales(data)
      })
    return () => {
      cancelado = true
    }
  }, [esAdmin])

  function invalidarPreview() {
    setPreview(null)
  }

  function cambiarFecha(valor) {
    setFecha(valor)
    setErrores((previos) => ({ ...previos, fecha: undefined, preview: undefined }))
    invalidarPreview()
  }

  function validarCliente() {
    const nuevos = {}
    const montoNum = Number(monto)
    if (!monto || !Number.isFinite(montoNum) || montoNum <= 0) {
      nuevos.monto = 'El monto debe ser mayor a cero (sin mínimo comercial).'
    } else if (Math.round(montoNum * 100) / 100 !== montoNum) {
      nuevos.monto = 'El monto admite como máximo 2 decimales.'
    } else if (montoNum > 10000) {
      nuevos.monto = 'El monto no puede exceder S/ 10000.00 (cupo global).'
    }

    const cuotasNum = Number(cuotas)
    if (!Number.isInteger(cuotasNum) || cuotasNum < 1 || cuotasNum > MAX_CUOTAS) {
      nuevos.cuotas = `El número de cuotas debe ser un entero de 1 a ${MAX_CUOTAS}.`
    }

    if (!fecha) {
      nuevos.fecha = 'Ingrese la fecha de originación.'
    } else if (!/^\d{4}-\d{2}-\d{2}$/.test(fecha) || fecha < '2000-01-01') {
      nuevos.fecha = 'Elige una fecha válida a partir del 01/01/2000.'
    } else if (!permiteFechaAnterior && fecha < hoy) {
      nuevos.fecha = 'La fecha de originación no puede ser anterior a hoy.'
    } else if (fecha > hoy) {
      nuevos.fecha = 'La fecha de originación no puede ser futura.'
    }

    if (esAdmin && !sucursalId) {
      nuevos.sucursal = 'Seleccione la sucursal de origen del préstamo.'
    }
    if (!datosRepresentacion) nuevos.representante = errorRepresentacion || 'Esperando la consulta del prestatario.'
    else if (datosRepresentacion.tipo === 'EMPRESA' && !representanteId) {
      nuevos.representante = permiteFechaAnterior
        ? 'Seleccione un representante acreditado con DNI validado.'
        : 'Seleccione un representante acreditado y con DNI revisado hoy.'
    }

    setErrores(nuevos)
    return Object.keys(nuevos).length === 0
  }

  async function manejarPreview(evento) {
    evento.preventDefault()
    if (!validarCliente()) return

    setCargandoPreview(true)
    const respuesta = await previewCronograma({
      monto: Number(monto),
      cuotas: Number(cuotas),
      fechaOriginacion: fecha,
    })
    setCargandoPreview(false)
    if (!respuesta.ok) {
      setErrores({ preview: respuesta.error.message })
      return
    }
    setErrores({})
    setPreview(respuesta.data)
    setPaso('cronograma')
  }

  async function manejarConfirmacion() {
    if (cargandoConfirmacion || (metodo === 'TRANSFERENCIA' && !referencia.trim())) return
    setCargandoConfirmacion(true)
    try {
      const respuesta = await originarPrestamo({
        prestatarioId,
        representanteId: representanteId || undefined,
        monto: Number(monto),
        cuotas: Number(cuotas),
        fechaOriginacion: fecha,
        sucursalId: esAdmin ? sucursalId : undefined,
        metodo,
        referencia: metodo === 'TRANSFERENCIA' ? referencia.trim() : undefined,
        idempotencyKey: clave,
        firmaPrestatario: firmaPrestatario ?? undefined,
      })
      if (!respuesta.ok) {
        // Sin saldo para entregar efectivo: el asesor puede pedir reposición al administrador.
        if (respuesta.error.code === 'CAJA_SALDO_INSUFICIENTE') {
          setDialogo({
            tipo: 'confirmacion',
            accion: 'reposicion',
            titulo: 'Caja sin saldo suficiente',
            mensaje: `${respuesta.error.message} Puedes solicitar una reposición al administrador, que repone hasta el monto con el que abriste la caja, o entregar por transferencia.`,
          })
          return
        }
        setDialogo({
          tipo: 'advertencia',
          titulo: 'No se pudo originar el préstamo',
          mensaje: respuesta.error.message,
        })
        return
      }
      const prestamo = respuesta.data?.prestamo
      const n = preview.cuotas.length
      const vence = n === 1
        ? `La cuota vence el ${fechaCorta(preview.cuotas[0].vencimiento)}.`
        : `Son ${n} cuotas; la primera vence el ${fechaCorta(preview.cuotas[0].vencimiento)} y la última el ${fechaCorta(preview.cuotas[n - 1].vencimiento)}.`
      setDialogo({
        tipo: 'informacion',
        titulo: respuesta.data.idempotente ? 'Operación ya registrada' : 'Préstamo registrado',
        textoAceptar: 'Registrar otro préstamo',
        // Siguientes pasos: imprimir el contrato o ver las cuotas del cliente en Resumen.
        accionesExtra: [
          { texto: 'Imprimir contrato', onClick: () => navegar(`/contratos/${prestamo.id}`) },
          ...(documento ? [{ texto: 'Ver cuotas del cliente', onClick: () => navegar(`/inicio?q=${encodeURIComponent(documento)}`) }] : []),
        ],
        mensaje: respuesta.data.idempotente
          ? 'El préstamo ya tenía un desembolso registrado. No se duplicó la entrega.'
          : `Se activó el préstamo de ${soles(prestamo.principal)} y se registró la entrega ${metodo === 'EFECTIVO' ? 'en efectivo' : 'por transferencia'}. ${vence}${respuesta.data.firmaPrestatarioGuardada === false ? ' No se pudo guardar la firma del prestatario: el contrato saldrá con la línea en blanco.' : ''}`,
      })
      onOrigenExitoso?.()
    } catch (error) {
      setDialogo({
        tipo: 'advertencia',
        titulo: 'No se pudo originar el préstamo',
        mensaje: error?.message ?? 'Ocurrió un error inesperado. Intente nuevamente.',
      })
    } finally {
      setCargandoConfirmacion(false)
    }
  }

  async function pedirReposicion() {
    setSolicitando(true)
    const respuesta = await solicitarReposicion(claveReposicion)
    setSolicitando(false)
    if (respuesta.ok) {
      window.dispatchEvent(new Event('reposiciones-actualizadas'))
      setDialogo({
        tipo: 'advertencia',
        titulo: 'Reposición solicitada',
        mensaje: 'El administrador recibió el aviso. Cuando recibas el efectivo en Reposiciones, vuelve a confirmar este préstamo; el registro no se duplica.',
      })
      return
    }
    setDialogo({ tipo: 'advertencia', titulo: 'No se pudo solicitar la reposición', mensaje: respuesta.error.message })
  }

  function reiniciar() {
    setDialogo(null)
    setClave(crypto.randomUUID())
    setClaveReposicion(crypto.randomUUID())
    setReferencia('')
    setFirmaPrestatario(null)
    setMonto('')
    setFecha(hoyLima())
    setPreview(null)
    setErrores({})
    setPaso('datos')
  }

  const bloqueado = cargandoPreview || cargandoConfirmacion

  return (
    <div className="prestamo-form">
      <ol className="flujo-credito" aria-label="Progreso de la originación">
        {PASOS.map((p, i) => {
          const actual = (paso === 'datos' && i === 0) || (paso === 'cronograma' && i === 1)
          const hecho = paso === 'cronograma' && i === 0
          const estado = hecho ? 'completado' : actual ? 'actual' : 'pendiente'
          return (
            <li className={`flujo-credito-paso flujo-credito-paso--${estado}`} key={p.titulo}>
              <span className="flujo-credito-indice" aria-hidden="true">{hecho ? '✓' : i + 1}</span>
              <span><strong>{p.titulo}</strong><small>{p.descripcion}</small></span>
            </li>
          )
        })}
      </ol>

      {paso === 'datos' && (
        <form className="prestamo-form-paso" onSubmit={manejarPreview} noValidate>
          <CampoTexto
            id="monto"
            etiqueta="Monto solicitado (PEN)"
            type="number"
            inputMode="decimal"
            step="0.01"
            min="0.01"
            max="10000"
            placeholder="0.00"
            value={monto}
            onChange={(e) => {
              setMonto(e.target.value)
              invalidarPreview()
            }}
            disabled={bloqueado}
            error={errores.monto}
            hint="Principal > 0 sin mínimo comercial; máximo S/ 10000.00 (cupo global)."
          />

          <CampoTexto
            id="cuotas"
            etiqueta="Número de cuotas"
            type="number"
            inputMode="numeric"
            min="1"
            max={MAX_CUOTAS}
            step="1"
            value={cuotas}
            onChange={(e) => {
              setCuotas(e.target.value)
              invalidarPreview()
            }}
            disabled={bloqueado}
            error={errores.cuotas}
            hint={Number(cuotas) === 1
              ? 'Se paga todo en una sola cuota a los 30 días. Admite de 1 a 60 cuotas.'
              : Number.isInteger(Number(cuotas)) && Number(cuotas) > 1
                ? `${cuotas} cuotas constantes, una cada 30 días (${Number(cuotas) * 30} días en total); el interés se calcula sobre el saldo (TEA 30 %).`
                : 'Cada cuota vence 30 días después de la anterior (de 1 a 60 cuotas).'}
          />

          <CampoTexto
            id="fecha"
            etiqueta="Fecha de originación"
            type="date"
            min={permiteFechaAnterior ? '2000-01-01' : hoy}
            max={hoy}
            value={fecha}
            onChange={(e) => cambiarFecha(e.target.value)}
            disabled={bloqueado}
            error={errores.fecha}
            hint={permiteFechaAnterior
              ? 'Elige hoy o una fecha anterior. La primera cuota vence 30 días después.'
              : 'Debe ser la fecha de hoy. La primera cuota vence 30 días después.'}
          />

          {permiteFechaAnterior && (
            <div className="campo">
              <span className="campo-fijo-etiqueta">Fechas de prueba</span>
              <div className="prestamo-acciones" role="group" aria-label="Fechas de prueba">
                {casos.map((caso) => (
                  <Boton key={caso.texto} type="button" disabled={bloqueado}
                    variante={fecha === caso.fecha ? 'primario' : 'secundario'}
                    aria-pressed={fecha === caso.fecha}
                    onClick={() => cambiarFecha(caso.fecha)}>
                    {caso.texto}
                  </Boton>
                ))}
              </div>
              <small className="campo-mensaje">
                {fecha === casos.find((caso) => caso.texto === 'Judicial')?.fecha
                  ? 'Al confirmar, busca al cliente en Resumen para ver la etiqueta Judicial. Se abre un expediente extrajudicial por más de un año de mora.'
                  : 'Al confirmar el préstamo se registra la entrega y se actualiza la cartera.'}
              </small>
            </div>
          )}

          {esAdmin && (
            <div className={`campo${errores.sucursal ? ' campo--error' : ''}`}>
              <label htmlFor="sucursal">Sucursal de origen</label>
              <select
                id="sucursal"
                value={sucursalId}
                onChange={(e) => {
                  setSucursalId(e.target.value)
                  invalidarPreview()
                }}
                disabled={bloqueado}
              >
                <option value="">Seleccione una sucursal…</option>
                {sucursales.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.nombre} ({s.codigo})
                  </option>
                ))}
              </select>
              {errores.sucursal && (
                <small className="campo-mensaje campo-mensaje--error">{errores.sucursal}</small>
              )}
            </div>
          )}

          {datosRepresentacion?.tipo === 'EMPRESA' && <div className="campo">
            <label htmlFor="representante">Representante que realiza el préstamo</label>
            <select id="representante" value={representanteId} onChange={(e) => setRepresentanteId(e.target.value)} disabled={bloqueado}>
              <option value="">Seleccione un representante…</option>
              {(datosRepresentacion.representantes ?? []).map((r) => <option key={r.persona_id} value={r.persona_id}>{r.nombre} · DNI {r.dni}</option>)}
            </select>
            <small>La deuda corresponde al prestatario; se registra quién actúa en esta operación.</small>
          </div>}
          {(errores.representante || errorRepresentacion) && <Alerta tipo="error">{errores.representante || errorRepresentacion}</Alerta>}

          <div className="prestamo-tea">
            <span>Tasa de interés anual (TEA)</span>
            <strong>30.00 % — fija e inmutable</strong>
          </div>

          {errores.preview && <Alerta tipo="error">{errores.preview}</Alerta>}

          <div className="prestamo-acciones">
            <Boton type="submit" cargando={cargandoPreview}>
              {cargandoPreview ? 'Calculando…' : 'Ver cronograma'}
            </Boton>
          </div>
        </form>
      )}

      {paso === 'cronograma' && preview && (
        <VistaCronograma
          metodo={metodo}
          onMetodo={setMetodo}
          referencia={referencia}
          onReferencia={setReferencia}
          permiteEfectivo={!esAdmin}
          cuotas={preview.cuotas}
          totalAPagar={preview.totalAPagar}
          onConfirmar={manejarConfirmacion}
          onVolver={() => setPaso('datos')}
          cargandoConfirmacion={cargandoConfirmacion}
          firmaPrestatario={firmaPrestatario}
          onFirmar={() => setFirmando(true)}
          onQuitarFirma={() => setFirmaPrestatario(null)}
        />
      )}

      {firmando && (
        <FirmaModal
          titulo="Firma del prestatario"
          eyebrow="NUEVO CRÉDITO"
          textoGuardar="Usar esta firma"
          onGuardar={(png) => { setFirmaPrestatario(png); setFirmando(false) }}
          onCerrar={() => setFirmando(false)}
        />
      )}

      {dialogo && (
        <Dialogo
          tipo={dialogo.tipo}
          titulo={dialogo.titulo}
          mensaje={dialogo.mensaje}
          textoAceptar={dialogo.accion === 'reposicion' ? 'Solicitar reposición' : dialogo.textoAceptar}
          accionesExtra={dialogo.accionesExtra}
          textoCancelar={dialogo.accion === 'reposicion' ? 'Cerrar' : undefined}
          ocupado={solicitando}
          onAceptar={dialogo.accion === 'reposicion' ? pedirReposicion : dialogo.tipo === 'informacion' ? reiniciar : () => setDialogo(null)}
          onCancelar={dialogo.tipo === 'informacion' ? reiniciar : () => setDialogo(null)}
        />
      )}
    </div>
  )
}
