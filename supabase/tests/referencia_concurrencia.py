#!/usr/bin/env python3
"""Dos cobros simultáneos con el mismo número de Yape: solo uno puede entrar.

Genera sus propios registros y los elimina al terminar. La base se elige con
SUPABASE_DB (por defecto, el stack de desarrollo).
"""
import concurrent.futures
import os
import subprocess
import threading
import uuid

DB = os.environ.get('SUPABASE_DB', 'supabase_db_parcial-agile')
cliente, prestamo1, prestamo2 = [str(uuid.uuid4()) for _ in range(3)]
operacion = f'CONC-{uuid.uuid4().hex[:12]}'


def sql(query, check=True):
    return subprocess.run(
        ['docker', 'exec', '-i', DB, 'psql', '-X', '-U', 'postgres', '-d', 'postgres', '-tA', '-v', 'ON_ERROR_STOP=1', '-c', query],
        text=True, capture_output=True, check=check,
    )


def cobrar(prestamo, barrier):
    barrier.wait()
    # La pausa mantiene abierta la transacción para que ambas se crucen.
    return sql(
        f"BEGIN; SELECT public.registrar_pago('{prestamo}', 50, 'YAPE', '{operacion}', NULL, NULL); "
        "SELECT pg_sleep(1); COMMIT;",
        check=False,
    )


try:
    sql(f"""
    BEGIN;
    INSERT INTO public.prestatarios(id,tipo,estado) VALUES ('{cliente}','PERSONA_NATURAL','NUEVO');
    INSERT INTO public.prestamos(id,prestatario_id,sucursal_id,principal,capital_insoluto,reserva_capital,tea,plazo_meses,estado,desembolsado_en)
    SELECT id::uuid,'{cliente}',(SELECT id FROM public.sucursales WHERE codigo='TRU'),100,100,0,.30,1,'ACTIVO',now()
    FROM (VALUES ('{prestamo1}'),('{prestamo2}')) AS x(id);
    COMMIT;
    """)
    barrier = threading.Barrier(2)
    with concurrent.futures.ThreadPoolExecutor(max_workers=2) as pool:
        futures = [pool.submit(cobrar, p, barrier) for p in (prestamo1, prestamo2)]
        results = [f.result() for f in futures]
    salidas = [r.stdout for r in results]
    exitos = sum('"ok": true' in s for s in salidas)
    duplicados = sum('REFERENCIA_DUPLICADA' in s for s in salidas)
    pagos = sql(f"SELECT count(*) FROM public.pagos WHERE referencia = '{operacion}';").stdout.strip()
    if exitos != 1 or duplicados != 1 or pagos != '1':
        raise RuntimeError(f'Carrera incorrecta: {exitos} aceptados, {duplicados} duplicados, {pagos} pagos; {salidas}')
    print('OK: dos cobros simultáneos con el mismo número registran uno y rechazan el otro')
finally:
    sql(f"""
    BEGIN;
    DELETE FROM public.pagos WHERE prestamo_id IN ('{prestamo1}','{prestamo2}');
    DELETE FROM public.prestamos WHERE id IN ('{prestamo1}','{prestamo2}');
    DELETE FROM public.prestatarios WHERE id = '{cliente}';
    COMMIT;
    """)
