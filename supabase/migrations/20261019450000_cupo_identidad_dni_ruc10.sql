-- DNI y RUC 10 mantienen sus fichas y auditoría, pero comparten riesgo.
-- RUC 20 y demás prefijos siguen siendo identidades independientes.
CREATE FUNCTION public.identidad_cupo(p_id uuid) RETURNS text
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
    SELECT COALESCE(
        (SELECT 'DNI:' || dni::text FROM public.personas_naturales WHERE prestatario_id = p_id),
        (SELECT CASE WHEN ruc::text ~ '^10[0-9]{9}$' THEN 'DNI:' || substring(ruc::text,3,8)
                     ELSE 'FICHA:' || p_id::text END
           FROM public.empresas WHERE prestatario_id = p_id),
        'FICHA:' || p_id::text);
$$;

CREATE FUNCTION public.fichas_cupo(p_id uuid) RETURNS TABLE(id uuid)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
    SELECT p_id WHERE EXISTS (SELECT 1 FROM public.prestatarios WHERE prestatarios.id = p_id)
    UNION
    SELECT pn.prestatario_id FROM public.personas_naturales pn
      WHERE 'DNI:' || pn.dni::text = public.identidad_cupo(p_id)
    UNION
    SELECT e.prestatario_id FROM public.empresas e
      WHERE e.ruc::text ~ '^10[0-9]{9}$'
        AND 'DNI:' || substring(e.ruc::text,3,8) = public.identidad_cupo(p_id);
$$;

CREATE OR REPLACE FUNCTION public.calcular_exposicion(p_prestatario_id uuid)
RETURNS numeric(12,2) LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
    SELECT COALESCE(sum(p.capital_insoluto) FILTER (WHERE p.estado='ACTIVO'),0)
         + COALESCE(sum(p.reserva_capital) FILTER (WHERE p.estado='PENDIENTE_DESEMBOLSO'),0)
    FROM public.prestamos p WHERE p.prestatario_id IN (SELECT id FROM public.fichas_cupo(p_prestatario_id));
$$;

-- El bloqueo también cubre el alta de la otra ficha, antes de que sea visible.
CREATE FUNCTION public.bloquear_documento_cupo() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE v_clave text;
BEGIN
    IF TG_OP = 'UPDATE' THEN
        IF TG_TABLE_NAME = 'personas_naturales' THEN
            IF NEW.dni IS DISTINCT FROM OLD.dni THEN
                RAISE EXCEPTION 'El DNI de una ficha existente no se puede cambiar';
            END IF;
        ELSE
            IF NEW.ruc IS DISTINCT FROM OLD.ruc THEN
                RAISE EXCEPTION 'El RUC de una ficha existente no se puede cambiar';
            END IF;
        END IF;
        RETURN NEW;
    END IF;
    IF TG_TABLE_NAME = 'personas_naturales' THEN v_clave := 'DNI:' || NEW.dni::text;
    ELSIF NEW.ruc::text ~ '^10[0-9]{9}$' THEN v_clave := 'DNI:' || substring(NEW.ruc::text,3,8);
    ELSE RETURN NEW; END IF;
    PERFORM pg_advisory_xact_lock(hashtextextended('cupo:' || v_clave,0));
    RETURN NEW;
END $$;
CREATE TRIGGER cupo_documento_persona BEFORE INSERT OR UPDATE OF dni ON public.personas_naturales
FOR EACH ROW EXECUTE FUNCTION public.bloquear_documento_cupo();
CREATE TRIGGER cupo_documento_empresa BEFORE INSERT OR UPDATE OF ruc ON public.empresas
FOR EACH ROW EXECUTE FUNCTION public.bloquear_documento_cupo();

ALTER FUNCTION public.evaluar_elegibilidad(uuid,numeric) RENAME TO evaluar_elegibilidad_ficha;
REVOKE ALL ON FUNCTION public.evaluar_elegibilidad_ficha(uuid,numeric) FROM PUBLIC, anon, authenticated, service_role;
CREATE FUNCTION public.evaluar_elegibilidad(p_prestatario_id uuid, p_monto numeric(12,2) DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE v_result jsonb; v_bloqueos jsonb; v_otro uuid; v_otra jsonb; v_codigo text; v_historial boolean;
BEGIN
    v_result := public.evaluar_elegibilidad_ficha(p_prestatario_id,p_monto);
    IF NOT COALESCE((v_result->>'existe')::boolean,false) THEN RETURN v_result; END IF;
    v_bloqueos := v_result->'bloqueos';
    -- En RUC 10 la persona acreditada debe ser el titular del DNI embebido.
    IF EXISTS (SELECT 1 FROM public.empresas e WHERE e.prestatario_id=p_prestatario_id AND e.ruc::text ~ '^10[0-9]{9}$'
        AND NOT EXISTS (SELECT 1 FROM public.representantes_empresa r
            JOIN public.personas_naturales pn ON pn.prestatario_id=r.persona_id
            WHERE r.empresa_id=e.prestatario_id AND pn.dni::text=substring(e.ruc::text,3,8)
              AND r.autorizacion_comprobada AND r.fuente IS NOT NULL AND r.comprobado_en IS NOT NULL
              AND length(trim(r.evidencia_referencia)) >= 5 AND public.dni_revision_vigente(r.persona_id)))
       AND NOT v_bloqueos ? 'BLOQUEADO_TITULAR_RUC10' THEN
        v_bloqueos := v_bloqueos || jsonb_build_array('BLOQUEADO_TITULAR_RUC10');
    END IF;
    FOR v_otro IN SELECT id FROM public.fichas_cupo(p_prestatario_id) WHERE id <> p_prestatario_id LOOP
        v_otra := public.evaluar_elegibilidad_ficha(v_otro,NULL);
        FOR v_codigo IN SELECT jsonb_array_elements_text(v_otra->'bloqueos') LOOP
            IF v_codigo IN ('BLOQUEADO_INCIDENCIA_IDENTIDAD','BLOQUEADO_AUDITADO','MOROSO','EXTRAJUDICIAL') AND NOT v_bloqueos ? v_codigo THEN
                v_bloqueos := v_bloqueos || jsonb_build_array(v_codigo);
            END IF;
        END LOOP;
    END LOOP;
    SELECT EXISTS (SELECT 1 FROM public.prestamos p WHERE p.prestatario_id IN
        (SELECT id FROM public.fichas_cupo(p_prestatario_id)) AND p.estado <> 'ANULADO_SIN_DESEMBOLSO') INTO v_historial;
    v_result := jsonb_set(v_result,'{clasificacion}',to_jsonb(CASE WHEN v_historial THEN 'REGULAR' ELSE 'NUEVO' END::text));
    v_result := jsonb_set(v_result,'{bloqueos}',v_bloqueos);
    IF jsonb_array_length(v_bloqueos)>0 THEN
        v_result := jsonb_set(jsonb_set(v_result,'{elegible}','false'),'{motivo}',v_bloqueos->0);
    END IF;
    RETURN v_result;
END $$;

ALTER FUNCTION public.reservar_cupo(uuid,numeric,integer,uuid,uuid,text) RENAME TO reservar_cupo_ficha;
REVOKE ALL ON FUNCTION public.reservar_cupo_ficha(uuid,numeric,integer,uuid,uuid,text) FROM PUBLIC, anon, authenticated, service_role;
CREATE FUNCTION public.reservar_cupo(p_prestatario_id uuid,p_monto numeric(12,2),p_plazo_meses integer,p_sucursal_id uuid,p_creado_por uuid DEFAULT NULL,p_idempotency_key text DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
    PERFORM pg_advisory_xact_lock(hashtextextended('cupo:' || public.identidad_cupo(p_prestatario_id),0));
    RETURN public.reservar_cupo_ficha(p_prestatario_id,p_monto,p_plazo_meses,p_sucursal_id,p_creado_por,p_idempotency_key);
END $$;
REVOKE ALL ON FUNCTION public.identidad_cupo(uuid), public.fichas_cupo(uuid), public.bloquear_documento_cupo() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.evaluar_elegibilidad(uuid,numeric), public.reservar_cupo(uuid,numeric,integer,uuid,uuid,text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.evaluar_elegibilidad(uuid,numeric), public.reservar_cupo(uuid,numeric,integer,uuid,uuid,text), public.fichas_cupo(uuid) TO service_role;
