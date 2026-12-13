-- Expediente extrajudicial: al pagar el préstamo queda en revisión (sigue bloqueando)
-- hasta que un supervisor decide cerrarlo o mantenerlo abierto.
\set ON_ERROR_STOP on
BEGIN;
CREATE FUNCTION pg_temp.judicial_pagado(p_dni text, p_actor uuid, p_sede uuid, OUT cli uuid, OUT pre uuid, OUT exp uuid)
LANGUAGE plpgsql AS $$
DECLARE v_hoy date := (now() AT TIME ZONE 'America/Lima')::date; v_res jsonb; v_cuota uuid; v_pago uuid;
BEGIN
    INSERT INTO public.prestatarios(tipo,estado) VALUES ('PERSONA_NATURAL','NUEVO') RETURNING id INTO cli;
    INSERT INTO public.personas_naturales(prestatario_id,dni,nombres,apellido_paterno,apellido_materno,fecha_nacimiento)
        VALUES (cli,p_dni,'D','P','H','1990-01-01');
    v_res := public.originar_y_desembolsar(cli,100,1,p_sede,v_hoy-400,p_actor,gen_random_uuid()::text,
        jsonb_build_array(jsonb_build_object('numero',1,'vencimiento',v_hoy-370,'capital',100,'interes',2.21,'total',102.21)),NULL,'TRANSFERENCIA','OP-X');
    pre := (v_res->>'prestamo_id')::uuid;
    SELECT id INTO STRICT exp FROM public.expedientes_extrajudicial WHERE prestamo_id = pre AND estado = 'ABIERTO';
    IF EXISTS (SELECT 1 FROM public.expedientes_extrajudicial WHERE id = exp AND en_revision) THEN RAISE EXCEPTION 'Con deuda no debe estar en revisión'; END IF;
    SELECT id INTO STRICT v_cuota FROM public.cuotas WHERE prestamo_id = pre;
    INSERT INTO public.pagos(prestamo_id,monto,medio,referencia,estado,registrado_en,confirmado_en)
      VALUES (pre, 102.21 + public.mora_generada_cuota(v_cuota, v_hoy), 'TRANSFERENCIA', 'EX-'||gen_random_uuid(), 'CONFIRMADO', now(), now()) RETURNING id INTO v_pago;
    v_res := public.imputar_pago_confirmado(v_pago);
    IF NOT (v_res->>'ok')::boolean THEN RAISE EXCEPTION 'imputación: %', v_res; END IF;
END $$;

DO $$
DECLARE
    v_actor uuid := gen_random_uuid(); v_otro uuid := gen_random_uuid(); v_admin uuid := gen_random_uuid();
    v_tru uuid; v_piu uuid; a record; b record; v_res jsonb;
BEGIN
    UPDATE public.configuracion_originacion SET modo_demo = true WHERE id;
    SELECT id INTO STRICT v_tru FROM public.sucursales WHERE codigo='TRU';
    SELECT id INTO STRICT v_piu FROM public.sucursales WHERE codigo='PIU';
    INSERT INTO auth.users(id,email) VALUES (v_actor, v_actor||'@example.invalid'), (v_otro, v_otro||'@example.invalid'), (v_admin, v_admin||'@example.invalid');
    INSERT INTO public.perfiles(auth_user_id,nombre_visible,rol,sucursal_id) VALUES
        (v_actor,'Sup TRU','SUPERVISOR_FINANCIERO',v_tru), (v_otro,'Sup PIU','SUPERVISOR_FINANCIERO',v_piu), (v_admin,'Admin','ADMIN',NULL);

    SELECT * INTO a FROM pg_temp.judicial_pagado('91889777', v_actor, v_tru);
    -- E1 pagado: el expediente sigue abierto, ahora en revisión, y el cliente sigue bloqueado
    IF NOT EXISTS (SELECT 1 FROM public.prestamos WHERE id=a.pre AND estado='PAGADO') THEN RAISE EXCEPTION 'E1 préstamo no PAGADO'; END IF;
    IF NOT EXISTS (SELECT 1 FROM public.expedientes_extrajudicial WHERE id=a.exp AND estado='ABIERTO' AND en_revision AND revision_desde IS NOT NULL)
        THEN RAISE EXCEPTION 'E1 expediente no quedó en revisión'; END IF;
    IF (public.evaluar_elegibilidad(a.cli, 100)->>'elegible')::boolean THEN RAISE EXCEPTION 'E1 en revisión debe seguir bloqueando'; END IF;

    -- E2 validaciones y permisos
    IF public.resolver_revision_expediente(v_actor, a.exp, 'CERRAR', 'ok')->>'motivo' IS DISTINCT FROM 'DATOS_INVALIDOS' THEN RAISE EXCEPTION 'E2 motivo corto'; END IF;
    IF public.resolver_revision_expediente(v_actor, a.exp, 'OTRA', 'motivo válido')->>'motivo' IS DISTINCT FROM 'DATOS_INVALIDOS' THEN RAISE EXCEPTION 'E2 decisión inválida'; END IF;
    IF public.resolver_revision_expediente(v_otro, a.exp, 'CERRAR', 'motivo válido')->>'motivo' IS DISTINCT FROM 'NO_AUTORIZADO' THEN RAISE EXCEPTION 'E2 supervisor de otra sucursal'; END IF;
    IF public.resolver_revision_expediente(gen_random_uuid(), a.exp, 'CERRAR', 'motivo válido')->>'motivo' IS DISTINCT FROM 'NO_AUTORIZADO' THEN RAISE EXCEPTION 'E2 desconocido'; END IF;
    IF public.resolver_revision_expediente(v_actor, gen_random_uuid(), 'CERRAR', 'motivo válido')->>'motivo' IS DISTINCT FROM 'EXPEDIENTE_INEXISTENTE' THEN RAISE EXCEPTION 'E2 inexistente'; END IF;
    IF has_function_privilege('authenticated','public.resolver_revision_expediente(uuid,uuid,text,text)','EXECUTE') THEN RAISE EXCEPTION 'E2 permisos'; END IF;

    -- E3 mantener abierto: sale de revisión, queda ABIERTO (bloquea) con su traza; no se repite
    v_res := public.resolver_revision_expediente(v_actor, a.exp, 'MANTENER_ABIERTO', 'Se mantiene por antecedentes');
    IF NOT (v_res->>'ok')::boolean THEN RAISE EXCEPTION 'E3 %', v_res; END IF;
    IF NOT EXISTS (SELECT 1 FROM public.expedientes_extrajudicial WHERE id=a.exp AND estado='ABIERTO' AND NOT en_revision
        AND decision_revision='MANTENER_ABIERTO' AND revisado_por=v_actor AND revisado_en IS NOT NULL AND motivo_revision='Se mantiene por antecedentes')
        THEN RAISE EXCEPTION 'E3 estado tras mantener'; END IF;
    IF (public.evaluar_elegibilidad(a.cli, 100)->>'elegible')::boolean THEN RAISE EXCEPTION 'E3 mantenido abierto debe bloquear'; END IF;
    IF NOT (public.resolver_revision_expediente(v_actor, a.exp, 'MANTENER_ABIERTO', 'Se mantiene por antecedentes')->>'idempotente')::boolean THEN RAISE EXCEPTION 'E3 reintento'; END IF;
    IF public.resolver_revision_expediente(v_actor, a.exp, 'CERRAR', 'cambio de criterio')->>'motivo' IS DISTINCT FROM 'ESTADO_INVALIDO' THEN RAISE EXCEPTION 'E3 ya resuelto'; END IF;

    -- E4 cerrar (por el administrador): CERRADO, el cliente queda libre
    SELECT * INTO b FROM pg_temp.judicial_pagado('91889778', v_actor, v_tru);
    v_res := public.resolver_revision_expediente(v_admin, b.exp, 'CERRAR', 'Regularizado y sin antecedentes');
    IF NOT (v_res->>'ok')::boolean OR v_res->>'estado' <> 'CERRADO' THEN RAISE EXCEPTION 'E4 %', v_res; END IF;
    IF NOT EXISTS (SELECT 1 FROM public.expedientes_extrajudicial WHERE id=b.exp AND estado='CERRADO' AND NOT en_revision AND decision_revision='CERRAR' AND revisado_por=v_admin)
        THEN RAISE EXCEPTION 'E4 estado tras cerrar'; END IF;
    IF NOT (public.evaluar_elegibilidad(b.cli, 100)->>'elegible')::boolean THEN RAISE EXCEPTION 'E4 el cliente sigue bloqueado: %', public.evaluar_elegibilidad(b.cli, 100); END IF;
    RAISE NOTICE 'OK expediente revisión';
END $$;
ROLLBACK;
