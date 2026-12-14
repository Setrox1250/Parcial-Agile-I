// Validación pura del cuerpo de la función `configuracion` (sin I/O, testeable).

const PNG_DATA_URL = /^data:image\/png;base64,[A-Za-z0-9+/=]+$/;
export const MAX_FIRMA = 300000; // mismo tope que el CHECK de configuracion_firma

// La firma viaja como PNG en data URL (lo que entrega canvas.toDataURL).
export function parseFirma(valor) {
  if (typeof valor !== 'string' || valor.length > MAX_FIRMA || !PNG_DATA_URL.test(valor)) {
    return { firma: null, error: 'La firma debe ser una imagen PNG de hasta 300 KB.' };
  }
  return { firma: valor, error: null };
}

// Modo demo: el valor debe ser un booleano real, no un texto ni un número.
export function parseModo(cuerpo) {
  if (!cuerpo || typeof cuerpo !== 'object' || typeof cuerpo.demo !== 'boolean') {
    return { demo: null, error: 'Indique demo como verdadero o falso.' };
  }
  return { demo: cuerpo.demo, error: null };
}
