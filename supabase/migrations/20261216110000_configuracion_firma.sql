-- Configuración del negocio: firma que se imprime en el contrato y interruptor del
-- modo demo. La tabla no se lee ni se escribe directamente (igual que
-- configuracion_originacion): solo por las RPC de abajo, desde la Edge Function `configuracion`.

CREATE TABLE public.configuracion_firma (
    id boolean PRIMARY KEY DEFAULT true CHECK (id),
    firma_png text CHECK (
        firma_png IS NULL
        OR (firma_png ~ '^data:image/png;base64,[A-Za-z0-9+/=]+$' AND length(firma_png) <= 300000)
    ),
    actualizado_por uuid,
    actualizado_en timestamptz NOT NULL DEFAULT now()
);
INSERT INTO public.configuracion_firma DEFAULT VALUES;
ALTER TABLE public.configuracion_firma ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.configuracion_firma FROM PUBLIC, anon, authenticated, service_role;

CREATE FUNCTION public.obtener_firma_negocio()
RETURNS text LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
    SELECT firma_png FROM public.configuracion_firma WHERE id;
$$;

CREATE FUNCTION public.guardar_firma_negocio(p_firma text, p_usuario uuid)
RETURNS void LANGUAGE sql SECURITY DEFINER SET search_path = public, pg_temp AS $$
    UPDATE public.configuracion_firma
    SET firma_png = p_firma, actualizado_por = p_usuario, actualizado_en = now()
    WHERE id;
$$;

CREATE FUNCTION public.quitar_firma_negocio(p_usuario uuid)
RETURNS void LANGUAGE sql SECURITY DEFINER SET search_path = public, pg_temp AS $$
    UPDATE public.configuracion_firma
    SET firma_png = NULL, actualizado_por = p_usuario, actualizado_en = now()
    WHERE id;
$$;

-- Devuelve el valor guardado. Modo demo: fecha de originación libre desde 2000 y sin cotejo
-- presencial del DNI; modo producción: fecha de hoy y cotejo presencial.
CREATE FUNCTION public.fijar_modo_demo(p_activo boolean)
RETURNS boolean LANGUAGE sql SECURITY DEFINER SET search_path = public, pg_temp AS $$
    UPDATE public.configuracion_originacion SET modo_demo = p_activo WHERE id RETURNING modo_demo;
$$;

REVOKE ALL ON FUNCTION public.obtener_firma_negocio() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.guardar_firma_negocio(text, uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.quitar_firma_negocio(uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.fijar_modo_demo(boolean) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.obtener_firma_negocio() TO service_role;
GRANT EXECUTE ON FUNCTION public.guardar_firma_negocio(text, uuid) TO service_role;
GRANT EXECUTE ON FUNCTION public.quitar_firma_negocio(uuid) TO service_role;
GRANT EXECUTE ON FUNCTION public.fijar_modo_demo(boolean) TO service_role;
