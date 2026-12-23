-- Un conteo de Inventario Físico genera a lo sumo un ajuste por empresa, fecha y producto.
-- Los ajustes manuales no quedan cubiertos (no llevan ese texto / motivo).
CREATE UNIQUE INDEX IF NOT EXISTS kardex_ajustes_conteo_unico
  ON public."KardexAjustes" ("Empresa", "Fecha", upper(regexp_replace(btrim("Producto"), '\s+', ' ', 'g')))
  WHERE "Observaciones" = 'Inventario fisico ' || "Fecha";

CREATE UNIQUE INDEX IF NOT EXISTS kardex_nc_conteo_unico
  ON public."KardexNC" ("Empresa", "Fecha", upper(regexp_replace(btrim("Producto"), '\s+', ' ', 'g')))
  WHERE "Motivo" = 'Ajuste inventario fisico';
