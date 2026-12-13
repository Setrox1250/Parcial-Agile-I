-- Propuesta para el MVP pendiente de ratificación: deuda RUC 20 de la empresa;
-- el representante que actúa se identifica por préstamo, no como codeudor.
-- Los registros históricos se conservan sin atribución inferida.
ALTER TABLE public.prestamos ADD COLUMN representante_persona_id uuid REFERENCES public.personas_naturales(prestatario_id) ON DELETE RESTRICT;
ALTER TABLE public.prestamos ADD COLUMN representante_evidencia jsonb;
ALTER TABLE public.prestamos ADD CONSTRAINT prestamo_representante_evidencia CHECK (
    (representante_persona_id IS NULL AND representante_evidencia IS NULL) OR
    (representante_persona_id IS NOT NULL AND representante_evidencia IS NOT NULL));

CREATE FUNCTION public.proteger_representante_prestamo() RETURNS trigger
LANGUAGE plpgsql SET search_path=public,pg_temp AS $$
BEGIN
    IF OLD.representante_persona_id IS NOT NULL AND
       (NEW.representante_persona_id IS DISTINCT FROM OLD.representante_persona_id OR NEW.representante_evidencia IS DISTINCT FROM OLD.representante_evidencia) THEN
        RAISE EXCEPTION 'La evidencia del representante del préstamo es inmutable';
    END IF;
    RETURN NEW;
END $$;
CREATE TRIGGER prestamo_representante_inmutable BEFORE UPDATE OF representante_persona_id,representante_evidencia ON public.prestamos
FOR EACH ROW EXECUTE FUNCTION public.proteger_representante_prestamo();
REVOKE ALL ON FUNCTION public.proteger_representante_prestamo() FROM PUBLIC,anon,authenticated;

CREATE FUNCTION public.representantes_para_prestamo(p_empresa uuid)
RETURNS TABLE(persona_id uuid,dni text,nombre text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=public,pg_temp AS $$
    SELECT pn.prestatario_id,pn.dni::text,concat_ws(' ',pn.nombres,pn.apellido_paterno,pn.apellido_materno)
    FROM public.representantes_empresa r
    JOIN public.personas_naturales pn ON pn.prestatario_id=r.persona_id
    JOIN public.empresas e ON e.prestatario_id=r.empresa_id
    WHERE r.empresa_id=p_empresa AND r.autorizacion_comprobada AND r.fuente IS NOT NULL
      AND r.comprobado_en IS NOT NULL AND length(trim(r.evidencia_referencia))>=5
      AND public.dni_revision_vigente(r.persona_id)
      AND (e.ruc::text NOT LIKE '10%' OR pn.dni::text=substring(e.ruc::text,3,8))
    ORDER BY pn.dni;
$$;

CREATE OR REPLACE FUNCTION public.reservar_cupo(p_prestatario_id uuid,p_monto numeric(12,2),p_plazo_meses integer,p_sucursal_id uuid,p_creado_por uuid DEFAULT NULL,p_idempotency_key text DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE v_result jsonb; v_tipo text; v_elegido uuid; v_cantidad integer; v_r public.representantes_empresa%ROWTYPE; v_persona public.personas_naturales%ROWTYPE; v_id uuid; v_solicitado text;
BEGIN
    PERFORM pg_advisory_xact_lock(hashtextextended('cupo:' || public.identidad_cupo(p_prestatario_id),0));
    -- Un reintento conserva el representante registrado en la operación original.
    IF p_idempotency_key IS NOT NULL AND EXISTS(SELECT 1 FROM public.prestamos WHERE idempotency_key=p_idempotency_key) THEN
        RETURN public.reservar_cupo_ficha(p_prestatario_id,p_monto,p_plazo_meses,p_sucursal_id,p_creado_por,p_idempotency_key);
    END IF;
    SELECT tipo INTO v_tipo FROM public.prestatarios WHERE id=p_prestatario_id;
    IF v_tipo='EMPRESA' THEN
        IF NOT COALESCE((public.evaluar_elegibilidad(p_prestatario_id,p_monto)->>'elegible')::boolean,false) THEN
            RETURN public.reservar_cupo_ficha(p_prestatario_id,p_monto,p_plazo_meses,p_sucursal_id,p_creado_por,p_idempotency_key);
        END IF;
        v_solicitado := NULLIF(current_setting('app.representante_prestamo',true),'');
        SELECT count(*) INTO v_cantidad FROM public.representantes_para_prestamo(p_prestatario_id);
        IF v_solicitado IS NULL AND v_cantidad=1 THEN
            SELECT persona_id INTO v_elegido FROM public.representantes_para_prestamo(p_prestatario_id);
        ELSIF v_solicitado IS NOT NULL THEN
            SELECT persona_id INTO v_elegido FROM public.representantes_para_prestamo(p_prestatario_id) WHERE persona_id::text=v_solicitado;
        END IF;
        IF v_elegido IS NULL THEN
            RETURN jsonb_build_object('ok',false,'idempotente',false,'prestamo_id',NULL,'motivo',CASE WHEN v_cantidad>1 AND v_solicitado IS NULL THEN 'REPRESENTANTE_SELECCION_REQUERIDA' ELSE 'REPRESENTANTE_NO_HABILITADO' END);
        END IF;
        SELECT * INTO v_r FROM public.representantes_empresa WHERE empresa_id=p_prestatario_id AND persona_id=v_elegido FOR SHARE;
        SELECT * INTO v_persona FROM public.personas_naturales WHERE prestatario_id=v_elegido;
        -- Volver a comprobar tras adquirir el bloqueo de la acreditación.
        IF NOT EXISTS(SELECT 1 FROM public.representantes_para_prestamo(p_prestatario_id) WHERE persona_id=v_elegido) THEN
            RETURN jsonb_build_object('ok',false,'idempotente',false,'prestamo_id',NULL,'motivo','REPRESENTANTE_NO_HABILITADO');
        END IF;
    END IF;
    v_result := public.reservar_cupo_ficha(p_prestatario_id,p_monto,p_plazo_meses,p_sucursal_id,p_creado_por,p_idempotency_key);
    IF v_tipo='EMPRESA' AND (v_result->>'ok')::boolean AND NOT (v_result->>'idempotente')::boolean THEN
        v_id := (v_result->>'prestamo_id')::uuid;
        UPDATE public.prestamos SET representante_persona_id=v_elegido, representante_evidencia=jsonb_build_object(
            'dni',v_persona.dni::text,'nombre',concat_ws(' ',v_persona.nombres,v_persona.apellido_paterno,v_persona.apellido_materno),
            'rol',v_r.rol,'fuente',v_r.fuente,'comprobado_en',v_r.comprobado_en,
            'comprobado_por',v_r.comprobado_por,'evidencia_referencia',v_r.evidencia_referencia)
        WHERE id=v_id;
    END IF;
    RETURN v_result;
END $$;

ALTER FUNCTION public.originar_prestamo(uuid,numeric,integer,uuid,date,uuid,text,jsonb) RENAME TO originar_prestamo_sin_seleccion;
REVOKE ALL ON FUNCTION public.originar_prestamo_sin_seleccion(uuid,numeric,integer,uuid,date,uuid,text,jsonb) FROM PUBLIC,anon,authenticated,service_role;
CREATE FUNCTION public.originar_prestamo(p_prestatario_id uuid,p_monto numeric(12,2),p_plazo_meses integer,p_sucursal_id uuid,p_fecha_originacion date,p_creado_por uuid DEFAULT NULL,p_idempotency_key text DEFAULT NULL,p_cuotas jsonb DEFAULT '[]'::jsonb,p_representante_id uuid DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE v_result jsonb; v_anterior text := current_setting('app.representante_prestamo',true);
BEGIN
    PERFORM set_config('app.representante_prestamo',COALESCE(p_representante_id::text,''),true);
    v_result := public.originar_prestamo_sin_seleccion(p_prestatario_id,p_monto,p_plazo_meses,p_sucursal_id,p_fecha_originacion,p_creado_por,p_idempotency_key,p_cuotas);
    PERFORM set_config('app.representante_prestamo',COALESCE(v_anterior,''),true);
    RETURN v_result;
END $$;
REVOKE ALL ON FUNCTION public.representantes_para_prestamo(uuid), public.originar_prestamo(uuid,numeric,integer,uuid,date,uuid,text,jsonb,uuid) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.representantes_para_prestamo(uuid), public.originar_prestamo(uuid,numeric,integer,uuid,date,uuid,text,jsonb,uuid) TO service_role;
