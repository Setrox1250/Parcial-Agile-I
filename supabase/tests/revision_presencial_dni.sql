\set ON_ERROR_STOP on
BEGIN;
UPDATE public.configuracion_originacion SET modo_demo = false WHERE id;
DO $$
DECLARE
    v_actor uuid := gen_random_uuid(); v_admin uuid := gen_random_uuid(); v_persona uuid; v_dni text; v_res jsonb;
    v_hoy date := (now() AT TIME ZONE 'America/Lima')::date;
    v_fecha date := v_hoy - 31;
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
    IF public.originacion_modo_demo() THEN RAISE EXCEPTION 'El modo demo debe venir desactivado'; END IF;
    IF has_function_privilege('authenticated', 'public.originacion_modo_demo()', 'EXECUTE')
       OR has_table_privilege('authenticated', 'public.configuracion_originacion', 'UPDATE') THEN
        RAISE EXCEPTION 'Una sesión cliente no debe poder cambiar el modo demo';
    END IF;
    v_res := public.evaluar_elegibilidad(v_persona, 100);
    IF v_res->>'motivo' <> 'DNI_REVISION_PRESENCIAL_PENDIENTE' THEN
        RAISE EXCEPTION 'Fuera de la demo debe exigir revisión: %', v_res;
    END IF;
    UPDATE public.configuracion_originacion SET modo_demo = true WHERE id;
    v_res := public.originar_prestamo(
        v_persona, 100, 1, (SELECT id FROM public.sucursales WHERE codigo = 'PIU'),
        v_fecha, NULL, NULL,
        jsonb_build_array(jsonb_build_object('numero', 1, 'vencimiento', v_fecha + 30, 'capital', 100, 'interes', 2.21, 'total', 102.21))
    );
    IF NOT (v_res->>'ok')::boolean THEN RAISE EXCEPTION 'Debe originar sin revisión: %', v_res; END IF;
    IF NOT EXISTS (
        SELECT 1 FROM public.prestamos p JOIN public.cuotas c ON c.prestamo_id = p.id
        WHERE p.id = (v_res->>'prestamo_id')::uuid AND p.fecha_originacion = v_fecha AND c.vencimiento = v_fecha + 30
    ) THEN RAISE EXCEPTION 'No se guardó la fecha anterior o el vencimiento a 30 días'; END IF;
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
    IF has_function_privilege('authenticated', 'public.registrar_revision_dni(uuid,date,boolean,uuid)', 'EXECUTE') THEN RAISE EXCEPTION 'RPC accesible directamente'; END IF;
    RAISE NOTICE 'OK: originación sin revisión, fecha histórica y registro de revisión protegido';
END $$;
ROLLBACK;
