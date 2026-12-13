# Parcial-Agile-I — Sistema de Préstamos Multisucursal

MVP del Sistema de Préstamos Multisucursal (Sprint 01).

## Stack

| Capa | Tecnología |
|---|---|
| Frontend | React + Vite + JavaScript |
| Backend | Supabase Edge Functions (Deno/JS) |
| Datos | Supabase PostgreSQL |
| Auth | Supabase Auth |
| Identidad DNI | Scrall `reniec_basico` |
| Control de versiones | GitHub |

## Estructura del proyecto

```
.
├── frontend/                  # React + Vite (JavaScript)
│   └── src/
│       ├── components/
│       ├── pages/
│       ├── services/          # Cliente HTTP / Supabase JS
│       └── utils/
├── supabase/
│   ├── config.toml            # Configuración del Supabase CLI
│   ├── functions/             # Edge Functions (Deno/JS)
│   │   ├── _shared/           # CORS, respuestas, cliente admin, auth (rol/sucursal)
│   │   └── health/            # Plantilla + verificación de despliegue
│   └── migrations/            # Migraciones SQL
├── .github/workflows/
│   ├── ci.yml                 # Lint + build frontend + chequeo Deno de funciones
│   └── deploy-supabase.yml    # Despliegue automático de funciones en push a main
└── docs/                      # Especificación y guías versionadas
```

## Ejecución local

### Frontend (puerto 5173)

```bash
cd frontend
npm install
cp ../.env.example .env   # completar con los valores de tu proyecto Supabase
npm run dev
```

### Demostración de préstamos en la web

En una base de evaluación con el modo demo activo, **Nuevo crédito** y
**Empresa** permiten continuar sin revisión presencial y elegir una fecha
desde el 01/01/2000 hasta hoy en Lima. Se conservan la validación de identidad,
la acreditación del representante, el cupo y los bloqueos por deuda.

En **Fechas de prueba**, elige **Vence hoy** (hace 30 días), **1 día de mora**
(hace 31 días) o **Judicial** (hace 400 días). En el cronograma, elige el medio de entrega y pulsa
**Confirmar préstamo y desembolso** una sola vez. El efectivo requiere una caja
abierta con saldo suficiente. Para transferencias, registra el número de operación.
El administrador usa transferencia. La aplicación registra la entrega sin enviar
dinero a través de un banco. **Desembolsos** muestra el historial.

El último caso abre un expediente extrajudicial y aparece
solo al buscar al cliente en **Resumen**. Usa clientes distintos si la mora
del primer préstamo bloquea otra solicitud.

El modo demo (`public.configuracion_originacion.modo_demo`) queda **activo de forma
permanente** (migración `20261214120000`): el profesor pidió poder originar préstamos
con bastante antigüedad para probar mora, colores y judiciales. Si algún día se
quiere volver al cotejo presencial y a la fecha de hoy obligatoria, basta
`UPDATE public.configuracion_originacion SET modo_demo = false;` y recargar la web;
los préstamos registrados y las revisiones previas se conservan.

### Demo local de originación

Con Docker en ejecución, inicia la base aislada y carga el DNI de prueba:

```bash
./scripts/revision-local.sh --dni-demo
```

En **Nuevo crédito**, busca el DNI de prueba 12345678. En esta base puedes
continuar sin cotejo presencial y elegir una fecha de originación anterior
a hoy. La cuota vence 30 días después de la fecha seleccionada.

### Edge Functions

Requiere el [Supabase CLI](https://supabase.com/docs/guides/cli):

```bash
supabase start            # stack local (Postgres + Auth + functions)
supabase functions serve  # sirve funciones en http://localhost:54321/functions/v1/*
curl http://localhost:54321/functions/v1/health
```

Para usar los proveedores configurados en el archivo local `.env`, sirve las
funciones con `npx supabase functions serve --env-file .env`. En el frontend,
`VITE_SUPABASE_URL` y `VITE_SUPABASE_ANON_KEY` deben apuntar al proyecto local;
los secretos de proveedores nunca van en variables `VITE_`.

### Flujos de demostración

- El asesor abre **Mi caja** con un monto inicial. Los desembolsos y cobros en
  efectivo afectan su saldo; las transferencias no afectan el efectivo.
- En **Reposiciones**, el asesor solicita; el administrador registra el monto y
  código Hermes, y el asesor registra cada recepción y su precinto. Una entrega
  incompleta permanece parcial hasta recibir el faltante. El límite de S/ 50 000
  se comprueba al enviar; si el saldo cambia mientras el dinero está en tránsito,
  se registra el efectivo efectivamente recibido sin descartarlo. Los avisos son
  internos; el código Hermes se registra manualmente, sin integración externa.
- El DNI se consulta por el proveedor y se revisa presencialmente cada día de
  originación. La revisión manual de la fecha impresa no acredita cancelaciones
  ni vigencia registral en línea. Para empresas se requiere además acreditar las
  facultades del representante.
- **Propuesta pendiente de confirmar con el profesor:** DNI y RUC 10 del mismo
  titular comparten cupo, mora y bloqueos. Para RUC 20, la deuda y el cupo son
  de la empresa; cada préstamo empresarial registra al representante que actuó
  y una copia de su acreditación. No implica garantía personal. Los préstamos
  históricos sin representante identificado no se atribuyen automáticamente.
- Desde el expediente se puede descargar un borrador PDF con los datos y el
  cronograma. No acredita firmas y requiere revisión de los términos legales.

Las pruebas SQL de `supabase/tests/` que terminan en `ROLLBACK` no conservan
sus datos. Las pruebas de concurrencia autocontenidas son
`python3 supabase/tests/cupo_concurrencia.py` y
`python3 supabase/tests/cupo_dni_ruc10_concurrencia.py` y
`python3 supabase/tests/caja_concurrencia.py`; requieren Docker local y limpian
únicamente sus propios registros de prueba.

## Pasarelas de pago

La función `pasarela` ofrece cada pasarela que tenga sus dos llaves configuradas.
Mercado Pago es la principal (tarjeta y Yape en línea) y Culqi queda de respaldo
(solo tarjeta). Efectivo, Yape con número de operación y transferencia no
dependen de ninguna pasarela.

Además, para clientes sin RUC se integran **Flow Perú** (QR interoperable de Yape,
banca móvil y agentes/PagoEfectivo, con confirmación asíncrona) y **ValidApi**
(validación del voucher de una transferencia BCP/Interbank, que deja el pago
`CONFIRMADO` sin intervención manual si el voucher es válido). La guía de alta y
las migraciones pendientes están en [`docs/PAGOS_FLOW_VALIDAPI.md`](docs/PAGOS_FLOW_VALIDAPI.md).

| Secreto | Uso |
|---|---|
| `MERCADOPAGO_ACCESS_TOKEN`, `MERCADOPAGO_PUBLIC_KEY` | Mercado Pago |
| `CULQI_SECRET_KEY`, `CULQI_PUBLIC_KEY` | Culqi |
| `PASARELA_PROVEEDORES` (opcional) | Limita u ordena, p. ej. `culqi` retira Mercado Pago |
| `FLOW_API_KEY`, `FLOW_SECRET_KEY`, `FLOW_API_URL`, `FLOW_PAYMENT_METHOD`, `FRONTEND_URL` | Flow Perú |
| `VALIDAPI_API_KEY`, `VALIDAPI_CONFIG_BCP`, `VALIDAPI_MODEL_BCP`, `VALIDAPI_CONFIG_INTERBANK`, `VALIDAPI_MODEL_INTERBANK` | ValidApi (vouchers) |

Plan de emergencia sin cuenta de pasarela: `PASARELA_PROVEEDORES=simulada` ofrece
un cobro con tarjeta de demostración. No mueve dinero, la referencia empieza con
`SIM-` y nunca se activa si no se la nombra. Con
`PASARELA_PROVEEDORES=mercadopago,simulada` aparecen las dos.

## Fondo por sucursal

Cada sucursal presta de `sucursales.capital_asignado` (S/ 50 000 por defecto); los
cobros confirmados lo reponen. Inicio muestra el disponible de cada sucursal
(ADMIN y SUPERVISOR_FINANCIERO).

Pruebas con las credenciales de prueba de Mercado Pago (Perú):

- Yape: celular `111111111`, código `123456` (aprobado); `111111113` simula saldo insuficiente.
- Tarjeta: `5031 7557 3453 0604`, CVV `123`, vence `11/30`, titular `APRO` (aprobado) u `OTHE` (rechazado), documento `123456789`.

En local, poner los secretos en `supabase/functions/.env` (ignorado por git) y
reiniciar las funciones.

## Despliegue (Supabase CLI)

### Una vez por proyecto

1. Crear proyecto en supabase.com y obtener el **Reference ID** (Project Settings → General).
2. Crear un [Access Token](https://supabase.com/dashboard/account/tokens).
3. Configurar secrets en GitHub (Settings → Secrets and variables → Actions):
   - `SUPABASE_ACCESS_TOKEN`
   - `SUPABASE_PROJECT_REF`
4. Crear el environment `supabase` en el repo (Settings → Environments).
5. Setear secrets de funciones (ej. Scrall):

```bash
supabase secrets set SCRALL_API_KEY=... --project-ref TU-REF
supabase secrets set JSONPE_API_TOKEN=... --project-ref TU-REF
```

La búsqueda de representante legal es opcional y usa la API específica de JSON.pe
(`POST /api/ruc/representantes`); no reemplaza la consulta RUC de APISPERU. Obtén
el token del proveedor y guárdalo como secreto de Supabase, nunca en `frontend/.env`.
La respuesta solo sugiere nombre y DNI: el DNI debe validarse en HU-02 y las
facultades deben comprobarse y acreditarse en el flujo existente.

### Despliegue automático

Al hacer push a `main` que cambie `supabase/functions/**`, el workflow
`deploy-supabase.yml` ejecuta `supabase functions deploy` con el project-ref configurado.
También puede lanzarse manualmente desde la pestaña Actions (`workflow_dispatch`).

### Despliegue manual

```bash
supabase link --project-ref TU-REF
supabase functions deploy health --project-ref TU-REF
supabase functions deploy                     # todas las funciones
```

## Notas

- **Alcance:** Solo peruanos. Persona natural → DNI (8 dígitos). Empresa peruana → RUC (11 dígitos). No se aceptan extranjeros, carné de extranjería, pasaporte, VISA u otros documentos extranjeros.
- **Moneda:** Soles (PEN) para todos los importes.
- TEA fija 30 %, plazo 1–60 meses, cupo global S/ 10 000 por prestatario (DNI o RUC).
- Roles: `ADMIN` administra usuarios, auditoría y consultas globales; `SUPERVISOR_FINANCIERO` realiza las operaciones crediticias de su sede. Ambos pueden acreditar la representación de una empresa como parte de la operación crediticia.
- Las reglas de negocio críticas se validan en backend/BD, nunca solo en el navegador.
- **HU-02 (identidad DNI):** `dni-lookup` consulta Scrall `reniec_basico`; requiere el secreto `SCRALL_API_KEY` y una sesión de usuario. Para una demo local sin proveedor puede activarse `VITE_MOCK_DNI=1`.
- **HU-03 (identidad empresarial):** `ruc-lookup` consulta RUC mediante APISPERU; requiere `APISPERU_API_KEY`. Para una demo local puede activarse `VITE_MOCK_RUC=1`. Las empresas quedan bloqueadas para originación hasta que un representante con DNI validado tenga facultades comprobadas registradas (CA-08).
