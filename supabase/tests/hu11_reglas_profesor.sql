-- Lineamientos del profesor (dic-2026): pruebas SQL.
--   S1  Préstamo solo a 30 días (una cuota).
--   S2  El representante de una empresa con préstamo vigente no saca crédito personal.
--   S3  Mora 1 % diario compuesta (redondeo diario): acumulación, pausa mensual por abono, reanudación,
--       abono solo a mora (también la detiene), abono antes del vencimiento.
--   S4  Medios de pago: efectivo, Yape, transferencia y pasarela.
--   S5  Un monto mayor a saldo + mora se rechaza sin dejar rastro.
--   S6  Comprobante: correlativo, desglose = monto, inmutable.
--
-- Ejecutar (stack local arriba):
--   docker exec -i supabase_db_parcial-agile psql -U postgres -d postgres \
--     -v ON_ERROR_STOP=1 -f - < supabase/tests/hu11_reglas_profesor.sql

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

-- Usuario de auth con perfil y caja abierta: la revisión presencial del DNI y
-- los cobros en efectivo lo exigen en este MVP.
CREATE FUNCTION pg_temp.crear_usuario(p_email text) RETURNS uuid
LANGUAGE plpgsql AS $$
DECLARE v_id uuid;
BEGIN
    INSERT INTO auth.users (
        instance_id, id, aud, role, email, encrypted_password,
        email_confirmed_at, created_at, updated_at
    ) VALUES (
        '00000000-0000-0000-0000-000000000000', gen_random_uuid(),
        'authenticated', 'authenticated', p_email,
        crypt('password-de-prueba', gen_salt('bf')), now(), now(), now()
    ) RETURNING id INTO v_id;
    RETURN v_id;
END;
$$;

CREATE TEMP TABLE actor_hu11(actor uuid NOT NULL);
DO $$
DECLARE
    v_actor uuid := pg_temp.crear_usuario('hu11-test@parcial.local');
    v_res jsonb;
BEGIN
    INSERT INTO public.perfiles(auth_user_id, nombre_visible, rol, sucursal_id)
    VALUES (v_actor, 'Actor HU11', 'SUPERVISOR_FINANCIERO',
            (SELECT id FROM public.sucursales WHERE codigo = 'TRU'));
    v_res := public.abrir_caja_asesor(v_actor, 50000);
    IF NOT COALESCE((v_res->>'ok')::boolean, false) THEN
        RAISE EXCEPTION 'No se pudo abrir la caja de prueba: %', v_res;
    END IF;
    INSERT INTO actor_hu11 VALUES (v_actor);
END $$;

CREATE FUNCTION pg_temp.crear_persona(p_dni text) RETURNS uuid
LANGUAGE plpgsql AS $$
DECLARE v_id uuid; v_rev jsonb;
BEGIN
    INSERT INTO public.prestatarios (tipo, estado) VALUES ('PERSONA_NATURAL', 'NUEVO')
    RETURNING id INTO v_id;
    INSERT INTO public.personas_naturales (
        prestatario_id, dni, nombres, apellido_paterno, apellido_materno, fecha_nacimiento
    ) VALUES (v_id, p_dni, 'Prueba', 'Hu11', 'Reglas', DATE '1990-01-01');
    -- La originación exige la revisión presencial del DNI del día (o "no caduca").
    v_rev := public.registrar_revision_dni(v_id, NULL, TRUE, (SELECT actor FROM actor_hu11));
    IF NOT COALESCE((v_rev->>'ok')::boolean, false) THEN
        RAISE EXCEPTION 'No se pudo registrar la revisión de DNI: %', v_rev;
    END IF;
    RETURN v_id;
END;
$$;

-- Préstamo ACTIVO de 1 cuota: capital 80 + interés 20 = 100, con vencimiento dado.
CREATE FUNCTION pg_temp.prestamo_una_cuota(p_dni text, p_venc date)
RETURNS uuid
LANGUAGE plpgsql AS $$
DECLARE v_p uuid; v_pl uuid;
BEGIN
    v_p := pg_temp.crear_persona(p_dni);
    INSERT INTO public.prestamos (
        prestatario_id, sucursal_id, principal, capital_insoluto, reserva_capital,
        tea, plazo_meses, estado, fecha_originacion, desembolsado_en
    ) VALUES (
        v_p, (SELECT id FROM public.sucursales WHERE codigo = 'TRU'),
        80, 80, 0, 0.30, 1, 'ACTIVO', p_venc - 30, now()
    ) RETURNING id INTO v_pl;
    INSERT INTO public.cuotas (prestamo_id, numero, vencimiento,
                               capital_programado, interes_programado, total_programado)
    VALUES (v_pl, 1, p_venc, 80, 20, 100);
    RETURN v_pl;
END;
$$;

-- Registra un pago confirmado con fecha de pago explícita y lo imputa.
CREATE FUNCTION pg_temp.pagar_el(p_prestamo uuid, p_monto numeric, p_dia date)
RETURNS uuid
LANGUAGE plpgsql AS $$
DECLARE v_id uuid; v_r jsonb;
BEGIN
    INSERT INTO public.pagos (prestamo_id, monto, medio, estado, registra, registrado_en, confirmado_en)
    VALUES (p_prestamo, p_monto, 'EFECTIVO', 'CONFIRMADO', (SELECT actor FROM actor_hu11),
            (p_dia::text || ' 12:00:00-05')::timestamptz,
            (p_dia::text || ' 12:00:00-05')::timestamptz)
    RETURNING id INTO v_id;
    v_r := public.imputar_pago_confirmado(v_id);
    IF NOT (v_r->>'ok')::boolean THEN
        RAISE EXCEPTION 'imputación falló: %', v_r;
    END IF;
    RETURN v_id;
END;
$$;

-- ---------------------------------------------------------------------------
-- S1: plazo único de 30 días
-- ---------------------------------------------------------------------------
DO $$
DECLARE v_p uuid; v jsonb;
BEGIN
    v_p := pg_temp.crear_persona('71000001');

    v := public.reservar_cupo(v_p, 100, 2, (SELECT id FROM public.sucursales WHERE codigo='TRU'), NULL, 'hu11-s1-2');
    PERFORM pg_temp.assert(NOT (v->>'ok')::boolean AND v->>'motivo' = 'PLAZO_INVALIDO',
        'S1: plazo de 2 meses rechazado');
    v := public.reservar_cupo(v_p, 100, 60, (SELECT id FROM public.sucursales WHERE codigo='TRU'), NULL, 'hu11-s1-60');
    PERFORM pg_temp.assert(NOT (v->>'ok')::boolean AND v->>'motivo' = 'PLAZO_INVALIDO',
        'S1: plazo de 60 meses rechazado');
    v := public.reservar_cupo(v_p, 100, 1, (SELECT id FROM public.sucursales WHERE codigo='TRU'), NULL, 'hu11-s1-1');
    PERFORM pg_temp.assert((v->>'ok')::boolean, 'S1: plazo de 30 días (1 cuota) aceptado');
END $$;

-- ---------------------------------------------------------------------------
-- S2: representante de empresa con préstamo vigente
-- ---------------------------------------------------------------------------
DO $$
DECLARE
    v_rep uuid; v_emp uuid; v_otro uuid; v jsonb; v_pl uuid;
BEGIN
    v_rep := pg_temp.crear_persona('71000002');
    v_otro := pg_temp.crear_persona('71000003');

    INSERT INTO public.prestatarios (tipo, estado) VALUES ('EMPRESA', 'NUEVO') RETURNING id INTO v_emp;
    INSERT INTO public.empresas (prestatario_id, ruc, razon_social, estado_ruc, condicion_ruc, fuente, consultado_en)
    VALUES (v_emp, '20999999991', 'EMPRESA HU11 SAC', 'ACTIVO', 'HABIDO', 'PRUEBA', now());
    INSERT INTO public.representantes_empresa (empresa_id, persona_id, rol, autorizacion_comprobada)
    VALUES (v_emp, v_rep, 'REPRESENTANTE_LEGAL', FALSE);
    PERFORM public.acreditar_representacion_empresa(
        v_emp, '71000002', 'ACTA_VERIFICADA_QA', 'Partida QA, asiento B00001', NULL);

    -- Sin préstamo de la empresa, el representante sí puede pedir crédito personal.
    v := public.evaluar_elegibilidad(v_rep, 100);
    PERFORM pg_temp.assert((v->>'elegible')::boolean,
        'S2: representante sin crédito de empresa -> elegible');

    -- La empresa toma un préstamo (queda pendiente de desembolso = vigente).
    v := public.reservar_cupo(v_emp, 500, 1, (SELECT id FROM public.sucursales WHERE codigo='TRU'), NULL, 'hu11-s2-emp');
    PERFORM pg_temp.assert((v->>'ok')::boolean, 'S2: la empresa reserva su préstamo');
    v_pl := (v->>'prestamo_id')::uuid;

    v := public.evaluar_elegibilidad(v_rep, 100);
    PERFORM pg_temp.assert(NOT (v->>'elegible')::boolean
        AND v->>'motivo' = 'BLOQUEADO_REPRESENTANTE_CON_CREDITO_EMPRESA',
        'S2: representante con préstamo de empresa vigente -> bloqueado');

    v := public.reservar_cupo(v_rep, 100, 1, (SELECT id FROM public.sucursales WHERE codigo='TRU'), NULL, 'hu11-s2-rep');
    PERFORM pg_temp.assert(NOT (v->>'ok')::boolean
        AND v->>'motivo' = 'BLOQUEADO_REPRESENTANTE_CON_CREDITO_EMPRESA',
        'S2: reservar_cupo también lo rechaza (control en BD, no solo en pantalla)');

    -- Otra persona no vinculada a la empresa no se ve afectada.
    v := public.evaluar_elegibilidad(v_otro, 100);
    PERFORM pg_temp.assert((v->>'elegible')::boolean, 'S2: persona no vinculada sigue elegible');

    -- Al anularse el préstamo de la empresa, el bloqueo desaparece.
    UPDATE public.prestamos
       SET estado = 'ANULADO_SIN_DESEMBOLSO', reserva_capital = 0
     WHERE id = v_pl;
    v := public.evaluar_elegibilidad(v_rep, 100);
    PERFORM pg_temp.assert((v->>'elegible')::boolean,
        'S2: sin préstamo vigente de la empresa el representante vuelve a ser elegible');
END $$;

-- ---------------------------------------------------------------------------
-- S3: mora 1 % diario compuesta
-- ---------------------------------------------------------------------------
DO $$
DECLARE
    v_pl uuid; v_cuota uuid; v_pago uuid; v jsonb;
BEGIN
    -- A) 10 días de atraso sobre 100.00 -> 10.45 (compuesta)
    v_pl := pg_temp.prestamo_una_cuota('71000011', DATE '2026-01-10');
    SELECT id INTO v_cuota FROM public.cuotas WHERE prestamo_id = v_pl;
    PERFORM pg_temp.assert(public.mora_generada_cuota(v_cuota, DATE '2026-01-10') = 0,
        'S3A: el día del vencimiento no hay mora');
    PERFORM pg_temp.assert(public.mora_generada_cuota(v_cuota, DATE '2026-01-11') = 1.00,
        'S3A: al día siguiente 1 día de mora = 1 % de 100');
    PERFORM pg_temp.assert(public.mora_generada_cuota(v_cuota, DATE '2026-01-20') = 10.45,
        'S3A: 10 días de atraso = 10.45 (1 % diario compuesto)');
    PERFORM pg_temp.assert(public.mora_generada_cuota(v_cuota, DATE '2026-03-10') = 79.83,
        'S3A: compuesta, no simple: 59 días = 79.83');

    -- B) abono parcial el 15-ene: paga mora (5.10) + 44.90; se detiene en enero y reanuda en febrero
    v_pl := pg_temp.prestamo_una_cuota('71000012', DATE '2026-01-10');
    SELECT id INTO v_cuota FROM public.cuotas WHERE prestamo_id = v_pl;
    v_pago := pg_temp.pagar_el(v_pl, 50.00, DATE '2026-01-15');
    PERFORM pg_temp.assert(
        (SELECT importe_mora FROM public.pagos_imputaciones WHERE pago_id = v_pago) = 5.10
        AND (SELECT importe_capital + importe_interes FROM public.pagos_imputaciones WHERE pago_id = v_pago) = 44.90,
        'S3B: el abono cubre primero la mora (5.10) y luego capital/interés (44.90)');
    PERFORM pg_temp.assert(public.mora_generada_cuota(v_cuota, DATE '2026-01-31') = 5.10,
        'S3B: tras el abono la mora se detiene el resto de enero');
    PERFORM pg_temp.assert(public.mora_pendiente_cuota(v_cuota, DATE '2026-01-31') = 0,
        'S3B: no queda mora pendiente en enero');
    PERFORM pg_temp.assert(public.mora_generada_cuota(v_cuota, DATE '2026-02-05') = 7.91,
        'S3B: en febrero se reanuda sobre el saldo restante (55.10 compuesto 5 días = 2.81 más los 5.10 anteriores)');
    PERFORM pg_temp.assert(public.mora_pendiente_cuota(v_cuota, DATE '2026-02-05') = 2.81,
        'S3B: mora pendiente de febrero = 2.81');
    PERFORM pg_temp.assert(
        (SELECT capital_insoluto FROM public.prestamos WHERE id = v_pl) < 80,
        'S3B: el abono redujo capital insoluto');

    -- C) un pago que solo cubre mora también detiene la mora de ese mes
    v_pl := pg_temp.prestamo_una_cuota('71000013', DATE '2026-01-10');
    SELECT id INTO v_cuota FROM public.cuotas WHERE prestamo_id = v_pl;
    v_pago := pg_temp.pagar_el(v_pl, 3.00, DATE '2026-01-15');
    PERFORM pg_temp.assert(
        (SELECT importe_mora FROM public.pagos_imputaciones WHERE pago_id = v_pago) = 3.00
        AND (SELECT importe_capital + importe_interes FROM public.pagos_imputaciones WHERE pago_id = v_pago) = 0,
        'S3C: 3.00 se aplican íntegros a la mora');
    PERFORM pg_temp.assert(public.mora_generada_cuota(v_cuota, DATE '2026-01-31') = 5.10,
        'S3C: la mora se detiene tras el pago (5 días = 5.10)');
    PERFORM pg_temp.assert(public.mora_pendiente_cuota(v_cuota, DATE '2026-01-31') = 2.10,
        'S3C: mora pendiente = 5.10 - 3.00');
    PERFORM pg_temp.assert(public.mora_generada_cuota(v_cuota, DATE '2026-02-05') = 10.30,
        'S3C: en febrero se reanuda sobre el saldo intacto más la mora pendiente (102.10 compuesto 5 días = 5.20 más los 5.10 anteriores)');

    -- D) abono ANTES del vencimiento no detiene la mora posterior
    v_pl := pg_temp.prestamo_una_cuota('71000014', DATE '2026-01-20');
    SELECT id INTO v_cuota FROM public.cuotas WHERE prestamo_id = v_pl;
    v_pago := pg_temp.pagar_el(v_pl, 30.00, DATE '2026-01-05');
    PERFORM pg_temp.assert(public.mora_generada_cuota(v_cuota, DATE '2026-01-25') = 3.57,
        'S3D: abono anticipado reduce la base (70.00; 5 días compuestos = 3.57) pero no pausa la mora del mismo mes');

    -- E) pago total con mora -> préstamo PAGADO y sin mora
    v_pl := pg_temp.prestamo_una_cuota('71000015', DATE '2026-01-10');
    SELECT id INTO v_cuota FROM public.cuotas WHERE prestamo_id = v_pl;
    v_pago := pg_temp.pagar_el(v_pl, 110.45, DATE '2026-01-20');  -- 100 + 10.45 de mora
    PERFORM pg_temp.assert((SELECT estado FROM public.prestamos WHERE id = v_pl) = 'PAGADO',
        'S3E: pagar cuota + mora deja el préstamo PAGADO');
    PERFORM pg_temp.assert(public.mora_pendiente_cuota(v_cuota, DATE '2026-06-30') = 0,
        'S3E: una deuda saldada ya no genera mora');
END $$;

-- ---------------------------------------------------------------------------
-- S4/S5: medios de pago y montos
-- ---------------------------------------------------------------------------
DO $$
DECLARE
    v_pl uuid; v jsonb; v_pago uuid; v_vf jsonb;
BEGIN
    -- vence dentro de 20 días: sin mora, saldo 100
    v_pl := pg_temp.prestamo_una_cuota('71000021', CURRENT_DATE + 20);

    v := public.registrar_pago(v_pl, 10, 'BITCOIN', 'x', (SELECT actor FROM actor_hu11), 'hu11-s4-btc');
    PERFORM pg_temp.assert(NOT (v->>'ok')::boolean AND v->>'motivo' = 'MEDIO_INVALIDO',
        'S4: medio desconocido rechazado');

    v := public.registrar_pago(v_pl, 10, 'YAPE', NULL, (SELECT actor FROM actor_hu11), 'hu11-s4-yape-sin-ref');
    PERFORM pg_temp.assert(NOT (v->>'ok')::boolean AND v->>'motivo' = 'REFERENCIA_REQUERIDA',
        'S4: Yape exige número de operación');

    v := public.registrar_pago(v_pl, 10, 'YAPE', 'OP-998877', (SELECT actor FROM actor_hu11), 'hu11-s4-yape');
    PERFORM pg_temp.assert((v->>'ok')::boolean AND v->>'estado' = 'PENDIENTE_VERIFICACION',
        'S4: Yape queda pendiente de verificación');
    v_pago := (v->>'pago_id')::uuid;
    PERFORM pg_temp.assert(
        (SELECT capital_insoluto FROM public.prestamos WHERE id = v_pl) = 80,
        'S4: un Yape sin verificar no reduce el saldo (RN-23)');

    -- Confirma un usuario distinto del que registró el cobro.
    v_vf := public.verificar_pago(v_pago, 'CONFIRMAR', pg_temp.crear_usuario('hu11-verifica@parcial.local'));
    PERFORM pg_temp.assert((v_vf->>'ok')::boolean AND v_vf->>'estado' = 'CONFIRMADO',
        'S4: el Yape verificado pasa a CONFIRMADO');
    PERFORM pg_temp.assert(EXISTS (SELECT 1 FROM public.comprobantes WHERE pago_id = v_pago),
        'S4: la verificación emite el comprobante');

    v := public.registrar_pago(v_pl, 10, 'TRANSFERENCIA', 'CCI-123456', (SELECT actor FROM actor_hu11), 'hu11-s4-trf');
    PERFORM pg_temp.assert((v->>'ok')::boolean AND v->>'estado' = 'PENDIENTE_VERIFICACION',
        'S4: transferencia pendiente de verificación');

    v := public.registrar_pago(v_pl, 10, 'EFECTIVO', NULL, (SELECT actor FROM actor_hu11), 'hu11-s4-efe');
    PERFORM pg_temp.assert((v->>'ok')::boolean AND v->>'estado' = 'CONFIRMADO',
        'S4: efectivo confirmado al registrar');

    v := public.registrar_pago(v_pl, 10, 'PASARELA', 'chr_test_abc123', (SELECT actor FROM actor_hu11), 'hu11-s4-pasarela');
    PERFORM pg_temp.assert((v->>'ok')::boolean AND v->>'estado' = 'CONFIRMADO',
        'S4: pago por pasarela confirmado al registrar');

    v := public.registrar_pago(v_pl, 10, 'PASARELA', NULL, (SELECT actor FROM actor_hu11), 'hu11-s4-pasarela-sin-ref');
    PERFORM pg_temp.assert(NOT (v->>'ok')::boolean AND v->>'motivo' = 'REFERENCIA_REQUERIDA',
        'S4: la pasarela exige el id del cargo');

    -- S5: monto mayor al saldo (100 - 10 - 10 - 10 = 70) se rechaza sin rastro
    v := public.registrar_pago(v_pl, 75, 'EFECTIVO', NULL, (SELECT actor FROM actor_hu11), 'hu11-s5-exceso');
    PERFORM pg_temp.assert(NOT (v->>'ok')::boolean AND v->>'motivo' = 'MONTO_EXCEDE_SALDO',
        'S5: monto mayor a saldo + mora -> MONTO_EXCEDE_SALDO');
    PERFORM pg_temp.assert(
        NOT EXISTS (SELECT 1 FROM public.pagos WHERE idempotency_key = 'hu11-s5-exceso'),
        'S5: el rechazo no deja un pago confirmado sin imputar');
    v := public.registrar_pago(v_pl, 70, 'EFECTIVO', NULL, (SELECT actor FROM actor_hu11), 'hu11-s5-exacto');
    PERFORM pg_temp.assert((v->>'ok')::boolean, 'S5: el saldo exacto sí se acepta');
    PERFORM pg_temp.assert((SELECT estado FROM public.prestamos WHERE id = v_pl) = 'PAGADO',
        'S5: tras pagar todo el préstamo queda PAGADO');
END $$;

-- ---------------------------------------------------------------------------
-- S6: comprobantes
-- ---------------------------------------------------------------------------
DO $$
DECLARE
    v_pl uuid; v_pago uuid; v_pago2 uuid; d jsonb; n1 bigint; n2 bigint;
BEGIN
    v_pl := pg_temp.prestamo_una_cuota('71000031', DATE '2026-01-10');
    v_pago := pg_temp.pagar_el(v_pl, 50.00, DATE '2026-01-15');
    v_pago2 := pg_temp.pagar_el(v_pl, 20.00, DATE '2026-02-02');

    SELECT datos, numero INTO d, n1 FROM public.comprobantes WHERE pago_id = v_pago;
    PERFORM pg_temp.assert(d IS NOT NULL, 'S6: se emitió el comprobante del primer cobro');
    PERFORM pg_temp.assert(
        (d->'desglose'->>'mora')::numeric + (d->'desglose'->>'interes')::numeric
        + (d->'desglose'->>'capital')::numeric = (d->>'monto')::numeric,
        'S6: mora + interés + capital = monto cobrado');
    PERFORM pg_temp.assert(d->'prestatario'->>'documento' = '71000031'
        AND d->>'medio' = 'EFECTIVO',
        'S6: el comprobante identifica al cliente y el medio de pago');

    SELECT numero INTO n2 FROM public.comprobantes WHERE pago_id = v_pago2;
    PERFORM pg_temp.assert(n2 > n1, 'S6: numeración correlativa creciente');

    -- idempotente: no duplica
    PERFORM public.emitir_comprobante(v_pago);
    PERFORM pg_temp.assert((SELECT count(*) FROM public.comprobantes WHERE pago_id = v_pago) = 1,
        'S6: emitir dos veces no duplica el comprobante');

    BEGIN
        UPDATE public.comprobantes SET datos = '{}'::jsonb WHERE pago_id = v_pago;
        RAISE EXCEPTION 'FALLO: se modificó un comprobante';
    EXCEPTION WHEN raise_exception THEN
        IF SQLERRM LIKE 'FALLO%' THEN RAISE; END IF;
        RAISE NOTICE 'OK: S6 el comprobante es inmutable';
    END;
END $$;

-- ---------------------------------------------------------------------------
-- S7: privilegios
-- ---------------------------------------------------------------------------
DO $$
BEGIN
    PERFORM pg_temp.assert(
        NOT has_function_privilege('anon', 'public.mora_generada_cuota(uuid,date)', 'EXECUTE')
        AND NOT has_function_privilege('authenticated', 'public.emitir_comprobante(uuid)', 'EXECUTE')
        AND NOT has_function_privilege('authenticated', 'public.distribuir_pago(uuid,numeric,date)', 'EXECUTE'),
        'S7: anon/authenticated no ejecutan las funciones de mora ni comprobantes');
    PERFORM pg_temp.assert(
        NOT has_table_privilege('authenticated', 'public.comprobantes', 'SELECT'),
        'S7: authenticated no lee comprobantes por SQL directo');
END $$;

ROLLBACK;

SELECT 'HU11 reglas del profesor: TODAS LAS PRUEBAS SQL PASARON' AS resultado;
