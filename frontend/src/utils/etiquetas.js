// Textos legibles para valores internos que no deben verse crudos en pantalla.
const ROLES = { ADMIN: 'Administrador', SUPERVISOR_FINANCIERO: 'Supervisor financiero' }

export function nombreRol(rol) {
  return Object.hasOwn(ROLES, rol) ? ROLES[rol] : rol ? String(rol) : '—'
}
