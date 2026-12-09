-- Prueba autocontenida: no elimina datos existentes y revierte todo al final.
\set ON_ERROR_STOP on
BEGIN;
DO $$
DECLARE
    v_cliente uuid;
    v_actor uuid := gen_random_uuid();
    v_dni text;
    v_prestamo uuid;
    v_trujillo uuid := (SELECT id FROM public.sucursales WHERE codigo = 'TRU');
    v_piura uuid := (SELECT id FROM public.sucursales WHERE codigo = 'PIU');
    v_resultado jsonb;
    v_hoy date := (now() AT TIME ZONE 'America/Lima')::date;
BEGIN
    INSERT INTO auth.users(id, email) VALUES(v_actor, v_actor::text || '@example.invalid');
    INSERT INTO public.perfiles(auth_user_id, nombre_visible, rol, sucursal_id) VALUES(v_actor, 'Prueba', 'SUPERVISOR_FINANCIERO', v_trujillo);
    PERFORM public.abrir_caja_asesor(v_actor, 0);
    INSERT INTO public.prestatarios (tipo, estado)
    VALUES ('PERSONA_NATURAL', 'NUEVO') RETURNING id INTO v_cliente;
    SELECT lpad(n::text, 8, '0') INTO v_dni FROM generate_series(91000000, 91000999) n WHERE NOT EXISTS (SELECT 1 FROM public.personas_naturales WHERE dni = lpad(n::text, 8, '0')) LIMIT 1;
    INSERT INTO public.personas_naturales(prestatario_id, dni, nombres, apellido_paterno, apellido_materno, fecha_nacimiento) VALUES(v_cliente, v_dni, 'Prueba', 'Prueba', 'Prueba', '1990-01-01');
    PERFORM public.registrar_revision_dni(v_cliente, v_hoy, false, v_actor);
    INSERT INTO public.prestamos (prestatario_id, sucursal_id, principal, capital_insoluto, reserva_capital, tea, plazo_meses, estado, fecha_originacion, desembolsado_en)
    VALUES (v_cliente, v_trujillo, 10000, 10000, 0, 0.30, 2, 'ACTIVO', v_hoy, now()) RETURNING id INTO v_prestamo;
    INSERT INTO public.cuotas (prestamo_id, numero, vencimiento, capital_programado, interes_programado, total_programado)
    VALUES (v_prestamo, 1, v_hoy + 30, 5000, 100, 5100),
           (v_prestamo, 2, v_hoy + 60, 5000, 100, 5100);

    v_resultado := public.reservar_cupo(v_cliente, 1, 1, v_piura, NULL, NULL);
    IF v_resultado->>'motivo' <> 'CUPO_INSUFICIENTE' THEN RAISE EXCEPTION 'Cupo completo debe bloquear otra sede: %', v_resultado; END IF;

    v_resultado := public.registrar_pago(v_prestamo, 5100, 'EFECTIVO', NULL, v_actor, NULL);
    IF NOT (v_resultado->>'ok')::boolean THEN RAISE EXCEPTION 'Falló el pago: %', v_resultado; END IF;
    IF public.calcular_exposicion(v_cliente) <> 5000 THEN RAISE EXCEPTION 'Solo los 5000 de capital deben liberar cupo'; END IF;

    v_resultado := public.reservar_cupo(v_cliente, 5000.01, 1, v_piura, NULL, NULL);
    IF v_resultado->>'motivo' <> 'CUPO_INSUFICIENTE' THEN RAISE EXCEPTION 'No debe superar el límite global: %', v_resultado; END IF;
    v_resultado := public.reservar_cupo(v_cliente, 5000, 1, v_piura, NULL, NULL);
    IF NOT (v_resultado->>'ok')::boolean OR public.calcular_exposicion(v_cliente) <> 10000 THEN
        RAISE EXCEPTION 'Debe permitir el cupo liberado exacto: %', v_resultado;
    END IF;
    v_resultado := public.reservar_cupo(v_cliente, 0.01, 1, v_trujillo, NULL, NULL);
    IF v_resultado->>'motivo' <> 'CUPO_INSUFICIENTE' THEN
        RAISE EXCEPTION 'La reserva en Piura debe ocupar cupo también en Trujillo: %', v_resultado;
    END IF;
    RAISE NOTICE 'OK: cupo global, pago de capital e intereses, límite exacto y sucursal';
END $$;
ROLLBACK;
