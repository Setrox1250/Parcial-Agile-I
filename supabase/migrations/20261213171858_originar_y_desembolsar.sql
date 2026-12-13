-- Una sola transacción para el alta, las cuotas, la entrega, la caja y la mora.
-- La reserva interna nunca queda visible si falla el desembolso.
CREATE FUNCTION public.originar_y_desembolsar(
    p_prestatario_id uuid, p_monto numeric, p_plazo_meses integer,
    p_sucursal_id uuid, p_fecha_originacion date, p_creado_por uuid,
    p_idempotency_key text, p_cuotas jsonb, p_representante_id uuid,
    p_metodo text, p_referencia text
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
    v_alta jsonb;
    v_entrega jsonb;
    v_prestamo uuid;
    v_desembolso uuid;
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM public.perfiles
        WHERE auth_user_id = p_creado_por AND activo
          AND (rol = 'ADMIN' OR (rol = 'SUPERVISOR_FINANCIERO' AND sucursal_id = p_sucursal_id))
    ) THEN
        RETURN jsonb_build_object('ok', false, 'motivo', 'SUCURSAL_INVALIDA');
    END IF;
    IF coalesce(length(trim(p_idempotency_key)),0) < 8 THEN
        RETURN jsonb_build_object('ok', false, 'motivo', 'CLAVE_INVALIDA');
    END IF;
    p_referencia := nullif(trim(p_referencia), '');
    IF p_metodo IS NULL OR p_metodo NOT IN ('EFECTIVO','TRANSFERENCIA')
       OR (p_metodo = 'TRANSFERENCIA') <> (p_referencia IS NOT NULL) THEN
        RETURN jsonb_build_object('ok', false, 'motivo', 'DESEMBOLSO_INVALIDO');
    END IF;

    v_alta := public.originar_prestamo(p_prestatario_id, p_monto, p_plazo_meses, p_sucursal_id,
        p_fecha_originacion, p_creado_por, p_idempotency_key, p_cuotas, p_representante_id);
    IF v_alta->>'ok' IS DISTINCT FROM 'true' THEN RETURN v_alta; END IF;
    v_prestamo := (v_alta->>'prestamo_id')::uuid;

    IF (v_alta->>'idempotente')::boolean THEN
        -- Una clave reutilizada no puede activar una reserva anterior ni exponer otro préstamo.
        SELECT d.id INTO v_desembolso FROM public.prestamos p
        JOIN public.desembolsos d ON d.prestamo_id = p.id
        WHERE p.id = v_prestamo AND p.creado_por = p_creado_por
          AND p.prestatario_id = p_prestatario_id AND p.sucursal_id = p_sucursal_id
          AND p.principal = p_monto AND p.plazo_meses = p_plazo_meses
          AND p.fecha_originacion = p_fecha_originacion
          AND p.representante_persona_id IS NOT DISTINCT FROM p_representante_id
          AND d.metodo = p_metodo AND d.referencia IS NOT DISTINCT FROM p_referencia;
        IF NOT FOUND THEN
            RETURN jsonb_build_object('ok', false, 'motivo', 'CLAVE_EN_USO');
        END IF;
    ELSE
        -- La clave de la originación y el UNIQUE por préstamo cubren los reintentos.
        v_entrega := public.confirmar_desembolso(v_prestamo, p_metodo, p_referencia, p_creado_por, NULL);
        IF v_entrega->>'ok' IS DISTINCT FROM 'true' THEN
            RAISE EXCEPTION 'DESEMBOLSO_FALLIDO';
        END IF;
        v_desembolso := (v_entrega->>'desembolso_id')::uuid;
    END IF;

    RETURN v_alta || jsonb_build_object('desembolso_id', v_desembolso);
END $$;

REVOKE ALL ON FUNCTION public.originar_y_desembolsar(uuid,numeric,integer,uuid,date,uuid,text,jsonb,uuid,text,text)
    FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.originar_y_desembolsar(uuid,numeric,integer,uuid,date,uuid,text,jsonb,uuid,text,text)
    TO service_role;
