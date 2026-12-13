\set ON_ERROR_STOP on
BEGIN;
DO $$
DECLARE v_actor uuid := gen_random_uuid(); v_admin uuid := gen_random_uuid(); v_sucursal uuid;
    v_cliente uuid; v_prestamo uuid; v_hoy date := (now() AT TIME ZONE 'America/Lima')::date;
    v_caja uuid; v_repo uuid := gen_random_uuid(); v_entrega uuid := gen_random_uuid(); v_res jsonb;
BEGIN
    SELECT id INTO v_sucursal FROM public.sucursales WHERE codigo = 'TRU';
    INSERT INTO auth.users(id, email) VALUES (v_actor, v_actor::text || '@example.invalid'), (v_admin, v_admin::text || '@example.invalid');
    INSERT INTO public.perfiles(auth_user_id,nombre_visible,rol,sucursal_id) VALUES
       (v_actor,'Asesor','SUPERVISOR_FINANCIERO',v_sucursal), (v_admin,'Gerente','ADMIN',NULL);
    v_res := public.abrir_caja_asesor(v_actor, 3000); v_caja := (v_res->>'caja_id')::uuid;
    -- Caja completa: no hay nada que reponer.
    v_res := public.solicitar_reposicion(v_actor, gen_random_uuid());
    IF v_res->>'motivo' IS DISTINCT FROM 'CAJA_SIN_DIFERENCIA' THEN RAISE EXCEPTION 'Se pidió reponer una caja completa: %', v_res; END IF;
    INSERT INTO public.prestatarios(tipo, estado) VALUES ('PERSONA_NATURAL', 'NUEVO') RETURNING id INTO v_cliente;
    INSERT INTO public.prestamos(prestatario_id, sucursal_id, principal, capital_insoluto, reserva_capital, tea, plazo_meses, estado, fecha_originacion)
    VALUES(v_cliente, v_sucursal, 1500, 0, 1500, .3, 1, 'PENDIENTE_DESEMBOLSO', v_hoy) RETURNING id INTO v_prestamo;
    INSERT INTO public.cuotas(prestamo_id, numero, vencimiento, capital_programado, interes_programado, total_programado)
    VALUES(v_prestamo, 1, v_hoy + 30, 1500, 40, 1540);
    v_res := public.confirmar_desembolso(v_prestamo, 'EFECTIVO', NULL, v_actor, NULL);
    IF public.saldo_caja(v_caja) <> 1500 THEN RAISE EXCEPTION 'Preparación incorrecta: %', v_res; END IF;
    v_res := public.solicitar_reposicion(v_actor, v_repo);
    IF NOT (v_res->>'ok')::boolean THEN RAISE EXCEPTION 'Solicitud falló: %', v_res; END IF;
    IF NOT EXISTS (SELECT 1 FROM public.avisos_reposicion WHERE reposicion_id=v_repo AND destinatario_id=v_admin AND tipo='SOLICITADA') THEN RAISE EXCEPTION 'Gerente no recibió aviso'; END IF;
    v_res := public.enviar_reposicion(v_actor, v_repo, 1000, '12345678');
    IF v_res->>'motivo' <> 'NO_AUTORIZADO' THEN RAISE EXCEPTION 'Asesor autorizó envío: %', v_res; END IF;
    v_res := public.enviar_reposicion(v_admin, v_repo, 1500.01, '12345678');
    IF v_res->>'motivo' <> 'MONTO_SUPERA_LIMITE' THEN RAISE EXCEPTION 'Envío sobre límite: %', v_res; END IF;
    v_res := public.enviar_reposicion(v_admin, v_repo, 1000, '12345678');
    IF NOT (v_res->>'ok')::boolean THEN RAISE EXCEPTION 'Envío falló: %', v_res; END IF;
    IF NOT EXISTS (SELECT 1 FROM public.avisos_reposicion WHERE reposicion_id=v_repo AND destinatario_id=v_actor AND tipo='ENVIADA') THEN RAISE EXCEPTION 'Asesor no recibió aviso'; END IF;
    v_res := public.recibir_reposicion(v_actor, v_repo, v_entrega, 600, 'S-1');
    IF (v_res->>'faltante')::numeric <> 400 OR public.saldo_caja(v_caja) <> 2100 THEN RAISE EXCEPTION 'Recepción parcial incorrecta: %', v_res; END IF;
    IF NOT EXISTS (SELECT 1 FROM public.avisos_reposicion WHERE reposicion_id=v_repo AND destinatario_id=v_admin AND tipo='PARCIAL') THEN RAISE EXCEPTION 'Gerente no fue avisado del faltante'; END IF;
    v_res := public.recibir_reposicion(v_actor, v_repo, v_entrega, 600, 'S-1');
    IF NOT (v_res->>'idempotente')::boolean OR public.saldo_caja(v_caja) <> 2100 THEN RAISE EXCEPTION 'Reintento duplicó recepción: %', v_res; END IF;
    v_res := public.recibir_reposicion(v_actor, v_repo, gen_random_uuid(), 400, 'S-2');
    IF (v_res->>'faltante')::numeric <> 0 OR public.saldo_caja(v_caja) <> 2500 THEN RAISE EXCEPTION 'Recepción final incorrecta: %', v_res; END IF;
    IF NOT EXISTS (SELECT 1 FROM public.avisos_reposicion WHERE reposicion_id=v_repo AND destinatario_id=v_admin AND tipo='COMPLETADA') THEN RAISE EXCEPTION 'Gerente no fue avisado de la solución'; END IF;
    IF (SELECT estado FROM public.reposiciones_caja WHERE id = v_repo) <> 'COMPLETADA' THEN RAISE EXCEPTION 'No se completó'; END IF;
    RAISE NOTICE 'OK: solicitud, límite, autorización, recepción parcial, reintento y solución';
END $$;
ROLLBACK;
