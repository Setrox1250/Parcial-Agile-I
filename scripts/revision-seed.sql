-- Datos de ejemplo para la revisión manual (solo entorno local de revisión).
-- Las fechas son relativas a hoy para que los colores siempre correspondan.
\set ON_ERROR_STOP on
BEGIN;

INSERT INTO public.perfiles (auth_user_id, nombre_visible, rol, sucursal_id)
SELECT id, 'Sofía Mendoza', 'SUPERVISOR_FINANCIERO',
       (SELECT id FROM public.sucursales WHERE codigo = 'TRU')
FROM auth.users WHERE email = 'supervisor@castillo.test';
INSERT INTO public.perfiles (auth_user_id, nombre_visible, rol, sucursal_id)
SELECT id, 'Gerencia Castillo', 'ADMIN', NULL
FROM auth.users WHERE email = 'admin@castillo.test';

SELECT public.abrir_caja_asesor(
    (SELECT id FROM auth.users WHERE email = 'supervisor@castillo.test'), 20000);

-- Préstamo desembolsado a 30 días: una cuota con TEA 30 %.
CREATE FUNCTION pg_temp.prestamo(
    p_dni text, p_nombres text, p_paterno text, p_materno text,
    p_sucursal text, p_monto numeric, p_vence date
) RETURNS uuid LANGUAGE plpgsql AS $$
DECLARE v_persona uuid; v_prestamo uuid; v_interes numeric(12,2);
BEGIN
    v_interes := round(p_monto * (power(1.30, 30.0 / 360) - 1), 2);
    INSERT INTO public.prestatarios (tipo, estado) VALUES ('PERSONA_NATURAL', 'NUEVO')
    RETURNING id INTO v_persona;
    INSERT INTO public.personas_naturales
        (prestatario_id, dni, nombres, apellido_paterno, apellido_materno, fecha_nacimiento)
    VALUES (v_persona, p_dni, p_nombres, p_paterno, p_materno, DATE '1990-05-14');
    INSERT INTO public.prestamos
        (prestatario_id, sucursal_id, principal, capital_insoluto, reserva_capital, tea,
         plazo_meses, estado, fecha_originacion, desembolsado_en)
    VALUES (v_persona, (SELECT id FROM public.sucursales WHERE codigo = p_sucursal),
            p_monto, p_monto, 0, 0.30, 1, 'ACTIVO', p_vence - 30,
            ((p_vence - 30)::text || ' 10:00:00-05')::timestamptz)
    RETURNING id INTO v_prestamo;
    INSERT INTO public.cuotas
        (prestamo_id, numero, vencimiento, capital_programado, interes_programado, total_programado)
    VALUES (v_prestamo, 1, p_vence, p_monto, v_interes, p_monto + v_interes);
    RETURN v_prestamo;
END $$;

-- Abono confirmado en una fecha pasada (por transferencia, no mueve la caja).
CREATE FUNCTION pg_temp.abonar(p_prestamo uuid, p_monto numeric, p_dia date)
RETURNS void LANGUAGE plpgsql AS $$
DECLARE v_pago uuid; v jsonb; v_cuando timestamptz := (p_dia::text || ' 12:00:00-05')::timestamptz;
BEGIN
    INSERT INTO public.pagos
        (prestamo_id, monto, medio, referencia, estado, registra, registrado_en, confirmado_en)
    VALUES (p_prestamo, p_monto, 'TRANSFERENCIA', 'OP-HIST-' || left(p_prestamo::text, 8), 'CONFIRMADO',
            (SELECT id FROM auth.users WHERE email = 'supervisor@castillo.test'), v_cuando, v_cuando)
    RETURNING id INTO v_pago;
    v := public.imputar_pago_confirmado(v_pago);
    IF NOT (v->>'ok')::boolean THEN RAISE EXCEPTION 'No se pudo imputar: %', v; END IF;
END $$;

DO $$
DECLARE
    hoy date := (now() AT TIME ZONE 'America/Lima')::date;
    abono date := date_trunc('month', (now() AT TIME ZONE 'America/Lima'))::date - 15;
    v uuid; ev uuid; total numeric;
BEGIN
    -- Visibles al entrar (Trujillo)
    PERFORM pg_temp.prestamo('90000001', 'Rosa', 'Quispe', 'Mamani', 'TRU', 1000, hoy - 20);
    PERFORM pg_temp.prestamo('90000002', 'Luis', 'Torres', 'Vega', 'TRU', 500, hoy - 3);
    PERFORM pg_temp.prestamo('90000003', 'María', 'Flores', 'Castro', 'TRU', 800, hoy);
    PERFORM pg_temp.prestamo('90000004', 'Jorge', 'Ramos', 'Díaz', 'TRU', 300,
                             LEAST(hoy + 2, date_trunc('week', hoy::timestamp)::date + 6));
    PERFORM pg_temp.prestamo('90000005', 'Carmen', 'Soto', 'Paredes', 'TRU', 1500, hoy + 25);
    -- Abonó el mes pasado: la mora se detuvo ese mes y volvió a correr este mes.
    v := pg_temp.prestamo('90000009', 'Elena', 'Vargas', 'Cruz', 'TRU', 600, abono - 20);
    PERFORM pg_temp.abonar(v, 300, abono);

    -- Ocultos hasta buscarlos: pagado, judicial y otra sucursal
    v := pg_temp.prestamo('90000006', 'Pedro', 'Salas', 'Ruiz', 'TRU', 400, hoy - 10);
    SELECT total_programado INTO total FROM public.cuotas WHERE prestamo_id = v;
    PERFORM pg_temp.abonar(v, total, hoy - 12);
    v := pg_temp.prestamo('90000007', 'Ana', 'Ríos', 'Luna', 'TRU', 900, hoy - 200);
    INSERT INTO public.eventos_mora (prestamo_id, inicio_mora, monto_vencido)
    VALUES (v, hoy - 199, 900) RETURNING id INTO ev;
    INSERT INTO public.expedientes_extrajudicial (prestamo_id, evento_mora_id, fecha_escalamiento, estado)
    VALUES (v, ev, hoy - 30, 'ABIERTO');
    PERFORM pg_temp.prestamo('90000008', 'Miguel', 'Chávez', 'Ortiz', 'CHI', 700, hoy - 5);
END $$;

-- Fichas que usa el modo --dni-demo en "Nuevo crédito".
INSERT INTO public.prestatarios (id, tipo, estado)
VALUES ('00000000-0000-4000-8000-000000000001', 'PERSONA_NATURAL', 'NUEVO');
INSERT INTO public.personas_naturales
    (prestatario_id, dni, nombres, apellido_paterno, apellido_materno, fecha_nacimiento)
VALUES ('00000000-0000-4000-8000-000000000001', '12345678', 'Juan Carlos', 'Ramírez', 'Salas', '1990-04-12');

COMMIT;
