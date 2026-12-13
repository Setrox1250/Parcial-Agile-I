-- 20261209100000 (fondo por sucursal) partió de una base anterior y reemplazó
-- reservar_cupo: se perdían el representante por préstamo (RUC 20) y el bloqueo
-- por identidad DNI / RUC 10, y volvía la edición de préstamos retirada.
-- Aquí el control del fondo pasa a la función interna y se restaura lo demás.

-- 1) Control del fondo dentro de la reserva por ficha.
CREATE OR REPLACE FUNCTION public.reservar_cupo_ficha(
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

    IF p_plazo_meses IS NULL OR p_plazo_meses NOT BETWEEN 1 AND 60 THEN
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

    -- Fondo de la sucursal: lo que se presta sale del monto asignado a la sede.
    -- El bloqueo evita que dos originaciones simultáneas gasten el mismo saldo.
    PERFORM 1 FROM public.sucursales WHERE id = p_sucursal_id FOR NO KEY UPDATE;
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

REVOKE ALL ON FUNCTION public.reservar_cupo_ficha(uuid, numeric, integer, uuid, uuid, text)
    FROM PUBLIC, anon, authenticated, service_role;

-- 2) Reserva con representante y plazo de 30 días (igual que en 20261209000000).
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

    -- Lineamiento del profesor (dic-2026): 30 días, una sola cuota.
    IF p_plazo_meses IS DISTINCT FROM 1 THEN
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

REVOKE ALL ON FUNCTION public.reservar_cupo(uuid, numeric, integer, uuid, uuid, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.reservar_cupo(uuid, numeric, integer, uuid, uuid, text) TO service_role;

-- 3) La edición de términos desde desembolsos sigue retirada.
DROP FUNCTION IF EXISTS public.editar_prestamo_pendiente(uuid, numeric, integer, jsonb);
