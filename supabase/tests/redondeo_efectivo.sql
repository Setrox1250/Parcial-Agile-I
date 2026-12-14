\set ON_ERROR_STOP on
-- Redondeo en efectivo: el cobro que liquida una cuota se redondea hacia abajo
-- (S/ 0.01 a 0.09) y el ajuste se imputa a la cuota sin entrar a caja.
BEGIN;

CREATE FUNCTION pg_temp.nuevo_prestamo(p_interes numeric) RETURNS uuid
LANGUAGE plpgsql AS $$
DECLARE v_cliente uuid; v_prestamo uuid;
BEGIN
    INSERT INTO public.prestatarios (tipo, estado) VALUES ('PERSONA_NATURAL', 'NUEVO') RETURNING id INTO v_cliente;
    INSERT INTO public.prestamos (prestatario_id, sucursal_id, principal, capital_insoluto, reserva_capital, tea, plazo_meses, estado, fecha_originacion, desembolsado_en)
    VALUES (v_cliente, (SELECT id FROM public.sucursales WHERE codigo = 'TRU'), 100, 100, 0, 0.30, 1, 'ACTIVO', current_date, now()) RETURNING id INTO v_prestamo;
    INSERT INTO public.cuotas (prestamo_id, numero, vencimiento, capital_programado, interes_programado, total_programado)
    VALUES (v_prestamo, 1, current_date + 30, 100, p_interes, 100 + p_interes);
    RETURN v_prestamo;
END $$;

DO $$
DECLARE
    v_prestamo uuid;
    v_res jsonb;
    v_pago public.pagos%ROWTYPE;
    v_estado_cuota text;
    v_estado_prestamo text;
    v_pendiente numeric;
    v_actor uuid := gen_random_uuid();
    v_caja jsonb;
BEGIN
    INSERT INTO auth.users(id, email) VALUES (v_actor, v_actor::text || '@example.invalid');
    INSERT INTO public.perfiles(auth_user_id, nombre_visible, rol, sucursal_id)
    VALUES (v_actor, 'Prueba', 'SUPERVISOR_FINANCIERO', (SELECT id FROM public.sucursales WHERE codigo = 'TRU'));
    v_caja := public.abrir_caja_asesor(v_actor, 1000);
    IF NOT (v_caja->>'ok')::boolean THEN RAISE EXCEPTION 'no se pudo abrir la caja: %', v_caja; END IF;

    -- 1) 102.21 pagado como 102.20 en efectivo: la cuota queda PAGADA con ajuste 0.01.
    v_prestamo := pg_temp.nuevo_prestamo(2.21);
    v_res := public.registrar_pago(v_prestamo, 102.20, 'EFECTIVO', NULL, v_actor, NULL);
    IF NOT (v_res->>'ok')::boolean THEN RAISE EXCEPTION 'caso 1: el cobro redondeado debe registrarse: %', v_res; END IF;
    SELECT * INTO v_pago FROM public.pagos WHERE id = (v_res->>'pago_id')::uuid;
    SELECT estado INTO v_estado_cuota FROM public.cuotas WHERE prestamo_id = v_prestamo;
    SELECT estado INTO v_estado_prestamo FROM public.prestamos WHERE id = v_prestamo;
    IF v_pago.monto <> 102.20 OR v_pago.ajuste_redondeo <> 0.01 THEN
        RAISE EXCEPTION 'caso 1: monto %, ajuste % (esperado 102.20 y 0.01)', v_pago.monto, v_pago.ajuste_redondeo;
    END IF;
    IF v_estado_cuota <> 'PAGADA' OR v_estado_prestamo <> 'PAGADO' THEN
        RAISE EXCEPTION 'caso 1: cuota % y préstamo % (esperado PAGADA y PAGADO)', v_estado_cuota, v_estado_prestamo;
    END IF;
    -- El comprobante (inmutable) deja constancia del ajuste: cuadra importe pagado + ajuste = total aplicado.
    IF COALESCE((SELECT (datos->>'ajuste_redondeo')::numeric FROM public.comprobantes WHERE pago_id = v_pago.id), -1) <> 0.01 THEN
        RAISE EXCEPTION 'caso 1: el comprobante debe registrar ajuste_redondeo 0.01: %', (SELECT datos FROM public.comprobantes WHERE pago_id = v_pago.id);
    END IF;

    -- 2) Sobrepago: 102.30 sobre 102.21 sigue rechazado y no deja registros.
    v_prestamo := pg_temp.nuevo_prestamo(2.21);
    v_res := public.registrar_pago(v_prestamo, 102.30, 'EFECTIVO', NULL, v_actor, NULL);
    IF (v_res->>'ok')::boolean OR v_res->>'motivo' <> 'MONTO_EXCEDE_SALDO' THEN
        RAISE EXCEPTION 'caso 2: el sobrepago debe rechazarse: %', v_res;
    END IF;
    IF EXISTS (SELECT 1 FROM public.pagos WHERE prestamo_id = v_prestamo) THEN
        RAISE EXCEPTION 'caso 2: el pago rechazado no debe persistir';
    END IF;

    -- 3) Abono parcial redondeado a 0.10 que no liquida la cuota: sin ajuste.
    v_prestamo := pg_temp.nuevo_prestamo(2.21);
    v_res := public.registrar_pago(v_prestamo, 50.00, 'EFECTIVO', NULL, v_actor, NULL);
    SELECT * INTO v_pago FROM public.pagos WHERE id = (v_res->>'pago_id')::uuid;
    SELECT estado INTO v_estado_cuota FROM public.cuotas WHERE prestamo_id = v_prestamo;
    IF v_pago.ajuste_redondeo <> 0 OR v_estado_cuota <> 'PARCIAL' THEN
        RAISE EXCEPTION 'caso 3: ajuste % y cuota % (esperado 0 y PARCIAL)', v_pago.ajuste_redondeo, v_estado_cuota;
    END IF;

    -- 4) Faltan 0.10 o más: no se condona nada, la cuota queda parcial.
    v_prestamo := pg_temp.nuevo_prestamo(2.21);
    v_res := public.registrar_pago(v_prestamo, 102.10, 'EFECTIVO', NULL, v_actor, NULL);
    SELECT * INTO v_pago FROM public.pagos WHERE id = (v_res->>'pago_id')::uuid;
    SELECT estado INTO v_estado_cuota FROM public.cuotas WHERE prestamo_id = v_prestamo;
    IF v_pago.ajuste_redondeo <> 0 OR v_estado_cuota <> 'PARCIAL' THEN
        RAISE EXCEPTION 'caso 4: ajuste % y cuota % (esperado 0 y PARCIAL)', v_pago.ajuste_redondeo, v_estado_cuota;
    END IF;

    -- 5) Yape no se redondea: 102.20 confirmado deja S/ 0.01 pendiente.
    v_prestamo := pg_temp.nuevo_prestamo(2.21);
    v_res := public.registrar_pago(v_prestamo, 102.20, 'YAPE', 'op-redondeo-1', NULL, NULL);
    PERFORM public.verificar_pago((v_res->>'pago_id')::uuid, 'CONFIRMAR', NULL);
    SELECT * INTO v_pago FROM public.pagos WHERE id = (v_res->>'pago_id')::uuid;
    SELECT estado INTO v_estado_cuota FROM public.cuotas WHERE prestamo_id = v_prestamo;
    SELECT c.total_programado - COALESCE(t.total_abonado, 0) INTO v_pendiente
    FROM public.cuotas c LEFT JOIN public.cuotas_totales_imputados t ON t.cuota_id = c.id
    WHERE c.prestamo_id = v_prestamo;
    IF v_pago.ajuste_redondeo <> 0 OR v_estado_cuota <> 'PARCIAL' OR v_pendiente <> 0.01 THEN
        RAISE EXCEPTION 'caso 5: ajuste %, cuota %, pendiente % (esperado 0, PARCIAL, 0.01)', v_pago.ajuste_redondeo, v_estado_cuota, v_pendiente;
    END IF;

    -- 6) 102.25 pagado como 102.20: ajuste 0.05.
    v_prestamo := pg_temp.nuevo_prestamo(2.25);
    v_res := public.registrar_pago(v_prestamo, 102.20, 'EFECTIVO', NULL, v_actor, NULL);
    SELECT * INTO v_pago FROM public.pagos WHERE id = (v_res->>'pago_id')::uuid;
    SELECT estado INTO v_estado_cuota FROM public.cuotas WHERE prestamo_id = v_prestamo;
    IF v_pago.ajuste_redondeo <> 0.05 OR v_estado_cuota <> 'PAGADA' THEN
        RAISE EXCEPTION 'caso 6: ajuste % y cuota % (esperado 0.05 y PAGADA)', v_pago.ajuste_redondeo, v_estado_cuota;
    END IF;

    -- 7) Reintento con la misma clave: un solo pago y el mismo ajuste.
    v_prestamo := pg_temp.nuevo_prestamo(2.21);
    v_res := public.registrar_pago(v_prestamo, 102.20, 'EFECTIVO', NULL, v_actor, 'clave-redondeo-1');
    v_res := public.registrar_pago(v_prestamo, 102.20, 'EFECTIVO', NULL, v_actor, 'clave-redondeo-1');
    IF NOT COALESCE((v_res->>'idempotente')::boolean, false)
       OR (SELECT count(*) FROM public.pagos WHERE prestamo_id = v_prestamo) <> 1
       OR (SELECT ajuste_redondeo FROM public.pagos WHERE prestamo_id = v_prestamo) <> 0.01 THEN
        RAISE EXCEPTION 'caso 7: el reintento debe ser idempotente: %', v_res;
    END IF;

    RAISE NOTICE 'OK: redondeo en efectivo hacia abajo con ajuste imputado a la cuota';
END $$;
ROLLBACK;
