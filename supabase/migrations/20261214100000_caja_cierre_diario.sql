-- Cierre diario de caja: nuevo día, nueva caja (una por asesor, tope S/ 50 000 al abrir).
--
-- * El asesor puede cerrar su caja; el cierre guarda el saldo final (arqueo).
-- * Una caja abierta en un día anterior (hora de Lima) se cierra sola: cada noche
--   por cron y, por si el cron falla, al abrir una caja nueva o al consultarla.
-- * No se cierra una caja con una reposición en camino (ENVIADA o PARCIAL): el
--   dinero enviado solo puede recibirse en la caja que lo solicitó.

ALTER TABLE public.cajas_asesor
    ADD COLUMN saldo_cierre numeric(12,2),
    ADD COLUMN cierre_automatico boolean NOT NULL DEFAULT false;

-- Cierra las cajas de días anteriores (todas, o solo las del asesor indicado).
-- Devuelve cuántas cerró. Las que tienen una reposición en camino se dejan abiertas.
CREATE FUNCTION public.cerrar_cajas_vencidas(p_asesor uuid DEFAULT NULL) RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
    v_hoy date := (now() AT TIME ZONE 'America/Lima')::date;
    v_caja record;
    v_cerradas integer := 0;
BEGIN
    FOR v_caja IN
        SELECT c.id FROM public.cajas_asesor c
        WHERE c.cerrada_en IS NULL
          AND (p_asesor IS NULL OR c.asesor_id = p_asesor)
          AND (c.abierta_en AT TIME ZONE 'America/Lima')::date < v_hoy
          AND NOT EXISTS (SELECT 1 FROM public.reposiciones_caja r
                          WHERE r.caja_id = c.id AND r.estado IN ('ENVIADA', 'PARCIAL'))
        ORDER BY c.abierta_en
        FOR UPDATE OF c SKIP LOCKED
    LOOP
        UPDATE public.cajas_asesor
           SET cerrada_en = clock_timestamp(), saldo_cierre = public.saldo_caja(v_caja.id),
               cierre_automatico = true
         WHERE id = v_caja.id;
        v_cerradas := v_cerradas + 1;
    END LOOP;
    RETURN v_cerradas;
END $$;

-- Cierre pedido por el asesor.
CREATE FUNCTION public.cerrar_caja_asesor(p_asesor_id uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
    v_caja uuid;
    v_saldo numeric;
BEGIN
    IF NOT EXISTS (SELECT 1 FROM public.perfiles
                   WHERE auth_user_id = p_asesor_id AND activo AND rol = 'SUPERVISOR_FINANCIERO') THEN
        RETURN jsonb_build_object('ok', false, 'motivo', 'ASESOR_NO_HABILITADO');
    END IF;
    SELECT id INTO v_caja FROM public.cajas_asesor
     WHERE asesor_id = p_asesor_id AND cerrada_en IS NULL FOR UPDATE;
    IF NOT FOUND THEN RETURN jsonb_build_object('ok', false, 'motivo', 'CAJA_NO_ABIERTA'); END IF;
    IF EXISTS (SELECT 1 FROM public.reposiciones_caja
               WHERE caja_id = v_caja AND estado IN ('ENVIADA', 'PARCIAL')) THEN
        RETURN jsonb_build_object('ok', false, 'motivo', 'REPOSICION_EN_CURSO');
    END IF;
    v_saldo := public.saldo_caja(v_caja);
    UPDATE public.cajas_asesor
       SET cerrada_en = clock_timestamp(), saldo_cierre = v_saldo, cierre_automatico = false
     WHERE id = v_caja;
    RETURN jsonb_build_object('ok', true, 'caja_id', v_caja, 'saldo_cierre', v_saldo);
END $$;

-- La apertura cierra primero la caja vencida del asesor. Si no se puede cerrar
-- (reposición en camino) lo dice, en lugar de un genérico "ya abierta".
CREATE OR REPLACE FUNCTION public.abrir_caja_asesor(p_asesor_id uuid, p_monto_inicial numeric)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp
AS $$
DECLARE
    v_perfil public.perfiles%ROWTYPE;
    v_id uuid;
    v_abierta timestamptz;
BEGIN
    IF p_monto_inicial IS NULL OR p_monto_inicial = 'NaN'::numeric
       OR p_monto_inicial < 0 OR p_monto_inicial > 50000
       OR p_monto_inicial <> round(p_monto_inicial, 2) THEN
        RETURN jsonb_build_object('ok', false, 'motivo', 'MONTO_INICIAL_INVALIDO');
    END IF;
    SELECT * INTO v_perfil FROM public.perfiles WHERE auth_user_id = p_asesor_id FOR UPDATE;
    IF NOT FOUND OR NOT v_perfil.activo OR v_perfil.rol <> 'SUPERVISOR_FINANCIERO'
       OR v_perfil.sucursal_id IS NULL THEN
        RETURN jsonb_build_object('ok', false, 'motivo', 'ASESOR_NO_HABILITADO');
    END IF;
    IF NOT EXISTS (SELECT 1 FROM public.sucursales WHERE id = v_perfil.sucursal_id AND estado = 'ACTIVA') THEN
        RETURN jsonb_build_object('ok', false, 'motivo', 'SUCURSAL_INACTIVA');
    END IF;
    PERFORM public.cerrar_cajas_vencidas(p_asesor_id);
    SELECT abierta_en INTO v_abierta FROM public.cajas_asesor
     WHERE asesor_id = p_asesor_id AND cerrada_en IS NULL;
    IF FOUND THEN
        RETURN jsonb_build_object('ok', false, 'motivo',
            CASE WHEN (v_abierta AT TIME ZONE 'America/Lima')::date < (now() AT TIME ZONE 'America/Lima')::date
                 THEN 'CAJA_ANTERIOR_PENDIENTE' ELSE 'CAJA_YA_ABIERTA' END);
    END IF;
    INSERT INTO public.cajas_asesor (asesor_id, sucursal_id, monto_inicial)
    VALUES (p_asesor_id, v_perfil.sucursal_id, p_monto_inicial) RETURNING id INTO v_id;
    RETURN jsonb_build_object('ok', true, 'caja_id', v_id);
END;
$$;

REVOKE ALL ON FUNCTION public.cerrar_cajas_vencidas(uuid), public.cerrar_caja_asesor(uuid)
    FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.cerrar_cajas_vencidas(uuid), public.cerrar_caja_asesor(uuid)
    TO service_role;

-- 00:10 de Lima (UTC-5, sin horario de verano) = 05:10 UTC.
SELECT cron.schedule(
    'cerrar-cajas-vencidas-lima',
    '10 5 * * *',
    $$SELECT public.cerrar_cajas_vencidas();$$
)
WHERE NOT EXISTS (SELECT 1 FROM cron.job WHERE jobname = 'cerrar-cajas-vencidas-lima');
