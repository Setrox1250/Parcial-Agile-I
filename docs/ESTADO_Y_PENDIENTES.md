# Estado y pendientes del examen final (2026-12-10)

Resumen para que el equipo revise la rama. Este repositorio es público: aquí no van claves, contraseñas ni datos personales.

## 1. Los 4 requisitos evaluados (5 puntos cada uno)

| # | Requisito | Estado |
|---|---|---|
| 1 | Listado inicial: préstamos de la sucursal vigentes en el mes más morosos; pagados, judiciales y de otras sucursales solo al buscarlos | Implementado |
| 2 | Moroso en rojo, vence esta semana en verde, vence hoy en amarillo; negro al pagarse | Implementado |
| 3 | Mora 1 % diario; una amortización parcial la detiene ese mes | Implementado. Cualquier pago confirmado la pausa, incluso uno que solo cubra mora (confirmar con el docente) |
| 4 | Pago con efectivo, Yape o transferencia y comprobante al cliente | Implementado. Falta decidir cómo cumplir el **Yape con QR** (sección 5) |

## 2. Qué trae esta rama

- **Cobranza:** pausa de mora corregida; número de operación único en Yape y transferencia; quien registra un pago no puede confirmarlo; vista de totales por cuota sin acceso público.
- **Pasarela (Mercado Pago):** tarjeta y Yape con código de aprobación; devolución automática si falla el registro tras cobrar; validación del correo del pagador; arreglo del error `removeChild` al reabrir el formulario de tarjeta.
- **Comprobante:** formato nuevo; el PDF se guarda como `número - cliente - DNI/RUC - monto - fecha`; botón "Enviar por correo" (Brevo) que guarda el correo del cliente.
- **Caja:** los cobros ya no aumentan el disponible; nunca supera el monto de apertura; la reposición solo completa hasta ese monto.
- **Herramientas:** `scripts/revision-local.sh` (entorno local con datos de ejemplo), `scripts/frontend-produccion.sh` (app local contra producción), pruebas del frontend en CI.

## 3. Estado de producción (Supabase, proyecto FINAL-AGILE)

| Elemento | Estado |
|---|---|
| Migraciones | Aplicadas hasta `20261210010000`. **Falta `20261210020000_caja_tope_inicial`** |
| Funciones | Desplegadas con los cambios de esta rama |
| Mercado Pago | Con credenciales de **prueba**: no se cobra dinero |
| Correo | Un envío aceptado por Brevo; confirmar que llegó a la bandeja o spam |
| Frontend | Se usa en local con `scripts/frontend-produccion.sh`. Hay un servicio de Cloudflare (`parcial-agile-i`) conectado al repositorio que construye desde `main`: **falta confirmar su dirección y a qué Supabase apunta** |

Hasta aplicar la migración de caja, en producción los cobros en efectivo todavía suman, aunque la pantalla de esta rama diga lo contrario.

## 4. Cómo probar

- **Local:** `./scripts/revision-local.sh --reiniciar` (los usuarios de ejemplo salen en pantalla). Requiere Docker.
- **Contra producción:** `./scripts/frontend-produccion.sh`, con `frontend/.env` propio. Pedir las credenciales por un canal privado.
- **Mercado Pago de prueba, Yape:** celular `111111111`, código `123456`.
- **Mercado Pago de prueba, tarjeta:** `5031 7557 3453 0604`, `11/30`, `123`, titular `APRO` (aprueba) u `OTHE` (rechaza).

Casos mínimos: listado inicial y búsqueda de un pagado y un judicial; los cuatro colores; abono parcial a un moroso (la mora deja de crecer ese mes); efectivo, Yape y transferencia; número de operación repetido (debe rechazarse); confirmar con otro usuario; comprobante en PDF y por correo.

## 5. Hallazgos sobre Yape con QR

El docente pide pagar con **QR de Yape** y que **el monto aparezca al escanear**.

### Probado

| Prueba | Resultado |
|---|---|
| Añadir el monto (campo 54) a un QR personal de Yape, dos variantes | No funcionó |
| QR que abre Mercado Pago Checkout Pro con el monto (prototipo, no está en el repo) | Monto puesto y Yape sin cuenta; pago de prueba aprobado. La búsqueda por referencia no devolvió el pago: haría falta recibir su notificación. El QR no es de Yape y se escanea con la cámara |

### Investigado

| Opción | QR con monto | Lo genera el sistema | Restricciones |
|---|---|---|---|
| [Culqi, órdenes](https://docs.culqi.com/es/documentacion/pagos-online/ordenes-de-pago/billetera-moviles) (S/ 6 a S/ 500) | Sí | Sí | Su [contrato](https://culqi.com/static/files/terminos_y_condiciones_culqi_web_V6.pdf) prohíbe usar los pagos para préstamos y no admite prestamistas no registrados en la SBS |
| [App de Izipay](https://cdnwebb.izipay.pe/content-manager/pdfs/terminos/307/terminos) (S/ 1 a S/ 1500) | Sí | No: el monto se escribe en su app | Exige actividad comercial real; evalúa giros restringidos; el cobro por QR no se anula |
| Izipay API web | Sí | Sí | Solo con ventas mayores a S/ 200 000 al mes |
| Niubiz, Openpay | Sin confirmar | Sin documentación encontrada | — |
| [Video de referencia](https://www.youtube.com/watch?v=G0n62KgDCWs) | No: usa el QR fijo | — | Un Android lee el aviso de Yape y confirma el pago solo |

- La [norma del BCRP](https://busquedas.elperuano.pe/dispositivo/NL/2572110-1) indica que quien genera estos QR es una persona jurídica.
- No encontramos una forma gratuita, sin negocio registrado, de generar un QR de Yape con monto.
- Usar el RUC de un tercero requiere su consentimiento informado y consultar antes a la pasarela con la actividad real. No registrar un giro distinto.
- No se revisó si Mercado Pago permite cobrar préstamos en producción. Revisarlo antes de usar credenciales reales.

### Correo

Supabase no sirve para enviar boletas (solo correos de inicio de sesión). Se usa Brevo con los secretos `BREVO_API_KEY` (tipo `xkeysib-`, no la clave SMTP) y `CORREO_REMITENTE`. Sin dominio propio, Brevo reemplaza la dirección visible del remitente.

## 6. Pendientes

### Antes de la presentación

1. Decidir con el docente la solución de Yape con QR. Opciones realizables: (a) QR fijo de Yape con confirmación automática desde un Android, sin probar; (b) QR de Mercado Pago con monto; (c) ambas; (d) QR desde la app de Izipay, si alguien tiene negocio real.
2. Aplicar en producción la migración de caja.
3. Confirmar el sitio de Cloudflare (quien administre esa cuenta) y que apunte a FINAL-AGILE; si no, publicar el frontend con HTTPS.
4. Documento Word con integrantes y enlace.
5. Capturas o video de respaldo.
6. Probar consultas reales de DNI y RUC.

### Antes de fusionar a `main`

- El workflow `deploy-supabase.yml` despliega las funciones al fusionar. Los dos últimos despliegues fallaron y los secretos de GitHub (`SUPABASE_PROJECT_REF`, `SUPABASE_ACCESS_TOKEN`) son anteriores al proyecto FINAL-AGILE: revisarlos.
- Ese workflow no aplica migraciones.
- La construcción de Cloudflare falla en esta rama (también falló en la rama del PR #34, y pasó en `main`). La compilación local sí funciona; falta ver su registro.

### Conocido

- La tarjeta no figura en el requisito; se propuso ocultarla, no se hizo.
- Reversar un pago en el sistema no devuelve el dinero en la pasarela.
- `hu08_mora.sql` falla en una base con datos de ejemplo y pasa en una base limpia.

### Del plan de revisión, para después

- Reglas R3 a R10 (varias requieren aprobación del docente) y mora configurable.
- S3: un supervisor puede leer por API clientes de otras sucursales.
- S5: el despliegue no espera a CI y CI no corre las pruebas SQL.
- S7: el README aún habla de 1 a 60 meses. S8: el logo pesa 1,58 MB.
