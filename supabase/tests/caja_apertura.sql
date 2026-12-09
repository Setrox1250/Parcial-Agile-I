\set ON_ERROR_STOP on
BEGIN;
DO $$
DECLARE
    v_actor uuid := gen_random_uuid();
    v_admin uuid := gen_random_uuid();
    v_sucursal uuid := (SELECT id FROM public.sucursales WHERE codigo = 'TRU');
    v_resultado jsonb;
BEGIN
    INSERT INTO auth.users (id, email) VALUES
        (v_actor, v_actor::text || '@example.invalid'),
        (v_admin, v_admin::text || '@example.invalid');
    INSERT INTO public.perfiles (auth_user_id, nombre_visible, rol, sucursal_id) VALUES
        (v_actor, 'Prueba asesor', 'SUPERVISOR_FINANCIERO', v_sucursal),
        (v_admin, 'Prueba admin', 'ADMIN', NULL);
    v_resultado := public.abrir_caja_asesor(v_actor, 50000.001);
    IF v_resultado->>'motivo' <> 'MONTO_INICIAL_INVALIDO' THEN RAISE EXCEPTION 'Monto inválido aceptado: %', v_resultado; END IF;
    v_resultado := public.abrir_caja_asesor(v_admin, 0);
    IF v_resultado->>'motivo' <> 'ASESOR_NO_HABILITADO' THEN RAISE EXCEPTION 'Rol inválido aceptado: %', v_resultado; END IF;
    v_resultado := public.abrir_caja_asesor(v_actor, 3000);
    IF NOT (v_resultado->>'ok')::boolean OR NOT EXISTS (
        SELECT 1 FROM public.cajas_asesor WHERE id = (v_resultado->>'caja_id')::uuid
          AND asesor_id = v_actor AND sucursal_id = v_sucursal AND monto_inicial = 3000
    ) THEN RAISE EXCEPTION 'Apertura falló: %', v_resultado; END IF;
    v_resultado := public.abrir_caja_asesor(v_actor, 1);
    IF v_resultado->>'motivo' <> 'CAJA_YA_ABIERTA' THEN RAISE EXCEPTION 'Duplicado aceptado: %', v_resultado; END IF;
    IF has_function_privilege('authenticated', 'public.abrir_caja_asesor(uuid,numeric)', 'EXECUTE') THEN
        RAISE EXCEPTION 'Cliente puede invocar RPC directamente';
    END IF;
    RAISE NOTICE 'OK: apertura, límites, sede, rol y caja única';
END $$;
ROLLBACK;
