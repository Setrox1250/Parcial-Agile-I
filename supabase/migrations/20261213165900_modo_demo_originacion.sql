-- El modo demo se activa en la base aislada que prepara scripts/revision-local.sh.
CREATE TABLE public.configuracion_originacion (
    id boolean PRIMARY KEY DEFAULT true CHECK (id),
    modo_demo boolean NOT NULL DEFAULT false
);
INSERT INTO public.configuracion_originacion DEFAULT VALUES;
ALTER TABLE public.configuracion_originacion ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.configuracion_originacion FROM PUBLIC, anon, authenticated, service_role;

CREATE FUNCTION public.originacion_modo_demo()
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
    SELECT COALESCE((SELECT modo_demo FROM public.configuracion_originacion WHERE id), false);
$$;
REVOKE ALL ON FUNCTION public.originacion_modo_demo() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.originacion_modo_demo() TO service_role;

CREATE OR REPLACE FUNCTION public.evaluar_elegibilidad_ficha(p_prestatario_id uuid, p_monto numeric(12,2) DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE v_resultado jsonb; v_tipo text; v_ok boolean; v_bloqueos jsonb;
BEGIN
    v_resultado := public.evaluar_elegibilidad_sin_revision(p_prestatario_id, p_monto);
    IF public.originacion_modo_demo() OR NOT COALESCE((v_resultado->>'existe')::boolean, false) THEN
        RETURN v_resultado;
    END IF;
    SELECT tipo INTO v_tipo FROM public.prestatarios WHERE id = p_prestatario_id;
    IF v_tipo = 'PERSONA_NATURAL' THEN
        v_ok := public.dni_revision_vigente(p_prestatario_id);
    ELSE
        SELECT EXISTS (SELECT 1 FROM public.representantes_empresa r
            WHERE r.empresa_id = p_prestatario_id AND r.autorizacion_comprobada = true
              AND r.fuente IS NOT NULL AND r.comprobado_en IS NOT NULL
              AND length(trim(r.evidencia_referencia)) >= 5 AND public.dni_revision_vigente(r.persona_id)) INTO v_ok;
    END IF;
    IF NOT v_ok THEN
        v_bloqueos := (v_resultado->'bloqueos') || jsonb_build_array('DNI_REVISION_PRESENCIAL_PENDIENTE');
        v_resultado := jsonb_set(v_resultado, '{bloqueos}', v_bloqueos);
        v_resultado := jsonb_set(v_resultado, '{elegible}', 'false'::jsonb);
        v_resultado := jsonb_set(v_resultado, '{motivo}', v_bloqueos->0);
    END IF;
    RETURN v_resultado;
END $$;
CREATE OR REPLACE FUNCTION public.representantes_para_prestamo(p_empresa uuid)
RETURNS TABLE(persona_id uuid,dni text,nombre text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=public,pg_temp AS $$
    SELECT pn.prestatario_id,pn.dni::text,concat_ws(' ',pn.nombres,pn.apellido_paterno,pn.apellido_materno)
    FROM public.representantes_empresa r
    JOIN public.personas_naturales pn ON pn.prestatario_id=r.persona_id
    JOIN public.empresas e ON e.prestatario_id=r.empresa_id
    WHERE r.empresa_id=p_empresa AND r.autorizacion_comprobada AND r.fuente IS NOT NULL
      AND r.comprobado_en IS NOT NULL AND length(trim(r.evidencia_referencia))>=5
      AND (public.originacion_modo_demo() OR public.dni_revision_vigente(r.persona_id))
      AND (e.ruc::text NOT LIKE '10%' OR pn.dni::text=substring(e.ruc::text,3,8))
    ORDER BY pn.dni;
$$;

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
                AND (public.originacion_modo_demo() OR public.dni_revision_vigente(r.persona_id))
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
