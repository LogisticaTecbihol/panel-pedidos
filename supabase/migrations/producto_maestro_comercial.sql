-- ============================================================
-- Pedidos y Cotizaciones: el rol COMERCIAL solo puede usar productos del maestro (maestro_productos)
--
-- Pedido 2026-12-07. Cuando un usuario con rol «comercial» registra los productos de un pedido (Nuevo
-- Pedido, Nuevo Traslado, «Agregar línea», «Editar», el nombre en el detalle de la orden) o de una
-- cotización, el nombre del producto tiene que existir en maestro_productos. La pantalla (js/pedidos.js,
-- bloque «Rol comercial: el producto debe salir del maestro») ya lo valida; esto es el candado en la base
-- para que no se pueda saltar por otra vía.
--
-- Reglas:
--   * Solo aplica si get_user_role() = 'comercial'. Los demás roles siguen como siempre (escriben libre y
--     el panel agrega el nombre nuevo al maestro). SQL directo / service role (sin sesión) no se valida.
--   * Se compara sin tildes, sin mayúsculas y con los espacios colapsados (mismo criterio que la columna
--     "Producto_Clave" de CostosProducto / ClasificacionProducto).
--   * INSERT: siempre se valida. UPDATE: solo si el nombre CAMBIÓ (con ese mismo criterio). Así las líneas
--     ya guardadas con un nombre que no está en el maestro (hoy 44, casi todas de pedidos cerrados) se
--     siguen pudiendo editar en lo demás (cantidad, entregas, estado) sin tocar el producto.
--   * Un producto vacío también se rechaza (no está en el maestro).
--   * CotizacionLineas se reemplaza completa en cada edición (guardar_cotizacion), así que ahí toda línea se
--     valida al guardar: una cotización con un nombre fuera del maestro hay que corregirla para volver a
--     guardarla. Hoy la única cotización (18 líneas) tiene todos sus productos en el maestro.
--
-- Aplicar con apply_migration (MCP). Es independiente del código: puede ir antes o después de publicarlo.
-- Reversión: producto_maestro_comercial_rollback.sql
-- ============================================================

CREATE OR REPLACE FUNCTION public.fn_producto_en_maestro_comercial()
RETURNS trigger
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public
AS $$
DECLARE
  v_clave text;
BEGIN
  IF public.get_user_role() IS DISTINCT FROM 'comercial' THEN
    RETURN NEW;
  END IF;

  v_clave := lower(btrim(regexp_replace(translate(coalesce(NEW."Producto", ''),
               'ÁÉÍÓÚÜÑáéíóúüñ', 'AEIOUUNaeiouun'), '\s+', ' ', 'g')));

  IF TG_OP = 'UPDATE' AND v_clave = lower(btrim(regexp_replace(translate(coalesce(OLD."Producto", ''),
       'ÁÉÍÓÚÜÑáéíóúüñ', 'AEIOUUNaeiouun'), '\s+', ' ', 'g'))) THEN
    RETURN NEW;   -- el nombre no cambió
  END IF;

  IF v_clave = '' THEN
    RAISE EXCEPTION 'Falta el producto: elígelo de la lista del maestro de productos.'
      USING ERRCODE = 'P0001';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM public.maestro_productos m
    WHERE lower(btrim(regexp_replace(translate(coalesce(m."Producto", ''),
            'ÁÉÍÓÚÜÑáéíóúüñ', 'AEIOUUNaeiouun'), '\s+', ' ', 'g'))) = v_clave
  ) THEN
    RAISE EXCEPTION 'El producto «%» no está en el maestro de productos: elígelo de la lista. Si es un producto nuevo, pide que lo creen en Productos.',
      btrim(NEW."Producto")
      USING ERRCODE = 'P0001';
  END IF;

  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.fn_producto_en_maestro_comercial() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_pedidos_producto_maestro ON public."Pedidos";
CREATE TRIGGER trg_pedidos_producto_maestro
  BEFORE INSERT OR UPDATE OF "Producto" ON public."Pedidos"
  FOR EACH ROW EXECUTE FUNCTION public.fn_producto_en_maestro_comercial();

DROP TRIGGER IF EXISTS trg_cotizacion_lineas_producto_maestro ON public."CotizacionLineas";
CREATE TRIGGER trg_cotizacion_lineas_producto_maestro
  BEFORE INSERT OR UPDATE OF "Producto" ON public."CotizacionLineas"
  FOR EACH ROW EXECUTE FUNCTION public.fn_producto_en_maestro_comercial();

COMMENT ON FUNCTION public.fn_producto_en_maestro_comercial() IS
  'Rol comercial: el Producto de Pedidos y CotizacionLineas debe existir en maestro_productos (sin tildes/mayúsculas/espacios de más). INSERT siempre; UPDATE solo si el nombre cambió. Pantalla: js/pedidos.js.';
