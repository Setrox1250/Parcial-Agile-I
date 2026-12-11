-- =============================================================================
-- seed-demo-complemento.sql
-- Datos adicionales de demostración para cubrir todos los flujos de
-- GUIA_PRUEBAS.md que no están cubiertos por seed-demo.sql
--
-- PRERREQUISITO: seed-demo.sql debe haberse ejecutado antes.
--
-- Cómo ejecutar (stack local):
--   docker exec -i supabase_db_parcial-agile psql -U postgres -d postgres \
--     -v ON_ERROR_STOP=1 -f - < supabase/seed-demo-complemento.sql
--
-- Secciones:
--   A) Usuarios de prueba en auth.users + perfiles
--   B) Registros de auditoría de ejemplo (para flujo 8)
--   C) Pago reversado con asiento compensatorio (CA-30)
--   D) Segunda imputación para préstamo 004 (idempotencia)
--   E) Referencias rápidas al final
-- =============================================================================

BEGIN;

-- =============================================================================
-- A) Usuarios de prueba  (auth.users + perfiles)
-- =============================================================================
-- NOTA: en Supabase cloud los usuarios se crean desde el Dashboard o la API
-- de Auth; aquí se insertan directamente en la tabla interna para el stack
-- local de desarrollo.  Los UUIDs empiezan en 9000… para no colisionar.

-- A1. Admin global (sin sucursal)
INSERT INTO auth.users (
    id, instance_id, email, encrypted_password, email_confirmed_at,
    raw_app_meta_data, raw_user_meta_data,
    aud, role, created_at, updated_at
)
VALUES (
    '90000000-0000-4000-8000-000000000001',
    '00000000-0000-0000-0000-000000000000',
    'admin.demo@parcialagile.test',
    crypt('Admin@1234!', gen_salt('bf')),
    now(),
    '{"provider":"email","providers":["email"]}'::jsonb,
    '{}'::jsonb,
    'authenticated', 'authenticated', now(), now()
)
ON CONFLICT (id) DO NOTHING;

INSERT INTO public.perfiles (id, auth_user_id, nombre_visible, rol, sucursal_id, activo)
VALUES (
    '91000000-0000-4000-8000-000000000001',
    '90000000-0000-4000-8000-000000000001',
    'Admin Demo',
    'ADMIN',
    NULL,      -- ADMIN puede ser global
    TRUE
)
ON CONFLICT (auth_user_id) DO NOTHING;

-- A2. Supervisor financiero - sucursal Trujillo
INSERT INTO auth.users (
    id, instance_id, email, encrypted_password, email_confirmed_at,
    raw_app_meta_data, raw_user_meta_data,
    aud, role, created_at, updated_at
)
VALUES (
    '90000000-0000-4000-8000-000000000002',
    '00000000-0000-0000-0000-000000000000',
    'sup.trujillo@parcialagile.test',
    crypt('Sup@1234!', gen_salt('bf')),
    now(),
    '{"provider":"email","providers":["email"]}'::jsonb,
    '{}'::jsonb,
    'authenticated', 'authenticated', now(), now()
)
ON CONFLICT (id) DO NOTHING;

INSERT INTO public.perfiles (id, auth_user_id, nombre_visible, rol, sucursal_id, activo)
VALUES (
    '91000000-0000-4000-8000-000000000002',
    '90000000-0000-4000-8000-000000000002',
    'Supervisora Trujillo',
    'SUPERVISOR_FINANCIERO',
    (SELECT id FROM public.sucursales WHERE codigo = 'TRU'),
    TRUE
)
ON CONFLICT (auth_user_id) DO NOTHING;

-- A3. Supervisor financiero - sucursal Chiclayo (para prueba de alcance)
INSERT INTO auth.users (
    id, instance_id, email, encrypted_password, email_confirmed_at,
    raw_app_meta_data, raw_user_meta_data,
    aud, role, created_at, updated_at
)
VALUES (
    '90000000-0000-4000-8000-000000000003',
    '00000000-0000-0000-0000-000000000000',
    'sup.chiclayo@parcialagile.test',
    crypt('Sup@1234!', gen_salt('bf')),
    now(),
    '{"provider":"email","providers":["email"]}'::jsonb,
    '{}'::jsonb,
    'authenticated', 'authenticated', now(), now()
)
ON CONFLICT (id) DO NOTHING;

INSERT INTO public.perfiles (id, auth_user_id, nombre_visible, rol, sucursal_id, activo)
VALUES (
    '91000000-0000-4000-8000-000000000003',
    '90000000-0000-4000-8000-000000000003',
    'Supervisor Chiclayo',
    'SUPERVISOR_FINANCIERO',
    (SELECT id FROM public.sucursales WHERE codigo = 'CHI'),
    TRUE
)
ON CONFLICT (auth_user_id) DO NOTHING;

-- A4. Supervisor INACTIVO (para probar que no puede iniciar sesión)
INSERT INTO auth.users (
    id, instance_id, email, encrypted_password, email_confirmed_at,
    raw_app_meta_data, raw_user_meta_data,
    aud, role, created_at, updated_at
)
VALUES (
    '90000000-0000-4000-8000-000000000004',
    '00000000-0000-0000-0000-000000000000',
    'sup.inactivo@parcialagile.test',
    crypt('Sup@1234!', gen_salt('bf')),
    now(),
    '{"provider":"email","providers":["email"]}'::jsonb,
    '{}'::jsonb,
    'authenticated', 'authenticated', now(), now()
)
ON CONFLICT (id) DO NOTHING;

INSERT INTO public.perfiles (id, auth_user_id, nombre_visible, rol, sucursal_id, activo)
VALUES (
    '91000000-0000-4000-8000-000000000004',
    '90000000-0000-4000-8000-000000000004',
    'Supervisor Inactivo Demo',
    'SUPERVISOR_FINANCIERO',
    (SELECT id FROM public.sucursales WHERE codigo = 'CBO'),
    FALSE   -- activo=false → debe rechazarse al iniciar sesión
)
ON CONFLICT (auth_user_id) DO NOTHING;


-- =============================================================================
-- B) Registros de auditoría de ejemplo para el flujo 8 (HU-10)
--    Se insertan directamente ya que el trigger solo captura operaciones DML
--    posteriores; estos sirven para que la pantalla /auditoria no aparezca
--    vacía antes de realizar ninguna acción.
-- =============================================================================

INSERT INTO public.auditoria (
    id, fecha, actor, rol, sucursal_id,
    accion, entidad, entidad_id, correlacion, metadatos
)
VALUES
    -- Originación préstamo 001 (pendiente desembolso)
    (
        'a0000000-0000-4000-8000-000000000001',
        TIMESTAMPTZ '2026-10-19 08:00:00-05',
        '90000000-0000-4000-8000-000000000002',
        'SUPERVISOR_FINANCIERO',
        (SELECT id FROM public.sucursales WHERE codigo = 'TRU'),
        'CREAR', 'prestamos',
        '20000000-0000-4000-8000-000000000001',
        'seed-prestamo-001',
        '{"prestamo_id":"20000000-0000-4000-8000-000000000001","estado_despues":"PENDIENTE_DESEMBOLSO"}'::jsonb
    ),
    -- Originación préstamo 002 (pendiente desembolso - Chiclayo)
    (
        'a0000000-0000-4000-8000-000000000002',
        TIMESTAMPTZ '2026-10-19 08:05:00-05',
        '90000000-0000-4000-8000-000000000003',
        'SUPERVISOR_FINANCIERO',
        (SELECT id FROM public.sucursales WHERE codigo = 'CHI'),
        'CREAR', 'prestamos',
        '20000000-0000-4000-8000-000000000002',
        'seed-prestamo-002',
        '{"prestamo_id":"20000000-0000-4000-8000-000000000002","estado_despues":"PENDIENTE_DESEMBOLSO"}'::jsonb
    ),
    -- Desembolso transferencia préstamo 003
    (
        'a0000000-0000-4000-8000-000000000003',
        TIMESTAMPTZ '2026-09-19 10:00:00-05',
        '90000000-0000-4000-8000-000000000003',
        'SUPERVISOR_FINANCIERO',
        (SELECT id FROM public.sucursales WHERE codigo = 'CHI'),
        'CREAR', 'desembolsos',
        '30000000-0000-4000-8000-000000000003',
        'seed-desembolso-003',
        '{"prestamo_id":"20000000-0000-4000-8000-000000000003","estado_despues":"ACTIVO","monto":3500}'::jsonb
    ),
    -- Pago transferencia pendiente de verificación (préstamo 003)
    (
        'a0000000-0000-4000-8000-000000000004',
        TIMESTAMPTZ '2026-10-18 09:30:00-05',
        '90000000-0000-4000-8000-000000000003',
        'SUPERVISOR_FINANCIERO',
        (SELECT id FROM public.sucursales WHERE codigo = 'CHI'),
        'CREAR', 'pagos',
        '40000000-0000-4000-8000-000000000001',
        'seed-pago-transferencia-001',
        '{"prestamo_id":"20000000-0000-4000-8000-000000000003","estado_despues":"PENDIENTE_VERIFICACION","monto":300}'::jsonb
    ),
    -- Pago efectivo confirmado (préstamo 004)
    (
        'a0000000-0000-4000-8000-000000000005',
        TIMESTAMPTZ '2026-08-19 10:00:00-05',
        '90000000-0000-4000-8000-000000000002',
        'SUPERVISOR_FINANCIERO',
        (SELECT id FROM public.sucursales WHERE codigo = 'TRU'),
        'CREAR', 'pagos',
        '40000000-0000-4000-8000-000000000002',
        'seed-pago-efectivo-002',
        '{"prestamo_id":"20000000-0000-4000-8000-000000000004","estado_despues":"CONFIRMADO","monto":250}'::jsonb
    ),
    -- Transferencia rechazada (préstamo 010)
    (
        'a0000000-0000-4000-8000-000000000006',
        now() - INTERVAL '2 days',
        '90000000-0000-4000-8000-000000000002',
        'SUPERVISOR_FINANCIERO',
        (SELECT id FROM public.sucursales WHERE codigo = 'TRU'),
        'CREAR', 'pagos',
        '40000000-0000-4000-0000-000000000004',
        'seed-pago-rechazado-004',
        '{"prestamo_id":"20000000-0000-4000-8000-000000000010","estado_despues":"RECHAZADO","monto":180}'::jsonb
    ),
    -- Mora abierta - préstamo 005
    (
        'a0000000-0000-4000-8000-000000000007',
        TIMESTAMPTZ '2025-02-20 00:00:00-05',
        NULL,
        'SISTEMA',
        (SELECT id FROM public.sucursales WHERE codigo = 'PIU'),
        'SISTEMA', 'eventos_mora',
        '50000000-0000-4000-8000-000000000005',
        NULL,
        '{"prestamo_id":"20000000-0000-4000-8000-000000000005","estado_despues":"ABIERTA"}'::jsonb
    ),
    -- Escalamiento extrajudicial - préstamo 006
    (
        'a0000000-0000-4000-8000-000000000008',
        TIMESTAMPTZ '2025-02-20 00:01:00-05',
        NULL,
        'SISTEMA',
        (SELECT id FROM public.sucursales WHERE codigo = 'TUM'),
        'SISTEMA', 'expedientes_extrajudicial',
        '51000000-0000-4000-8000-000000000006',
        NULL,
        '{"prestamo_id":"20000000-0000-4000-8000-000000000006","estado_despues":"ABIERTO"}'::jsonb
    ),
    -- Acreditación de representante empresa demo
    (
        'a0000000-0000-4000-8000-000000000009',
        now() - INTERVAL '1 hour',
        '90000000-0000-4000-8000-000000000001',
        'ADMIN',
        NULL,
        'CREAR', 'representantes_empresa',
        '11000000-0000-4000-8000-000000000001',
        'seed-representante-001',
        '{"empresa_id":"10000000-0000-4000-8000-000000000009","ruc":"20131312955"}'::jsonb
    )
ON CONFLICT (id) DO NOTHING;


-- =============================================================================
-- C) Pago REVERSADO con asiento compensatorio (flujo 8 / CA-30)
--    Muestra que el histórico se conserva y se genera un registro compensatorio.
-- =============================================================================

-- Pago efectivo que será revertido (préstamo PAGADO 007)
INSERT INTO public.pagos (
    id, prestamo_id, monto, medio, estado, confirmado_en, registrado_en,
    imputado_en, idempotency_key
)
VALUES (
    '40000000-0000-4000-8000-000000000005',
    '20000000-0000-4000-8000-000000000007',
    200, 'EFECTIVO', 'REVERSADO',
    TIMESTAMPTZ '2024-02-19 10:00:00-05',
    TIMESTAMPTZ '2024-02-19 10:00:00-05',
    TIMESTAMPTZ '2024-02-19 10:00:00-05',
    'seed-pago-reversado-005'
)
ON CONFLICT (id) DO NOTHING;

-- Registro de la reversión (tabla pagos_reversiones)
INSERT INTO public.pagos_reversiones (
    id, pago_id, motivo, reversado_por, reversado_en
)
VALUES (
    '42000000-0000-4000-8000-000000000005',
    '40000000-0000-4000-8000-000000000005',
    'Corrección de registro duplicado en operación de cierre - SEED DEMO',
    '90000000-0000-4000-8000-000000000001',
    TIMESTAMPTZ '2024-02-20 09:00:00-05'
)
ON CONFLICT (id) DO NOTHING;

-- Entrada de auditoría del reverso
INSERT INTO public.auditoria (
    id, fecha, actor, rol, sucursal_id,
    accion, entidad, entidad_id, correlacion, metadatos
)
VALUES (
    'a0000000-0000-4000-8000-000000000010',
    TIMESTAMPTZ '2024-02-20 09:00:00-05',
    '90000000-0000-4000-8000-000000000001',
    'ADMIN',
    (SELECT id FROM public.sucursales WHERE codigo = 'CBO'),
    'REVERSAR', 'pagos',
    '40000000-0000-4000-8000-000000000005',
    'seed-pago-reversado-005',
    '{"prestamo_id":"20000000-0000-4000-8000-000000000007","estado_antes":"CONFIRMADO","estado_despues":"REVERSADO","motivo":"Correccion de registro duplicado"}'::jsonb
)
ON CONFLICT (id) DO NOTHING;


-- =============================================================================
-- D) Segunda imputación para préstamo 004 (idempotencia / flujo 6-7)
--    Un segundo pago efectivo confirmado sobre el préstamo 004 para demostrar
--    que reintentar con el mismo idempotency_key no duplica filas.
-- =============================================================================
INSERT INTO public.pagos (
    id, prestamo_id, monto, medio, estado, confirmado_en, registrado_en,
    imputado_en, idempotency_key
)
VALUES (
    '40000000-0000-4000-8000-000000000006',
    '20000000-0000-4000-8000-000000000004',
    150, 'EFECTIVO', 'CONFIRMADO',
    TIMESTAMPTZ '2026-09-01 11:00:00-05',
    TIMESTAMPTZ '2026-09-01 11:00:00-05',
    TIMESTAMPTZ '2026-09-01 11:00:00-05',
    'seed-pago-efectivo-004b'
)
ON CONFLICT (id) DO NOTHING;

-- Imputación a cuota nro 2
INSERT INTO public.pagos_imputaciones (
    id, pago_id, cuota_id, importe_capital, importe_interes
)
VALUES (
    '41000000-0000-4000-8000-000000000006',
    '40000000-0000-4000-8000-000000000006',
    md5('20000000-0000-4000-8000-000000000004:2')::uuid,
    100, 50
)
ON CONFLICT (id) DO NOTHING;

UPDATE public.cuotas
SET estado = 'PARCIAL'
WHERE id = md5('20000000-0000-4000-8000-000000000004:2')::uuid;


-- =============================================================================
-- E) Sincronizar estados de prestatarios afectados por este complemento
-- =============================================================================
SELECT public.sincronizar_estado_prestatario(id)
FROM public.prestatarios
WHERE id IN (
    '10000000-0000-4000-8000-000000000007'
);

COMMIT;


-- =============================================================================
-- REFERENCIAS RÁPIDAS
-- =============================================================================
-- Credenciales de usuarios demo (solo stack local):
--
--   ADMIN global
--     email : admin.demo@parcialagile.test
--     pass  : Admin@1234!
--
--   SUPERVISOR_FINANCIERO - Trujillo
--     email : sup.trujillo@parcialagile.test
--     pass  : Sup@1234!
--
--   SUPERVISOR_FINANCIERO - Chiclayo
--     email : sup.chiclayo@parcialagile.test
--     pass  : Sup@1234!
--
--   SUPERVISOR_FINANCIERO - Inactivo (debe rechazarse al login)
--     email : sup.inactivo@parcialagile.test
--     pass  : Sup@1234!
--
-- Datos demo heredados de seed-demo.sql:
--   DNI 99000001 = persona NUEVA, representante acreditada de RUC 20131312955.
--   DNI 99000002 = préstamo PENDIENTE_DESEMBOLSO (Trujillo).
--   DNI 99000003 = préstamo ACTIVO con transferencia PENDIENTE_VERIFICACION.
--   DNI 99000004 = préstamo ACTIVO, 2 pagos efectivos (2 cuotas PARCIAL).
--   DNI 99000005 = préstamo ACTIVO con mora ABIERTA.
--   DNI 99000006 = préstamo ACTIVO + mora + expediente EXTRAJUDICIAL.
--   DNI 99000007 = préstamo PAGADO + pago REVERSADO de ejemplo.
--   DNI 99000008 = préstamo PENDIENTE_DESEMBOLSO (Chiclayo).
--   DNI 99000011 = préstamo ANULADO_SIN_DESEMBOLSO.
--   DNI 99000012 = préstamo ACTIVO con transferencia RECHAZADA.
--   RUC 20131312955 = empresa ACTIVO/HABIDO, representante acreditado.
--   RUC 20123456786 = empresa sin representación → bloquea originación.
--
-- Casos de error con mock DNI activo (VITE_MOCK_DNI=1):
--   DNI 22222222 = menor de edad
--   DNI 44444444 = discrepancia de datos
--   DNI 99999999 = no encontrado
--   DNI 55555555 = error de proveedor
-- =============================================================================
