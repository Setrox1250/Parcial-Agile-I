-- Un expediente extrajudicial cuyo préstamo queda PAGADO pasa a REVISIÓN: sigue
-- ABIERTO (y por tanto el cliente sigue bloqueado para un crédito nuevo) hasta que
-- un supervisor decida cerrarlo o mantenerlo abierto por tiempo indefinido.
-- RN-28: el hecho histórico no se borra; cada decisión queda con quién, cuándo y por qué.
--
-- «En revisión» se modela como un indicador y no como un estado nuevo, para no tocar
-- las funciones de elegibilidad que ya miran `estado = 'ABIERTO'`.
ALTER TABLE public.expedientes_extrajudicial
    ADD COLUMN en_revision boolean NOT NULL DEFAULT false,
    ADD COLUMN revision_desde timestamptz,
    ADD COLUMN decision_revision text CHECK (decision_revision IN ('CERRAR', 'MANTENER_ABIERTO')),
    ADD COLUMN motivo_revision text,
    ADD COLUMN revisado_por uuid REFERENCES auth.users(id) ON DELETE SET NULL,
    ADD COLUMN revisado_en timestamptz;

CREATE FUNCTION public.poner_expedientes_en_revision() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
    UPDATE public.expedientes_extrajudicial
       SET en_revision = true, revision_desde = now()
     WHERE prestamo_id = NEW.id AND estado = 'ABIERTO' AND NOT en_revision;
    RETURN NEW;
END $$;

REVOKE ALL ON FUNCTION public.poner_expedientes_en_revision() FROM PUBLIC, anon, authenticated, service_role;

CREATE TRIGGER prestamos_expedientes_a_revision
AFTER UPDATE OF estado ON public.prestamos
FOR EACH ROW WHEN (NEW.estado = 'PAGADO' AND OLD.estado IS DISTINCT FROM 'PAGADO')
EXECUTE FUNCTION public.poner_expedientes_en_revision();

-- Decisión del supervisor (de la sucursal del préstamo) o del administrador.
CREATE FUNCTION public.resolver_revision_expediente(
    p_actor uuid, p_expediente uuid, p_decision text, p_motivo text
) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
    v_exp public.expedientes_extrajudicial%ROWTYPE;
    v_sucursal uuid;
BEGIN
    IF p_decision NOT IN ('CERRAR', 'MANTENER_ABIERTO') OR p_motivo IS NULL OR length(trim(p_motivo)) < 5 THEN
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
    IF v_exp.decision_revision = p_decision AND NOT v_exp.en_revision THEN
        RETURN jsonb_build_object('ok', true, 'idempotente', true);
    END IF;
    IF v_exp.estado <> 'ABIERTO' OR NOT v_exp.en_revision THEN
        RETURN jsonb_build_object('ok', false, 'motivo', 'ESTADO_INVALIDO');
    END IF;
    UPDATE public.expedientes_extrajudicial
       SET en_revision = false,
           estado = CASE WHEN p_decision = 'CERRAR' THEN 'CERRADO' ELSE estado END,
           decision_revision = p_decision, motivo_revision = trim(p_motivo),
           revisado_por = p_actor, revisado_en = now()
     WHERE id = p_expediente;
    RETURN jsonb_build_object('ok', true, 'idempotente', false,
        'estado', CASE WHEN p_decision = 'CERRAR' THEN 'CERRADO' ELSE 'ABIERTO' END);
END $$;

REVOKE ALL ON FUNCTION public.resolver_revision_expediente(uuid, uuid, text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.resolver_revision_expediente(uuid, uuid, text, text) TO service_role;
