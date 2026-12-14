\set ON_ERROR_STOP on
-- Requisito: «si amortiza una parte de la deuda, se detiene el cobro de la mora durante
-- el mes, pero al mes siguiente se vuelve a aplicar». Sin monto mínimo: cualquier cobro
-- confirmado (incluso S/ 0.01) se aplica primero a la mora y detiene su cobro hasta fin de mes.
BEGIN;

CREATE FUNCTION pg_temp.cuota_vencida(p_dias integer) RETURNS TABLE (prestamo uuid, cuota uuid)
LANGUAGE plpgsql AS $$
DECLARE v_cliente uuid; v_prestamo uuid; v_cuota uuid;
    v_hoy date := (now() AT TIME ZONE 'America/Lima')::date;
BEGIN
    INSERT INTO public.prestatarios (tipo, estado) VALUES ('PERSONA_NATURAL', 'NUEVO') RETURNING id INTO v_cliente;
    INSERT INTO public.prestamos (prestatario_id, sucursal_id, principal, capital_insoluto, reserva_capital, tea, plazo_meses, estado, fecha_originacion, desembolsado_en)
    VALUES (v_cliente, (SELECT id FROM public.sucursales WHERE codigo = 'TRU'), 100, 100, 0, 0.30, 1, 'ACTIVO', v_hoy - p_dias - 30, now()) RETURNING id INTO v_prestamo;
    INSERT INTO public.cuotas (prestamo_id, numero, vencimiento, capital_programado, interes_programado, total_programado)
    VALUES (v_prestamo, 1, v_hoy - p_dias, 100, 0, 100) RETURNING id INTO v_cuota;
    RETURN QUERY SELECT v_prestamo, v_cuota;
END $$;

DO $$
DECLARE
    v_hoy date := (now() AT TIME ZONE 'America/Lima')::date;
    v_fin_mes date := (date_trunc('month', (now() AT TIME ZONE 'America/Lima')::date) + interval '1 month - 1 day')::date;
    v_actor uuid := gen_random_uuid();
    v_prestamo uuid; v_cuota uuid; v_res jsonb;
    v_monto numeric; v_generada numeric; v_imp_mora numeric; v_imp_cap numeric;
BEGIN
    INSERT INTO auth.users(id, email) VALUES (v_actor, v_actor::text || '@example.invalid');
    INSERT INTO public.perfiles(auth_user_id, nombre_visible, rol, sucursal_id)
    VALUES (v_actor, 'Prueba', 'SUPERVISOR_FINANCIERO', (SELECT id FROM public.sucursales WHERE codigo = 'TRU'));
    PERFORM public.abrir_caja_asesor(v_actor, 1000);

    FOREACH v_monto IN ARRAY ARRAY[0.01, 2.00, 3.00] LOOP
        SELECT prestamo, cuota INTO v_prestamo, v_cuota FROM pg_temp.cuota_vencida(10);
        v_generada := public.mora_generada_cuota(v_cuota, v_hoy);
        IF v_generada <= 3 THEN RAISE EXCEPTION 'la mora de prueba (%) debe superar S/ 3', v_generada; END IF;

        v_res := public.registrar_pago(v_prestamo, v_monto, 'EFECTIVO', NULL, v_actor, NULL);
        IF NOT (v_res->>'ok')::boolean THEN RAISE EXCEPTION 'S/ % debe aceptarse sin mínimo: %', v_monto, v_res; END IF;

        -- 1) Todo el monto amortiza la mora; no toca capital ni interés.
        SELECT COALESCE(sum(importe_mora), 0), COALESCE(sum(importe_capital + importe_interes), 0)
          INTO v_imp_mora, v_imp_cap FROM public.pagos_imputaciones WHERE cuota_id = v_cuota;
        IF v_imp_mora <> v_monto OR v_imp_cap <> 0 THEN
            RAISE EXCEPTION 'S/ %: mora imputada %, capital+interés % (esperado % y 0)', v_monto, v_imp_mora, v_imp_cap, v_monto;
        END IF;
        IF public.mora_pendiente_cuota(v_cuota, v_hoy) <> v_generada - v_monto THEN
            RAISE EXCEPTION 'S/ %: la mora pendiente debe bajar exactamente el monto pagado', v_monto;
        END IF;

        -- 2) Se detiene el cobro lo que resta del mes: la mora no crece hasta fin de mes.
        IF public.mora_generada_cuota(v_cuota, v_fin_mes) <> v_generada THEN
            RAISE EXCEPTION 'S/ %: la mora debe quedar detenida hasta fin de mes (% vs %)', v_monto,
                public.mora_generada_cuota(v_cuota, v_fin_mes), v_generada;
        END IF;

        -- 3) Al mes siguiente se vuelve a aplicar sobre el saldo y la mora pendientes.
        IF public.mora_generada_cuota(v_cuota, v_fin_mes + 1) <= v_generada THEN
            RAISE EXCEPTION 'S/ %: la mora debe reanudarse el mes siguiente', v_monto;
        END IF;
    END LOOP;

    RAISE NOTICE 'OK: cualquier monto amortiza la mora y la detiene hasta fin de mes (sin mínimo)';
END $$;
ROLLBACK;
