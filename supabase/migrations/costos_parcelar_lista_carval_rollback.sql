-- Rollback de costos_parcelar_lista_carval.sql
-- Borra la lista de CARVAL (su detalle cae en cascada), deja la función como en create_costos_parcelar.sql (una sola lista,
-- con el DELETE con WHERE de cargar_costos_parcelar_delete_con_where) y quita la columna «Lista».
-- La lista de PARCELAR no se toca.

DELETE FROM public."CostosParcelarCargas" WHERE "Lista" = 'CARVAL';

CREATE OR REPLACE FUNCTION public.cargar_costos_parcelar(p_carga jsonb, p_filas jsonb)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public
AS $$
DECLARE
  v_carga_id  bigint;
  v_n         integer;
  v_productos integer;
  v_borradas  integer;
BEGIN
  IF auth.uid() IS NOT NULL AND public.get_user_role() IS DISTINCT FROM 'admin' THEN
    RAISE EXCEPTION 'Solo un administrador puede cargar la lista de costos de PARCELAR' USING ERRCODE = '42501';
  END IF;
  IF p_filas IS NULL OR jsonb_typeof(p_filas) <> 'array' OR jsonb_array_length(p_filas) = 0 THEN
    RAISE EXCEPTION 'El archivo no trae costos' USING ERRCODE = '22023';
  END IF;
  IF jsonb_array_length(p_filas) > 5000 THEN
    RAISE EXCEPTION 'Demasiadas filas (%): máximo 5.000 por carga', jsonb_array_length(p_filas) USING ERRCODE = '22023';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtext('cargar_costos_parcelar'), 1);
  DELETE FROM public."CostosParcelar" WHERE "Carga_Id" IS NOT NULL;
  GET DIAGNOSTICS v_borradas = ROW_COUNT;
  UPDATE public."CostosParcelarCargas" SET "Vigente" = false WHERE "Vigente";
  SELECT count(DISTINCT upper(btrim(COALESCE(r."Producto", ''))))
    INTO v_productos
    FROM jsonb_to_recordset(p_filas) AS r("Producto" text);
  INSERT INTO public."CostosParcelarCargas" ("Vigente", "Archivo", "Hoja", "Fecha_Lista", "Filas", "Productos")
  VALUES (true, left(COALESCE(p_carga->>'Archivo', ''), 255), left(COALESCE(p_carga->>'Hoja', ''), 100),
          NULLIF(p_carga->>'Fecha_Lista', '')::date, jsonb_array_length(p_filas), v_productos)
  RETURNING id INTO v_carga_id;
  INSERT INTO public."CostosParcelar"
    ("Carga_Id", "Linea", "Producto", "Presentacion", "Presentacion_Txt", "Costo", "Precio_Lista", "Pct_Utilidad")
  SELECT v_carga_id, left(btrim(COALESCE(r."Linea", '')), 120), left(btrim(COALESCE(r."Producto", '')), 200),
         r."Presentacion", left(btrim(COALESCE(r."Presentacion_Txt", '')), 60), r."Costo", r."Precio_Lista", r."Pct_Utilidad"
    FROM jsonb_to_recordset(p_filas) AS r(
      "Linea" text, "Producto" text, "Presentacion" numeric, "Presentacion_Txt" text,
      "Costo" numeric, "Precio_Lista" numeric, "Pct_Utilidad" numeric);
  GET DIAGNOSTICS v_n = ROW_COUNT;
  RETURN jsonb_build_object('carga_id', v_carga_id, 'filas', v_n, 'productos', v_productos, 'borradas', v_borradas);
END;
$$;

REVOKE ALL ON FUNCTION public.cargar_costos_parcelar(jsonb, jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.cargar_costos_parcelar(jsonb, jsonb) TO authenticated, service_role;

DROP INDEX IF EXISTS public.cpc_vigente_lista_uidx;
ALTER TABLE public."CostosParcelarCargas" DROP CONSTRAINT IF EXISTS cpc_lista_valida;
ALTER TABLE public."CostosParcelarCargas" DROP COLUMN IF EXISTS "Lista";

NOTIFY pgrst, 'reload schema';
