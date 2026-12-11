-- Correo del cliente para enviar comprobantes: pruebas SQL.
-- Solo las Edge Functions (service_role) leen y escriben la tabla.
--
-- Ejecutar (stack local arriba):
--   docker exec -i supabase_db_parcial-agile psql -U postgres -d postgres \
--     -v ON_ERROR_STOP=1 -f - < supabase/tests/hu14_contacto_prestatario.sql

\set ON_ERROR_STOP on
BEGIN;

CREATE FUNCTION pg_temp.assert(p_cond boolean, p_msg text) RETURNS void
LANGUAGE plpgsql AS $$
BEGIN
    IF p_cond IS NOT TRUE THEN
        RAISE EXCEPTION 'FALLO: %', p_msg;
    END IF;
    RAISE NOTICE 'OK: %', p_msg;
END;
$$;

SELECT pg_temp.assert(
    (SELECT relrowsecurity FROM pg_class WHERE oid = 'public.prestatarios_contacto'::regclass),
    'la tabla de contacto tiene RLS');
SELECT pg_temp.assert(
    NOT has_table_privilege(r, 'public.prestatarios_contacto', 'SELECT, INSERT, UPDATE, DELETE'),
    r || ' no accede a los correos')
FROM unnest(ARRAY['anon', 'authenticated']) AS r;
SELECT pg_temp.assert(
    has_table_privilege('service_role', 'public.prestatarios_contacto', p),
    'service_role puede ' || p)
FROM unnest(ARRAY['SELECT', 'INSERT', 'UPDATE']) AS p;

INSERT INTO public.prestatarios (id) VALUES ('14000000-0000-4000-8000-000000000001');

INSERT INTO public.prestatarios_contacto (prestatario_id, correo)
VALUES ('14000000-0000-4000-8000-000000000001', 'cliente@gmail.com');
SELECT pg_temp.assert(
    (SELECT count(*) = 1 FROM public.prestatarios_contacto
      WHERE prestatario_id = '14000000-0000-4000-8000-000000000001'),
    'guarda el correo del cliente');

DO $$
BEGIN
    UPDATE public.prestatarios_contacto SET correo = 'sin-arroba'
     WHERE prestatario_id = '14000000-0000-4000-8000-000000000001';
    RAISE EXCEPTION 'FALLO: aceptó un correo inválido';
EXCEPTION WHEN check_violation THEN
    RAISE NOTICE 'OK: rechaza un correo inválido';
END;
$$;

DO $$
BEGIN
    INSERT INTO public.prestatarios_contacto (prestatario_id, correo)
    VALUES ('14000000-0000-4000-8000-000000000001', 'otro@gmail.com');
    RAISE EXCEPTION 'FALLO: dos correos para un cliente';
EXCEPTION WHEN unique_violation THEN
    RAISE NOTICE 'OK: un solo correo por cliente';
END;
$$;

ROLLBACK;
