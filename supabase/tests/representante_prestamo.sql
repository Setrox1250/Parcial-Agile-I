\set ON_ERROR_STOP on
BEGIN;
DO $$
DECLARE
    a uuid := gen_random_uuid(); b uuid := gen_random_uuid(); e uuid := gen_random_uuid();
    actor uuid := gen_random_uuid(); sede uuid; d1 text; d2 text; rr text; r jsonb; key1 text := gen_random_uuid()::text;
    hoy date := (now() AT TIME ZONE 'America/Lima')::date; cuotas jsonb;
BEGIN
    SELECT id INTO sede FROM public.sucursales WHERE codigo='TRU';
    SELECT lpad(n::text,8,'0') INTO d1 FROM generate_series(94000000,94009999) n WHERE NOT EXISTS (SELECT 1 FROM public.personas_naturales WHERE dni=lpad(n::text,8,'0')) LIMIT 1;
    SELECT lpad(n::text,8,'0') INTO d2 FROM generate_series(94000000,94009999) n WHERE lpad(n::text,8,'0')<>d1 AND NOT EXISTS (SELECT 1 FROM public.personas_naturales WHERE dni=lpad(n::text,8,'0')) LIMIT 1;
    SELECT '20'||lpad(n::text,9,'0') INTO rr FROM generate_series(940000000,940009999) n WHERE NOT EXISTS (SELECT 1 FROM public.empresas WHERE ruc='20'||lpad(n::text,9,'0')) LIMIT 1;
    INSERT INTO auth.users(id,email) VALUES(actor,actor::text||'@example.invalid');
    INSERT INTO public.perfiles(auth_user_id,nombre_visible,rol,sucursal_id) VALUES(actor,'Prueba','SUPERVISOR_FINANCIERO',sede);
    INSERT INTO public.prestatarios(id,tipo,estado) VALUES(a,'PERSONA_NATURAL','NUEVO'),(b,'PERSONA_NATURAL','NUEVO'),(e,'EMPRESA','NUEVO');
    INSERT INTO public.personas_naturales(prestatario_id,dni,nombres,apellido_paterno,apellido_materno,fecha_nacimiento)
        VALUES(a,d1,'Ana','Prueba','Temporal','1990-01-01'),(b,d2,'Luis','Prueba','Temporal','1990-01-01');
    INSERT INTO public.empresas(prestatario_id,ruc,razon_social,fuente) VALUES(e,rr,'Empresa de prueba','PRUEBA');
    PERFORM public.registrar_revision_dni(a,hoy,false,actor);
    PERFORM public.registrar_revision_dni(b,hoy,false,actor);
    INSERT INTO public.representantes_empresa(empresa_id,persona_id,rol,autorizacion_comprobada,fuente,comprobado_en,evidencia_referencia)
        VALUES(e,a,'REPRESENTANTE_LEGAL',true,'PRUEBA',now(),'ACTA A'),(e,b,'REPRESENTANTE_LEGAL',true,'PRUEBA',now(),'ACTA B');
    cuotas := jsonb_build_array(jsonb_build_object('numero',1,'vencimiento',(hoy+31)::text,'capital',6000,'interes',10,'total',6010));
    r := public.originar_prestamo(e,6000,1,sede,hoy,actor,key1,cuotas,NULL);
    IF r->>'motivo'<>'REPRESENTANTE_SELECCION_REQUERIDA' THEN RAISE EXCEPTION 'Sin selección: %',r; END IF;
    r := public.originar_prestamo(e,6000,1,sede,hoy,actor,key1,cuotas,gen_random_uuid());
    IF r->>'motivo'<>'REPRESENTANTE_NO_HABILITADO' THEN RAISE EXCEPTION 'Representante ajeno: %',r; END IF;
    r := public.originar_prestamo(e,6000,1,sede,hoy,actor,key1,cuotas,a);
    IF NOT (r->>'ok')::boolean OR NOT EXISTS(SELECT 1 FROM public.prestamos WHERE id=(r->>'prestamo_id')::uuid AND representante_persona_id=a AND representante_evidencia->>'evidencia_referencia'='ACTA A') THEN RAISE EXCEPTION 'Registro representante A: %',r; END IF;
    r := public.originar_prestamo(e,6000,1,sede,hoy,actor,key1,cuotas,b);
    IF NOT (r->>'idempotente')::boolean OR NOT EXISTS(SELECT 1 FROM public.prestamos WHERE id=(r->>'prestamo_id')::uuid AND representante_persona_id=a) THEN RAISE EXCEPTION 'Reintento alteró representante: %',r; END IF;
    cuotas := jsonb_build_array(jsonb_build_object('numero',1,'vencimiento',(hoy+31)::text,'capital',3000,'interes',10,'total',3010));
    r := public.originar_prestamo(e,3000,1,sede,hoy,actor,gen_random_uuid()::text,cuotas,b);
    IF NOT (r->>'ok')::boolean OR NOT EXISTS(SELECT 1 FROM public.prestamos WHERE id=(r->>'prestamo_id')::uuid AND representante_persona_id=b) THEN RAISE EXCEPTION 'Registro representante B: %',r; END IF;
    IF public.calcular_exposicion(e)<>9000 OR public.calcular_exposicion(a)<>0 OR public.calcular_exposicion(b)<>0 THEN RAISE EXCEPTION 'Cupo empresarial incorrecto'; END IF;
    UPDATE public.representantes_empresa SET evidencia_referencia='ACTA ACTUALIZADA' WHERE empresa_id=e AND persona_id=a;
    IF NOT EXISTS(SELECT 1 FROM public.prestamos WHERE idempotency_key=key1 AND representante_evidencia->>'evidencia_referencia'='ACTA A') THEN RAISE EXCEPTION 'Evidencia histórica cambió'; END IF;
    RAISE NOTICE 'OK: empresa comparte cupo, registra cada representante y conserva evidencia';
END $$;
ROLLBACK;
