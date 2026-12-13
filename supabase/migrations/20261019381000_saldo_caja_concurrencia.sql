-- Una lectura tras esperar FOR UPDATE debe ver el último movimiento confirmado,
-- incluso si la sentencia externa empezó antes de que terminara la otra transacción.
ALTER FUNCTION public.saldo_caja(uuid) VOLATILE;
