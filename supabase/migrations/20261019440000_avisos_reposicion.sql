-- Avisos internos por destinatario. No se envían mensajes fuera del sistema.
CREATE TABLE public.avisos_reposicion (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    destinatario_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE RESTRICT,
    reposicion_id uuid NOT NULL REFERENCES public.reposiciones_caja(id) ON DELETE RESTRICT,
    origen_id uuid NOT NULL,
    tipo text NOT NULL CHECK (tipo IN ('SOLICITADA','ENVIADA','PARCIAL','COMPLETADA')),
    creado_en timestamptz NOT NULL DEFAULT clock_timestamp(),
    leido_en timestamptz,
    UNIQUE (destinatario_id, origen_id, tipo)
);
CREATE INDEX avisos_reposicion_destinatario ON public.avisos_reposicion(destinatario_id, creado_en DESC);
ALTER TABLE public.avisos_reposicion ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.avisos_reposicion FROM PUBLIC, anon, authenticated;

CREATE FUNCTION public.avisar_cambio_reposicion() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
    IF TG_OP = 'INSERT' THEN
        INSERT INTO public.avisos_reposicion(destinatario_id,reposicion_id,origen_id,tipo)
        SELECT p.auth_user_id,NEW.id,NEW.id,'SOLICITADA' FROM public.perfiles p WHERE p.activo AND p.rol='ADMIN';
    ELSIF OLD.estado = 'SOLICITADA' AND NEW.estado = 'ENVIADA' THEN
        INSERT INTO public.avisos_reposicion(destinatario_id,reposicion_id,origen_id,tipo)
        VALUES(NEW.solicitada_por,NEW.id,NEW.id,'ENVIADA');
    END IF;
    RETURN NEW;
END $$;
CREATE TRIGGER reposicion_avisar_cambio AFTER INSERT OR UPDATE OF estado ON public.reposiciones_caja
FOR EACH ROW EXECUTE FUNCTION public.avisar_cambio_reposicion();

CREATE FUNCTION public.avisar_entrega_reposicion() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE v_enviado numeric; v_recibido numeric; v_tipo text;
BEGIN
    SELECT monto_enviado INTO v_enviado FROM public.reposiciones_caja WHERE id=NEW.reposicion_id;
    SELECT COALESCE(sum(monto),0) INTO v_recibido FROM public.reposiciones_entregas WHERE reposicion_id=NEW.reposicion_id;
    v_tipo := CASE WHEN v_recibido = v_enviado THEN 'COMPLETADA' ELSE 'PARCIAL' END;
    INSERT INTO public.avisos_reposicion(destinatario_id,reposicion_id,origen_id,tipo)
    SELECT p.auth_user_id,NEW.reposicion_id,NEW.id,v_tipo FROM public.perfiles p WHERE p.activo AND p.rol='ADMIN';
    RETURN NEW;
END $$;
CREATE TRIGGER reposicion_avisar_entrega AFTER INSERT ON public.reposiciones_entregas
FOR EACH ROW EXECUTE FUNCTION public.avisar_entrega_reposicion();
REVOKE ALL ON FUNCTION public.avisar_cambio_reposicion(), public.avisar_entrega_reposicion() FROM PUBLIC, anon, authenticated;
