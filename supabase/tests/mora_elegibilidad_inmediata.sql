\set ON_ERROR_STOP on
BEGIN;

DO $$
DECLARE
    v_cliente uuid;
    v_actor uuid := gen_random_uuid();
    v_dni text;
    v_prestamo uuid;
    v_cuota uuid;
    v_pago uuid;
    v_hoy date := (now() AT TIME ZONE 'America/Lima')::date;
    v_resultado jsonb;
BEGIN
    INSERT INTO auth.users(id,email) VALUES(v_actor,v_actor::text || '@example.invalid');
    INSERT INTO public.perfiles(auth_user_id,nombre_visible,rol,sucursal_id) VALUES(v_actor,'Prueba','SUPERVISOR_FINANCIERO',(SELECT id FROM public.sucursales WHERE codigo = 'TRU'));
    INSERT INTO public.prestatarios (tipo, estado) VALUES ('PERSONA_NATURAL', 'NUEVO') RETURNING id INTO v_cliente;
    SELECT lpad(n::text, 8, '0') INTO v_dni FROM generate_series(91000000, 91000999) n WHERE NOT EXISTS (SELECT 1 FROM public.personas_naturales WHERE dni = lpad(n::text, 8, '0')) LIMIT 1;
    INSERT INTO public.personas_naturales(prestatario_id,dni,nombres,apellido_paterno,apellido_materno,fecha_nacimiento) VALUES(v_cliente,v_dni,'Prueba','Prueba','Prueba','1990-01-01');
    PERFORM public.registrar_revision_dni(v_cliente,v_hoy,false,v_actor);
    INSERT INTO public.prestamos (prestatario_id, sucursal_id, principal, capital_insoluto, reserva_capital, tea, plazo_meses, estado, fecha_originacion, desembolsado_en)
    VALUES (v_cliente, (SELECT id FROM public.sucursales WHERE codigo = 'TRU'), 100, 100, 0, 0.30, 1, 'ACTIVO', v_hoy - 30, now()) RETURNING id INTO v_prestamo;
    INSERT INTO public.cuotas (prestamo_id, numero, vencimiento, capital_programado, interes_programado, total_programado)
    VALUES (v_prestamo, 1, v_hoy, 100, 0, 100) RETURNING id INTO v_cuota;

    v_resultado := public.evaluar_elegibilidad(v_cliente, 1);
    IF NOT (v_resultado->>'elegible')::boolean THEN RAISE EXCEPTION 'No debe haber mora el día del vencimiento: %', v_resultado; END IF;

    UPDATE public.cuotas SET vencimiento = v_hoy - 1 WHERE id = v_cuota;
    v_resultado := public.reservar_cupo(v_cliente, 1, 1, (SELECT id FROM public.sucursales WHERE codigo = 'PIU'), NULL, NULL);
    IF v_resultado->>'motivo' <> 'MOROSO' THEN RAISE EXCEPTION 'La cuota vencida debe bloquear otra sucursal: %', v_resultado; END IF;
    IF EXISTS (SELECT 1 FROM public.eventos_mora WHERE prestamo_id = v_prestamo) THEN RAISE EXCEPTION 'La prueba requiere que el proceso diario no se haya ejecutado'; END IF;

    INSERT INTO public.pagos (prestamo_id, monto, medio, referencia, estado, confirmado_en)
    VALUES (v_prestamo, 100, 'TRANSFERENCIA', 'T-1', 'CONFIRMADO', now()) RETURNING id INTO v_pago;
    INSERT INTO public.pagos_imputaciones (pago_id, cuota_id, importe_capital, importe_interes)
    VALUES (v_pago, v_cuota, 100, 0);
    v_resultado := public.evaluar_elegibilidad(v_cliente, 1);
    IF NOT (v_resultado->>'elegible')::boolean THEN RAISE EXCEPTION 'La cuota pagada no debe bloquear: %', v_resultado; END IF;
    RAISE NOTICE 'OK: vencimiento, mora sin cron, sucursales y pago';
END $$;

ROLLBACK;
