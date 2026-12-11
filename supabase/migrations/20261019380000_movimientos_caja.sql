-- Registro atómico de efectivo. Las transferencias no afectan caja.
CREATE TABLE public.movimientos_caja (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    caja_id uuid NOT NULL REFERENCES public.cajas_asesor(id) ON DELETE RESTRICT,
    tipo text NOT NULL CHECK (tipo IN ('DESEMBOLSO', 'COBRO', 'REVERSO_COBRO')),
    importe numeric(12,2) NOT NULL CHECK (importe > 0),
    prestamo_id uuid NOT NULL REFERENCES public.prestamos(id) ON DELETE RESTRICT,
    desembolso_id uuid REFERENCES public.desembolsos(id) ON DELETE RESTRICT,
    pago_id uuid REFERENCES public.pagos(id) ON DELETE RESTRICT,
    creado_en timestamptz NOT NULL DEFAULT clock_timestamp(),
    CHECK ((tipo = 'DESEMBOLSO' AND desembolso_id IS NOT NULL AND pago_id IS NULL)
        OR (tipo IN ('COBRO', 'REVERSO_COBRO') AND pago_id IS NOT NULL AND desembolso_id IS NULL)),
    UNIQUE (tipo, pago_id), UNIQUE (desembolso_id)
);
CREATE INDEX movimientos_caja_caja ON public.movimientos_caja(caja_id);
ALTER TABLE public.movimientos_caja ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.movimientos_caja FROM PUBLIC, anon, authenticated;

CREATE FUNCTION public.saldo_caja(p_caja uuid) RETURNS numeric
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
    SELECT c.monto_inicial + COALESCE(SUM(CASE WHEN m.tipo = 'COBRO' THEN m.importe ELSE -m.importe END), 0)
    FROM public.cajas_asesor c LEFT JOIN public.movimientos_caja m ON m.caja_id = c.id
    WHERE c.id = p_caja GROUP BY c.id;
$$;
REVOKE ALL ON FUNCTION public.saldo_caja(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.saldo_caja(uuid) TO service_role;

CREATE FUNCTION public.caja_desembolso() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE v_caja uuid;
BEGIN
    IF NEW.metodo <> 'EFECTIVO' THEN RETURN NEW; END IF;
    SELECT id INTO v_caja FROM public.cajas_asesor
      WHERE asesor_id = NEW.confirmo AND sucursal_id = NEW.sucursal_id AND cerrada_en IS NULL FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'CAJA_NO_ABIERTA' USING ERRCODE = 'P0001'; END IF;
    IF public.saldo_caja(v_caja) < NEW.importe THEN RAISE EXCEPTION 'CAJA_SALDO_INSUFICIENTE' USING ERRCODE = 'P0001'; END IF;
    INSERT INTO public.movimientos_caja(caja_id, tipo, importe, prestamo_id, desembolso_id)
    VALUES (v_caja, 'DESEMBOLSO', NEW.importe, NEW.prestamo_id, NEW.id);
    RETURN NEW;
END $$;
CREATE TRIGGER caja_registrar_desembolso AFTER INSERT ON public.desembolsos
    FOR EACH ROW EXECUTE FUNCTION public.caja_desembolso();

CREATE FUNCTION public.caja_pago() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE v_caja uuid; v_sucursal uuid;
BEGIN
    IF NEW.medio <> 'EFECTIVO' THEN RETURN NEW; END IF;
    IF TG_OP = 'INSERT' AND NEW.estado = 'CONFIRMADO' THEN
        SELECT sucursal_id INTO v_sucursal FROM public.prestamos WHERE id = NEW.prestamo_id;
        SELECT id INTO v_caja FROM public.cajas_asesor
          WHERE asesor_id = NEW.registra AND sucursal_id = v_sucursal AND cerrada_en IS NULL FOR UPDATE;
        IF NOT FOUND THEN RAISE EXCEPTION 'CAJA_NO_ABIERTA' USING ERRCODE = 'P0001'; END IF;
        INSERT INTO public.movimientos_caja(caja_id, tipo, importe, prestamo_id, pago_id)
        VALUES (v_caja, 'COBRO', NEW.monto, NEW.prestamo_id, NEW.id);
    ELSIF TG_OP = 'UPDATE' AND OLD.estado = 'CONFIRMADO' AND NEW.estado = 'REVERSADO' THEN
        SELECT caja_id INTO v_caja FROM public.movimientos_caja WHERE tipo = 'COBRO' AND pago_id = NEW.id;
        IF NOT FOUND THEN RAISE EXCEPTION 'CAJA_COBRO_SIN_MOVIMIENTO' USING ERRCODE = 'P0001'; END IF;
        PERFORM 1 FROM public.cajas_asesor WHERE id = v_caja FOR UPDATE;
        IF public.saldo_caja(v_caja) < NEW.monto THEN RAISE EXCEPTION 'CAJA_SALDO_INSUFICIENTE' USING ERRCODE = 'P0001'; END IF;
        INSERT INTO public.movimientos_caja(caja_id, tipo, importe, prestamo_id, pago_id)
        VALUES (v_caja, 'REVERSO_COBRO', NEW.monto, NEW.prestamo_id, NEW.id);
    END IF;
    RETURN NEW;
END $$;
CREATE TRIGGER caja_registrar_pago AFTER INSERT OR UPDATE OF estado ON public.pagos
    FOR EACH ROW EXECUTE FUNCTION public.caja_pago();
REVOKE ALL ON FUNCTION public.caja_pago(), public.caja_desembolso() FROM PUBLIC, anon, authenticated;
