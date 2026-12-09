#!/usr/bin/env python3
"""Dos fichas del mismo titular compiten por el cupo, sin tocar datos ajenos."""
import concurrent.futures
import json
import subprocess
import threading
import uuid

DB = 'supabase_db_parcial-agile'
actor, persona, empresa = [str(uuid.uuid4()) for _ in range(3)]


def sql(query):
    return subprocess.run(['docker', 'exec', '-i', DB, 'psql', '-X', '-U', 'postgres', '-d', 'postgres',
                           '-tA', '-v', 'ON_ERROR_STOP=1', '-c', query], text=True, capture_output=True, check=True).stdout.strip()


def reservar(ficha, barrera):
    barrera.wait()
    return json.loads(sql(f"SELECT public.reservar_cupo('{ficha}',6000,12,(SELECT id FROM public.sucursales WHERE codigo='TRU'),'{actor}','{uuid.uuid4()}');"))


try:
    dni = sql("SELECT lpad(n::text,8,'0') FROM generate_series(93000000,93009999) n WHERE NOT EXISTS (SELECT 1 FROM public.personas_naturales WHERE dni=lpad(n::text,8,'0')) AND NOT EXISTS (SELECT 1 FROM public.empresas WHERE substring(ruc::text,1,10)='10'||lpad(n::text,8,'0')) LIMIT 1;")
    primeros = '10' + dni
    digito = 11 - sum(int(a) * b for a, b in zip(primeros, [5, 4, 3, 2, 7, 6, 5, 4, 3, 2])) % 11
    ruc = primeros + str({10: 0, 11: 1}.get(digito, digito))
    sql(f"""
    BEGIN;
    INSERT INTO auth.users(id,email) VALUES('{actor}','{actor}@example.invalid');
    INSERT INTO public.perfiles(auth_user_id,nombre_visible,rol,sucursal_id) VALUES('{actor}','Prueba cupo','SUPERVISOR_FINANCIERO',(SELECT id FROM public.sucursales WHERE codigo='TRU'));
    INSERT INTO public.prestatarios(id,tipo,estado) VALUES('{persona}','PERSONA_NATURAL','NUEVO'),('{empresa}','EMPRESA','NUEVO');
    INSERT INTO public.personas_naturales(prestatario_id,dni,nombres,apellido_paterno,apellido_materno,fecha_nacimiento) VALUES('{persona}','{dni}','Prueba','Cupo','Temporal','1990-01-01');
    INSERT INTO public.empresas(prestatario_id,ruc,razon_social,fuente) VALUES('{empresa}','{ruc}','Prueba','PRUEBA');
    SELECT public.registrar_revision_dni('{persona}',(now() AT TIME ZONE 'America/Lima')::date,false,'{actor}');
    INSERT INTO public.representantes_empresa(empresa_id,persona_id,rol,autorizacion_comprobada,fuente,comprobado_en,evidencia_referencia) VALUES('{empresa}','{persona}','REPRESENTANTE_LEGAL',true,'PRUEBA',now(),'ACTA PRUEBA');
    COMMIT;
    """)
    barrier = threading.Barrier(2)
    with concurrent.futures.ThreadPoolExecutor(max_workers=2) as pool:
        results = list(pool.map(lambda ficha: reservar(ficha, barrier), (persona, empresa)))
    exposure = sql(f"SELECT public.calcular_exposicion('{persona}');")
    if sum(r.get('ok') is True for r in results) != 1 or exposure != '6000.00':
        raise RuntimeError(f'Carrera incorrecta: {results}, exposición {exposure}')
    print('OK: reservas concurrentes DNI/RUC10 comparten el cupo')
finally:
    sql(f"""
    BEGIN;
    SELECT set_config('app.permitir_purga_auditoria','on',true);
    DELETE FROM public.auditoria WHERE actor='{actor}' OR entidad_id IN (SELECT id FROM public.prestamos WHERE prestatario_id IN ('{persona}','{empresa}'));
    DELETE FROM public.prestamos WHERE prestatario_id IN ('{persona}','{empresa}');
    DELETE FROM public.representantes_empresa WHERE empresa_id='{empresa}';
    DELETE FROM public.verificaciones_presenciales_dni WHERE persona_id='{persona}';
    DELETE FROM public.empresas WHERE prestatario_id='{empresa}';
    DELETE FROM public.personas_naturales WHERE prestatario_id='{persona}';
    DELETE FROM public.prestatarios WHERE id IN ('{persona}','{empresa}');
    DELETE FROM public.perfiles WHERE auth_user_id='{actor}';
    DELETE FROM auth.users WHERE id='{actor}';
    COMMIT;
    """)
