-- Quita el cierre de inventario. Para solo abrir antes basta: UPDATE "CierreInventario" SET "Hasta" = ...
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY[
    'Pedidos','EntregasPedido','OrdenesCompra','Ingresos','Reenvases','SolicitudMuestras','Devoluciones',
    'CambiosMercancia','KardexAjustes','KardexNC','InventarioFisico','Inventario','RemisionesAnuladas',
    'consecutivos_remisiones','BodegaMovimientos','BodegaTraslados','BodegaConteos','BodegaConteoLineas',
    'BodegaSolicitudes']
  LOOP
    EXECUTE format('DROP TRIGGER IF EXISTS trg_aa_cierre_inventario ON public.%I', t);
  END LOOP;
END $$;
DROP FUNCTION IF EXISTS public.fn_cierre_inventario();
DROP FUNCTION IF EXISTS public._cierre_inventario_exigir_abierto();
DROP FUNCTION IF EXISTS public.cierre_inventario_vigente();
DROP TABLE IF EXISTS public."CierreInventario";
