-- ============================================================
-- ROLLBACK de vehiculos_vencimientos_aviso_diario.sql
-- Vuelve a los escalones 30, 15, 7, 3 y 0 días y al texto anterior de la campanita
-- («N vence(n) en 7 días o menos»). Las marcas ya guardadas con 6, 5, 4, 2 o 1 no estorban: con la
-- regla anterior el documento vuelve a avisar en el siguiente escalón (3 o 0).
-- No borra los avisos ya enviados.
-- ============================================================

CREATE OR REPLACE FUNCTION public.vv_umbral(p_dias int)
RETURNS int
LANGUAGE sql
IMMUTABLE
SET search_path TO 'public'
AS $$
  SELECT CASE
    WHEN p_dias < 0   THEN -1
    WHEN p_dias = 0   THEN 0
    WHEN p_dias <= 3  THEN 3
    WHEN p_dias <= 7  THEN 7
    WHEN p_dias <= 15 THEN 15
    WHEN p_dias <= 30 THEN 30
  END
$$;

CREATE OR REPLACE FUNCTION public.vv_avisar_campana()
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  v_hoy    date := (now() AT TIME ZONE 'America/Bogota')::date;
  v_ids    bigint[];
  v_total  int;
  v_venc   int;
  v_7      int;
  v_30     int;
  v_placas text;
  v_titulo text;
  v_msg    text;
  v_n      int := 0;
BEGIN
  SELECT array_agg(p.doc_id),
         count(*),
         count(*) FILTER (WHERE p.dias < 0),
         count(*) FILTER (WHERE p.dias BETWEEN 0 AND 7),
         count(*) FILTER (WHERE p.dias > 7),
         string_agg(DISTINCT p.placa, ', ' ORDER BY p.placa)
    INTO v_ids, v_total, v_venc, v_7, v_30, v_placas
    FROM public.vv_pendientes_campana() p;

  IF coalesce(v_total, 0) = 0 THEN
    RETURN 0;
  END IF;

  v_titulo := left('Documentos por revisar: ' || v_placas, 200);
  v_msg := concat_ws(' · ',
    CASE WHEN v_venc > 0 THEN v_venc || CASE WHEN v_venc = 1 THEN ' documento vencido' ELSE ' documentos vencidos' END END,
    CASE WHEN v_7    > 0 THEN v_7    || CASE WHEN v_7    = 1 THEN ' vence' ELSE ' vencen' END || ' en 7 días o menos' END,
    CASE WHEN v_30   > 0 THEN v_30   || CASE WHEN v_30   = 1 THEN ' vence' ELSE ' vencen' END || ' en los próximos 30 días' END
  );

  INSERT INTO public.notificaciones (para_usuario_id, de_usuario_id, modulo, referencia, titulo, mensaje)
  SELECT u.id, NULL, 'vehiculos', NULL, v_titulo, v_msg
    FROM public.usuarios u
   WHERE u.activo = true
     AND (u.rol = 'admin'
          OR EXISTS (SELECT 1 FROM public.usuario_modulos m
                      WHERE m.usuario_id = u.id AND m.modulo = 'vehiculos_vencimientos'));
  GET DIAGNOSTICS v_n = ROW_COUNT;

  IF v_n > 0 THEN
    INSERT INTO public."VehiculosVencimientosEstadoCampana" (doc_id, ultimo_umbral, ultimo_aviso)
    SELECT d.id, public.vv_umbral(d."Fecha_Vencimiento" - v_hoy), v_hoy
      FROM public."VehiculosVencimientosDocs" d
     WHERE d.id = ANY (v_ids)
       AND public.vv_umbral(d."Fecha_Vencimiento" - v_hoy) IS NOT NULL
    ON CONFLICT (doc_id) DO UPDATE
       SET ultimo_umbral = EXCLUDED.ultimo_umbral, ultimo_aviso = EXCLUDED.ultimo_aviso;
  END IF;

  RETURN v_n;
END;
$$;

REVOKE ALL ON FUNCTION public.vv_umbral(int)      FROM public, anon, authenticated;
REVOKE ALL ON FUNCTION public.vv_avisar_campana() FROM public, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.vv_umbral(int)      TO service_role;
GRANT EXECUTE ON FUNCTION public.vv_avisar_campana() TO service_role;

COMMENT ON TABLE public."VehiculosVencimientosEstadoCampana" IS
  'Último escalón avisado por la campanita del panel, por documento. Independiente del de WhatsApp (VehiculosVencimientosEstado). Lo escribe solo vv_avisar_campana y se borra al cambiar la fecha del documento.';

-- ============================================================
-- FIN rollback vehiculos_vencimientos_aviso_diario
-- ============================================================
