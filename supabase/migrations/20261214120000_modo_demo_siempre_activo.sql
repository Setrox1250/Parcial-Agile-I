-- Decisión del equipo (2026-12-13): el profesor pidió poder originar préstamos con
-- bastante antigüedad para probar mora, colores y judiciales, así que el modo demo
-- queda activo de forma permanente. Ver README, sección «Demostración de préstamos».
ALTER TABLE public.configuracion_originacion ALTER COLUMN modo_demo SET DEFAULT true;
UPDATE public.configuracion_originacion SET modo_demo = true WHERE id;
