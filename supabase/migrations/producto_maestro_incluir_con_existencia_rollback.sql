-- Reversión de producto_maestro_incluir_con_existencia.sql. No borra los productos que ya se incluyeron en el
-- maestro ni los avisos enviados. Si la pantalla nueva sigue publicada, el botón «Incluir en el maestro» fallará.
DROP FUNCTION IF EXISTS public.incluir_producto_maestro_con_existencia(text);
DROP FUNCTION IF EXISTS public.productos_con_existencia_fuera_maestro();
DROP FUNCTION IF EXISTS public._productos_existencia_holding();
DROP FUNCTION IF EXISTS public._producto_clave(text);
