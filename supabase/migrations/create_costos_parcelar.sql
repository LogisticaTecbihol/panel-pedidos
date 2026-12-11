-- ============================================================
-- Dashboard → «Rentabilidad Parcelar»: lista de costos de PARCELAR cargada desde Excel.
--
-- Pedido 2026-12-11 con «INFORME DE COSTO PARCELAR OK.xlsx» (hojas COSTO y LIQUIDACION): cruzar el costo
-- de cada producto y presentación con las ventas del informe de contabilidad (Indicadores PARCELAR).
--
--   1) CostosParcelarCargas: una fila por carga de la lista (quién, cuándo, archivo, fecha de la lista).
--      Solo la carga vigente tiene filas de detalle; las anteriores quedan como historial.
--   2) CostosParcelar: el detalle, una fila por producto y presentación (costo, precio de lista mayorista
--      y % de utilidad que trae la hoja LIQUIDACION). SIN auditoría por fila a propósito: el costo es un dato
--      sensible y audit_log guardaría el valor anterior de cada fila; lo auditado es la carga (que no trae costos).
--   3) cargar_costos_parcelar(p_carga, p_filas): reemplaza TODA la lista en una sola transacción.
--      SECURITY INVOKER (aplican las RLS) y además exige administrador si hay sesión.
--
-- Leer: administrador o el permiso 'dashboard_ventas_parcelar' (el mismo de «Indicadores PARCELAR»; no hay clave
-- nueva en usuario_modulos). Escribir: solo administrador.
-- Los datos NO van en el repositorio (el JS es público): se cargan desde la pestaña.
-- Aplicar con apply_migration ANTES de publicar el código. Rollback: create_costos_parcelar_rollback.sql
-- ============================================================

-- ── 1. Cargas ──
CREATE TABLE IF NOT EXISTS public."CostosParcelarCargas" (
  id                       bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  "Vigente"                boolean NOT NULL DEFAULT true,
  "Archivo"                text NOT NULL DEFAULT '',
  "Hoja"                   text NOT NULL DEFAULT '',
  "Fecha_Lista"            date,             -- fecha que trae la lista (celda de fecha sobre la tabla), si la trae
  "Filas"                  integer NOT NULL DEFAULT 0,
  "Productos"              integer NOT NULL DEFAULT 0,
  "creado_por"             uuid,
  "creado_por_nombre"      text,
  "creado_en"              timestamptz,
  "modificado_por"         uuid,
  "modificado_por_nombre"  text,
  "modificado_en"          timestamptz,
  CONSTRAINT cpc_archivo_corto CHECK (length("Archivo") <= 255 AND length("Hoja") <= 100)
);

COMMENT ON TABLE public."CostosParcelarCargas" IS
  'Cargas de la lista de costos de PARCELAR (Dashboard → Rentabilidad Parcelar). Una vigente; las anteriores quedan como historial. Solo administrador escribe.';

CREATE INDEX IF NOT EXISTS cpc_vigente_idx ON public."CostosParcelarCargas" ("Vigente");

-- ── 2. Detalle ──
CREATE TABLE IF NOT EXISTS public."CostosParcelar" (
  id                bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  "Carga_Id"        bigint NOT NULL REFERENCES public."CostosParcelarCargas"(id) ON DELETE CASCADE,
  "Linea"           text NOT NULL DEFAULT '',        -- línea según la lista (BIO ESTIMULANTES, COADYUDANTES…)
  "Producto"        text NOT NULL,                   -- nombre del producto según la lista (sin presentación)
  "Presentacion"    numeric NOT NULL,                -- litros o kilos por unidad (250 CC = 0,25 · LITRO/KILO = 1 · 4 LITROS = 4)
  "Presentacion_Txt" text NOT NULL DEFAULT '',       -- como se llama en la lista («250 CC», «LITRO/KILO», «4 LITROS»)
  "Costo"           numeric NOT NULL,                -- costo por unidad de esa presentación
  "Precio_Lista"    numeric,                         -- precio de lista (mayorista) de esa presentación, si la hoja lo trae
  "Pct_Utilidad"    numeric,                         -- % de utilidad de la lista, como fracción (0,30 = 30 %)
  CONSTRAINT cp_producto_valido CHECK (length(btrim("Producto")) BETWEEN 1 AND 200),
  CONSTRAINT cp_presentacion_pos CHECK ("Presentacion" > 0),
  CONSTRAINT cp_costo_pos CHECK ("Costo" > 0),
  CONSTRAINT cp_precio_pos CHECK ("Precio_Lista" IS NULL OR "Precio_Lista" > 0)
);

COMMENT ON TABLE public."CostosParcelar" IS
  'Costo por producto y presentación de la lista de costos de PARCELAR (una fila por producto y presentación). Se reemplaza completa con cargar_costos_parcelar(). Dato sensible: solo administrador y quien tenga dashboard_ventas_parcelar.';

CREATE UNIQUE INDEX IF NOT EXISTS cp_unico_idx
  ON public."CostosParcelar" ("Carga_Id", upper(btrim("Producto")), "Presentacion");
CREATE INDEX IF NOT EXISTS cp_carga_idx ON public."CostosParcelar" ("Carga_Id");

-- ── 3. Auditoría (solo de las cargas; no llevan costos) ──
DROP TRIGGER IF EXISTS trg_auditoria_row ON public."CostosParcelarCargas";
CREATE TRIGGER trg_auditoria_row
  BEFORE INSERT OR UPDATE ON public."CostosParcelarCargas"
  FOR EACH ROW EXECUTE FUNCTION set_auditoria_row();

DROP TRIGGER IF EXISTS trg_audit_log ON public."CostosParcelarCargas";
CREATE TRIGGER trg_audit_log
  AFTER INSERT OR UPDATE OR DELETE ON public."CostosParcelarCargas"
  FOR EACH ROW EXECUTE FUNCTION fn_audit_log();

-- ── 4. RLS (calcada de VentasParcelar) ──
ALTER TABLE public."CostosParcelarCargas" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."CostosParcelar" ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "CostosParcelarCargas_select" ON public."CostosParcelarCargas";
CREATE POLICY "CostosParcelarCargas_select" ON public."CostosParcelarCargas" FOR SELECT TO authenticated
  USING ((SELECT public.get_user_role()) = 'admin' OR (SELECT public.user_has_module('dashboard_ventas_parcelar')));
DROP POLICY IF EXISTS "CostosParcelarCargas_insert" ON public."CostosParcelarCargas";
CREATE POLICY "CostosParcelarCargas_insert" ON public."CostosParcelarCargas" FOR INSERT TO authenticated
  WITH CHECK ((SELECT public.get_user_role()) = 'admin');
DROP POLICY IF EXISTS "CostosParcelarCargas_update" ON public."CostosParcelarCargas";
CREATE POLICY "CostosParcelarCargas_update" ON public."CostosParcelarCargas" FOR UPDATE TO authenticated
  USING ((SELECT public.get_user_role()) = 'admin') WITH CHECK ((SELECT public.get_user_role()) = 'admin');
DROP POLICY IF EXISTS "CostosParcelarCargas_delete" ON public."CostosParcelarCargas";
CREATE POLICY "CostosParcelarCargas_delete" ON public."CostosParcelarCargas" FOR DELETE TO authenticated
  USING ((SELECT public.get_user_role()) = 'admin');

DROP POLICY IF EXISTS "CostosParcelar_select" ON public."CostosParcelar";
CREATE POLICY "CostosParcelar_select" ON public."CostosParcelar" FOR SELECT TO authenticated
  USING ((SELECT public.get_user_role()) = 'admin' OR (SELECT public.user_has_module('dashboard_ventas_parcelar')));
DROP POLICY IF EXISTS "CostosParcelar_insert" ON public."CostosParcelar";
CREATE POLICY "CostosParcelar_insert" ON public."CostosParcelar" FOR INSERT TO authenticated
  WITH CHECK ((SELECT public.get_user_role()) = 'admin');
DROP POLICY IF EXISTS "CostosParcelar_delete" ON public."CostosParcelar";
CREATE POLICY "CostosParcelar_delete" ON public."CostosParcelar" FOR DELETE TO authenticated
  USING ((SELECT public.get_user_role()) = 'admin');

-- Supabase le da ALL (con TRUNCATE, que se salta RLS) a toda tabla nueva de public: se deja lo mínimo.
REVOKE ALL ON public."CostosParcelarCargas" FROM PUBLIC, anon, authenticated;
REVOKE ALL ON public."CostosParcelar" FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public."CostosParcelarCargas" TO authenticated;
GRANT SELECT, INSERT, DELETE ON public."CostosParcelar" TO authenticated;
GRANT ALL ON public."CostosParcelarCargas" TO service_role;
GRANT ALL ON public."CostosParcelar" TO service_role;

-- ── 5. Carga: reemplaza la lista completa ──
-- p_carga: { Archivo, Hoja, Fecha_Lista }
-- p_filas: [{ Linea, Producto, Presentacion, Presentacion_Txt, Costo, Precio_Lista, Pct_Utilidad }]
-- Devuelve { carga_id, filas, productos, borradas }.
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
  -- Con sesión, solo el administrador (las RLS también lo exigen). Sin sesión = SQL directo / service role.
  IF auth.uid() IS NOT NULL AND public.get_user_role() IS DISTINCT FROM 'admin' THEN
    RAISE EXCEPTION 'Solo un administrador puede cargar la lista de costos de PARCELAR' USING ERRCODE = '42501';
  END IF;

  IF p_filas IS NULL OR jsonb_typeof(p_filas) <> 'array' OR jsonb_array_length(p_filas) = 0 THEN
    RAISE EXCEPTION 'El archivo no trae costos' USING ERRCODE = '22023';
  END IF;
  IF jsonb_array_length(p_filas) > 5000 THEN
    RAISE EXCEPTION 'Demasiadas filas (%): máximo 5.000 por carga', jsonb_array_length(p_filas) USING ERRCODE = '22023';
  END IF;

  -- Dos cargas a la vez: la segunda espera a la primera.
  PERFORM pg_advisory_xact_lock(hashtext('cargar_costos_parcelar'), 1);

  -- Con WHERE (todas las filas: Carga_Id es NOT NULL): la API de Supabase carga pg_safeupdate y rechaza un DELETE sin condición
  -- («DELETE requires a WHERE clause»; falló la 1.ª carga real el 2026-12-11 y se corrigió con cargar_costos_parcelar_delete_con_where).
  DELETE FROM public."CostosParcelar" WHERE "Carga_Id" IS NOT NULL;
  GET DIAGNOSTICS v_borradas = ROW_COUNT;
  UPDATE public."CostosParcelarCargas" SET "Vigente" = false WHERE "Vigente";

  SELECT count(DISTINCT upper(btrim(COALESCE(r."Producto", ''))))
    INTO v_productos
    FROM jsonb_to_recordset(p_filas) AS r("Producto" text);

  INSERT INTO public."CostosParcelarCargas" ("Vigente", "Archivo", "Hoja", "Fecha_Lista", "Filas", "Productos")
  VALUES (
    true,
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

  RETURN jsonb_build_object('carga_id', v_carga_id, 'filas', v_n, 'productos', v_productos, 'borradas', v_borradas);
END;
$$;

REVOKE ALL ON FUNCTION public.cargar_costos_parcelar(jsonb, jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.cargar_costos_parcelar(jsonb, jsonb) TO authenticated, service_role;

NOTIFY pgrst, 'reload schema';
