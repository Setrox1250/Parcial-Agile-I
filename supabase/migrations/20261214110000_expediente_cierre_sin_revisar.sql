-- Un expediente extrajudicial se cierra cuando su préstamo queda PAGADO y se marca
-- como «cerrado sin revisar», para que un supervisor pueda identificar los cierres
-- recientes y decidir: confirmar el cierre, o reabrirlo y mantenerlo abierto por
-- tiempo indefinido (el cliente vuelve a quedar bloqueado para un crédito nuevo).
-- RN-28: el hecho histórico no se borra; cada decisión queda con quién, cuándo y por qué.
ALTER TABLE public.expedientes_extrajudicial
    ADD COLUMN cierre_sin_revisar boolean NOT NULL DEFAULT false,
    ADD COLUMN cerrado_en timestamptz,
    ADD COLUMN decision_revision text CHECK (decision_revision IN ('CONFIRMAR_CIERRE', 'REABRIR')),
    ADD COLUMN motivo_revision text,
    ADD COLUMN revisado_por uuid REFERENCES auth.users(id) ON DELETE SET NULL,
    ADD COLUMN revisado_en timestamptz;

CREATE FUNCTION public.cerrar_expedientes_prestamo_pagado() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
    UPDATE public.expedientes_extrajudicial
       SET estado = 'CERRADO', cierre_sin_revisar = true, cerrado_en = now()
     WHERE prestamo_id = NEW.id AND estado = 'ABIERTO';
    RETURN NEW;
END $$;

REVOKE ALL ON FUNCTION public.cerrar_expedientes_prestamo_pagado() FROM PUBLIC, anon, authenticated, service_role;

CREATE TRIGGER prestamos_cerrar_expedientes
AFTER UPDATE OF estado ON public.prestamos
FOR EACH ROW WHEN (NEW.estado = 'PAGADO' AND OLD.estado IS DISTINCT FROM 'PAGADO')
EXECUTE FUNCTION public.cerrar_expedientes_prestamo_pagado();

-- Revisión por el supervisor de la sucursal del préstamo o por un administrador.
CREATE FUNCTION public.resolver_revision_expediente(
    p_actor uuid, p_expediente uuid, p_decision text, p_motivo text
) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
    v_exp public.expedientes_extrajudicial%ROWTYPE;
    v_sucursal uuid;
BEGIN
    IF p_decision NOT IN ('CONFIRMAR_CIERRE', 'REABRIR') OR p_motivo IS NULL OR length(trim(p_motivo)) < 5 THEN
        RETURN jsonb_build_object('ok', false, 'motivo', 'DATOS_INVALIDOS');
    END IF;
    SELECT * INTO v_exp FROM public.expedientes_extrajudicial WHERE id = p_expediente FOR UPDATE;
    IF NOT FOUND THEN RETURN jsonb_build_object('ok', false, 'motivo', 'EXPEDIENTE_INEXISTENTE'); END IF;
    SELECT sucursal_id INTO v_sucursal FROM public.prestamos WHERE id = v_exp.prestamo_id;
    IF NOT EXISTS (
        SELECT 1 FROM public.perfiles
        WHERE auth_user_id = p_actor AND activo
          AND (rol = 'ADMIN' OR (rol = 'SUPERVISOR_FINANCIERO' AND sucursal_id = v_sucursal))
    ) THEN RETURN jsonb_build_object('ok', false, 'motivo', 'NO_AUTORIZADO'); END IF;
    IF v_exp.decision_revision = p_decision AND NOT v_exp.cierre_sin_revisar THEN
        RETURN jsonb_build_object('ok', true, 'idempotente', true);
    END IF;
    IF v_exp.estado <> 'CERRADO' OR NOT v_exp.cierre_sin_revisar THEN
        RETURN jsonb_build_object('ok', false, 'motivo', 'ESTADO_INVALIDO');
    END IF;
    UPDATE public.expedientes_extrajudicial
       SET cierre_sin_revisar = false,
           estado = CASE WHEN p_decision = 'REABRIR' THEN 'ABIERTO' ELSE estado END,
           decision_revision = p_decision, motivo_revision = trim(p_motivo),
           revisado_por = p_actor, revisado_en = now()
     WHERE id = p_expediente;
    RETURN jsonb_build_object('ok', true, 'idempotente', false,
        'estado', CASE WHEN p_decision = 'REABRIR' THEN 'ABIERTO' ELSE 'CERRADO' END);
END $$;

REVOKE ALL ON FUNCTION public.resolver_revision_expediente(uuid, uuid, text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.resolver_revision_expediente(uuid, uuid, text, text) TO service_role;
