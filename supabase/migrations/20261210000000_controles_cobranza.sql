-- Plan de mejoras (dic-2026): C3, R1, R2 y S1.

-- ---------------------------------------------------------------------------
-- C3: la mora se detiene con cualquier pago confirmado hecho con atraso, aunque
-- solo alcance para cubrir mora. La base del 1 % sigue descontando únicamente
-- capital e interés.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.mora_generada_cuota(
    p_cuota_id UUID,
    p_fecha DATE DEFAULT NULL
)
RETURNS NUMERIC(12,2)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
    WITH hoy AS (
        SELECT COALESCE(p_fecha, (now() AT TIME ZONE 'America/Lima')::date) AS f
    ),
    c AS (
        SELECT id, vencimiento, total_programado
        FROM public.cuotas
        WHERE id = p_cuota_id
    ),
    abonos AS (
        -- amortizado reduce la base; pagado (incluye mora) activa la pausa.
        SELECT (p.registrado_en AT TIME ZONE 'America/Lima')::date AS fecha_pago,
               qi.importe_capital + qi.importe_interes AS amortizado,
               qi.importe_capital + qi.importe_interes + qi.importe_mora AS pagado
        FROM public.pagos_imputaciones qi
        JOIN public.pagos p ON p.id = qi.pago_id
        WHERE qi.cuota_id = p_cuota_id
          AND p.estado = 'CONFIRMADO'
    ),
    dias AS (
        SELECT (c.vencimiento + g.n) AS dia, c.vencimiento, c.total_programado
        FROM c, hoy,
             generate_series(1, GREATEST(hoy.f - c.vencimiento, 0)) AS g(n)
    ),
    calc AS (
        SELECT d.dia,
               d.total_programado
                 - COALESCE((SELECT SUM(a.amortizado) FROM abonos a
                             WHERE a.fecha_pago < d.dia), 0) AS base,
               EXISTS (
                   SELECT 1 FROM abonos a
                   WHERE a.pagado > 0
                     AND a.fecha_pago > d.vencimiento
                     AND a.fecha_pago < d.dia
                     AND a.fecha_pago >= date_trunc('month', d.dia)::date
               ) AS detenida
        FROM dias d
    )
    SELECT COALESCE(
        ROUND(SUM(base * 0.01) FILTER (WHERE base > 0.005 AND NOT detenida), 2),
        0
    )::numeric(12,2)
    FROM calc;
$$;

COMMENT ON FUNCTION public.mora_generada_cuota(UUID, DATE) IS
    'Mora acumulada de una cuota a la fecha dada: 1 % diario simple sobre el saldo vencido; cualquier pago confirmado con atraso la detiene el resto de ese mes y se reanuda el mes siguiente.';

-- ---------------------------------------------------------------------------
-- R1: un número de operación de Yape o transferencia sirve para un solo cobro
-- (sin distinguir mayúsculas ni espacios). Un pago rechazado o reversado lo
-- libera. La pasarela queda fuera: su id lo genera el proveedor, no una persona.
-- Si la base ya tuviera repetidos, la creación del índice falla y no cambia nada.
-- ---------------------------------------------------------------------------
CREATE FUNCTION public.normalizar_referencia(p_referencia TEXT)
RETURNS TEXT
LANGUAGE sql
IMMUTABLE
AS $$ SELECT upper(regexp_replace(p_referencia, '\s', '', 'g')) $$;

CREATE UNIQUE INDEX pagos_operacion_unica
    ON public.pagos (medio, public.normalizar_referencia(referencia))
    WHERE medio IN ('YAPE', 'TRANSFERENCIA')
      AND estado IN ('PENDIENTE_VERIFICACION', 'CONFIRMADO');

-- Se envuelve la versión vigente (20261208120000) sin tocar su cuerpo.
ALTER FUNCTION public.registrar_pago(uuid, numeric, text, text, uuid, text)
    RENAME TO registrar_pago_base;
REVOKE ALL ON FUNCTION public.registrar_pago_base(uuid, numeric, text, text, uuid, text)
    FROM PUBLIC, anon, authenticated, service_role;

CREATE FUNCTION public.registrar_pago(
    p_prestamo_id uuid, p_monto numeric(12,2), p_medio text,
    p_referencia text, p_registra uuid, p_idempotency_key text DEFAULT NULL
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
    v_resultado jsonb;
    v_duplicada constant jsonb := jsonb_build_object(
        'ok', false, 'idempotente', false, 'pago_id', NULL, 'motivo', 'REFERENCIA_DUPLICADA');
BEGIN
    -- Reintentar un cobro ya registrado no cuenta como número repetido.
    IF p_medio IN ('YAPE', 'TRANSFERENCIA')
       AND NOT EXISTS (SELECT 1 FROM public.pagos WHERE idempotency_key = p_idempotency_key)
       AND EXISTS (
           SELECT 1 FROM public.pagos
           WHERE medio = p_medio
             AND estado IN ('PENDIENTE_VERIFICACION', 'CONFIRMADO')
             AND public.normalizar_referencia(referencia) = public.normalizar_referencia(p_referencia)
       ) THEN
        RETURN v_duplicada;
    END IF;

    v_resultado := public.registrar_pago_base(
        p_prestamo_id, p_monto, p_medio, p_referencia, p_registra, p_idempotency_key);
    -- Dos cobros simultáneos con el mismo número: el índice frena al segundo y la
    -- función base lo toma por una repetición sin pago que devolver.
    IF (v_resultado->>'ok')::boolean AND v_resultado->>'pago_id' IS NULL THEN
        RETURN v_duplicada;
    END IF;
    RETURN v_resultado;
END;
$$;

REVOKE ALL ON FUNCTION public.registrar_pago(uuid, numeric, text, text, uuid, text)
    FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.registrar_pago(uuid, numeric, text, text, uuid, text)
    TO service_role;

-- ---------------------------------------------------------------------------
-- R2: quien registra un abono por Yape o transferencia no puede confirmarlo.
-- Rechazarlo sí: no mueve saldo y permite corregir un error de digitación.
-- ---------------------------------------------------------------------------
ALTER FUNCTION public.verificar_pago(uuid, text, uuid) RENAME TO verificar_pago_base;
REVOKE ALL ON FUNCTION public.verificar_pago_base(uuid, text, uuid)
    FROM PUBLIC, anon, authenticated, service_role;

CREATE FUNCTION public.verificar_pago(p_pago_id uuid, p_accion text, p_confirma uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
    IF p_accion = 'CONFIRMAR' AND EXISTS (
        SELECT 1 FROM public.pagos
        WHERE id = p_pago_id
          AND estado = 'PENDIENTE_VERIFICACION'
          AND registra IS NOT NULL
          AND (p_confirma IS NULL OR p_confirma = registra)
    ) THEN
        RETURN jsonb_build_object('ok', false, 'pago_id', p_pago_id,
            'estado', 'PENDIENTE_VERIFICACION', 'motivo', 'VERIFICADOR_ES_REGISTRADOR');
    END IF;
    RETURN public.verificar_pago_base(p_pago_id, p_accion, p_confirma);
END;
$$;

REVOKE ALL ON FUNCTION public.verificar_pago(uuid, text, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.verificar_pago(uuid, text, uuid) TO service_role;

-- ---------------------------------------------------------------------------
-- S1: la vista de totales por cuota se leía sin sesión (se evaluaba con los
-- permisos de su dueño). Solo la usan las funciones del servidor.
-- ---------------------------------------------------------------------------
ALTER VIEW public.cuotas_totales_imputados SET (security_invoker = true);
REVOKE ALL ON public.cuotas_totales_imputados FROM PUBLIC, anon, authenticated;
