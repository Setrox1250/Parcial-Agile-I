-- Reconciliación de los lineamientos del profesor (dic-2026) con el trabajo
-- local del MVP. Las migraciones 20261208100000/110000/120000 se escribieron
-- sobre una base anterior y redefinieron funciones que aquí ya estaban
-- envueltas en capas. Sin esta migración se perderían:
--   * el cupo compartido DNI / RUC 10 y los bloqueos entre fichas,
--   * la revisión presencial diaria del DNI,
--   * la mora derivada directamente de cuotas vencidas,
--   * la selección del representante por préstamo (RUC 20) y su evidencia.
--
-- Se reconstruye la cadena de evaluación y la reserva de cupo conservando las
-- reglas nuevas:
--   evaluar_elegibilidad                 (ficha + DNI/RUC 10)
--     -> evaluar_elegibilidad_ficha      (revisión presencial del DNI)
--       -> evaluar_elegibilidad_sin_revision (cuotas vencidas sin proceso diario)
--         -> evaluar_elegibilidad_base   (reglas base + bloqueo representante)
--   reservar_cupo                        (lock por identidad + representante + plazo 30)
--     -> reservar_cupo_ficha             (reserva atómica original)

-- ---------------------------------------------------------------------------
-- 1) Base de elegibilidad: lineamiento del profesor (representante de empresa
--    con crédito vigente no toma crédito personal) + reglas base existentes.
--    Es la misma definición de 20261208110000, ahora como eslabón base para
--    que las capas locales la hereden en lugar de quedar pisada.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.evaluar_elegibilidad_base(
    p_prestatario_id UUID,
    p_monto NUMERIC(12,2) DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
    v_limite CONSTANT NUMERIC(12,2) := 10000.00;
    v_existe BOOLEAN;
    v_tipo TEXT;
    v_estado_auditado TEXT;
    v_representacion_comprobada BOOLEAN := false;
    v_ocupado NUMERIC(12,2);
    v_disponible NUMERIC(12,2);
    v_historial BIGINT;
    v_incidencias BIGINT;
    v_mora_abierta BIGINT;
    v_extrajudicial BIGINT;
    v_representa_empresa_con_credito BOOLEAN := false;
    v_bloqueos TEXT[] := '{}';
    v_clasificacion TEXT := NULL;
    v_motivo TEXT := NULL;
BEGIN
    IF p_prestatario_id IS NOT NULL THEN
        SELECT EXISTS (SELECT 1 FROM public.prestatarios WHERE id = p_prestatario_id)
        INTO v_existe;
    ELSE
        v_existe := false;
    END IF;

    IF v_existe IS NOT TRUE THEN
        RETURN jsonb_build_object(
            'prestatario_id', p_prestatario_id, 'existe', false,
            'clasificacion', NULL, 'bloqueos', '[]'::jsonb,
            'limite', v_limite, 'ocupado', 0, 'disponible', 0,
            'monto_solicitado', p_monto, 'elegible', false,
            'motivo', 'PRESTATARIO_INEXISTENTE'
        );
    END IF;

    v_ocupado := public.calcular_exposicion(p_prestatario_id);
    v_disponible := GREATEST(0, v_limite - v_ocupado);

    SELECT tipo, estado INTO v_tipo, v_estado_auditado
    FROM public.prestatarios
    WHERE id = p_prestatario_id;

    -- CA-08: el vínculo debe apuntar a una persona natural validada por HU-02,
    -- y la autorización debe tener la evidencia registrada por el proceso
    -- aprobado. Tener RUC ACTIVO/HABIDO o solo un DNI vinculado no basta.
    IF v_tipo = 'EMPRESA' THEN
        SELECT EXISTS (
            SELECT 1
            FROM public.empresas e
            JOIN public.representantes_empresa re
              ON re.empresa_id = e.prestatario_id
            JOIN public.personas_naturales pn
              ON pn.prestatario_id = re.persona_id
            WHERE e.prestatario_id = p_prestatario_id
              AND re.autorizacion_comprobada = TRUE
              AND re.fuente IS NOT NULL
              AND re.comprobado_en IS NOT NULL
              AND re.evidencia_referencia IS NOT NULL
              AND length(trim(re.evidencia_referencia)) >= 5
        ) INTO v_representacion_comprobada;
    END IF;

    SELECT COUNT(*) INTO v_historial
    FROM public.prestamos
    WHERE prestatario_id = p_prestatario_id
      AND estado <> 'ANULADO_SIN_DESEMBOLSO';
    v_clasificacion := CASE WHEN v_historial = 0 THEN 'NUEVO' ELSE 'REGULAR' END;

    SELECT COUNT(*) INTO v_incidencias
    FROM public.prestatario_incidencias
    WHERE prestatario_id = p_prestatario_id AND estado = 'PENDIENTE';

    SELECT COUNT(*) INTO v_mora_abierta
    FROM public.eventos_mora e
    JOIN public.prestamos pr ON pr.id = e.prestamo_id
    WHERE pr.prestatario_id = p_prestatario_id AND e.fecha_fin IS NULL;

    SELECT COUNT(*) INTO v_extrajudicial
    FROM public.expedientes_extrajudicial x
    JOIN public.prestamos pr ON pr.id = x.prestamo_id
    WHERE pr.prestatario_id = p_prestatario_id AND x.estado = 'ABIERTO';

    -- Lineamiento del profesor: quien es representante de una empresa con un
    -- préstamo vigente (pendiente de desembolso o activo) a nombre de la empresa
    -- no puede sacar un préstamo personal. Se evalúa por el DNI del representante
    -- (persona natural vinculada en representantes_empresa), en todas las sedes.
    IF v_tipo = 'PERSONA_NATURAL' THEN
        SELECT EXISTS (
            SELECT 1
            FROM public.representantes_empresa re
            JOIN public.prestamos pe ON pe.prestatario_id = re.empresa_id
            WHERE re.persona_id = p_prestatario_id
              AND pe.estado IN ('ACTIVO', 'PENDIENTE_DESEMBOLSO')
        ) INTO v_representa_empresa_con_credito;
    END IF;

    IF v_tipo = 'EMPRESA' AND NOT v_representacion_comprobada THEN
        v_bloqueos := array_append(v_bloqueos, 'BLOQUEADO_REPRESENTACION_EMPRESA');
    END IF;
    IF v_representa_empresa_con_credito THEN
        v_bloqueos := array_append(v_bloqueos, 'BLOQUEADO_REPRESENTANTE_CON_CREDITO_EMPRESA');
    END IF;
    IF v_incidencias > 0 THEN
        v_bloqueos := array_append(v_bloqueos, 'BLOQUEADO_INCIDENCIA_IDENTIDAD');
    END IF;
    IF v_estado_auditado IN ('BLOQUEADO', 'INACTIVO') THEN
        v_bloqueos := array_append(v_bloqueos, 'BLOQUEADO_AUDITADO');
    END IF;
    IF v_mora_abierta > 0 THEN
        v_bloqueos := array_append(v_bloqueos, 'MOROSO');
    END IF;
    IF v_extrajudicial > 0 THEN
        v_bloqueos := array_append(v_bloqueos, 'EXTRAJUDICIAL');
    END IF;

    IF cardinality(v_bloqueos) > 0 THEN
        v_motivo := v_bloqueos[1];
    ELSIF p_monto IS NOT NULL AND p_monto <= 0 THEN
        v_motivo := 'MONTO_INVALIDO';
    ELSIF p_monto IS NOT NULL AND p_monto > v_disponible THEN
        v_motivo := 'CUPO_INSUFICIENTE';
    ELSIF p_monto IS NULL AND v_disponible < 0.01 THEN
        v_motivo := 'CUPO_INSUFICIENTE';
    END IF;

    RETURN jsonb_build_object(
        'prestatario_id', p_prestatario_id, 'existe', true,
        'clasificacion', v_clasificacion, 'bloqueos', to_jsonb(v_bloqueos),
        'limite', v_limite, 'ocupado', v_ocupado, 'disponible', v_disponible,
        'monto_solicitado', p_monto, 'elegible', v_motivo IS NULL,
        'motivo', v_motivo
    );
END;
$$;

COMMENT ON FUNCTION public.evaluar_elegibilidad_base(UUID, NUMERIC) IS
    'Base de elegibilidad: cupo y bloqueos base + lineamiento 12/2026 (representante de empresa con crédito vigente no toma crédito personal).';

REVOKE ALL ON FUNCTION public.evaluar_elegibilidad_base(UUID, NUMERIC) FROM PUBLIC, anon, authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 2) Restaura la envoltura pública que comparte riesgo DNI / RUC 10.
--    La definición es la de 20261019450000; 20261208110000 la había sustituido
--    por la base directa, perdiendo el cupo compartido y los bloqueos cruzados.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.evaluar_elegibilidad(
    p_prestatario_id uuid,
    p_monto numeric(12,2) DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
    v_result jsonb;
    v_bloqueos jsonb;
    v_otro uuid;
    v_otra jsonb;
    v_codigo text;
    v_historial boolean;
BEGIN
    v_result := public.evaluar_elegibilidad_ficha(p_prestatario_id, p_monto);
    IF NOT COALESCE((v_result->>'existe')::boolean, false) THEN RETURN v_result; END IF;
    v_bloqueos := v_result->'bloqueos';
    -- En RUC 10 la persona acreditada debe ser el titular del DNI embebido.
    IF EXISTS (
        SELECT 1 FROM public.empresas e
        WHERE e.prestatario_id = p_prestatario_id
          AND e.ruc::text ~ '^10[0-9]{9}$'
          AND NOT EXISTS (
              SELECT 1 FROM public.representantes_empresa r
              JOIN public.personas_naturales pn ON pn.prestatario_id = r.persona_id
              WHERE r.empresa_id = e.prestatario_id
                AND pn.dni::text = substring(e.ruc::text, 3, 8)
                AND r.autorizacion_comprobada
                AND r.fuente IS NOT NULL
                AND r.comprobado_en IS NOT NULL
                AND length(trim(r.evidencia_referencia)) >= 5
                AND public.dni_revision_vigente(r.persona_id)
          )
    ) AND NOT v_bloqueos ? 'BLOQUEADO_TITULAR_RUC10' THEN
        v_bloqueos := v_bloqueos || jsonb_build_array('BLOQUEADO_TITULAR_RUC10');
    END IF;
    FOR v_otro IN SELECT id FROM public.fichas_cupo(p_prestatario_id) WHERE id <> p_prestatario_id LOOP
        v_otra := public.evaluar_elegibilidad_ficha(v_otro, NULL);
        FOR v_codigo IN SELECT jsonb_array_elements_text(v_otra->'bloqueos') LOOP
            IF v_codigo IN ('BLOQUEADO_INCIDENCIA_IDENTIDAD', 'BLOQUEADO_AUDITADO', 'MOROSO', 'EXTRAJUDICIAL')
               AND NOT v_bloqueos ? v_codigo THEN
                v_bloqueos := v_bloqueos || jsonb_build_array(v_codigo);
            END IF;
        END LOOP;
    END LOOP;
    SELECT EXISTS (
        SELECT 1 FROM public.prestamos p
        WHERE p.prestatario_id IN (SELECT id FROM public.fichas_cupo(p_prestatario_id))
          AND p.estado <> 'ANULADO_SIN_DESEMBOLSO'
    ) INTO v_historial;
    v_result := jsonb_set(v_result, '{clasificacion}', to_jsonb(CASE WHEN v_historial THEN 'REGULAR' ELSE 'NUEVO' END::text));
    v_result := jsonb_set(v_result, '{bloqueos}', v_bloqueos);
    IF jsonb_array_length(v_bloqueos) > 0 THEN
        v_result := jsonb_set(jsonb_set(v_result, '{elegible}', 'false'), '{motivo}', v_bloqueos->0);
    END IF;
    RETURN v_result;
END;
$$;

REVOKE ALL ON FUNCTION public.evaluar_elegibilidad(uuid, numeric) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.evaluar_elegibilidad(uuid, numeric) TO service_role;

-- ---------------------------------------------------------------------------
-- 3) Restaura la reserva con representante por préstamo (RUC 20) y agrega el
--    plazo único de 30 días. La definición de 20261208100000 había deshecho la
--    selección de representante y el lock por identidad DNI / RUC 10.
-- ---------------------------------------------------------------------------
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

-- ---------------------------------------------------------------------------
-- 4) La edición de términos desde desembolsos sigue retirada en este MVP.
--    20261208100000 la reintrodujo al partir de una base anterior; se vuelve a
--    retirar para no abrir una vía que no usa la aplicación.
-- ---------------------------------------------------------------------------
DROP FUNCTION IF EXISTS public.editar_prestamo_pendiente(UUID, NUMERIC, INTEGER, JSONB);
