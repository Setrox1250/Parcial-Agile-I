-- La originación no debe depender de que el proceso diario ya haya corrido.
-- Se conserva la evaluación existente y se comprueba también la mora derivada
-- directamente de las cuotas y sus imputaciones, para todas las sucursales.
ALTER FUNCTION public.evaluar_elegibilidad(UUID, NUMERIC) RENAME TO evaluar_elegibilidad_base;

CREATE FUNCTION public.evaluar_elegibilidad(p_prestatario_id UUID, p_monto NUMERIC(12,2) DEFAULT NULL)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
    v_resultado JSONB;
    v_bloqueos JSONB;
    v_vencida BOOLEAN;
BEGIN
    v_resultado := public.evaluar_elegibilidad_base(p_prestatario_id, p_monto);
    IF NOT COALESCE((v_resultado->>'existe')::boolean, false) THEN
        RETURN v_resultado;
    END IF;

    SELECT EXISTS (
        SELECT 1
        FROM public.prestamos p
        JOIN public.cuotas c ON c.prestamo_id = p.id
        LEFT JOIN public.cuotas_totales_imputados t ON t.cuota_id = c.id
        WHERE p.prestatario_id = p_prestatario_id
          AND p.estado = 'ACTIVO'
          AND c.vencimiento < (now() AT TIME ZONE 'America/Lima')::date
          AND c.total_programado - COALESCE(t.total_abonado, 0) > 0.005
    ) INTO v_vencida;

    v_bloqueos := v_resultado->'bloqueos';
    IF v_vencida AND NOT (v_bloqueos ? 'MOROSO') THEN
        v_bloqueos := v_bloqueos || jsonb_build_array('MOROSO');
        v_resultado := jsonb_set(v_resultado, '{bloqueos}', v_bloqueos);
        v_resultado := jsonb_set(v_resultado, '{elegible}', 'false'::jsonb);
        -- Un bloqueo prevalece sobre monto o cupo; se conserva el primer bloqueo.
        v_resultado := jsonb_set(v_resultado, '{motivo}', v_bloqueos->0);
    END IF;
    RETURN v_resultado;
END;
$$;

REVOKE ALL ON FUNCTION public.evaluar_elegibilidad(UUID, NUMERIC) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.evaluar_elegibilidad_base(UUID, NUMERIC) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.evaluar_elegibilidad(UUID, NUMERIC) TO service_role;
