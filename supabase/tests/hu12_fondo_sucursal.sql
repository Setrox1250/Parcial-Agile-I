-- Lineamiento del profesor (dic-2026): cada sucursal presta de un monto asignado.
--   F1  Se puede prestar mientras haya fondo; al agotarse se rechaza sin rastro.
--   F2  Anular un préstamo pendiente devuelve su reserva al fondo.
--   F3  Un cobro confirmado repone el fondo; uno pendiente de verificación no.
--   F4  El fondo de una sucursal no afecta al de otra.
--   F5  Las funciones del fondo no se ejecutan desde anon/authenticated.
--
-- Ejecutar (stack local arriba):
--   docker exec -i supabase_db_parcial-agile psql -U postgres -d postgres \
--     -v ON_ERROR_STOP=1 -f - < supabase/tests/hu12_fondo_sucursal.sql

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

CREATE FUNCTION pg_temp.crear_persona(p_dni text) RETURNS uuid
LANGUAGE plpgsql AS $$
DECLARE v_id uuid; v_actor uuid := gen_random_uuid(); v_sede uuid;
    hoy date := (now() AT TIME ZONE 'America/Lima')::date;
BEGIN
    INSERT INTO public.prestatarios (tipo, estado) VALUES ('PERSONA_NATURAL', 'NUEVO')
    RETURNING id INTO v_id;
    INSERT INTO public.personas_naturales (
        prestatario_id, dni, nombres, apellido_paterno, apellido_materno, fecha_nacimiento
    ) VALUES (v_id, p_dni, 'Prueba', 'Hu12', 'Fondo', DATE '1990-01-01');
    -- Originar exige la revisión presencial del DNI del día.
    SELECT id INTO v_sede FROM public.sucursales WHERE codigo = 'TRU';
    INSERT INTO auth.users (id, email) VALUES (v_actor, v_actor::text || '@example.invalid');
    INSERT INTO public.perfiles (auth_user_id, nombre_visible, rol, sucursal_id)
    VALUES (v_actor, 'Prueba', 'SUPERVISOR_FINANCIERO', v_sede);
    PERFORM public.registrar_revision_dni(v_id, hoy, false, v_actor);
    RETURN v_id;
END;
$$;

CREATE FUNCTION pg_temp.disponible(p_codigo text) RETURNS numeric
LANGUAGE sql AS $$
    SELECT (public.fondo_sucursal(id)->>'disponible')::numeric
    FROM public.sucursales WHERE codigo = p_codigo
$$;

-- Fondos de prueba: TRU con 1000 y CHI con 500 disponibles, sin importar los
-- préstamos que ya existan en la base (se ajusta el capital asignado).
CREATE FUNCTION pg_temp.fijar_disponible(p_codigo text, p_deseado numeric) RETURNS void
LANGUAGE sql AS $$
    UPDATE public.sucursales
       SET capital_asignado = capital_asignado - pg_temp.disponible(p_codigo) + p_deseado
     WHERE codigo = p_codigo
$$;
SELECT pg_temp.fijar_disponible('TRU', 1000);
SELECT pg_temp.fijar_disponible('CHI', 500);

-- F1 -------------------------------------------------------------------------
DO $$
DECLARE v_a uuid; v_b uuid; v jsonb; v_tru uuid;
BEGIN
    SELECT id INTO v_tru FROM public.sucursales WHERE codigo = 'TRU';
    v_a := pg_temp.crear_persona('72000001');
    v_b := pg_temp.crear_persona('72000002');

    PERFORM pg_temp.assert(pg_temp.disponible('TRU') = 1000, 'F1: fondo inicial de 1000');

    v := public.reservar_cupo(v_a, 600, 1, v_tru, NULL, 'hu12-f1-a');
    PERFORM pg_temp.assert((v->>'ok')::boolean, 'F1: préstamo de 600 dentro del fondo');
    PERFORM pg_temp.assert(pg_temp.disponible('TRU') = 400, 'F1: el fondo baja a 400 al reservar');

    v := public.reservar_cupo(v_b, 500, 1, v_tru, NULL, 'hu12-f1-b');
    PERFORM pg_temp.assert(NOT (v->>'ok')::boolean AND v->>'motivo' = 'FONDOS_INSUFICIENTES_SUCURSAL',
        'F1: 500 con solo 400 de fondo se rechaza');
    PERFORM pg_temp.assert((v->>'fondo_disponible')::numeric = 400, 'F1: el rechazo informa el fondo disponible');
    PERFORM pg_temp.assert(
        NOT EXISTS (SELECT 1 FROM public.prestamos WHERE idempotency_key = 'hu12-f1-b'),
        'F1: el rechazo no deja préstamo');

    v := public.reservar_cupo(v_b, 400, 1, v_tru, NULL, 'hu12-f1-c');
    PERFORM pg_temp.assert((v->>'ok')::boolean AND pg_temp.disponible('TRU') = 0,
        'F1: prestar exactamente el fondo restante deja 0');
END $$;

-- F4: la otra sucursal conserva su fondo -------------------------------------
DO $$
BEGIN
    PERFORM pg_temp.assert(pg_temp.disponible('CHI') = 500, 'F4: Chiclayo no se afecta por Trujillo');
END $$;

-- F2: anular un préstamo pendiente libera su reserva ------------------------
DO $$
DECLARE v_c uuid; v jsonb; v_chi uuid;
BEGIN
    SELECT id INTO v_chi FROM public.sucursales WHERE codigo = 'CHI';
    v_c := pg_temp.crear_persona('72000003');
    v := public.reservar_cupo(v_c, 300, 1, v_chi, NULL, 'hu12-f2');
    PERFORM pg_temp.assert((v->>'ok')::boolean AND pg_temp.disponible('CHI') = 200,
        'F2: la reserva de 300 deja 200 de fondo');

    PERFORM public.liberar_reserva((v->>'prestamo_id')::uuid);
    PERFORM pg_temp.assert(pg_temp.disponible('CHI') = 500, 'F2: al anular vuelve a 500');
END $$;

-- F3: los cobros confirmados reponen el fondo --------------------------------
DO $$
DECLARE v_d uuid; v_pl uuid; v_tru uuid; antes numeric;
BEGIN
    SELECT id INTO v_tru FROM public.sucursales WHERE codigo = 'TRU';
    v_d := pg_temp.crear_persona('72000004');
    INSERT INTO public.prestamos (
        prestatario_id, sucursal_id, principal, capital_insoluto, reserva_capital,
        tea, plazo_meses, estado, fecha_originacion, desembolsado_en
    ) VALUES (v_d, v_tru, 100, 100, 0, 0.30, 1, 'ACTIVO', current_date - 10, now())
    RETURNING id INTO v_pl;
    -- Se desembolsaron 100 más: el fondo baja de 0 a -100 (dato histórico forzado).
    antes := pg_temp.disponible('TRU');

    INSERT INTO public.pagos (prestamo_id, monto, medio, referencia, estado, registrado_en, confirmado_en)
    VALUES (v_pl, 50, 'YAPE', 'OP-123456', 'PENDIENTE_VERIFICACION', now(), NULL);
    PERFORM pg_temp.assert(pg_temp.disponible('TRU') = antes,
        'F3: un pago pendiente de verificación no repone el fondo');

    -- En línea y no en efectivo: el efectivo exige una caja abierta.
    INSERT INTO public.pagos (prestamo_id, monto, medio, referencia, estado, registrado_en, confirmado_en)
    VALUES (v_pl, 70, 'PASARELA', 'SIM-HU12', 'CONFIRMADO', now(), now());
    PERFORM pg_temp.assert(pg_temp.disponible('TRU') = antes + 70,
        'F3: un cobro confirmado de 70 repone el fondo en 70');
END $$;

-- F5 -------------------------------------------------------------------------
DO $$
BEGIN
    PERFORM pg_temp.assert(
        NOT has_function_privilege('anon', 'public.fondo_sucursal(uuid)', 'EXECUTE')
        AND NOT has_function_privilege('authenticated', 'public.fondo_sucursal(uuid)', 'EXECUTE')
        AND has_function_privilege('service_role', 'public.fondo_sucursal(uuid)', 'EXECUTE'),
        'F5: solo service_role ejecuta fondo_sucursal');
END $$;

ROLLBACK;

SELECT 'HU12 fondo por sucursal: TODAS LAS PRUEBAS SQL PASARON' AS resultado;
