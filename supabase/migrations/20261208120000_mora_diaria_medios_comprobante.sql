-- Lineamientos del profesor (dic-2026) para cobranza:
--   * Mora de 1 % diario sobre el saldo vencido. Un abono parcial detiene el
--     cobro de la mora durante el resto de ESE mes calendario; al mes
--     siguiente la mora se reanuda sobre el saldo restante.
--   * Medios de pago: efectivo, Yape y transferencia (más PASARELA para el cobro
--     en línea con Culqi, registrado por la Edge Function `pasarela`).
--   * Comprobante de pago para el cliente por cada cobro imputado.
--
-- Sustituye RN-37 ("no hay interés moratorio") por indicación expresa del
-- profesor. La mora es SIMPLE (no capitaliza: nunca genera mora sobre mora) y
-- no modifica la TEA ni el interés programado (RN-06/RN-41).
--
-- Reglas de cálculo (función mora_generada_cuota):
--   * Cuenta cada día D > vencimiento de la cuota (America/Lima).
--   * Base del día D = total_programado - abonos a capital/interés de pagos
--     CONFIRMADOS con fecha de pago < D.
--   * El día D NO cobra si en el mismo mes calendario de D hubo un abono a
--     capital/interés hecho con atraso (fecha de pago > vencimiento) en un día
--     anterior a D. El día del propio abono sí cobra (la mora se liquida hasta
--     la fecha de pago). Un pago que solo cubre mora no detiene la mora.
--   * Fecha de pago = fecha (Lima) de pagos.registrado_en: una transferencia
--     verificada después no pierde ni gana días de mora.
--   * Orden de imputación dentro de cada cuota: mora -> capital -> interés
--     (mantiene el orden capital/interés ya vigente de distribuir_pago).

-- ---------------------------------------------------------------------------
-- 1) Medios de pago: EFECTIVO | YAPE | TRANSFERENCIA | PASARELA
-- ---------------------------------------------------------------------------
ALTER TABLE public.pagos
    DROP CONSTRAINT pagos_medio_valido,
    DROP CONSTRAINT pagos_referencia_por_medio,
    DROP CONSTRAINT pagos_estado_por_medio;

ALTER TABLE public.pagos
    ADD CONSTRAINT pagos_medio_valido
        CHECK (medio IN ('EFECTIVO', 'YAPE', 'TRANSFERENCIA', 'PASARELA')),
    -- Yape/transferencia: nº de operación; pasarela: id del cargo en Culqi.
    ADD CONSTRAINT pagos_referencia_por_medio
        CHECK (
            (medio = 'EFECTIVO' AND referencia IS NULL)
            OR (medio IN ('YAPE', 'TRANSFERENCIA', 'PASARELA')
                AND COALESCE(length(trim(referencia)), 0) > 0)
        ),
    -- Efectivo y pasarela se confirman al registrar; Yape y transferencia pasan
    -- por verificación manual del abono (RN-23, §4.3.5).
    ADD CONSTRAINT pagos_estado_por_medio
        CHECK (
            (medio IN ('EFECTIVO', 'PASARELA')
                AND estado IN ('CONFIRMADO', 'RECHAZADO', 'REVERSADO'))
            OR (medio IN ('YAPE', 'TRANSFERENCIA')
                AND estado IN ('PENDIENTE_VERIFICACION', 'CONFIRMADO', 'RECHAZADO', 'REVERSADO'))
        );

-- ---------------------------------------------------------------------------
-- 2) Imputaciones con componente de mora
-- ---------------------------------------------------------------------------
ALTER TABLE public.pagos_imputaciones
    ADD COLUMN importe_mora NUMERIC(12,2) NOT NULL DEFAULT 0;

ALTER TABLE public.pagos_imputaciones
    DROP CONSTRAINT pagos_imp_total_positivo;
ALTER TABLE public.pagos_imputaciones
    ADD CONSTRAINT pagos_imp_mora_no_negativo CHECK (importe_mora >= 0),
    ADD CONSTRAINT pagos_imp_total_positivo
        CHECK (importe_capital + importe_interes + importe_mora > 0);

COMMENT ON COLUMN public.pagos_imputaciones.importe_mora IS
    'Parte del pago aplicada a la mora de 1 % diario; no reduce capital ni libera cupo (RN-11).';

-- La vista suma mora aparte: total_abonado (capital + interés) sigue siendo la
-- base de saldo_cuota (RN-21) y de las funciones de mora ya existentes.
CREATE OR REPLACE VIEW public.cuotas_totales_imputados AS
SELECT
    qi.cuota_id,
    SUM(qi.importe_capital) AS total_capital,
    SUM(qi.importe_interes) AS total_interes,
    SUM(qi.importe_capital + qi.importe_interes) AS total_abonado,
    SUM(qi.importe_mora) AS total_mora
FROM public.pagos_imputaciones qi
JOIN public.pagos p ON p.id = qi.pago_id
WHERE p.estado IN ('CONFIRMADO')
GROUP BY qi.cuota_id;

-- ---------------------------------------------------------------------------
-- 3) Cálculo de la mora (1 % diario simple, con pausa mensual por abono)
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
        -- Abonos a capital/interés de pagos confirmados, con su fecha de pago.
        SELECT (p.registrado_en AT TIME ZONE 'America/Lima')::date AS fecha_pago,
               qi.importe_capital + qi.importe_interes AS amortizado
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
                   WHERE a.amortizado > 0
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
    'Mora acumulada de una cuota a la fecha dada: 1 % diario simple sobre el saldo vencido; un abono con atraso detiene la mora el resto de ese mes y se reanuda el mes siguiente.';

CREATE OR REPLACE FUNCTION public.mora_pendiente_cuota(
    p_cuota_id UUID,
    p_fecha DATE DEFAULT NULL
)
RETURNS NUMERIC(12,2)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
    SELECT GREATEST(
        0,
        public.mora_generada_cuota(p_cuota_id, p_fecha)
          - COALESCE((
                SELECT SUM(qi.importe_mora)
                FROM public.pagos_imputaciones qi
                JOIN public.pagos p ON p.id = qi.pago_id
                WHERE qi.cuota_id = p_cuota_id AND p.estado = 'CONFIRMADO'
            ), 0)
    )::numeric(12,2);
$$;

-- Versión por lote para listados (una sola llamada desde la Edge Function).
CREATE OR REPLACE FUNCTION public.mora_cuotas(
    p_cuota_ids UUID[],
    p_fecha DATE DEFAULT NULL
)
RETURNS TABLE (
    cuota_id UUID,
    mora_generada NUMERIC(12,2),
    mora_pagada NUMERIC(12,2),
    mora_pendiente NUMERIC(12,2)
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
    SELECT u.id,
           g.generada,
           COALESCE(pg.pagada, 0)::numeric(12,2),
           GREATEST(0, g.generada - COALESCE(pg.pagada, 0))::numeric(12,2)
    FROM unnest(p_cuota_ids) AS u(id)
    CROSS JOIN LATERAL (SELECT public.mora_generada_cuota(u.id, p_fecha) AS generada) g
    LEFT JOIN LATERAL (
        SELECT SUM(qi.importe_mora) AS pagada
        FROM public.pagos_imputaciones qi
        JOIN public.pagos p ON p.id = qi.pago_id
        WHERE qi.cuota_id = u.id AND p.estado = 'CONFIRMADO'
    ) pg ON true;
$$;

-- ---------------------------------------------------------------------------
-- 4) Distribución del pago: mora primero, luego capital e interés por cuota
--    (la firma cambia: se elimina la anterior para evitar sobrecarga ambigua).
-- ---------------------------------------------------------------------------
DROP FUNCTION public.distribuir_pago(UUID, NUMERIC);

CREATE OR REPLACE FUNCTION public.distribuir_pago(
    p_prestamo_id UUID,
    p_monto NUMERIC(12,2),
    p_fecha DATE DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
    v_fecha DATE := COALESCE(p_fecha, (now() AT TIME ZONE 'America/Lima')::date);
    v_restante NUMERIC(12,2) := p_monto;
    v_dist JSONB := '[]'::jsonb;
    r RECORD;
    v_mora NUMERIC(12,2);
    v_saldo_cap NUMERIC(12,2);
    v_saldo_int NUMERIC(12,2);
    v_asignar_mora NUMERIC(12,2);
    v_asignar_cap NUMERIC(12,2);
    v_asignar_int NUMERIC(12,2);
    v_cubre_total BOOLEAN;
BEGIN
    IF p_monto IS NULL OR p_monto <= 0 THEN
        RETURN jsonb_build_object('ok', false, 'motivo', 'MONTO_INVALIDO', 'detalle', '[]'::jsonb);
    END IF;

    FOR r IN
        SELECT c.id, c.numero, c.vencimiento,
               c.capital_programado, c.interes_programado,
               COALESCE(t.total_capital, 0) AS imp_cap,
               COALESCE(t.total_interes, 0) AS imp_int
        FROM public.cuotas c
        LEFT JOIN public.cuotas_totales_imputados t ON t.cuota_id = c.id
        WHERE c.prestamo_id = p_prestamo_id
          AND c.estado <> 'PAGADA'
        ORDER BY c.numero ASC, c.vencimiento ASC
    LOOP
        EXIT WHEN v_restante <= 0;

        v_saldo_cap := GREATEST(0, r.capital_programado - r.imp_cap);
        v_saldo_int := GREATEST(0, r.interes_programado - r.imp_int);
        v_mora := public.mora_pendiente_cuota(r.id, v_fecha);
        CONTINUE WHEN v_saldo_cap + v_saldo_int + v_mora <= 0;

        -- 1) mora vencida de la cuota
        v_asignar_mora := LEAST(v_mora, v_restante);
        v_restante := v_restante - v_asignar_mora;

        -- 2) capital e interés (capital primero cuando el abono es parcial)
        IF v_restante >= v_saldo_cap + v_saldo_int THEN
            v_asignar_cap := v_saldo_cap;
            v_asignar_int := v_saldo_int;
            v_restante := v_restante - v_saldo_cap - v_saldo_int;
            v_cubre_total := v_asignar_mora >= v_mora;
        ELSE
            v_asignar_cap := LEAST(v_saldo_cap, v_restante);
            v_restante := v_restante - v_asignar_cap;
            v_asignar_int := LEAST(v_saldo_int, v_restante);
            v_restante := v_restante - v_asignar_int;
            v_cubre_total := false;
        END IF;

        IF v_asignar_mora > 0 OR v_asignar_cap > 0 OR v_asignar_int > 0 THEN
            v_dist := v_dist || jsonb_build_object(
                'cuota_id', r.id,
                'numero', r.numero,
                'vencimiento', to_char(r.vencimiento, 'YYYY-MM-DD'),
                'importe_mora', v_asignar_mora,
                'importe_capital', v_asignar_cap,
                'importe_interes', v_asignar_int,
                'cubre_total', v_cubre_total
            );
        END IF;
    END LOOP;

    IF v_restante > 0.005 THEN
        RETURN jsonb_build_object('ok', false, 'motivo', 'MONTO_EXCEDE_SALDO', 'detalle', v_dist);
    END IF;

    RETURN jsonb_build_object('ok', true, 'motivo', NULL, 'detalle', v_dist, 'sobrante', 0);
END;
$$;

COMMENT ON FUNCTION public.distribuir_pago(UUID, NUMERIC, DATE) IS
    'Distribuye un pago sobre las cuotas impagas en orden de antigüedad: mora vencida, luego capital e interés. No recalcula intereses (RN-24/RN-41). p_fecha es la fecha de pago (Lima) para la mora.';

-- ---------------------------------------------------------------------------
-- 5) Comprobantes de pago (copia inmutable de lo cobrado y su desglose)
-- ---------------------------------------------------------------------------
CREATE SEQUENCE public.comprobantes_numero_seq START 1;

CREATE TABLE public.comprobantes (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    pago_id UUID NOT NULL UNIQUE
        REFERENCES public.pagos(id) ON DELETE RESTRICT,
    serie TEXT NOT NULL DEFAULT 'R001',
    numero BIGINT NOT NULL DEFAULT nextval('public.comprobantes_numero_seq'),
    emitido_en TIMESTAMPTZ NOT NULL DEFAULT now(),
    datos JSONB NOT NULL,
    CONSTRAINT comprobantes_serie_numero_unico UNIQUE (serie, numero)
);

COMMENT ON TABLE public.comprobantes IS
    'Comprobante interno de pago entregado al cliente (no es comprobante electrónico SUNAT). Inmutable (RN-33): una reversión del pago no borra el comprobante; el estado vigente se lee de pagos.';

CREATE FUNCTION public.comprobantes_inmutables()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
    RAISE EXCEPTION 'Los comprobantes de pago no se modifican ni se eliminan (RN-33)';
END;
$$;

CREATE TRIGGER trg_comprobantes_inmutables
BEFORE UPDATE OR DELETE ON public.comprobantes
FOR EACH ROW EXECUTE FUNCTION public.comprobantes_inmutables();

ALTER TABLE public.comprobantes ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.comprobantes FROM anon, authenticated;
REVOKE ALL ON SEQUENCE public.comprobantes_numero_seq FROM anon, authenticated;

CREATE OR REPLACE FUNCTION public.emitir_comprobante(p_pago_id UUID)
RETURNS UUID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
    v_id UUID;
    v_pago public.pagos%ROWTYPE;
    v_prestamo public.prestamos%ROWTYPE;
    v_sucursal TEXT;
    v_prestatario JSONB;
    v_aplicado JSONB;
    v_mora NUMERIC(12,2);
    v_interes NUMERIC(12,2);
    v_capital NUMERIC(12,2);
    v_saldo NUMERIC(12,2);
    v_mora_pend NUMERIC(12,2);
BEGIN
    SELECT id INTO v_id FROM public.comprobantes WHERE pago_id = p_pago_id;
    IF FOUND THEN RETURN v_id; END IF;

    SELECT * INTO v_pago FROM public.pagos WHERE id = p_pago_id;
    IF NOT FOUND OR v_pago.imputado_en IS NULL THEN RETURN NULL; END IF;

    SELECT * INTO v_prestamo FROM public.prestamos WHERE id = v_pago.prestamo_id;
    SELECT nombre INTO v_sucursal FROM public.sucursales WHERE id = v_prestamo.sucursal_id;

    SELECT CASE WHEN pr.tipo = 'EMPRESA'
                THEN jsonb_build_object('tipo', 'EMPRESA',
                                        'documento', e.ruc,
                                        'nombre', e.razon_social)
                ELSE jsonb_build_object('tipo', 'PERSONA_NATURAL',
                                        'documento', pn.dni,
                                        'nombre', trim(concat_ws(' ', pn.nombres,
                                                   pn.apellido_paterno, pn.apellido_materno)))
           END
    INTO v_prestatario
    FROM public.prestatarios pr
    LEFT JOIN public.empresas e ON e.prestatario_id = pr.id
    LEFT JOIN public.personas_naturales pn ON pn.prestatario_id = pr.id
    WHERE pr.id = v_prestamo.prestatario_id;

    SELECT COALESCE(jsonb_agg(jsonb_build_object(
               'cuota', c.numero,
               'vencimiento', to_char(c.vencimiento, 'YYYY-MM-DD'),
               'mora', qi.importe_mora,
               'interes', qi.importe_interes,
               'capital', qi.importe_capital
           ) ORDER BY c.numero), '[]'::jsonb),
           COALESCE(SUM(qi.importe_mora), 0),
           COALESCE(SUM(qi.importe_interes), 0),
           COALESCE(SUM(qi.importe_capital), 0)
    INTO v_aplicado, v_mora, v_interes, v_capital
    FROM public.pagos_imputaciones qi
    JOIN public.cuotas c ON c.id = qi.cuota_id
    WHERE qi.pago_id = p_pago_id;

    SELECT COALESCE(SUM(c.total_programado - COALESCE(t.total_abonado, 0)), 0),
           COALESCE(SUM(public.mora_pendiente_cuota(c.id)), 0)
    INTO v_saldo, v_mora_pend
    FROM public.cuotas c
    LEFT JOIN public.cuotas_totales_imputados t ON t.cuota_id = c.id
    WHERE c.prestamo_id = v_pago.prestamo_id AND c.estado <> 'PAGADA';

    INSERT INTO public.comprobantes (pago_id, datos)
    VALUES (p_pago_id, jsonb_build_object(
        'prestamo_id', v_pago.prestamo_id,
        'sucursal', v_sucursal,
        'prestatario', v_prestatario,
        'monto', v_pago.monto,
        'medio', v_pago.medio,
        'referencia', v_pago.referencia,
        'fecha_pago', to_char(v_pago.registrado_en AT TIME ZONE 'America/Lima', 'YYYY-MM-DD HH24:MI'),
        'registrado_por', v_pago.registra,
        'desglose', jsonb_build_object('mora', v_mora, 'interes', v_interes, 'capital', v_capital),
        'cuotas', v_aplicado,
        'saldo_pendiente', jsonb_build_object(
            'cuotas', ROUND(v_saldo, 2),
            'mora', ROUND(v_mora_pend, 2),
            'total', ROUND(v_saldo + v_mora_pend, 2)
        )
    ))
    ON CONFLICT (pago_id) DO NOTHING
    RETURNING id INTO v_id;

    IF v_id IS NULL THEN
        SELECT id INTO v_id FROM public.comprobantes WHERE pago_id = p_pago_id;
    END IF;
    RETURN v_id;
END;
$$;

-- ---------------------------------------------------------------------------
-- 6) imputar_pago_confirmado: con mora y emisión del comprobante
--    (misma lógica de 20261019150000 + componente de mora + comprobante)
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.imputar_pago_confirmado(
    p_pago_id UUID
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
    v_pago public.pagos%ROWTYPE;
    v_prestamo_id UUID;
    v_monto NUMERIC(12,2);
    v_fecha_pago DATE;
    v_dist JSONB;
    d RECORD;
    v_cap_antes NUMERIC(12,2);
    v_quedan_impagas INT;
    v_total_cuotas INT;
    v_cap_lib NUMERIC(12,2) := 0;
    v_mora_pagada NUMERIC(12,2) := 0;
    v_comprobante UUID;
    r_c RECORD;
BEGIN
    SELECT * INTO v_pago FROM public.pagos WHERE id = p_pago_id FOR UPDATE;
    IF NOT FOUND THEN
        RETURN jsonb_build_object('ok', false, 'motivo', 'PAGO_INEXISTENTE');
    END IF;
    IF v_pago.estado <> 'CONFIRMADO' THEN
        RETURN jsonb_build_object('ok', false, 'motivo', 'PAGO_NO_CONFIRMADO');
    END IF;
    IF v_pago.imputado_en IS NOT NULL THEN
        RETURN jsonb_build_object('ok', true, 'idempotente', true, 'motivo', 'YA_IMPUTADO');
    END IF;

    v_prestamo_id := v_pago.prestamo_id;
    v_monto := v_pago.monto;
    v_fecha_pago := (v_pago.registrado_en AT TIME ZONE 'America/Lima')::date;

    -- Serializa cobros del mismo préstamo (RN-31) antes de calcular la mora.
    PERFORM 1 FROM public.prestamos WHERE id = v_prestamo_id FOR UPDATE;

    SELECT * INTO v_dist FROM public.distribuir_pago(v_prestamo_id, v_monto, v_fecha_pago);
    IF NOT (v_dist->>'ok')::boolean THEN
        RETURN jsonb_build_object('ok', false, 'motivo', v_dist->>'motivo', 'detalle', v_dist->>'detalle');
    END IF;

    FOR d IN SELECT ((jsonb_array_elements(v_dist->'detalle'))->>'cuota_id')::uuid AS cuota_id
    LOOP
        PERFORM 1 FROM public.cuotas WHERE id = d.cuota_id FOR UPDATE;
    END LOOP;

    FOR d IN SELECT * FROM jsonb_to_recordset(v_dist->'detalle') AS x(
        cuota_id UUID, importe_capital NUMERIC(12,2), importe_interes NUMERIC(12,2),
        importe_mora NUMERIC(12,2)
    )
    LOOP
        INSERT INTO public.pagos_imputaciones (
            pago_id, cuota_id, importe_capital, importe_interes, importe_mora
        ) VALUES (
            p_pago_id, d.cuota_id, d.importe_capital, d.importe_interes, d.importe_mora
        )
        ON CONFLICT DO NOTHING;
    END LOOP;

    -- Estado de cada cuota según su saldo de capital + interés (RN-21).
    FOR r_c IN
        SELECT c.id,
               COALESCE(t.total_capital, 0) AS imp_cap,
               COALESCE(t.total_interes, 0) AS imp_int,
               (c.total_programado - COALESCE(t.total_abonado, 0)) AS saldo_total
        FROM public.cuotas c
        LEFT JOIN public.cuotas_totales_imputados t ON t.cuota_id = c.id
        WHERE c.prestamo_id = v_prestamo_id
    LOOP
        IF r_c.saldo_total <= 0.005 THEN
            UPDATE public.cuotas SET estado = 'PAGADA', actualizado_en = now()
            WHERE id = r_c.id AND estado <> 'PAGADA';
        ELSIF r_c.imp_cap > 0 OR r_c.imp_int > 0 THEN
            UPDATE public.cuotas SET estado = 'PARCIAL', actualizado_en = now()
            WHERE id = r_c.id AND estado NOT IN ('PAGADA','PARCIAL');
        END IF;
    END LOOP;

    -- Solo el capital amortizado libera cupo (RN-11); la mora no.
    SELECT COALESCE(SUM(qi.importe_capital), 0), COALESCE(SUM(qi.importe_mora), 0)
    INTO v_cap_lib, v_mora_pagada
    FROM public.pagos_imputaciones qi
    WHERE qi.pago_id = p_pago_id;

    SELECT COUNT(*) FILTER (WHERE estado <> 'PAGADA'), COUNT(*)
    INTO v_quedan_impagas, v_total_cuotas
    FROM public.cuotas
    WHERE prestamo_id = v_prestamo_id;

    IF v_quedan_impagas = 0 AND v_total_cuotas > 0 THEN
        UPDATE public.prestamos
        SET estado = 'PAGADO', capital_insoluto = 0, actualizado_en = now()
        WHERE id = v_prestamo_id AND estado <> 'PAGADO';
    ELSIF v_cap_lib > 0 THEN
        SELECT capital_insoluto INTO v_cap_antes FROM public.prestamos WHERE id = v_prestamo_id FOR UPDATE;
        UPDATE public.prestamos
        SET capital_insoluto = GREATEST(0, capital_insoluto - v_cap_lib),
            actualizado_en = now()
        WHERE id = v_prestamo_id;
    END IF;

    UPDATE public.pagos SET imputado_en = now() WHERE id = p_pago_id;

    v_comprobante := public.emitir_comprobante(p_pago_id);

    RETURN jsonb_build_object(
        'ok', true, 'idempotente', false,
        'capital_liberado', v_cap_lib, 'mora_pagada', v_mora_pagada,
        'comprobante_id', v_comprobante
    );
END;
$$;

COMMENT ON FUNCTION public.imputar_pago_confirmado(UUID) IS
    'Imputa un pago CONFIRMADO: mora, luego capital e interés por cuota (RN-20/22); solo el capital reduce capital_insoluto (RN-11); PAGADO al saldar todas las cuotas (RN-25); emite el comprobante del cobro.';

-- ---------------------------------------------------------------------------
-- 7) registrar_pago: nuevos medios + rechazo de montos que no caben
--    (antes un efectivo mayor al saldo quedaba CONFIRMADO sin imputar)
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
    'CA-18/RN-31: registra un cobro sobre un préstamo ACTIVO. Efectivo/pasarela -> CONFIRMADO; Yape/transferencia -> PENDIENTE_VERIFICACION (RN-23). Rechaza montos mayores a saldo + mora. Idempotente por p_idempotency_key.';

-- ---------------------------------------------------------------------------
-- 8) verificar_pago: no confirma si el monto ya no cabe en la deuda vigente
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.verificar_pago(
    p_pago_id UUID,
    p_accion TEXT,
    p_confirma UUID
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
    v_pago public.pagos%ROWTYPE;
    v_pago_id UUID := p_pago_id;
    v_estado TEXT;
    v_prueba JSONB;
BEGIN
    v_estado := CASE p_accion WHEN 'CONFIRMAR' THEN 'CONFIRMADO'
                              WHEN 'RECHAZAR' THEN 'RECHAZADO'
                              ELSE NULL END;
    IF v_estado IS NULL THEN
        RETURN jsonb_build_object(
            'ok', false, 'pago_id', v_pago_id, 'estado', NULL,
            'motivo', 'ACCION_INVALIDA'
        );
    END IF;

    SELECT * INTO v_pago
    FROM public.pagos
    WHERE id = p_pago_id
    FOR UPDATE;

    IF NOT FOUND THEN
        RETURN jsonb_build_object(
            'ok', false, 'pago_id', NULL, 'motivo', 'PAGO_INEXISTENTE'
        );
    END IF;

    IF v_pago.estado <> 'PENDIENTE_VERIFICACION' THEN
        RETURN jsonb_build_object(
            'ok', false, 'pago_id', v_pago_id, 'estado', v_pago.estado,
            'motivo', 'ESTADO_NO_VERIFICABLE'
        );
    END IF;

    IF v_estado = 'CONFIRMADO'
       AND EXISTS (SELECT 1 FROM public.cuotas WHERE prestamo_id = v_pago.prestamo_id) THEN
        PERFORM 1 FROM public.prestamos WHERE id = v_pago.prestamo_id FOR UPDATE;
        v_prueba := public.distribuir_pago(
            v_pago.prestamo_id, v_pago.monto,
            (v_pago.registrado_en AT TIME ZONE 'America/Lima')::date
        );
        IF NOT (v_prueba->>'ok')::boolean THEN
            RETURN jsonb_build_object(
                'ok', false, 'pago_id', v_pago_id, 'estado', v_pago.estado,
                'motivo', v_prueba->>'motivo'
            );
        END IF;
    END IF;

    UPDATE public.pagos
    SET estado = v_estado,
        confirma = p_confirma,
        confirmado_en = now()
    WHERE id = p_pago_id;

    IF v_estado = 'CONFIRMADO' THEN
        PERFORM public.imputar_pago_confirmado(p_pago_id);
    END IF;

    RETURN jsonb_build_object(
        'ok', true, 'pago_id', v_pago_id, 'estado', v_estado, 'motivo', NULL
    );
END;
$$;

-- ---------------------------------------------------------------------------
-- 9) Privilegios: solo service_role (CA-30/RN-34)
-- ---------------------------------------------------------------------------
REVOKE ALL ON FUNCTION public.mora_generada_cuota(UUID, DATE) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.mora_pendiente_cuota(UUID, DATE) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.mora_cuotas(UUID[], DATE) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.distribuir_pago(UUID, NUMERIC, DATE) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.emitir_comprobante(UUID) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.imputar_pago_confirmado(UUID) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.registrar_pago(UUID, NUMERIC, TEXT, TEXT, UUID, TEXT) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.verificar_pago(UUID, TEXT, UUID) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.mora_generada_cuota(UUID, DATE) TO service_role;
GRANT EXECUTE ON FUNCTION public.mora_pendiente_cuota(UUID, DATE) TO service_role;
GRANT EXECUTE ON FUNCTION public.mora_cuotas(UUID[], DATE) TO service_role;
GRANT EXECUTE ON FUNCTION public.distribuir_pago(UUID, NUMERIC, DATE) TO service_role;
GRANT EXECUTE ON FUNCTION public.emitir_comprobante(UUID) TO service_role;
GRANT EXECUTE ON FUNCTION public.imputar_pago_confirmado(UUID) TO service_role;
GRANT EXECUTE ON FUNCTION public.registrar_pago(UUID, NUMERIC, TEXT, TEXT, UUID, TEXT) TO service_role;
GRANT EXECUTE ON FUNCTION public.verificar_pago(UUID, TEXT, UUID) TO service_role;
