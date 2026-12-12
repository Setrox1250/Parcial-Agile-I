-- Seed de cartera para probar el listado inicial (lineamientos 12/2026).
--
-- A diferencia de seed-demo.sql, este archivo es REFRESCABLE: borra solo sus
-- propias filas (IDs reservados) y las reinserta con fechas relativas a hoy,
-- de modo que los colores del semáforo siempre sean correctos al reejecutar.
--
-- Requisitos: ejecutar después de todas las migraciones, con service_role o
-- desde el SQL Editor de Supabase.
--
-- Casos sembrados (sucursal TRU salvo el marcado como otra sucursal):
--   * vence hoy                          -> AMARILLO
--   * vence el domingo de esta semana    -> VERDE (y prueba "semana manda" en fin de mes)
--   * vence a fin de mes                 -> visible sin color (o verde si cae en la semana)
--   * moroso hace 3 días                 -> ROJO
--   * moroso hace 40 días                -> ROJO
--   * pagado completo (12 cuotas)        -> oculto; NEGRO al buscar
--   * judicial (expediente ABIERTO)      -> oculto; visible al buscar
--   * moroso de otra sucursal (CHI)      -> oculto; visible al buscar como otraSucursal
--   * 18 cuotas al día (6 pagadas)       -> visible
--   * 24 cuotas moroso (4 pagadas)       -> ROJO
--   * 2 cuotas al día (1ª vence este mes)-> visible
--   * 3 cuotas moroso (1 pagada)         -> ROJO
--   * 4 cuotas (2 pagadas), vence hoy    -> AMARILLO
--
-- Nota: el saldo de la cartera se calcula desde pagos CONFIRMADOS +
-- pagos_imputaciones, por eso las cuotas pagadas se imputan de verdad y no
-- solo se marca cuotas.estado.

BEGIN;

-- ---------------------------------------------------------------------------
-- 0) Borrado de las filas de este seed (solo IDs reservados), en orden de FKs.
-- ---------------------------------------------------------------------------
DO $$
DECLARE
    v_prestamos uuid[] := ARRAY[
        '22000000-0000-4000-8000-000000000001',
        '22000000-0000-4000-8000-000000000002',
        '22000000-0000-4000-8000-000000000003',
        '22000000-0000-4000-8000-000000000004',
        '22000000-0000-4000-8000-000000000005',
        '22000000-0000-4000-8000-000000000006',
        '22000000-0000-4000-8000-000000000007',
        '22000000-0000-4000-8000-000000000008',
        '22000000-0000-4000-8000-000000000009',
        '22000000-0000-4000-8000-000000000010',
        '22000000-0000-4000-8000-000000000011',
        '22000000-0000-4000-8000-000000000012',
        '22000000-0000-4000-8000-000000000013'
    ];
    v_prestatarios uuid[] := ARRAY[
        '12000000-0000-4000-8000-000000000001',
        '12000000-0000-4000-8000-000000000002',
        '12000000-0000-4000-8000-000000000003',
        '12000000-0000-4000-8000-000000000004',
        '12000000-0000-4000-8000-000000000005',
        '12000000-0000-4000-8000-000000000006',
        '12000000-0000-4000-8000-000000000007',
        '12000000-0000-4000-8000-000000000008',
        '12000000-0000-4000-8000-000000000009',
        '12000000-0000-4000-8000-000000000010',
        '12000000-0000-4000-8000-000000000011',
        '12000000-0000-4000-8000-000000000012',
        '12000000-0000-4000-8000-000000000013'
    ];
BEGIN
    -- La feature de cajas (solo en el remoto) referencia pagos/desembolsos:
    -- se limpian sus movimientos si la tabla existe, para poder refrescar.
    IF to_regclass('public.movimientos_caja') IS NOT NULL THEN
        EXECUTE 'DELETE FROM public.movimientos_caja WHERE prestamo_id = ANY($1)'
            USING v_prestamos;
    END IF;

    DELETE FROM public.pagos_imputaciones
    WHERE pago_id IN (SELECT id FROM public.pagos WHERE prestamo_id = ANY(v_prestamos));
    DELETE FROM public.pagos_reversiones
    WHERE pago_id IN (SELECT id FROM public.pagos WHERE prestamo_id = ANY(v_prestamos));
    -- El comprobante es inmutable (RN-33); el seed lo desactiva solo para
    -- poder refrescar sus propios préstamos de prueba y lo reactiva al instante.
    EXECUTE 'ALTER TABLE public.comprobantes DISABLE TRIGGER USER';
    DELETE FROM public.comprobantes
    WHERE pago_id IN (SELECT id FROM public.pagos WHERE prestamo_id = ANY(v_prestamos));
    EXECUTE 'ALTER TABLE public.comprobantes ENABLE TRIGGER USER';
    DELETE FROM public.expedientes_extrajudicial WHERE prestamo_id = ANY(v_prestamos);
    DELETE FROM public.eventos_mora WHERE prestamo_id = ANY(v_prestamos);
    DELETE FROM public.desembolsos WHERE prestamo_id = ANY(v_prestamos);
    DELETE FROM public.pagos WHERE prestamo_id = ANY(v_prestamos);
    DELETE FROM public.cuotas WHERE prestamo_id = ANY(v_prestamos);
    DELETE FROM public.prestamos WHERE id = ANY(v_prestamos);
    DELETE FROM public.personas_naturales WHERE prestatario_id = ANY(v_prestatarios);
    DELETE FROM public.prestatarios WHERE id = ANY(v_prestatarios);
END $$;

-- ---------------------------------------------------------------------------
-- 1) Helper temporal: crea préstamo + cronograma + desembolso + pagos.
--    p_target es el vencimiento de la primera cuota IMPAGA (gobierna el color).
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION pg_temp.seed_cartera_loan(
    p_prestamo_id uuid,
    p_prestatario_id uuid,
    p_sucursal_id uuid,
    p_principal numeric,
    p_n integer,
    p_estado text,
    p_paid integer,
    p_target date,
    p_pago_id uuid,
    p_desembolso_id uuid
) RETURNS void
LANGUAGE plpgsql AS $$
DECLARE
    v_tasa numeric := power(1.30::numeric, 1.0 / 12.0) - 1;
    v_base numeric;
    v_cap numeric;
    v_int numeric;
    v_venc date;
    v_first date;
    v_originacion date;
    v_paid_cap numeric := 0;
    v_paid_total numeric := 0;
    k integer;
BEGIN
    v_base := round(p_principal / p_n, 2);
    v_first := (p_target + make_interval(months => (1 - (p_paid + 1))))::date;
    v_originacion := (v_first - interval '1 month')::date;

    INSERT INTO public.prestamos (
        id, prestatario_id, sucursal_id, principal, capital_insoluto,
        reserva_capital, tea, plazo_meses, estado, fecha_originacion,
        creado_en, actualizado_en, desembolsado_en
    ) VALUES (
        p_prestamo_id, p_prestatario_id, p_sucursal_id, p_principal,
        CASE WHEN p_estado = 'PAGADO' THEN 0 ELSE p_principal END,
        0, 0.30, p_n, p_estado, v_originacion,
        v_originacion::timestamptz, now(),
        CASE WHEN p_estado IN ('ACTIVO', 'PAGADO') THEN v_originacion::timestamptz ELSE NULL END
    );

    FOR k IN 1..p_n LOOP
        v_cap := CASE WHEN k = p_n THEN p_principal - v_base * (p_n - 1) ELSE v_base END;
        v_int := round((p_principal - v_base * (k - 1)) * v_tasa, 2);
        v_venc := (p_target + make_interval(months => (k - (p_paid + 1))))::date;

        INSERT INTO public.cuotas (
            id, prestamo_id, numero, vencimiento, capital_programado,
            interes_programado, total_programado, estado
        ) VALUES (
            md5(p_prestamo_id::text || ':c' || k::text)::uuid,
            p_prestamo_id, k, v_venc, v_cap, v_int, v_cap + v_int,
            CASE WHEN k <= p_paid THEN 'PAGADA' ELSE 'PENDIENTE' END
        );

        IF k <= p_paid THEN
            v_paid_cap := v_paid_cap + v_cap;
            v_paid_total := v_paid_total + v_cap + v_int;
        END IF;
    END LOOP;

    IF p_estado = 'ACTIVO' THEN
        UPDATE public.prestamos
        SET capital_insoluto = GREATEST(0.01, p_principal - v_paid_cap)
        WHERE id = p_prestamo_id;
    END IF;

    IF p_desembolso_id IS NOT NULL THEN
        -- TRANSFERENCIA (no EFECTIVO) evita el trigger de caja: el seed no debe
        -- mover la caja real del asesor.
        INSERT INTO public.desembolsos (
            id, prestamo_id, importe, metodo, referencia, sucursal_id, fecha, idempotency_key
        ) VALUES (
            p_desembolso_id, p_prestamo_id, p_principal, 'TRANSFERENCIA',
            'SEED-CARTERA-DES-' || p_prestamo_id::text, p_sucursal_id,
            v_originacion::timestamptz, 'seed-cartera-des-' || p_prestamo_id::text
        );
    END IF;

    IF p_paid > 0 THEN
        -- TRANSFERENCIA (no EFECTIVO) evita el trigger de caja en pagos.
        INSERT INTO public.pagos (
            id, prestamo_id, monto, medio, referencia, estado, confirmado_en, registrado_en,
            imputado_en, idempotency_key
        ) VALUES (
            p_pago_id, p_prestamo_id, v_paid_total, 'TRANSFERENCIA',
            'SEED-CARTERA-PAGO-' || p_prestamo_id::text, 'CONFIRMADO',
            v_originacion::timestamptz, v_originacion::timestamptz,
            v_originacion::timestamptz, 'seed-cartera-pago-' || p_prestamo_id::text
        );

        FOR k IN 1..p_paid LOOP
            v_cap := CASE WHEN k = p_n THEN p_principal - v_base * (p_n - 1) ELSE v_base END;
            v_int := round((p_principal - v_base * (k - 1)) * v_tasa, 2);
            INSERT INTO public.pagos_imputaciones (
                id, pago_id, cuota_id, importe_capital, importe_interes
            ) VALUES (
                md5(p_pago_id::text || ':i' || k::text)::uuid,
                p_pago_id,
                md5(p_prestamo_id::text || ':c' || k::text)::uuid,
                v_cap, v_int
            );
        END LOOP;
    END IF;
END;
$$;

-- ---------------------------------------------------------------------------
-- 2) Fichas de prestatarios (persona natural) y préstamos de prueba.
-- ---------------------------------------------------------------------------
INSERT INTO public.prestatarios (id, tipo, estado)
VALUES
    ('12000000-0000-4000-8000-000000000001', 'PERSONA_NATURAL', 'NUEVO'),
    ('12000000-0000-4000-8000-000000000002', 'PERSONA_NATURAL', 'NUEVO'),
    ('12000000-0000-4000-8000-000000000003', 'PERSONA_NATURAL', 'NUEVO'),
    ('12000000-0000-4000-8000-000000000004', 'PERSONA_NATURAL', 'NUEVO'),
    ('12000000-0000-4000-8000-000000000005', 'PERSONA_NATURAL', 'NUEVO'),
    ('12000000-0000-4000-8000-000000000006', 'PERSONA_NATURAL', 'NUEVO'),
    ('12000000-0000-4000-8000-000000000007', 'PERSONA_NATURAL', 'NUEVO'),
    ('12000000-0000-4000-8000-000000000008', 'PERSONA_NATURAL', 'NUEVO'),
    ('12000000-0000-4000-8000-000000000009', 'PERSONA_NATURAL', 'NUEVO'),
    ('12000000-0000-4000-8000-000000000010', 'PERSONA_NATURAL', 'NUEVO'),
    ('12000000-0000-4000-8000-000000000011', 'PERSONA_NATURAL', 'NUEVO'),
    ('12000000-0000-4000-8000-000000000012', 'PERSONA_NATURAL', 'NUEVO'),
    ('12000000-0000-4000-8000-000000000013', 'PERSONA_NATURAL', 'NUEVO');

INSERT INTO public.personas_naturales (
    prestatario_id, dni, nombres, apellido_paterno, apellido_materno,
    fecha_nacimiento, fecha_validacion
)
VALUES
    ('12000000-0000-4000-8000-000000000001', '88000001', 'Cartera Vence Hoy', 'Prueba', 'Demo', DATE '1990-01-01', now()),
    ('12000000-0000-4000-8000-000000000002', '88000002', 'Cartera Vence Semana', 'Prueba', 'Demo', DATE '1990-01-01', now()),
    ('12000000-0000-4000-8000-000000000003', '88000003', 'Cartera Vence Mes', 'Prueba', 'Demo', DATE '1990-01-01', now()),
    ('12000000-0000-4000-8000-000000000004', '88000004', 'Cartera Moroso Tres', 'Prueba', 'Demo', DATE '1990-01-01', now()),
    ('12000000-0000-4000-8000-000000000005', '88000005', 'Cartera Moroso Cuarenta', 'Prueba', 'Demo', DATE '1990-01-01', now()),
    ('12000000-0000-4000-8000-000000000006', '88000006', 'Cartera Pagado', 'Prueba', 'Demo', DATE '1990-01-01', now()),
    ('12000000-0000-4000-8000-000000000007', '88000007', 'Cartera Judicial', 'Prueba', 'Demo', DATE '1990-01-01', now()),
    ('12000000-0000-4000-8000-000000000008', '88000008', 'Cartera Otra Sucursal', 'Prueba', 'Demo', DATE '1990-01-01', now()),
    ('12000000-0000-4000-8000-000000000009', '88000009', 'Cartera Multi Al Dia', 'Prueba', 'Demo', DATE '1990-01-01', now()),
    ('12000000-0000-4000-8000-000000000010', '88000010', 'Cartera Multi Moroso', 'Prueba', 'Demo', DATE '1990-01-01', now()),
    ('12000000-0000-4000-8000-000000000011', '88000011', 'Cartera Dos Cuotas', 'Prueba', 'Demo', DATE '1990-01-01', now()),
    ('12000000-0000-4000-8000-000000000012', '88000012', 'Cartera Tres Cuotas Moroso', 'Prueba', 'Demo', DATE '1990-01-01', now()),
    ('12000000-0000-4000-8000-000000000013', '88000013', 'Cartera Cuatro Cuotas', 'Prueba', 'Demo', DATE '1990-01-01', now());

DO $$
DECLARE
    v_hoy date := (now() AT TIME ZONE 'America/Lima')::date;
    v_dow integer := extract(isodow FROM v_hoy)::integer; -- 1=lunes … 7=domingo
    v_lunes date := v_hoy - (v_dow - 1);
    v_domingo date := v_lunes + 6;
    v_fin_mes date := (date_trunc('month', v_hoy) + interval '1 month - 1 day')::date;
    v_mes_obj date := LEAST(v_hoy + 5, v_fin_mes);
    v_tru uuid := (SELECT id FROM public.sucursales WHERE codigo = 'TRU');
    v_chi uuid := (SELECT id FROM public.sucursales WHERE codigo = 'CHI');
BEGIN
    -- 01 AMARILLO: vence hoy (1 cuota).
    PERFORM pg_temp.seed_cartera_loan(
        '22000000-0000-4000-8000-000000000001', '12000000-0000-4000-8000-000000000001',
        v_tru, 800, 1, 'ACTIVO', 0, v_hoy, NULL, '32000000-0000-4000-8000-000000000001');

    -- 02 VERDE: vence el domingo de esta semana.
    PERFORM pg_temp.seed_cartera_loan(
        '22000000-0000-4000-8000-000000000002', '12000000-0000-4000-8000-000000000002',
        v_tru, 900, 1, 'ACTIVO', 0, v_domingo, NULL, '32000000-0000-4000-8000-000000000002');

    -- 03 Visible sin color: vence a fin de mes.
    PERFORM pg_temp.seed_cartera_loan(
        '22000000-0000-4000-8000-000000000003', '12000000-0000-4000-8000-000000000003',
        v_tru, 1000, 1, 'ACTIVO', 0, v_fin_mes, NULL, '32000000-0000-4000-8000-000000000003');

    -- 04 ROJO: moroso hace 3 días.
    PERFORM pg_temp.seed_cartera_loan(
        '22000000-0000-4000-8000-000000000004', '12000000-0000-4000-8000-000000000004',
        v_tru, 700, 1, 'ACTIVO', 0, v_hoy - 3, NULL, '32000000-0000-4000-8000-000000000004');

    -- 05 ROJO: moroso hace 40 días.
    PERFORM pg_temp.seed_cartera_loan(
        '22000000-0000-4000-8000-000000000005', '12000000-0000-4000-8000-000000000005',
        v_tru, 1100, 1, 'ACTIVO', 0, v_hoy - 40, NULL, '32000000-0000-4000-8000-000000000005');

    -- 06 PAGADO: 12 cuotas, todas imputadas.
    PERFORM pg_temp.seed_cartera_loan(
        '22000000-0000-4000-8000-000000000006', '12000000-0000-4000-8000-000000000006',
        v_tru, 2400, 12, 'PAGADO', 12, v_hoy - 30,
        '42000000-0000-4000-8000-000000000006', '32000000-0000-4000-8000-000000000006');

    -- 07 Judicial: moroso hace 20 días con expediente abierto.
    PERFORM pg_temp.seed_cartera_loan(
        '22000000-0000-4000-8000-000000000007', '12000000-0000-4000-8000-000000000007',
        v_tru, 1500, 1, 'ACTIVO', 0, v_hoy - 20, NULL, '32000000-0000-4000-8000-000000000007');

    -- 08 Otra sucursal (CHI): moroso hace 5 días.
    PERFORM pg_temp.seed_cartera_loan(
        '22000000-0000-4000-8000-000000000008', '12000000-0000-4000-8000-000000000008',
        v_chi, 1200, 1, 'ACTIVO', 0, v_hoy - 5, NULL, '32000000-0000-4000-8000-000000000008');

    -- 09 Multi-cuota al día: 18 cuotas, 6 pagadas; la 7ª vence este mes.
    PERFORM pg_temp.seed_cartera_loan(
        '22000000-0000-4000-8000-000000000009', '12000000-0000-4000-8000-000000000009',
        v_tru, 5000, 18, 'ACTIVO', 6, v_mes_obj,
        '42000000-0000-4000-8000-000000000009', '32000000-0000-4000-8000-000000000009');

    -- 10 Multi-cuota moroso: 24 cuotas, 4 pagadas; la 5ª venció hace 10 días.
    PERFORM pg_temp.seed_cartera_loan(
        '22000000-0000-4000-8000-000000000010', '12000000-0000-4000-8000-000000000010',
        v_tru, 6000, 24, 'ACTIVO', 4, v_hoy - 10,
        '42000000-0000-4000-8000-000000000010', '32000000-0000-4000-8000-000000000010');

    -- 11 Multi-cuota: 2 cuotas al día; la 1ª vence este mes.
    PERFORM pg_temp.seed_cartera_loan(
        '22000000-0000-4000-8000-000000000011', '12000000-0000-4000-8000-000000000011',
        v_tru, 1000, 2, 'ACTIVO', 0, v_mes_obj, NULL, '32000000-0000-4000-8000-000000000011');

    -- 12 Multi-cuota moroso: 3 cuotas, 1 pagada; la 2ª venció hace 5 días.
    PERFORM pg_temp.seed_cartera_loan(
        '22000000-0000-4000-8000-000000000012', '12000000-0000-4000-8000-000000000012',
        v_tru, 1200, 3, 'ACTIVO', 1, v_hoy - 5,
        '42000000-0000-4000-8000-000000000012', '32000000-0000-4000-8000-000000000012');

    -- 13 Multi-cuota: 4 cuotas, 2 pagadas; la 3ª vence hoy (AMARILLO).
    PERFORM pg_temp.seed_cartera_loan(
        '22000000-0000-4000-8000-000000000013', '12000000-0000-4000-8000-000000000013',
        v_tru, 1600, 4, 'ACTIVO', 2, v_hoy,
        '42000000-0000-4000-8000-000000000013', '32000000-0000-4000-8000-000000000013');
END $$;

-- Mora + expediente del préstamo judicial (07).
INSERT INTO public.eventos_mora (id, prestamo_id, inicio_mora, monto_vencido, evidencia)
SELECT
    '52000000-0000-4000-8000-000000000007',
    '22000000-0000-4000-8000-000000000007',
    MIN(c.vencimiento) + 1,
    SUM(c.total_programado),
    jsonb_build_array(jsonb_build_object('origen', 'SEED_CARTERA', 'detalle', 'Caso judicial de demostración'))
FROM public.cuotas c
WHERE c.prestamo_id = '22000000-0000-4000-8000-000000000007'
  AND c.estado <> 'PAGADA';

INSERT INTO public.expedientes_extrajudicial (
    id, prestamo_id, evento_mora_id, fecha_escalamiento, estado, accion, resultado
)
VALUES (
    '53000000-0000-4000-8000-000000000007',
    '22000000-0000-4000-8000-000000000007',
    '52000000-0000-4000-8000-000000000007',
    (now() AT TIME ZONE 'America/Lima')::date - 15, 'ABIERTO',
    'CONTACTO_INICIAL', 'Pendiente de respuesta del prestatario'
);

-- Fuerza la sincronización de estados de los prestatarios sembrados.
SELECT public.sincronizar_estado_prestatario(id)
FROM public.prestatarios
WHERE id IN (
    '12000000-0000-4000-8000-000000000001',
    '12000000-0000-4000-8000-000000000002',
    '12000000-0000-4000-8000-000000000003',
    '12000000-0000-4000-8000-000000000004',
    '12000000-0000-4000-8000-000000000005',
    '12000000-0000-4000-8000-000000000006',
    '12000000-0000-4000-8000-000000000007',
    '12000000-0000-4000-8000-000000000008',
    '12000000-0000-4000-8000-000000000009',
    '12000000-0000-4000-8000-000000000010',
    '12000000-0000-4000-8000-000000000011',
    '12000000-0000-4000-8000-000000000012',
    '12000000-0000-4000-8000-000000000013'
);

COMMIT;

-- Referencia rápida (DNI / caso):
--   88000001 = vence hoy (AMARILLO).
--   88000002 = vence el domingo de esta semana (VERDE).
--   88000003 = vence a fin de mes (visible sin color).
--   88000004 = moroso 3 días (ROJO).
--   88000005 = moroso 40 días (ROJO).
--   88000006 = pagado (oculto; NEGRO al buscar).
--   88000007 = judicial con expediente abierto (oculto; visible al buscar).
--   88000008 = moroso de CHI (oculto; visible al buscar como otra sucursal).
--   88000009 = 18 cuotas al día (6 pagadas).
--   88000010 = 24 cuotas moroso (4 pagadas).
--   88000011 = 2 cuotas al día (visible este mes).
--   88000012 = 3 cuotas moroso (1 pagada; la 2ª vencida).
--   88000013 = 4 cuotas, 2 pagadas; vence hoy (AMARILLO).

-- Resumen para verificar la siembra.
SELECT
    p.id,
    pn.nombres || ' ' || pn.apellido_paterno AS prestatario,
    s.codigo AS sucursal,
    p.estado,
    p.plazo_meses,
    (SELECT MIN(c.vencimiento) FROM public.cuotas c
      WHERE c.prestamo_id = p.id AND c.estado <> 'PAGADA') AS primer_vencimiento_impago,
    (SELECT COUNT(*) FROM public.cuotas c
      WHERE c.prestamo_id = p.id AND c.estado <> 'PAGADA') AS cuotas_impagas
FROM public.prestamos p
JOIN public.personas_naturales pn ON pn.prestatario_id = p.prestatario_id
JOIN public.sucursales s ON s.id = p.sucursal_id
WHERE p.id = ANY(ARRAY[
    '22000000-0000-4000-8000-000000000001',
    '22000000-0000-4000-8000-000000000002',
    '22000000-0000-4000-8000-000000000003',
    '22000000-0000-4000-8000-000000000004',
    '22000000-0000-4000-8000-000000000005',
    '22000000-0000-4000-8000-000000000006',
    '22000000-0000-4000-8000-000000000007',
    '22000000-0000-4000-8000-000000000008',
    '22000000-0000-4000-8000-000000000009',
    '22000000-0000-4000-8000-000000000010',
    '22000000-0000-4000-8000-000000000011',
    '22000000-0000-4000-8000-000000000012',
    '22000000-0000-4000-8000-000000000013'
]::uuid[])
ORDER BY p.id;
