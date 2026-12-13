# Cobros con Flow Perú y ValidApi

Medios de cobro exigidos y cómo los cubre el sistema:

| Medio | Cómo paga el cliente | Confirmación |
|---|---|---|
| Efectivo | En caja | Inmediata al registrar |
| Yape / banca móvil con QR | Escanea el QR interoperable (o el de PagoEfectivo) que muestra Flow y paga | Automática: Flow notifica a `flow-confirmacion` |
| Banca móvil / agente | Pago de servicios a PagoEfectivo con el código CIP | Automática (Flow) |
| Transferencia desde BCP | Transfiere a la cuenta BCP del negocio y envía el voucher | Automática al subir el voucher (ValidApi, configuración BCP) |
| Transferencia CCI desde Interbank | Transfiere (inmediata) al CCI del negocio y envía el voucher | Automática al subir el voucher (ValidApi, configuración Interbank) |
| Transferencia desde otro banco | Transfiere al CCI y envía el voucher | Manual: el cajero verifica el abono y confirma |

Ninguna de las dos APIs exige RUC: Flow acepta DNI y cuenta bancaria en Perú;
ValidApi, correo y contraseña.

## Arquitectura

```
Cajero (PC) --POST /pasarela {proveedor: FLOW}--> Edge Function pasarela --payment/create--> Flow
      |                                                     | guarda ordenes_pasarela (PENDIENTE)
      |<-- urlPago (se abre en otra pestaña con el QR) -----|
Cliente escanea con Yape --> Flow --POST token--> flow-confirmacion --payment/getStatus--> Flow
                                                          | registrar_pago(PASARELA, FLOW-<orden>)
                                                          | imputación + comprobante
Cajero (PC) --GET /pasarela?orden=<id> cada 4 s--> estado (y consulta a Flow si sigue pendiente)

Transferencia: POST /pagos (TRANSFERENCIA, pendiente) -> POST /validar-voucher {pagoId, imagen, bancoOrigen}
  -> perfil del banco (BCP | INTERBANK: configId + modelKey propios; otro banco: 409 VALIDACION_MANUAL)
  -> ValidApi -> valid: confirmar | invalid/duplicate: rechazar | suspicious: revisión manual
```

## Puesta en marcha

### 1. Flow Perú
1. Crear cuenta en https://web.flow.cl/es-pe con DNI y cuenta bancaria en Perú.
2. Medios de pago -> Editar datos -> activar **QR interoperable** (y PagoEfectivo) -> Guardar -> código de seguridad del correo.
3. Integraciones -> Integración por API: copiar ApiKey y SecretKey **antes** de enviar documentos a revisión (durante la revisión el panel puede responder 403).
4. Pruebas sin dinero: crear otra cuenta en https://sandbox.flow.cl y usar `FLOW_API_URL=https://sandbox.flow.cl/api`.
5. `FLOW_PAYMENT_METHOD=169` (QR interoperable, código que muestra el panel de Flow) abre la página de pago con el QR directo. Con `9` (todos los medios) Flow muestra primero la pantalla para elegir medio; con un solo medio fijado, el cliente no puede elegir otro (p. ej. PagoEfectivo con CIP).

### 2. ValidApi
1. Registrarse en https://apivalidape.com (S/ 5 de saldo inicial; S/ 0,15 por validación).
2. Vouchers -> Configuración: una configuración por canal, cada una con un voucher real de S/ 1:
   - **Transferencia BCP**: cuenta BCP de 14 dígitos del receptor; voucher de una transferencia BCP a BCP.
   - **Transferencia Interbank**: CCI de 20 dígitos del receptor; voucher de una transferencia desde Interbank.
   - Opcional **Yape**: celular del receptor.
3. Esperar la aprobación y copiar el `configId` de cada una.
4. Consultar los modelos: `curl -H "X-API-Key: vapi_..." https://apivalidape.com/api/v1/voucher/models` y anotar el `modelKey` de BCP, Interbank y Yape.

### 3. Migraciones (aplicar antes de desplegar)
El workflow de CI **no** aplica migraciones. Antes de desplegar hay que correr
`supabase db push` (o `supabase db push --include-all` si la historia local tiene
versiones que no están en el remoto) con este orden:

| Versión | Contenido |
|---|---|
| `20261211100000_flow_validapi.sql` | Tablas `ordenes_pasarela` y `validaciones_voucher`, índice de referencia única por medio. No redefine `registrar_pago`. |
| `20261212100000_mora_compuesta.sql` | Mora compuesta diaria (1% sobre saldo + mora acumulada, redondeo diario). Ya incluida en esta rama; va **entre** 1211 y la de cobro entre sucursales. |
| `20261212110000_caja_pago_entre_sucursales.sql` | Cobro en efectivo de un préstamo de otra sucursal: movimiento en la caja del cobrador. |
| `20261212120000_voucher_confirmacion_automatica.sql` | `confirmar_pago_voucher`: ValidApi confirma el pago aunque el voucher lo haya subido el registrante (no aplica R2 porque no lo confirma el cajero). |

La mora compuesta **recalcula el pasado**: la mora de los préstamos ya vencidos cambia
al aplicarla. Antes de aplicarla en producción hay que limpiar o resembrar los datos de
demostración. No apliques estas migraciones contra producción sin respaldo y
confirmación del usuario.

### 4. Secretos y despliegue
```bash
supabase secrets set FLOW_API_KEY=... FLOW_SECRET_KEY=... FLOW_API_URL=https://www.flow.cl/api \
  FLOW_PAYMENT_METHOD=169 FRONTEND_URL=https://parcial-agile-i.svalverdec07.workers.dev
supabase secrets set VALIDAPI_API_KEY=vapi_...
# al aprobarse cada configuración:
supabase secrets set VALIDAPI_CONFIG_BCP=... VALIDAPI_MODEL_BCP=...
supabase secrets set VALIDAPI_CONFIG_INTERBANK=... VALIDAPI_MODEL_INTERBANK=...
supabase db push            # aplica 20261211100000, 20261212110000 y 20261212120000 (el workflow no aplica migraciones)
supabase functions deploy pasarela flow-confirmacion validar-voucher pagos
```
Frontend (Cloudflare): `VITE_NOMBRE_EMPRESA`, `VITE_TITULAR_RECEPTOR`, `VITE_BANCO_RECEPTOR`, `VITE_CCI_RECEPTOR`.

## Reglas implementadas
- Flow exige monto mayor a S/ 2,00; el sistema lo valida antes de crear la orden.
- El monto no puede superar saldo + mora (se verifica antes de crear la orden y al registrar).
- La notificación de Flow nunca se cree por sí sola: se consulta `payment/getStatus` con la firma secreta.
- Idempotencia: una misma orden de Flow registra un solo pago (`flow-<flowOrder>`).
- Si Flow cobró pero el pago ya no cabe en la deuda, la orden queda `PAGADA_SIN_REGISTRO` para conciliación.
- Un número de operación vigente no puede repetirse por medio (`REFERENCIA_DUPLICADA`).
- La imagen del voucher no se guarda; la respuesta de ValidApi queda en `validaciones_voucher` con el canal y el `configId` usados.
- Un canal sin configuración aprobada no bloquea el cobro: el pago queda pendiente y se confirma a mano.
- Cuando ValidApi devuelve `valid`, el pago pasa a `CONFIRMADO` automáticamente
  (`confirmar_pago_voucher`), sin esperar a otro cajero. La regla «quien registra no
  confirma» se mantiene solo para la confirmación manual.
- Se puede cobrar el préstamo de otra sucursal (lineamiento del profesor, dic-2026).
  En pasarela/Flow no se exige que el préstamo sea de la sucursal del cobrador; el
  cobro en efectivo de otra sucursal deja el movimiento en la caja del cobrador.

## Pruebas
- Unitarias: `deno test supabase/functions/_shared/flow.test.js supabase/functions/_shared/validapi.test.js`.
- SQL: `supabase/tests/hu13_flow_validapi.sql`.
- Manual con dinero real (día anterior a la exposición):
  1. Cobro de S/ 3 con Flow; en la pestaña de Flow elegir PagoEfectivo; escanear el QR con Yape; verificar que el monto aparezca solo.
  2. El cobro pasa a "Cobro registrado" en la PC y se puede imprimir el comprobante.
  3. Transferencia de S/ 3 desde BCP y otra desde Interbank (inmediata); registrar el número de operación; elegir el banco de origen; subir el voucher; verificar que quede confirmado.
  4. Subir el mismo voucher en otro pago: debe rechazarse como duplicado.

## Por confirmar con la cuenta real
- Que el QR de PagoEfectivo muestre el monto al escanearlo con Yape (PagoEfectivo indica "verifica o ingresa el monto").
- Que Flow acepte `currency=PEN` con dos decimales en `amount` (probar en sandbox).
- Nombres exactos del detalle de la respuesta de ValidApi (se guarda completa).
- El abono de Flow llega al tercer día hábil; el reembolso cuesta S/ 14.
