-- Reversión de producto_maestro_comercial.sql: el rol comercial vuelve a poder guardar cualquier nombre de
-- producto en Pedidos y CotizacionLineas (la pantalla, si sigue publicada, lo seguirá pidiendo del maestro).
DROP TRIGGER IF EXISTS trg_pedidos_producto_maestro ON public."Pedidos";
DROP TRIGGER IF EXISTS trg_cotizacion_lineas_producto_maestro ON public."CotizacionLineas";
DROP FUNCTION IF EXISTS public.fn_producto_en_maestro_comercial();
