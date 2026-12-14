\set ON_ERROR_STOP on
-- Firma del prestatario: se guarda una sola vez por préstamo y solo por RPC.
BEGIN;
DO $$
DECLARE
    v_actor uuid := gen_random_uuid();
    v_sede uuid;
    v_cliente uuid;
    v_dni text;
    v_res jsonb;
    v_prestamo uuid;
    v_error text;
    v_anon boolean;
    v_hoy date := (now() AT TIME ZONE 'America/Lima')::date;
BEGIN
    INSERT INTO auth.users (id, email) VALUES (v_actor, v_actor::text || '@example.invalid');
    SELECT id INTO STRICT v_sede FROM public.sucursales WHERE codigo = 'TRU';
    INSERT INTO public.perfiles (auth_user_id, nombre_visible, rol, sucursal_id)
    VALUES (v_actor, 'Prueba', 'SUPERVISOR_FINANCIERO', v_sede);
    SELECT n::text INTO STRICT v_dni FROM generate_series(91890000,91890999) n
    WHERE NOT EXISTS (SELECT 1 FROM public.personas_naturales WHERE dni = n::text) LIMIT 1;
    INSERT INTO public.prestatarios (tipo, estado) VALUES ('PERSONA_NATURAL','NUEVO') RETURNING id INTO v_cliente;
    INSERT INTO public.personas_naturales (prestatario_id,dni,nombres,apellido_paterno,apellido_materno,fecha_nacimiento)
    VALUES (v_cliente,v_dni,'Firma','Prueba','Cliente','1990-01-01');
    v_res := public.originar_prestamo(v_cliente,100,1,v_sede,v_hoy,v_actor,gen_random_uuid()::text,
        jsonb_build_array(jsonb_build_object('numero',1,'vencimiento',v_hoy+30,'capital',100,'interes',2.21,'total',102.21)));
    IF v_res->>'ok' IS DISTINCT FROM 'true' THEN RAISE EXCEPTION 'Originación fallida %', v_res; END IF;
    v_prestamo := (v_res->>'prestamo_id')::uuid;

    IF (SELECT firma_prestatario FROM public.prestamos WHERE id = v_prestamo) IS NOT NULL THEN
        RAISE EXCEPTION 'un préstamo nuevo no tiene firma';
    END IF;

    IF public.registrar_firma_prestatario(v_prestamo, 'data:image/png;base64,AAAA') IS NOT TRUE THEN
        RAISE EXCEPTION 'la primera firma debe guardarse';
    END IF;
    IF (SELECT firma_prestatario FROM public.prestamos WHERE id = v_prestamo) <> 'data:image/png;base64,AAAA' THEN
        RAISE EXCEPTION 'la firma guardada no coincide';
    END IF;

    IF public.registrar_firma_prestatario(v_prestamo, 'data:image/png;base64,BBBB') IS NOT FALSE THEN
        RAISE EXCEPTION 'una segunda firma no debe reemplazar a la primera';
    END IF;
    IF (SELECT firma_prestatario FROM public.prestamos WHERE id = v_prestamo) <> 'data:image/png;base64,AAAA' THEN
        RAISE EXCEPTION 'la firma original debe conservarse';
    END IF;

    BEGIN
        UPDATE public.prestamos SET firma_prestatario = NULL WHERE id = v_prestamo;
        PERFORM public.registrar_firma_prestatario(v_prestamo, 'data:image/svg+xml;base64,AAAA');
    EXCEPTION WHEN check_violation THEN v_error := 'check';
    END;
    IF v_error IS DISTINCT FROM 'check' THEN RAISE EXCEPTION 'un valor que no es PNG debe rechazarse'; END IF;

    IF public.registrar_firma_prestatario(gen_random_uuid(), 'data:image/png;base64,AAAA') IS NOT FALSE THEN
        RAISE EXCEPTION 'un préstamo inexistente no guarda nada';
    END IF;

    SELECT has_function_privilege('anon', 'public.registrar_firma_prestatario(uuid,text)', 'EXECUTE')
        OR has_function_privilege('authenticated', 'public.registrar_firma_prestatario(uuid,text)', 'EXECUTE')
    INTO v_anon;
    IF v_anon THEN RAISE EXCEPTION 'anon y authenticated no deben ejecutar la RPC'; END IF;
END $$;
ROLLBACK;
