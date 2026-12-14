-- Regularización 2026-12-14 (ejecutada una vez): pasa a «Facturado» las líneas entregadas cuyas
-- remisiones ya tenían TODAS número y fecha de factura guardados. Desde ese día el panel lo hace
-- solo (detalle del pedido y Despachos).
--
-- Afectó 20 líneas, todas estaban en «Entregado» (pedidos Cerrados):
--   GREEN #70 (1185, 1186), GREEN #73 (1373), GREEN #113 (1255-1261, 1263-1268, 1278),
--   GREEN #114 (1337), PARCELAR #28 (1813, 1814).
-- Para deshacer:
--   UPDATE "Pedidos" SET "Estado_Entrega" = 'Entregado'
--   WHERE id IN (1185,1186,1255,1256,1257,1258,1259,1260,1261,1263,1264,1265,1266,1267,1268,1278,1337,1373,1813,1814);
UPDATE "Pedidos" p SET "Estado_Entrega" = 'Facturado'
WHERE p.id IN (1185,1186,1255,1256,1257,1258,1259,1260,1261,1263,1264,1265,1266,1267,1268,1278,1337,1373,1813,1814)
  AND p."Estado_Entrega" = 'Entregado'
  AND EXISTS (SELECT 1 FROM unnest(string_to_array(p."Remisiones", ',')) x WHERE btrim(split_part(x, '|', 1)) <> '')
  AND NOT EXISTS (
    SELECT 1 FROM unnest(string_to_array(p."Remisiones", ',')) x
    WHERE btrim(split_part(x, '|', 1)) <> ''
      AND NOT EXISTS (
        SELECT 1 FROM "EntregasPedido" ep
        WHERE ep.pedido_id = p.id AND btrim(ep.remision) = btrim(split_part(x, '|', 1))
          AND btrim(COALESCE(ep.num_factura, '')) <> '' AND btrim(COALESCE(ep.fecha_factura, '')) <> ''));
