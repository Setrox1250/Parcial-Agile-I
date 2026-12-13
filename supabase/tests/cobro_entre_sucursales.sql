-- Cobro entre sucursales: el efectivo de un préstamo de otra sucursal entra en
-- la caja abierta del cobrador.
--   X1  Cajero con caja abierta en B cobra efectivo de un préstamo de A: ok y un
--       movimiento COBRO en la caja de B.
--   X2  Sin caja abierta en ninguna sucursal: CAJA_NO_ABIERTA.
--   X3  Reversar ese pago escribe REVERSO_COBRO en la misma caja de B.
--   X4  fondo_sucursal(A) incluye el pago y fondo_sucursal(B) no.
--
-- Ejecutar (stack local arriba; la migración 20261212110000 dentro de la transacción):
--   (echo 'BEGIN;'; cat supabase/migrations/20261212110000_caja_pago_entre_sucursales.sql;
--    cat supabase/tests/cobro_entre_sucursales.sql) |
--     docker exec -i supabase_db_parcial-agile psql -U postgres -d postgres -v ON_ERROR_STOP=1

\set ON_ERROR_STOP on
BEGIN;

CREATE FUNCTION pg_temp.assert(p_cond boolean, p_msg text) RETURNS void
LANGUAGE plpgsql AS $$
BEGIN
    IF p_cond IS NOT TRUE THEN RAISE EXCEPTION 'FALLO: %', p_msg; END IF;
    RAISE NOTICE 'OK: %', p_msg;
END;
$$;

CREATE FUNCTION pg_temp.cajero(p_codigo text, p_abrir boolean) RETURNS uuid
LANGUAGE plpgsql AS $$
DECLARE v_id uuid := gen_random_uuid(); v_res jsonb;
BEGIN
    INSERT INTO auth.users(id, email) VALUES (v_id, v_id::text || '@example.invalid');
    INSERT INTO public.perfiles(auth_user_id, nombre_visible, rol, sucursal_id)
    VALUES (v_id, 'Cajero ' || p_codigo, 'SUPERVISOR_FINANCIERO',
            (SELECT id FROM public.sucursales WHERE codigo = p_codigo));
    IF p_abrir THEN
        v_res := public.abrir_caja_asesor(v_id, 500);
        IF NOT (v_res->>'ok')::boolean THEN RAISE EXCEPTION 'No abrió caja: %', v_res; END IF;
    END IF;
    RETURN v_id;
END;
$$;

CREATE FUNCTION pg_temp.prestamo_activo(p_codigo text) RETURNS uuid
LANGUAGE plpgsql AS $$
DECLARE v_cliente uuid; v_prestamo uuid; v_hoy date := (now() AT TIME ZONE 'America/Lima')::date;
BEGIN
    INSERT INTO public.prestatarios(tipo, estado) VALUES ('PERSONA_NATURAL', 'NUEVO') RETURNING id INTO v_cliente;
    INSERT INTO public.prestamos(prestatario_id, sucursal_id, principal, capital_insoluto, reserva_capital,
                                 tea, plazo_meses, estado, fecha_originacion, desembolsado_en)
    VALUES (v_cliente, (SELECT id FROM public.sucursales WHERE codigo = p_codigo),
            800, 800, 0, 0.30, 1, 'ACTIVO', v_hoy - 5, now()) RETURNING id INTO v_prestamo;
    INSERT INTO public.cuotas(prestamo_id, numero, vencimiento, capital_programado, interes_programado, total_programado)
    VALUES (v_prestamo, 1, v_hoy + 25, 800, 20, 820);
    RETURN v_prestamo;
END;
$$;

CREATE FUNCTION pg_temp.cobrado(p_codigo text) RETURNS numeric
LANGUAGE sql AS $$
    SELECT (public.fondo_sucursal(id)->>'cobrado')::numeric FROM public.sucursales WHERE codigo = p_codigo
$$;

DO $$
DECLARE
    v_cajero_b uuid; v_sin_caja uuid; v_prestamo uuid; v_res jsonb; v_pago uuid;
    v_caja_b uuid; v_error text; v_cobrado_a numeric; v_cobrado_b numeric;
BEGIN
    v_prestamo := pg_temp.prestamo_activo('TRU');          -- sucursal A
    v_cajero_b := pg_temp.cajero('CHI', true);             -- sucursal B, caja abierta
    SELECT id INTO v_caja_b FROM public.cajas_asesor WHERE asesor_id = v_cajero_b AND cerrada_en IS NULL;
    v_cobrado_a := pg_temp.cobrado('TRU');
    v_cobrado_b := pg_temp.cobrado('CHI');

    -- X2: sin caja abierta en ninguna sucursal
    v_sin_caja := pg_temp.cajero('CHI', false);
    BEGIN
        PERFORM public.registrar_pago(v_prestamo, 100, 'EFECTIVO', NULL, v_sin_caja, NULL);
    EXCEPTION WHEN OTHERS THEN v_error := SQLERRM;
    END;
    PERFORM pg_temp.assert(v_error = 'CAJA_NO_ABIERTA', 'X2: sin caja abierta se rechaza con CAJA_NO_ABIERTA');
    PERFORM pg_temp.assert(NOT EXISTS (SELECT 1 FROM public.pagos WHERE registra = v_sin_caja),
        'X2: el rechazo no deja pago');

    -- X1: caja abierta en B, préstamo de A
    v_res := public.registrar_pago(v_prestamo, 100, 'EFECTIVO', NULL, v_cajero_b, NULL);
    PERFORM pg_temp.assert((v_res->>'ok')::boolean, 'X1: cobro en efectivo de otra sucursal registrado');
    v_pago := (v_res->>'pago_id')::uuid;
    PERFORM pg_temp.assert(
        (SELECT count(*) FROM public.movimientos_caja WHERE pago_id = v_pago AND tipo = 'COBRO'
            AND caja_id = v_caja_b AND importe = 100) = 1,
        'X1: un movimiento COBRO en la caja de B');
    PERFORM pg_temp.assert((SELECT estado FROM public.pagos WHERE id = v_pago) = 'CONFIRMADO',
        'X1: el pago queda CONFIRMADO');

    -- X4: el fondo es de la sucursal del préstamo
    PERFORM pg_temp.assert(pg_temp.cobrado('TRU') = v_cobrado_a + 100, 'X4: fondo_sucursal(A) incluye el pago');
    PERFORM pg_temp.assert(pg_temp.cobrado('CHI') = v_cobrado_b, 'X4: fondo_sucursal(B) no lo incluye');

    -- X3: el reverso va a la misma caja de B
    v_res := public.revertir_pago_confirmado(v_pago, 'prueba de reverso', v_cajero_b);
    PERFORM pg_temp.assert((v_res->>'ok')::boolean, 'X3: pago reversado');
    PERFORM pg_temp.assert(
        (SELECT count(*) FROM public.movimientos_caja WHERE pago_id = v_pago AND tipo = 'REVERSO_COBRO'
            AND caja_id = v_caja_b AND importe = 100) = 1,
        'X3: REVERSO_COBRO en la misma caja de B');
    PERFORM pg_temp.assert(pg_temp.cobrado('TRU') = v_cobrado_a, 'X3: el reverso saca el pago del fondo de A');
END $$;

ROLLBACK;
