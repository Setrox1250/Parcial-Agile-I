-- Pasarelas sin RUC (Flow + ValidApi): pruebas SQL.
--   F1  Orden de Flow: monto mayor a S/ 2, estados válidos, PAGADA exige pago.
--   F2  Pago de Flow registrado como PASARELA: CONFIRMADO, imputado, idempotente.
--   F3  Número de operación repetido: rechazado (REFERENCIA_DUPLICADA); un pago
--       rechazado libera su número.
--   F4  Validación de voucher: resultados y acciones permitidos.
--   F5  anon y authenticated no leen órdenes ni validaciones.
--
-- Ejecutar (stack local arriba):
--   docker exec -i supabase_db_parcial-agile psql -U postgres -d postgres \
--     -v ON_ERROR_STOP=1 -f - < supabase/tests/hu13_flow_validapi.sql

\set ON_ERROR_STOP on
BEGIN;

CREATE FUNCTION pg_temp.assert(p_cond boolean, p_msg text) RETURNS void
LANGUAGE plpgsql AS $$
BEGIN
    IF p_cond IS NULL OR NOT p_cond THEN
        RAISE EXCEPTION 'FALLO: %', p_msg;
    END IF;
    RAISE NOTICE 'OK: %', p_msg;
END;
$$;

-- Préstamo ACTIVO de 1 cuota (capital 80 + interés 20 = 100) que vence en 10 días.
CREATE FUNCTION pg_temp.prestamo(p_dni text) RETURNS uuid
LANGUAGE plpgsql AS $$
DECLARE v_p uuid; v_pl uuid; v_venc date := current_date + 10;
BEGIN
    INSERT INTO public.prestatarios (tipo, estado) VALUES ('PERSONA_NATURAL', 'NUEVO')
    RETURNING id INTO v_p;
    INSERT INTO public.personas_naturales (
        prestatario_id, dni, nombres, apellido_paterno, apellido_materno, fecha_nacimiento
    ) VALUES (v_p, p_dni, 'Prueba', 'Hu13', 'Flow', DATE '1990-01-01');
    INSERT INTO public.prestamos (
        prestatario_id, sucursal_id, principal, capital_insoluto, reserva_capital,
        tea, plazo_meses, estado, fecha_originacion, desembolsado_en
    ) VALUES (
        v_p, (SELECT id FROM public.sucursales WHERE codigo = 'TRU'),
        80, 80, 0, 0.30, 1, 'ACTIVO', v_venc - 30, now()
    ) RETURNING id INTO v_pl;
    INSERT INTO public.cuotas (prestamo_id, numero, vencimiento,
                               capital_programado, interes_programado, total_programado)
    VALUES (v_pl, 1, v_venc, 80, 20, 100);
    RETURN v_pl;
END;
$$;

-- ---------------------------------------------------------------------------
-- F1: restricciones de la orden
-- ---------------------------------------------------------------------------
DO $$
DECLARE v_pl uuid := pg_temp.prestamo('71300001'); v_suc uuid;
BEGIN
    SELECT sucursal_id INTO v_suc FROM public.prestamos WHERE id = v_pl;

    BEGIN
        INSERT INTO public.ordenes_pasarela (prestamo_id, sucursal_id, monto, email_pagador, idempotency_key)
        VALUES (v_pl, v_suc, 2.00, 'a@b.pe', 'flow-f1-a');
        RAISE EXCEPTION 'FALLO: aceptó S/ 2,00';
    EXCEPTION WHEN check_violation THEN
        PERFORM pg_temp.assert(true, 'F1: monto de S/ 2,00 rechazado (Flow exige más de S/ 2)');
    END;

    INSERT INTO public.ordenes_pasarela (prestamo_id, sucursal_id, monto, email_pagador, idempotency_key)
    VALUES (v_pl, v_suc, 2.01, 'a@b.pe', 'flow-f1-b');
    PERFORM pg_temp.assert(true, 'F1: monto de S/ 2,01 aceptado');

    BEGIN
        UPDATE public.ordenes_pasarela SET estado = 'PAGADA' WHERE idempotency_key = 'flow-f1-b';
        RAISE EXCEPTION 'FALLO: PAGADA sin pago';
    EXCEPTION WHEN check_violation THEN
        PERFORM pg_temp.assert(true, 'F1: una orden PAGADA exige pago_id');
    END;

    BEGIN
        UPDATE public.ordenes_pasarela SET estado = 'OTRO' WHERE idempotency_key = 'flow-f1-b';
        RAISE EXCEPTION 'FALLO: estado inválido aceptado';
    EXCEPTION WHEN check_violation THEN
        PERFORM pg_temp.assert(true, 'F1: estado fuera de catálogo rechazado');
    END;
END;
$$;

-- ---------------------------------------------------------------------------
-- F2: pago de Flow (lo que hace flowOrden.sincronizarOrden)
-- ---------------------------------------------------------------------------
DO $$
DECLARE v_pl uuid := pg_temp.prestamo('71300002'); v jsonb; v2 jsonb; v_estado text; v_imp timestamptz;
BEGIN
    v := public.registrar_pago(v_pl, 3.00, 'PASARELA', 'FLOW-123456', NULL, 'flow-123456');
    PERFORM pg_temp.assert((v->>'ok')::boolean AND v->>'estado' = 'CONFIRMADO',
        'F2: el pago de Flow queda CONFIRMADO');
    SELECT estado, imputado_en INTO v_estado, v_imp FROM public.pagos WHERE id = (v->>'pago_id')::uuid;
    PERFORM pg_temp.assert(v_imp IS NOT NULL, 'F2: el pago de Flow se imputa y emite comprobante');
    PERFORM pg_temp.assert(EXISTS (SELECT 1 FROM public.comprobantes WHERE pago_id = (v->>'pago_id')::uuid),
        'F2: comprobante emitido');

    v2 := public.registrar_pago(v_pl, 3.00, 'PASARELA', 'FLOW-123456', NULL, 'flow-123456');
    PERFORM pg_temp.assert((v2->>'idempotente')::boolean AND v2->>'pago_id' = v->>'pago_id',
        'F2: una segunda notificación de Flow no duplica el pago');
END;
$$;

-- ---------------------------------------------------------------------------
-- F3: número de operación único
-- ---------------------------------------------------------------------------
DO $$
DECLARE v_pl uuid := pg_temp.prestamo('71300003'); v1 jsonb; v2 jsonb; v3 jsonb; v4 jsonb;
BEGIN
    v1 := public.registrar_pago(v_pl, 5.00, 'TRANSFERENCIA', 'OP-778899', NULL, 'f3-a');
    PERFORM pg_temp.assert((v1->>'ok')::boolean AND v1->>'estado' = 'PENDIENTE_VERIFICACION',
        'F3: transferencia queda pendiente de verificación');

    v2 := public.registrar_pago(v_pl, 5.00, 'TRANSFERENCIA', ' op-778899 ', NULL, 'f3-b');
    PERFORM pg_temp.assert(NOT (v2->>'ok')::boolean AND v2->>'motivo' = 'REFERENCIA_DUPLICADA',
        'F3: el mismo número de operación (mayúsculas/espacios) se rechaza');

    v3 := public.registrar_pago(v_pl, 5.00, 'YAPE', 'OP-778899', NULL, 'f3-c');
    PERFORM pg_temp.assert((v3->>'ok')::boolean, 'F3: el número es único por medio (Yape aparte)');

    PERFORM public.verificar_pago((v1->>'pago_id')::uuid, 'RECHAZAR', NULL);
    v4 := public.registrar_pago(v_pl, 5.00, 'TRANSFERENCIA', 'OP-778899', NULL, 'f3-d');
    PERFORM pg_temp.assert((v4->>'ok')::boolean, 'F3: un pago rechazado libera su número de operación');
END;
$$;

-- ---------------------------------------------------------------------------
-- F4: validaciones de voucher
-- ---------------------------------------------------------------------------
DO $$
DECLARE v_pl uuid := pg_temp.prestamo('71300004'); v jsonb; v_pago uuid;
BEGIN
    v := public.registrar_pago(v_pl, 4.00, 'TRANSFERENCIA', 'OP-F4', NULL, 'f4-a');
    v_pago := (v->>'pago_id')::uuid;

    INSERT INTO public.validaciones_voucher (pago_id, canal, config_id, modelo, resultado, puntaje, accion, respuesta)
    VALUES (v_pago, 'BCP', 'cfg_bcp', 'bcp', 'valid', 97, 'CONFIRMADO', '{"success":true}');
    INSERT INTO public.validaciones_voucher (pago_id, canal, config_id, modelo, resultado, accion)
    VALUES (v_pago, 'INTERBANK', 'cfg_ibk', 'interbank', 'suspicious', 'REVISION_MANUAL');
    PERFORM pg_temp.assert(true, 'F4: se registran validaciones de BCP e Interbank');

    BEGIN
        INSERT INTO public.validaciones_voucher (pago_id, canal, config_id, modelo, resultado, accion)
        VALUES (v_pago, 'BCP', 'cfg_bcp', 'bcp', 'quizas', 'CONFIRMADO');
        RAISE EXCEPTION 'FALLO: resultado inválido aceptado';
    EXCEPTION WHEN check_violation THEN
        PERFORM pg_temp.assert(true, 'F4: resultado fuera de catálogo rechazado');
    END;

    BEGIN
        INSERT INTO public.validaciones_voucher (pago_id, canal, config_id, modelo, resultado, accion)
        VALUES (v_pago, 'BBVA', 'cfg_x', 'bbva', 'valid', 'CONFIRMADO');
        RAISE EXCEPTION 'FALLO: canal sin configuración aceptado';
    EXCEPTION WHEN check_violation THEN
        PERFORM pg_temp.assert(true, 'F4: canal fuera de catálogo rechazado');
    END;

    v := public.verificar_pago(v_pago, 'CONFIRMAR', NULL);
    PERFORM pg_temp.assert((v->>'ok')::boolean AND v->>'estado' = 'CONFIRMADO',
        'F4: un voucher válido confirma la transferencia');
END;
$$;

-- ---------------------------------------------------------------------------
-- F5: privilegios
-- ---------------------------------------------------------------------------
DO $$
BEGIN
    PERFORM pg_temp.assert(NOT has_table_privilege('anon', 'public.ordenes_pasarela', 'select')
        AND NOT has_table_privilege('authenticated', 'public.ordenes_pasarela', 'select'),
        'F5: anon/authenticated no leen órdenes de pasarela');
    PERFORM pg_temp.assert(NOT has_table_privilege('anon', 'public.validaciones_voucher', 'select')
        AND NOT has_table_privilege('authenticated', 'public.validaciones_voucher', 'select'),
        'F5: anon/authenticated no leen validaciones de voucher');
    PERFORM pg_temp.assert(NOT has_function_privilege('authenticated',
        'public.registrar_pago(uuid,numeric,text,text,uuid,text)', 'execute'),
        'F5: registrar_pago sigue solo para service_role');
END;
$$;

ROLLBACK;
