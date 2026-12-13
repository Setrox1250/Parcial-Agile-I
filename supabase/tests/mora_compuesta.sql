-- Mora compuesta (fase 2): 1 % diario sobre la deuda vencida más la mora pendiente,
-- redondeado a céntimos cada día antes de sumarse.
--   M1  Sin pagos: 10.00, 20.10, 30.30, 51.01 y 347.85 sobre 1000 vencidos.
--   M2  Pago que solo cubre mora: pausa el mes y reanuda sobre la base con mora pendiente.
--   M3  Capital e interés pagados con mora pendiente: sigue generando mora sobre la mora.
--   M4  Cuota totalmente pagada (capital, interés y mora): no genera más mora.
--   M5  Solo cuentan los pagos CONFIRMADO: uno reversado o pendiente no baja la base ni pausa.
--   M6  Tope: años de atraso no desbordan NUMERIC(12,2); devuelve 9999999999.99.
--
-- Ejecutar (stack local arriba), con la migración dentro de la transacción de la prueba:
--   ( echo 'BEGIN;'; cat supabase/migrations/20261212100000_mora_compuesta.sql; \
--     cat supabase/tests/mora_compuesta.sql ) \
--     | docker exec -i supabase_db_parcial-agile psql -U postgres -d postgres -v ON_ERROR_STOP=1 -f -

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

-- Pago confirmado ese día (hora de Lima) e imputado con las reglas normales
-- (primero la mora, luego capital e interés).
CREATE FUNCTION pg_temp.pagar_el(p_prestamo uuid, p_monto numeric, p_dia date)
RETURNS void
LANGUAGE plpgsql AS $$
DECLARE v_id uuid; v jsonb; v_cuando timestamptz := (p_dia::text || ' 12:00:00-05')::timestamptz;
BEGIN
    INSERT INTO public.pagos(prestamo_id, monto, medio, referencia, estado, registrado_en, confirmado_en)
    VALUES (p_prestamo, p_monto, 'TRANSFERENCIA', 'MC-' || gen_random_uuid(), 'CONFIRMADO', v_cuando, v_cuando)
    RETURNING id INTO v_id;
    v := public.imputar_pago_confirmado(v_id);
    IF NOT (v->>'ok')::boolean THEN RAISE EXCEPTION 'imputación falló: %', v; END IF;
END;
$$;

-- Pago confirmado con una imputación escrita a mano (el reparto normal siempre paga
-- primero la mora; aquí se fuerza un pago de capital sin mora).
CREATE FUNCTION pg_temp.pagar_capital_el(p_prestamo uuid, p_cuota uuid, p_capital numeric, p_dia date)
RETURNS void
LANGUAGE plpgsql AS $$
DECLARE v_id uuid; v_cuando timestamptz := (p_dia::text || ' 12:00:00-05')::timestamptz;
BEGIN
    INSERT INTO public.pagos(prestamo_id, monto, medio, referencia, estado, registrado_en, confirmado_en)
    VALUES (p_prestamo, p_capital, 'TRANSFERENCIA', 'MC-' || gen_random_uuid(), 'CONFIRMADO', v_cuando, v_cuando)
    RETURNING id INTO v_id;
    INSERT INTO public.pagos_imputaciones(pago_id, cuota_id, importe_capital, importe_interes, importe_mora)
    VALUES (v_id, p_cuota, p_capital, 0, 0);
END;
$$;

-- M1: sin pagos, 1000 vencidos el 2026-01-01.
DO $$
DECLARE v_pl uuid; v_cuota uuid; v_venc date := DATE '2026-01-01';
BEGIN
    v_pl := pg_temp.prestamo(1000, 0, v_venc);
    SELECT id INTO v_cuota FROM public.cuotas WHERE prestamo_id = v_pl;
    PERFORM pg_temp.assert(public.mora_generada_cuota(v_cuota, v_venc - 5) = 0.00,
        'M1: antes del vencimiento no hay mora');
    PERFORM pg_temp.assert(public.mora_generada_cuota(v_cuota, v_venc) = 0.00,
        'M1: el día del vencimiento no hay mora');
    PERFORM pg_temp.assert(public.mora_generada_cuota(v_cuota, v_venc + 1) = 10.00,
        'M1: día 1 = 10.00 (1 % de 1000)');
    PERFORM pg_temp.assert(public.mora_generada_cuota(v_cuota, v_venc + 2) = 20.10,
        'M1: día 2 = 20.10 (compuesta: 10.00 + 1 % de 1010.00)');
    PERFORM pg_temp.assert(public.mora_generada_cuota(v_cuota, v_venc + 3) = 30.30,
        'M1: día 3 = 30.30');
    PERFORM pg_temp.assert(public.mora_generada_cuota(v_cuota, v_venc + 5) = 51.01,
        'M1: día 5 = 51.01 (redondeo diario)');
    PERFORM pg_temp.assert(public.mora_generada_cuota(v_cuota, v_venc + 30) = 347.85,
        'M1: día 30 = 347.85 (1000 x (1.01^30 - 1) con redondeo diario)');
    PERFORM pg_temp.assert(public.mora_pendiente_cuota(v_cuota, v_venc + 30) = 347.85,
        'M1: sin pagos, la mora pendiente es la generada');
END $$;

-- M2: pago de 10 el 03-ene (mora generada hasta ese día: 20.10, pendiente 20.10).
DO $$
DECLARE v_pl uuid; v_cuota uuid; v_venc date := DATE '2026-01-01';
BEGIN
    v_pl := pg_temp.prestamo(1000, 0, v_venc);
    SELECT id INTO v_cuota FROM public.cuotas WHERE prestamo_id = v_pl;
    PERFORM pg_temp.pagar_el(v_pl, 10, DATE '2026-01-03');
    PERFORM pg_temp.assert(
        (SELECT sum(importe_mora) FROM public.pagos_imputaciones WHERE cuota_id = v_cuota) = 10.00
        AND (SELECT sum(importe_capital + importe_interes) FROM public.pagos_imputaciones
             WHERE cuota_id = v_cuota) = 0,
        'M2: el pago de 10 se aplica íntegro a la mora');
    PERFORM pg_temp.assert(public.mora_generada_cuota(v_cuota, DATE '2026-01-03') = 20.10,
        'M2: el día del pago sí genera mora (20.10)');
    PERFORM pg_temp.assert(public.mora_generada_cuota(v_cuota, DATE '2026-01-04') = 20.10,
        'M2: desde el día siguiente al pago la mora deja de crecer');
    PERFORM pg_temp.assert(public.mora_generada_cuota(v_cuota, DATE '2026-01-31') = 20.10,
        'M2: la pausa dura hasta fin de mes');
    PERFORM pg_temp.assert(public.mora_pendiente_cuota(v_cuota, DATE '2026-01-31') = 10.10,
        'M2: mora pendiente = 20.10 - 10.00');
    PERFORM pg_temp.assert(public.mora_generada_cuota(v_cuota, DATE '2026-02-01') = 30.20,
        'M2: el día 1 reanuda sobre 1000 + 20.10 - 10.00 = 1010.10 (1 % = 10.10)');
    PERFORM pg_temp.assert(public.mora_generada_cuota(v_cuota, DATE '2026-02-02') = 40.40,
        'M2: el día 2 del mes siguiente: 1 % de 1020.20 = 10.20');
    PERFORM pg_temp.assert(
        public.mora_generada_cuota(v_cuota, DATE '2026-02-01')
          - public.mora_generada_cuota(v_cuota, DATE '2026-01-31')
          = ROUND((1000 + 20.10 - 10.00) * 0.01, 2),
        'M2: la mora del día 1 = ROUND((1000 + generada - pagada) x 0.01, 2)');
END $$;

-- M3: capital pagado el 03-ene sin pagar la mora (20.10).
DO $$
DECLARE v_pl uuid; v_cuota uuid; v_venc date := DATE '2026-01-01';
BEGIN
    v_pl := pg_temp.prestamo(1000, 0, v_venc);
    SELECT id INTO v_cuota FROM public.cuotas WHERE prestamo_id = v_pl;
    PERFORM pg_temp.pagar_capital_el(v_pl, v_cuota, 1000, DATE '2026-01-03');
    PERFORM pg_temp.assert(public.mora_generada_cuota(v_cuota, DATE '2026-01-03') = 20.10,
        'M3: hasta el día del pago se generaron 20.10');
    PERFORM pg_temp.assert(public.mora_generada_cuota(v_cuota, DATE '2026-01-31') = 20.10,
        'M3: el resto de enero está en pausa');
    PERFORM pg_temp.assert(public.mora_generada_cuota(v_cuota, DATE '2026-02-01') = 20.30,
        'M3: al mes siguiente genera mora sobre la mora pendiente (1 % de 20.10 = 0.20)');
    PERFORM pg_temp.assert(public.mora_generada_cuota(v_cuota, DATE '2026-02-02') = 20.50,
        'M3: el día 2 del mes siguiente: 1 % de 20.30 = 0.20');
    PERFORM pg_temp.assert(public.mora_generada_cuota(v_cuota, DATE '2026-02-10') = 22.21,
        'M3: sigue creciendo de forma compuesta hasta el 10-feb (22.21)');
    PERFORM pg_temp.assert(public.mora_pendiente_cuota(v_cuota, DATE '2026-02-10') = 22.21,
        'M3: la mora pendiente es la generada (no se pagó nada de mora)');
END $$;

-- M4: cuota pagada entera (capital 1000 + mora 20.10) el 03-ene.
DO $$
DECLARE v_pl uuid; v_cuota uuid; v_venc date := DATE '2026-01-01';
BEGIN
    v_pl := pg_temp.prestamo(1000, 0, v_venc);
    SELECT id INTO v_cuota FROM public.cuotas WHERE prestamo_id = v_pl;
    PERFORM pg_temp.pagar_el(v_pl, 1020.10, DATE '2026-01-03');
    PERFORM pg_temp.assert((SELECT estado FROM public.prestamos WHERE id = v_pl) = 'PAGADO',
        'M4: pagar capital + mora deja el préstamo PAGADO');
    PERFORM pg_temp.assert(public.mora_generada_cuota(v_cuota, DATE '2026-01-31') = 20.10,
        'M4: no se genera más mora en enero');
    PERFORM pg_temp.assert(public.mora_generada_cuota(v_cuota, DATE '2026-02-01') = 20.10,
        'M4: base 0 el día 1 del mes siguiente: no reanuda');
    PERFORM pg_temp.assert(public.mora_generada_cuota(v_cuota, DATE '2026-06-30') = 20.10,
        'M4: meses después sigue en 20.10 (la base nunca es negativa)');
    PERFORM pg_temp.assert(public.mora_pendiente_cuota(v_cuota, DATE '2026-06-30') = 0,
        'M4: sin mora pendiente');
END $$;

-- M5: imputaciones de pagos que no están CONFIRMADO (un pago reversado conserva sus
-- imputaciones; el pendiente se escribe a mano porque aún no se imputa). No cuentan.
DO $$
DECLARE v_pl uuid; v_cuota uuid; v_venc date := DATE '2026-01-01';
        v_cuando timestamptz := TIMESTAMPTZ '2026-01-03 12:00:00-05'; v_id uuid;
BEGIN
    v_pl := pg_temp.prestamo(1000, 0, v_venc);
    SELECT id INTO v_cuota FROM public.cuotas WHERE prestamo_id = v_pl;
    INSERT INTO public.pagos(prestamo_id, monto, medio, referencia, estado, registrado_en, confirmado_en)
    VALUES (v_pl, 510, 'TRANSFERENCIA', 'MC-' || gen_random_uuid(), 'REVERSADO', v_cuando, v_cuando)
    RETURNING id INTO v_id;
    INSERT INTO public.pagos_imputaciones(pago_id, cuota_id, importe_capital, importe_interes, importe_mora)
    VALUES (v_id, v_cuota, 500, 0, 10);
    INSERT INTO public.pagos(prestamo_id, monto, medio, referencia, estado, registrado_en)
    VALUES (v_pl, 300, 'TRANSFERENCIA', 'MC-' || gen_random_uuid(), 'PENDIENTE_VERIFICACION', v_cuando)
    RETURNING id INTO v_id;
    INSERT INTO public.pagos_imputaciones(pago_id, cuota_id, importe_capital, importe_interes, importe_mora)
    VALUES (v_id, v_cuota, 300, 0, 0);
    PERFORM pg_temp.assert(public.mora_generada_cuota(v_cuota, DATE '2026-01-04') = 30.30,
        'M5: un pago reversado o pendiente no pausa la mora (30.30 al día 3)');
    PERFORM pg_temp.assert(public.mora_generada_cuota(v_cuota, DATE '2026-01-31') = 347.85,
        'M5: tampoco baja la base: 30 días = 347.85, igual que sin pagos');
END $$;

-- M6: la mora compuesta de una cuota con ~2000 días de atraso supera el máximo de
-- NUMERIC(12,2); se topa en 9999999999.99 en vez de fallar con desbordamiento.
DO $$
DECLARE v_pl uuid; v_cuota uuid; v_venc date := DATE '2020-01-01';
BEGIN
    v_pl := pg_temp.prestamo(1000, 0, v_venc);
    SELECT id INTO v_cuota FROM public.cuotas WHERE prestamo_id = v_pl;
    PERFORM pg_temp.assert(public.mora_generada_cuota(v_cuota, v_venc + 2000) = 9999999999.99,
        'M6: a 2000 días de atraso la mora se topa en 9999999999.99 sin error');
    PERFORM pg_temp.assert(public.mora_generada_cuota(v_cuota, v_venc + 400) < 9999999999.99,
        'M6: antes de llegar al tope la mora es la calculada (400 días < tope)');
END $$;

ROLLBACK;
