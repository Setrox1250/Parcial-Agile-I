-- Cobro entre sucursales: un supervisor financiero puede cobrar un préstamo de
-- otra sucursal (lineamiento del profesor, dic-2026).
--
-- Hasta ahora el trigger caja_pago() exigía que el cobro en efectivo entrara en
-- la caja que el cobrador tiene abierta EN LA SUCURSAL DEL PRÉSTAMO; quien cobraba
-- fuera de su sede recibía CAJA_NO_ABIERTA. Ahora el efectivo entra en la caja
-- abierta del cobrador, sea cual sea su sucursal: ahí está el dinero físico. Un
-- asesor tiene a lo sumo una caja abierta (índice cajas_asesor_una_abierta).
--
-- La contabilidad no cambia: saldo_caja() no suma los movimientos COBRO (solo
-- descuenta desembolsos y suma reposiciones) y fondo_sucursal() suma los pagos
-- confirmados de los préstamos de la propia sucursal, no de la caja que los
-- recibió. El reverso sigue usando la caja del movimiento COBRO original.

CREATE OR REPLACE FUNCTION public.caja_pago() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE v_caja uuid;
BEGIN
    IF NEW.medio <> 'EFECTIVO' THEN RETURN NEW; END IF;
    IF TG_OP = 'INSERT' AND NEW.estado = 'CONFIRMADO' THEN
        SELECT id INTO v_caja FROM public.cajas_asesor
          WHERE asesor_id = NEW.registra AND cerrada_en IS NULL FOR UPDATE;
        IF NOT FOUND THEN RAISE EXCEPTION 'CAJA_NO_ABIERTA' USING ERRCODE = 'P0001'; END IF;
        INSERT INTO public.movimientos_caja(caja_id, tipo, importe, prestamo_id, pago_id)
        VALUES (v_caja, 'COBRO', NEW.monto, NEW.prestamo_id, NEW.id);
    ELSIF TG_OP = 'UPDATE' AND OLD.estado = 'CONFIRMADO' AND NEW.estado = 'REVERSADO' THEN
        SELECT caja_id INTO v_caja FROM public.movimientos_caja WHERE tipo = 'COBRO' AND pago_id = NEW.id;
        IF NOT FOUND THEN RAISE EXCEPTION 'CAJA_COBRO_SIN_MOVIMIENTO' USING ERRCODE = 'P0001'; END IF;
        PERFORM 1 FROM public.cajas_asesor WHERE id = v_caja FOR UPDATE;
        INSERT INTO public.movimientos_caja(caja_id, tipo, importe, prestamo_id, pago_id)
        VALUES (v_caja, 'REVERSO_COBRO', NEW.monto, NEW.prestamo_id, NEW.id);
    END IF;
    RETURN NEW;
END $$;

REVOKE ALL ON FUNCTION public.caja_pago() FROM PUBLIC, anon, authenticated;
