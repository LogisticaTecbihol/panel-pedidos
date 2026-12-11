-- Rollback de create_costos_parcelar.sql: borra la lista de costos de PARCELAR (tablas y función de carga).
-- OJO: elimina los costos cargados. El permiso 'dashboard_ventas_parcelar' no se toca (es de Indicadores PARCELAR).
DROP FUNCTION IF EXISTS public.cargar_costos_parcelar(jsonb, jsonb);
DROP TABLE IF EXISTS public."CostosParcelar";
DROP TABLE IF EXISTS public."CostosParcelarCargas";
NOTIFY pgrst, 'reload schema';
