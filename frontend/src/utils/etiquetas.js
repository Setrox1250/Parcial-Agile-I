// Textos legibles para valores internos que no deben verse crudos en pantalla.
const ROLES = { ADMIN: 'Administrador', SUPERVISOR_FINANCIERO: 'Supervisor financiero' }

export function nombreRol(rol) {
  return Object.hasOwn(ROLES, rol) ? ROLES[rol] : rol ? String(rol) : '—'
}

// Estados internos (en MAYÚSCULAS con guion bajo) escritos como el usuario los lee.
const ESTADOS = {
  ABIERTO: 'Abierto',
  CERRADO: 'Cerrado',
  PENDIENTE_VERIFICACION: 'Por verificar',
  CONFIRMADO: 'Confirmado',
  RECHAZADO: 'Rechazado',
  REVERSADO: 'Reversado',
  SOLICITADA: 'Solicitada',
  ENVIADA: 'Enviada',
  PARCIAL: 'Parcial',
  COMPLETADA: 'Completada',
}

export function textoEstado(estado) {
  if (!estado) return '—'
  if (Object.hasOwn(ESTADOS, estado)) return ESTADOS[estado]
  const texto = String(estado).replaceAll('_', ' ').toLowerCase()
  return texto.charAt(0).toUpperCase() + texto.slice(1)
}
