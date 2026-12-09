# Guía técnica de aceptación — Sprint 1

## 1. Objetivo y alcance

Esta guía permite evaluar el incremento del Sprint 1 contra los criterios **CA-01 a CA-30** y casos **CP-01 a CP-30** de [`SPRINT_01_PRESTAMOS_MULTISUCURSAL_v1.4.md`](SPRINT_01_PRESTAMOS_MULTISUCURSAL_v1.4.md). Se evalúa el sistema funcionando: interfaz, autorización del backend, persistencia, estados financieros y auditoría.

La guía no contiene DNI, RUC, nombres, cuentas ni UUID de clientes. Durante la ejecución se seleccionan registros existentes y autorizados en el entorno de prueba. No se deben copiar datos personales a esta guía, capturas, tickets o repositorio.

## 2. Reglas de seguridad y datos

1. Ejecutar operaciones que creen o cambien préstamos, desembolsos, pagos, mora, representantes o usuarios únicamente en un proyecto **QA/staging** aprobado y aislado de producción.
2. Usar los datos persistidos que ya existan en ese proyecto. No activar `VITE_MOCK_DNI` ni `VITE_MOCK_RUC`; verificar la identidad mediante los proveedores reales configurados y aprobados para QA.
3. No ejecutar seeds, migraciones manuales ni SQL de prueba contra producción. El repositorio no contiene `supabase/seed-demo.sql`.
4. Si el entorno no contiene un registro con el estado requerido, marcar ese caso como **BLOQUEADO: dato no disponible**. No inventar identificadores ni forzar estados sobre clientes reales.
5. Antes de ejecutar, confirmar con el responsable de QA que el entorno y los datos están autorizados. Para pruebas con información real, usar solo la mínima necesaria, limitar acceso y no guardar documentos ni respuestas completas de proveedores como evidencia.
6. La verificación negativa (DNI inexistente, discrepancia, RUC no habido, cuenta/sede inactiva) solo se ejecuta con casos aprobados por el proveedor o QA. No enviar documentos arbitrarios a servicios reales.

### Selección de datos al ejecutar

Desde la aplicación, identificar y anotar **solo alias de prueba** (por ejemplo, `P-01`, `E-01`, `L-01`) en una hoja de control privada del entorno QA. No incluir en la hoja nombres, documentos ni valores de identificación. Seleccionar:

- dos usuarios activos con roles y sedes diferentes, más un administrador;
- un prestatario con ficha vigente y sin préstamo, uno con préstamo reservado, uno activo y uno pagado;
- cuando existan, prestatarios con pago parcial, transferencia pendiente, mora abierta y expediente extrajudicial;
- una empresa activa/habida con representante acreditado y, si ya existe, una empresa sin facultades acreditadas;
- dos sedes activas para concurrencia y una cuenta/sede inactiva para rechazos.

Registrar para cada alias el estado inicial y la sede, sin incluir PII. Si no existen todos los estados, reportar la cobertura alcanzada y bloquear los casos faltantes.

## 3. Preparación y condiciones de entrada

- Confirmar versión/commit desplegado, URL del entorno QA, migraciones aplicadas y estado de proveedores reales.
- Confirmar que el build usa la URL y claves públicas del proyecto QA; las claves privadas del proveedor permanecen como secretos del backend.
- Abrir una sesión por rol para probar permisos. No reutilizar una sesión de administrador al evaluar un supervisor.
- Guardar estado inicial de cada alias: estado de ficha, capital insoluto, reservas, préstamos/cuotas/pagos relacionados y sede. Usar solo vistas autorizadas de la app o reportes QA aprobados.
- Definir quién restaurará el estado del entorno QA al terminar. No restaurar eliminando historia financiera; usar el procedimiento de respaldo/restauración aprobado.

**No empezar** si el ambiente apunta a producción, no se puede distinguir el proyecto Supabase, falta autorización de QA, o los proveedores reales no están configurados.

## 4. Casos de aceptación

En cada caso registrar: ID, alias usados, rol, resultado esperado, resultado observado, referencia no sensible a evidencia y estado `PASS`, `FAIL` o `BLOCKED`. No adjuntar DNI/RUC, nombres, tokens, cabeceras, payloads completos ni secretos.

### A. Acceso, roles y aislamiento

| Prueba | Criterios | Procedimiento y resultado esperado |
|---|---|---|
| A1 | CA-01 | Iniciar sesión con usuarios activos. El backend deriva identidad, rol y sede de la sesión; cambiar datos enviados desde el navegador no eleva permisos. |
| A2 | CA-02, CP-27 | Con supervisor de sede A, intentar consultar y modificar un préstamo asignado a sede B. Lectura restringida según política y toda mutación denegada por API/BD. Confirmar que ADMIN autorizado tiene alcance global. |
| A3 | CA-03, CP-29 | Con cuenta o sede inactiva, intentar iniciar sesión u originar según corresponda. La operación se rechaza y no deja filas/reservas. |
| A4 | regla de aplicación de Usuarios | Intentar desactivar el usuario autenticado. Debe rechazarse si esa es la regla implementada; contrastar con criterio formal del Sprint, ya que CA-01..30 no especifica esta regla. |

### B. Identidad de persona

| Prueba | Criterios | Procedimiento y resultado esperado |
|---|---|---|
| B1 | CA-04, CP-01 | Ingresar en el flujo de identidad un DNI real autorizado para QA. La consulta usa el proveedor real; valida ocho dígitos, coincidencia del documento y mayoría de edad; crea o reutiliza una sola ficha sin transcribir nombres manualmente. |
| B2 | CA-05, CP-04 | Usar un caso real de discrepancia previamente autorizado/disponible. Debe bloquear nueva originación y evitar una ficha duplicada. Si no hay caso real ni sandbox, marcar BLOCKED. |
| B3 | CA-06, CP-02..05 | Verificar rechazo ante documento no verificable/vencido cuando el proveedor lo permita, documento no encontrado, error/429 y tipos de documento fuera del alcance. No afirmar vigencia si la fuente no la entrega; la especificación indica que esta capacidad está pendiente con Scrall Básico. |

### C. Identidad empresarial y representación

| Prueba | Criterios | Procedimiento y resultado esperado |
|---|---|---|
| C1 | CA-07, CP-06 | Consultar RUC real autorizado. Razón social y estado ACTIVO/HABIDO deben cotejarse con fuente aprobada; el RUC no se duplica. |
| C2 | CA-08, CP-06..07 | En una empresa con representación ya acreditada, comprobar vínculo a persona con DNI validado y evidencia aprobada de facultades. En una empresa sin acreditación, la originación se bloquea. La consulta opcional de proveedor de representantes no equivale a comprobar poderes. |
| C3 | CA-09 | Revisar cupo, deuda y préstamos de la empresa. Deben pertenecer al RUC; el historial del representante no se mezcla. |

### D. Elegibilidad, cupo y concurrencia

| Prueba | Criterios | Procedimiento y resultado esperado |
|---|---|---|
| D1 | CA-10, CP-11 | Para un prestatario con exposición/reservas conocidas en QA, comprobar capital insoluto activo más reservas contra el límite global de S/ 10 000. Al alcanzar el límite, disponible S/ 0 y nueva originación rechazada. |
| D2 | CA-11, CP-12..15 | Comprobar que solo capital amortizado libera cupo, no intereses. Fichas MOROSA y EXTRAJUDICIAL bloquean nuevas operaciones; un segundo préstamo requiere estado REGULAR según la regla aprobada. |
| D3 | CA-12, CP-16 | Ejecutar dos reservas concurrentes desde sedes distintas en QA. El total comprometido no debe exceder S/ 10 000; la operación perdedora debe fallar de forma atómica, sin reserva huérfana. |

### E. Originación, tasa y cronograma

| Prueba | Criterios | Procedimiento y resultado esperado |
|---|---|---|
| E1 | CA-13, CP-08..09 | En QA, probar límites de plazo 1 y 60 aceptados; 0 y 61 rechazados. Principal positivo aceptado sin mínimo comercial adicional; cero y negativos rechazados. |
| E2 | CA-14, CP-10 | Capturar cronograma antes de confirmar: TEA 30 % fija, periodicidad, fechas, capital, interés, total y redondeo reproducibles con la convención financiera aprobada. No asumir método de amortización si sigue pendiente de aprobación. |
| E3 | CA-15 | Originar una solicitud y verificar atomicidad/idempotencia: queda PENDIENTE_DESEMBOLSO, no crea deuda activa antes del desembolso, y un fallo no deja ficha/reserva parcial. Reenvío idéntico no duplica filas. |

### F. Desembolso

| Prueba | Criterios | Procedimiento y resultado esperado |
|---|---|---|
| F1 | CA-16 | Confirmar una entrega QA con método y referencia según corresponda. El registro conserva monto, actor, sede y fecha; el préstamo pasa a ACTIVO. |
| F2 | CA-17 | Repetir confirmación del mismo préstamo: no crea una segunda evidencia. Anular un pendiente antes de entregar: pasa a ANULADO_SIN_DESEMBOLSO y libera la reserva. |

### G. Pagos, imputación e idempotencia

| Prueba | Criterios | Procedimiento y resultado esperado |
|---|---|---|
| G1 | CA-18, CA-20, CP-20 | En QA, registrar efectivo sobre préstamo ACTIVO: monto positivo, no superior a deuda programada pendiente, imputación por orden de cuota. Transferencia no verificada queda pendiente y no reduce saldo ni libera cupo. |
| G2 | CA-19, CP-17 | Registrar dos abonos parciales. La cuota permanece PARCIAL hasta completar su importe y luego PAGADA; ambos pagos y saldos quedan exactos. |
| G3 | CA-19, CP-18..19A | Cubrir cuotas adelantadas. Se conserva la TEA de 30 %, interés programado y cronograma original; no se recalculan intereses por adelantar cuotas. |
| G4 | CA-21, CP-26, CP-28 | Verificar rechazo de monto inválido/excedente, pagos duplicados y doble cobro. Reenvío exacto con la misma clave idempotente produce una sola confirmación e imputación. Al pagar todas las cuotas, el préstamo pasa a PAGADO y conserva historial. |
| G5 | CA-20 | Confirmar una transferencia desde la cola; solo entonces se imputa y actualiza saldo/cupo. Rechazar otra: no imputa. |

### H. Mora y extrajudicial

| Prueba | Criterios | Procedimiento y resultado esperado |
|---|---|---|
| H1 | CA-22, CP-21..22 | Comparar una cuota que vence hoy con la misma cuota al día siguiente, conservando la zona horaria América/Lima. No hay mora en el día de vencimiento; al día siguiente con saldo pendiente, ficha MOROSA y bloqueo global. |
| H2 | CA-23, CP-23..24 | Verificar una racha continua de un año calendario: genera un único expediente extrajudicial. Si se regulariza antes del año, cierra la racha y no escala. Requiere datos históricos autorizados en QA; no alterar fechas en producción. |
| H3 | CA-24, CP-25 | Tras escalar, confirmar que la deuda permanece y no existe liquidación automática. Pagos posteriores se registran y el historial del expediente no se borra. |

### I. Consulta e historial

| Prueba | Criterios | Procedimiento y resultado esperado |
|---|---|---|
| I1 | CA-25 | Consultar prestatarios existentes por DNI/RUC y comprobar préstamos, sede, fechas, principal, plazo, tasa, cuotas, pagos confirmados y saldo frente al registro autorizado. |
| I2 | CA-26 | Verificar cupo global disponible y motivos de bloqueo; supervisor ve únicamente el detalle permitido por sede/rol. |
| I3 | CA-27 | Revisar pagos y expedientes históricos. Los registros se mantienen auditables y no se borran al cambiar estados. |

### J. Auditoría, reversión y continuidad

| Prueba | Criterios | Procedimiento y resultado esperado |
|---|---|---|
| J1 | CA-28 | Comprobar eventos de originación, desembolso, pago, verificación, mora y acreditación: actor, sede, fecha, operación, correlación/idempotencia. No registrar PII innecesaria. |
| J2 | CA-29 | Revertir un pago de prueba por el mecanismo autorizado. El pago original permanece y se crea movimiento compensatorio; no se borra historia. |
| J3 | CA-30 | Verificar políticas RLS, protección de secretos y evidencia reciente de respaldo **y restauración**. La existencia de un backup sin prueba de restauración no satisface el criterio. |
| J4 | CP-30 | En Sprint Review, repetir el flujo aprobado desde identidad hasta consulta del resultado en el entorno funcionando y registrar versión/commit. |

## 5. Resultado y reporte

Cada caso termina como:

- **PASS:** evidencia observable satisface el resultado esperado.
- **FAIL:** contradicción reproducible; reportar pasos, rol, versión y referencia de evidencia sin datos personales.
- **BLOCKED:** falta dato real autorizado, proveedor, permiso, entorno QA o dependencia de negocio.
- **NOT RUN:** no se ejecutó; no cuenta como aprobado.

El Sprint 1 no se declara aceptado por porcentaje de pantallas. Adjuntar matriz CA/CP con estado y defectos. Los criterios no comprobados, incluyendo vigencia de DNI si la fuente no la informa, método financiero pendiente o restauración no ensayada, se reportan como brechas y no se sustituyen con datos inventados.

## 6. Límites de esta guía

No se pudo consultar el proyecto Supabase ni verificar qué prestatarios reales existen. Por eso la guía no afirma que haya registros disponibles para cada estado ni incluye identificadores personales. Los registros se seleccionan directamente en el entorno autorizado al ejecutar, usando alias privados. El código actual tampoco incluye `supabase/seed-demo.sql`; no seguir instrucciones de una versión anterior que pidan ejecutarlo.
