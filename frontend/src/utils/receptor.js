// Datos visibles del negocio y de la cuenta que recibe las transferencias.
// Se configuran en el frontend (VITE_*); si faltan, la pantalla no los muestra.
export const EMPRESA = import.meta.env.VITE_NOMBRE_EMPRESA || 'Empresa de préstamos'
export const RECEPTOR = {
  titular: import.meta.env.VITE_TITULAR_RECEPTOR || '',
  banco: import.meta.env.VITE_BANCO_RECEPTOR || '',
  cci: import.meta.env.VITE_CCI_RECEPTOR || '',
}
