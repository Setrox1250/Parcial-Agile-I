-- Un pago parcial puede cubrir todo el capital y dejar intereses pendientes.
-- El préstamo sigue ACTIVO hasta pagar las cuotas, aunque ya no ocupe cupo.
ALTER TABLE public.prestamos DROP CONSTRAINT prestamos_importes_coherentes;
ALTER TABLE public.prestamos ADD CONSTRAINT prestamos_importes_coherentes CHECK (
    (estado = 'PENDIENTE_DESEMBOLSO' AND capital_insoluto = 0 AND reserva_capital = principal)
    OR (estado = 'ACTIVO' AND reserva_capital = 0 AND capital_insoluto >= 0 AND capital_insoluto <= principal)
    OR (estado IN ('PAGADO', 'ANULADO_SIN_DESEMBOLSO') AND capital_insoluto = 0 AND reserva_capital = 0)
);
