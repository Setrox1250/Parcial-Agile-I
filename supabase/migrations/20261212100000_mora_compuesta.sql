-- Mora compuesta (fase 2): el 1 % diario se aplica sobre la deuda vencida más la
-- mora acumulada no pagada. Cada día se redondea a céntimos antes de sumarse.
-- Solo cambia mora_generada_cuota; mora_cuotas, mora_pendiente_cuota,
-- distribuir_pago y el comprobante la consumen sin cambios.
--
-- Reglas (misma firma, volatilidad, SECURITY DEFINER, search_path y permisos):
--   * La mora empieza el día siguiente al vencimiento; el día del vencimiento es 0.
--   * Base del día d = total_programado
--                      - (capital + interés imputados con fecha de pago < d)
--                      + mora generada hasta d-1
--                      - (mora imputada con fecha de pago < d).
--   * Mora del día = ROUND(base * 0.01, 2) si base > 0.005 y la cuota no está en pausa.
--   * Pausa (sin cambios): un pago confirmado con atraso, del mismo mes que d y
--     anterior a d, detiene la mora hasta fin de mes aunque solo cubra mora.
--     El día del pago sí genera mora; el día 1 del mes siguiente se reanuda.
--   * Tope: la mora acumulada nunca supera 9999999999.99 (el máximo de NUMERIC(12,2)).
CREATE OR REPLACE FUNCTION public.mora_generada_cuota(
    p_cuota_id UUID,
    p_fecha DATE DEFAULT NULL
)
RETURNS NUMERIC(12,2)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
    v_hoy DATE := COALESCE(p_fecha, (now() AT TIME ZONE 'America/Lima')::date);
    v_vencimiento DATE;
    v_total NUMERIC;
    v_fechas DATE[];
    v_amortizado NUMERIC[];
    v_moras NUMERIC[];
    v_pagado NUMERIC[];
    v_dia DATE;
    v_base NUMERIC;
    v_pausada BOOLEAN;
    v_acumulada NUMERIC := 0;
    -- Máximo de NUMERIC(12,2): ningún listado, cobro ni comprobante falla por una
    -- cuota con muchos años de atraso.
    c_tope CONSTANT NUMERIC := 9999999999.99;
    n INTEGER;
    i INTEGER;
BEGIN
    SELECT c.vencimiento, c.total_programado
      INTO v_vencimiento, v_total
    FROM public.cuotas c
    WHERE c.id = p_cuota_id;

    IF v_vencimiento IS NULL OR v_hoy <= v_vencimiento THEN
        RETURN 0;
    END IF;

    -- Una sola lectura de los pagos de la cuota; el bucle diario trabaja en memoria.
    -- amortizado reduce la base; pagado (incluye mora) activa la pausa.
    SELECT COALESCE(array_agg((p.registrado_en AT TIME ZONE 'America/Lima')::date), '{}'),
           COALESCE(array_agg(qi.importe_capital + qi.importe_interes), '{}'),
           COALESCE(array_agg(qi.importe_mora), '{}'),
           COALESCE(array_agg(qi.importe_capital + qi.importe_interes + qi.importe_mora), '{}')
      INTO v_fechas, v_amortizado, v_moras, v_pagado
    FROM public.pagos_imputaciones qi
    JOIN public.pagos p ON p.id = qi.pago_id
    WHERE qi.cuota_id = p_cuota_id
      AND p.estado = 'CONFIRMADO';

    FOR n IN 1 .. (v_hoy - v_vencimiento) LOOP
        v_dia := v_vencimiento + n;
        v_base := v_total + v_acumulada;
        v_pausada := false;
        FOR i IN 1 .. COALESCE(array_length(v_fechas, 1), 0) LOOP
            IF v_fechas[i] < v_dia THEN
                v_base := v_base - v_amortizado[i] - v_moras[i];
                IF v_pagado[i] > 0
                   AND v_fechas[i] > v_vencimiento
                   AND v_fechas[i] >= date_trunc('month', v_dia)::date THEN
                    v_pausada := true;
                END IF;
            END IF;
        END LOOP;

        IF v_base > 0.005 AND NOT v_pausada THEN
            v_acumulada := v_acumulada + ROUND(v_base * 0.01, 2);
            IF v_acumulada >= c_tope THEN
                v_acumulada := c_tope;
                EXIT;
            END IF;
        END IF;
    END LOOP;

    RETURN v_acumulada::numeric(12,2);
END;
$$;

COMMENT ON FUNCTION public.mora_generada_cuota(UUID, DATE) IS
    'Mora acumulada de una cuota a la fecha dada: 1 % diario compuesto, redondeo diario, sobre el saldo vencido más la mora pendiente; cualquier pago confirmado con atraso la detiene el resto de ese mes y se reanuda el mes siguiente.';

-- Privilegios: solo service_role (CA-30/RN-34), igual que antes.
REVOKE ALL ON FUNCTION public.mora_generada_cuota(UUID, DATE) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.mora_generada_cuota(UUID, DATE) TO service_role;
