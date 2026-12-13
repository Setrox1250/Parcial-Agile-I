-- La política de lectura del catálogo ya existe. Dar acceso solo a las
-- columnas que usan los selectores de usuarios, préstamos y revisión de DNI.
GRANT SELECT (id, codigo, nombre, estado) ON TABLE public.sucursales TO authenticated;
