\set ON_ERROR_STOP on
BEGIN;
DO $$
DECLARE v_cliente uuid; v_prestamo uuid; v_pago1 uuid; v_pago2 uuid; v_res jsonb;
BEGIN
    INSERT INTO public.prestatarios(tipo,estado) VALUES('PERSONA_NATURAL','NUEVO') RETURNING id INTO v_cliente;
    INSERT INTO public.prestamos(prestatario_id,sucursal_id,principal,capital_insoluto,reserva_capital,tea,plazo_meses,estado,fecha_originacion,desembolsado_en)
    VALUES(v_cliente,(SELECT id FROM public.sucursales WHERE codigo = 'TRU'),100,100,0,.3,1,'ACTIVO',current_date,now()) RETURNING id INTO v_prestamo;
    INSERT INTO public.cuotas(prestamo_id,numero,vencimiento,capital_programado,interes_programado,total_programado) VALUES(v_prestamo,1,current_date+30,100,5,105);
    v_res := public.registrar_pago(v_prestamo,100,'TRANSFERENCIA','REF1',NULL,NULL); v_pago1 := (v_res->>'pago_id')::uuid;
    v_res := public.registrar_pago(v_prestamo,100,'TRANSFERENCIA','REF2',NULL,NULL); v_pago2 := (v_res->>'pago_id')::uuid;
    v_res := public.verificar_pago(v_pago1,'CONFIRMAR',NULL);
    IF NOT (v_res->>'ok')::boolean THEN RAISE EXCEPTION 'Primera confirmación falló: %', v_res; END IF;
    v_res := public.verificar_pago(v_pago2,'CONFIRMAR',NULL);
    IF v_res->>'motivo' <> 'MONTO_EXCEDE_SALDO' OR (SELECT estado FROM public.pagos WHERE id = v_pago2) <> 'PENDIENTE_VERIFICACION' THEN
        RAISE EXCEPTION 'Transferencia excedente no rechazada: %', v_res;
    END IF;
    RAISE NOTICE 'OK: confirma contra saldo actualizado sin confirmar excedente';
END $$;
ROLLBACK;
