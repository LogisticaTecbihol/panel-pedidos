-- Los ajustes de KardexAjustes (manuales y de inventario físico) no llevan remisión y
-- _kx_movs los descartaba. Cambia solo esa condición del WHERE final; el resto de la
-- función queda como está en la base. Repetirla no hace nada.
DO $mig$
DECLARE
  v_def text := pg_get_functiondef('public._kx_movs(text)'::regprocedure);
  v_old text := 'WHERE (m.modulo = ''Saldo Inicial'' OR _kx_trim(m.remision) <> '''')';
  v_new text := 'WHERE (m.modulo IN (''Saldo Inicial'', ''Ajuste'') OR _kx_trim(m.remision) <> '''')';
BEGIN
  IF position(v_new in v_def) > 0 THEN
    RETURN;
  END IF;
  IF position(v_old in v_def) = 0 THEN
    RAISE EXCEPTION '_kx_movs: no se encontró la condición a reemplazar';
  END IF;
  EXECUTE replace(v_def, v_old, v_new);
END
$mig$;
