-- Redondeo en efectivo a favor del cliente (revisión de requisitos, dic-2026).
-- Un cobro en efectivo múltiplo de S/ 0.10 que deja la cuota debiendo de S/ 0.01 a
-- S/ 0.09 la liquida: la diferencia se guarda en pagos.ajuste_redondeo y se imputa
-- a la cuota sin pasar por caja. Yape, transferencia, pasarela y abonos parciales
-- quedan exactos. El ajuste se calcula al imputar (el efectivo se imputa al registrarse),
-- así que las capas de registrar_pago no cambian.

ALTER TABLE public.pagos
    ADD COLUMN ajuste_redondeo NUMERIC(12,2) NOT NULL DEFAULT 0,
    ADD CONSTRAINT pagos_ajuste_redondeo_rango CHECK (ajuste_redondeo BETWEEN 0 AND 0.09);

-- Menor ajuste a (0.01 a 0.09) que, sumado al monto, liquida la última cuota alcanzada.
-- 0 si el monto no es múltiplo de 0.10, ya liquida sin ajuste, o ningún ajuste la liquida.
CREATE FUNCTION public.ajuste_redondeo_efectivo(
    p_prestamo_id UUID, p_monto NUMERIC(12,2), p_fecha DATE
) RETURNS NUMERIC(12,2)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
    v_sin JSONB;
    v_con JSONB;
    v_centimos INT;
BEGIN
    IF p_monto IS NULL OR p_monto <= 0 OR round(p_monto * 100)::int % 10 <> 0 THEN
        RETURN 0;
    END IF;
    v_sin := public.distribuir_pago(p_prestamo_id, p_monto, p_fecha);
    IF (v_sin->>'ok')::boolean AND COALESCE((v_sin->'detalle'->-1->>'cubre_total')::boolean, false) THEN
        RETURN 0;
    END IF;
    FOR v_centimos IN 1..9 LOOP
        v_con := public.distribuir_pago(p_prestamo_id, p_monto + v_centimos / 100.0, p_fecha);
        IF (v_con->>'ok')::boolean AND COALESCE((v_con->'detalle'->-1->>'cubre_total')::boolean, false) THEN
            RETURN (v_centimos / 100.0)::numeric(12,2);
        END IF;
    END LOOP;
    RETURN 0;
END;
$$;
REVOKE ALL ON FUNCTION public.ajuste_redondeo_efectivo(UUID, NUMERIC, DATE) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.ajuste_redondeo_efectivo(UUID, NUMERIC, DATE) TO service_role;

-- imputar_pago_confirmado: cuerpo vigente de 20261208120000 más el ajuste.
CREATE OR REPLACE FUNCTION public.imputar_pago_confirmado(
    p_pago_id UUID
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
    v_pago public.pagos%ROWTYPE;
    v_prestamo_id UUID;
    v_monto NUMERIC(12,2);
    v_fecha_pago DATE;
    v_dist JSONB;
    d RECORD;
    v_cap_antes NUMERIC(12,2);
    v_quedan_impagas INT;
    v_total_cuotas INT;
    v_cap_lib NUMERIC(12,2) := 0;
    v_mora_pagada NUMERIC(12,2) := 0;
    v_comprobante UUID;
    v_ajuste NUMERIC(12,2) := 0;
    r_c RECORD;
BEGIN
    SELECT * INTO v_pago FROM public.pagos WHERE id = p_pago_id FOR UPDATE;
    IF NOT FOUND THEN
        RETURN jsonb_build_object('ok', false, 'motivo', 'PAGO_INEXISTENTE');
    END IF;
    IF v_pago.estado <> 'CONFIRMADO' THEN
        RETURN jsonb_build_object('ok', false, 'motivo', 'PAGO_NO_CONFIRMADO');
    END IF;
    IF v_pago.imputado_en IS NOT NULL THEN
        RETURN jsonb_build_object('ok', true, 'idempotente', true, 'motivo', 'YA_IMPUTADO');
    END IF;

    v_prestamo_id := v_pago.prestamo_id;
    v_monto := v_pago.monto;
    v_fecha_pago := (v_pago.registrado_en AT TIME ZONE 'America/Lima')::date;

    -- Serializa cobros del mismo préstamo (RN-31) antes de calcular la mora.
    PERFORM 1 FROM public.prestamos WHERE id = v_prestamo_id FOR UPDATE;

    -- Redondeo a favor del cliente (solo efectivo): si el cobro redondeado a S/ 0.10
    -- liquida la cuota por menos de S/ 0.10, la diferencia se imputa como ajuste y no
    -- entra a caja (la caja usa pagos.monto).
    IF v_pago.medio = 'EFECTIVO' THEN
        v_ajuste := public.ajuste_redondeo_efectivo(v_prestamo_id, v_monto, v_fecha_pago);
        IF v_ajuste > 0 THEN
            UPDATE public.pagos SET ajuste_redondeo = v_ajuste WHERE id = p_pago_id;
            v_monto := v_monto + v_ajuste;
        END IF;
    END IF;

    SELECT * INTO v_dist FROM public.distribuir_pago(v_prestamo_id, v_monto, v_fecha_pago);
    IF NOT (v_dist->>'ok')::boolean THEN
        RETURN jsonb_build_object('ok', false, 'motivo', v_dist->>'motivo', 'detalle', v_dist->>'detalle');
    END IF;

    FOR d IN SELECT ((jsonb_array_elements(v_dist->'detalle'))->>'cuota_id')::uuid AS cuota_id
    LOOP
        PERFORM 1 FROM public.cuotas WHERE id = d.cuota_id FOR UPDATE;
    END LOOP;

    FOR d IN SELECT * FROM jsonb_to_recordset(v_dist->'detalle') AS x(
        cuota_id UUID, importe_capital NUMERIC(12,2), importe_interes NUMERIC(12,2),
        importe_mora NUMERIC(12,2)
    )
    LOOP
        INSERT INTO public.pagos_imputaciones (
            pago_id, cuota_id, importe_capital, importe_interes, importe_mora
        ) VALUES (
            p_pago_id, d.cuota_id, d.importe_capital, d.importe_interes, d.importe_mora
        )
        ON CONFLICT DO NOTHING;
    END LOOP;

    -- Estado de cada cuota según su saldo de capital + interés (RN-21).
    FOR r_c IN
        SELECT c.id,
               COALESCE(t.total_capital, 0) AS imp_cap,
               COALESCE(t.total_interes, 0) AS imp_int,
               (c.total_programado - COALESCE(t.total_abonado, 0)) AS saldo_total
        FROM public.cuotas c
        LEFT JOIN public.cuotas_totales_imputados t ON t.cuota_id = c.id
        WHERE c.prestamo_id = v_prestamo_id
    LOOP
        IF r_c.saldo_total <= 0.005 THEN
            UPDATE public.cuotas SET estado = 'PAGADA', actualizado_en = now()
            WHERE id = r_c.id AND estado <> 'PAGADA';
        ELSIF r_c.imp_cap > 0 OR r_c.imp_int > 0 THEN
            UPDATE public.cuotas SET estado = 'PARCIAL', actualizado_en = now()
            WHERE id = r_c.id AND estado NOT IN ('PAGADA','PARCIAL');
        END IF;
    END LOOP;

    -- Solo el capital amortizado libera cupo (RN-11); la mora no.
    SELECT COALESCE(SUM(qi.importe_capital), 0), COALESCE(SUM(qi.importe_mora), 0)
    INTO v_cap_lib, v_mora_pagada
    FROM public.pagos_imputaciones qi
    WHERE qi.pago_id = p_pago_id;

    SELECT COUNT(*) FILTER (WHERE estado <> 'PAGADA'), COUNT(*)
    INTO v_quedan_impagas, v_total_cuotas
    FROM public.cuotas
    WHERE prestamo_id = v_prestamo_id;

    IF v_quedan_impagas = 0 AND v_total_cuotas > 0 THEN
        UPDATE public.prestamos
        SET estado = 'PAGADO', capital_insoluto = 0, actualizado_en = now()
        WHERE id = v_prestamo_id AND estado <> 'PAGADO';
    ELSIF v_cap_lib > 0 THEN
        SELECT capital_insoluto INTO v_cap_antes FROM public.prestamos WHERE id = v_prestamo_id FOR UPDATE;
        UPDATE public.prestamos
        SET capital_insoluto = GREATEST(0, capital_insoluto - v_cap_lib),
            actualizado_en = now()
        WHERE id = v_prestamo_id;
    END IF;

    UPDATE public.pagos SET imputado_en = now() WHERE id = p_pago_id;

    v_comprobante := public.emitir_comprobante(p_pago_id);

    RETURN jsonb_build_object(
        'ok', true, 'idempotente', false,
        'capital_liberado', v_cap_lib, 'mora_pagada', v_mora_pagada,
        'comprobante_id', v_comprobante
    );
END;
$$;

-- emitir_comprobante: cuerpo vigente de 20261208120000 más el ajuste por redondeo, para que
-- el comprobante (inmutable) cuadre: importe pagado + ajuste = total aplicado.
CREATE OR REPLACE FUNCTION public.emitir_comprobante(p_pago_id UUID)
RETURNS UUID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
    v_id UUID;
    v_pago public.pagos%ROWTYPE;
    v_prestamo public.prestamos%ROWTYPE;
    v_sucursal TEXT;
    v_prestatario JSONB;
    v_aplicado JSONB;
    v_mora NUMERIC(12,2);
    v_interes NUMERIC(12,2);
    v_capital NUMERIC(12,2);
    v_saldo NUMERIC(12,2);
    v_mora_pend NUMERIC(12,2);
BEGIN
    SELECT id INTO v_id FROM public.comprobantes WHERE pago_id = p_pago_id;
    IF FOUND THEN RETURN v_id; END IF;

    SELECT * INTO v_pago FROM public.pagos WHERE id = p_pago_id;
    IF NOT FOUND OR v_pago.imputado_en IS NULL THEN RETURN NULL; END IF;

    SELECT * INTO v_prestamo FROM public.prestamos WHERE id = v_pago.prestamo_id;
    SELECT nombre INTO v_sucursal FROM public.sucursales WHERE id = v_prestamo.sucursal_id;

    SELECT CASE WHEN pr.tipo = 'EMPRESA'
                THEN jsonb_build_object('tipo', 'EMPRESA',
                                        'documento', e.ruc,
                                        'nombre', e.razon_social)
                ELSE jsonb_build_object('tipo', 'PERSONA_NATURAL',
                                        'documento', pn.dni,
                                        'nombre', trim(concat_ws(' ', pn.nombres,
                                                   pn.apellido_paterno, pn.apellido_materno)))
           END
    INTO v_prestatario
    FROM public.prestatarios pr
    LEFT JOIN public.empresas e ON e.prestatario_id = pr.id
    LEFT JOIN public.personas_naturales pn ON pn.prestatario_id = pr.id
    WHERE pr.id = v_prestamo.prestatario_id;

    SELECT COALESCE(jsonb_agg(jsonb_build_object(
               'cuota', c.numero,
               'vencimiento', to_char(c.vencimiento, 'YYYY-MM-DD'),
               'mora', qi.importe_mora,
               'interes', qi.importe_interes,
               'capital', qi.importe_capital
           ) ORDER BY c.numero), '[]'::jsonb),
           COALESCE(SUM(qi.importe_mora), 0),
           COALESCE(SUM(qi.importe_interes), 0),
           COALESCE(SUM(qi.importe_capital), 0)
    INTO v_aplicado, v_mora, v_interes, v_capital
    FROM public.pagos_imputaciones qi
    JOIN public.cuotas c ON c.id = qi.cuota_id
    WHERE qi.pago_id = p_pago_id;

    SELECT COALESCE(SUM(c.total_programado - COALESCE(t.total_abonado, 0)), 0),
           COALESCE(SUM(public.mora_pendiente_cuota(c.id)), 0)
    INTO v_saldo, v_mora_pend
    FROM public.cuotas c
    LEFT JOIN public.cuotas_totales_imputados t ON t.cuota_id = c.id
    WHERE c.prestamo_id = v_pago.prestamo_id AND c.estado <> 'PAGADA';

    INSERT INTO public.comprobantes (pago_id, datos)
    VALUES (p_pago_id, jsonb_build_object(
        'prestamo_id', v_pago.prestamo_id,
        'sucursal', v_sucursal,
        'prestatario', v_prestatario,
        'monto', v_pago.monto,
        'ajuste_redondeo', v_pago.ajuste_redondeo,
        'medio', v_pago.medio,
        'referencia', v_pago.referencia,
        'fecha_pago', to_char(v_pago.registrado_en AT TIME ZONE 'America/Lima', 'YYYY-MM-DD HH24:MI'),
        'registrado_por', v_pago.registra,
        'desglose', jsonb_build_object('mora', v_mora, 'interes', v_interes, 'capital', v_capital),
        'cuotas', v_aplicado,
        'saldo_pendiente', jsonb_build_object(
            'cuotas', ROUND(v_saldo, 2),
            'mora', ROUND(v_mora_pend, 2),
            'total', ROUND(v_saldo + v_mora_pend, 2)
        )
    ))
    ON CONFLICT (pago_id) DO NOTHING
    RETURNING id INTO v_id;

    IF v_id IS NULL THEN
        SELECT id INTO v_id FROM public.comprobantes WHERE pago_id = p_pago_id;
    END IF;
    RETURN v_id;
END;
$$;
