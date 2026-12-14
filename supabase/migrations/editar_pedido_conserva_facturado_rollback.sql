-- Deshace editar_pedido_conserva_facturado.sql: guardar un pedido vuelve a poner «Entregado»
-- en las líneas «Facturado».
DO $mig$
DECLARE
  v_def text := pg_get_functiondef('public.editar_pedido_completo(jsonb,jsonb,bigint[])'::regprocedure);
  v_new constant text := 'p."Cantidad" THEN ''Entregado''';
  v_old constant text := 'p."Cantidad" THEN CASE WHEN p."Estado_Entrega" = ''Facturado'' THEN ''Facturado'' ELSE ''Entregado'' END';
BEGIN
  IF position(v_old IN v_def) > 0 THEN
    EXECUTE replace(v_def, v_old, v_new);
  END IF;
END
$mig$;
