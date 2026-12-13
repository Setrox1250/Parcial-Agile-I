-- El expediente extrajudicial se cierra al pagar el préstamo y el cliente queda libre.
\set ON_ERROR_STOP on
BEGIN;
DO $$
DECLARE
    v_actor uuid := gen_random_uuid(); v_sede uuid; v_cli uuid; v_res jsonb; v_pre uuid; v_cuota uuid;
    v_hoy date := (now() AT TIME ZONE 'America/Lima')::date; v_pago uuid; v_deuda numeric;
BEGIN
    UPDATE public.configuracion_originacion SET modo_demo = true WHERE id;
    INSERT INTO auth.users(id,email) VALUES (v_actor, v_actor||'@example.invalid');
    SELECT id INTO STRICT v_sede FROM public.sucursales WHERE codigo='TRU';
    INSERT INTO public.perfiles(auth_user_id,nombre_visible,rol,sucursal_id) VALUES (v_actor,'P','SUPERVISOR_FINANCIERO',v_sede);
    INSERT INTO public.prestatarios(tipo,estado) VALUES ('PERSONA_NATURAL','NUEVO') RETURNING id INTO v_cli;
    INSERT INTO public.personas_naturales(prestatario_id,dni,nombres,apellido_paterno,apellido_materno,fecha_nacimiento)
        VALUES (v_cli,'91889777','D','P','H','1990-01-01');
    v_res := public.originar_y_desembolsar(v_cli,100,1,v_sede,v_hoy-400,v_actor,gen_random_uuid()::text,
        jsonb_build_array(jsonb_build_object('numero',1,'vencimiento',v_hoy-370,'capital',100,'interes',2.21,'total',102.21)),NULL,'TRANSFERENCIA','OP-X');
    v_pre := (v_res->>'prestamo_id')::uuid;
    IF NOT EXISTS (SELECT 1 FROM public.expedientes_extrajudicial WHERE prestamo_id=v_pre AND estado='ABIERTO') THEN RAISE EXCEPTION 'E0 sin expediente'; END IF;
    IF (public.evaluar_elegibilidad(v_cli, 100)->>'elegible')::boolean THEN RAISE EXCEPTION 'E1 un cliente judicial debe estar bloqueado'; END IF;
    -- pago total (mora incluida) confirmado hoy
    SELECT id INTO STRICT v_cuota FROM public.cuotas WHERE prestamo_id=v_pre;
    v_deuda := 102.21 + public.mora_generada_cuota(v_cuota, v_hoy);
    INSERT INTO public.pagos(prestamo_id,monto,medio,referencia,estado,registrado_en,confirmado_en)
      VALUES (v_pre, v_deuda, 'TRANSFERENCIA', 'EX-'||gen_random_uuid(), 'CONFIRMADO', now(), now()) RETURNING id INTO v_pago;
    v_res := public.imputar_pago_confirmado(v_pago);
    IF NOT (v_res->>'ok')::boolean THEN RAISE EXCEPTION 'E2 imputación: %', v_res; END IF;
    IF NOT EXISTS (SELECT 1 FROM public.prestamos WHERE id=v_pre AND estado='PAGADO') THEN RAISE EXCEPTION 'E2 préstamo no quedó PAGADO'; END IF;
    IF NOT EXISTS (SELECT 1 FROM public.expedientes_extrajudicial WHERE prestamo_id=v_pre AND estado='CERRADO') THEN RAISE EXCEPTION 'E3 expediente no se cerró'; END IF;
    IF EXISTS (SELECT 1 FROM public.expedientes_extrajudicial WHERE prestamo_id=v_pre AND estado='ABIERTO') THEN RAISE EXCEPTION 'E3 sigue abierto'; END IF;
    IF NOT (public.evaluar_elegibilidad(v_cli, 100)->>'elegible')::boolean THEN RAISE EXCEPTION 'E4 el cliente sigue bloqueado: %', public.evaluar_elegibilidad(v_cli, 100); END IF;
    RAISE NOTICE 'OK expediente cierre';
END $$;
ROLLBACK;
