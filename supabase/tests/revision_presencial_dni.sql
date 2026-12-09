\set ON_ERROR_STOP on
BEGIN;
DO $$
DECLARE
    v_actor uuid := gen_random_uuid(); v_admin uuid := gen_random_uuid(); v_persona uuid; v_dni text; v_res jsonb;
    v_hoy date := (now() AT TIME ZONE 'America/Lima')::date;
BEGIN
    INSERT INTO auth.users (id, email) VALUES (v_actor, v_actor::text || '@example.invalid');
    INSERT INTO auth.users (id, email) VALUES (v_admin, v_admin::text || '@example.invalid');
    INSERT INTO public.perfiles (auth_user_id, nombre_visible, rol, sucursal_id)
    VALUES (v_actor, 'Prueba', 'SUPERVISOR_FINANCIERO', (SELECT id FROM public.sucursales WHERE codigo = 'TRU'));
    INSERT INTO public.perfiles (auth_user_id,nombre_visible,rol) VALUES (v_admin,'Prueba admin','ADMIN');
    SELECT lpad(n::text, 8, '0') INTO v_dni FROM generate_series(91000000, 91000999) n
    WHERE NOT EXISTS (SELECT 1 FROM public.personas_naturales WHERE dni = lpad(n::text, 8, '0')) LIMIT 1;
    INSERT INTO public.prestatarios (tipo, estado) VALUES ('PERSONA_NATURAL', 'NUEVO') RETURNING id INTO v_persona;
    INSERT INTO public.personas_naturales(prestatario_id, dni, nombres, apellido_paterno, apellido_materno, fecha_nacimiento)
    VALUES (v_persona, v_dni, 'Prueba', 'Prueba', 'Prueba', '1990-01-01');
    v_res := public.reservar_cupo(v_persona, 100, 1, (SELECT id FROM public.sucursales WHERE codigo = 'PIU'), NULL, NULL);
    IF v_res->>'motivo' <> 'DNI_REVISION_PRESENCIAL_PENDIENTE' THEN RAISE EXCEPTION 'Debe bloquear sin revisión: %', v_res; END IF;
    v_res := public.registrar_revision_dni(v_persona, v_hoy - 1, false, v_actor);
    IF v_res->>'motivo' <> 'DNI_CADUCADO' THEN RAISE EXCEPTION 'Aceptó DNI caducado: %', v_res; END IF;
    v_res := public.registrar_revision_dni(v_persona, v_hoy, false, v_admin, NULL);
    IF v_res->>'motivo' <> 'ACTOR_SIN_SUCURSAL' THEN RAISE EXCEPTION 'Admin no indicó sede: %', v_res; END IF;
    v_res := public.registrar_revision_dni(v_persona, v_hoy, false, v_admin, (SELECT id FROM public.sucursales WHERE codigo = 'TRU'));
    IF NOT (v_res->>'ok')::boolean THEN RAISE EXCEPTION 'Admin con sede no pudo revisar: %', v_res; END IF;
    v_res := public.registrar_revision_dni(v_persona, v_hoy, false, v_actor);
    IF NOT (v_res->>'ok')::boolean THEN RAISE EXCEPTION 'No registró revisión: %', v_res; END IF;
    v_res := public.registrar_revision_dni(v_persona, v_hoy - 1, false, v_actor);
    IF v_res->>'motivo' <> 'DNI_CADUCADO' OR public.dni_revision_vigente(v_persona) THEN RAISE EXCEPTION 'Caducidad no anuló revisión previa: %', v_res; END IF;
    v_res := public.registrar_revision_dni(v_persona, v_hoy, false, v_actor);
    v_res := public.reservar_cupo(v_persona, 100, 1, (SELECT id FROM public.sucursales WHERE codigo = 'PIU'), NULL, NULL);
    IF NOT (v_res->>'ok')::boolean THEN RAISE EXCEPTION 'Debe permitir tras revisión: %', v_res; END IF;
    IF has_function_privilege('authenticated', 'public.registrar_revision_dni(uuid,date,boolean,uuid)', 'EXECUTE') THEN RAISE EXCEPTION 'RPC accesible directamente'; END IF;
    RAISE NOTICE 'OK: revisión requerida, caducidad, permisos y cupo multisucursal';
END $$;
ROLLBACK;
