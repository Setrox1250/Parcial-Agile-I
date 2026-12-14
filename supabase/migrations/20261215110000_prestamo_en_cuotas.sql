-- El préstamo se paga en 1 a 60 cuotas de 30 días cada una (antes: una sola cuota a
-- 30 días). La columna plazo_meses guarda el número de cuotas; la cuota k vence a
-- fecha_originacion + 30·k días.
--
-- Solo cambian las dos funciones que fijaban el plazo en 1:
--   * reservar_cupo (la usa originar_prestamo / originar_y_desembolsar)
--   * editar_prestamo_pendiente (el vencimiento de la cuota k es fecha + 30·k)
-- El resto (originar_prestamo, mora, imputación) ya trabajaba por cuota.
-- Los cuerpos parten de 20261209200000_fondo_sin_pisar_reglas.sql y
-- 20261209100000_fondo_por_sucursal.sql, que son las definiciones vigentes.

CREATE OR REPLACE FUNCTION public.reservar_cupo(
    p_prestatario_id uuid,
    p_monto numeric(12,2),
    p_plazo_meses integer,
    p_sucursal_id uuid,
    p_creado_por uuid DEFAULT NULL,
    p_idempotency_key text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
    v_result jsonb;
    v_tipo text;
    v_elegido uuid;
    v_cantidad integer;
    v_r public.representantes_empresa%ROWTYPE;
    v_persona public.personas_naturales%ROWTYPE;
    v_id uuid;
    v_solicitado text;
BEGIN
    PERFORM pg_advisory_xact_lock(hashtextextended('cupo:' || public.identidad_cupo(p_prestatario_id), 0));
    -- Un reintento conserva el representante registrado en la operación original.
    IF p_idempotency_key IS NOT NULL AND EXISTS (
        SELECT 1 FROM public.prestamos WHERE idempotency_key = p_idempotency_key
    ) THEN
        RETURN public.reservar_cupo_ficha(p_prestatario_id, p_monto, p_plazo_meses, p_sucursal_id, p_creado_por, p_idempotency_key);
    END IF;

    -- El préstamo se paga en 1 a 60 cuotas de 30 días (plazo_meses = número de cuotas).
    IF p_plazo_meses IS NULL OR p_plazo_meses NOT BETWEEN 1 AND 60 THEN
        RETURN jsonb_build_object(
            'ok', false, 'idempotente', false,
            'prestamo_id', NULL, 'motivo', 'PLAZO_INVALIDO'
        );
    END IF;

    SELECT tipo INTO v_tipo FROM public.prestatarios WHERE id = p_prestatario_id;
    IF v_tipo = 'EMPRESA' THEN
        IF NOT COALESCE((public.evaluar_elegibilidad(p_prestatario_id, p_monto)->>'elegible')::boolean, false) THEN
            RETURN public.reservar_cupo_ficha(p_prestatario_id, p_monto, p_plazo_meses, p_sucursal_id, p_creado_por, p_idempotency_key);
        END IF;
        v_solicitado := NULLIF(current_setting('app.representante_prestamo', true), '');
        SELECT count(*) INTO v_cantidad FROM public.representantes_para_prestamo(p_prestatario_id);
        IF v_solicitado IS NULL AND v_cantidad = 1 THEN
            SELECT persona_id INTO v_elegido FROM public.representantes_para_prestamo(p_prestatario_id);
        ELSIF v_solicitado IS NOT NULL THEN
            SELECT persona_id INTO v_elegido FROM public.representantes_para_prestamo(p_prestatario_id) WHERE persona_id::text = v_solicitado;
        END IF;
        IF v_elegido IS NULL THEN
            RETURN jsonb_build_object(
                'ok', false, 'idempotente', false, 'prestamo_id', NULL,
                'motivo', CASE WHEN v_cantidad > 1 AND v_solicitado IS NULL
                               THEN 'REPRESENTANTE_SELECCION_REQUERIDA'
                               ELSE 'REPRESENTANTE_NO_HABILITADO' END
            );
        END IF;
        SELECT * INTO v_r FROM public.representantes_empresa
        WHERE empresa_id = p_prestatario_id AND persona_id = v_elegido FOR SHARE;
        SELECT * INTO v_persona FROM public.personas_naturales WHERE prestatario_id = v_elegido;
        -- Volver a comprobar tras adquirir el bloqueo de la acreditación.
        IF NOT EXISTS (
            SELECT 1 FROM public.representantes_para_prestamo(p_prestatario_id) WHERE persona_id = v_elegido
        ) THEN
            RETURN jsonb_build_object(
                'ok', false, 'idempotente', false, 'prestamo_id', NULL,
                'motivo', 'REPRESENTANTE_NO_HABILITADO'
            );
        END IF;
    END IF;

    v_result := public.reservar_cupo_ficha(p_prestatario_id, p_monto, p_plazo_meses, p_sucursal_id, p_creado_por, p_idempotency_key);
    IF v_tipo = 'EMPRESA' AND (v_result->>'ok')::boolean AND NOT (v_result->>'idempotente')::boolean THEN
        v_id := (v_result->>'prestamo_id')::uuid;
        UPDATE public.prestamos
        SET representante_persona_id = v_elegido,
            representante_evidencia = jsonb_build_object(
                'dni', v_persona.dni::text,
                'nombre', concat_ws(' ', v_persona.nombres, v_persona.apellido_paterno, v_persona.apellido_materno),
                'rol', v_r.rol,
                'fuente', v_r.fuente,
                'comprobado_en', v_r.comprobado_en,
                'comprobado_por', v_r.comprobado_por,
                'evidencia_referencia', v_r.evidencia_referencia)
        WHERE id = v_id;
    END IF;
    RETURN v_result;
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
    IF p_monto IS NULL OR p_monto <= 0 OR p_plazo_meses IS NULL OR p_plazo_meses NOT BETWEEN 1 AND 60 THEN
        RETURN jsonb_build_object('ok', false, 'motivo', 'TERMINOS_INVALIDOS');
    END IF;
    IF p_cuotas IS NULL OR jsonb_typeof(p_cuotas) <> 'array'
       OR jsonb_array_length(p_cuotas) <> p_plazo_meses THEN
        RETURN jsonb_build_object('ok', false, 'motivo', 'CRONOGRAMA_INVALIDO');
    END IF;
    IF EXISTS (
        SELECT 1 FROM jsonb_array_elements(p_cuotas) WITH ORDINALITY t(c, ord)
        WHERE (c->>'numero') IS NULL OR (c->>'numero')::integer <> t.ord
           OR (c->>'vencimiento') IS NULL OR (c->>'vencimiento')::date <> v_prestamo.fecha_originacion + 30 * t.ord::integer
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
