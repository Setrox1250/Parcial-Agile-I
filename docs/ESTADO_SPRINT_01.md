# Estado del Sprint 01 — Sistema de Préstamos Multisucursal

**Documento de cierre y trazabilidad del Sprint 01 (MVP).**

| Dato | Valor |
|---|---|
| Producto | Sistema de Préstamos Multisucursal (MVP) |
| Repositorio | `Setrox1250/Parcial-Agile-I` |
| Rama documentada (fuente de verdad) | `main` @ `81bb307` |
| Estado de la versión | **Versión estable del Sprint 01**, lista para QA, demostración y conversión a documentación |
| Especificación base | `docs/SPRINT_01_PRESTAMOS_MULTISUCURSAL_v1.4.md` (RN-01..RN-41, CA-01..CA-30, CP-01..CP-30) |
| Seguimiento | Issues de GitHub #1–#16 (plan de tareas por HU) |
| Guía de pruebas | `docs/GUIA_PRUEBAS.md` (8 flujos) |

> Este documento describe **lo que está implementado hoy en `main`**, su trazabilidad con las reglas de negocio y criterios de aceptación, el estado por Historia de Usuario (con las tareas de sus issues) y lo que queda pendiente.

---

## 1. Resumen ejecutivo

El Sprint 01 entrega un sistema web completo y funcional para originar, desembolsar, cobrar y controlar préstamos en cinco sucursales, con una única base compartida. El incremento cubre de punta a punta el recorrido comprometido: autenticación → identidad de prestatario (DNI/RUC) → ficha única → elegibilidad y cupo global → préstamo con cronograma (TEA 30 %) → confirmación de desembolso → cobranzas (contado, parciales y adelantos) → saldo y cupo → mora y escalamiento extrajudicial → auditoría e idempotencia.

**Números del incremento**

| Elemento | Cantidad |
|---|---|
| Migraciones SQL versionadas | 26 |
| Tablas / vista | 18 tablas + 1 vista |
| Funciones SQL (RPC) de dominio | 19 + 4 de disparador |
| Edge Functions | 14 (+ helpers en `_shared/`) |
| Rutas/pantallas en el frontend | 11 |
| Archivos en `frontend/src` | 60 |
| Pruebas automatizadas en el repo | 10 archivos unitarios (Deno) + 10 scripts SQL/sh en `supabase/tests` |
| Trabajos programados (pg_cron) | 2 |

**Avance por Historia de Usuario** (tareas marcadas en los issues de GitHub)

| Issue | HU | Estado | Hechas | Pendientes | Avance |
|---|---|---|---:|---:|---:|
| #1 | Fase 0 — Inicialización y configuración base | Cerrado | 32 | 0 | 100 % |
| #2 | HU-01 — Autenticación y segregación por sucursales | Cerrado | 37 | 2 | 95 % |
| #3 | HU-02 — Identidad de prestatarios naturales | Cerrado | 44 | 0 | 100 % |
| #4 | HU-03 — Identidad de empresa peruana | Cerrado | 26 | 0 | 100 % |
| #5 | HU-04 — Elegibilidad crediticia y cupo global | Cerrado | 28 | 1 | 97 % |
| #6 | HU-05 — Préstamo TEA 30 % y cronograma | Cerrado | 32 | 0 | 100 % |
| #7 | HU-06 — Confirmación de desembolso | Cerrado | 22 | 0 | 100 % |
| #8 | HU-07 — Cobranza parcial y adelanto de cuotas | Cerrado | 36 | 0 | 100 % |
| #9 | HU-08 — Mora y expediente extrajudicial | Cerrado | 27 | 0 | 100 % |
| #10 | HU-09 — Consultas e historial global | Cerrado | 21 | 0 | 100 % |
| #11 | HU-10 — Control de operaciones y auditoría | Cerrado | 25 | 0 | 100 % |
| — | **Total del plan de HUs** | — | **332** | **3** | **99 %** |
| #16 | Seguimiento de pendientes arrastrados (backlog) | Abierto | 0 | 17 | — |

**Conclusión:** el flujo de negocio está implementado, probado y demostrable. HU-02, HU-03 y HU-10 están cerradas al 100 %. Los pendientes restantes corresponden a endurecimientos menores de HU-01/HU-04 y al seguimiento transversal del issue #16; no bloquean el cierre del Sprint 01. El backup/restore queda como práctica operativa recomendada, no como criterio pendiente de esta versión.

---

## 2. Alcance de este sprint

**Sprint Goal:** permitir identificar al prestatario (DNI/RUC), calcular elegibilidad y cupo global de S/ 10 000, originar préstamos a TEA fija 30 % con plazo 1–60 meses y cronograma capital/interés, registrar desembolsos y cobranzas (efectivo o transferencia verificada, con abonos parciales y adelantos), mantener el saldo y el cupo exactos, y gestionar mora con escalamiento extrajudicial a un año de mora continua, todo con auditoría, idempotencia, RLS y segregación por sede, sin inconsistencias de identidad ni de obligaciones.

### 2.1 Incluido

- Roles `ADMIN` y `SUPERVISOR_FINANCIERO` con sucursal y base compartida; ficha global del prestatario.
- Persona natural peruana por **DNI de 8 dígitos** (validado en línea, datos recuperados del proveedor, edad ≥ 18 años).
- Empresa peruana por **RUC de 11 dígitos** (razón social y estado ACTIVO/HABIDO) con representante por DNI y autorización registrada.
- TEA fija 30 %, plazo 1–60 meses, cupo global S/ 10 000 por prestatario, cronograma francés con desglose capital/interés.
- Cobranza manual (efectivo o transferencia verificada), abonos parciales y adelanto de cuotas conservando el interés programado.
- Mora desde el día siguiente al vencimiento y expediente extrajudicial al año de mora continua.
- Auditoría inmutable, idempotencia en todas las operaciones de escritura, RLS y segregación por sede.

### 2.2 Excluido expresamente

- Documentos distintos de DNI/RUC peruanos (pasaporte, carné de extranjería, extranjeros) y verificación de vigencia/caducidad del DNI.
- Pasarela de pago, cobro automático, conciliación bancaria, consulta SBS y scoring crediticio.
- Reprogramación, refinanciamiento, capitalización de mora, penalidades e interés moratorio.
- Operaciones de «liquidar deuda», condonación y castigo; recálculo del cronograma por adelantos.
- La lista de tareas o la documentación extensa como entregable.

### 2.3 Restricciones no negociables

- **Solo Perú:** persona natural con DNI de 8 dígitos; empresa con RUC de 11 dígitos. Cualquier otro documento se rechaza explícitamente.
- **Solo Soles (PEN)** en principal, cuotas, pagos y cupo; importes con máximo 2 decimales.
- **TEA 30 % invariable** durante toda la vigencia del contrato y frente a adelantos.
- **Principio de fallo cerrado:** si una validación de identidad no concluye de forma fehaciente, no hay originación.

---

## 3. Arquitectura y stack

| Capa | Tecnología | Estado |
|---|---|---|
| Frontend | React + Vite + JavaScript (sin framework de UI; componentes propios) | Implementado |
| Backend | Supabase Edge Functions (Deno/JS), un directorio por recurso | Implementado |
| Base de datos | PostgreSQL (Supabase) con RLS, RPC y pg_cron | Implementado |
| Autenticación | Supabase Auth (email/contraseña, alta solo por ADMIN) | Implementado |
| Identidad natural | RENIEC vía proveedor Scrall (`reniec/basico`) | Implementado |
| Identidad jurídica | RUC vía apisperu (SUNAT); representante vía JSON.pe (opcional) | Implementado |
| CI/CD | GitHub Actions: `ci.yml` (lint/test) y `deploy-supabase.yml` (despliegue de funciones) | Implementado |
| Hooks/observabilidad | Header de correlación por request y auditoría en BD | Implementado |

**Decisiones de arquitectura relevantes**

- Toda la lógica de dinero y de invariantes vive en funciones SQL `SECURITY DEFINER`; el cliente (`anon`/`authenticated`) no toca tablas.
- El frontend solo habla con Edge Functions; los roles y la sucursal se derivan del backend, nunca del formulario.
- Concurrencia: bloqueo `FOR UPDATE` por prestatario en reserva de cupo y por préstamo/pago/cuotas en cobranza, más bloqueo de aviso (`pg_advisory_xact_lock`) en el procesamiento de mora.
- Costo objetivo S/ 0 sobre cuotas gratuitas, sin dominio propio ni SLA.

---

## 4. Lo implementado

### 4.1 Base de datos

**Tablas (18) y vista (1)**

| Tabla | Para qué sirve |
|---|---|
| `sucursales` | Catálogo de sedes (código, nombre, estado). Lista provisional. |
| `perfiles` | Usuario de la aplicación: rol, sucursal, activo; vinculado a `auth.users`. |
| `prestatarios` | Identidad común del cliente (tipo persona/empresa y estado operativo). |
| `personas_naturales` | Detalle de persona natural: DNI único de 8 dígitos, nombres, nacimiento. |
| `empresas` | Detalle de empresa: RUC único de 11 dígitos, razón social, estado/condición y domicilio. |
| `representantes_empresa` | Vínculo empresa–persona, rol (titular/representante) y autorización comprobada. |
| `prestatario_incidencias` | Historial de incidencias de identidad (p. ej. nombres discordantes). |
| `validaciones_identidad` | Traza de consultas a proveedores de identidad (sin payload completo). |
| `prestamos` | Préstamo: principal, capital insoluto, reserva, TEA 30 %, plazo, estado, clave de idempotencia. |
| `cuotas` | Cronograma: número, vencimiento, capital, interés, total y estado. |
| `desembolsos` | Evidencia del desembolso; un registro único por préstamo. |
| `pagos` | Cobro: monto, medio, referencia, estado, quién registra/confirma, clave de idempotencia. |
| `pagos_imputaciones` | Reparto de cada pago entre cuotas, separando capital e interés. |
| `cuotas_totales_imputados` (vista) | Suma imputada por cuota, considerando solo pagos confirmados. |
| `eventos_mora` | Rachas de mora: inicio, fin, monto vencido y evidencia. |
| `expedientes_extrajudicial` | Expediente por racha de mora con un año cumplido; inmutable. |
| `ejecuciones_mora` | Bitácora de ejecuciones del proceso de mora con reintentos. |
| `auditoria` | Registro inmutable de operaciones (actor, rol, sede, acción, entidad, correlación, resultado). |
| `pagos_reversiones` | Reversión compensatoria de un pago, con motivo y autor. |

**Invariantes de integridad destacadas**

- Coherencia de importes por estado del préstamo: en `PENDIENTE_DESEMBOLSO` el capital insoluto es 0 y la reserva igual al principal; en `ACTIVO` no hay reserva y el capital es mayor que 0; en `PAGADO`/`ANULADO_SIN_DESEMBOLSO` ambos son 0.
- `UNIQUE(prestamo_id, numero)` en cuotas y `UNIQUE(prestamo_id)` en desembolsos (una sola confirmación).
- El total de la cuota debe igualar capital + interés; el medio y el estado del pago están acoplados (transferencia nace pendiente de verificación; efectivo nace confirmado).
- Folio único de DNI y de RUC a nivel global; una sola racha de mora abierta por préstamo a la vez.

**Funciones SQL (RPC) principales**

| Función | Propósito |
|---|---|
| `calcular_exposicion` | Exposición global del prestatario: capital insoluto de activos + reservas pendientes. |
| `evaluar_elegibilidad` | Clasificación (nuevo/regular) y bloqueos (moroso, extrajudicial, bloqueado, representación), con cupo disponible. |
| `reservar_cupo` / `liberar_reserva` | Reserva y liberación atómica de cupo al originar o anular. |
| `registrar_persona_natural` / `registrar_empresa` | Alta idempotente de identidad (reutiliza la ficha existente). |
| `originar_prestamo` | Crea el préstamo y su cronograma validando las invariantes del cronograma y reservando cupo en la misma transacción. |
| `confirmar_desembolso` | Registra la evidencia y activa el préstamo; rechaza la doble confirmación. |
| `registrar_pago` | Registra el cobro: efectivo confirmado e imputado; transferencia pendiente de verificación. |
| `verificar_pago` | Confirma o rechaza una transferencia pendiente. |
| `distribuir_pago` / `imputar_pago_confirmado` | Reparto a cuotas (de la más antigua a la más nueva) y actualización de saldos, estados y capital insoluto. |
| `revertir_pago_confirmado` | Reversión compensatoria: mantiene el pago original y genera el asiento inverso. |
| `sincronizar_mora_prestamo` | Abre, cierra o escala la racha de mora de un préstamo. |
| `procesar_mora` / `procesar_mora_con_reintentos` | Proceso por lote con reintentos (hasta 3 intentos). |
| `acreditar_representacion_empresa` | Registra la representación con evidencia y habilita la originación empresarial. |
| `sincronizar_estado_prestatario` | Deriva el estado del cliente (nuevo/regular/moroso/extrajudicial) desde los hechos. |
| `depurar_auditoria` | Purga de auditoría con retención mínima de un año y autorización explícita. |

**Trabajos programados**

- `procesar-mora-diaria-lima`: procesa la mora todos los días a las 05:05 (hora de Lima).
- `depurar-auditoria-mensual`: depuración de auditoría el día 1 de cada mes a las 05:15.

**Seguridad a nivel de datos (RLS)**

- RLS habilitado en todas las tablas.
- Lectura de cliente limitada a: `sucursales` (cualquier usuario autenticado) y `perfiles` (solo la fila propia).
- El resto de las tablas no otorga permisos de lectura ni escritura al cliente: todas las operaciones pasan por Edge Functions con la clave de servicio.
- Los privilegios de ejecución de las RPC se retiraron explícitamente de `anon` y `authenticated` (hay una migración de corrección retroactiva que lo garantiza).

### 4.2 Backend — Edge Functions (14)

Todas validan el JWT (excepto `health`) y aplican rol y sucursal desde la sesión.

| Función | Rutas | Rol | Qué hace |
|---|---|---|---|
| `health` | `GET /health` | público | Verificación de disponibilidad. |
| `quien-soy` | `GET /quien-soy` | autenticado | Devuelve rol, sucursal y estado del perfil; rechaza perfiles inactivos. |
| `dni-lookup` | `POST /dni-lookup` | ADMIN / SUPERVISOR | Valida DNI de 8 dígitos, consulta RENIEC, exige mayoría de edad, registra la persona y las discrepancias de nombre. |
| `ruc-lookup` | `POST /ruc-lookup` | ADMIN / SUPERVISOR | Valida RUC (dígito verificador), exige estado ACTIVO y HABIDO, registra la empresa. |
| `representante-lookup` | `POST /representante-lookup` | ADMIN / SUPERVISOR | Obtiene los representantes sugeridos por RUC (solo RUC que inicia con 20). |
| `representantes` | `POST /representantes` | ADMIN / SUPERVISOR | Acredita la representación con evidencia y fuente. |
| `elegibilidad` | `GET /elegibilidad/:id?monto=` | autenticado | Devuelve cupo disponible, clasificación y motivos de bloqueo. |
| `prestamos` | `POST /prestamos`, `POST /prestamos/preview` | ADMIN / SUPERVISOR | Previsualiza el cronograma y origina el préstamo (montos, plazo y fecha de hoy en Lima). |
| `prestatarios` | `GET /prestatarios/buscar`, `/lista`, `/:id/historial` | ADMIN / SUPERVISOR | Ficha única, directorio y expediente completo (préstamos, cuotas, pagos, cupo, expediente). |
| `desembolso` | `GET /desembolso`, `POST /desembolso/:id`, `DELETE /desembolso/:id` | ADMIN / SUPERVISOR | Lista pendientes, confirma el desembolso y anula préstamos no desembolsados. |
| `pagos` | `GET /pagos`, `POST /pagos`, `PATCH /pagos/:id` | ADMIN / SUPERVISOR (reversión solo ADMIN) | Lista cobranza, registra pagos y confirma, rechaza o revierte. |
| `mora` | `GET /mora`, `POST /mora/procesar` | ADMIN / SUPERVISOR (reproceso solo ADMIN) | Lista moras y expedientes; ejecuta el proceso manual. |
| `auditoria` | `GET /auditoria?…` | ADMIN | Consulta filtrable con exportación CSV. |
| `usuarios` | `GET /usuarios`, `POST /usuarios`, `PATCH /usuarios/:id` | ADMIN | Alta, activación y desactivación de usuarios (no puede desactivarse a sí mismo). |

**Helpers compartidos (`supabase/functions/_shared/`)**

- `auth.js`: identificación del usuario y del perfil, `requireRole` y verificación de sucursal propia (RN-30).
- `supabase.js`: clientes con clave de servicio y con JWT del usuario.
- `cors.js` y `response.js`: CORS y respuestas homogéneas.
- `auditoria.js`: identificador de correlación y registro de auditoría.
- `cronograma.js`: motor financiero (TEA 30 %, tasa mensual, método francés, cierre de centavos en la última cuota).
- `ruc.js`: validación de RUC (dígito verificador, prefijos).

**Pruebas unitarias (Deno):** `auth.test.js`, `auditoria.test.js`, `cronograma.test.js`, `ruc.test.js` y validadores por función (`desembolso`, `elegibilidad`, `pagos`, `prestamos`, `prestatarios`).

### 4.3 Frontend

**Rutas y pantallas**

| Ruta | Pantalla | Acceso | Qué hace |
|---|---|---|---|
| `/login` | Login | público | Acceso con email y contraseña; redirige al destino solicitado. |
| `/` | Inicio | todos | Panel con saludo, resumen de rol/sucursal y accesos rápidos según rol. |
| `/identidad` | Identidad de prestatario | todos | Flujo de persona natural: DNI → ficha → elegibilidad → originación. |
| `/empresa` | Empresa | todos | Flujo de empresa: RUC → representación → elegibilidad → originación. |
| `/consulta` | Directorio y expediente 360 | todos | Buscador de clientes y ficha consolidada con pestañas. |
| `/desembolsos` | Desembolsos | ADMIN / SUPERVISOR | Confirma o anula préstamos pendientes de desembolso. |
| `/cobranzas` | Cobranzas | ADMIN / SUPERVISOR | Cola de transferencias por verificar e historial de movimientos. |
| `/cobranzas/registrar` | Registrar cobro | ADMIN / SUPERVISOR | Formulario de cobro en tres pasos (datos → confirmación → resultado). |
| `/mora` | Mora | ADMIN / SUPERVISOR | Moras activas, expedientes extrajudiciales y reproceso (ADMIN). |
| `/auditoria` | Auditoría | ADMIN | Bitácora filtrable, detalle y exportación CSV. |
| `/usuarios` | Usuarios | ADMIN | Alta y activación/desactivación de usuarios. |

**Componentes compartidos**

- `ui/Modal.jsx`: modal accesible (rol de diálogo, cierre con Escape solo del nivel superior, bloqueo del fondo, foco gestionado).
- `ui/Dialogo.jsx`: avisos de confirmación, advertencia e información sobre el modal.
- `ui/TablaDatos.jsx`: tabla reutilizable con buscador, filtros, paginación y resumen.
- `ui/Alerta.jsx`, `ui/Boton.jsx`, `ui/CampoTexto.jsx`, `ui/Spinner.jsx`, `ui/Tarjeta.jsx`: primitivas de interfaz.
- `cobranza/RegistrarCobro.jsx`: flujo de cobro reutilizado desde Cobranzas y desde el expediente 360, con validaciones (monto mayor que 0, no superior al saldo, referencia obligatoria en transferencia) y clave de idempotencia renovada tras cada operación.
- `prestamo/PrestamoForm.jsx` y `prestamo/VistaCronograma.jsx`: originación en dos pasos (condiciones → cronograma) con previsualización del cronograma y confirmación explícita.
- `empresa/*`, `identidad/*`, `elegibilidad/TarjetaElegibilidad.jsx`, `operacion/FlujoCredito.jsx`: piezas de los flujos de identidad y de elegibilidad.
- `Layout.jsx` y `ProtectedRoute.jsx`: navegación por rol, buscador global y protección de rutas.

**Servicios (una capa por recurso):** `consulta`, `dni`, `ruc`, `representanteLegal`, `representantes`, `elegibilidad`, `prestamos`, `pagos`, `desembolso`, `mora`, `auditoria` y `supabase` (cliente común que adjunta el token y la correlación).

**Utilidades:** `dinero.js` (formato en soles y fecha local), `cobranza.js` (normalización de cuotas y derivación del estado «vencida» con hora de Lima), `dni.js` y `ruc.js` (normalización y validación reforzada en el cliente).

### 4.4 Flujos de extremo a extremo que ya funcionan

1. **Acceso y segregación:** el usuario entra, el backend fija rol y sucursal; las pantallas y los datos se filtran por sede; un usuario o una sede inactivos no operan.
2. **Persona natural:** DNI de 8 dígitos → datos recuperados del proveedor (sin digitación) → mayoría de edad → persona registrada o ficha existente; discrepancia de nombre bloquea con incidencia.
3. **Empresa:** RUC de 11 dígitos → razón social y estado ACTIVO/HABIDO → representantes sugeridos → acreditación con evidencia → cupo por RUC; sin representación comprobada, la originación se bloquea.
4. **Elegibilidad y cupo:** se muestra límite, ocupado, disponible, clasificación y motivos de bloqueo; con un préstamo activo solo un cliente regular puede originar otro.
5. **Originación en dos pasos:** condiciones (monto, plazo, fecha, sucursal) → previsualización del cronograma francés con desglose capital/interés → confirmación que crea el préstamo en `PENDIENTE_DESEMBOLSO` y reserva el cupo.
6. **Desembolso:** el supervisor registra método y referencia (obligatoria por transferencia) y confirma que el dinero fue entregado: el préstamo pasa a `ACTIVO`; la doble confirmación se rechaza y la anulación libera la reserva.
7. **Cobranza en efectivo:** el crédito queda confirmado e imputado en el acto, actualizando cuotas, saldo y capital insoluto (y por tanto el cupo disponible).
8. **Cobranza por transferencia:** nace como pendiente de verificación y no afecta saldos hasta que se confirma; puede rechazarse desde la cola de verificación.
9. **Abonos parciales y adelantos:** un pago cubre varias cuotas en orden cronológico; el interés programado y la TEA 30 % no cambian; se distingue capital (libera cupo) de interés (no libera cupo).
10. **Expediente 360:** directorio con búsqueda y filtros → ficha con identidad y cupo → pestañas de préstamos, pagos y expedientes → cronograma desplegable por préstamo → «Registrar cobro» disponible solo en préstamos activos con saldo pendiente.
11. **Mora y extrajudicial:** la mora se abre al día siguiente del vencimiento con saldo impago, cierra al regularizar, y al año de mora continua se abre un expediente extrajudicial único que nunca se borra; los pagos posteriores se registran normalmente.
12. **Auditoría y reversión:** cada operación queda en la bitácora con actor, sede, acción y correlación; una reversión no borra el pago original sino que genera el asiento compensatorio.

---

## 5. Trazabilidad de reglas y criterios de aceptación

### 5.1 Reglas de negocio (RN-01..RN-41)

| Bloque | Reglas | Dónde se cumple |
|---|---|---|
| Identidad natural | RN-01..RN-05 | `personas_naturales` (DNI único) y `prestatario_incidencias`; edge function `dni-lookup` (validación de formato, resultado y edad); fallo cerrado ante error del proveedor. |
| Préstamo y tasa | RN-06..RN-08 | CHECK de `prestamos` (TEA = 0.30, plazo 1–60, principal > 0, 2 decimales) y validaciones de la función `prestamos`. |
| Cupo y exposición | RN-09..RN-15 | `calcular_exposicion`, `evaluar_elegibilidad`, `reservar_cupo` (con `FOR UPDATE` por prestatario) y el CHECK de coherencia de importes. |
| Cronograma y cobranza | RN-16..RN-25 | `cronograma.js` y `originar_prestamo`; `registrar_pago`, `verificar_pago`, `distribuir_pago` e `imputar_pago_confirmado` (estado de cuota derivado, saldo nunca negativo, imputación más antigua primero, solo capital libera cupo). |
| Mora y escalamiento | RN-26..RN-29 | `sincronizar_mora_prestamo`, `procesar_mora` y disparadores sobre pagos; tabla `eventos_mora` y `expedientes_extrajudicial` sin borrado. |
| Seguridad, idempotencia y auditoría | RN-30..RN-34 | Rol y sucursal desde la sesión (`auth.js`), claves de idempotencia en préstamos/desembolsos/pagos, `auditoria` inmutable y `_shared/auditoria.js`. |
| Empresa | RN-35..RN-36 | `empresas` (RUC único), `registrar_empresa`, `acreditar_representacion_empresa` y cupo por prestatario (DNI o RUC), nunca mezclado con el representante. |
| Moras, sedes y contrato | RN-37..RN-41 | Ausencia de penalidades/moratorios en el modelo; mora derivada por fecha en hora de Lima; catálogo de sedes en `sucursales`; invariabilidad de la TEA y del interés programado en toda la cobranza. |

### 5.2 Criterios de aceptación (CA-01..CA-30)

| CA | Criterio | Evidencia en el sistema |
|---|---|---|
| CA-01 | Roles y sede desde el backend | `quien-soy`; `ProtectedRoute` y servicios usan el perfil del backend. |
| CA-02 | Aislamiento entre sedes; admin global | `assertSucursalPropia` en Edge Functions. |
| CA-03 | Cuenta o sede inactiva no opera | Verificación de perfil activo en `quien-soy` y en cada función. |
| CA-04 | DNI de 8 dígitos verificado y mayoría de edad | `dni-lookup` + `validaciones_identidad`. |
| CA-05 | Un DNI, una ficha; discrepancia bloquea | `personas_naturales.dni` único; `prestatario_incidencias`. |
| CA-06 | Rechazo de documentos no peruanos; vigencia pendiente | Validación estricta de formato; la vigencia del DNI no se declara. |
| CA-07 | RUC único con estado cotejado | `empresas` + `ruc-lookup`. |
| CA-08 | Representante con poder comprobado | `representantes_empresa` y bloqueo en `evaluar_elegibilidad`. |
| CA-09 | Cupo por RUC, no por el DNI del representante | `calcular_exposicion` sobre el prestatario de tipo empresa. |
| CA-10 | Cupo = capital insoluto + reservas; tope 10 000 | `evaluar_elegibilidad` y CHECK de importes. |
| CA-11 | Solo capital libera cupo; bloqueos por mora | `imputar_pago_confirmado` separa capital e interés. |
| CA-12 | Concurrencia de dos sedes no excede el tope | `FOR UPDATE` en `reservar_cupo` (probado en `supabase/tests/hu04_concurrencia.sh`). |
| CA-13 | Principal, plazo y TEA válidos | Validaciones de la función `prestamos` y CHECK de la tabla. |
| CA-14 | Cronograma exacto y TEA invariable | `cronograma.js`; preview y confirmación en `PrestamoForm`. |
| CA-15 | Alta y reserva atómicas e idempotentes | `originar_prestamo` en una sola transacción. |
| CA-16 | Desembolso con evidencia | Tabla `desembolsos` y pantalla `DesembolsosPage`. |
| CA-17 | Doble confirmación rechazada; anulación libera reserva | `UNIQUE(prestamo_id)` y `liberar_reserva`. |
| CA-18 | Abono ≤ deuda, en orden, admite adelanto | `distribuir_pago` y validación de monto en `RegistrarCobro`. |
| CA-19 | Parcial → pagada; el adelanto no altera la TEA | `imputar_pago_confirmado`; `cronograma.js` intacto. |
| CA-20 | Reparto capital/interés; transferencia sin efecto | `pagos_imputaciones`; estado `PENDIENTE_VERIFICACION`. |
| CA-21 | Sin duplicidad, negativos ni sobrepago | Claves de idempotencia y CHECK de monto; saldo nunca negativo. |
| CA-22 | Mora al día siguiente del vencimiento | `sincronizar_mora_prestamo` y tarea diaria. |
| CA-23 | Un expediente extrajudicial por racha | `expedientes_extrajudicial` con `evento_mora_id` único. |
| CA-24 | Abonos posteriores se registran; sin «liquidar» | Flujo de cobranza normal posterior al escalamiento. |
| CA-25 | Expediente con préstamos, cuotas, pagos y saldo | `GET /prestatarios/:id/historial` y `ConsultaPage`. |
| CA-26 | Cupo disponible y motivo de bloqueo | `TarjetaElegibilidad` con mapa de motivos. |
| CA-27 | Historial y expediente inmutables | Disparador de inmutabilidad de auditoría; expediente sin borrado. |
| CA-28 | Auditoría con actor, sede, correlación e idempotencia | `_shared/auditoria.js` y tabla `auditoria`. |
| CA-29 | Pagos confirmados no se borran | `revertir_pago_confirmado` + `pagos_reversiones`. |
| CA-30 | RLS, secretos y respaldo verificable | RLS en todas las tablas; secretos fuera del repositorio; `docs/OPERACION_RESPALDO.md`. |

---

## 6. Estado por Historia de Usuario y tareas

> Las tareas provienen de los issues de GitHub (el archivo `docs/PLAN_TAREAS_POR_HU.md` en `main` quedó truncado y no contiene el desglose). Enlaces: `https://github.com/Setrox1250/Parcial-Agile-I/issues/<n>`.

### Fase 0 — Inicialización y configuración base (issue #1, cerrado, 32/32)

Repositorio y estructura, proyecto Supabase, infraestructura de Edge Functions (helpers `_shared` y `health`), CI/CD con GitHub Actions y documentación mínima. **Sin pendientes.**

### HU-01 — Autenticación y segregación por sucursales (issue #2, cerrado, 37/39)

**Hecho:** Supabase Auth con alta solo por ADMIN, tabla `perfiles` con rol y sucursal y estado activo, edge function `quien-soy`, helpers `requireRole` y `assertSucursalPropia`, gestión de usuarios desde la pantalla de ADMIN, y navegación filtrada por rol.

**Pendiente (2):** ítems de endurecimiento documentados en el issue (completar verificación de RLS del listado de perfiles y una comprobación adicional de RLS para supervisores).

### HU-02 — Identidad de prestatarios naturales (issue #3, cerrado, 44/44)

**Hecho:** tabla de prestatarios con tipo de documento único, `personas_naturales` con DNI único, tablas de incidencias y de validaciones de identidad, edge function `dni-lookup` con consulta real al proveedor (resultado, coincidencia de DNI, nombres completos y mayoría de edad), bloqueo de originación ante discrepancias, y ficha con alertas en la interfaz.

**Cerrada:** se incorporó la política RLS de lectura para identidad, la confirmación explícita antes de elegibilidad y las pruebas unitarias de validación DNI. La vigencia/caducidad del DNI sigue documentada como limitación de alcance en B-01.

### HU-03 — Identidad de empresa peruana (issue #4, cerrado, 26/26)

**Hecho:** tablas `empresas` y `representantes_empresa` con RUC único y cupo separado del representante, edge function `ruc-lookup` que verifica estado ACTIVO y HABIDO, búsqueda automática de representantes por RUC, acreditación de representación con evidencia (`acreditar_representacion_empresa`) y bloqueo de originación empresarial sin representación comprobada.

**Cerrada:** el flujo RUC → representantes → acreditación → elegibilidad cuenta con confirmación explícita y pruebas de los criterios CA-07, CA-08 y CA-09. La decisión operativa sobre el mecanismo definitivo de poderes continúa registrada en **B-07**.

### HU-04 — Elegibilidad crediticia y cupo global (issue #5, cerrado, 28/29)

**Hecho:** RPCs de exposición, elegibilidad, reserva y liberación de cupo; concurrencia serializada por prestatario; derivación de clasificación y bloqueos desde los hechos; tarjeta de elegibilidad con desglose por préstamo y bloqueo de originación. Incluye la corrección de privilegios de ejecución de estas RPC (retiro de `anon` y `authenticated`).

**Pendiente (1):** ítem de verificación documental en el issue.

### HU-05 — Préstamo TEA 30 % y cronograma (issue #6, cerrado, 32/32)

**Hecho:** motor financiero en `cronograma.js` (tasa mensual derivada de la TEA, método francés, cierre de centavos en la última cuota, uso de decimales y fechas por mes calendario), tabla de cuotas con estado derivado, `originar_prestamo` atómico con reserva de cupo, y originación en dos pasos en el frontend con previsualización y confirmación. **Sin pendientes.**

### HU-06 — Confirmación de desembolso (issue #7, cerrado, 22/22)

**Hecho:** tabla de desembolsos con registro único por préstamo, `confirmar_desembolso` atómico (registra evidencia y pasa a `ACTIVO`), anulación previa con liberación de reserva, rechazo de la doble confirmación y pantalla de desembolsos con método, referencia y confirmación explícita. **Sin pendientes.**

### HU-07 — Cobranza parcial y adelanto de cuotas (issue #8, cerrado, 36/36)

**Hecho:** tablas de pagos y de imputaciones con reparto capital/interés, estados y reglas de medio/referencia, `registrar_pago`, `verificar_pago`, `distribuir_pago` e `imputar_pago_confirmado` (bloqueos, orden cronológico, saldo exacto y sin sobrepago), cierre automático del préstamo al pagarse todas las cuotas, y flujo de cobro en tres pasos reutilizado en Cobranzas y en el expediente 360. **Sin pendientes.**

### HU-08 — Mora y expediente extrajudicial (issue #9, cerrado, 27/27)

**Hecho:** tablas de eventos de mora y expedientes, motor de mora con detección desde el día siguiente al vencimiento en hora de Lima, apertura y cierre de rachas, escalamiento único al año de mora continua, tarea diaria programada con reintentos (`ejecuciones_mora`), derivación del estado del cliente hacia la elegibilidad y pantalla de mora con expedientes. **Sin pendientes.**

### HU-09 — Consultas e historial global (issue #10, cerrado, 21/21)

**Hecho:** búsqueda global por DNI o RUC, directorio con filtros, respuesta limitada por permisos, expediente consolidado con préstamos, cuotas y saldos derivados de imputaciones confirmadas, pagos confirmados con su reparto, cupo disponible con motivos de bloqueo y bloque de expediente extrajudicial inmutable; en el frontend, buscador global en el layout y ficha con pestañas y filas expandibles. **Sin pendientes.**

### HU-10 — Control de operaciones y auditoría (issue #11, cerrado, 25/25)

**Hecho:** tabla de auditoría con actor, rol, sede, acción, entidad, correlación y resultado; disparadores de registro e inmutabilidad; helper transversal `auditar()` y propagación de la correlación desde el frontend; reversión compensatoria de pagos con motivo obligatorio y auditoría; depuración con retención mínima de un año; consulta solo para ADMIN con exportación CSV; y verificación de que ninguna tabla usa la clave de servicio desde el cliente.

**Cerrada:** la auditoría, la inmutabilidad, la reversión compensatoria, la retención y la consulta administrativa quedaron implementadas y verificadas. El procedimiento de backup/restore permanece documentado como práctica operativa, fuera de los criterios de aceptación del sprint.

### Issue #16 — Seguimiento de pendientes arrastrados (abierto, 0/17)

Backlog consolidado con decisiones de negocio aún abiertas y tareas de endurecimiento de las HUs siguientes. HU-02, HU-03 y HU-10 ya fueron cerradas en sus issues respectivos; este issue conserva únicamente el seguimiento transversal.

---

## 7. Issues y pull requests de GitHub

| Issue | Título | Estado | Foco |
|---|---|---|---|
| #1 | [Fase 0] Inicialización del repositorio y configuración base | Cerrado | Estructura, Supabase, CI/CD |
| #2 | [HU-01] Autenticación y segregación por sucursales | Cerrado | Auth, perfiles, RLS |
| #3 | [HU-02] Identidad de prestatarios naturales | Cerrado | DNI, incidencias, tests |
| #4 | [HU-03] Identidad de empresa peruana | Cerrado | RUC, representación (B-07) |
| #5 | [HU-04] Elegibilidad crediticia y cupo global | Cerrado | Cupo, concurrencia |
| #6 | [HU-05] Préstamo TEA 30 % y cronograma | Cerrado | Motor financiero |
| #7 | [HU-06] Confirmación de desembolso | Cerrado | Evidencia, atomicidad |
| #8 | [HU-07] Cobranza parcial y adelanto de cuotas | Cerrado | Imputación, idempotencia |
| #9 | [HU-08] Mora y expediente extrajudicial | Cerrado | Mora, cron |
| #10 | [HU-09] Consultas e historial global | Cerrado | Búsqueda, expediente 360 |
| #11 | [HU-10] Control de operaciones y auditoría | Cerrado | Auditoría y reversión |
| #16 | Seguimiento: cierre de pendientes arrastrados | Abierto | Backlog consolidado |

**Pull requests:** del #12 al #29 cubren la construcción por HU y la renovación visual del frontend; #30 y #32 integran mejoras de estados, cobros desde el expediente y flujos por pasos; #31 corresponde al trabajo del expediente 360 y quedó cerrado sin fusionar porque su contenido ya ingresó a `main` mediante el merge `dd64c2a` y la integración `ec32ff0`.

---

## 8. Decisiones abiertas y bloqueos

| Código | Decisión pendiente | Efecto actual |
|---|---|---|
| B-01 | Vigencia/caducidad del DNI | El sistema no verifica ni declara la vigencia; se documenta como limitación. |
| B-02 | Cobranza y derecho legal de prepago de capital | El adelanto de cuotas conserva el interés pactado; sin prepago extraordinario. |
| B-03 | Interpretación de «30 días» (intervalo de cuota y ausencia de gracia) | Se aplica mora desde el día siguiente al vencimiento y fechas por mes calendario. |
| B-04 | Ratificación del método de amortización | Se implementó el método francés con mes calendario (propuesta técnica). |
| B-05 | Criterios de elegibilidad para un segundo préstamo (cliente «regular») | Se aplica la derivación actual a partir de mora y préstamos activos. |
| B-06 | Lista definitiva de sucursales | El catálogo actual es provisional (Chimbote, Chiclayo, Trujillo, Tumbes, Piura). |
| B-07 | Mecanismo aceptado para comprobar poderes del representante | Con la acreditación sin evidencia válida, la originación empresarial queda bloqueada (CA-08). |
| B-08 | Responsable y procedimiento del expediente extrajudicial | El expediente se abre y se registra, pero no hay circuito formal de cierre. |
| B-09 | Condiciones de costo cero de los proveedores y de Supabase | Se opera dentro de las cuotas gratuitas, sin SLA. |

**Bloqueos de la Definición de Preparado:** vigencia del DNI sin fuente, autoridad del representante sin validar, convención financiera sin ratificar y respaldo jurídico del prepago.

---

## 9. Hallazgos y pendientes técnicos

- El estado `CERRADO` del expediente extrajudicial no tiene un camino de producción que lo establezca: los expedientes se abren pero no se cierran desde la aplicación.
- El valor `REGISTRADO` del estado de pago es inalcanzable: las reglas de medio y estado solo permiten pagos confirmados o pendientes de verificación, por lo que ese valor por defecto está muerto.
- La lectura de mora reprocesa el proceso por lote en cada consulta; es una reconciliación deliberada, pero acopla la lectura a un proceso de fondo.
- La clave de idempotencia de pagos es opcional en la API: si un cliente no la envía, un reintento podría duplicar el cobro.
- La edición de préstamos pendientes se añadió y se retiró dos migraciones después: la edición de condiciones no está disponible.
- Los límites de consultas a proveedores de identidad son por instancia y en memoria; no son compartidos entre ejecuciones.
- La verificación de vigencia del DNI sigue pendiente (B-01) y queda explícita en la interfaz de identidad.
- El desglose de tareas por HU no vive en el repositorio (`docs/PLAN_TAREAS_POR_HU.md` quedó truncado en `main`); la trazabilidad de tareas se mantiene en los issues de GitHub.

---

## 10. Pruebas y verificación

| Nivel | Recurso | Cobertura |
|---|---|---|
| Unitarias (Deno) | `supabase/functions/**/*.test.js` (10 archivos) | Helpers de autenticación, auditoría, cronograma, RUC y DNI; validadores de desembolso, elegibilidad, pagos, préstamos y prestatarios. |
| Integración SQL/CLI | `supabase/tests/` (10 scripts) | Identidad/RLS, representación, concurrencia y elegibilidad, originación, desembolso, pagos, mora y auditoría. |
| Manual guiada | `docs/GUIA_PRUEBAS.md` (8 flujos) | Acceso y roles, identidad y nuevo crédito, empresa, expediente 360, desembolso, cobranza, mora y auditoría/idempotencia. |
| Datos de demostración | `supabase/seed-demo.sql` | Personas y empresas con UUID reservados: cliente nuevo, préstamo pendiente de desembolso, préstamo activo con transferencia pendiente, pago parcial en efectivo, mora abierta, cliente extrajudicial, préstamo pagado, empresa con representante y empresa bloqueada. |
| CI | `.github/workflows/ci.yml` | Ejecución de pruebas y verificación en cada cambio. |

**Verificación ejecutada sobre `main` @ `81bb307`:**

- Deno/Edge Functions: `62 passed | 0 failed`.
- Frontend: `npm run lint && npm run build` completado correctamente. Persisten advertencias no bloqueantes de lint y de tamaño de bundle.
- SQL: pruebas de HU-02, HU-03 y HU-10 ejecutadas contra la base local; `supabase db lint --local` completado correctamente con advertencias preexistentes.
- Bundle de Edge Functions: DNI, RUC y representantes compilados correctamente.
- Backup/restore: procedimiento documentado como práctica operativa; no forma parte de los pendientes de HU-10.

**Datos demo más útiles:** DNI 99000001 (cliente nuevo), 99000003 (préstamo activo con transferencia pendiente), 99000005 (mora abierta), 99000006 (extrajudicial), 99000007 (pagado); RUC 20131312955 (empresa con representante) y 20123456786 (empresa sin representación, bloqueada).

---

## 11. Operación

- **Despliegue del frontend:** build con Vite y publicación en el hospedaje estático configurado.
- **Despliegue de funciones:** automático al integrar cambios en `supabase/functions/**` sobre `main` (workflow `deploy-supabase.yml`), o manual con la CLI de Supabase.
- **Variables de entorno (solo nombres):** frontend `VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY`, `VITE_MOCK_DNI`, `VITE_MOCK_RUC`; CI/CD `SUPABASE_ACCESS_TOKEN`, `SUPABASE_PROJECT_REF`; funciones `SCRALL_API_KEY`, `APISPERU_API_KEY`, `JSONPE_API_TOKEN`; inyectadas `SUPABASE_URL`, `SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY`.
- **Respaldo y restauración (`docs/OPERACION_RESPALDO.md`):** volcado de la base enlazada a un medio cifrado y fuera del repositorio, con bitácora (fecha, responsable, huella SHA-256, ubicación); restauración siempre en base de prueba; se ejecuta antes de migraciones sensibles y después de cada entrega relevante. Nunca se versionan volcados, credenciales ni archivos de entorno.

---

## 12. Anexos

### 12.1 Migraciones versionadas (26)

| # | Migración | Aporte |
|---|---|---|
| 1 | `create_sucursales` | Catálogo de sedes. |
| 2 | `create_perfiles` | Perfiles con rol y sucursal. |
| 3 | `seed_sucursales` | Sedes iniciales (provisional). |
| 4 | `rls_base` | RLS de sedes y perfiles. |
| 5 | `create_prestatarios` | Prestatarios e incidencias. |
| 6 | `create_prestamos` | Préstamos e invariantes de importes. |
| 7 | `create_mora_extrajudicial` | Eventos de mora y expedientes. |
| 8 | `funciones_elegibilidad_cupo` | Exposición, elegibilidad y cupo. |
| 9 | `hu03_empresas_subtipos` | Personas, empresas, representantes y validaciones. |
| 10 | `hu05_cuotas_originacion` | Cuotas y originación. |
| 11 | `hu06_desembolsos` | Desembolsos y confirmación. |
| 12 | `fix_rpc_privilegios_anon` | Retiro de privilegios de ejecución al cliente. |
| 13 | `hu07_pagos` | Pagos y estados. |
| 14 | `hu07_pagos_imputacion` | Imputaciones y vista de totales. |
| 15 | `fix_imputar_pago_confirmado_cuota_id` | Corrección de la imputación y cierre del préstamo. |
| 16 | `hu08_mora_extrajudicial` | Motor de mora, escalamiento y tarea diaria. |
| 17 | `hu10_auditoria` | Auditoría, inmutabilidad y reversión. |
| 18 | `hu08_reintentos_mora` | Reintentos del proceso de mora. |
| 19 | `hu10_completar_auditoria` | Resultado de auditoría y depuración. |
| 20 | `hu10_fix_check_pagos_reversados` | Ajuste del estado de pagos revertidos. |
| 21 | `hu03_acreditar_representacion` | Acreditación de representación con evidencia. |
| 22 | `hu03_bloquear_originacion_representante` | Bloqueo por representación no comprobada. |
| 23 | `sincronizar_estado_cliente` | Estado del cliente derivado de los hechos. |
| 24 | `editar_prestamo_pendiente` | Edición de préstamos pendientes (retirada luego). |
| 25 | `quitar_edicion_prestamo_pendiente` | Retiro de la edición de préstamos. |
| 26 | `hu02_rls_lectura_identidad` | Política de lectura controlada para identidad y pruebas RLS de HU-02. |

### 12.2 Mapa de carpetas

```
docs/                      Especificación, plan, guía de pruebas, respaldo y este documento
frontend/src/              Aplicación React (pages, components, services, utils, context)
supabase/functions/        Edge Functions (una carpeta por recurso) y helpers en _shared/
supabase/migrations/       Migraciones SQL
supabase/tests/            Pruebas de integración SQL/CLI
supabase/seed-demo.sql     Datos de demostración
.github/workflows/         CI y despliegue de funciones
```

### 12.3 Comandos útiles

```bash
# Frontend
cd frontend && npm install && npm run dev      # desarrollo en http://localhost:5173
cd frontend && npm run lint && npm run build   # verificación local

# Backend / base de datos
supabase start                                 # entorno local
supabase functions serve                       # funciones en local
supabase db push                               # aplicar migraciones
```

> La migración 26 está versionada en el repositorio y fue validada localmente. Su aplicación en el proyecto remoto debe verificarse antes del cierre productivo.

---

*Documento actualizado a partir del estado de `main` @ `81bb307` (19/10/2026), de la especificación `SPRINT_01_PRESTAMOS_MULTISUCURSAL_v1.4.md` y de los issues #1–#16 del repositorio.*
