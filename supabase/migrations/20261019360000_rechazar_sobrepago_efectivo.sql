-- La función original ignoraba el resultado de imputar_pago_confirmado: un
-- sobrepago en efectivo quedaba CONFIRMADO aunque no se imputara a cuotas.
ALTER FUNCTION public.registrar_pago(uuid, numeric, text, text, uuid, text)
    RENAME TO registrar_pago_sin_validar_saldo;

CREATE FUNCTION public.registrar_pago(
    p_prestamo_id uuid, p_monto numeric(12,2), p_medio text,
    p_referencia text, p_registra uuid, p_idempotency_key text DEFAULT NULL
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
    v_distribucion jsonb;
    v_estado text;
BEGIN
    -- La repetición de una operación ya registrada conserva su idempotencia.
    IF p_idempotency_key IS NOT NULL AND EXISTS (
        SELECT 1 FROM public.pagos WHERE idempotency_key = p_idempotency_key
    ) THEN
        RETURN public.registrar_pago_sin_validar_saldo(p_prestamo_id, p_monto, p_medio, p_referencia, p_registra, p_idempotency_key);
    END IF;

    IF p_medio = 'EFECTIVO' AND p_monto > 0 THEN
        -- Mismo bloqueo que el registro del pago: comprueba saldo y registra
        -- dentro de la misma transacción, sin carrera con otros cobros.
        SELECT estado INTO v_estado FROM public.prestamos WHERE id = p_prestamo_id FOR UPDATE;
        IF FOUND AND v_estado = 'ACTIVO' THEN
            v_distribucion := public.distribuir_pago(p_prestamo_id, p_monto);
            IF NOT COALESCE((v_distribucion->>'ok')::boolean, false) THEN
                RETURN jsonb_build_object('ok', false, 'idempotente', false,
                    'pago_id', NULL, 'motivo', v_distribucion->>'motivo');
            END IF;
        END IF;
    END IF;
    RETURN public.registrar_pago_sin_validar_saldo(p_prestamo_id, p_monto, p_medio, p_referencia, p_registra, p_idempotency_key);
END;
$$;

REVOKE ALL ON FUNCTION public.registrar_pago_sin_validar_saldo(uuid, numeric, text, text, uuid, text) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.registrar_pago(uuid, numeric, text, text, uuid, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.registrar_pago(uuid, numeric, text, text, uuid, text) TO service_role;
