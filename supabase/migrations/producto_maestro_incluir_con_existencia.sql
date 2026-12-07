-- ============================================================
-- Pedidos: el comercial puede INCLUIR en el maestro un producto que no está pero SÍ tiene existencia
--
-- Pedido 2026-12-07 (continuación de producto_maestro_comercial.sql). Si el nombre que escribe un comercial
-- no está en maestro_productos pero el producto tiene existencia > 0 en alguna empresa del holding, la
-- pantalla le ofrece «➕ Incluir en el maestro». Decisiones del usuario:
--   * «Incluir» = agregarlo a maestro_productos (queda para todos). El trigger de producto_maestro_comercial
--     no cambia: una vez en el maestro, el producto pasa como cualquier otro.
--   * Basta con existencia > 0 en CUALQUIER empresa del holding (las de la tabla empresas menos GRANEL; Chía
--     Abagó no cuenta), no solo en la del pedido.
--   * Se avisa al administrador (campanita, módulo 'pedidos').
--
-- Existencia: el mismo cálculo que get_saldos_holding (Kardex / Reportes): _kx_movs('2026-09-01') desde el
-- primer «Saldo Inicial», agrupado por producto y empresa. Aquí se agrupa además por la clave del nombre (sin
-- tildes, mayúsculas ni espacios de más) y se toma la grafía más usada en los movimientos: ese es el nombre que
-- entra al maestro (así queda igual al del inventario).
--
-- Funciones:
--   _producto_clave(text)                       clave normalizada (la misma de producto_maestro_comercial).
--   _productos_existencia_holding()             interna: clave, nombre, empresa y saldo de cada producto.
--   productos_con_existencia_fuera_maestro()    lista para la pantalla (rol con permiso de pedidos).
--   incluir_producto_maestro_con_existencia(t)  valida existencia, inserta en el maestro y avisa al admin.
--
-- Aplicar con apply_migration ANTES de publicar el código (la pantalla llama a las dos RPC).
-- Reversión: producto_maestro_incluir_con_existencia_rollback.sql
-- ============================================================

CREATE OR REPLACE FUNCTION public._producto_clave(p text)
RETURNS text
LANGUAGE sql
IMMUTABLE PARALLEL SAFE
SET search_path = public
AS $$
  SELECT lower(btrim(regexp_replace(translate(coalesce(p, ''),
           'ÁÉÍÓÚÜÑáéíóúüñ', 'AEIOUUNaeiouun'), '\s+', ' ', 'g')))
$$;

CREATE OR REPLACE FUNCTION public._productos_existencia_holding()
RETURNS TABLE (clave text, producto text, empresa text, saldo numeric)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  WITH movs AS (
    SELECT * FROM public._kx_movs('2026-09-01')
  ),
  corte AS (
    SELECT min(m.fecha COLLATE "C") AS f
    FROM movs m
    WHERE m.modulo = 'Saldo Inicial'
      AND coalesce(m.fecha, '') <> ''
      AND upper(public._kx_trim(m.empresa)) <> 'GRANEL'
  ),
  holding AS (
    SELECT upper(btrim(e.nombre_completo)) AS emp, btrim(e.nombre_completo) AS nombre
    FROM public.empresas e
    WHERE upper(e.sigla) <> 'GRANEL'
  ),
  base AS (
    SELECT public._producto_clave(m.producto) AS clave, btrim(m.producto) AS producto, h.nombre AS empresa,
           m.signo * m.cantidad AS q
    FROM movs m
    CROSS JOIN corte c
    JOIN holding h ON h.emp = upper(public._kx_trim(m.empresa))
    WHERE m.producto <> ''
      AND (c.f IS NULL OR (coalesce(m.fecha, '') COLLATE "C") >= c.f)
  ),
  nombre AS (   -- la grafía más usada de cada clave en los movimientos
    SELECT DISTINCT ON (b.clave) b.clave, b.producto
    FROM base b
    GROUP BY b.clave, b.producto
    ORDER BY b.clave, count(*) DESC, b.producto
  )
  SELECT b.clave, n.producto, b.empresa, sum(b.q) AS saldo
  FROM base b
  JOIN nombre n ON n.clave = b.clave
  WHERE b.clave <> ''
  GROUP BY b.clave, n.producto, b.empresa
$$;

REVOKE ALL ON FUNCTION public._productos_existencia_holding() FROM PUBLIC, anon, authenticated;

-- Roles que registran pedidos / cotizaciones (los mismos que escriben en Pedidos).
CREATE OR REPLACE FUNCTION public.productos_con_existencia_fuera_maestro()
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_rol text := public.get_user_role();
  v_res jsonb;
BEGIN
  IF auth.uid() IS NULL OR v_rol IS NULL
     OR v_rol NOT IN ('admin', 'editor', 'contabilidad', 'gerente_iaso', 'remisionador', 'comercial') THEN
    RAISE EXCEPTION 'No autorizado' USING ERRCODE = '42501';
  END IF;

  SELECT coalesce(jsonb_agg(jsonb_build_object('producto', x.producto, 'total', x.total, 'por_empresa', x.por_empresa)
                            ORDER BY x.producto), '[]'::jsonb)
  INTO v_res
  FROM (
    SELECT min(e.producto) AS producto,
           sum(e.saldo) FILTER (WHERE e.saldo > 0) AS total,
           jsonb_object_agg(e.empresa, e.saldo) FILTER (WHERE e.saldo > 0) AS por_empresa
    FROM public._productos_existencia_holding() e
    WHERE NOT EXISTS (SELECT 1 FROM public.maestro_productos mp WHERE public._producto_clave(mp."Producto") = e.clave)
    GROUP BY e.clave
    HAVING bool_or(e.saldo > 0)
  ) x;

  RETURN v_res;
END;
$$;

REVOKE ALL ON FUNCTION public.productos_con_existencia_fuera_maestro() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.productos_con_existencia_fuera_maestro() TO authenticated;

CREATE OR REPLACE FUNCTION public.incluir_producto_maestro_con_existencia(p_producto text)
RETURNS jsonb
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_rol text := public.get_user_role();
  v_clave text := public._producto_clave(p_producto);
  v_existente text;
  v_nombre text;
  v_total numeric;
  v_por jsonb;
  v_txt text;
  v_quien text;
BEGIN
  IF v_uid IS NULL OR v_rol IS NULL
     OR v_rol NOT IN ('admin', 'editor', 'contabilidad', 'gerente_iaso', 'remisionador', 'comercial') THEN
    RAISE EXCEPTION 'No autorizado' USING ERRCODE = '42501';
  END IF;
  IF v_clave = '' THEN
    RAISE EXCEPTION 'Falta el producto.' USING ERRCODE = 'P0001';
  END IF;

  -- Dos personas incluyendo el mismo producto a la vez: una lo agrega, la otra lo encuentra.
  PERFORM pg_advisory_xact_lock(hashtext('maestro_productos:' || v_clave));

  SELECT mp."Producto" INTO v_existente
  FROM public.maestro_productos mp
  WHERE public._producto_clave(mp."Producto") = v_clave
  ORDER BY mp.id
  LIMIT 1;
  IF v_existente IS NOT NULL THEN
    RETURN jsonb_build_object('producto', v_existente, 'agregado', false);
  END IF;

  SELECT min(e.producto),
         sum(e.saldo) FILTER (WHERE e.saldo > 0),
         jsonb_object_agg(e.empresa, e.saldo) FILTER (WHERE e.saldo > 0)
  INTO v_nombre, v_total, v_por
  FROM public._productos_existencia_holding() e
  WHERE e.clave = v_clave;

  IF coalesce(v_total, 0) <= 0 THEN
    RAISE EXCEPTION 'El producto «%» no está en el maestro de productos y no tiene existencia en ninguna empresa del holding: elígelo de la lista o pide que lo creen en Productos.',
      btrim(p_producto)
      USING ERRCODE = 'P0001';
  END IF;

  INSERT INTO public.maestro_productos ("Producto") VALUES (v_nombre)
  ON CONFLICT ("Producto") DO NOTHING;

  -- Aviso a los administradores (nunca frena la inclusión).
  BEGIN
    SELECT string_agg(coalesce(em.sigla, k.key) || ' ' || regexp_replace(k.value, '\.0+$', '') || ' ud', ' · '
                      ORDER BY coalesce(em.sigla, k.key))
    INTO v_txt
    FROM jsonb_each_text(v_por) k
    LEFT JOIN public.empresas em ON upper(btrim(em.nombre_completo)) = upper(btrim(k.key));

    SELECT u.nombre INTO v_quien FROM public.usuarios u WHERE u.id = v_uid;

    INSERT INTO public.notificaciones (para_usuario_id, de_usuario_id, modulo, referencia, titulo, mensaje)
    SELECT a.id, v_uid, 'pedidos', NULL,
           '➕ Producto agregado al maestro: ' || v_nombre,
           coalesce(v_quien, 'Un usuario') || ' (' || v_rol || ') lo agregó desde Pedidos: no estaba en el maestro de productos y tiene existencia (' ||
           coalesce(v_txt, '') || ').'
    FROM public.usuarios a
    WHERE a.rol = 'admin' AND a.activo AND a.id <> v_uid;
  EXCEPTION WHEN OTHERS THEN
    RAISE WARNING 'incluir_producto_maestro_con_existencia: no se pudo avisar al administrador: %', SQLERRM;
  END;

  RETURN jsonb_build_object('producto', v_nombre, 'agregado', true, 'total', v_total, 'por_empresa', v_por);
END;
$$;

REVOKE ALL ON FUNCTION public.incluir_producto_maestro_con_existencia(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.incluir_producto_maestro_con_existencia(text) TO authenticated;

COMMENT ON FUNCTION public.incluir_producto_maestro_con_existencia(text) IS
  'Pedidos (rol comercial): agrega a maestro_productos un producto que no está pero tiene existencia > 0 en alguna empresa del holding (mismo cálculo que get_saldos_holding) y avisa al administrador. Pantalla: js/pedidos.js.';
