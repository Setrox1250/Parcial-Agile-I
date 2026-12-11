-- Una transferencia tampoco debe quedar confirmada si su monto ya no cabe
-- en las cuotas pendientes al momento de verificarla.
ALTER FUNCTION public.verificar_pago(uuid, text, uuid) RENAME TO verificar_pago_sin_validar_saldo;
REVOKE ALL ON FUNCTION public.verificar_pago_sin_validar_saldo(uuid,text,uuid) FROM PUBLIC, anon, authenticated, service_role;
CREATE FUNCTION public.verificar_pago(p_pago_id uuid, p_accion text, p_confirma uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE v_pago public.pagos%ROWTYPE; v_resultado jsonb;
BEGIN
    IF p_accion = 'CONFIRMAR' THEN
        SELECT * INTO v_pago FROM public.pagos WHERE id = p_pago_id FOR UPDATE;
        IF FOUND AND v_pago.estado = 'PENDIENTE_VERIFICACION' THEN
            PERFORM 1 FROM public.prestamos WHERE id = v_pago.prestamo_id FOR UPDATE;
            v_resultado := public.distribuir_pago(v_pago.prestamo_id, v_pago.monto);
            IF NOT COALESCE((v_resultado->>'ok')::boolean, false) THEN
                RETURN jsonb_build_object('ok', false, 'motivo', v_resultado->>'motivo');
            END IF;
        END IF;
    END IF;
    RETURN public.verificar_pago_sin_validar_saldo(p_pago_id, p_accion, p_confirma);
END $$;
REVOKE ALL ON FUNCTION public.verificar_pago(uuid,text,uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.verificar_pago(uuid,text,uuid) TO service_role;
