\set ON_ERROR_STOP on
-- Configuración: firma del negocio (una sola fila, solo por RPC) e interruptor del modo demo.
BEGIN;
DO $$
DECLARE
    v_actor uuid := gen_random_uuid();
    v_error text;
    v_funcion text;
    v_modo boolean;
    v_leido boolean;
BEGIN
    INSERT INTO auth.users(id, email) VALUES (v_actor, v_actor::text || '@example.invalid');

    IF public.obtener_firma_negocio() IS NOT NULL THEN RAISE EXCEPTION 'sin configurar, la firma debe ser NULL'; END IF;

    PERFORM public.guardar_firma_negocio('data:image/png;base64,AAAA', v_actor);
    IF public.obtener_firma_negocio() <> 'data:image/png;base64,AAAA' THEN RAISE EXCEPTION 'la firma guardada no se devuelve'; END IF;

    PERFORM public.guardar_firma_negocio('data:image/png;base64,BBBB', v_actor);
    IF public.obtener_firma_negocio() <> 'data:image/png;base64,BBBB'
       OR (SELECT count(*) FROM public.configuracion_firma) <> 1 THEN
        RAISE EXCEPTION 'guardar de nuevo debe reemplazar la firma y mantener una sola fila';
    END IF;
    IF (SELECT actualizado_por FROM public.configuracion_firma) <> v_actor THEN RAISE EXCEPTION 'debe registrar quién la actualizó'; END IF;

    BEGIN
        PERFORM public.guardar_firma_negocio('data:image/svg+xml;base64,AAAA', v_actor);
    EXCEPTION WHEN check_violation THEN v_error := 'check';
    END;
    IF v_error IS DISTINCT FROM 'check' THEN RAISE EXCEPTION 'un valor que no es PNG debe rechazarse'; END IF;
    v_error := NULL;
    BEGIN
        PERFORM public.guardar_firma_negocio('data:image/png;base64,' || repeat('A', 300000), v_actor);
    EXCEPTION WHEN check_violation THEN v_error := 'check';
    END;
    IF v_error IS DISTINCT FROM 'check' THEN RAISE EXCEPTION 'una firma de más de 300000 caracteres debe rechazarse'; END IF;

    PERFORM public.quitar_firma_negocio(v_actor);
    IF public.obtener_firma_negocio() IS NOT NULL THEN RAISE EXCEPTION 'quitar debe dejar la firma en NULL'; END IF;

    v_modo := public.fijar_modo_demo(false);
    v_leido := public.originacion_modo_demo();
    IF v_modo IS DISTINCT FROM false OR v_leido IS DISTINCT FROM false THEN
        RAISE EXCEPTION 'fijar_modo_demo(false) debe dejar el modo producción (devolvió %, lee %)', v_modo, v_leido;
    END IF;
    v_modo := public.fijar_modo_demo(true);
    v_leido := public.originacion_modo_demo();
    IF v_modo IS DISTINCT FROM true OR v_leido IS DISTINCT FROM true THEN
        RAISE EXCEPTION 'fijar_modo_demo(true) debe dejar el modo demo (devolvió %, lee %)', v_modo, v_leido;
    END IF;

    FOREACH v_funcion IN ARRAY ARRAY[
        'public.obtener_firma_negocio()', 'public.guardar_firma_negocio(text, uuid)',
        'public.quitar_firma_negocio(uuid)', 'public.fijar_modo_demo(boolean)'] LOOP
        IF has_function_privilege('authenticated', v_funcion, 'EXECUTE') OR has_function_privilege('anon', v_funcion, 'EXECUTE')
           OR NOT has_function_privilege('service_role', v_funcion, 'EXECUTE') THEN
            RAISE EXCEPTION 'permisos incorrectos en %', v_funcion;
        END IF;
    END LOOP;

    RAISE NOTICE 'OK: firma del negocio y modo demo por RPC';
END $$;
ROLLBACK;
