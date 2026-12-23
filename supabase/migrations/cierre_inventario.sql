-- Cierre de inventario por fechas (pedido 2026-12-23).
-- Mientras hoy (hora de Bogotá) esté entre "Desde" y "Hasta" de una fila de "CierreInventario",
-- solo un administrador (o SQL / service role / cron, sin sesión) puede mover inventario.
-- Se siguen creando pedidos sin remisión, facturando, apartando y editando/anulando pedidos sin remisiones.
-- Para abrir antes o ampliar: cambiar "Hasta" (o borrar la fila). No requiere publicar código.

CREATE TABLE IF NOT EXISTS public."CierreInventario" (
  id        bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  "Desde"   date NOT NULL,
  "Hasta"   date NOT NULL,
  "Nota"    text NOT NULL DEFAULT '',
  creado_en timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT cierre_inventario_rango CHECK ("Hasta" >= "Desde")
);
ALTER TABLE public."CierreInventario" ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public."CierreInventario" FROM anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public."CierreInventario" TO authenticated;
DROP POLICY IF EXISTS cierre_inv_admin ON public."CierreInventario";
CREATE POLICY cierre_inv_admin ON public."CierreInventario" FOR ALL TO authenticated
  USING (public.get_user_role() = 'admin') WITH CHECK (public.get_user_role() = 'admin');

INSERT INTO public."CierreInventario" ("Desde", "Hasta", "Nota")
SELECT '2026-12-23', '2027-01-13', 'Receso de fin de año: se regresa el 14 de enero de 2027'
WHERE NOT EXISTS (SELECT 1 FROM public."CierreInventario" WHERE "Desde" = '2026-12-23');

-- Cierre vigente hoy (para la pantalla): {desde, hasta, exento} o null.
CREATE OR REPLACE FUNCTION public.cierre_inventario_vigente()
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public' AS $$
  SELECT jsonb_build_object('desde', c."Desde", 'hasta', c."Hasta",
                            'exento', coalesce(public.get_user_role() = 'admin', false))
    FROM public."CierreInventario" c
   WHERE (now() AT TIME ZONE 'America/Bogota')::date BETWEEN c."Desde" AND c."Hasta"
   ORDER BY c."Hasta" DESC LIMIT 1
$$;
REVOKE ALL ON FUNCTION public.cierre_inventario_vigente() FROM public, anon;
GRANT EXECUTE ON FUNCTION public.cierre_inventario_vigente() TO authenticated;

-- Lanza el error si hay cierre vigente y quien escribe es un usuario que no es administrador.
CREATE OR REPLACE FUNCTION public._cierre_inventario_exigir_abierto()
RETURNS void LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE v_hasta date;
BEGIN
  IF auth.uid() IS NULL OR coalesce(public.get_user_role() = 'admin', false) THEN RETURN; END IF;
  SELECT max("Hasta") INTO v_hasta FROM public."CierreInventario"
   WHERE (now() AT TIME ZONE 'America/Bogota')::date BETWEEN "Desde" AND "Hasta";
  IF v_hasta IS NOT NULL THEN
    RAISE EXCEPTION 'Cierre de inventario: no se pueden registrar movimientos hasta el %. Se reanuda el %.',
      to_char(v_hasta, 'DD/MM/YYYY'), to_char(v_hasta + 1, 'DD/MM/YYYY');
  END IF;
END $$;
REVOKE ALL ON FUNCTION public._cierre_inventario_exigir_abierto() FROM public, anon, authenticated;

CREATE OR REPLACE FUNCTION public.fn_cierre_inventario()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE
  o jsonb := CASE WHEN TG_OP <> 'INSERT' THEN to_jsonb(OLD) END;
  n jsonb := CASE WHEN TG_OP <> 'DELETE' THEN to_jsonb(NEW) END;
  libres text[];
  mueve boolean := true;
BEGIN
  IF TG_TABLE_NAME = 'Pedidos' THEN
    IF TG_OP = 'INSERT' THEN
      mueve := coalesce(n->>'Remisiones', '') <> '' OR coalesce((n->>'Cant_Entregada')::numeric, 0) <> 0;
    ELSIF TG_OP = 'DELETE' THEN
      mueve := coalesce(o->>'Remisiones', '') <> '' OR coalesce((o->>'Cant_Entregada')::numeric, 0) <> 0;
    ELSE
      mueve := coalesce(n->>'Remisiones', '') <> coalesce(o->>'Remisiones', '')
        OR coalesce((n->>'Cant_Entregada')::numeric, 0) <> coalesce((o->>'Cant_Entregada')::numeric, 0)
        OR (coalesce(o->>'Remisiones', '') <> '' AND (
              (n->>'Producto') IS DISTINCT FROM (o->>'Producto')
           OR (n->>'Presentacion') IS DISTINCT FROM (o->>'Presentacion')
           OR (n->>'Nombre_Empresa') IS DISTINCT FROM (o->>'Nombre_Empresa')
           OR (n->>'Cantidad') IS DISTINCT FROM (o->>'Cantidad')
           OR (n->>'Historico') IS DISTINCT FROM (o->>'Historico')
           OR (coalesce(n->>'Estado_2', '') = 'Anulado') <> (coalesce(o->>'Estado_2', '') = 'Anulado')));
    END IF;
  ELSIF TG_TABLE_NAME = 'EntregasPedido' AND TG_OP = 'UPDATE' THEN
    -- Facturar no mueve inventario.
    libres := ARRAY['num_factura','fecha_factura','modificado_por','modificado_por_nombre','modificado_en'];
    mueve := (n - libres) <> (o - libres);
  ELSIF TG_TABLE_NAME = 'OrdenesCompra' AND TG_OP = 'UPDATE' THEN
    libres := ARRAY['num_factura_destino','fecha_factura_destino','num_factura_origen','fecha_factura_origen',
                    'modificado_por','modificado_por_nombre','modificado_en'];
    mueve := (n - libres) <> (o - libres);
    -- Anular una OC sin remisiones (p. ej. al anular su pedido) no mueve inventario.
    IF mueve AND n->>'Estado' = 'Anulada'
       AND coalesce(o->>'Remision', '') = '' AND coalesce(o->>'Remision_Origen', '') = '' THEN
      libres := libres || ARRAY['Estado','Observaciones'];
      mueve := (n - libres) <> (o - libres);
    END IF;
  END IF;

  IF mueve THEN PERFORM public._cierre_inventario_exigir_abierto(); END IF;
  IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.fn_cierre_inventario() FROM public, anon, authenticated;

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY[
    'Pedidos','EntregasPedido','OrdenesCompra','Ingresos','Reenvases','SolicitudMuestras','Devoluciones',
    'CambiosMercancia','KardexAjustes','KardexNC','InventarioFisico','Inventario','RemisionesAnuladas',
    'consecutivos_remisiones','BodegaMovimientos','BodegaTraslados','BodegaConteos','BodegaConteoLineas',
    'BodegaSolicitudes']
  LOOP
    EXECUTE format('DROP TRIGGER IF EXISTS trg_aa_cierre_inventario ON public.%I', t);
    EXECUTE format('CREATE TRIGGER trg_aa_cierre_inventario BEFORE INSERT OR UPDATE OR DELETE ON public.%I '
                   'FOR EACH ROW EXECUTE FUNCTION public.fn_cierre_inventario()', t);
  END LOOP;
END $$;
