-- Guardar un pedido no debe devolver a «Entregado» una línea que ya está «Facturado».
--
-- editar_pedido_completo recalcula al final Estado_Entrega de todas las líneas de la orden y
-- reemplazaba «Facturado» por «Entregado» (también al agregar una línea o usar «Editar»).
-- Se cambia SOLO esa rama del CASE sobre la definición vigente; el resto de la función no cambia.
DO $mig$
DECLARE
  v_def text := pg_get_functiondef('public.editar_pedido_completo(jsonb,jsonb,bigint[])'::regprocedure);
  v_old constant text := 'p."Cantidad" THEN ''Entregado''';
  v_new constant text := 'p."Cantidad" THEN CASE WHEN p."Estado_Entrega" = ''Facturado'' THEN ''Facturado'' ELSE ''Entregado'' END';
BEGIN
  IF position(v_new IN v_def) > 0 THEN
    RETURN; -- ya aplicada
  END IF;
  IF (length(v_def) - length(replace(v_def, v_old, ''))) / length(v_old) <> 1 THEN
    RAISE EXCEPTION 'editar_pedido_completo no tiene la forma esperada: no se cambió nada';
  END IF;
  EXECUTE replace(v_def, v_old, v_new);
END
$mig$;
