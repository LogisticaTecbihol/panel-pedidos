-- Rollback de create_ventas_parcelar.sql (Dashboard → Indicadores PARCELAR).
-- BORRA las ventas cargadas y el historial de cargas (las filas de auditoría de las cargas quedan en audit_log).
-- Antes de quitar la clave del CHECK se borran las asignaciones del permiso 'dashboard_ventas_parcelar'.

DROP FUNCTION IF EXISTS public.cargar_ventas_parcelar(jsonb, jsonb);
DROP TABLE IF EXISTS public."VentasParcelar";
DROP TABLE IF EXISTS public."VentasParcelarCargas";

DELETE FROM public.usuario_modulos WHERE modulo = 'dashboard_ventas_parcelar';

ALTER TABLE public.usuario_modulos
  DROP CONSTRAINT IF EXISTS usuario_modulos_modulo_check;

ALTER TABLE public.usuario_modulos
  ADD CONSTRAINT usuario_modulos_modulo_check
  CHECK (modulo IN (
    'bodegas_consignacion','cartera','clientes','crm','dashboard','dashboard_rentabilidad',
    'devoluciones','ingresos','inventario','kardex','legalizacion_gastos','legalizacion_gastos_aprobar','lista_precios',
    'muestras','muestras_aprobar','notificaciones','ordenes','ordenes_aprobar','pedidos','pedidos_editar_cantidad',
    'prod_ajustes','prod_compras','prod_consumos_detalle','prod_costos','prod_custodia','prod_entregas',
    'prod_formulas','prod_indicadores','prod_inventario','prod_kardex','prod_maestros','prod_mp_nombres',
    'prod_ordenes','prod_pnc','prod_recepciones','prod_traslados','productos','reabastecimiento','reenvases',
    'reportes','solicitudes_mercadeo','solicitudes_mercadeo_aprobar','vehiculos_vencimientos','vehiculos_vencimientos_editar'
  ));

NOTIFY pgrst, 'reload schema';
