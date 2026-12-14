-- Decisión del equipo (dic-2026): quien registra una transferencia también puede
-- confirmarla, una vez que vea el abono en la banca. Se retira la restricción R2
-- («quien registra no confirma») que añadió 20261210000000_controles_cobranza.sql.
--
-- `verificar_pago` queda como un envoltorio de `verificar_pago_base`, que mantiene
-- todas las demás reglas (estado pendiente, saldo suficiente, imputación).
-- Requiere que 20261210000000_controles_cobranza.sql ya esté aplicada.

CREATE OR REPLACE FUNCTION public.verificar_pago(p_pago_id uuid, p_accion text, p_confirma uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
    RETURN public.verificar_pago_base(p_pago_id, p_accion, p_confirma);
END;
$$;

REVOKE ALL ON FUNCTION public.verificar_pago(uuid, text, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.verificar_pago(uuid, text, uuid) TO service_role;
