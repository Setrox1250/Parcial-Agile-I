-- Cierre diario de caja. Todo se revierte.
\set ON_ERROR_STOP on
BEGIN;
DO $$
DECLARE
    v_a uuid := gen_random_uuid(); v_admin uuid := gen_random_uuid(); v_otro uuid := gen_random_uuid();
    v_sede uuid; v_caja uuid; v_nueva uuid; v_repo uuid := gen_random_uuid(); v_res jsonb;
BEGIN
    SELECT id INTO STRICT v_sede FROM public.sucursales WHERE codigo = 'TRU';
    INSERT INTO auth.users(id,email) VALUES (v_a, v_a||'@example.invalid'), (v_admin, v_admin||'@example.invalid'),
        (v_otro, v_otro||'@example.invalid');
    INSERT INTO public.perfiles(auth_user_id,nombre_visible,rol,sucursal_id) VALUES
        (v_a,'Asesor','SUPERVISOR_FINANCIERO',v_sede), (v_admin,'Gerente','ADMIN',NULL),
        (v_otro,'Otro','SUPERVISOR_FINANCIERO',v_sede);

    -- C1 sin caja abierta no hay qué cerrar; el ADMIN no cierra cajas.
    IF public.cerrar_caja_asesor(v_a)->>'motivo' IS DISTINCT FROM 'CAJA_NO_ABIERTA' THEN RAISE EXCEPTION 'C1 cerró sin caja'; END IF;
    IF public.cerrar_caja_asesor(v_admin)->>'motivo' IS DISTINCT FROM 'ASESOR_NO_HABILITADO' THEN RAISE EXCEPTION 'C1 ADMIN cerró caja'; END IF;

    -- C2 cierre manual: guarda el saldo final y deja abrir otra caja.
    v_caja := (public.abrir_caja_asesor(v_a, 4000)->>'caja_id')::uuid;
    v_res := public.cerrar_caja_asesor(v_a);
    IF NOT (v_res->>'ok')::boolean OR (v_res->>'saldo_cierre')::numeric <> 4000 THEN RAISE EXCEPTION 'C2 cierre manual: %', v_res; END IF;
    IF NOT EXISTS (SELECT 1 FROM public.cajas_asesor WHERE id = v_caja AND cerrada_en IS NOT NULL AND saldo_cierre = 4000 AND NOT cierre_automatico)
        THEN RAISE EXCEPTION 'C2 estado de la caja cerrada'; END IF;
    v_nueva := (public.abrir_caja_asesor(v_a, 2500)->>'caja_id')::uuid;
    IF v_nueva IS NULL OR v_nueva = v_caja OR public.saldo_caja(v_nueva) <> 2500 THEN RAISE EXCEPTION 'C2 nueva caja'; END IF;
    IF public.abrir_caja_asesor(v_a, 100)->>'motivo' IS DISTINCT FROM 'CAJA_YA_ABIERTA' THEN RAISE EXCEPTION 'C2 doble apertura el mismo día'; END IF;

    -- C3 la caja del día no la cierra el barrido nocturno.
    IF public.cerrar_cajas_vencidas(v_a) <> 0 THEN RAISE EXCEPTION 'C3 cerró una caja de hoy'; END IF;

    -- C4 una caja de ayer se cierra sola (barrido) con su saldo final.
    UPDATE public.cajas_asesor SET abierta_en = now() - interval '1 day', cerrada_en = NULL WHERE id = v_nueva;
    IF public.cerrar_cajas_vencidas(v_a) <> 1 THEN RAISE EXCEPTION 'C4 no cerró la caja vencida'; END IF;
    IF NOT EXISTS (SELECT 1 FROM public.cajas_asesor WHERE id = v_nueva AND cerrada_en IS NOT NULL AND saldo_cierre = 2500 AND cierre_automatico)
        THEN RAISE EXCEPTION 'C4 estado tras cierre automático'; END IF;

    -- C5 abrir con una caja vencida pendiente la cierra y abre la del día.
    v_caja := (public.abrir_caja_asesor(v_a, 1000)->>'caja_id')::uuid;
    UPDATE public.cajas_asesor SET abierta_en = now() - interval '2 days' WHERE id = v_caja;
    v_res := public.abrir_caja_asesor(v_a, 800);
    IF NOT (v_res->>'ok')::boolean OR (v_res->>'caja_id')::uuid = v_caja THEN RAISE EXCEPTION 'C5 apertura sobre caja vencida: %', v_res; END IF;
    v_nueva := (v_res->>'caja_id')::uuid;

    -- C6 con la reposición en camino no se cierra, ni a mano ni sola.
    UPDATE public.cajas_asesor SET monto_inicial = 1000 WHERE id = v_nueva;
    INSERT INTO public.reposiciones_caja(id, caja_id, solicitada_por, estado, monto_enviado, codigo_hermes, enviado_por, enviado_en)
        VALUES (v_repo, v_nueva, v_a, 'ENVIADA', 100, '12345678', v_admin, now());
    IF public.cerrar_caja_asesor(v_a)->>'motivo' IS DISTINCT FROM 'REPOSICION_EN_CURSO' THEN RAISE EXCEPTION 'C6 cierre manual con reposición en camino'; END IF;
    UPDATE public.cajas_asesor SET abierta_en = now() - interval '1 day' WHERE id = v_nueva;
    IF public.cerrar_cajas_vencidas(v_a) <> 0 THEN RAISE EXCEPTION 'C6 barrido cerró con reposición en camino'; END IF;
    IF public.abrir_caja_asesor(v_a, 500)->>'motivo' IS DISTINCT FROM 'CAJA_ANTERIOR_PENDIENTE' THEN RAISE EXCEPTION 'C6 motivo de apertura'; END IF;
    UPDATE public.reposiciones_caja SET estado = 'COMPLETADA' WHERE id = v_repo;
    IF public.cerrar_cajas_vencidas(v_a) <> 1 THEN RAISE EXCEPTION 'C6 no cerró al completarse la reposición'; END IF;

    -- C7 un cobro en efectivo ya no encuentra caja abierta.
    -- (cubierto por caja_pago: busca cerrada_en IS NULL)
    IF EXISTS (SELECT 1 FROM public.cajas_asesor WHERE asesor_id = v_a AND cerrada_en IS NULL) THEN RAISE EXCEPTION 'C7 quedó una caja abierta'; END IF;

    -- C8 el trabajo nocturno está programado.
    IF NOT EXISTS (SELECT 1 FROM cron.job WHERE jobname = 'cerrar-cajas-vencidas-lima' AND schedule = '10 5 * * *')
        THEN RAISE EXCEPTION 'C8 falta el cron'; END IF;
    -- Permisos: solo el servicio.
    IF has_function_privilege('authenticated','public.cerrar_caja_asesor(uuid)','EXECUTE')
       OR has_function_privilege('authenticated','public.cerrar_cajas_vencidas(uuid)','EXECUTE')
        THEN RAISE EXCEPTION 'Permisos'; END IF;
    RAISE NOTICE 'OK cierre diario';
END $$;
ROLLBACK;
