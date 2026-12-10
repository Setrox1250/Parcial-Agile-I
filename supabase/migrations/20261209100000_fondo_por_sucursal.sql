-- Lineamiento del profesor (dic-2026): cada sucursal tiene un monto asignado y
-- los préstamos salen de ese monto ("de dónde sale el dinero que se presta").
--
--   fondo disponible = capital asignado
--                    + cobros confirmados de los préstamos de la sucursal
--                    - capital desembolsado (ACTIVO y PAGADO)
--                    - capital reservado (PENDIENTE_DESEMBOLSO)
--
-- Se valida al originar (reservar_cupo) y al editar un préstamo pendiente. El
-- desembolso no necesita otra validación: la reserva ya descontó el dinero.
-- Un pago PENDIENTE_VERIFICACION o REVERSADO no repone el fondo.

ALTER TABLE public.sucursales
    ADD COLUMN IF NOT EXISTS capital_asignado NUMERIC(14,2) NOT NULL DEFAULT 50000;

ALTER TABLE public.sucursales
    ADD CONSTRAINT sucursales_capital_no_negativo CHECK (capital_asignado >= 0);

COMMENT ON COLUMN public.sucursales.capital_asignado IS
    'Monto asignado a la sucursal para prestar (S/). Lo ajusta el administrador.';

CREATE OR REPLACE FUNCTION public.fondo_sucursal(p_sucursal_id UUID)
RETURNS JSONB
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
    v_capital NUMERIC(14,2);
    v_desembolsado NUMERIC(14,2);
    v_reservado NUMERIC(14,2);
    v_cobrado NUMERIC(14,2);
BEGIN
    SELECT capital_asignado INTO v_capital FROM public.sucursales WHERE id = p_sucursal_id;
    IF NOT FOUND THEN
        RETURN NULL;
    END IF;

    SELECT COALESCE(SUM(principal) FILTER (WHERE estado IN ('ACTIVO', 'PAGADO')), 0),
           COALESCE(SUM(reserva_capital) FILTER (WHERE estado = 'PENDIENTE_DESEMBOLSO'), 0)
      INTO v_desembolsado, v_reservado
      FROM public.prestamos WHERE sucursal_id = p_sucursal_id;

    SELECT COALESCE(SUM(pg.monto), 0) INTO v_cobrado
      FROM public.pagos pg
      JOIN public.prestamos pr ON pr.id = pg.prestamo_id
     WHERE pr.sucursal_id = p_sucursal_id AND pg.estado = 'CONFIRMADO';

    RETURN jsonb_build_object(
        'capital_asignado', v_capital,
        'desembolsado', v_desembolsado,
        'reservado', v_reservado,
        'cobrado', v_cobrado,
        'disponible', v_capital + v_cobrado - v_desembolsado - v_reservado
    );
END;
$$;

REVOKE ALL ON FUNCTION public.fondo_sucursal(UUID) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.fondo_sucursal(UUID) TO service_role;

CREATE OR REPLACE FUNCTION public.reservar_cupo(
    p_prestatario_id UUID,
    p_monto NUMERIC(12,2),
    p_plazo_meses INTEGER,
    p_sucursal_id UUID,
    p_creado_por UUID DEFAULT NULL,
    p_idempotency_key TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
    v_existente UUID;
    v_eval JSONB;
    v_prestamo_id UUID;
    v_fondo JSONB;
BEGIN
    -- RN-31: misma idempotency_key devuelve la reserva ya creada (CA-15).
    IF p_idempotency_key IS NOT NULL THEN
        SELECT id INTO v_existente
        FROM public.prestamos
        WHERE idempotency_key = p_idempotency_key;
        IF FOUND THEN
            RETURN jsonb_build_object(
                'ok', true, 'idempotente', true,
                'prestamo_id', v_existente, 'motivo', NULL
            );
        END IF;
    END IF;

    IF p_monto IS NULL OR p_monto <= 0 THEN
        RETURN jsonb_build_object(
            'ok', false, 'idempotente', false,
            'prestamo_id', NULL, 'motivo', 'MONTO_INVALIDO'
        );
    END IF;

    IF p_plazo_meses IS DISTINCT FROM 1 THEN -- 30 días: una sola cuota
        RETURN jsonb_build_object(
            'ok', false, 'idempotente', false,
            'prestamo_id', NULL, 'motivo', 'PLAZO_INVALIDO'
        );
    END IF;

    -- RN-32/CP-16: serializa todas las originaciones del mismo prestatario
    -- (cualquier sede) bloqueando su fila maestra; sin filas no hay bloqueo.
    PERFORM 1 FROM public.prestatarios WHERE id = p_prestatario_id FOR UPDATE;
    IF NOT FOUND THEN
        RETURN jsonb_build_object(
            'ok', false, 'idempotente', false,
            'prestamo_id', NULL, 'motivo', 'PRESTATARIO_INEXISTENTE'
        );
    END IF;

    v_eval := public.evaluar_elegibilidad(p_prestatario_id, p_monto);
    IF NOT (v_eval->>'elegible')::boolean THEN
        RETURN jsonb_build_object(
            'ok', false, 'idempotente', false,
            'prestamo_id', NULL,
            'motivo', v_eval->>'motivo',
            'bloqueos', v_eval->'bloqueos',
            'clasificacion', v_eval->'clasificacion',
            'ocupado', (v_eval->>'ocupado')::numeric,
            'disponible', (v_eval->>'disponible')::numeric
        );
    END IF;

    -- Fondo de la sucursal: el dinero que se presta sale del monto asignado a la sede.
    -- Se bloquea la fila de la sucursal para que dos originaciones simultáneas no
    -- gasten el mismo saldo.
    PERFORM 1 FROM public.sucursales WHERE id = p_sucursal_id FOR UPDATE;
    v_fondo := public.fondo_sucursal(p_sucursal_id);
    IF p_monto > (v_fondo->>'disponible')::numeric THEN
        RETURN jsonb_build_object(
            'ok', false, 'idempotente', false,
            'prestamo_id', NULL, 'motivo', 'FONDOS_INSUFICIENTES_SUCURSAL',
            'fondo_disponible', GREATEST(0, (v_fondo->>'disponible')::numeric)
        );
    END IF;

    BEGIN
        INSERT INTO public.prestamos (
            prestatario_id, sucursal_id, creado_por,
            principal, capital_insoluto, reserva_capital,
            tea, plazo_meses, estado, idempotency_key
        ) VALUES (
            p_prestatario_id, p_sucursal_id, p_creado_por,
            p_monto, 0, p_monto,
            0.30, p_plazo_meses, 'PENDIENTE_DESEMBOLSO', p_idempotency_key
        )
        RETURNING id INTO v_prestamo_id;
    EXCEPTION WHEN unique_violation THEN
        -- Carrera con la misma idempotency_key: se resuelve devolviendo la existente.
        SELECT id INTO v_existente
        FROM public.prestamos
        WHERE idempotency_key = p_idempotency_key;
        RETURN jsonb_build_object(
            'ok', true, 'idempotente', true,
            'prestamo_id', v_existente, 'motivo', NULL
        );
    END;

    v_eval := public.evaluar_elegibilidad(p_prestatario_id, NULL);
    RETURN jsonb_build_object(
        'ok', true, 'idempotente', false,
        'prestamo_id', v_prestamo_id, 'motivo', NULL,
        'clasificacion', v_eval->'clasificacion',
        'ocupado', (v_eval->>'ocupado')::numeric,
        'disponible', (v_eval->>'disponible')::numeric
    );
END;
$$;

CREATE OR REPLACE FUNCTION public.editar_prestamo_pendiente(
    p_prestamo_id UUID,
    p_monto NUMERIC(12,2),
    p_plazo_meses INTEGER,
    p_cuotas JSONB
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
    v_prestamo public.prestamos%ROWTYPE;
    v_prestatario_id UUID;
    v_ocupado NUMERIC(12,2);
    v_limite CONSTANT NUMERIC(12,2) := 10000.00;
    v_bloqueos JSONB;
    v_suma_capital NUMERIC(12,2);
    v_fondo JSONB;
BEGIN
    SELECT prestatario_id INTO v_prestatario_id
    FROM public.prestamos WHERE id = p_prestamo_id;
    IF NOT FOUND THEN
        RETURN jsonb_build_object('ok', false, 'motivo', 'PRESTAMO_INEXISTENTE');
    END IF;

    -- Serializa cambios de cupo del prestatario igual que la originación.
    PERFORM 1 FROM public.prestatarios WHERE id = v_prestatario_id FOR UPDATE;
    SELECT * INTO v_prestamo FROM public.prestamos WHERE id = p_prestamo_id FOR UPDATE;
    IF v_prestamo.estado <> 'PENDIENTE_DESEMBOLSO' THEN
        RETURN jsonb_build_object('ok', false, 'motivo', 'ESTADO_NO_EDITABLE', 'estado', v_prestamo.estado);
    END IF;
    IF p_monto IS NULL OR p_monto <= 0 OR p_plazo_meses IS DISTINCT FROM 1 THEN
        RETURN jsonb_build_object('ok', false, 'motivo', 'TERMINOS_INVALIDOS');
    END IF;
    IF p_cuotas IS NULL OR jsonb_typeof(p_cuotas) <> 'array'
       OR jsonb_array_length(p_cuotas) <> p_plazo_meses THEN
        RETURN jsonb_build_object('ok', false, 'motivo', 'CRONOGRAMA_INVALIDO');
    END IF;
    IF EXISTS (
        SELECT 1 FROM jsonb_array_elements(p_cuotas) WITH ORDINALITY t(c, ord)
        WHERE (c->>'numero') IS NULL OR (c->>'numero')::integer <> t.ord
           OR (c->>'vencimiento') IS NULL OR (c->>'vencimiento')::date <> v_prestamo.fecha_originacion + 30
           OR (c->>'capital') IS NULL OR (c->>'capital')::numeric < 0
           OR (c->>'interes') IS NULL OR (c->>'interes')::numeric < 0
           OR (c->>'total') IS NULL
           OR (c->>'total')::numeric <> (c->>'capital')::numeric + (c->>'interes')::numeric
    ) THEN
        RETURN jsonb_build_object('ok', false, 'motivo', 'CRONOGRAMA_INVALIDO');
    END IF;
    SELECT COALESCE(SUM((c->>'capital')::numeric), 0) INTO v_suma_capital
    FROM jsonb_array_elements(p_cuotas) c;
    IF ABS(v_suma_capital - p_monto) > 0.01 THEN
        RETURN jsonb_build_object('ok', false, 'motivo', 'CRONOGRAMA_INVALIDO');
    END IF;

    SELECT COALESCE(jsonb_agg(elementos.valor), '[]'::jsonb) INTO v_bloqueos
    FROM jsonb_array_elements(public.evaluar_elegibilidad(v_prestatario_id, NULL)->'bloqueos') AS elementos(valor);
    IF jsonb_array_length(v_bloqueos) > 0 THEN
        RETURN jsonb_build_object('ok', false, 'motivo', 'PRESTATARIO_BLOQUEADO', 'bloqueos', v_bloqueos);
    END IF;
    SELECT COALESCE(SUM(capital_insoluto) FILTER (WHERE estado = 'ACTIVO'), 0)
         + COALESCE(SUM(reserva_capital) FILTER (WHERE estado = 'PENDIENTE_DESEMBOLSO' AND id <> p_prestamo_id), 0)
      INTO v_ocupado
      FROM public.prestamos WHERE prestatario_id = v_prestatario_id;
    IF v_ocupado + p_monto > v_limite THEN
        RETURN jsonb_build_object('ok', false, 'motivo', 'CUPO_INSUFICIENTE', 'disponible', GREATEST(0, v_limite - v_ocupado));
    END IF;

    -- Fondo de la sucursal: la reserva actual del propio préstamo ya está descontada.
    PERFORM 1 FROM public.sucursales WHERE id = v_prestamo.sucursal_id FOR UPDATE;
    v_fondo := public.fondo_sucursal(v_prestamo.sucursal_id);
    IF p_monto > (v_fondo->>'disponible')::numeric + v_prestamo.reserva_capital THEN
        RETURN jsonb_build_object(
            'ok', false, 'motivo', 'FONDOS_INSUFICIENTES_SUCURSAL',
            'fondo_disponible', GREATEST(0, (v_fondo->>'disponible')::numeric + v_prestamo.reserva_capital)
        );
    END IF;

    UPDATE public.prestamos
       SET principal = p_monto, reserva_capital = p_monto, plazo_meses = p_plazo_meses,
           actualizado_en = now()
     WHERE id = p_prestamo_id;
    DELETE FROM public.cuotas WHERE prestamo_id = p_prestamo_id;
    INSERT INTO public.cuotas (prestamo_id, numero, vencimiento, capital_programado, interes_programado, total_programado)
    SELECT p_prestamo_id, (c->>'numero')::integer, (c->>'vencimiento')::date,
           (c->>'capital')::numeric, (c->>'interes')::numeric, (c->>'total')::numeric
      FROM jsonb_array_elements(p_cuotas) c;
    RETURN jsonb_build_object('ok', true, 'motivo', NULL);
END;
$$;

REVOKE ALL ON FUNCTION public.reservar_cupo(UUID, NUMERIC, INTEGER, UUID, UUID, TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.reservar_cupo(UUID, NUMERIC, INTEGER, UUID, UUID, TEXT) TO service_role;
REVOKE ALL ON FUNCTION public.editar_prestamo_pendiente(UUID, NUMERIC, INTEGER, JSONB) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.editar_prestamo_pendiente(UUID, NUMERIC, INTEGER, JSONB) TO service_role;
