-- Pasarelas para personas sin RUC (lineamiento del docente, 12/2026):
--   * Flow Perú: Yape escaneando QR (PagoEfectivo / QR interoperable), banca móvil
--     y agentes. Cada cobro es una orden asíncrona; el pago se registra con medio
--     PASARELA cuando Flow lo confirma.
--   * ValidApi: valida la constancia de una transferencia CCI (o Yape) a la cuenta
--     receptora del negocio y confirma o rechaza el pago pendiente.
-- Además: el número de operación de un pago vigente no puede repetirse.

-- ---------------------------------------------------------------------------
-- 1) Órdenes de pago en pasarela (Flow)
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.ordenes_pasarela (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    proveedor TEXT NOT NULL DEFAULT 'FLOW',
    prestamo_id UUID NOT NULL REFERENCES public.prestamos(id) ON DELETE RESTRICT,
    sucursal_id UUID NOT NULL REFERENCES public.sucursales(id) ON DELETE RESTRICT,
    monto NUMERIC(12,2) NOT NULL,
    email_pagador TEXT NOT NULL,
    estado TEXT NOT NULL DEFAULT 'PENDIENTE',
    flow_token TEXT,
    flow_order BIGINT,
    url_pago TEXT,
    pago_id UUID REFERENCES public.pagos(id) ON DELETE RESTRICT,
    monto_pagado NUMERIC(12,2),
    medio_pago TEXT,
    motivo TEXT,
    registra UUID REFERENCES auth.users(id) ON DELETE SET NULL,
    idempotency_key TEXT NOT NULL,
    creado_en TIMESTAMPTZ NOT NULL DEFAULT now(),
    actualizado_en TIMESTAMPTZ NOT NULL DEFAULT now(),

    CONSTRAINT ordenes_pasarela_proveedor CHECK (proveedor IN ('FLOW')),
    -- Flow Perú exige un monto mayor a S/ 2,00.
    CONSTRAINT ordenes_pasarela_monto CHECK (monto > 2),
    CONSTRAINT ordenes_pasarela_estado CHECK (
        estado IN ('PENDIENTE', 'PAGADA', 'RECHAZADA', 'ANULADA', 'PAGADA_SIN_REGISTRO')
    ),
    CONSTRAINT ordenes_pasarela_pagada_con_pago CHECK (estado <> 'PAGADA' OR pago_id IS NOT NULL),
    CONSTRAINT ordenes_pasarela_token_unico UNIQUE (flow_token),
    CONSTRAINT ordenes_pasarela_idempotency_unico UNIQUE (idempotency_key)
);

CREATE INDEX IF NOT EXISTS ordenes_pasarela_prestamo_idx ON public.ordenes_pasarela (prestamo_id, creado_en DESC);

COMMENT ON TABLE public.ordenes_pasarela IS
    'Órdenes de cobro en Flow Perú. El pago (medio PASARELA, referencia FLOW-<flowOrder>) solo se registra cuando payment/getStatus devuelve pagada. PAGADA_SIN_REGISTRO = Flow cobró pero el sistema no pudo imputar: conciliación manual.';

-- Solo las Edge Functions (service_role) leen y escriben.
ALTER TABLE public.ordenes_pasarela ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.ordenes_pasarela FROM anon, authenticated;

-- ---------------------------------------------------------------------------
-- 2) Validaciones de constancias (ValidApi)
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.validaciones_voucher (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    pago_id UUID NOT NULL REFERENCES public.pagos(id) ON DELETE RESTRICT,
    proveedor TEXT NOT NULL DEFAULT 'VALIDAPI',
    canal TEXT NOT NULL,
    config_id TEXT NOT NULL,
    modelo TEXT NOT NULL,
    resultado TEXT NOT NULL,
    puntaje NUMERIC,
    accion TEXT NOT NULL,
    respuesta JSONB NOT NULL DEFAULT '{}'::jsonb,
    solicitado_por UUID REFERENCES auth.users(id) ON DELETE SET NULL,
    creado_en TIMESTAMPTZ NOT NULL DEFAULT now(),

    CONSTRAINT validaciones_voucher_proveedor CHECK (proveedor IN ('VALIDAPI')),
    CONSTRAINT validaciones_voucher_canal CHECK (canal IN ('YAPE', 'BCP', 'INTERBANK')),
    CONSTRAINT validaciones_voucher_resultado CHECK (
        resultado IN ('valid', 'suspicious', 'invalid', 'duplicate', 'error')
    ),
    CONSTRAINT validaciones_voucher_accion CHECK (
        accion IN ('CONFIRMADO', 'RECHAZADO', 'REVISION_MANUAL', 'SIN_ACCION')
    )
);

CREATE INDEX IF NOT EXISTS validaciones_voucher_pago_idx ON public.validaciones_voucher (pago_id, creado_en DESC);

COMMENT ON TABLE public.validaciones_voucher IS
    'Resultado de validar la constancia de un pago (Yape o transferencia desde BCP o Interbank) con ValidApi. canal y config_id indican qué configuración aprobada se usó. La imagen no se guarda; se conserva la respuesta del proveedor como evidencia.';

ALTER TABLE public.validaciones_voucher ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.validaciones_voucher FROM anon, authenticated;

-- ---------------------------------------------------------------------------
-- 3) Número de operación único por medio (pagos vigentes)
--    Un mismo voucher no puede registrarse dos veces. Si hay duplicados
--    históricos, no se crea el índice y se avisa para depurarlos.
--    La expresión usa normalizar_referencia (20261210000000) para que coincida
--    con el índice pagos_operacion_unica y con el wrapper de registrar_pago.
-- ---------------------------------------------------------------------------
DO $$
BEGIN
    IF EXISTS (
        SELECT 1
        FROM public.pagos
        WHERE referencia IS NOT NULL AND estado NOT IN ('RECHAZADO', 'REVERSADO')
        GROUP BY medio, public.normalizar_referencia(referencia)
        HAVING COUNT(*) > 1
    ) THEN
        RAISE NOTICE 'Hay números de operación repetidos en pagos vigentes: no se creó pagos_referencia_unica';
    ELSE
        CREATE UNIQUE INDEX IF NOT EXISTS pagos_referencia_unica
            ON public.pagos (medio, public.normalizar_referencia(referencia))
            WHERE referencia IS NOT NULL AND estado NOT IN ('RECHAZADO', 'REVERSADO');
    END IF;
END;
$$;

-- ---------------------------------------------------------------------------
-- 4) registrar_pago: sin cambios en esta migración
--    El wrapper local de 20261210000000_controles_cobranza.sql ya envuelve a
--    registrar_pago_base y aplica REFERENCIA_DUPLICADA con
--    normalizar_referencia. Redefinirlo aquí (como en la versión original de
--    Arturo) pisaría ese wrapper y la regla R2 de verificar_pago. Se conserva
--    el wrapper y solo se añade el índice de referencia única de arriba.
-- ---------------------------------------------------------------------------
