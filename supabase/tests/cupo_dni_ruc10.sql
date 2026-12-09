\set ON_ERROR_STOP on
BEGIN;
DO $$
DECLARE
  persona uuid := gen_random_uuid(); empresa uuid := gen_random_uuid(); otra uuid := gen_random_uuid();
  actor uuid := gen_random_uuid(); sede uuid; dni text; ruc text; suma integer := 0; dv integer; i integer;
  r jsonb; prestamo uuid; cuota uuid; pago uuid; hoy date := (now() AT TIME ZONE 'America/Lima')::date;
BEGIN
  SELECT id INTO sede FROM public.sucursales WHERE codigo='TRU';
  SELECT lpad(n::text,8,'0') INTO dni FROM generate_series(92000000,92009999) n
    WHERE NOT EXISTS(SELECT 1 FROM public.personas_naturales WHERE personas_naturales.dni=lpad(n::text,8,'0'))
      AND NOT EXISTS(SELECT 1 FROM public.empresas WHERE substring(empresas.ruc::text,1,10)='10'||lpad(n::text,8,'0')) LIMIT 1;
  ruc := '10'||dni;
  FOR i IN 1..10 LOOP suma := suma + substring(ruc,i,1)::integer * (ARRAY[5,4,3,2,7,6,5,4,3,2])[i]; END LOOP;
  dv := 11-(suma%11); IF dv=10 THEN dv:=0; ELSIF dv=11 THEN dv:=1; END IF; ruc := ruc||dv::text;
  INSERT INTO auth.users(id,email) VALUES(actor,actor::text||'@example.invalid');
  INSERT INTO public.perfiles(auth_user_id,nombre_visible,rol,sucursal_id) VALUES(actor,'Prueba','SUPERVISOR_FINANCIERO',sede);
  INSERT INTO public.prestatarios(id,tipo,estado) VALUES(persona,'PERSONA_NATURAL','NUEVO'),(empresa,'EMPRESA','NUEVO'),(otra,'EMPRESA','NUEVO');
  INSERT INTO public.personas_naturales(prestatario_id,dni,nombres,apellido_paterno,apellido_materno,fecha_nacimiento)
    VALUES(persona,dni,'Prueba','Cupo','Unificado','1990-01-01');
  INSERT INTO public.empresas(prestatario_id,ruc,razon_social,fuente) VALUES(empresa,ruc,'Prueba RUC10','PRUEBA');
  -- La empresa distinta no participa en la deuda del titular.
  INSERT INTO public.empresas(prestatario_id,ruc,razon_social,fuente) VALUES(otra,'20999999999','Prueba RUC20','PRUEBA');
  UPDATE public.personas_naturales SET dni=personas_naturales.dni WHERE prestatario_id=persona;
  UPDATE public.empresas SET ruc=empresas.ruc WHERE prestatario_id=empresa;
  PERFORM public.registrar_revision_dni(persona,(now() AT TIME ZONE 'America/Lima')::date,false,actor);
  INSERT INTO public.representantes_empresa(empresa_id,persona_id,rol,autorizacion_comprobada,fuente,comprobado_en,evidencia_referencia)
    VALUES(empresa,persona,'REPRESENTANTE_LEGAL',true,'PRUEBA',now(),'ACTA PRUEBA');
  r := public.reservar_cupo(persona,6000,12,sede,actor,gen_random_uuid()::text);
  IF NOT (r->>'ok')::boolean THEN RAISE EXCEPTION 'reserva DNI: %',r; END IF;
  prestamo := (r->>'prestamo_id')::uuid;
  r := public.reservar_cupo(empresa,4000.01,12,sede,actor,gen_random_uuid()::text);
  IF r->>'motivo' <> 'CUPO_INSUFICIENTE' THEN RAISE EXCEPTION 'cupo no consolidado: %',r; END IF;
  r := public.reservar_cupo(empresa,4000,12,sede,actor,gen_random_uuid()::text);
  IF NOT (r->>'ok')::boolean OR public.calcular_exposicion(persona)<>10000 OR public.calcular_exposicion(empresa)<>10000 OR public.calcular_exposicion(otra)<>0 THEN
    RAISE EXCEPTION 'límite exacto / aislamiento incorrecto: %',r;
  END IF;
  PERFORM public.liberar_reserva(prestamo);
  IF public.calcular_exposicion(persona)<>4000 THEN RAISE EXCEPTION 'liberación incorrecta'; END IF;
  UPDATE public.prestatarios SET estado='BLOQUEADO' WHERE id=persona;
  r := public.evaluar_elegibilidad(empresa,1);
  IF NOT (r->'bloqueos' ? 'BLOQUEADO_AUDITADO') THEN RAISE EXCEPTION 'bloqueo no compartido: %',r; END IF;
  UPDATE public.prestatarios SET estado='NUEVO' WHERE id=persona;
  UPDATE public.prestatarios SET estado='BLOQUEADO' WHERE id=empresa;
  r := public.evaluar_elegibilidad(persona,1);
  IF NOT (r->'bloqueos' ? 'BLOQUEADO_AUDITADO') THEN RAISE EXCEPTION 'bloqueo inverso no compartido: %',r; END IF;
  UPDATE public.prestatarios SET estado='NUEVO' WHERE id=empresa;
  INSERT INTO public.prestamos(prestatario_id,sucursal_id,principal,capital_insoluto,reserva_capital,tea,plazo_meses,estado,fecha_originacion,desembolsado_en)
    VALUES(persona,sede,100,100,0,0.30,1,'ACTIVO',hoy-30,now()) RETURNING id INTO prestamo;
  INSERT INTO public.cuotas(prestamo_id,numero,vencimiento,capital_programado,interes_programado,total_programado)
    VALUES(prestamo,1,hoy-1,100,0,100) RETURNING id INTO cuota;
  r := public.evaluar_elegibilidad(empresa,1);
  IF NOT (r->'bloqueos' ? 'MOROSO') THEN RAISE EXCEPTION 'mora inmediata no compartida: %',r; END IF;
  INSERT INTO public.pagos(prestamo_id,monto,medio,referencia,estado,confirmado_en)
    VALUES(prestamo,100,'TRANSFERENCIA','PRUEBA','CONFIRMADO',now()) RETURNING id INTO pago;
  INSERT INTO public.pagos_imputaciones(pago_id,cuota_id,importe_capital,importe_interes) VALUES(pago,cuota,100,0);
  r := public.evaluar_elegibilidad(empresa,1);
  IF r->'bloqueos' ? 'MOROSO' THEN RAISE EXCEPTION 'pago no liberó mora: %',r; END IF;
  RAISE NOTICE 'OK: DNI/RUC10 comparten cupo y bloqueos; RUC20 separado';
END $$;
ROLLBACK;
