-- Pruebas de la operación única. Todas las escrituras se revierten.
BEGIN;
UPDATE public.configuracion_originacion SET modo_demo = true WHERE id;
DO $$
DECLARE
    v_actor uuid := gen_random_uuid();
    v_sede uuid;
    v_cliente uuid;
    v_caja uuid;
    v_dni text;
    v_hoy date := (now() AT TIME ZONE 'America/Lima')::date;
    v_dias integer;
    v_fecha date;
    v_res jsonb;
    v_prestamo uuid;
    v_cuota uuid;
    v_clave text;
    v_metodo text;
    v_referencia text;
    v_cuotas jsonb;
BEGIN
    IF has_function_privilege('authenticated','public.originar_y_desembolsar(uuid,numeric,integer,uuid,date,uuid,text,jsonb,uuid,text,text)','EXECUTE')
        THEN RAISE EXCEPTION 'Acceso directo del cliente'; END IF;
    INSERT INTO auth.users (id,email) VALUES (v_actor,v_actor::text || '@example.invalid');
    SELECT id INTO STRICT v_sede FROM public.sucursales WHERE codigo = 'TRU';
    INSERT INTO public.perfiles (auth_user_id,nombre_visible,rol,sucursal_id)
        VALUES (v_actor,'Prueba','SUPERVISOR_FINANCIERO',v_sede);
    FOREACH v_dias IN ARRAY ARRAY[0, 30, 31, 400] LOOP
        v_fecha := v_hoy - v_dias;
        SELECT n::text INTO STRICT v_dni FROM generate_series(91882000,91882999) n
        WHERE NOT EXISTS (SELECT 1 FROM public.personas_naturales WHERE dni=n::text) LIMIT 1;
        INSERT INTO public.prestatarios (tipo,estado) VALUES ('PERSONA_NATURAL','NUEVO') RETURNING id INTO v_cliente;
        INSERT INTO public.personas_naturales (prestatario_id,dni,nombres,apellido_paterno,apellido_materno,fecha_nacimiento)
        VALUES (v_cliente,v_dni,'Demo','Prueba','Directo','1990-01-01');
        v_cuotas := jsonb_build_array(jsonb_build_object('numero',1,'vencimiento',v_fecha+30,'capital',100,'interes',2.21,'total',102.21));
        v_clave := gen_random_uuid()::text;
        IF v_dias IN (0,30) THEN
            BEGIN
                PERFORM public.originar_y_desembolsar(v_cliente,100,1,v_sede,v_fecha,v_actor,v_clave,v_cuotas,NULL,'EFECTIVO',NULL);
                RAISE EXCEPTION 'Aceptó efectivo sin caja o saldo';
            EXCEPTION WHEN raise_exception THEN
                IF SQLERRM <> (CASE WHEN v_dias=0 THEN 'CAJA_NO_ABIERTA' ELSE 'CAJA_SALDO_INSUFICIENTE' END) THEN RAISE; END IF;
            END;
            IF EXISTS (SELECT 1 FROM public.prestamos WHERE prestatario_id=v_cliente) THEN
                RAISE EXCEPTION 'Dejó reserva tras el error';
            END IF;
        END IF;
        IF v_dias=0 THEN
            v_caja := (public.abrir_caja_asesor(v_actor,110)->>'caja_id')::uuid;
            v_metodo := 'EFECTIVO';
            v_referencia := NULL;
        ELSE
            v_metodo := 'TRANSFERENCIA';
            v_referencia := gen_random_uuid()::text;
        END IF;
        v_res := public.originar_y_desembolsar(v_cliente,100,1,v_sede,v_fecha,v_actor,v_clave,v_cuotas,NULL,v_metodo,v_referencia);
        IF v_res->>'ok' IS DISTINCT FROM 'true' THEN RAISE EXCEPTION 'Falló el alta %', v_res; END IF;
        v_prestamo := (v_res->>'prestamo_id')::uuid;
        v_res := public.originar_y_desembolsar(v_cliente,100,1,v_sede,v_fecha,v_actor,v_clave,v_cuotas,NULL,v_metodo,v_referencia);
        IF v_res->>'idempotente' IS DISTINCT FROM 'true' OR public.saldo_caja(v_caja) IS DISTINCT FROM 10::numeric
            OR NOT EXISTS (SELECT 1 FROM public.prestamos p JOIN public.desembolsos d ON p.id=d.prestamo_id
                WHERE p.id=v_prestamo AND p.estado='ACTIVO' AND p.reserva_capital=0 AND p.capital_insoluto=100
                AND d.metodo=v_metodo AND d.importe=100 AND d.id=(v_res->>'desembolso_id')::uuid)
            THEN RAISE EXCEPTION 'Error al verificar la entrega o el reintento %',v_res; END IF;
        v_res := public.originar_y_desembolsar(v_cliente,100,1,v_sede,v_fecha,v_actor,v_clave,v_cuotas,NULL,'TRANSFERENCIA','diferente');
        IF v_res->>'motivo' IS DISTINCT FROM 'CLAVE_EN_USO' THEN RAISE EXCEPTION 'Reutilizó clave con otras condiciones'; END IF;
        SELECT id INTO STRICT v_cuota FROM public.cuotas WHERE prestamo_id=v_prestamo AND vencimiento=v_fecha+30;
        IF (EXISTS (SELECT 1 FROM public.eventos_mora WHERE prestamo_id=v_prestamo AND inicio_mora=v_fecha+31 AND fecha_fin IS NULL)) <> (v_dias>30)
           OR (EXISTS (SELECT 1 FROM public.expedientes_extrajudicial WHERE prestamo_id=v_prestamo AND estado='ABIERTO')) <> (v_dias=400)
           OR (v_dias<=30 AND public.mora_generada_cuota(v_cuota,v_hoy)<>0)
           OR (v_dias=31 AND public.mora_generada_cuota(v_cuota,v_hoy)<>1.02) THEN
            RAISE EXCEPTION 'Mora o expediente incorrecto al originar hace % días', v_dias;
        END IF;
    END LOOP;
END $$;
ROLLBACK;
