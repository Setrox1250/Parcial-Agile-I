// Pruebas de las reglas de acceso a un pago (cobro entre sucursales).
// Ejecutar: deno test --node-modules-dir=none supabase/functions/_shared/

import { puedeVerificarPago, puedeVerPago } from "./permisos_pago.js";

const A = "suc-a";
const B = "suc-b";
const C = "suc-c";
const admin = { rol: "ADMIN", auth_user_id: "u-admin", sucursal_id: null };
const cajeroA = { rol: "SUPERVISOR_FINANCIERO", auth_user_id: "u-a", sucursal_id: A };
const cajeroB = { rol: "SUPERVISOR_FINANCIERO", auth_user_id: "u-b", sucursal_id: B };
const cajeroC = { rol: "SUPERVISOR_FINANCIERO", auth_user_id: "u-c", sucursal_id: C };

function afirmar(cond, msg) {
  if (!cond) throw new Error(msg);
}

Deno.test("puedeVerPago: ADMIN, sucursal del préstamo, quien registró y la sucursal del registrante", () => {
  const pago = { sucursalPrestamo: A, sucursalRegistrante: B, registra: "u-b" };
  afirmar(puedeVerPago(admin, pago), "ADMIN ve todo");
  afirmar(puedeVerPago(cajeroA, pago), "la sucursal del préstamo lo ve");
  afirmar(puedeVerPago(cajeroB, pago), "quien registró lo ve");
  const otroDeB = { rol: "SUPERVISOR_FINANCIERO", auth_user_id: "u-b2", sucursal_id: B };
  afirmar(puedeVerPago(otroDeB, pago), "otro de la sucursal del registrante lo ve (quien verifica, ve)");
});

Deno.test("puedeVerPago: un usuario ajeno a ambas sucursales no lo ve", () => {
  afirmar(!puedeVerPago(cajeroC, { sucursalPrestamo: A, sucursalRegistrante: B, registra: "u-b" }), "ajeno no ve");
  afirmar(!puedeVerPago(cajeroC, { sucursalPrestamo: A, sucursalRegistrante: null, registra: null }), "sin registrante, ajeno no ve");
  afirmar(!puedeVerPago(cajeroC, { sucursalPrestamo: A, registra: "u-b" }), "sin dato del registrante, ajeno no ve");
});

Deno.test("puedeVerPago: un perfil sin sucursal no coincide con una sucursal nula", () => {
  const sinSucursal = { rol: "SUPERVISOR_FINANCIERO", auth_user_id: "u-x", sucursal_id: null };
  afirmar(!puedeVerPago(sinSucursal, { sucursalPrestamo: null, sucursalRegistrante: null, registra: "u-b" }), "null no es una sucursal");
});

Deno.test("puedeVerificarPago: ADMIN, sucursal del préstamo y del registrante", () => {
  const pago = { sucursalPrestamo: A, sucursalRegistrante: B, registra: "u-b" };
  afirmar(puedeVerificarPago(admin, pago), "ADMIN verifica");
  afirmar(puedeVerificarPago(cajeroA, pago), "la sucursal del préstamo verifica");
  const otroDeB = { rol: "SUPERVISOR_FINANCIERO", auth_user_id: "u-b2", sucursal_id: B };
  afirmar(puedeVerificarPago(otroDeB, pago), "otro de la sucursal del registrante verifica");
});

Deno.test("puedeVerificarPago: quien registró también puede verificar", () => {
  const pago = { sucursalPrestamo: A, sucursalRegistrante: B, registra: "u-b" };
  afirmar(puedeVerificarPago(cajeroB, pago), "el registrante verifica");
  afirmar(puedeVerificarPago({ ...admin, auth_user_id: "u-b" }, pago), "siendo ADMIN también");
});

Deno.test("puedeVerificarPago: un usuario ajeno a ambas sucursales no verifica", () => {
  afirmar(!puedeVerificarPago(cajeroC, { sucursalPrestamo: A, sucursalRegistrante: B, registra: "u-b" }), "ajeno");
});

Deno.test("puedeVerificarPago: sin registrante solo cuenta la sucursal del préstamo", () => {
  const pago = { sucursalPrestamo: A, sucursalRegistrante: null, registra: null };
  afirmar(puedeVerificarPago(cajeroA, pago), "la sucursal del préstamo verifica");
  afirmar(!puedeVerificarPago(cajeroB, pago), "otra sucursal no verifica");
  const sinSucursal = { rol: "SUPERVISOR_FINANCIERO", auth_user_id: "u-x", sucursal_id: null };
  afirmar(!puedeVerificarPago(sinSucursal, pago), "sin sucursal no coincide con null");
});
