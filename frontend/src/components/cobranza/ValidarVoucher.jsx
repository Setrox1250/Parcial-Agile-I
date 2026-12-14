import { useEffect, useState } from 'react'
import { BANCOS_ORIGEN, disponibilidadVouchers, validarVoucher } from '../../services/vouchers.js'

const TEXTO_RESULTADO = {
  valid: 'Voucher válido: el pago quedó confirmado.',
  suspicious: 'Voucher sospechoso: queda para verificación manual.',
  invalid: 'Voucher inválido: el pago fue rechazado.',
  duplicate: 'Voucher ya usado en otro pago: el pago fue rechazado.',
}

const TEXTO_MANUAL = 'Sin validación automática para este canal: verifique el abono en la banca y confirme el pago manualmente.'

// Sube la constancia de un pago Yape/transferencia pendiente y la valida con
// ValidApi. En transferencias se indica el banco de origen (BCP o Interbank
// tienen configuración propia; otro banco se confirma a mano).
// `onValidado(respuesta)` recibe { canal, resultado, accion, estado }.
export default function ValidarVoucher({ pagoId, medio, compacto = false, onValidado }) {
  const transferencia = medio === 'TRANSFERENCIA'
  const [archivo, setArchivo] = useState(null)
  const [banco, setBanco] = useState(transferencia ? 'BCP' : '')
  const [disponible, setDisponible] = useState(null)
  const [enviando, setEnviando] = useState(false)
  const [mensaje, setMensaje] = useState(null)

  useEffect(() => {
    let vigente = true
    disponibilidadVouchers().then((d) => {
      if (vigente) setDisponible(d)
    })
    return () => {
      vigente = false
    }
  }, [])

  // Si no se pudo consultar la disponibilidad, se intenta igual: el backend decide.
  const automatico = !disponible
    ? banco !== 'OTRO'
    : transferencia
      ? disponible.bancos.includes(banco)
      : disponible.yape

  async function enviar() {
    setEnviando(true)
    setMensaje(null)
    const r = await validarVoucher(pagoId, archivo, transferencia ? banco : undefined)
    setEnviando(false)
    if (!r.ok) {
      // Si ValidApi no responde, el pago sigue pendiente: se puede reintentar o confirmar a mano.
      const texto = r.error.code === 'VALIDACION_MANUAL'
        ? TEXTO_MANUAL
        : r.error.code === 'VALIDADOR_ERROR'
          ? `${r.error.message}. El pago sigue pendiente: puedes reintentar la validación o confirmar el abono a mano contra el banco.`
          : r.error.message
      setMensaje({ tipo: 'error', texto })
      return
    }
    const texto = r.data.motivo
      ? `Resultado ${r.data.resultado}, pero el pago no se actualizó (${r.data.motivo}).`
      : TEXTO_RESULTADO[r.data.resultado] ?? `Resultado: ${r.data.resultado}`
    setMensaje({ tipo: r.data.resultado === 'valid' && !r.data.motivo ? 'ok' : 'error', texto })
    onValidado?.(r.data)
  }

  return (
    <div className={compacto ? 'validar-voucher validar-voucher--compacto' : 'validar-voucher'}>
      {!compacto && (
        <p className="cargando">
          Sube la captura del voucher que envió el cliente. Se valida automáticamente (destinatario, monto,
          antigüedad y duplicados) y, si es válido, el pago se confirma y se emite el comprobante.
        </p>
      )}
      {transferencia && (
        <>
          <select
            aria-label="Banco de origen de la transferencia"
            value={banco}
            onChange={(e) => {
              setBanco(e.target.value)
              setMensaje(null)
            }}
            disabled={enviando}
          >
            {BANCOS_ORIGEN.map((b) => (
              <option key={b.valor} value={b.valor}>
                {b.texto}
              </option>
            ))}
          </select>{' '}
        </>
      )}
      {automatico ? (
        <>
          <input
            type="file"
            accept="image/png,image/jpeg,image/webp"
            aria-label="Imagen del voucher"
            onChange={(e) => setArchivo(e.target.files?.[0] ?? null)}
            disabled={enviando}
          />{' '}
          <button type="button" className="btn btn-secundario" onClick={enviar} disabled={!archivo || enviando}>
            {enviando ? 'Validando…' : 'Validar voucher'}
          </button>
        </>
      ) : (
        <span className="cargando">{TEXTO_MANUAL}</span>
      )}
      {mensaje && (
        <p className={`aviso ${mensaje.tipo === 'ok' ? 'aviso-ok' : 'aviso-error'}`}>{mensaje.texto}</p>
      )}
    </div>
  )
}
