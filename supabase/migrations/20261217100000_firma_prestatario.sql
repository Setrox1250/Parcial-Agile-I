-- Firma del prestatario (o de su representante) capturada al registrar el préstamo.
-- PNG en data URL, como la firma del negocio. Se guarda una sola vez por préstamo:
-- la RPC no reemplaza una firma ya registrada, para que un reintento no la cambie.
ALTER TABLE public.prestamos
    ADD COLUMN firma_prestatario text
    CHECK (
        firma_prestatario IS NULL
        OR (firma_prestatario ~ '^data:image/png;base64,[A-Za-z0-9+/=]+$' AND length(firma_prestatario) <= 300000)
    );

-- true si la guardó; false si el préstamo no existe o ya tenía firma.
CREATE FUNCTION public.registrar_firma_prestatario(p_prestamo_id uuid, p_firma text)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
    v_filas integer;
BEGIN
    UPDATE public.prestamos SET firma_prestatario = p_firma
    WHERE id = p_prestamo_id AND firma_prestatario IS NULL;
    GET DIAGNOSTICS v_filas = ROW_COUNT;
    RETURN v_filas = 1;
END;
$$;
REVOKE ALL ON FUNCTION public.registrar_firma_prestatario(uuid, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.registrar_firma_prestatario(uuid, text) TO service_role;
