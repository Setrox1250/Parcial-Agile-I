-- La revisión de un documento caducado debe invalidar una revisión anterior;
-- rechazar la solicitud sin guardar el resultado dejaría una habilitación falsa.
CREATE OR REPLACE FUNCTION public.registrar_revision_dni(p_persona_id uuid, p_fecha_caducidad date, p_no_caduca boolean, p_actor uuid, p_sucursal_id uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE v_perfil public.perfiles%ROWTYPE; v_sucursal uuid; v_id uuid; v_hoy date := (now() AT TIME ZONE 'America/Lima')::date;
BEGIN
    SELECT * INTO v_perfil FROM public.perfiles WHERE auth_user_id = p_actor;
    IF NOT FOUND OR NOT v_perfil.activo THEN RETURN jsonb_build_object('ok', false, 'motivo', 'ACTOR_SIN_SUCURSAL'); END IF;
    IF v_perfil.rol = 'SUPERVISOR_FINANCIERO' THEN v_sucursal := v_perfil.sucursal_id;
    ELSIF v_perfil.rol = 'ADMIN' THEN v_sucursal := p_sucursal_id;
    ELSE RETURN jsonb_build_object('ok', false, 'motivo', 'ACTOR_SIN_SUCURSAL'); END IF;
    IF NOT EXISTS (SELECT 1 FROM public.sucursales WHERE id = v_sucursal AND estado = 'ACTIVA') THEN
        RETURN jsonb_build_object('ok', false, 'motivo', 'ACTOR_SIN_SUCURSAL');
    END IF;
    PERFORM 1 FROM public.prestatarios WHERE id = p_persona_id FOR UPDATE;
    IF NOT FOUND OR NOT EXISTS (SELECT 1 FROM public.personas_naturales WHERE prestatario_id = p_persona_id) THEN
        RETURN jsonb_build_object('ok', false, 'motivo', 'PERSONA_INEXISTENTE');
    END IF;
    IF p_no_caduca IS NULL OR (p_no_caduca AND p_fecha_caducidad IS NOT NULL) OR (NOT p_no_caduca AND p_fecha_caducidad IS NULL) THEN
        RETURN jsonb_build_object('ok', false, 'motivo', 'CADUCIDAD_INVALIDA');
    END IF;
    INSERT INTO public.verificaciones_presenciales_dni(persona_id, fecha_caducidad, no_caduca, asesor_id, sucursal_id)
    VALUES (p_persona_id, p_fecha_caducidad, p_no_caduca, p_actor, v_sucursal) RETURNING id INTO v_id;
    IF NOT p_no_caduca AND p_fecha_caducidad < v_hoy THEN
        RETURN jsonb_build_object('ok', false, 'motivo', 'DNI_CADUCADO', 'verificacion_id', v_id);
    END IF;
    RETURN jsonb_build_object('ok', true, 'verificacion_id', v_id);
END $$;

CREATE OR REPLACE FUNCTION public.registrar_revision_dni(p_persona_id uuid, p_fecha_caducidad date, p_no_caduca boolean, p_actor uuid)
RETURNS jsonb LANGUAGE sql SECURITY DEFINER SET search_path = public, pg_temp AS $$
    SELECT public.registrar_revision_dni(p_persona_id, p_fecha_caducidad, p_no_caduca, p_actor, NULL);
$$;
