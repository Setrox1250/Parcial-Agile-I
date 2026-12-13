\set ON_ERROR_STOP on
BEGIN;
DO $$
DECLARE
    v_cliente uuid;
    v_prestamo uuid;
    v_res jsonb;
BEGIN
    INSERT INTO public.prestatarios (tipo, estado) VALUES ('PERSONA_NATURAL', 'NUEVO') RETURNING id INTO v_cliente;
    INSERT INTO public.prestamos (prestatario_id, sucursal_id, principal, capital_insoluto, reserva_capital, tea, plazo_meses, estado, fecha_originacion, desembolsado_en)
    VALUES (v_cliente, (SELECT id FROM public.sucursales WHERE codigo = 'TRU'), 100, 100, 0, 0.30, 1, 'ACTIVO', current_date, now()) RETURNING id INTO v_prestamo;
    INSERT INTO public.cuotas (prestamo_id, numero, vencimiento, capital_programado, interes_programado, total_programado)
    VALUES (v_prestamo, 1, current_date + 30, 100, 5, 105);
    v_res := public.registrar_pago(v_prestamo, 106, 'EFECTIVO', NULL, NULL, NULL);
    IF (v_res->>'ok')::boolean OR v_res->>'motivo' <> 'MONTO_EXCEDE_SALDO' THEN
        RAISE EXCEPTION 'El sobrepago debe rechazarse: %', v_res;
    END IF;
    IF EXISTS (SELECT 1 FROM public.pagos WHERE prestamo_id = v_prestamo) THEN
        RAISE EXCEPTION 'El pago rechazado no debe persistir';
    END IF;
    RAISE NOTICE 'OK: sobrepago rechazado sin registros residuales';
END $$;
ROLLBACK;
