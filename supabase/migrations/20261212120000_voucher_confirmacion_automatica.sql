-- ValidApi valida el voucher como tercero. Por eso la confirmación automática
-- no puede quedar bloqueada por la regla R2 («quien registra un abono no puede
-- confirmarlo»): no la hace el cajero, la hace el proveedor de validación.
--
-- Esta función es un puente explícito hacia `verificar_pago_base` (la versión
-- sin la restricción R2, creada en 20261210000000_controles_cobranza.sql).
-- Solo la usa la Edge Function `validar-voucher` con service_role; el rechazo
-- manual sigue pasando por `verificar_pago`, que conserva la regla R2.
--
-- Orden: 20261211100000_flow_validapi.sql < 20261212100000_mora_compuesta.sql
--        < 20261212110000_caja_pago_entre_sucursales.sql < este archivo.
-- Requiere que 20261210000000_controles_cobranza.sql ya esté aplicada.

CREATE OR REPLACE FUNCTION public.confirmar_pago_voucher(
    p_pago_id UUID,
    p_solicita UUID
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
    v_estado TEXT;
BEGIN
    SELECT estado INTO v_estado
    FROM public.pagos
    WHERE id = p_pago_id
    FOR UPDATE;

    IF NOT FOUND THEN
        RETURN jsonb_build_object(
            'ok', false, 'pago_id', p_pago_id, 'estado', NULL,
            'motivo', 'PAGO_INEXISTENTE'
        );
    END IF;

    IF v_estado <> 'PENDIENTE_VERIFICACION' THEN
        RETURN jsonb_build_object(
            'ok', false, 'pago_id', p_pago_id, 'estado', v_estado,
            'motivo', 'ESTADO_NO_VERIFICABLE'
        );
    END IF;

    RETURN public.verificar_pago_base(p_pago_id, 'CONFIRMAR', p_solicita);
END;
$$;

COMMENT ON FUNCTION public.confirmar_pago_voucher(UUID, UUID) IS
    'Valida un voucher con ValidApi y confirma el pago sin la restricción R2 (la validación no la hace el cajero). Solo service_role.';

REVOKE ALL ON FUNCTION public.confirmar_pago_voucher(UUID, UUID) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.confirmar_pago_voucher(UUID, UUID) TO service_role;
