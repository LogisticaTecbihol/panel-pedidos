-- ============================================================
-- Vencimientos de vehículos: aviso DIARIO en la última semana antes de vencer
--
-- Pedido 2026-12-11. El SOAT de HKT455 (vence el 17/12) avisó el 10/12 a 7 días y el 11/12 (6 días)
-- no avisó, porque los escalones eran 30, 15, 7, 3 y 0. Decisiones del usuario:
--   * Desde 7 días antes y hasta el día en que vence, el documento avisa TODOS LOS DÍAS
--     (7, 6, 5, 4, 3, 2, 1 y 0). Siguen los escalones de 30 y 15 días.
--   * Ya vencido, sigue el recordatorio SEMANAL de siempre (no diario).
--   * El mensaje de la campanita dice cuántos días faltan a cada documento de la última semana:
--     «HKT455 SOAT vence en 6 días (17/12)», «… vence mañana (…)», «… vence hoy (…)».
--
-- Cómo: vv_umbral devuelve los días que faltan cuando son 0–7, así que cada día es un escalón nuevo
-- (vv_pendientes y vv_pendientes_campana ya avisan cuando el escalón de hoy es MENOR que el último
-- avisado; si el cron falla un día, al siguiente se avisa con los días de ese día). vv_umbral la usan
-- los DOS canales, así que WhatsApp (hoy apagado, cron id 3) también avisará a diario al reactivarse.
-- Solo se cambian vv_umbral y el texto de vv_avisar_campana; tablas, permisos y cron no cambian.
-- CREATE OR REPLACE conserva los permisos de las funciones.
--
-- Idempotente. Aplicar con apply_migration. Rollback: vehiculos_vencimientos_aviso_diario_rollback.sql
-- Fecha: 2026-12-11
-- ============================================================


-- ── 1. Escalón de un documento según los días que faltan (negativo = ya venció; NULL = faltan más de 30) ──
-- -1 = vencido · 0–7 = los días que faltan (un escalón por día) · 15 · 30
CREATE OR REPLACE FUNCTION public.vv_umbral(p_dias int)
RETURNS int
LANGUAGE sql
IMMUTABLE
SET search_path TO 'public'
AS $$
  SELECT CASE
    WHEN p_dias < 0   THEN -1
    WHEN p_dias <= 7  THEN p_dias
    WHEN p_dias <= 15 THEN 15
    WHEN p_dias <= 30 THEN 30
  END
$$;


-- ── 2. Aviso de la campanita: igual que antes, pero cada documento de la última semana va con sus días ──
-- Mensaje (partes separadas por « · », la ventana a pantalla completa hace un chip con cada una):
--   «N documentos vencidos» · «HKT455 SOAT vence en 6 días (17/12)» · … · «N vencen en los próximos 30 días»
-- Hasta 5 documentos de la última semana con nombre; si hay más, «y N más vencen en 7 días o menos».
-- (El texto de cada documento no puede llevar « · ».)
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
  v_semana text;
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

  -- Los de la última semana, uno por uno (los 5 que vencen primero).
  SELECT string_agg(
           s.placa || ' '
           || CASE s.documento WHEN 'TECNOMECANICA' THEN 'Técnico-mecánica' ELSE s.documento END || ' '
           || CASE s.dias WHEN 0 THEN 'vence hoy'
                          WHEN 1 THEN 'vence mañana'
                          ELSE 'vence en ' || s.dias || ' días' END
           || ' (' || to_char(s.fecha_vencimiento, 'DD/MM') || ')',
           ' · ' ORDER BY s.dias, s.placa, s.documento)
    INTO v_semana
    FROM (SELECT p.placa, p.documento, p.dias, p.fecha_vencimiento
            FROM public.vv_pendientes_campana() p
           WHERE p.dias BETWEEN 0 AND 7
           ORDER BY p.dias, p.placa, p.documento
           LIMIT 5) s;

  IF v_7 > 5 THEN
    v_semana := v_semana || ' · y ' || (v_7 - 5) || ' más ' || CASE WHEN v_7 - 5 = 1 THEN 'vence' ELSE 'vencen' END
                || ' en 7 días o menos';
  END IF;

  v_titulo := left('Documentos por revisar: ' || v_placas, 200);
  v_msg := concat_ws(' · ',
    CASE WHEN v_venc > 0 THEN v_venc || CASE WHEN v_venc = 1 THEN ' documento vencido' ELSE ' documentos vencidos' END END,
    v_semana,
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
  'Último escalón avisado por la campanita del panel, por documento (30, 15, 7…0 = días que faltaban, -1 = vencido). Independiente del de WhatsApp (VehiculosVencimientosEstado). Lo escribe solo vv_avisar_campana y se borra al cambiar la fecha del documento.';

-- ============================================================
-- FIN migración vehiculos_vencimientos_aviso_diario
-- ============================================================
