#!/usr/bin/env python3
"""Dos sedes compiten por el mismo cupo; solo toca registros propios de prueba."""
import concurrent.futures
import json
import subprocess
import threading
import uuid

DB = 'supabase_db_parcial-agile'
actor, cliente = [str(uuid.uuid4()) for _ in range(2)]
claves = [str(uuid.uuid4()) for _ in range(2)]


def sql(query, check=True):
    return subprocess.run(
        ['docker', 'exec', '-i', DB, 'psql', '-X', '-U', 'postgres', '-d', 'postgres', '-tA', '-v', 'ON_ERROR_STOP=1', '-c', query],
        text=True, capture_output=True, check=check,
    )


def reservar(sucursal, clave, barrier):
    barrier.wait()
    return sql(f"SELECT public.reservar_cupo('{cliente}',6000,12,(SELECT id FROM public.sucursales WHERE codigo='{sucursal}'),NULL,'{clave}');", check=False)


try:
    sql(f"""
    BEGIN;
    INSERT INTO auth.users(id,email) VALUES('{actor}','{actor}@example.invalid');
    INSERT INTO public.perfiles(auth_user_id,nombre_visible,rol,sucursal_id)
      VALUES('{actor}','Prueba cupo','SUPERVISOR_FINANCIERO',(SELECT id FROM public.sucursales WHERE codigo='TRU'));
    INSERT INTO public.prestatarios(id,tipo,estado) VALUES('{cliente}','PERSONA_NATURAL','NUEVO');
    INSERT INTO public.personas_naturales(prestatario_id,dni,nombres,apellido_paterno,apellido_materno,fecha_nacimiento)
      SELECT '{cliente}',lpad(n::text,8,'0'),'Prueba','Cupo','Temporal','1990-01-01'
      FROM generate_series(91000000,91000999) n WHERE NOT EXISTS (SELECT 1 FROM public.personas_naturales WHERE dni=lpad(n::text,8,'0')) LIMIT 1;
    SELECT public.registrar_revision_dni('{cliente}',(now() AT TIME ZONE 'America/Lima')::date,false,'{actor}');
    COMMIT;
    """)
    barrier = threading.Barrier(2)
    with concurrent.futures.ThreadPoolExecutor(max_workers=2) as pool:
        futures = [pool.submit(reservar, sucursal, clave, barrier) for sucursal, clave in zip(('TRU', 'PIU'), claves)]
        outputs = [f.result() for f in futures]
    if any(r.returncode != 0 for r in outputs):
        raise RuntimeError('Error en transacción de prueba: ' + '; '.join(r.stderr for r in outputs))
    resultados = [json.loads(r.stdout.strip()) for r in outputs]
    exposicion = sql(f"SELECT public.calcular_exposicion('{cliente}');").stdout.strip()
    if sum(r.get('ok') is True for r in resultados) != 1 or exposicion != '6000.00':
        raise RuntimeError(f'Cupo concurrente incorrecto: {resultados}, exposición {exposicion}')
    print('OK: dos sedes simultáneas no exceden el cupo global')
finally:
    sql(f"""
    BEGIN;
    SELECT set_config('app.permitir_purga_auditoria','on',true);
    DELETE FROM public.auditoria WHERE actor='{actor}' OR entidad_id IN (SELECT id FROM public.prestamos WHERE prestatario_id='{cliente}');
    DELETE FROM public.prestamos WHERE prestatario_id='{cliente}';
    DELETE FROM public.verificaciones_presenciales_dni WHERE persona_id='{cliente}';
    DELETE FROM public.personas_naturales WHERE prestatario_id='{cliente}';
    DELETE FROM public.prestatarios WHERE id='{cliente}';
    DELETE FROM public.perfiles WHERE auth_user_id='{actor}';
    DELETE FROM auth.users WHERE id='{actor}';
    COMMIT;
    """)
