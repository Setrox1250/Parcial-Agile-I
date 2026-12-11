-- Verificación presencial: no afirma consulta registral de vigencia ni guarda fotos.
CREATE TABLE public.verificaciones_presenciales_dni (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    persona_id uuid NOT NULL REFERENCES public.personas_naturales(prestatario_id) ON DELETE RESTRICT,
    fecha_caducidad date,
    no_caduca boolean NOT NULL DEFAULT false,
    asesor_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE RESTRICT,
    sucursal_id uuid NOT NULL REFERENCES public.sucursales(id) ON DELETE RESTRICT,
    verificado_en timestamptz NOT NULL DEFAULT clock_timestamp(),
    CONSTRAINT verificacion_fecha_o_no_caduca CHECK ((no_caduca AND fecha_caducidad IS NULL) OR (NOT no_caduca AND fecha_caducidad IS NOT NULL))
);
CREATE INDEX verificaciones_dni_persona_fecha ON public.verificaciones_presenciales_dni(persona_id, verificado_en DESC, id DESC);
ALTER TABLE public.verificaciones_presenciales_dni ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.verificaciones_presenciales_dni FROM PUBLIC, anon, authenticated;

CREATE FUNCTION public.registrar_revision_dni(p_persona_id uuid, p_fecha_caducidad date, p_no_caduca boolean, p_actor uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE v_perfil public.perfiles%ROWTYPE; v_id uuid; v_hoy date := (now() AT TIME ZONE 'America/Lima')::date;
BEGIN
    SELECT * INTO v_perfil FROM public.perfiles WHERE auth_user_id = p_actor;
    IF NOT FOUND OR NOT v_perfil.activo OR v_perfil.rol NOT IN ('ADMIN', 'SUPERVISOR_FINANCIERO') OR v_perfil.sucursal_id IS NULL THEN
        RETURN jsonb_build_object('ok', false, 'motivo', 'ACTOR_SIN_SUCURSAL');
    END IF;
    IF NOT EXISTS (SELECT 1 FROM public.personas_naturales WHERE prestatario_id = p_persona_id) THEN
        RETURN jsonb_build_object('ok', false, 'motivo', 'PERSONA_INEXISTENTE');
    END IF;
    IF p_no_caduca IS NULL OR (p_no_caduca AND p_fecha_caducidad IS NOT NULL)
       OR (NOT p_no_caduca AND (p_fecha_caducidad IS NULL OR p_fecha_caducidad < v_hoy)) THEN
        RETURN jsonb_build_object('ok', false, 'motivo', 'CADUCIDAD_INVALIDA');
    END IF;
    INSERT INTO public.verificaciones_presenciales_dni(persona_id, fecha_caducidad, no_caduca, asesor_id, sucursal_id)
    VALUES (p_persona_id, p_fecha_caducidad, p_no_caduca, p_actor, v_perfil.sucursal_id) RETURNING id INTO v_id;
    RETURN jsonb_build_object('ok', true, 'verificacion_id', v_id);
END $$;
REVOKE ALL ON FUNCTION public.registrar_revision_dni(uuid, date, boolean, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.registrar_revision_dni(uuid, date, boolean, uuid) TO service_role;

CREATE FUNCTION public.dni_revision_vigente(p_persona uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
    SELECT COALESCE((SELECT (v.verificado_en AT TIME ZONE 'America/Lima')::date = (now() AT TIME ZONE 'America/Lima')::date
        AND (v.no_caduca OR v.fecha_caducidad >= (now() AT TIME ZONE 'America/Lima')::date)
        FROM public.verificaciones_presenciales_dni v WHERE v.persona_id = p_persona
        ORDER BY v.verificado_en DESC, v.id DESC LIMIT 1), false);
$$;
REVOKE ALL ON FUNCTION public.dni_revision_vigente(uuid) FROM PUBLIC, anon, authenticated, service_role;

ALTER FUNCTION public.evaluar_elegibilidad(uuid, numeric) RENAME TO evaluar_elegibilidad_sin_revision;
REVOKE ALL ON FUNCTION public.evaluar_elegibilidad_sin_revision(uuid, numeric) FROM PUBLIC, anon, authenticated, service_role;
CREATE FUNCTION public.evaluar_elegibilidad(p_prestatario_id uuid, p_monto numeric(12,2) DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE v_resultado jsonb; v_tipo text; v_ok boolean; v_bloqueos jsonb;
BEGIN
    v_resultado := public.evaluar_elegibilidad_sin_revision(p_prestatario_id, p_monto);
    IF NOT COALESCE((v_resultado->>'existe')::boolean, false) THEN RETURN v_resultado; END IF;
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
REVOKE ALL ON FUNCTION public.evaluar_elegibilidad(uuid, numeric) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.evaluar_elegibilidad(uuid, numeric) TO service_role;
