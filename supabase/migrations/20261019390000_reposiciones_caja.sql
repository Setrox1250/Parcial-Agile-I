CREATE TABLE public.reposiciones_caja (
    id uuid PRIMARY KEY,
    caja_id uuid NOT NULL REFERENCES public.cajas_asesor(id) ON DELETE RESTRICT,
    solicitada_por uuid NOT NULL REFERENCES auth.users(id) ON DELETE RESTRICT,
    solicitada_en timestamptz NOT NULL DEFAULT clock_timestamp(),
    estado text NOT NULL DEFAULT 'SOLICITADA' CHECK (estado IN ('SOLICITADA','ENVIADA','PARCIAL','COMPLETADA')),
    monto_enviado numeric(12,2), codigo_hermes text,
    enviado_por uuid REFERENCES auth.users(id) ON DELETE RESTRICT,
    enviado_en timestamptz,
    CHECK ((estado = 'SOLICITADA' AND monto_enviado IS NULL AND codigo_hermes IS NULL AND enviado_por IS NULL AND enviado_en IS NULL)
        OR (estado <> 'SOLICITADA' AND monto_enviado > 0 AND codigo_hermes ~ '^[0-9]{8}$' AND enviado_por IS NOT NULL AND enviado_en IS NOT NULL))
);
CREATE UNIQUE INDEX reposicion_una_pendiente ON public.reposiciones_caja(caja_id) WHERE estado <> 'COMPLETADA';
CREATE TABLE public.reposiciones_entregas (
    id uuid PRIMARY KEY,
    reposicion_id uuid NOT NULL REFERENCES public.reposiciones_caja(id) ON DELETE RESTRICT,
    monto numeric(12,2) NOT NULL CHECK (monto >= 0),
    precinto text NOT NULL CHECK (length(trim(precinto)) BETWEEN 1 AND 100),
    recibido_por uuid NOT NULL REFERENCES auth.users(id) ON DELETE RESTRICT,
    recibido_en timestamptz NOT NULL DEFAULT clock_timestamp()
);
ALTER TABLE public.reposiciones_caja ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.reposiciones_entregas ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.reposiciones_caja, public.reposiciones_entregas FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.saldo_caja(p_caja uuid) RETURNS numeric
LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path = public, pg_temp AS $$
 SELECT c.monto_inicial
    + COALESCE((SELECT SUM(CASE WHEN m.tipo = 'COBRO' THEN m.importe ELSE -m.importe END) FROM public.movimientos_caja m WHERE m.caja_id = c.id), 0)
    + COALESCE((SELECT SUM(e.monto) FROM public.reposiciones_entregas e JOIN public.reposiciones_caja r ON r.id = e.reposicion_id WHERE r.caja_id = c.id), 0)
 FROM public.cajas_asesor c WHERE c.id = p_caja;
$$;

CREATE FUNCTION public.solicitar_reposicion(p_actor uuid, p_clave uuid) RETURNS jsonb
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
    IF public.saldo_caja(v_caja) >= 50000 THEN RETURN jsonb_build_object('ok', false, 'motivo', 'CAJA_SIN_DIFERENCIA'); END IF;
    IF EXISTS (SELECT 1 FROM public.reposiciones_caja WHERE caja_id = v_caja AND estado <> 'COMPLETADA') THEN
        RETURN jsonb_build_object('ok', false, 'motivo', 'REPOSICION_PENDIENTE');
    END IF;
    INSERT INTO public.reposiciones_caja(id, caja_id, solicitada_por) VALUES(p_clave, v_caja, p_actor);
    RETURN jsonb_build_object('ok', true, 'id', p_clave, 'idempotente', false);
END $$;

CREATE FUNCTION public.enviar_reposicion(p_actor uuid, p_id uuid, p_monto numeric, p_codigo text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE v_r public.reposiciones_caja%ROWTYPE; v_saldo numeric;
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
    IF p_monto > greatest(0, 50000 - v_saldo) THEN RETURN jsonb_build_object('ok', false, 'motivo', 'MONTO_SUPERA_LIMITE', 'disponible', greatest(0, 50000 - v_saldo)); END IF;
    UPDATE public.reposiciones_caja SET estado = 'ENVIADA', monto_enviado = p_monto, codigo_hermes = p_codigo, enviado_por = p_actor, enviado_en = clock_timestamp() WHERE id = p_id;
    RETURN jsonb_build_object('ok', true, 'idempotente', false);
END $$;

CREATE FUNCTION public.recibir_reposicion(p_actor uuid, p_id uuid, p_entrega uuid, p_monto numeric, p_precinto text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE v_r public.reposiciones_caja%ROWTYPE; v_e public.reposiciones_entregas%ROWTYPE; v_total numeric;
BEGIN
    IF p_entrega IS NULL OR p_monto IS NULL OR p_monto = 'NaN'::numeric OR p_monto < 0 OR p_monto <> round(p_monto, 2) OR p_precinto IS NULL OR length(trim(p_precinto)) NOT BETWEEN 1 AND 100 THEN
        RETURN jsonb_build_object('ok', false, 'motivo', 'DATOS_INVALIDOS');
    END IF;
    SELECT * INTO v_r FROM public.reposiciones_caja WHERE id = p_id FOR UPDATE;
    IF NOT FOUND THEN RETURN jsonb_build_object('ok', false, 'motivo', 'REPOSICION_INEXISTENTE'); END IF;
    PERFORM 1 FROM public.cajas_asesor c JOIN public.perfiles p ON p.auth_user_id = c.asesor_id
        WHERE c.id = v_r.caja_id AND c.asesor_id = p_actor AND c.cerrada_en IS NULL AND p.activo AND p.rol = 'SUPERVISOR_FINANCIERO' AND p.sucursal_id = c.sucursal_id FOR UPDATE OF c;
    IF NOT FOUND THEN RETURN jsonb_build_object('ok', false, 'motivo', 'NO_AUTORIZADO'); END IF;
    SELECT * INTO v_e FROM public.reposiciones_entregas WHERE id = p_entrega;
    IF FOUND THEN
        IF v_e.reposicion_id = p_id AND v_e.monto = p_monto AND v_e.precinto = trim(p_precinto) AND v_e.recibido_por = p_actor THEN RETURN jsonb_build_object('ok', true, 'idempotente', true); END IF;
        RETURN jsonb_build_object('ok', false, 'motivo', 'CLAVE_EN_USO');
    END IF;
    IF v_r.estado NOT IN ('ENVIADA','PARCIAL') THEN RETURN jsonb_build_object('ok', false, 'motivo', 'ESTADO_INVALIDO'); END IF;
    SELECT COALESCE(sum(monto), 0) INTO v_total FROM public.reposiciones_entregas WHERE reposicion_id = p_id;
    IF v_total + p_monto > v_r.monto_enviado OR (v_r.estado = 'PARCIAL' AND p_monto = 0) THEN RETURN jsonb_build_object('ok', false, 'motivo', 'MONTO_INVALIDO'); END IF;
    INSERT INTO public.reposiciones_entregas(id, reposicion_id, monto, precinto, recibido_por) VALUES(p_entrega, p_id, p_monto, trim(p_precinto), p_actor);
    UPDATE public.reposiciones_caja SET estado = CASE WHEN v_total + p_monto = monto_enviado THEN 'COMPLETADA' ELSE 'PARCIAL' END WHERE id = p_id;
    RETURN jsonb_build_object('ok', true, 'idempotente', false, 'recibido', v_total + p_monto, 'faltante', v_r.monto_enviado - v_total - p_monto);
END $$;

REVOKE ALL ON FUNCTION public.solicitar_reposicion(uuid,uuid), public.enviar_reposicion(uuid,uuid,numeric,text), public.recibir_reposicion(uuid,uuid,uuid,numeric,text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.solicitar_reposicion(uuid,uuid), public.enviar_reposicion(uuid,uuid,numeric,text), public.recibir_reposicion(uuid,uuid,uuid,numeric,text) TO service_role;
