-- Vuelve a la regla anterior: sin remisión solo se admite Saldo Inicial.
DO $mig$
DECLARE
  v_def text := pg_get_functiondef('public._kx_movs(text)'::regprocedure);
  v_old text := 'WHERE (m.modulo IN (''Saldo Inicial'', ''Ajuste'') OR _kx_trim(m.remision) <> '''')';
  v_new text := 'WHERE (m.modulo = ''Saldo Inicial'' OR _kx_trim(m.remision) <> '''')';
BEGIN
  IF position(v_old in v_def) > 0 THEN
    EXECUTE replace(v_def, v_old, v_new);
  END IF;
END
$mig$;
