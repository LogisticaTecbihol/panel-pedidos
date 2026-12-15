-- ============================================================
-- Dashboard → «Rentabilidad Parcelar»: segunda lista de costos, la de COMPRA de Carval.
--
-- Pedido 2026-12-15 con «PRECIOS COMPRA PRODUCTOS CARVAL.xlsx»: los productos de la unidad CARVAL (y Oxicloruro de cobre y
-- Boro 21, que el informe de ventas trae como OPORTUNIDAD) también tienen costo en la pestaña.
--
-- Hasta ahora había UNA lista vigente y cada carga la reemplazaba completa. Ahora hay una vigente POR LISTA:
--   · 'PARCELAR' — «INFORME DE COSTO PARCELAR» (costo y precio de lista mayorista por presentación; lo de siempre).
--   · 'CARVAL'   — «PRECIOS COMPRA PRODUCTOS CARVAL» (precio de compra por producto y presentación).
-- Cargar una NO toca la otra. Las cargas existentes quedan como 'PARCELAR' (DEFAULT), así que no hay que migrar datos.
--
-- Cambios:
--   1) CostosParcelarCargas."Lista" (text NOT NULL DEFAULT 'PARCELAR', CHECK) + índice único parcial: una sola vigente por lista.
--   2) cargar_costos_parcelar(p_carga, p_filas): lee p_carga->>'Lista' (por defecto 'PARCELAR', así que el código anterior sigue
--      funcionando) y reemplaza SOLO esa lista. Misma firma, mismos permisos.
-- El detalle (CostosParcelar) no cambia: cuelga de su carga y por ella sabe de qué lista es.
--
-- Aplicar con apply_migration ANTES de publicar el código (que ya pide y manda «Lista»). Rollback: costos_parcelar_lista_carval_rollback.sql
-- ============================================================

ALTER TABLE public."CostosParcelarCargas"
  ADD COLUMN IF NOT EXISTS "Lista" text NOT NULL DEFAULT 'PARCELAR';

ALTER TABLE public."CostosParcelarCargas" DROP CONSTRAINT IF EXISTS cpc_lista_valida;
ALTER TABLE public."CostosParcelarCargas"
  ADD CONSTRAINT cpc_lista_valida CHECK ("Lista" IN ('PARCELAR', 'CARVAL'));

-- Una sola carga vigente por lista (antes lo garantizaba la función; ahora también la base).
CREATE UNIQUE INDEX IF NOT EXISTS cpc_vigente_lista_uidx
  ON public."CostosParcelarCargas" ("Lista") WHERE "Vigente";

COMMENT ON COLUMN public."CostosParcelarCargas"."Lista" IS
  'Qué lista de costos es: PARCELAR (informe de costo de PARCELAR) o CARVAL (precios de compra de Carval). Una vigente por lista.';

-- p_carga: { Archivo, Hoja, Fecha_Lista, Lista }   (Lista opcional: 'PARCELAR' por defecto)
-- p_filas: [{ Linea, Producto, Presentacion, Presentacion_Txt, Costo, Precio_Lista, Pct_Utilidad }]
-- Devuelve { carga_id, lista, filas, productos, borradas }.
CREATE OR REPLACE FUNCTION public.cargar_costos_parcelar(p_carga jsonb, p_filas jsonb)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public
AS $$
DECLARE
  v_lista     text := upper(btrim(COALESCE(NULLIF(p_carga->>'Lista', ''), 'PARCELAR')));
  v_carga_id  bigint;
  v_n         integer;
  v_productos integer;
  v_borradas  integer;
BEGIN
  -- Con sesión, solo el administrador (las RLS también lo exigen). Sin sesión = SQL directo / service role.
  IF auth.uid() IS NOT NULL AND public.get_user_role() IS DISTINCT FROM 'admin' THEN
    RAISE EXCEPTION 'Solo un administrador puede cargar la lista de costos de PARCELAR' USING ERRCODE = '42501';
  END IF;

  IF v_lista NOT IN ('PARCELAR', 'CARVAL') THEN
    RAISE EXCEPTION 'Lista de costos desconocida: %', v_lista USING ERRCODE = '22023';
  END IF;
  IF p_filas IS NULL OR jsonb_typeof(p_filas) <> 'array' OR jsonb_array_length(p_filas) = 0 THEN
    RAISE EXCEPTION 'El archivo no trae costos' USING ERRCODE = '22023';
  END IF;
  IF jsonb_array_length(p_filas) > 5000 THEN
    RAISE EXCEPTION 'Demasiadas filas (%): máximo 5.000 por carga', jsonb_array_length(p_filas) USING ERRCODE = '22023';
  END IF;

  -- Dos cargas a la vez: la segunda espera a la primera.
  PERFORM pg_advisory_xact_lock(hashtext('cargar_costos_parcelar'), 1);

  -- Con WHERE (la API de Supabase carga pg_safeupdate y rechaza un DELETE/UPDATE sin condición; falló la 1.ª carga real de
  -- PARCELAR el 2026-12-11): solo el detalle de las cargas de ESTA lista.
  DELETE FROM public."CostosParcelar"
   WHERE "Carga_Id" IN (SELECT id FROM public."CostosParcelarCargas" WHERE "Lista" = v_lista);
  GET DIAGNOSTICS v_borradas = ROW_COUNT;
  UPDATE public."CostosParcelarCargas" SET "Vigente" = false WHERE "Vigente" AND "Lista" = v_lista;

  SELECT count(DISTINCT upper(btrim(COALESCE(r."Producto", ''))))
    INTO v_productos
    FROM jsonb_to_recordset(p_filas) AS r("Producto" text);

  INSERT INTO public."CostosParcelarCargas" ("Vigente", "Lista", "Archivo", "Hoja", "Fecha_Lista", "Filas", "Productos")
  VALUES (
    true,
    v_lista,
    left(COALESCE(p_carga->>'Archivo', ''), 255),
    left(COALESCE(p_carga->>'Hoja', ''), 100),
    NULLIF(p_carga->>'Fecha_Lista', '')::date,
    jsonb_array_length(p_filas),
    v_productos
  )
  RETURNING id INTO v_carga_id;

  INSERT INTO public."CostosParcelar"
    ("Carga_Id", "Linea", "Producto", "Presentacion", "Presentacion_Txt", "Costo", "Precio_Lista", "Pct_Utilidad")
  SELECT v_carga_id, left(btrim(COALESCE(r."Linea", '')), 120), left(btrim(COALESCE(r."Producto", '')), 200),
         r."Presentacion", left(btrim(COALESCE(r."Presentacion_Txt", '')), 60), r."Costo", r."Precio_Lista", r."Pct_Utilidad"
    FROM jsonb_to_recordset(p_filas) AS r(
      "Linea" text, "Producto" text, "Presentacion" numeric, "Presentacion_Txt" text,
      "Costo" numeric, "Precio_Lista" numeric, "Pct_Utilidad" numeric);
  GET DIAGNOSTICS v_n = ROW_COUNT;

  RETURN jsonb_build_object('carga_id', v_carga_id, 'lista', v_lista, 'filas', v_n, 'productos', v_productos, 'borradas', v_borradas);
END;
$$;

REVOKE ALL ON FUNCTION public.cargar_costos_parcelar(jsonb, jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.cargar_costos_parcelar(jsonb, jsonb) TO authenticated, service_role;

NOTIFY pgrst, 'reload schema';
