-- Prueba transaccional. No deja préstamos ni movimientos de caja.
BEGIN;
UPDATE public.configuracion_originacion SET modo_demo = true WHERE id;
DO $$
DECLARE
    v_actor uuid;
    v_sede uuid;
    v_cliente uuid;
    v_dni text;
    v_hoy date := (now() AT TIME ZONE 'America/Lima')::date;
    v_dias integer;
    v_fecha date;
    v_res jsonb;
    v_prestamo uuid;
    v_cuota uuid;
BEGIN
    SELECT auth_user_id, sucursal_id INTO v_actor, v_sede FROM public.perfiles
    WHERE rol = 'SUPERVISOR_FINANCIERO' AND activo AND sucursal_id IS NOT NULL LIMIT 1;
    IF v_actor IS NULL THEN
        v_actor := gen_random_uuid();
        INSERT INTO auth.users (id, email) VALUES (v_actor, v_actor::text || '@example.invalid');
        SELECT id INTO STRICT v_sede FROM public.sucursales WHERE codigo = 'TRU';
        INSERT INTO public.perfiles (auth_user_id, nombre_visible, rol, sucursal_id)
        VALUES (v_actor, 'Prueba', 'SUPERVISOR_FINANCIERO', v_sede);
    END IF;
    FOREACH v_dias IN ARRAY ARRAY[0, 30, 31, 400] LOOP
        v_fecha := v_hoy - v_dias;
        SELECT n::text INTO STRICT v_dni FROM generate_series(91880000,91880999) n
        WHERE NOT EXISTS (SELECT 1 FROM public.personas_naturales WHERE dni = n::text) LIMIT 1;
        INSERT INTO public.prestatarios (tipo, estado) VALUES ('PERSONA_NATURAL','NUEVO') RETURNING id INTO v_cliente;
        INSERT INTO public.personas_naturales (prestatario_id,dni,nombres,apellido_paterno,apellido_materno,fecha_nacimiento)
        VALUES (v_cliente,v_dni,'Demo','Prueba','Histórico','1990-01-01');
        v_res := public.originar_prestamo(v_cliente,100,1,v_sede,v_fecha,v_actor,gen_random_uuid()::text,
            jsonb_build_array(jsonb_build_object('numero',1,'vencimiento',v_fecha+30,'capital',100,'interes',2.21,'total',102.21)));
        IF v_res->>'ok' IS DISTINCT FROM 'true' THEN RAISE EXCEPTION 'Originación fallida %', v_res; END IF;
        v_prestamo := (v_res->>'prestamo_id')::uuid;
        SELECT id INTO STRICT v_cuota FROM public.cuotas WHERE prestamo_id=v_prestamo AND vencimiento=v_fecha+30;
        IF EXISTS (SELECT 1 FROM public.eventos_mora WHERE prestamo_id=v_prestamo) THEN
            RAISE EXCEPTION 'Se generó mora antes de la entrega';
        END IF;
        v_res := public.confirmar_desembolso(v_prestamo,'TRANSFERENCIA',gen_random_uuid()::text,v_actor,gen_random_uuid()::text);
        IF v_res->>'ok' IS DISTINCT FROM 'true' THEN RAISE EXCEPTION 'Desembolso fallido %', v_res; END IF;
        IF (EXISTS (SELECT 1 FROM public.eventos_mora WHERE prestamo_id=v_prestamo AND inicio_mora=v_fecha+31 AND fecha_fin IS NULL)) <> (v_dias>30)
           OR (EXISTS (SELECT 1 FROM public.expedientes_extrajudicial WHERE prestamo_id=v_prestamo AND estado='ABIERTO')) <> (v_dias=400)
           OR (v_dias<=30 AND public.mora_generada_cuota(v_cuota,v_hoy)<>0)
           OR (v_dias=31 AND public.mora_generada_cuota(v_cuota,v_hoy)<>1.02) THEN
            RAISE EXCEPTION 'Mora o expediente incorrecto al originar hace % días', v_dias;
        END IF;
    END LOOP;
END $$;
ROLLBACK;
