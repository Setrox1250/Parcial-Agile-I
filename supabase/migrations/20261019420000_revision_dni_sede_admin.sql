-- Un administrador global debe indicar la sede en que realizó la revisión.
CREATE FUNCTION public.registrar_revision_dni(p_persona_id uuid, p_fecha_caducidad date, p_no_caduca boolean, p_actor uuid, p_sucursal_id uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE v_perfil public.perfiles%ROWTYPE; v_id uuid; v_hoy date := (now() AT TIME ZONE 'America/Lima')::date;
BEGIN
    SELECT * INTO v_perfil FROM public.perfiles WHERE auth_user_id = p_actor;
    IF NOT FOUND OR NOT v_perfil.activo THEN RETURN jsonb_build_object('ok', false, 'motivo', 'ACTOR_SIN_SUCURSAL'); END IF;
    IF v_perfil.rol = 'SUPERVISOR_FINANCIERO' THEN
        RETURN public.registrar_revision_dni(p_persona_id, p_fecha_caducidad, p_no_caduca, p_actor);
    END IF;
    IF v_perfil.rol <> 'ADMIN' OR NOT EXISTS (SELECT 1 FROM public.sucursales WHERE id = p_sucursal_id AND estado = 'ACTIVA') THEN
        RETURN jsonb_build_object('ok', false, 'motivo', 'ACTOR_SIN_SUCURSAL');
    END IF;
    IF NOT EXISTS (SELECT 1 FROM public.personas_naturales WHERE prestatario_id = p_persona_id) THEN RETURN jsonb_build_object('ok', false, 'motivo', 'PERSONA_INEXISTENTE'); END IF;
    IF p_no_caduca IS NULL OR (p_no_caduca AND p_fecha_caducidad IS NOT NULL) OR (NOT p_no_caduca AND (p_fecha_caducidad IS NULL OR p_fecha_caducidad < v_hoy)) THEN
        RETURN jsonb_build_object('ok', false, 'motivo', 'CADUCIDAD_INVALIDA');
    END IF;
    INSERT INTO public.verificaciones_presenciales_dni(persona_id, fecha_caducidad, no_caduca, asesor_id, sucursal_id)
    VALUES (p_persona_id, p_fecha_caducidad, p_no_caduca, p_actor, p_sucursal_id) RETURNING id INTO v_id;
    RETURN jsonb_build_object('ok', true, 'verificacion_id', v_id);
END $$;
REVOKE ALL ON FUNCTION public.registrar_revision_dni(uuid,date,boolean,uuid,uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.registrar_revision_dni(uuid,date,boolean,uuid,uuid) TO service_role;
