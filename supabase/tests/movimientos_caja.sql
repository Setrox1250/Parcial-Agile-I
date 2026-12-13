\set ON_ERROR_STOP on
BEGIN;
DO $$
DECLARE
    v_actor uuid := gen_random_uuid(); v_sucursal uuid; v_cliente uuid; v_prestamo uuid;
    v_caja uuid; v_otro uuid; v_pago uuid; v_res jsonb; v_error text; v_hoy date := (now() AT TIME ZONE 'America/Lima')::date;
BEGIN
    SELECT id INTO v_sucursal FROM public.sucursales WHERE codigo = 'TRU';
    INSERT INTO auth.users(id, email) VALUES(v_actor, v_actor::text || '@example.invalid');
    INSERT INTO public.perfiles(auth_user_id, nombre_visible, rol, sucursal_id) VALUES(v_actor, 'Prueba', 'SUPERVISOR_FINANCIERO', v_sucursal);
    v_res := public.abrir_caja_asesor(v_actor, 1000);
    v_caja := (v_res->>'caja_id')::uuid;
    INSERT INTO public.prestatarios(tipo, estado) VALUES ('PERSONA_NATURAL', 'NUEVO') RETURNING id INTO v_cliente;
    INSERT INTO public.prestamos(prestatario_id, sucursal_id, principal, capital_insoluto, reserva_capital, tea, plazo_meses, estado, fecha_originacion)
    VALUES(v_cliente, v_sucursal, 800, 0, 800, .3, 1, 'PENDIENTE_DESEMBOLSO', v_hoy) RETURNING id INTO v_prestamo;
    INSERT INTO public.cuotas(prestamo_id, numero, vencimiento, capital_programado, interes_programado, total_programado)
    VALUES(v_prestamo, 1, v_hoy + 30, 800, 20, 820);
    v_res := public.confirmar_desembolso(v_prestamo, 'EFECTIVO', NULL, v_actor, NULL);
    IF NOT (v_res->>'ok')::boolean OR public.saldo_caja(v_caja) <> 200 THEN RAISE EXCEPTION 'Desembolso no descontado'; END IF;
    v_res := public.registrar_pago(v_prestamo, 100, 'EFECTIVO', NULL, v_actor, NULL);
    IF NOT (v_res->>'ok')::boolean OR public.saldo_caja(v_caja) <> 200 THEN RAISE EXCEPTION 'Un cobro no debe aumentar la caja: % saldo %', v_res, public.saldo_caja(v_caja); END IF;
    IF NOT EXISTS (SELECT 1 FROM public.movimientos_caja WHERE caja_id = v_caja AND tipo = 'COBRO' AND importe = 100) THEN RAISE EXCEPTION 'El cobro en efectivo debe quedar registrado'; END IF;
    v_pago := (v_res->>'pago_id')::uuid;
    INSERT INTO public.prestamos(prestatario_id, sucursal_id, principal, capital_insoluto, reserva_capital, tea, plazo_meses, estado, fecha_originacion)
    VALUES(v_cliente, v_sucursal, 400, 0, 400, .3, 1, 'PENDIENTE_DESEMBOLSO', v_hoy) RETURNING id INTO v_otro;
    BEGIN
        PERFORM public.confirmar_desembolso(v_otro, 'EFECTIVO', NULL, v_actor, NULL);
    EXCEPTION WHEN OTHERS THEN v_error := SQLERRM;
    END;
    IF v_error <> 'CAJA_SALDO_INSUFICIENTE' OR public.saldo_caja(v_caja) <> 200 OR
       (SELECT estado FROM public.prestamos WHERE id = v_otro) <> 'PENDIENTE_DESEMBOLSO' THEN RAISE EXCEPTION 'Desembolso sin saldo no rechazado: %', v_error; END IF;
    v_res := public.confirmar_desembolso(v_otro, 'TRANSFERENCIA', 'T-1', v_actor, NULL);
    IF NOT (v_res->>'ok')::boolean OR public.saldo_caja(v_caja) <> 200 THEN RAISE EXCEPTION 'Transferencia afectó efectivo'; END IF;
    -- Revertir un cobro tampoco mueve el disponible, aunque supere lo que queda en caja.
    v_res := public.registrar_pago(v_prestamo, 300, 'EFECTIVO', NULL, v_actor, NULL);
    v_res := public.revertir_pago_confirmado((v_res->>'pago_id')::uuid, 'prueba de reverso', v_actor);
    IF NOT (v_res->>'ok')::boolean OR public.saldo_caja(v_caja) <> 200 THEN RAISE EXCEPTION 'Reverso movió la caja: % saldo %', v_res, public.saldo_caja(v_caja); END IF;
    RAISE NOTICE 'OK: apertura, desembolso y cobro sin aumentar la caja';
END $$;
ROLLBACK;
