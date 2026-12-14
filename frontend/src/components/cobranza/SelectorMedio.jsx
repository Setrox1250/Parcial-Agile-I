// Medio de pago como botones con icono (en vez de una lista desplegable).
// Cada opción es un radio nativo: se maneja con teclado y lector de pantalla.
//   opciones: [{ valor, titulo, detalle?, icono }]   icono: efectivo | yape | tarjeta | transferencia | qr
const ICONOS = {
  efectivo: (
    <>
      <rect x="2.5" y="6" width="19" height="12" rx="2" />
      <circle cx="12" cy="12" r="2.6" />
      <path d="M6 9.5v.01M18 14.5v.01" />
    </>
  ),
  yape: (
    <>
      <rect x="7" y="2.5" width="10" height="19" rx="2.2" />
      <path d="M10.5 18.5h3" />
      <path d="M10 8.5l2 3 2-3M12 11.5v3" />
    </>
  ),
  tarjeta: (
    <>
      <rect x="2.5" y="5" width="19" height="14" rx="2" />
      <path d="M2.5 9.5h19M6 15h4" />
    </>
  ),
  transferencia: (
    <>
      <path d="M3 10l9-6 9 6" />
      <path d="M5 10v8M9.5 10v8M14.5 10v8M19 10v8M3 20h18" />
    </>
  ),
  qr: (
    <>
      <rect x="3.5" y="3.5" width="7" height="7" rx="1" />
      <rect x="13.5" y="3.5" width="7" height="7" rx="1" />
      <rect x="3.5" y="13.5" width="7" height="7" rx="1" />
      <path d="M14 14h2.5v2.5H14zM18.5 14v.01M14 19v.01M17 18.5h3.5V21" />
    </>
  ),
}

function Icono({ nombre }) {
  return (
    <svg
      className="selector-medio-icono"
      viewBox="0 0 24 24"
      width="28"
      height="28"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.6"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      {ICONOS[nombre] ?? ICONOS.tarjeta}
    </svg>
  )
}

export default function SelectorMedio({ opciones, valor, onChange, disabled = false }) {
  return (
    <fieldset className="selector-medio" disabled={disabled}>
      <legend>Medio de pago</legend>
      <div className="selector-medio-lista">
        {opciones.map((o) => (
          <label key={o.valor} className={`selector-medio-opcion${o.valor === valor ? ' selector-medio-opcion--activa' : ''}`}>
            <input
              type="radio"
              name="medio-de-pago"
              value={o.valor}
              checked={o.valor === valor}
              onChange={() => onChange(o.valor)}
            />
            <Icono nombre={o.icono} />
            <span className="selector-medio-titulo">{o.titulo}</span>
            {o.detalle && <small className="selector-medio-detalle">{o.detalle}</small>}
          </label>
        ))}
      </div>
    </fieldset>
  )
}
