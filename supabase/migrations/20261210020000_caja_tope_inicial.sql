-- El monto con el que se abre la caja es su tope.
--
-- Los cobros en efectivo se siguen registrando (para el historial y el arqueo),
-- pero no aumentan el dinero disponible para desembolsar. Solo una reposición
-- lo recupera, y nunca por encima del monto inicial.

CREATE OR REPLACE FUNCTION public.saldo_caja(p_caja uuid) RETURNS numeric
LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path = public, pg_temp AS $$
 SELECT c.monto_inicial
    - COALESCE((SELECT SUM(m.importe) FROM public.movimientos_caja m WHERE m.caja_id = c.id AND m.tipo = 'DESEMBOLSO'), 0)
    + COALESCE((SELECT SUM(e.monto) FROM public.reposiciones_entregas e JOIN public.reposiciones_caja r ON r.id = e.reposicion_id WHERE r.caja_id = c.id), 0)
 FROM public.cajas_asesor c WHERE c.id = p_caja;
$$;

CREATE OR REPLACE FUNCTION public.caja_pago() RETURNS trigger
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
        INSERT INTO public.movimientos_caja(caja_id, tipo, importe, prestamo_id, pago_id)
        VALUES (v_caja, 'REVERSO_COBRO', NEW.monto, NEW.prestamo_id, NEW.id);
    END IF;
    RETURN NEW;
END $$;

CREATE OR REPLACE FUNCTION public.solicitar_reposicion(p_actor uuid, p_clave uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE v_caja uuid; v_existente public.reposiciones_caja%ROWTYPE;
BEGIN
    IF p_clave IS NULL THEN RETURN jsonb_build_object('ok', false, 'motivo', 'CLAVE_REQUERIDA'); END IF;
    SELECT id INTO v_caja FROM public.cajas_asesor WHERE asesor_id = p_actor AND cerrada_en IS NULL FOR UPDATE;
    IF NOT FOUND THEN RETURN jsonb_build_object('ok', false, 'motivo', 'CAJA_NO_ABIERTA'); END IF;
    SELECT * INTO v_existente FROM public.reposiciones_caja WHERE id = p_clave;
    IF FOUND THEN
        IF v_existente.caja_id <> v_caja THEN RETURN jsonb_build_object('ok', false, 'motivo', 'CLAVE_EN_USO'); END IF;
        RETURN jsonb_build_object('ok', true, 'id', v_existente.id, 'idempotente', true);
    END IF;
    IF public.saldo_caja(v_caja) >= (SELECT monto_inicial FROM public.cajas_asesor WHERE id = v_caja) THEN RETURN jsonb_build_object('ok', false, 'motivo', 'CAJA_SIN_DIFERENCIA'); END IF;
    IF EXISTS (SELECT 1 FROM public.reposiciones_caja WHERE caja_id = v_caja AND estado <> 'COMPLETADA') THEN
        RETURN jsonb_build_object('ok', false, 'motivo', 'REPOSICION_PENDIENTE');
    END IF;
    INSERT INTO public.reposiciones_caja(id, caja_id, solicitada_por) VALUES(p_clave, v_caja, p_actor);
    RETURN jsonb_build_object('ok', true, 'id', p_clave, 'idempotente', false);
END $$;

CREATE OR REPLACE FUNCTION public.enviar_reposicion(p_actor uuid, p_id uuid, p_monto numeric, p_codigo text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE v_r public.reposiciones_caja%ROWTYPE; v_saldo numeric; v_tope numeric;
BEGIN
    IF NOT EXISTS (SELECT 1 FROM public.perfiles WHERE auth_user_id = p_actor AND activo AND rol = 'ADMIN') THEN RETURN jsonb_build_object('ok', false, 'motivo', 'NO_AUTORIZADO'); END IF;
    IF p_monto IS NULL OR p_monto = 'NaN'::numeric OR p_monto <= 0 OR p_monto <> round(p_monto, 2) OR p_codigo !~ '^[0-9]{8}$' OR p_codigo IS NULL THEN
        RETURN jsonb_build_object('ok', false, 'motivo', 'DATOS_INVALIDOS');
    END IF;
    SELECT * INTO v_r FROM public.reposiciones_caja WHERE id = p_id FOR UPDATE;
    IF NOT FOUND THEN RETURN jsonb_build_object('ok', false, 'motivo', 'REPOSICION_INEXISTENTE'); END IF;
    IF v_r.estado <> 'SOLICITADA' THEN
        IF v_r.monto_enviado = p_monto AND v_r.codigo_hermes = p_codigo THEN RETURN jsonb_build_object('ok', true, 'idempotente', true); END IF;
        RETURN jsonb_build_object('ok', false, 'motivo', 'ESTADO_INVALIDO');
    END IF;
    PERFORM 1 FROM public.cajas_asesor WHERE id = v_r.caja_id AND cerrada_en IS NULL FOR UPDATE;
    IF NOT FOUND THEN RETURN jsonb_build_object('ok', false, 'motivo', 'CAJA_NO_ABIERTA'); END IF;
    v_saldo := public.saldo_caja(v_r.caja_id);
    SELECT monto_inicial INTO v_tope FROM public.cajas_asesor WHERE id = v_r.caja_id;
    IF p_monto > greatest(0, v_tope - v_saldo) THEN RETURN jsonb_build_object('ok', false, 'motivo', 'MONTO_SUPERA_LIMITE', 'disponible', greatest(0, v_tope - v_saldo)); END IF;
    UPDATE public.reposiciones_caja SET estado = 'ENVIADA', monto_enviado = p_monto, codigo_hermes = p_codigo, enviado_por = p_actor, enviado_en = clock_timestamp() WHERE id = p_id;
    RETURN jsonb_build_object('ok', true, 'idempotente', false);
END $$;
