-- Plan de mejoras (dic-2026): pruebas SQL.
--   C3  Cualquier pago confirmado con atraso detiene la mora del mes, aunque solo
--       cubra mora; el día 1 se reanuda sobre el saldo.
--   C4  Un abono que cubre el capital y no todo el interés se registra.
--   R1  Número de operación único por medio (Yape y transferencia).
--   R2  Quien registra un abono no puede confirmarlo.
--   S1  anon/authenticated no leen los totales imputados por cuota.
--
-- Ejecutar (stack local arriba):
--   docker exec -i supabase_db_parcial-agile psql -U postgres -d postgres \
--     -v ON_ERROR_STOP=1 -f - < supabase/tests/hu13_controles_cobranza.sql

\set ON_ERROR_STOP on
BEGIN;

CREATE FUNCTION pg_temp.assert(p_cond boolean, p_msg text) RETURNS void
LANGUAGE plpgsql AS $$
BEGIN
    IF p_cond IS NOT TRUE THEN
        RAISE EXCEPTION 'FALLO: %', p_msg;
    END IF;
    RAISE NOTICE 'OK: %', p_msg;
END;
$$;

CREATE FUNCTION pg_temp.usuario(p_email text) RETURNS uuid
LANGUAGE plpgsql AS $$
DECLARE v_id uuid := gen_random_uuid();
BEGIN
    INSERT INTO auth.users(id, email) VALUES (v_id, p_email);
    RETURN v_id;
END;
$$;

-- Préstamo ACTIVO de una cuota con capital, interés y vencimiento dados.
CREATE FUNCTION pg_temp.prestamo(p_capital numeric, p_interes numeric, p_vence date)
RETURNS uuid
LANGUAGE plpgsql AS $$
DECLARE v_persona uuid; v_prestamo uuid;
BEGIN
    INSERT INTO public.prestatarios(tipo, estado) VALUES ('PERSONA_NATURAL', 'NUEVO')
    RETURNING id INTO v_persona;
    INSERT INTO public.prestamos(
        prestatario_id, sucursal_id, principal, capital_insoluto, reserva_capital,
        tea, plazo_meses, estado, fecha_originacion, desembolsado_en
    ) VALUES (
        v_persona, (SELECT id FROM public.sucursales WHERE codigo = 'TRU'),
        p_capital, p_capital, 0, 0.30, 1, 'ACTIVO', p_vence - 30, now()
    ) RETURNING id INTO v_prestamo;
    INSERT INTO public.cuotas(prestamo_id, numero, vencimiento,
                              capital_programado, interes_programado, total_programado)
    VALUES (v_prestamo, 1, p_vence, p_capital, p_interes, p_capital + p_interes);
    RETURN v_prestamo;
END;
$$;

CREATE FUNCTION pg_temp.pagar_el(p_prestamo uuid, p_monto numeric, p_dia date)
RETURNS void
LANGUAGE plpgsql AS $$
DECLARE v_id uuid; v jsonb; v_cuando timestamptz := (p_dia::text || ' 12:00:00-05')::timestamptz;
BEGIN
    -- Transferencia ya verificada: no exige una caja abierta.
    INSERT INTO public.pagos(prestamo_id, monto, medio, referencia, estado, registrado_en, confirmado_en)
    VALUES (p_prestamo, p_monto, 'TRANSFERENCIA', 'HU13-' || gen_random_uuid(), 'CONFIRMADO', v_cuando, v_cuando)
    RETURNING id INTO v_id;
    v := public.imputar_pago_confirmado(v_id);
    IF NOT (v->>'ok')::boolean THEN RAISE EXCEPTION 'imputación falló: %', v; END IF;
END;
$$;

-- C3: el caso de aceptación del plan (mora 300, abono 10).
DO $$
DECLARE v_pl uuid; v_cuota uuid;
BEGIN
    v_pl := pg_temp.prestamo(1000, 0, DATE '2026-01-01');
    SELECT id INTO v_cuota FROM public.cuotas WHERE prestamo_id = v_pl;
    PERFORM pg_temp.assert(public.mora_pendiente_cuota(v_cuota, DATE '2026-01-31') = 347.85,
        'C3: antes del abono hay 347.85 de mora (30 días compuestos)');
    PERFORM pg_temp.pagar_el(v_pl, 10, DATE '2026-01-31' - 11);  -- 20-ene
    PERFORM pg_temp.assert(public.mora_generada_cuota(v_cuota, DATE '2026-01-31') = 208.12,
        'C3: un abono de 10 que solo cubre mora la detiene hasta fin de mes (19 días compuestos = 208.12)');
    PERFORM pg_temp.assert(public.mora_pendiente_cuota(v_cuota, DATE '2026-01-31') = 198.12,
        'C3: la mora ya generada sigue debiéndose (208.12 - 10)');
    PERFORM pg_temp.assert(public.mora_generada_cuota(v_cuota, DATE '2026-02-01') = 220.10,
        'C3: el día 1 se reanuda sobre el saldo más la mora pendiente (1198.12 x 1 % = 11.98)');
END $$;

-- C4: abono de 1010 sobre 1022.10.
DO $$
DECLARE v_pl uuid; v jsonb;
BEGIN
    v_pl := pg_temp.prestamo(1000, 22.10, CURRENT_DATE + 20);
    v := public.registrar_pago(v_pl, 1010, 'PASARELA', 'chr_hu13_c4', NULL, NULL);
    PERFORM pg_temp.assert((v->>'ok')::boolean, 'C4: el abono de 1010 se registra');
    PERFORM pg_temp.assert(
        (SELECT c.total_programado - t.total_abonado FROM public.cuotas c
         JOIN public.cuotas_totales_imputados t ON t.cuota_id = c.id
         WHERE c.prestamo_id = v_pl) = 12.10
        AND (SELECT estado FROM public.prestamos WHERE id = v_pl) = 'ACTIVO',
        'C4: quedan 12.10 y el préstamo sigue ACTIVO');
END $$;

-- R1: número de operación único por medio.
DO $$
DECLARE v_a uuid; v_b uuid; v jsonb; v_primero uuid; v_antes int;
BEGIN
    v_a := pg_temp.prestamo(500, 10, CURRENT_DATE + 20);
    v_b := pg_temp.prestamo(500, 10, CURRENT_DATE + 20);

    v := public.registrar_pago(v_a, 50, 'YAPE', 'HU13-op 1', NULL, 'hu13-r1-a');
    PERFORM pg_temp.assert((v->>'ok')::boolean, 'R1: primer uso del número aceptado');
    v_primero := (v->>'pago_id')::uuid;

    SELECT count(*) INTO v_antes FROM public.pagos;
    v := public.registrar_pago(v_b, 50, 'YAPE', 'hu13-OP1', NULL, 'hu13-r1-b');
    PERFORM pg_temp.assert(
        NOT (v->>'ok')::boolean AND v->>'motivo' = 'REFERENCIA_DUPLICADA',
        'R1: repetido en otro préstamo, con otras mayúsculas y sin espacios -> REFERENCIA_DUPLICADA');
    v := public.registrar_pago(v_b, 50, 'YAPE', 'HU13-OP1', NULL, NULL);
    PERFORM pg_temp.assert(v->>'motivo' = 'REFERENCIA_DUPLICADA',
        'R1: también sin idempotency_key');
    PERFORM pg_temp.assert((SELECT count(*) FROM public.pagos) = v_antes,
        'R1: el rechazo no deja ningún pago');

    v := public.registrar_pago(v_a, 50, 'YAPE', 'HU13-op 1', NULL, 'hu13-r1-a');
    PERFORM pg_temp.assert((v->>'ok')::boolean AND (v->>'pago_id')::uuid = v_primero,
        'R1: reintentar el mismo cobro sigue siendo idempotente');

    v := public.registrar_pago(v_b, 50, 'TRANSFERENCIA', 'HU13-OP1', NULL, NULL);
    PERFORM pg_temp.assert((v->>'ok')::boolean, 'R1: el mismo número en otro medio sí se acepta');

    v := public.verificar_pago(v_primero, 'RECHAZAR', NULL);
    PERFORM pg_temp.assert((v->>'ok')::boolean, 'R1: se rechaza el primero');
    v := public.registrar_pago(v_b, 50, 'YAPE', 'HU13-OP1', NULL, NULL);
    PERFORM pg_temp.assert((v->>'ok')::boolean, 'R1: un número rechazado puede volver a usarse');

    BEGIN
        INSERT INTO public.pagos(prestamo_id, monto, medio, referencia, estado)
        VALUES (v_a, 1, 'YAPE', 'hu13- op1', 'PENDIENTE_VERIFICACION');
        RAISE EXCEPTION 'FALLO: R1: la base aceptó un duplicado insertado directamente';
    EXCEPTION WHEN unique_violation THEN
        RAISE NOTICE 'OK: R1: la base lo impide aunque dos registros lleguen a la vez';
    END;
END $$;

-- R2: separación entre quien registra y quien confirma.
DO $$
DECLARE v_pl uuid; v jsonb; v_pago uuid; v_cajero uuid; v_otro uuid;
BEGIN
    v_cajero := pg_temp.usuario('hu13-cajero@parcial.local');
    v_otro := pg_temp.usuario('hu13-verifica@parcial.local');
    v_pl := pg_temp.prestamo(500, 10, CURRENT_DATE + 20);

    v := public.registrar_pago(v_pl, 50, 'TRANSFERENCIA', 'HU13-R2-A', v_cajero, NULL);
    v_pago := (v->>'pago_id')::uuid;
    v := public.verificar_pago(v_pago, 'CONFIRMAR', v_cajero);
    PERFORM pg_temp.assert(
        NOT (v->>'ok')::boolean AND v->>'motivo' = 'VERIFICADOR_ES_REGISTRADOR',
        'R2: quien registró no puede confirmar');
    v := public.verificar_pago(v_pago, 'CONFIRMAR', NULL);
    PERFORM pg_temp.assert(v->>'motivo' = 'VERIFICADOR_ES_REGISTRADOR',
        'R2: tampoco se confirma sin identificar a quien verifica');
    PERFORM pg_temp.assert(
        (SELECT estado FROM public.pagos WHERE id = v_pago) = 'PENDIENTE_VERIFICACION',
        'R2: el abono sigue pendiente');
    v := public.verificar_pago(v_pago, 'CONFIRMAR', v_otro);
    PERFORM pg_temp.assert((v->>'ok')::boolean AND v->>'estado' = 'CONFIRMADO',
        'R2: otro usuario sí confirma');

    v := public.registrar_pago(v_pl, 50, 'TRANSFERENCIA', 'HU13-R2-B', v_cajero, NULL);
    v := public.verificar_pago((v->>'pago_id')::uuid, 'RECHAZAR', v_cajero);
    PERFORM pg_temp.assert((v->>'ok')::boolean AND v->>'estado' = 'RECHAZADO',
        'R2: quien registró sí puede rechazar su propio error (no mueve saldo)');
END $$;

-- S1: los totales por cuota no se leen sin pasar por las funciones.
SELECT pg_temp.assert(
    NOT has_table_privilege('anon', 'public.cuotas_totales_imputados', 'SELECT')
    AND NOT has_table_privilege('authenticated', 'public.cuotas_totales_imputados', 'SELECT'),
    'S1: anon y authenticated no leen la vista');
SELECT pg_temp.assert(
    has_table_privilege('service_role', 'public.cuotas_totales_imputados', 'SELECT'),
    'S1: las funciones (service_role) la siguen leyendo');
SELECT pg_temp.assert(
    (SELECT 'security_invoker=true' = ANY (reloptions) FROM pg_class
     WHERE oid = 'public.cuotas_totales_imputados'::regclass),
    'S1: la vista aplica los permisos de quien consulta');

ROLLBACK;
