-- ============================================================
-- Facturas de entregas: Contabilidad vuelve a ver y guardar el N° y la fecha.
--
-- Caso 2026-12-14: lo digitado en Pedidos → Despachos («N° Factura») y en el
-- detalle del pedido («Facturación por remisión») «se borraba». La factura vive
-- en EntregasPedido.num_factura / fecha_factura y las políticas recreadas por
-- add_remisionador_to_all_rls (2026-08-24) dejaron fuera al rol contabilidad:
-- desde que los usuarios contables pasaron a ese rol (2026-08-28) no leían
-- ninguna entrega y su UPDATE afectaba 0 filas, sin error.
--
-- Cambio:
--   1. SELECT y UPDATE admiten 'contabilidad' (en sus empresas, como los demás).
--   2. Contabilidad solo puede cambiar num_factura y fecha_factura (trigger):
--      cantidad, remisión, producto y empresas siguen siendo de quien despacha.
--   INSERT y DELETE no cambian.
-- Rollback: entregas_pedido_factura_contabilidad_rollback.sql
-- ============================================================

DROP POLICY IF EXISTS "EntregasPedido_select" ON public."EntregasPedido";
CREATE POLICY "EntregasPedido_select" ON public."EntregasPedido"
  FOR SELECT TO authenticated
  USING (
    (user_has_company(empresa_pedido) OR user_has_company(empresa_stock))
    AND (
      (get_user_role() = ANY (ARRAY['admin','editor','lector','remisionador','cartera','contabilidad']))
      OR ((get_user_role() = 'comercial') AND (EXISTS (
        SELECT 1 FROM public."Pedidos" p
        WHERE p.id = "EntregasPedido".pedido_id
          AND ((p.comercial_id = (SELECT auth.uid())) OR (p.creado_por = (SELECT auth.uid())))
      )))
    )
  );

DROP POLICY IF EXISTS "EntregasPedido_update" ON public."EntregasPedido";
CREATE POLICY "EntregasPedido_update" ON public."EntregasPedido"
  FOR UPDATE TO authenticated
  USING (
    (get_user_role() = ANY (ARRAY['admin','editor','remisionador','contabilidad']))
    AND (user_has_company(empresa_pedido) OR user_has_company(empresa_stock))
  )
  WITH CHECK (
    (get_user_role() = ANY (ARRAY['admin','editor','remisionador','contabilidad']))
    AND (user_has_company(empresa_pedido) OR user_has_company(empresa_stock))
  );

-- Corre después de trg_auditoria_row (orden alfabético), que rellena las
-- columnas modificado_* y creado_por_nombre: por eso se excluyen.
CREATE OR REPLACE FUNCTION public.fn_entregas_contabilidad_solo_factura()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
DECLARE
  v_libres text[] := ARRAY['num_factura','fecha_factura',
                           'creado_por_nombre','modificado_por','modificado_por_nombre','modificado_en'];
BEGIN
  IF public.get_user_role() = 'contabilidad'
     AND (to_jsonb(NEW) - v_libres) IS DISTINCT FROM (to_jsonb(OLD) - v_libres) THEN
    RAISE EXCEPTION 'Contabilidad solo puede cambiar el N° de factura y la fecha de factura de una entrega'
      USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.fn_entregas_contabilidad_solo_factura() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_entregas_contabilidad_solo_factura ON public."EntregasPedido";
CREATE TRIGGER trg_entregas_contabilidad_solo_factura
  BEFORE UPDATE ON public."EntregasPedido"
  FOR EACH ROW EXECUTE FUNCTION public.fn_entregas_contabilidad_solo_factura();
