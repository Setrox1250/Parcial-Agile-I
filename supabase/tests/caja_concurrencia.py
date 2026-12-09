#!/usr/bin/env python3
"""Prueba local de dos desembolsos concurrentes contra una sola caja.

Genera UUID propios y elimina únicamente sus registros, incluida su auditoría,
al terminar. No ejecuta seeds ni toca datos de demostración existentes.
"""
import concurrent.futures
import subprocess
import threading
import uuid

DB = 'supabase_db_parcial-agile'
actor, cliente, caja, prestamo1, prestamo2 = [str(uuid.uuid4()) for _ in range(5)]


def sql(query, check=True):
    return subprocess.run(
        ['docker', 'exec', '-i', DB, 'psql', '-X', '-U', 'postgres', '-d', 'postgres', '-tA', '-v', 'ON_ERROR_STOP=1', '-c', query],
        text=True, capture_output=True, check=check,
    )


def confirmar(prestamo, barrier):
    barrier.wait()
    return sql(f"SELECT public.confirmar_desembolso('{prestamo}', 'EFECTIVO', NULL, '{actor}', NULL);", check=False)


try:
    sql(f"""
    BEGIN;
    INSERT INTO auth.users(id,email) VALUES ('{actor}','{actor}@example.invalid');
    INSERT INTO public.perfiles(auth_user_id,nombre_visible,rol,sucursal_id)
    VALUES ('{actor}','Prueba concurrencia','SUPERVISOR_FINANCIERO',(SELECT id FROM public.sucursales WHERE codigo='TRU'));
    INSERT INTO public.cajas_asesor(id,asesor_id,sucursal_id,monto_inicial)
    VALUES ('{caja}','{actor}',(SELECT id FROM public.sucursales WHERE codigo='TRU'),1000);
    INSERT INTO public.prestatarios(id,tipo,estado) VALUES ('{cliente}','PERSONA_NATURAL','NUEVO');
    INSERT INTO public.prestamos(id,prestatario_id,sucursal_id,principal,capital_insoluto,reserva_capital,tea,plazo_meses,estado)
    SELECT id::uuid,'{cliente}',(SELECT id FROM public.sucursales WHERE codigo='TRU'),700,0,700,.30,1,'PENDIENTE_DESEMBOLSO'
    FROM (VALUES ('{prestamo1}'),('{prestamo2}')) AS x(id);
    COMMIT;
    """)
    barrier = threading.Barrier(2)
    with concurrent.futures.ThreadPoolExecutor(max_workers=2) as pool:
        futures = [pool.submit(confirmar, p, barrier) for p in (prestamo1, prestamo2)]
        results = [f.result() for f in futures]
    exitos = sum(r.returncode == 0 and '"ok": true' in r.stdout for r in results)
    saldos = sql(f"SELECT public.saldo_caja('{caja}') || ':' || (SELECT count(*) FROM public.desembolsos WHERE prestamo_id IN ('{prestamo1}','{prestamo2}'));").stdout.strip()
    if exitos != 1 or saldos != '300.00:1':
        raise RuntimeError(f'Carrera incorrecta: {exitos} confirmaciones, saldo:conteo {saldos}; errores {[r.stderr for r in results]}')
    print('OK: dos desembolsos simultáneos de S/ 700 no exceden caja de S/ 1000')
finally:
    sql(f"""
    BEGIN;
    SELECT set_config('app.permitir_purga_auditoria','on',true);
    DELETE FROM public.auditoria WHERE entidad_id IN ('{prestamo1}','{prestamo2}') OR actor = '{actor}';
    DELETE FROM public.movimientos_caja WHERE caja_id = '{caja}';
    DELETE FROM public.desembolsos WHERE prestamo_id IN ('{prestamo1}','{prestamo2}');
    DELETE FROM public.prestamos WHERE id IN ('{prestamo1}','{prestamo2}');
    DELETE FROM public.prestatarios WHERE id = '{cliente}';
    DELETE FROM public.cajas_asesor WHERE id = '{caja}';
    DELETE FROM public.perfiles WHERE auth_user_id = '{actor}';
    DELETE FROM auth.users WHERE id = '{actor}';
    COMMIT;
    """)
