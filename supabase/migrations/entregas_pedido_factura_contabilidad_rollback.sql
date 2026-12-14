-- Rollback de entregas_pedido_factura_contabilidad.sql: deja las políticas como
-- estaban (sin 'contabilidad') y quita el trigger. No toca datos: las facturas
-- que contabilidad haya guardado quedan.

DROP TRIGGER IF EXISTS trg_entregas_contabilidad_solo_factura ON public."EntregasPedido";
DROP FUNCTION IF EXISTS public.fn_entregas_contabilidad_solo_factura();

DROP POLICY IF EXISTS "EntregasPedido_select" ON public."EntregasPedido";
CREATE POLICY "EntregasPedido_select" ON public."EntregasPedido"
  FOR SELECT TO authenticated
  USING (
    (user_has_company(empresa_pedido) OR user_has_company(empresa_stock))
    AND (
      (get_user_role() = ANY (ARRAY['admin','editor','lector','remisionador','cartera']))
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
    (get_user_role() = ANY (ARRAY['admin','editor','remisionador']))
    AND (user_has_company(empresa_pedido) OR user_has_company(empresa_stock))
  )
  WITH CHECK (
    (get_user_role() = ANY (ARRAY['admin','editor','remisionador']))
    AND (user_has_company(empresa_pedido) OR user_has_company(empresa_stock))
  );
