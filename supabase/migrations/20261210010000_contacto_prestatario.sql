-- Correo del cliente para enviarle sus comprobantes.
--
-- Va en una tabla propia, sin acceso desde la API: las políticas actuales de
-- prestatarios dejan leer fichas de otras sucursales, y un correo no debe
-- quedar expuesto así. Solo las Edge Functions (que validan la sucursal) la usan.

CREATE TABLE public.prestatarios_contacto (
    prestatario_id UUID PRIMARY KEY REFERENCES public.prestatarios(id) ON DELETE CASCADE,
    correo TEXT NOT NULL
        CONSTRAINT prestatarios_contacto_correo_valido
        CHECK (length(correo) <= 254 AND correo ~* '^[^[:space:]@,]+@([a-z0-9-]+\.)+[a-z]{2,}$'),
    actualizado_por UUID REFERENCES auth.users(id) ON DELETE SET NULL,
    actualizado_en TIMESTAMPTZ NOT NULL DEFAULT now()
);

COMMENT ON TABLE public.prestatarios_contacto IS
    'Correo del cliente para el envío de comprobantes; acceso solo desde Edge Functions.';

ALTER TABLE public.prestatarios_contacto ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.prestatarios_contacto FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE ON public.prestatarios_contacto TO service_role;
