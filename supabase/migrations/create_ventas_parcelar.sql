-- ============================================================
-- Dashboard → «Indicadores PARCELAR»: ventas del sistema contable cargadas desde Excel.
--
-- Pedido 2026-12-07: ver en el Dashboard los indicadores de ventas de PARCELAR del año con el
-- «INFORME DE VENTAS» que exporta contabilidad (facturas FV, devoluciones DMC y notas crédito
-- NCCL, por vendedor, cliente, zona, unidad de negocio, clasificación y producto).
--
--   1) Permiso nuevo 'dashboard_ventas_parcelar' (SOLO VER) en el CHECK de usuario_modulos.
--      El administrador siempre lo tiene (user_has_module() devuelve true para el rol admin).
--      La lista es la VIGENTE en producción al 2026-12-07 (incluye 'crm', los 'prod_*' y los de
--      vencimientos de vehículos): no quitar ninguna.
--   2) VentasParcelarCargas: una fila por carga de Excel (quién, cuándo, archivo, totales). Solo la
--      carga vigente de cada año tiene filas; las anteriores quedan como historial.
--   3) VentasParcelar: el detalle (una fila por línea del Excel, sin los subtotales). SIN auditoría
--      por fila a propósito: cada carga reemplaza ~3.000 filas y llenaría audit_log; lo auditado es la carga.
--   4) cargar_ventas_parcelar(p_carga, p_filas): reemplaza TODO el año en una sola transacción.
--      SECURITY INVOKER (aplican las RLS) y además exige administrador si hay sesión.
--
-- Leer: administrador o permiso 'dashboard_ventas_parcelar'. Escribir: solo administrador.
-- Los datos NO van en el repositorio (el JS es público): se cargan desde la pestaña.
-- Aplicar con apply_migration ANTES de publicar el código. Rollback: create_ventas_parcelar_rollback.sql
-- ============================================================

-- ── 1. Permiso ──
ALTER TABLE public.usuario_modulos
  DROP CONSTRAINT IF EXISTS usuario_modulos_modulo_check;

ALTER TABLE public.usuario_modulos
  ADD CONSTRAINT usuario_modulos_modulo_check
  CHECK (modulo IN (
    'bodegas_consignacion','cartera','clientes','crm','dashboard','dashboard_rentabilidad','dashboard_ventas_parcelar',
    'devoluciones','ingresos','inventario','kardex','legalizacion_gastos','legalizacion_gastos_aprobar','lista_precios',
    'muestras','muestras_aprobar','notificaciones','ordenes','ordenes_aprobar','pedidos','pedidos_editar_cantidad',
    'prod_ajustes','prod_compras','prod_consumos_detalle','prod_costos','prod_custodia','prod_entregas',
    'prod_formulas','prod_indicadores','prod_inventario','prod_kardex','prod_maestros','prod_mp_nombres',
    'prod_ordenes','prod_pnc','prod_recepciones','prod_traslados','productos','reabastecimiento','reenvases',
    'reportes','solicitudes_mercadeo','solicitudes_mercadeo_aprobar','vehiculos_vencimientos','vehiculos_vencimientos_editar'
  ));

-- ── 2. Cargas ──
CREATE TABLE IF NOT EXISTS public."VentasParcelarCargas" (
  id                       bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  "Anio"                   integer NOT NULL,
  "Vigente"                boolean NOT NULL DEFAULT true,
  "Archivo"                text NOT NULL DEFAULT '',
  "Hoja"                   text NOT NULL DEFAULT '',
  "Fecha_Desde"            date,             -- primera y última fecha de las filas cargadas
  "Fecha_Hasta"            date,
  "Corte_Hasta"            date,             -- último día incluido (lo posterior del archivo se omitió)
  "Filas"                  integer NOT NULL DEFAULT 0,
  "Filas_Omitidas"         integer NOT NULL DEFAULT 0,   -- líneas del archivo posteriores al corte
  "Valor_Neto"             numeric NOT NULL DEFAULT 0,
  "Valor_Facturado"        numeric NOT NULL DEFAULT 0,
  "Total_Archivo"          numeric,          -- «Total general» que trae el Excel (si lo trae), para cuadrar
  "creado_por"             uuid,
  "creado_por_nombre"      text,
  "creado_en"              timestamptz,
  "modificado_por"         uuid,
  "modificado_por_nombre"  text,
  "modificado_en"          timestamptz,
  CONSTRAINT vpc_anio_valido    CHECK ("Anio" BETWEEN 2000 AND 2100),
  CONSTRAINT vpc_archivo_corto  CHECK (length("Archivo") <= 255 AND length("Hoja") <= 100)
);

COMMENT ON TABLE public."VentasParcelarCargas" IS
  'Cargas del informe de ventas de PARCELAR (Dashboard → Indicadores PARCELAR). Una vigente por año; las anteriores quedan como historial. Solo administrador.';

CREATE INDEX IF NOT EXISTS vpc_anio_idx ON public."VentasParcelarCargas" ("Anio", "Vigente");

-- ── 3. Detalle ──
CREATE TABLE IF NOT EXISTS public."VentasParcelar" (
  id                bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  "Carga_Id"        bigint NOT NULL REFERENCES public."VentasParcelarCargas"(id) ON DELETE CASCADE,
  "Anio"            integer NOT NULL,
  "Fecha"           date NOT NULL,
  "Vendedor"        text NOT NULL DEFAULT '',
  "Cliente"         text NOT NULL DEFAULT '',
  "Zona"            text NOT NULL DEFAULT '',
  "Unidad_Negocio"  text NOT NULL DEFAULT '',
  "Clasificacion"   text NOT NULL DEFAULT '',
  "Documento"       text NOT NULL DEFAULT '',
  "Tipo_Documento"  text NOT NULL DEFAULT '',   -- prefijo del documento: FV, DMC, NCCL…
  "Producto"        text NOT NULL DEFAULT '',
  "Cantidad"        numeric NOT NULL DEFAULT 0,
  "Presentacion"    numeric,                    -- litros por unidad (vacío en lo que no es líquido)
  "Litros"          numeric,
  "Valor"           numeric NOT NULL DEFAULT 0,
  CONSTRAINT vp_anio_fecha CHECK ("Anio" = EXTRACT(YEAR FROM "Fecha")::int)
);

COMMENT ON TABLE public."VentasParcelar" IS
  'Detalle del informe de ventas de PARCELAR (una fila por línea del Excel, sin subtotales). Se reemplaza el año completo con cargar_ventas_parcelar(). Solo administrador escribe.';

CREATE INDEX IF NOT EXISTS vp_anio_idx  ON public."VentasParcelar" ("Anio");
CREATE INDEX IF NOT EXISTS vp_carga_idx ON public."VentasParcelar" ("Carga_Id");

-- ── 4. Auditoría (solo de las cargas) ──
DROP TRIGGER IF EXISTS trg_auditoria_row ON public."VentasParcelarCargas";
CREATE TRIGGER trg_auditoria_row
  BEFORE INSERT OR UPDATE ON public."VentasParcelarCargas"
  FOR EACH ROW EXECUTE FUNCTION set_auditoria_row();

DROP TRIGGER IF EXISTS trg_audit_log ON public."VentasParcelarCargas";
CREATE TRIGGER trg_audit_log
  AFTER INSERT OR UPDATE OR DELETE ON public."VentasParcelarCargas"
  FOR EACH ROW EXECUTE FUNCTION fn_audit_log();

-- ── 5. RLS ──
ALTER TABLE public."VentasParcelarCargas" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."VentasParcelar" ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "VentasParcelarCargas_select" ON public."VentasParcelarCargas";
CREATE POLICY "VentasParcelarCargas_select" ON public."VentasParcelarCargas" FOR SELECT TO authenticated
  USING ((SELECT public.get_user_role()) = 'admin' OR (SELECT public.user_has_module('dashboard_ventas_parcelar')));
DROP POLICY IF EXISTS "VentasParcelarCargas_insert" ON public."VentasParcelarCargas";
CREATE POLICY "VentasParcelarCargas_insert" ON public."VentasParcelarCargas" FOR INSERT TO authenticated
  WITH CHECK ((SELECT public.get_user_role()) = 'admin');
DROP POLICY IF EXISTS "VentasParcelarCargas_update" ON public."VentasParcelarCargas";
CREATE POLICY "VentasParcelarCargas_update" ON public."VentasParcelarCargas" FOR UPDATE TO authenticated
  USING ((SELECT public.get_user_role()) = 'admin') WITH CHECK ((SELECT public.get_user_role()) = 'admin');
DROP POLICY IF EXISTS "VentasParcelarCargas_delete" ON public."VentasParcelarCargas";
CREATE POLICY "VentasParcelarCargas_delete" ON public."VentasParcelarCargas" FOR DELETE TO authenticated
  USING ((SELECT public.get_user_role()) = 'admin');

DROP POLICY IF EXISTS "VentasParcelar_select" ON public."VentasParcelar";
CREATE POLICY "VentasParcelar_select" ON public."VentasParcelar" FOR SELECT TO authenticated
  USING ((SELECT public.get_user_role()) = 'admin' OR (SELECT public.user_has_module('dashboard_ventas_parcelar')));
DROP POLICY IF EXISTS "VentasParcelar_insert" ON public."VentasParcelar";
CREATE POLICY "VentasParcelar_insert" ON public."VentasParcelar" FOR INSERT TO authenticated
  WITH CHECK ((SELECT public.get_user_role()) = 'admin');
DROP POLICY IF EXISTS "VentasParcelar_delete" ON public."VentasParcelar";
CREATE POLICY "VentasParcelar_delete" ON public."VentasParcelar" FOR DELETE TO authenticated
  USING ((SELECT public.get_user_role()) = 'admin');

-- authenticated también: Supabase le da ALL (con TRUNCATE, que se salta RLS) a toda tabla nueva de public.
REVOKE ALL ON public."VentasParcelarCargas" FROM PUBLIC, anon, authenticated;
REVOKE ALL ON public."VentasParcelar" FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public."VentasParcelarCargas" TO authenticated;
GRANT SELECT, INSERT, DELETE ON public."VentasParcelar" TO authenticated;
GRANT ALL ON public."VentasParcelarCargas" TO service_role;
GRANT ALL ON public."VentasParcelar" TO service_role;

-- ── 6. Carga: reemplaza el año completo ──
-- p_carga: { Anio, Archivo, Hoja, Corte_Hasta, Filas_Omitidas, Total_Archivo }
-- p_filas: [{ Fecha, Vendedor, Cliente, Zona, Unidad_Negocio, Clasificacion, Documento, Tipo_Documento,
--             Producto, Cantidad, Presentacion, Litros, Valor }]
-- Devuelve { carga_id, anio, filas, valor_neto, valor_facturado, borradas }.
CREATE OR REPLACE FUNCTION public.cargar_ventas_parcelar(p_carga jsonb, p_filas jsonb)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public
AS $$
DECLARE
  v_anio      integer;
  v_carga_id  bigint;
  v_n         integer;
  v_otro_anio integer;
  v_borradas  integer;
  v_neto      numeric;
  v_fact      numeric;
  v_desde     date;
  v_hasta     date;
BEGIN
  -- Con sesión, solo el administrador (las RLS también lo exigen). Sin sesión = SQL directo / service role.
  IF auth.uid() IS NOT NULL AND public.get_user_role() IS DISTINCT FROM 'admin' THEN
    RAISE EXCEPTION 'Solo un administrador puede cargar las ventas de PARCELAR' USING ERRCODE = '42501';
  END IF;

  IF p_filas IS NULL OR jsonb_typeof(p_filas) <> 'array' OR jsonb_array_length(p_filas) = 0 THEN
    RAISE EXCEPTION 'El archivo no trae líneas de venta' USING ERRCODE = '22023';
  END IF;
  IF jsonb_array_length(p_filas) > 100000 THEN
    RAISE EXCEPTION 'Demasiadas líneas (%): máximo 100.000 por carga', jsonb_array_length(p_filas) USING ERRCODE = '22023';
  END IF;

  v_anio := NULLIF(p_carga->>'Anio', '')::integer;
  IF v_anio IS NULL THEN
    RAISE EXCEPTION 'Falta el año de la carga' USING ERRCODE = '22023';
  END IF;

  SELECT EXTRACT(YEAR FROM (x->>'Fecha')::date)::int INTO v_otro_anio
    FROM jsonb_array_elements(p_filas) x
   WHERE x->>'Fecha' IS NULL OR EXTRACT(YEAR FROM (x->>'Fecha')::date)::int <> v_anio
   LIMIT 1;
  IF FOUND THEN
    RAISE EXCEPTION 'Todas las líneas deben ser de %: hay líneas sin fecha o de otro año (%)', v_anio, COALESCE(v_otro_anio::text, 'sin fecha')
      USING ERRCODE = '22023';
  END IF;

  -- Dos cargas a la vez del mismo año: la segunda espera a la primera.
  PERFORM pg_advisory_xact_lock(hashtext('cargar_ventas_parcelar'), v_anio);

  DELETE FROM public."VentasParcelar" WHERE "Anio" = v_anio;
  GET DIAGNOSTICS v_borradas = ROW_COUNT;
  UPDATE public."VentasParcelarCargas" SET "Vigente" = false WHERE "Anio" = v_anio AND "Vigente";

  -- Totales de lo que llega (la carga se crea ya con ellos: sin un UPDATE posterior que la marque «modificada»).
  SELECT COALESCE(SUM(COALESCE(r."Valor", 0)), 0),
         COALESCE(SUM(COALESCE(r."Valor", 0)) FILTER (WHERE upper(btrim(COALESCE(r."Tipo_Documento", ''))) = 'FV'), 0),
         MIN(r."Fecha"), MAX(r."Fecha")
    INTO v_neto, v_fact, v_desde, v_hasta
    FROM jsonb_to_recordset(p_filas) AS r("Fecha" date, "Tipo_Documento" text, "Valor" numeric);

  INSERT INTO public."VentasParcelarCargas"
    ("Anio", "Vigente", "Archivo", "Hoja", "Fecha_Desde", "Fecha_Hasta", "Corte_Hasta", "Filas", "Filas_Omitidas",
     "Valor_Neto", "Valor_Facturado", "Total_Archivo")
  VALUES (
    v_anio, true,
    left(COALESCE(p_carga->>'Archivo', ''), 255),
    left(COALESCE(p_carga->>'Hoja', ''), 100),
    v_desde, v_hasta,
    NULLIF(p_carga->>'Corte_Hasta', '')::date,
    jsonb_array_length(p_filas),
    COALESCE(NULLIF(p_carga->>'Filas_Omitidas', '')::integer, 0),
    v_neto, v_fact,
    NULLIF(p_carga->>'Total_Archivo', '')::numeric
  )
  RETURNING id INTO v_carga_id;

  INSERT INTO public."VentasParcelar"
    ("Carga_Id", "Anio", "Fecha", "Vendedor", "Cliente", "Zona", "Unidad_Negocio", "Clasificacion",
     "Documento", "Tipo_Documento", "Producto", "Cantidad", "Presentacion", "Litros", "Valor")
  SELECT v_carga_id, v_anio, r."Fecha",
         left(btrim(COALESCE(r."Vendedor", '')), 200), left(btrim(COALESCE(r."Cliente", '')), 300),
         left(btrim(COALESCE(r."Zona", '')), 120), left(btrim(COALESCE(r."Unidad_Negocio", '')), 120),
         left(btrim(COALESCE(r."Clasificacion", '')), 120), left(btrim(COALESCE(r."Documento", '')), 60),
         left(btrim(COALESCE(r."Tipo_Documento", '')), 20), left(btrim(COALESCE(r."Producto", '')), 300),
         COALESCE(r."Cantidad", 0), r."Presentacion", r."Litros", COALESCE(r."Valor", 0)
    FROM jsonb_to_recordset(p_filas) AS r(
      "Fecha" date, "Vendedor" text, "Cliente" text, "Zona" text, "Unidad_Negocio" text, "Clasificacion" text,
      "Documento" text, "Tipo_Documento" text, "Producto" text, "Cantidad" numeric, "Presentacion" numeric,
      "Litros" numeric, "Valor" numeric);
  GET DIAGNOSTICS v_n = ROW_COUNT;

  RETURN jsonb_build_object('carga_id', v_carga_id, 'anio', v_anio, 'filas', v_n,
                            'valor_neto', v_neto, 'valor_facturado', v_fact, 'borradas', v_borradas);
END;
$$;

REVOKE ALL ON FUNCTION public.cargar_ventas_parcelar(jsonb, jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.cargar_ventas_parcelar(jsonb, jsonb) TO authenticated, service_role;

NOTIFY pgrst, 'reload schema';
