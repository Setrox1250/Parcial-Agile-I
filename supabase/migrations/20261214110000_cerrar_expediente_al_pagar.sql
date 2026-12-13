-- Un expediente extrajudicial se cierra cuando su préstamo queda PAGADO.
-- El expediente se conserva (RN-28: el hecho histórico no se borra); solo deja de
-- bloquear al cliente para un crédito nuevo. Antes ningún camino lo cerraba.
CREATE FUNCTION public.cerrar_expedientes_prestamo_pagado() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
    UPDATE public.expedientes_extrajudicial
       SET estado = 'CERRADO'
     WHERE prestamo_id = NEW.id AND estado = 'ABIERTO';
    RETURN NEW;
END $$;

REVOKE ALL ON FUNCTION public.cerrar_expedientes_prestamo_pagado() FROM PUBLIC, anon, authenticated, service_role;

CREATE TRIGGER prestamos_cerrar_expedientes
AFTER UPDATE OF estado ON public.prestamos
FOR EACH ROW WHEN (NEW.estado = 'PAGADO' AND OLD.estado IS DISTINCT FROM 'PAGADO')
EXECUTE FUNCTION public.cerrar_expedientes_prestamo_pagado();
