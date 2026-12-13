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
CREATE TABLE public.ordenes_pasarela (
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

CREATE INDEX ordenes_pasarela_prestamo_idx ON public.ordenes_pasarela (prestamo_id, creado_en DESC);

COMMENT ON TABLE public.ordenes_pasarela IS
    'Órdenes de cobro en Flow Perú. El pago (medio PASARELA, referencia FLOW-<flowOrder>) solo se registra cuando payment/getStatus devuelve pagada. PAGADA_SIN_REGISTRO = Flow cobró pero el sistema no pudo imputar: conciliación manual.';

-- Solo las Edge Functions (service_role) leen y escriben.
ALTER TABLE public.ordenes_pasarela ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.ordenes_pasarela FROM anon, authenticated;

-- ---------------------------------------------------------------------------
-- 2) Validaciones de constancias (ValidApi)
-- ---------------------------------------------------------------------------
CREATE TABLE public.validaciones_voucher (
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

CREATE INDEX validaciones_voucher_pago_idx ON public.validaciones_voucher (pago_id, creado_en DESC);

COMMENT ON TABLE public.validaciones_voucher IS
    'Resultado de validar la constancia de un pago (Yape o transferencia desde BCP o Interbank) con ValidApi. canal y config_id indican qué configuración aprobada se usó. La imagen no se guarda; se conserva la respuesta del proveedor como evidencia.';

ALTER TABLE public.validaciones_voucher ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.validaciones_voucher FROM anon, authenticated;

-- ---------------------------------------------------------------------------
-- 3) Número de operación único por medio (pagos vigentes)
--    Un mismo voucher no puede registrarse dos veces. Si hay duplicados
--    históricos, no se crea el índice y se avisa para depurarlos.
-- ---------------------------------------------------------------------------
DO $$
BEGIN
    IF EXISTS (
        SELECT 1
        FROM public.pagos
        WHERE referencia IS NOT NULL AND estado NOT IN ('RECHAZADO', 'REVERSADO')
        GROUP BY medio, upper(trim(referencia))
        HAVING COUNT(*) > 1
    ) THEN
        RAISE NOTICE 'Hay números de operación repetidos en pagos vigentes: no se creó pagos_referencia_unica';
    ELSE
        CREATE UNIQUE INDEX pagos_referencia_unica
            ON public.pagos (medio, upper(trim(referencia)))
            WHERE referencia IS NOT NULL AND estado NOT IN ('RECHAZADO', 'REVERSADO');
    END IF;
END;
$$;

-- ---------------------------------------------------------------------------
-- 4) registrar_pago: rechaza un número de operación ya usado
--    (misma lógica que 20261208120000 más REFERENCIA_DUPLICADA)
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.registrar_pago(
    p_prestamo_id UUID,
    p_monto NUMERIC(12,2),
    p_medio TEXT,
    p_referencia TEXT,
    p_registra UUID,
    p_idempotency_key TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
    v_estado_prestamo TEXT;
    v_pago_id UUID;
    v_existente UUID;
    v_estado TEXT;
    v_prueba JSONB;
    v_fecha_hoy DATE := (now() AT TIME ZONE 'America/Lima')::date;
BEGIN
    -- RN-31/CP-28: mismo idempotency_key => el pago ya registrado.
    IF p_idempotency_key IS NOT NULL THEN
        SELECT id INTO v_existente
        FROM public.pagos
        WHERE idempotency_key = p_idempotency_key;
        IF FOUND THEN
            RETURN jsonb_build_object(
                'ok', true, 'idempotente', true,
                'pago_id', v_existente, 'motivo', NULL
            );
        END IF;
    END IF;

    IF p_monto IS NULL OR p_monto <= 0 THEN
        RETURN jsonb_build_object(
            'ok', false, 'idempotente', false,
            'pago_id', NULL, 'motivo', 'MONTO_INVALIDO'
        );
    END IF;

    IF p_medio IS NULL OR p_medio NOT IN ('EFECTIVO', 'YAPE', 'TRANSFERENCIA', 'PASARELA') THEN
        RETURN jsonb_build_object(
            'ok', false, 'idempotente', false,
            'pago_id', NULL, 'motivo', 'MEDIO_INVALIDO'
        );
    END IF;

    IF p_medio <> 'EFECTIVO'
       AND (p_referencia IS NULL OR length(trim(p_referencia)) = 0) THEN
        RETURN jsonb_build_object(
            'ok', false, 'idempotente', false,
            'pago_id', NULL, 'motivo', 'REFERENCIA_REQUERIDA'
        );
    END IF;

    IF p_medio = 'EFECTIVO' THEN
        p_referencia := NULL;
    END IF;

    -- Un número de operación vigente no se registra dos veces (mismo voucher).
    IF p_referencia IS NOT NULL AND EXISTS (
        SELECT 1 FROM public.pagos
        WHERE medio = p_medio
          AND upper(trim(referencia)) = upper(trim(p_referencia))
          AND estado NOT IN ('RECHAZADO', 'REVERSADO')
    ) THEN
        RETURN jsonb_build_object(
            'ok', false, 'idempotente', false,
            'pago_id', NULL, 'motivo', 'REFERENCIA_DUPLICADA'
        );
    END IF;

    -- Efectivo y pasarela se confirman al registrar; Yape y transferencia
    -- esperan la verificación manual del abono (RN-23).
    v_estado := CASE WHEN p_medio IN ('EFECTIVO', 'PASARELA')
                     THEN 'CONFIRMADO' ELSE 'PENDIENTE_VERIFICACION' END;

    -- RN-31: serializa cobros concurrentes del mismo préstamo.
    SELECT estado INTO v_estado_prestamo
    FROM public.prestamos
    WHERE id = p_prestamo_id
    FOR UPDATE;

    IF NOT FOUND THEN
        RETURN jsonb_build_object(
            'ok', false, 'idempotente', false,
            'pago_id', NULL, 'motivo', 'PRESTAMO_INEXISTENTE'
        );
    END IF;

    -- CA-18: solo se cobra sobre un préstamo desembolsado (ACTIVO).
    IF v_estado_prestamo <> 'ACTIVO' THEN
        RETURN jsonb_build_object(
            'ok', false, 'idempotente', false,
            'pago_id', NULL, 'estado_prestamo', v_estado_prestamo,
            'motivo', 'PRESTAMO_NO_ACTIVO'
        );
    END IF;

    -- El monto debe caber en saldo + mora vigente; si no, no se registra nada.
    -- (Un préstamo histórico sin cronograma conserva el comportamiento anterior.)
    IF EXISTS (SELECT 1 FROM public.cuotas WHERE prestamo_id = p_prestamo_id) THEN
        v_prueba := public.distribuir_pago(p_prestamo_id, p_monto, v_fecha_hoy);
        IF NOT (v_prueba->>'ok')::boolean THEN
            RETURN jsonb_build_object(
                'ok', false, 'idempotente', false,
                'pago_id', NULL, 'motivo', v_prueba->>'motivo'
            );
        END IF;
    END IF;

    BEGIN
        INSERT INTO public.pagos (
            prestamo_id, monto, medio, referencia, estado,
            registra, confirma, confirmado_en, idempotency_key
        ) VALUES (
            p_prestamo_id, p_monto, p_medio, p_referencia, v_estado,
            p_registra,
            CASE WHEN v_estado = 'CONFIRMADO' THEN p_registra ELSE NULL END,
            CASE WHEN v_estado = 'CONFIRMADO' THEN now() ELSE NULL END,
            p_idempotency_key
        )
        RETURNING id INTO v_pago_id;
    EXCEPTION WHEN unique_violation THEN
        SELECT id INTO v_existente
        FROM public.pagos
        WHERE idempotency_key = p_idempotency_key;
        IF v_existente IS NULL THEN
            -- La violación vino del número de operación (carrera entre cajeros).
            RETURN jsonb_build_object(
                'ok', false, 'idempotente', false,
                'pago_id', NULL, 'motivo', 'REFERENCIA_DUPLICADA'
            );
        END IF;
        RETURN jsonb_build_object(
            'ok', true, 'idempotente', true,
            'pago_id', v_existente, 'motivo', NULL
        );
    END;

    IF v_estado = 'CONFIRMADO' THEN
        PERFORM public.imputar_pago_confirmado(v_pago_id);
    END IF;

    RETURN jsonb_build_object(
        'ok', true, 'idempotente', false,
        'pago_id', v_pago_id, 'estado', v_estado, 'motivo', NULL
    );
END;
$$;

COMMENT ON FUNCTION public.registrar_pago(UUID, NUMERIC, TEXT, TEXT, UUID, TEXT) IS
    'CA-18/RN-31: registra un cobro sobre un préstamo ACTIVO. Efectivo/pasarela -> CONFIRMADO; Yape/transferencia -> PENDIENTE_VERIFICACION (RN-23). Rechaza montos mayores a saldo + mora y números de operación repetidos. Idempotente por p_idempotency_key.';

REVOKE ALL ON FUNCTION public.registrar_pago(UUID, NUMERIC, TEXT, TEXT, UUID, TEXT) FROM PUBLIC, anon, authenticated;
