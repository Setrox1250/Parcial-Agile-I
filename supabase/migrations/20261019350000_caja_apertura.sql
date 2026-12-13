-- Base de caja por asesor. Las operaciones de efectivo y la reposición aún
-- deben integrarse transaccionalmente antes de exponer un saldo operativo.
CREATE TABLE public.cajas_asesor (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    asesor_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE RESTRICT,
    sucursal_id uuid NOT NULL REFERENCES public.sucursales(id) ON DELETE RESTRICT,
    monto_inicial numeric(12,2) NOT NULL CHECK (monto_inicial >= 0 AND monto_inicial <= 50000),
    abierta_en timestamptz NOT NULL DEFAULT now(),
    cerrada_en timestamptz,
    CHECK (cerrada_en IS NULL OR cerrada_en >= abierta_en)
);

-- Un asesor no puede abrir dos cajas simultáneas, ni siquiera en sedes distintas.
CREATE UNIQUE INDEX cajas_asesor_una_abierta ON public.cajas_asesor (asesor_id)
    WHERE cerrada_en IS NULL;

ALTER TABLE public.cajas_asesor ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.cajas_asesor FROM PUBLIC, anon, authenticated;

CREATE FUNCTION public.abrir_caja_asesor(p_asesor_id uuid, p_monto_inicial numeric)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp
AS $$
DECLARE
    v_perfil public.perfiles%ROWTYPE;
    v_id uuid;
BEGIN
    IF p_monto_inicial IS NULL OR p_monto_inicial = 'NaN'::numeric
       OR p_monto_inicial < 0 OR p_monto_inicial > 50000
       OR p_monto_inicial <> round(p_monto_inicial, 2) THEN
        RETURN jsonb_build_object('ok', false, 'motivo', 'MONTO_INICIAL_INVALIDO');
    END IF;
    -- El perfil determina sucursal y rol; el cliente no puede seleccionar sede.
    SELECT * INTO v_perfil FROM public.perfiles WHERE auth_user_id = p_asesor_id FOR UPDATE;
    IF NOT FOUND OR NOT v_perfil.activo OR v_perfil.rol <> 'SUPERVISOR_FINANCIERO'
       OR v_perfil.sucursal_id IS NULL THEN
        RETURN jsonb_build_object('ok', false, 'motivo', 'ASESOR_NO_HABILITADO');
    END IF;
    IF NOT EXISTS (SELECT 1 FROM public.sucursales WHERE id = v_perfil.sucursal_id AND estado = 'ACTIVA') THEN
        RETURN jsonb_build_object('ok', false, 'motivo', 'SUCURSAL_INACTIVA');
    END IF;
    IF EXISTS (SELECT 1 FROM public.cajas_asesor WHERE asesor_id = p_asesor_id AND cerrada_en IS NULL) THEN
        RETURN jsonb_build_object('ok', false, 'motivo', 'CAJA_YA_ABIERTA');
    END IF;
    INSERT INTO public.cajas_asesor (asesor_id, sucursal_id, monto_inicial)
    VALUES (p_asesor_id, v_perfil.sucursal_id, p_monto_inicial) RETURNING id INTO v_id;
    RETURN jsonb_build_object('ok', true, 'caja_id', v_id);
END;
$$;

REVOKE ALL ON FUNCTION public.abrir_caja_asesor(uuid, numeric) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.abrir_caja_asesor(uuid, numeric) TO service_role;
