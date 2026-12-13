-- Una originación histórica entra a cartera recién al confirmar la entrega.
-- En una demo no esperamos hasta la ejecución diaria de procesar_mora.
CREATE FUNCTION public.sincronizar_mora_desembolso_demo()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
    v_hoy date := (now() AT TIME ZONE 'America/Lima')::date;
BEGIN
    IF public.originacion_modo_demo() AND EXISTS (
        SELECT 1 FROM public.cuotas WHERE prestamo_id = NEW.id AND vencimiento < v_hoy
    ) THEN
        PERFORM public.sincronizar_mora_prestamo(NEW.id, v_hoy);
    END IF;
    RETURN NEW;
END $$;

REVOKE ALL ON FUNCTION public.sincronizar_mora_desembolso_demo() FROM PUBLIC, anon, authenticated, service_role;
CREATE TRIGGER prestamos_mora_desembolso_demo
AFTER UPDATE OF estado ON public.prestamos
FOR EACH ROW WHEN (OLD.estado = 'PENDIENTE_DESEMBOLSO' AND NEW.estado = 'ACTIVO')
EXECUTE FUNCTION public.sincronizar_mora_desembolso_demo();
