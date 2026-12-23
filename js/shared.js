// ── Supabase Client ──
// IMPORTANTE: Reemplazar con las credenciales de tu proyecto Supabase
// Dashboard → Settings → API → URL y anon/public key
var SUPABASE_URL = 'https://opghwfuxrvjpbuxeykxn.supabase.co';
var SUPABASE_KEY = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6Im9wZ2h3ZnV4cnZqcGJ1eGV5a3huIiwicm9sZSI6ImFub24iLCJpYXQiOjE3ODQwNTI5MTMsImV4cCI6MjA5OTYyODkxM30.MLncpAN3CNhynabvfCLrdGM1ymjGFx7xMtpLdGklQlI';
var _sb = supabase.createClient(SUPABASE_URL, SUPABASE_KEY);

// ── Auth guard: all modules must await this before loading data ──
// AUTH is defined in auth.js which loads after shared.js,
// so we use a deferred promise that AUTH.init() will resolve.
var _authResolve;
var _authReady = new Promise(function(resolve) { _authResolve = resolve; });

// ── Empresas centralizadas (elimina duplicados en módulos) ──
var EMPRESAS_HOLDING = [
  { value: 'PARCELAR DE COLOMBIA SAS', sigla: 'PARCELAR' },
  { value: 'GREEN AGROSOLUCIONES DE COLOMBIA SAS', sigla: 'GREEN' },
  { value: 'SOLUCIONES INTEGRALES RESO SAS', sigla: 'RESO' },
  { value: 'INSUMOS AGROPECUARIOS SOSTENIBLES SAS', sigla: 'IASO' },
  { value: 'INSUMOS AGROPECUARIOS DE LA SABANA SAS', sigla: 'IAS' },
];

// Bodega GRANEL (bidones de segunda de las plantas). Es una "empresa" en BD
// (permisos, RLS, consecutivos GRANEL-RE/RS) pero NO forma parte de
// EMPRESAS_HOLDING: así no aparece en ventas, dashboard ni consolidados.
// Solo los módulos que la operan la piden con populateEmpresaSelect(..., true).
var EMPRESA_GRANEL = { value: 'GRANEL', sigla: 'GRANEL' };
var EMPRESAS_TODAS = EMPRESAS_HOLDING.concat([EMPRESA_GRANEL]);

var SIGLAS = {};
EMPRESAS_TODAS.forEach(function(e) { SIGLAS[e.value] = e.sigla; });
SIGLAS['INSUMOS AGROPECUARIOS DE LA SABANA SAS '] = 'IAS';

function getSigla(n) { return SIGLAS[(n||'').trim()] || n || '—'; }

function _esGranel(n) { return (n || '').trim().toUpperCase() === 'GRANEL'; }

var SIGLA_CLASSES = ['PARCELAR','GREEN','RESO','IASO','IAS','GRANEL'];
function getSiglaClass(n) { var s = getSigla(n); return SIGLA_CLASSES.indexOf(s) >= 0 ? 'sigla-'+s : 'sigla-DEFAULT'; }

function _esEmpresaHolding(nombre) {
  return EMPRESAS_HOLDING.some(function(e) { return e.value === (nombre || '').trim() || e.sigla === (nombre || '').trim(); });
}

// ── Categorías de producto por proveedor ──
// Se usa en Reportes (Valorización) y en el Dashboard (ventas por categoría).
// La detección es por nombre exacto normalizado (mayúsculas, espacios simples).
// Debe incluir los Carval de CARVAL_PRODUCTS de kardex.js (Existencias por
// Empresa): si agregas uno allá, agrégalo aquí también.
// TRIP CROP es producción propia de PARCELAR (no Carval), como en Kardex.
var CARVAL_PRODUCTS_RAW = [
  'AMETRINA 80WG X KILO',
  'CERTUS 70 WS X 100 GR CV', 'CERTUS 70 WS X500G (THIAMETOXAN)', 'CERTUS 70 WS X 500G (THIAMETOXAN)',
  'CERTUS 70 WS X 500 G (THIAMETOXAN)', 'CERTUS 70 WS X 500 GR CV', 'CERTUS 70 WS X 50 GR', 'CERTUS70 WS X 50 GR',
  'CERTUS 70 WS 50 GM',
  'CONTRA 200 SC X 200 CC', 'CONTRA 200 SC X 200 ML', 'CONTRA 200 SC X LITRO',
  'CUFIGA 80 WP X 500 GR CV',
  'DIRVO 60% WG X 20 GR CV', 'DIRVO 60% WG X KILO ( METSULFURON) CV',
  'FICLORAM LITRO', 'FICLORAM SL X GALON', 'FICLORAM X 20 L', 'FICLORAM X BIDON 20 LITROS', 'FICLORAM X LITRO',
  'FIPRID 75 SC 100ML CV', 'FIPRID X 100 GR', 'FIPRID X 500 ML',
  'FOSTAL 80 WP X 500 GR CV',
  'GLYFOSATO X 50G',
  'GRADUS 43 SC X LITRO CV', 'GRADUS 43 X 500 ML CV',
  'HEXAZINONA 300 GR', 'HEXAZINONA 75 X KILO',
  'LAMBDA CIHALOTRINA X 100 ML', 'LAMBDA CIHALOTRINA X 500 ML', 'LAMBDA CIHALOTRINA X LITRO',
  'LAMBDA CIHALOTRINAX 100ML', 'LAMBDA CIHALOTRINAX 500ML', 'LAMBDA CIHALOTRINAX LITRO',
  'RUDOWN 747 X 1KG', 'RUDOWN X 1 KG', 'RUDOWN X1KG', 'RUDOWN X 50 GR', 'RUDOWN X50GR',
  'SAGUM 25 SC X 500 ML CV', 'SAGUM X LITRO CV',
  'SHOCK UPI 36 EG X 500G', 'SHOCK UPI 36 EG X KG',
  'TABUS 50 WG X 40 GR CV'
];
var ABAGO_PRODUCTS_RAW = [
  'MALOLITA X KILO', 'MALOLITA X 25 KILOS',
  'CREOLINA X 20 LITROS', 'CREOLINA X 250 ML', 'CREOLINA X GALON', 'CREOLINA X 500 ML', 'CREOLINA X LITRO',
  'FUNBAC X LITRO', 'FUNBAC X GALON', 'FUNBAC X BIDON 20 LITROS',
  'ACI SI X 250 ML', 'ACI SI X LITRO', 'ACI SI X GALON', 'ACI SI X BIDON 20 LITROS',
  'SABIAGRA X 250 ML', 'SABIAGRA X LITRO', 'SABIAGRA X GALON', 'SABIAGRA X BIDON 20 LITROS',
  'NITRO-TECH X 250 ML', 'NITRO-TECH X LITRO', 'NITRO-TECH X GALON', 'NITRO-TECH X BIDON 20 LITROS',
  'MOSKAKILL X 250 ML', 'MOSKAKILL X 500 ML', 'MOSKAKILL X LITRO', 'MOSKAKILL X GALON', 'MOSKAKILL X BIDON 20 LITROS',
  'NUL X KILO', 'NUL X 25 KILOS',
  'COMBI K X KILO', 'COMBI K X 25 KILOS'
];
var SHARDA_PRODUCTS_RAW = [
  'SHAZUGAMYCIN 2% SL', 'SHAZUGAMYCIN 2 % SL', 'SHAZUGAMYCIN 2% SL 200 LT', 'SHAZUGAMYCIN 2 % SL 200 LT',
  'SHAZUGAMYCIN 2% SL X LITRO', 'SHAZUGAMYCIN 2 % SL X LITRO', 'SHAZUGAMYCIN 2% SL X 200 LT', 'SHAZUGAMYCIN 2 % SL X 200 LT',
  'SHARCYALOTRINA 5 % EC', 'SHARCYALOTRINA 5% EC',
  'SHARDIZOL 250 EC X LITRO', 'SHARDIZOL 250 EC LITRO'
];
var DISNEY_PRODUCTS_RAW = [
  'OXICLORURO DE COBRE', 'OXICLORURO DE COBRE X KILO', 'OXICLORURO DE COBRE X 500 GR', 'OXICLORURO DE COBRE X 250 GR'
];

function _prodNormSet(arr) {
  var s = {};
  arr.forEach(function(p) { s[p.replace(/\s+/g, ' ').trim().toUpperCase()] = true; });
  return s;
}
var _carvalNormSet = _prodNormSet(CARVAL_PRODUCTS_RAW);
var _abagoNormSet  = _prodNormSet(ABAGO_PRODUCTS_RAW);
var _shardaNormSet = _prodNormSet(SHARDA_PRODUCTS_RAW);
var _disneyNormSet = _prodNormSet(DISNEY_PRODUCTS_RAW);
function _prodKey(name) { return String(name || '').replace(/\s+/g, ' ').trim().toUpperCase(); }
function isCarvalProduct(name) { return !!_carvalNormSet[_prodKey(name)]; }
function isAbagoProduct(name)  { return !!_abagoNormSet[_prodKey(name)]; }
function isShardaProduct(name) { return !!_shardaNormSet[_prodKey(name)]; }
function isDisneyProduct(name) { return !!_disneyNormSet[_prodKey(name)]; }

function _getCategoria(producto) {
  if (isCarvalProduct(producto)) return 'Proveedor Carval';
  if (isAbagoProduct(producto)) return 'Proveedor Abago';
  if (isShardaProduct(producto)) return 'Proveedor Sharda';
  if (isDisneyProduct(producto)) return 'Proveedor Disney C.';
  return 'Producción propia';
}
function _getCategoriaColor(cat) {
  if (cat === 'Proveedor Carval') return { bg: '#fef9e7', color: '#7d6608' };
  if (cat === 'Proveedor Abago') return { bg: '#eafaf1', color: '#1e8449' };
  if (cat === 'Proveedor Sharda') return { bg: '#f4ecf7', color: '#6c3483' };
  if (cat === 'Proveedor Disney C.') return { bg: '#fbeee6', color: '#a04000' };
  return { bg: '#eaf2f8', color: '#1a5276' };
}
async function generarRemisionConsecutivo(empresa, tipo) {
  var res = await _sb.rpc('generar_remision', { p_empresa_nombre: empresa, p_tipo: tipo });
  if (res.error) throw new Error('Error generando remisión: ' + res.error.message);
  return res.data;
}
async function generarRemisionDual(empresaSalida, empresaEntrada) {
  var res = await _sb.rpc('generar_remision_dual', { p_empresa_salida: empresaSalida, p_empresa_entrada: empresaEntrada });
  if (res.error) throw new Error('Error generando remisiones: ' + res.error.message);
  return res.data;
}

// Devuelve al contador un consecutivo de remisión que se generó pero cuyo
// guardado falló, para que no quede "quemado" (salto en el listado). El RPC
// solo revierte si es seguro: la remisión no quedó en ningún registro y el
// contador sigue en ese número. Best-effort — nunca lanza.
async function liberarRemisionConsecutivo(empresa, tipo, remision) {
  if (!empresa || !tipo || !remision) return false;
  try {
    var res = await _sb.rpc('liberar_remision', {
      p_empresa_nombre: empresa, p_tipo: tipo, p_remision: remision
    });
    return !res.error && res.data === true;
  } catch (e) { return false; }
}

// Registro de los consecutivos de remisión generados durante el apiPost en
// curso. Si el apiPost termina en error, apiPost() los libera uno a uno.
var _remLedger = [];
var _genRemImpl = generarRemisionConsecutivo;
async function _genRem(empresa, tipo) {
  var rem = await _genRemImpl(empresa, tipo);
  _remLedger.push({ empresa: empresa, tipo: tipo, remision: rem });
  return rem;
}

// incluirGranel (opcional): agrega la bodega GRANEL a la lista base. Sigue
// filtrada por AUTH.getFilteredEmpresas → solo la ve quien la tenga asignada.
function populateEmpresaSelect(id, defaultLabel, extras, allAccess, incluirGranel) {
  var sel = document.getElementById(id);
  if (!sel) return;
  var base = incluirGranel ? EMPRESAS_TODAS : EMPRESAS_HOLDING;
  var empresas;
  if (allAccess && typeof AUTH !== 'undefined' && AUTH.isGerenteIaso && AUTH.isGerenteIaso()) {
    empresas = base;
  } else {
    empresas = (typeof AUTH !== 'undefined' && AUTH.getFilteredEmpresas) ? AUTH.getFilteredEmpresas(base) : base;
  }
  var opts = '<option value="">' + (defaultLabel || '— Seleccionar —') + '</option>';
  empresas.forEach(function(e) {
    opts += '<option value="' + e.value + '">' + e.sigla + '</option>';
  });
  if (extras) extras.forEach(function(x) {
    opts += '<option value="' + x + '">' + x + '</option>';
  });
  sel.innerHTML = opts;
}

function _addRow(arr) {
  return arr.map(function(r) { r.__row = r.id; return r; });
}

function _isKardexPage() {
  return location.pathname.indexOf('kardex') >= 0;
}

function _filterGerenteIaso(data, empresaCols) {
  if (typeof AUTH === 'undefined' || !AUTH.isGerenteIaso || !AUTH.isGerenteIaso()) return data;
  if (_isKardexPage()) return data;
  if (!Array.isArray(empresaCols)) empresaCols = [empresaCols];
  return data.filter(function(row) {
    return empresaCols.some(function(col) {
      return row[col] && AUTH.hasCompany(row[col]);
    });
  });
}

// Trae TODAS las filas de una tabla, paginando de a 1000 (PostgREST/Supabase
// corta ahí sin avisar). `build` (opcional) recibe el query builder para
// añadirle filtros. Ordena por `id` para que la paginación sea estable.
async function _fetchAllRows(table, cols, build) {
  var all = [], from = 0, size = 1000;
  while (true) {
    var q = _sb.from(table).select(cols).order('id').range(from, from + size - 1);
    if (build) q = build(q);
    var res = await q;
    if (res.error) return { error: res.error };
    all = all.concat(res.data || []);
    if (!res.data || res.data.length < size) break;
    from += size;
  }
  return { data: all };
}

// Deep-links desde el Dashboard: si la URL trae ?buscar= / ?prod= / ?empresa= /
// ?estado=, rellena los filtros de la página y limpia la URL. Los ids de filtro
// no son homogéneos entre módulos, así que se prueban varios alias. Cada página
// ignora los parámetros para inputs que no tenga. Llamar al final de la carga,
// con la tabla ya pintada y los filtros poblados.
function applyDeepLinkFilters() {
  var p;
  try { p = new URLSearchParams(location.search); } catch (e) { return; }
  if (!p.get('buscar') && !p.get('prod') && !p.get('empresa') && !p.get('estado') && !p.get('otd')) return;

  function fire(el) {
    el.dispatchEvent(new Event('input', { bubbles: true }));
    el.dispatchEvent(new Event('change', { bubbles: true }));
  }
  function firstEl(ids) {
    for (var i = 0; i < ids.length; i++) {
      var el = document.getElementById(ids[i]);
      if (el) return el;
    }
    return null;
  }
  function setPlain(ids, val) {
    if (val == null || val === '') return;
    var el = firstEl(ids);
    if (!el) return;
    el.value = val;
    fire(el);
  }

  var empresa = p.get('empresa');
  if (empresa) {
    var fe = firstEl(['f-emp', 'f-empresa', 'f-emp-dest']);
    if (fe && fe.options) {
      var target = empresa;
      for (var i = 0; i < fe.options.length; i++) {
        var v = fe.options[i].value;
        if (v === empresa || getSigla(v) === empresa) { target = v; break; }
      }
      fe.value = target;
      fire(fe);
    }
  }
  setPlain(['f-prod'], p.get('prod'));
  setPlain(['f-est2', 'f-estado', 'f-est'], p.get('estado'));
  setPlain(['f-otd'], p.get('otd'));
  setPlain(['f-txt'], p.get('buscar'));

  try { history.replaceState(null, '', location.pathname); } catch (e) {}
}

// ── Cambios de mercancía: movimientos por línea (trámite parcial) ──
// Cada línea de CambiosMercancia trae Movs_Ingreso / Movs_Salida (jsonb): [{rem, cant, fecha, bodega}],
// un elemento por pasada (una remisión). Las filas anteriores los tienen vacíos: su Remision_Ingreso /
// Remision_Salida cubre TODA la Cantidad (un solo movimiento). Lo usan Kardex, existencias, reportes,
// prorrateo y despachos. ESPEJO de _cam_cant_hecha / _kx_cam_eventos (supabase/migrations/add_tramite_parcial_cambios.sql).
// lado: 'ingreso' | 'salida'.
function camGrupoKey(c) { return (c.Empresa || '') + '||' + (c.Consecutivo || c.id); }
function camGrupoTieneEntregar(lines) {
  return (lines || []).some(function(l) { return l.Tipo_Linea === 'ENTREGAR'; });
}
// Ingreso = líneas CAMBIAR (lo que devuelve el cliente). Salida = líneas ENTREGAR, o CAMBIAR si el grupo
// no tiene ENTREGAR (mismo producto).
function camLadoAplica(l, lado, tieneEntregar) {
  if (lado === 'ingreso') return l.Tipo_Linea === 'CAMBIAR';
  return tieneEntregar ? l.Tipo_Linea === 'ENTREGAR' : l.Tipo_Linea === 'CAMBIAR';
}
function _camMovsArr(v) {
  if (typeof v === 'string') { try { v = JSON.parse(v); } catch (e) { return []; } }
  return Array.isArray(v) ? v : [];
}
// Movimientos de un lado de una línea: [{rem, cant, fecha, bodega, legado}] (sin filtrar por bodega ni estado).
function camEventosLinea(l, lado) {
  var movs = _camMovsArr(lado === 'ingreso' ? l.Movs_Ingreso : l.Movs_Salida);
  if (movs.length) {
    return movs.map(function(m) {
      return { rem: String(m.rem || '').trim(), cant: Number(m.cant) || 0, fecha: m.fecha || '',
               bodega: String(m.bodega || '').trim() || 'Productos Buenos', legado: false };
    }).filter(function(e) { return e.cant > 0 && e.rem; });
  }
  var rem = String((lado === 'ingreso' ? l.Remision_Ingreso : l.Remision_Salida) || '').trim();
  if (!rem) return [];
  return [{ rem: rem, cant: Number(l.Cantidad) || 0,
            fecha: (lado === 'ingreso' ? l.Fecha_Ingreso : l.Fecha_Salida) || '',
            bodega: String((lado === 'ingreso' ? l.Bodega_Ingreso : l.Bodega_Salida) || '').trim() || 'Productos Buenos',
            legado: true }];
}
function camCantHecha(l, lado) {
  return camEventosLinea(l, lado).reduce(function(s, e) { return s + e.cant; }, 0);
}
function camCantPendiente(l, lado) {
  return Math.max(0, (Number(l.Cantidad) || 0) - camCantHecha(l, lado));
}
// Resumen de un cambio (todas sus líneas): lo pendiente de cada lado y las remisiones registradas, agrupadas
// por número: { te, pendIng, pendSal, hayIng, haySal, ingresos:[{rem, fecha, bodega, total, items:[{producto, lote, cant}]}], salidas:[...] }
function camResumenGrupo(lines) {
  var te = camGrupoTieneEntregar(lines);
  var res = { te: te, pendIng: 0, pendSal: 0, hayIng: false, haySal: false, ingresos: [], salidas: [] };
  var mapas = { ingreso: {}, salida: {} };
  (lines || []).forEach(function(l) {
    ['ingreso', 'salida'].forEach(function(lado) {
      if (!camLadoAplica(l, lado, te)) return;
      var pend = camCantPendiente(l, lado);
      if (lado === 'ingreso') res.pendIng += pend; else res.pendSal += pend;
      camEventosLinea(l, lado).forEach(function(e) {
        if (lado === 'ingreso') res.hayIng = true; else res.haySal = true;
        var arr = lado === 'ingreso' ? res.ingresos : res.salidas;
        var g = mapas[lado][e.rem];
        if (!g) { g = mapas[lado][e.rem] = { rem: e.rem, fecha: e.fecha, bodega: e.bodega, total: 0, items: [] }; arr.push(g); }
        g.total += e.cant;
        g.items.push({ producto: l.Producto || '', lote: l.Lote_Vencimiento || '', cant: e.cant });
      });
    });
  });
  var porFecha = function(a, b) { return String(a.fecha || '').localeCompare(String(b.fecha || '')); };
  res.ingresos.sort(porFecha);
  res.salidas.sort(porFecha);
  return res;
}
// ¿El cambio ya se tramitó por partes (alguna línea con movimientos propios)? Esos no se editan ni se eliminan.
function camTieneMovimientos(lines) {
  return (lines || []).some(function(l) { return _camMovsArr(l.Movs_Ingreso).length || _camMovsArr(l.Movs_Salida).length; });
}

// ── Capa de compatibilidad: apiGet ──
// opts.columns: string de columnas para select (default '*')
async function apiGet(action, opts) {
  var cols = (opts && opts.columns) || '*';
  try {
    if (action === 'getPedidos') {
      var all = [], from = 0, size = 1000;
      while (true) {
        var res = await _sb.from('Pedidos').select(cols).order('id').range(from, from + size - 1);
        if (res.error) return { ok: false, error: res.error.message };
        all = all.concat(res.data);
        if (res.data.length < size) break;
        from += size;
      }
      all = _filterGerenteIaso(all, 'Nombre_Empresa');
      return { ok: true, pedidos: _addRow(all) };
    }
    // Líneas de pedidos de UN cliente (autocompletar los datos de entrega: sucursal, dirección, municipio).
    // opts.cliente = nombre exacto del cliente (sin distinguir mayúsculas); el pedido más reciente primero.
    if (action === 'getPedidosDeCliente') {
      var nomCli = String((opts && opts.cliente) || '').trim();
      if (!nomCli) return { ok: true, pedidos: [] };
      var patCli = nomCli.replace(/[\\%_]/g, '\\$&');
      var resPC = await _fetchAllRows('Pedidos', cols, function(q) { return q.ilike('Cliente', patCli); });
      if (resPC.error) return { ok: false, error: resPC.error.message, pedidos: [] };
      return { ok: true, pedidos: _filterGerenteIaso(resPC.data, 'Nombre_Empresa') };
    }
    if (action === 'getConsecutivos') {
      var res = await _sb.from('Consecutivos').select(cols).order('"N"');
      if (res.error) return { ok: false, error: res.error.message };
      return { ok: true, consecutivos: res.data };
    }
    if (action === 'getIngresos') {
      // Solo los ingresos ligados a una salida a producción (para la página
      // de Reenvases): usa el índice parcial idx_ingresos_reenvase_ref.
      var res = await _fetchAllRows('Ingresos', cols, function(q) {
        return (opts && opts.reenvaseRefOnly) ? q.neq('Reenvase_Ref', '') : q;
      });
      if (res.error) return { ok: false, error: res.error.message };
      var ingData = _filterGerenteIaso(res.data, ['Empresa_Origen', 'Empresa_Destino']);
      return { ok: true, ingresos: _addRow(ingData) };
    }
    if (action === 'getDevoluciones') {
      // Solo las devoluciones de muestras (Muestra_Id no nulo) — para el
      // detalle de Muestras (usa el índice parcial idx_devoluciones_muestra_id).
      var res = await _fetchAllRows('Devoluciones', cols, function(q) {
        return (opts && opts.muestraOnly) ? q.not('Muestra_Id', 'is', null) : q;
      });
      if (res.error) return { ok: false, error: res.error.message };
      return { ok: true, devoluciones: _addRow(_filterGerenteIaso(res.data, 'Empresa')) };
    }
    if (action === 'getCambios') {
      var res = await _fetchAllRows('CambiosMercancia', cols);
      if (res.error) return { ok: false, error: res.error.message };
      return { ok: true, cambios: _addRow(_filterGerenteIaso(res.data, 'Empresa')) };
    }
    if (action === 'getInventario') {
      var res = await _fetchAllRows('Inventario', cols);
      if (res.error) return { ok: false, error: res.error.message };
      return { ok: true, inventario: _addRow(_filterGerenteIaso(res.data, 'Empresa')) };
    }
    if (action === 'getOrdenesCompra') {
      var res = await _fetchAllRows('OrdenesCompra', cols);
      if (res.error) return { ok: false, error: res.error.message };
      return { ok: true, ordenes: _addRow(_filterGerenteIaso(res.data, ['Empresa_Origen', 'Empresa_Destino'])) };
    }
    if (action === 'getEntregasPedido') {
      var res = await _fetchAllRows('EntregasPedido', cols);
      if (res.error) return { ok: false, error: res.error.message };
      return { ok: true, entregas: _addRow(res.data) };
    }
    if (action === 'getApartadosPedido') {
      var res = await _fetchAllRows('apartados_pedido', cols);
      if (res.error) return { ok: false, error: res.error.message };
      return { ok: true, apartados: _addRow(res.data) };
    }
    if (action === 'getApartadosMuestra') {
      var res = await _fetchAllRows('apartados_muestra', cols);
      if (res.error) return { ok: false, error: res.error.message };
      return { ok: true, apartados: _addRow(res.data) };
    }
    if (action === 'getMaestroProductos') {
      var res = await _sb.from('maestro_productos').select('Producto');
      if (res.error) return { ok: false, error: res.error.message, productos: [] };
      return {
        ok: true,
        productos: res.data.map(function(r) {
          return { producto: r.Producto, presentacion: '', empresa: '' };
        }),
        source: 'maestro_productos'
      };
    }
    // Productos con existencia > 0 en alguna empresa del holding que NO están en el maestro (rol comercial:
    // los puede incluir). RPC productos_con_existencia_fuera_maestro (producto_maestro_incluir_con_existencia.sql).
    if (action === 'getProductosExistenciaFueraMaestro') {
      var res = await _sb.rpc('productos_con_existencia_fuera_maestro');
      if (res.error) return { ok: false, error: res.error.message, productos: [] };
      return { ok: true, productos: Array.isArray(res.data) ? res.data : [] };
    }
    if (action === 'getClientesUnicos') {
      var allData = [], from = 0, pageSize = 1000;
      while (true) {
        var res = await _sb.from('ClientesUnicos').select(cols).range(from, from + pageSize - 1);
        if (res.error) return { ok: false, error: res.error.message, clientes: [] };
        allData = allData.concat(res.data);
        if (res.data.length < pageSize) break;
        from += pageSize;
      }
      return {
        ok: true,
        clientes: allData.map(function(r) {
          return {
            cliente: r.Cliente, nit: r.Identificacion || '',
            telefono: r.Telefono || '', direccion: r.Direccion || '',
            direccion_envio: r.Direccion_Envio || '',
            municipio: r.Municipio || '', departamento: r.Departamento || '',
            empresa: r.Nombre_Empresa || '', tipo_identificacion: r.Tipo_Identificacion || '',
            correo: r.Correo_Electronico || '', cupo_credito: r.Cupo_Credito || '',
            plazo_pago: r.Plazo_Pago || '', lista_precio: r.Lista_Precio || '',
            estado: r.Estado || 'Activo',
            observaciones_cartera: r.Observaciones_Cartera || ''
          };
        }),
        source: 'ClientesUnicos'
      };
    }
    if (action === 'getBodegasConsignacion') {
      var res = await _sb.from('BodegasConsignacion').select(cols).order('Nombre_Empresa').order('Nombre');
      if (res.error) return { ok: false, error: res.error.message, bodegas: [] };
      return { ok: true, bodegas: res.data };
    }
    if (action === 'getProductos') {
      var res = await _sb.from('Productos').select(cols);
      if (res.error) return { ok: true, productos: [] };
      var prodData = _filterGerenteIaso(res.data, 'Nombre_Empresa');
      return {
        ok: true,
        productos: prodData.map(function(r) {
          return { id: r.id, empresa: r.Nombre_Empresa, producto: r.Producto, presentacion: r.Presentacion };
        })
      };
    }
    if (action === 'getMuestras') {
      var res = await _fetchAllRows('SolicitudMuestras', cols);
      if (res.error) return { ok: false, error: res.error.message };
      return { ok: true, muestras: _addRow(_filterGerenteIaso(res.data, 'Empresa')) };
    }
    if (action === 'getReenvases') {
      var res = await _fetchAllRows('Reenvases', cols, function(q) {
        // Trae solo una salida concreta (por su remisión) — para el flujo de
        // "registrar retorno" desde el módulo de Ingresos.
        if (opts && opts.remisionEq) q = q.eq('Remision', opts.remisionEq);
        // Solo salidas no cerradas — para el selector de retornos en Ingresos.
        if (opts && opts.abiertasOnly) q = q.neq('Estado', 'Cerrada');
        // Solo salidas ligadas a una orden de producción de muestras — para el
        // panel de producción del módulo de Muestras.
        if (opts && opts.muestraRefOnly) q = q.neq('Muestra_Ref', '');
        return q;
      });
      if (res.error) return { ok: false, error: res.error.message };
      return { ok: true, reenvases: _addRow(_filterGerenteIaso(res.data, 'Empresa')) };
    }
    if (action === 'getKardexAjustes') {
      var res = await _fetchAllRows('KardexAjustes', cols);
      if (res.error) return { ok: false, error: res.error.message };
      return { ok: true, ajustes: _addRow(_filterGerenteIaso(res.data, 'Empresa')) };
    }
    if (action === 'getKardexNC') {
      var res = await _fetchAllRows('KardexNC', cols);
      if (res.error) return { ok: false, error: res.error.message };
      return { ok: true, ajustesNC: _addRow(_filterGerenteIaso(res.data, 'Empresa')) };
    }
    if (action === 'getRemisionesAnuladas') {
      var res = await _fetchAllRows('RemisionesAnuladas', cols);
      if (res.error) return { ok: false, error: res.error.message };
      return { ok: true, remisionesAnuladas: _addRow(_filterGerenteIaso(res.data, 'Empresa')) };
    }
    if (action === 'getListaPrecios') {
      var all = [], from = 0, size = 1000;
      while (true) {
        var res = await _sb.from('ListaPrecios').select(cols).order('Producto').order('id').range(from, from + size - 1);
        if (res.error) return { ok: false, error: res.error.message };
        all = all.concat(res.data);
        if (res.data.length < size) break;
        from += size;
      }
      return { ok: true, precios: _addRow(all) };
    }
    if (action === 'getClientesAll') {
      var allData = [], from = 0, pageSize = 1000;
      while (true) {
        var res = await _sb.from('ClientesUnicos').select(cols).order('Cliente').range(from, from + pageSize - 1);
        if (res.error) return { ok: false, error: res.error.message, clientes: [] };
        allData = allData.concat(res.data);
        if (res.data.length < pageSize) break;
        from += pageSize;
      }
      return { ok: true, clientes: _addRow(allData) };
    }

    // Bitácora de contacto de UN cliente unificado (cruza por NIT normalizado,
    // no por registro/empresa) — se pide al abrir el modal, no en la carga inicial.
    if (action === 'getBitacoraContacto') {
      var res = await _sb.rpc('get_bitacora_contacto_cliente', { p_nit: (opts && opts.nit) || '' });
      if (res.error) return { ok: false, error: res.error.message, bitacora: [] };
      return { ok: true, bitacora: _addRow(res.data || []) };
    }

    // Todas las entradas de bitácora (todos los clientes) — para el panel Cartera.
    if (action === 'getBitacoraContactoAll') {
      var res = await _fetchAllRows('BitacoraContactoClientes', cols);
      if (res.error) return { ok: false, error: res.error.message, bitacora: [] };
      return { ok: true, bitacora: _addRow(res.data) };
    }

    if (action === 'getInventarioFisico') {
      var all = [], from = 0, size = 1000;
      while (true) {
        var res = await _sb.from('InventarioFisico').select(cols).order('id').range(from, from + size - 1);
        if (res.error) return { ok: false, error: res.error.message };
        all = all.concat(res.data);
        if (res.data.length < size) break;
        from += size;
      }
      return { ok: true, conteos: _addRow(_filterGerenteIaso(all, 'Empresa')) };
    }

    // ── LEGALIZACIÓN DE GASTOS ──
    if (action === 'getLegalizacionGastos') {
      var res = await _fetchAllRows('LegalizacionGastos', cols);
      if (res.error) return { ok: false, error: res.error.message };
      return { ok: true, legalizaciones: _addRow(res.data) };
    }
    if (action === 'getLegalizacionGastosItems') {
      var res = await _fetchAllRows('LegalizacionGastosItems', cols);
      if (res.error) return { ok: false, error: res.error.message };
      return { ok: true, items: _addRow(res.data) };
    }
    if (action === 'getLegalizacionGastosEmpresas') {
      var res = await _fetchAllRows('LegalizacionGastosEmpresas', cols);
      if (res.error) return { ok: false, error: res.error.message };
      return { ok: true, empresas: _addRow(res.data) };
    }
    // Facturas de la conciliación contable (por empresa, con valor y rango de fechas).
    // Si la tabla aún no existe responde ok:false y la pantalla sigue funcionando sin ellas.
    if (action === 'getLegalizacionFacturas') {
      var res = await _fetchAllRows('LegalizacionGastosFacturas', cols);
      if (res.error) return { ok: false, error: res.error.message };
      return { ok: true, facturas: _addRow(res.data) };
    }
    // Costo unitario MANUAL por producto (Dashboard → Rentabilidad; supabase/migrations/create_costos_producto.sql).
    // Solo el administrador puede leerla (RLS). Si la tabla aún no existe responde ok:false y la pestaña
    // sigue funcionando con los costos automáticos, sin permitir editar.
    if (action === 'getCostosProducto') {
      var res = await _fetchAllRows('CostosProducto', cols);
      if (res.error) return { ok: false, error: res.error.message };
      return { ok: true, costos: _addRow(res.data) };
    }
    // Clasificación por producto (Dashboard → Rentabilidad; supabase/migrations/create_clasificacion_producto.sql).
    // Solo el administrador puede leerla (RLS). «Otros» no se guarda: un producto sin fila es «Otros».
    if (action === 'getClasificacionesProducto') {
      var res = await _fetchAllRows('ClasificacionProducto', cols);
      if (res.error) return { ok: false, error: res.error.message };
      return { ok: true, clasificaciones: _addRow(res.data) };
    }
    // Dashboard → «Indicadores PARCELAR» (supabase/migrations/create_ventas_parcelar.sql). Solo el administrador o
    // quien tenga el permiso «dashboard_ventas_parcelar» (RLS; a los demás les devuelve 0 filas sin error).
    // Cargas VIGENTES (una por año) y el detalle de un año (opts.anio), paginado de a 1000.
    if (action === 'getVentasParcelarCargas') {
      var resVpc = await _fetchAllRows('VentasParcelarCargas', cols, function(q) { return q.eq('Vigente', true); });
      if (resVpc.error) return { ok: false, error: resVpc.error.message, code: resVpc.error.code };
      return { ok: true, cargas: resVpc.data };
    }
    if (action === 'getVentasParcelar') {
      var anioVp = Number(opts && opts.anio);
      if (!anioVp) return { ok: false, error: 'Falta el año' };
      var resVp = await _fetchAllRows('VentasParcelar', cols, function(q) { return q.eq('Anio', anioVp); });
      if (resVp.error) return { ok: false, error: resVp.error.message, code: resVp.error.code };
      return { ok: true, filas: resVp.data };
    }
    // Dashboard → «Rentabilidad Parcelar» (supabase/migrations/create_costos_parcelar.sql): la lista de costos VIGENTE (la carga y su detalle).
    // Solo el administrador o quien tenga el permiso «dashboard_ventas_parcelar» (RLS; a los demás les devuelve 0 filas sin error).
    // Hay DOS listas vigentes (migración costos_parcelar_lista_carval.sql): 'PARCELAR' (informe de costo de PARCELAR) y 'CARVAL' (precios de compra de Carval),
    // cada una con su carga; cargar una no toca la otra.
    // → { ok, cargas: { PARCELAR: {…} | null, CARVAL: {…} | null } (null = aún no se ha cargado), carga: la primera que exista (por compatibilidad),
    //       filas: [{ id, Lista, Linea, Producto, Presentacion, Presentacion_Txt, Costo, Precio_Lista, Pct_Utilidad }] }
    if (action === 'getCostosParcelar') {
      var resCpc = await _fetchAllRows('CostosParcelarCargas', 'id,Vigente,Lista,Archivo,Hoja,Fecha_Lista,Filas,Productos,creado_por_nombre,creado_en', function(q) { return q.eq('Vigente', true); });
      if (resCpc.error) return { ok: false, error: resCpc.error.message, code: resCpc.error.code };
      var cargasCp = { PARCELAR: null, CARVAL: null };
      (resCpc.data || []).sort(function(a, b) { return b.id - a.id; }).forEach(function(c) {
        var l = c.Lista || 'PARCELAR';
        if (!cargasCp[l]) cargasCp[l] = c;      // la más reciente de cada lista
      });
      var idsCp = Object.keys(cargasCp).filter(function(l) { return cargasCp[l]; }).map(function(l) { return cargasCp[l].id; });
      var listaDeCarga = {};
      Object.keys(cargasCp).forEach(function(l) { if (cargasCp[l]) listaDeCarga[cargasCp[l].id] = l; });
      if (!idsCp.length) return { ok: true, cargas: cargasCp, carga: null, filas: [] };
      var resCp = await _fetchAllRows('CostosParcelar', 'id,Carga_Id,Linea,Producto,Presentacion,Presentacion_Txt,Costo,Precio_Lista,Pct_Utilidad', function(q) { return q.in('Carga_Id', idsCp); });
      if (resCp.error) return { ok: false, error: resCp.error.message, code: resCp.error.code };
      var filasCp = (resCp.data || []).map(function(f) { f.Lista = listaDeCarga[f.Carga_Id] || 'PARCELAR'; return f; });
      return { ok: true, cargas: cargasCp, carga: cargasCp.PARCELAR || cargasCp.CARVAL, filas: filasCp };
    }
    if (action === 'getVehiculos') {
      var res = await _fetchAllRows('Vehiculos', cols);
      if (res.error) return { ok: false, error: res.error.message };
      return { ok: true, vehiculos: _addRow(res.data) };
    }
    // Auditoría del consecutivo (huecos de LEG y ENV). La arma el servidor
    // (SECURITY DEFINER) porque el RLS de LegalizacionGastos filtra por empresa
    // y un cálculo en el navegador mostraría huecos falsos.
    if (action === 'getAuditoriaConsecutivoLegalizaciones') {
      var res = await _sb.rpc('get_auditoria_consecutivo_legalizacion_gastos');
      if (res.error) return { ok: false, error: res.error.message };
      return { ok: true, auditoria: res.data };
    }
    // Historial de una legalización (creación y cambios, desde audit_log). Solo
    // quien concilia gastos: audit_log lo lee un admin, así que lo abre el servidor.
    if (action === 'getHistorialLegalizacion') {
      var res = await _sb.rpc('get_historial_legalizacion_gastos', { p_consecutivo: opts && opts.consecutivo });
      if (res.error) return { ok: false, error: res.error.message };
      return { ok: true, historial: res.data };
    }
    // Qué legalizaciones/envíos se crearon, cambiaron o eliminaron desde un momento (todas, no una).
    if (action === 'getCambiosLegalizacion') {
      var res = await _sb.rpc('get_cambios_legalizacion_gastos', {
        p_desde: opts && opts.desde, p_hasta: (opts && opts.hasta) || null,
        p_fecha_desde: (opts && opts.fechaDesde) || null, p_fecha_hasta: (opts && opts.fechaHasta) || null
      });
      if (res.error) return { ok: false, error: res.error.message };
      return { ok: true, cambios: res.data };
    }
    // Remisiones de proveedores externos (Chia Abago) que no están en el sistema.
    if (action === 'getRemisionesExternas') {
      var res = await _fetchAllRows('RemisionesExternas', cols);
      if (res.error) return { ok: false, error: res.error.message };
      return { ok: true, remisiones: _addRow(res.data) };
    }
    if (action === 'getRemisionesExternasItems') {
      var res = await _fetchAllRows('RemisionesExternasItems', cols);
      if (res.error) return { ok: false, error: res.error.message };
      return { ok: true, items: _addRow(res.data) };
    }

    // ── COTIZACIONES (pedidos.html → pestaña «Cotizaciones»; js/cotizaciones.js) ──
    // getCotizaciones: solo cabeceras (una fila por cotización). Las líneas se piden
    // con getCotizacion al abrir el detalle, la edición, el PDF o la conversión.
    if (action === 'getCotizaciones') {
      var res = await _fetchAllRows('Cotizaciones', cols);
      if (res.error) return { ok: false, error: res.error.message };
      return { ok: true, cotizaciones: _addRow(_filterGerenteIaso(res.data, 'Nombre_Empresa')) };
    }
    if (action === 'getCotizacion') {
      if (!opts || !opts.id) return { ok: false, error: 'Falta el id de la cotización' };
      var resCot = await _sb.from('Cotizaciones').select('*, CotizacionLineas(*)').eq('id', opts.id).maybeSingle();
      if (resCot.error) return { ok: false, error: resCot.error.message };
      if (!resCot.data) return { ok: false, error: 'No se encontró la cotización o no tienes acceso a ella' };
      var cotRow = resCot.data;
      cotRow.lineas = (cotRow.CotizacionLineas || []).slice().sort(function(a, b) { return (a.Orden || 0) - (b.Orden || 0); });
      delete cotRow.CotizacionLineas;
      return { ok: true, cotizacion: cotRow };
    }

    return { error: 'Accion no reconocida: ' + action };
  } catch (err) {
    return { ok: false, error: err.message };
  }
}

function _uid() {
  return (typeof AUTH !== 'undefined' && AUTH.getUser()) ? AUTH.getUser().id : null;
}

// ── Anular una OC que ya tenía remisión: no perder el número ──
// Caso PARCELAR-RS-0217 (OC 622, 2026-11-03): la OC se cerró (PARCELAR-RS-0217 / IASO-RE-0221) y 48 s
// después se guardó como Anulada con Remision y Remision_Origen en blanco. editarOrdenCompra escribe
// esos campos tal cual, así que los números se borraron sin dejar rastro (ni en la OC ni en
// RemisionesAnuladas) y Reportes → Remisiones no los mostró. Ahora, tras guardar una OC como
// Anulada, cada número que la OC tenía y el guardado quitó se registra en RemisionesAnuladas
// (lo mismo que el botón «Remisión anulada» hace a mano).
// RemisionesAnuladas actúa POR NÚMERO (Existencias descarta todo movimiento que lo lleve), así que
// NO se registra un número que otro registro siga usando (p. ej. otra línea de la misma OC, que
// comparte la remisión). Si no se puede comprobar, tampoco se registra y se avisa.

// Números que el guardado le quita a la OC: [{ num, empresa }]. `prev` = la fila leída ANTES del
// update; `upd` = el payload del update (solo trae Remision / Remision_Origen si el formulario los mandó).
function _ocRemisionesQuitadas(prev, upd) {
  var out = [], vistos = {};
  [['Remision', 'Empresa_Destino'], ['Remision_Origen', 'Empresa_Origen']].forEach(function(par) {
    if (upd[par[0]] === undefined) return;
    var antes = String(prev[par[0]] || '').trim();
    if (!antes || antes === String(upd[par[0]] || '').trim() || vistos[antes]) return;
    vistos[antes] = true;
    out.push({ num: antes, empresa: String(prev[par[1]] || '').trim() });
  });
  return out;
}

// Dónde puede figurar un número de remisión. like = el campo guarda una lista «num|cant|fecha,…»
// (Pedidos.Remisiones). Los Movs_Ingreso / Movs_Salida (jsonb) de CambiosMercancia no se consultan.
var _REM_USOS = [
  { t: 'OrdenesCompra',     cols: ['Remision', 'Remision_Origen'] },
  { t: 'Ingresos',          cols: ['Remision_Origen', 'Remision_Destino'] },
  { t: 'Pedidos',           cols: ['Remisiones'], like: true },
  { t: 'SolicitudMuestras', cols: ['Remision'] },
  { t: 'Reenvases',         cols: ['Remision', 'Remision_Destino'] },
  { t: 'Devoluciones',      cols: ['Remision_Ingreso', 'Remision', 'Remision_Salida'] },
  { t: 'CambiosMercancia',  cols: ['Remision_Ingreso', 'Remision_Salida'] },
  { t: 'KardexNC',          cols: ['Remision'] }
];

// ¿Algún otro registro (sin contar la OC `ocId`) usa este número? Devuelve el nombre de la tabla,
// '' si nadie lo usa, o null si no se pudo comprobar (en ese caso NO se debe registrar como anulada).
async function _remisionSigueEnUso(num, ocId) {
  var v = String(num || '').replace(/["\\]/g, '');
  if (!v) return null;
  var res;
  try {
    res = await Promise.all(_REM_USOS.map(function(u) {
      var filtro = u.cols.map(function(c) {
        return u.like ? c + '.ilike."*' + v + '*"' : c + '.eq."' + v + '"';
      }).join(',');
      var q = _sb.from(u.t).select('id').or(filtro);
      if (u.t === 'OrdenesCompra') q = q.neq('id', ocId);
      return q.limit(1);
    }));
  } catch (e) { return null; }
  for (var i = 0; i < res.length; i++) {
    if (!res[i] || res[i].error) return null;
    if ((res[i].data || []).length) return _REM_USOS[i].t;
  }
  return '';
}

// Registra en RemisionesAnuladas los números que una OC perdió al anularse. Devuelve
// { registradas: [num], avisos: [texto] }. Nunca lanza: el guardado de la OC ya se hizo y un fallo
// aquí no debe presentarse como si hubiera fallado.
async function _ocRegistrarRemisionesAnuladas(prev, quitadas) {
  var out = { registradas: [], avisos: [] };
  var ahora = new Date().toISOString().slice(0, 19).replace('T', ' ');
  for (var i = 0; i < quitadas.length; i++) {
    var q = quitadas[i];
    try {
      var uso = await _remisionSigueEnUso(q.num, prev.id);
      if (uso === null) {
        out.avisos.push(q.num + ': no se pudo comprobar si otro registro la usa; regístrala en «Remisión anulada»');
        continue;
      }
      if (uso) {
        // Otra línea de la misma OC comparte el número: sigue vigente, no se anula.
        if (uso !== 'OrdenesCompra') out.avisos.push(q.num + ' sigue en uso en ' + uso + ': no se registró como anulada');
        continue;
      }
      var ya = await _sb.from('RemisionesAnuladas').select('id').eq('Remision', q.num).limit(1);
      if (ya.error) { out.avisos.push(q.num + ': ' + ya.error.message); continue; }
      if ((ya.data || []).length) continue;
      var ins = await _sb.from('RemisionesAnuladas').insert([{
        Empresa: q.empresa, Remision: q.num,
        Producto: prev.Producto || '', Presentacion: prev.Presentacion || '',
        Cantidad: Number(prev.Cantidad) || 0, Fecha: today(),
        Observaciones: 'OC ' + (prev.Consecutivo || prev.id) + ' anulada: al anular se quitó el número de remisión de la orden (registro automático).',
        Fecha_Registro: ahora, creado_por: _uid()
      }]);
      if (ins.error) { out.avisos.push(q.num + ': ' + ins.error.message); continue; }
      out.registradas.push(q.num);
    } catch (e) {
      out.avisos.push(q.num + ': ' + ((e && e.message) ? e.message : e));
    }
  }
  return out;
}

// Una ORDEN de Pedidos se identifica por Nombre_Empresa + Consecutivo + Cliente (la misma
// clave de pedidos.js → keyOf). El consecutivo solo NO basta: cada comercial lleva su propia
// numeración, así que el mismo número lo tienen varias órdenes de clientes distintos.
// _hdrIdentificaOrden dice si el header trae los tres datos; _filtrarOrdenPedido limita una
// consulta (update/select) a esa orden. Toda escritura masiva «por orden» debe pasar por aquí.
function _hdrIdentificaOrden(hdr) {
  return !!(hdr && hdr.Nombre_Empresa
    && hdr.Consecutivo !== null && hdr.Consecutivo !== undefined && hdr.Consecutivo !== ''
    && hdr.Cliente !== null && hdr.Cliente !== undefined && String(hdr.Cliente) !== '');
}
function _filtrarOrdenPedido(q, hdr) {
  return q.eq('Nombre_Empresa', hdr.Nombre_Empresa)
          .eq('Consecutivo', String(hdr.Consecutivo))
          .eq('Cliente', String(hdr.Cliente));
}

// Cantidad VIGENTE ya devuelta (tipo 'Ingreso') o ya repuesta (tipo 'Salida') de
// una línea de devolución: la de la línea original más la de sus remisiones
// adicionales (filas con Tipo_Adicional y Linea_Origen_Id = id de la original),
// sin contar las remisiones anuladas. La usan el modal «↩ Reabrir» (para mostrar
// el saldo) y la acción agregarRemisionAdicionalDevolucion (para hacer cumplir el
// tope: vigente + nuevo ≤ Cant. Solicitada). anuladas = { 'REM-001': true }.
function devCantVigente(orig, extras, tipo, anuladas) {
  anuladas = anuladas || {};
  var tot = 0;
  var cantO = Number(orig.Cant_Entregada) || 0;
  if (tipo === 'Ingreso') {
    // Una tramitada sin RE sigue contando como devuelta (la cantidad es de la línea).
    var reO = String(orig.Remision_Ingreso || orig.Remision || '').trim();
    if (!(reO && anuladas[reO])) tot += cantO;
  } else {
    var rsO = String(orig.Remision_Salida || '').trim();
    if (rsO && !anuladas[rsO]) tot += cantO;
  }
  (extras || []).forEach(function(e) {
    if (e.Tipo_Adicional !== tipo) return;
    var rem = String(tipo === 'Ingreso' ? (e.Remision_Ingreso || e.Remision || '') : (e.Remision_Salida || '')).trim();
    if (rem && anuladas[rem]) return;
    tot += Number(e.Cant_Entregada) || 0;
  });
  return tot;
}

// ── Capa de compatibilidad: apiPost ──
// Envoltorio: ejecuta la operación y, si termina en error, libera los
// consecutivos de remisión que se generaron y no llegaron a ningún registro.
async function apiPost(body) {
  var ledgerPrev = _remLedger;
  var ledger = [];
  _remLedger = ledger;
  var result;
  try {
    result = await _apiPostCore(body);
  } catch (err) {
    result = { ok: false, error: (err && err.message) ? err.message : String(err) };
  } finally {
    _remLedger = ledgerPrev;
  }
  if (result && result.ok === false && ledger.length) {
    for (var _li = 0; _li < ledger.length; _li++) {
      await liberarRemisionConsecutivo(ledger[_li].empresa, ledger[_li].tipo, ledger[_li].remision);
    }
  }
  return result;
}

async function _apiPostCore(body) {
  try {
    var action = body.action;

    // ── PEDIDOS ──

    if (action === 'registrarEntrega') {
      var entregas = (body.entregas || []).map(function(e) {
        return { row: e.row, cantidad: e.cantidad, fecha: e.fecha, remision: e.remision };
      });
      var res = await _sb.rpc('registrar_entrega', {
        p_entregas: entregas,
        p_observaciones: body.observaciones || null
      });
      if (res.error) return { ok: false, error: res.error.message };
      for (var ei = 0; ei < entregas.length; ei++) {
        if (entregas[ei].fecha && entregas[ei].row) {
          await _sb.from('Pedidos').update({ Fecha_Ult_Entrega: entregas[ei].fecha, modificado_por: _uid() }).eq('id', entregas[ei].row);
        }
      }
      return res.data;
    }

    if (action === 'editarPedido') {
      var deleteIds = (body.deleteRows || []);
      // OC de traslado «diferidas»: si la entrega se cubre con ellas (chips _fromOC), la RPC envoltorio
      // las tramita (genera RE/RS, divide la fila si la remisión es parcial) y escribe el pedido en UNA
      // transacción. body.tramites = {fecha:'YYYY-MM-DD', remision_pedido, lineas:[{pedido_id, cantidad}]}.
      // El resultado trae .tramite = {pares, piezas, por_linea}. Sin tramites es igual que antes.
      var usaTramite = !!(body.tramites && Array.isArray(body.tramites.lineas) && body.tramites.lineas.length);
      var res = usaTramite
        ? await _sb.rpc('guardar_pedido_con_traslados', {
            p_header: body.header || {},
            p_lineas: body.lineas || [],
            p_delete_ids: deleteIds,
            p_tramite: body.tramites
          })
        : await _sb.rpc('editar_pedido_completo', {
            p_header: body.header || {},
            p_lineas: body.lineas || [],
            p_delete_ids: deleteIds
          });
      if (res.error) return { ok: false, error: res.error.message };
      // Marca la modificación (cantidad cambiada o línea nueva) en todas las
      // filas del pedido, para que otros usuarios la vean resaltada en la
      // vista principal. La marca "vista" es local por usuario.
      var modTipo = body.modificacionTipo;
      var hdr = body.header || {};
      // Una orden es Nombre_Empresa + Consecutivo + CLIENTE: el consecutivo se repite entre
      // comerciales y clientes (PARCELAR #95 = VALDERRAMA, AGRICOLA CADENA y JOHANA GONZALEZ).
      // Las dos escrituras de abajo se limitan a ESA orden (_filtrarOrdenPedido). Sin el
      // Cliente pisaban comercial_id y la marca de «modificado» de las órdenes de otros
      // clientes con el mismo número. La RPC ya dejó el Cliente del header en las líneas.
      if (modTipo && _hdrIdentificaOrden(hdr)) {
        try {
          await _filtrarOrdenPedido(
            _sb.from('Pedidos').update({
              Fecha_Modificacion_Cant: new Date().toISOString(),
              Tipo_Modificacion_Cant: modTipo,
              modificado_por: _uid()
            }), hdr);
        } catch (e) { /* no bloquea la operación principal */ }
      }
      // La RPC editar_pedido_completo no conoce la columna comercial_id;
      // la seteamos aparte cuando el cliente la envía en el header.
      //  · con id resuelto → se escribe (solo en esta orden);
      //  · campo Comercial vacío → se limpia (null): decisión explícita del usuario;
      //  · Comercial con texto pero sin usuario encontrado (directorio que no cargó, texto
      //    libre) → NO se toca: antes se escribía null y se perdía el comercial que la orden ya tenía.
      if (hdr.comercial_id !== undefined && _hdrIdentificaOrden(hdr)) {
        var _cidEdit = hdr.comercial_id || null;
        var _comercialVacio = hdr.Comercial !== undefined && !String(hdr.Comercial || '').trim();
        if (_cidEdit || _comercialVacio) {
          try {
            await _filtrarOrdenPedido(_sb.from('Pedidos').update({ comercial_id: _cidEdit }), hdr);
          } catch (e) { /* no bloquea */ }
        }
      }
      return res.data;
    }

    if (action === 'guardarBodegaConsignacion') {
      var bcPayload = {
        Nombre_Empresa: body.nombre_empresa || '',
        Nombre: body.nombre || '',
        Municipio: body.municipio || '',
        Departamento: body.departamento || '',
        Direccion: body.direccion || '',
        Activo: body.activo !== false
      };
      if (body.id) {
        var resBcU = await _sb.from('BodegasConsignacion').update(bcPayload).eq('id', body.id);
        if (resBcU.error) return { ok: false, error: resBcU.error.message };
      } else {
        var resBcI = await _sb.from('BodegasConsignacion').insert(bcPayload);
        if (resBcI.error) return { ok: false, error: resBcI.error.message };
      }
      return { ok: true };
    }

    if (action === 'agregarPedido') {
      // Carga histórica (registro anterior al 2026-07-01, pre-corte de
      // saldo inicial): no debe bloquearse por el estado ACTUAL del
      // cliente (solo aplica a operación viva), y captura la entrega
      // directamente en el mismo alta en vez de pasar por el flujo normal
      // de "registrar entrega". Solo admin puede marcar Historico=true
      // (reforzado también por RLS, ver migración add_columna_historico_movimientos.sql).
      var _hist = body.historico === true;

      // Bloqueo por estado del cliente: no se registran pedidos para
      // clientes 'Inactivo', 'Bloqueado por cartera' o 'Suspendido' (maestro ClientesUnicos).
      if (!_hist) {
        try {
          var _estCli = await _sb.rpc('cliente_estado_pedido', {
            p_cliente: body.cliente || '', p_nit: body.nit || '', p_empresa: body.nombre_empresa || ''
          });
          var _estVal = (_estCli && !_estCli.error && _estCli.data) ? String(_estCli.data) : 'Activo';
          if (_estVal === 'Inactivo' || _estVal === 'Bloqueado por cartera' || _estVal === 'Suspendido') {
            var _obsMsg = '';
            if (_estVal === 'Bloqueado por cartera' || _estVal === 'Suspendido') {
              try {
                var _obsCli = await _sb.rpc('cliente_observaciones_cartera', {
                  p_cliente: body.cliente || '', p_nit: body.nit || '', p_empresa: body.nombre_empresa || ''
                });
                var _obsVal = (_obsCli && !_obsCli.error && _obsCli.data) ? String(_obsCli.data).trim() : '';
                if (_obsVal) _obsMsg = ' Observación de Cartera: "' + _obsVal + '".';
              } catch (e) { /* sin observación disponible, no bloquea el mensaje base */ }
            }
            return { ok: false, error: 'El cliente "' + (body.cliente || '') + '" está en estado "' + _estVal + '". No se pueden registrar pedidos; contacta a Cartera / Administración.' + _obsMsg };
          }
        } catch (e) { /* si la validación falla, no bloqueamos la operación */ }
      }

      var _histEntregado = _hist && body.historico_entregado === true;
      var _histFechaEntrega = body.historico_fecha_entrega || '';
      var _histRemision = body.historico_remision || '';

      var now = new Date().toISOString().slice(0, 16).replace('T', ' ');
      var productos = body.productos || [{}];
      var resCl = await _sb.rpc('get_or_create_cliente', {
        p_cliente: body.cliente || '', p_nit: body.nit || '',
        p_telefono: body.telefono || '', p_direccion: body.direccion_envio || '',
        p_municipio: body.municipio || '', p_departamento: body.departamento || ''
      });
      var idCl = resCl.data;
      var resCm = await _sb.rpc('get_or_create_comercial', { p_comercial: body.comercial || '' });
      var idCm = resCm.data;
      var rows = [];
      for (var i = 0; i < productos.length; i++) {
        var prod = productos[i];
        var resPr = await _sb.rpc('get_or_create_producto', {
          p_producto: prod.producto || '', p_presentacion: prod.presentacion || '',
          p_empresa: body.nombre_empresa || ''
        });
        var idPr = resPr.data;
        var _cantEntLinea = _histEntregado ? (prod.cantidad || 0) : 0;
        var _remisionesLinea = _histEntregado
          ? (_histRemision + '|' + _cantEntLinea + '|' + _histFechaEntrega)
          : '';
        rows.push({
          Fecha_Procesamiento: now, Nombre_Empresa: body.nombre_empresa || '',
          Consecutivo: body.consecutivo || '', Fecha_Pedido: body.fecha_pedido || '',
          Fecha_Compromiso: body.fecha_compromiso || '',
          Cliente: body.cliente || '', NIT: body.nit || '', Telefono: body.telefono || '',
          Direccion_Envio: body.direccion_envio || '', Municipio: body.municipio || '',
          Departamento: body.departamento || '', Comercial: body.comercial || '',
          Plazo_Pago: body.plazo_pago || '', Precio_Facturacion: body.precio_facturacion || '',
          Producto: prod.producto || '', Presentacion: prod.presentacion || '',
          Cantidad: prod.cantidad || 0, Valor_Unitario: prod.valor_unitario || 0,
          Valor_Total: prod.valor_total || 0, Total_Orden: body.total_orden || 0,
          Archivo_Fuente: body.archivo_fuente || '', Estado: 'recibido',
          Cant_Entregada: _cantEntLinea, Cant_Pendiente: (prod.cantidad || 0) - _cantEntLinea,
          Estado_Entrega: _histEntregado ? 'Entregado' : 'Recibido',
          Fecha_Ult_Entrega: _histEntregado ? _histFechaEntrega : null,
          Remisiones: _remisionesLinea,
          ID_Cliente: idCl || '', ID_Comercial: idCm || '', ID_Producto: idPr || '',
          Observaciones: body.observaciones || '',
          Estado_2: _histEntregado ? 'Cerrado' : 'Abierto',
          Bonificado: prod.bonificado || '',
          Facturar_A: body.facturar_a || body.cliente || '',
          NIT_Adicional: body.nit_adicional || '',
          Consignacion: body.consignacion || 'No',
          Bodega_Facturacion: body.bodega_facturacion || '',
          Sucursal: body.sucursal || '',
          Bodega_Consignacion_Id: body.bodega_consignacion_id || null,
          comercial_id: body.comercial_id || null,
          Historico: _hist,
          creado_por: _uid()
        });
      }
      var res = await _sb.from('Pedidos').insert(rows);
      if (res.error) return { ok: false, error: res.error.message };
      await _sb.rpc('rebuild_consecutivos');
      return { ok: true, added: rows.length };
    }

    if (action === 'checkDuplicado') {
      var consec = String(body.consecutivo || '').trim();
      var cliente = String(body.cliente || '').trim();
      var fecha = String(body.fecha_pedido || '').trim();
      var empresa = String(body.nombre_empresa || '').trim();
      if (!consec || !cliente) return { ok: true, duplicado: false };
      var q = _sb.from('Pedidos').select('id')
        .eq('Consecutivo', consec)
        .eq('Cliente', cliente)
        .eq('Fecha_Pedido', fecha);
      if (empresa) q = q.eq('Nombre_Empresa', empresa);
      var res = await q.limit(1);
      return { ok: true, duplicado: (res.data && res.data.length > 0) };
    }

    if (action === 'eliminarPedido') {
      var res = await _sb.rpc('eliminar_pedido_completo', {
        p_empresa: body.empresa || '', p_consecutivo: body.consecutivo || ''
      });
      if (res.error) return { ok: false, error: res.error.message };
      return res.data;
    }

    // Bloquear / liberar un pedido por cartera. La RPC valida el rol
    // (admin/editor/cartera), actúa solo sobre las líneas de ESE pedido y, al
    // bloquear, exige y guarda la observación del bloqueo.
    if (action === 'setBloqueoCartera') {
      var res = await _sb.rpc('bloquear_pedido_cartera', {
        p_pedido_ids: body.pedido_ids || [],
        p_bloquear: !!body.bloquear,
        p_observacion: body.observacion || ''
      });
      if (res.error) return { ok: false, error: res.error.message };
      return res.data || { ok: true };
    }

    // Aprobar / rechazar el pedido de un cliente nuevo (Estado_2 =
    // 'Pendiente de aprobación'). La RPC valida el rol (admin/cartera) y resuelve
    // todas las líneas pendientes del pedido; rechazar exige motivo.
    if (action === 'resolverAprobacionPedido') {
      var res = await _sb.rpc('resolver_aprobacion_pedido', {
        p_pedido_ids: body.pedido_ids || [],
        p_aprobar: !!body.aprobar,
        p_nota: body.nota || ''
      });
      if (res.error) return { ok: false, error: res.error.message };
      return res.data || { ok: true };
    }

    // Estado intermedio "Revisado – en espera" del pedido pendiente de aprobación:
    // Cartera/admin lo miraron pero aún no lo aprueban; la nota es obligatoria y la
    // ve el comercial en Pedidos. El pedido sigue 'Pendiente de aprobación'.
    if (action === 'marcarRevisionPedido') {
      var res = await _sb.rpc('marcar_revision_pedido', {
        p_pedido_ids: body.pedido_ids || [],
        p_nota: body.nota || ''
      });
      if (res.error) return { ok: false, error: res.error.message };
      return res.data || { ok: true };
    }

    // Bloquear al cliente (ClientesUnicos.Estado) por NIT — opcional, lo
    // ofrece el panel de Pedidos tras bloquear un pedido por cartera.
    // El bloqueo es específico de la empresa del pedido (no afecta la
    // relación del cliente con las demás empresas del holding).
    if (action === 'bloquearClientePorNit') {
      var res = await _sb.rpc('bloquear_cliente_por_nit', {
        p_nit: body.nit || '',
        p_cliente: body.cliente || '',
        p_empresa: body.empresa || ''
      });
      if (res.error) return { ok: false, error: res.error.message };
      return res.data || { ok: true };
    }

    // ── APARTADOS DE STOCK (reserva sin remisionar) ──
    // Crea/amplía apartados de la MISMA empresa del pedido. La RPC valida
    // rol (admin/editor) y que no exceda lo pedido.
    if (action === 'crearApartados') {
      var res = await _sb.rpc('crear_apartados_pedido', { p_items: body.items || [] });
      if (res.error) return { ok: false, error: res.error.message };
      return res.data || { ok: true };
    }
    // Descomprometer: libera apartados activos de un pedido (total, o por
    // línea/empresa) y anula las OC de traslado abiertas del pedido.
    if (action === 'liberarApartadosPedido') {
      var res = await _sb.rpc('liberar_apartados_pedido', {
        p_empresa: body.empresa || '',
        p_consecutivo: String(body.consecutivo || ''),
        p_pedido_id: (body.pedido_id != null ? body.pedido_id : null),
        p_empresa_stock: (body.empresa_stock != null ? body.empresa_stock : null),
        p_motivo: body.motivo || '',
        // Ids de las líneas del pedido exacto (cliente incluido): evita que
        // otro cliente con el mismo N° de pedido sea liberado/anulado también.
        p_pedido_ids: (Array.isArray(body.pedido_ids) && body.pedido_ids.length ? body.pedido_ids : null)
      });
      if (res.error) return { ok: false, error: res.error.message };
      return res.data || { ok: true };
    }
    // Consumir un apartado al emitir la remisión real (lo pasa a Consumido
    // o reduce su cantidad). Best-effort: si no hay apartado devuelve ok.
    if (action === 'consumirApartados') {
      var res = await _sb.rpc('consumir_apartados_pedido', {
        p_pedido_id: body.pedido_id,
        p_empresa_stock: body.empresa_stock || '',
        p_cantidad: Number(body.cantidad) || 0,
        p_remision: body.remision || ''
      });
      if (res.error) return { ok: false, error: res.error.message };
      return res.data || { ok: true };
    }

    // ── APARTADOS DE STOCK PARA MUESTRAS (espejo de los de pedido) ──
    if (action === 'crearApartadosMuestra') {
      var res = await _sb.rpc('crear_apartados_muestra', { p_items: body.items || [] });
      if (res.error) return { ok: false, error: res.error.message };
      return res.data || { ok: true };
    }
    if (action === 'liberarApartadosMuestra') {
      var res = await _sb.rpc('liberar_apartados_muestra', {
        p_empresa: body.empresa || '',
        p_consecutivo: String(body.consecutivo || ''),
        p_muestra_id: (body.muestra_id != null ? body.muestra_id : null),
        p_empresa_stock: (body.empresa_stock != null ? body.empresa_stock : null),
        p_motivo: body.motivo || ''
      });
      if (res.error) return { ok: false, error: res.error.message };
      return res.data || { ok: true };
    }
    if (action === 'consumirApartadosMuestra') {
      var res = await _sb.rpc('consumir_apartados_muestra', {
        p_muestra_id: body.muestra_id,
        p_empresa_stock: body.empresa_stock || '',
        p_cantidad: Number(body.cantidad) || 0,
        p_remision: body.remision || ''
      });
      if (res.error) return { ok: false, error: res.error.message };
      return res.data || { ok: true };
    }

    // ── INGRESOS ──

    if (action === 'agregarIngreso') {
      var now = new Date().toISOString().slice(0, 19).replace('T', ' ');
      var lineas = body.lineas || [];
      if (!lineas.length && body.Producto) {
        lineas = [{ Producto: body.Producto, Presentacion: body.Presentacion, Cantidad: body.Cantidad }];
      }
      var remOrigen = (body.Remision_Origen || '').trim();
      var remDestino = (body.Remision_Destino || '').trim();
      var origen = (body.Origen || '').trim();
      var empOrigen = (body.Empresa_Origen || '').trim();
      var empDestino = (body.Empresa_Destino || '').trim();
      var esPlanta = /planta/i.test(origen);
      var esHolding = _esEmpresaHolding(empOrigen);
      var _histIng = body.Historico === true;
      // Carga histórica: nunca consumir el contador vivo de remisiones
      // (generar_remision); el módulo debe mandar Remision_Origen/Destino
      // como texto libre (puede quedar vacío si no aplica).
      if (!_histIng) {
        if (!remDestino && empDestino) {
          remDestino = await _genRem(empDestino, 'ENTRADA');
        }
        if (!remOrigen && esHolding && !esPlanta && empOrigen !== empDestino) {
          remOrigen = await _genRem(empOrigen, 'SALIDA');
        }
      }
      var rows = lineas.map(function(lin) {
        return {
          Fecha: body.Fecha || '', Origen: body.Origen || '',
          Empresa_Origen: body.Empresa_Origen || '', Empresa_Destino: body.Empresa_Destino || '',
          Producto: lin.Producto || '', Presentacion: lin.Presentacion || '',
          Cantidad: Number(lin.Cantidad) || 0, Responsable: body.Responsable || '',
          Remision_Origen: remOrigen, Remision_Destino: remDestino,
          Observaciones: body.Observaciones || '', Fecha_Registro: now,
          Reenvase_Ref: (body.Reenvase_Ref || '').trim(),
          // Tipo de ingreso (FABRICADO, PT_PROVEEDOR, REENVASE, ...). Si llega vacío,
          // el trigger trg_ingresos_tipo_defecto lo deduce en la base.
          Tipo_Ingreso: (body.Tipo_Ingreso || '').trim(),
          Historico: _histIng,
          creado_por: _uid()
        };
      });
      var res = await _sb.from('Ingresos').insert(rows);
      if (res.error) return { ok: false, error: res.error.message };
      return { ok: true, added: rows.length, remision_origen: remOrigen, remision_destino: remDestino };
    }

    if (action === 'editarIngreso') {
      var remOrigenE = (body.Remision_Origen || '').trim();
      var remDestinoE = (body.Remision_Destino || '').trim();
      var origenE = (body.Origen || '').trim();
      var empOrigenE = (body.Empresa_Origen || '').trim();
      var empDestinoE = (body.Empresa_Destino || '').trim();
      var esPlantaE = /planta/i.test(origenE);
      var esHoldingE = _esEmpresaHolding(empOrigenE);
      if (!remDestinoE && empDestinoE && !body._remision_destino_existente) {
        remDestinoE = await _genRem(empDestinoE, 'ENTRADA');
      }
      if (!remOrigenE && esHoldingE && !esPlantaE && empOrigenE !== empDestinoE && !body._remision_origen_existente) {
        remOrigenE = await _genRem(empOrigenE, 'SALIDA');
      }
      var _updIng = {
        Fecha: body.Fecha || '', Origen: body.Origen || '',
        Empresa_Origen: body.Empresa_Origen || '', Empresa_Destino: body.Empresa_Destino || '',
        Producto: body.Producto || '', Presentacion: body.Presentacion || '',
        Cantidad: Number(body.Cantidad) || 0, Responsable: body.Responsable || '',
        Remision_Origen: remOrigenE, Remision_Destino: remDestinoE,
        Observaciones: body.Observaciones || '',
        modificado_por: _uid()
      };
      // Solo tocar el vínculo a la salida a producción si el form lo envía.
      if (body.Reenvase_Ref !== undefined) _updIng.Reenvase_Ref = (body.Reenvase_Ref || '').trim();
      // Igual con el tipo: solo si el form lo envía (vacío = que la base lo deduzca).
      if (body.Tipo_Ingreso !== undefined) _updIng.Tipo_Ingreso = (body.Tipo_Ingreso || '').trim();
      var res = await _sb.from('Ingresos').update(_updIng).eq('id', body.row);
      if (res.error) return { ok: false, error: res.error.message };
      return { ok: true, updated: 1, remision_origen: remOrigenE, remision_destino: remDestinoE };
    }

    if (action === 'eliminarIngreso') {
      var res = await _sb.from('Ingresos').delete().eq('id', body.row);
      if (res.error) return { ok: false, error: res.error.message };
      return { ok: true, deleted: 1 };
    }

    // ── DEVOLUCIONES ──

    if (action === 'agregarDevolucion') {
      var now = new Date().toISOString().slice(0, 19).replace('T', ' ');
      var lineas = body.lineas || [];
      if (!lineas.length && body.Producto) {
        lineas = [{
          Producto: body.Producto, Presentacion: body.Presentacion, Cantidad: body.Cantidad,
          Cant_Entregada: body.Cant_Entregada, Valor_Unitario: body.Valor_Unitario, Valor_Total: body.Valor_Total
        }];
      }
      // Carga histórica: la devolución ya ocurrió, así que se captura
      // directamente resuelta (Estado/remisiones), sin pasar por el flujo
      // normal "tramitarDevolucion" (que consume el contador vivo de
      // remisiones).
      var _histDev = body.Historico === true;
      var rows = lineas.map(function(lin) {
        var cant = Number(lin.Cantidad) || 0;
        var vU = Number(lin.Valor_Unitario) || 0;
        var row = {
          Fecha: body.Fecha || '', Empresa: body.Empresa || '', Consecutivo: body.Consecutivo || '',
          Vendedor: body.Vendedor || '', Cliente: body.Cliente || '', NIT: body.NIT || '',
          Direccion: body.Direccion || '', Municipio: body.Municipio || '',
          Departamento: body.Departamento || '', Telefono: body.Telefono || '',
          Num_Factura: lin.Num_Factura || body.Num_Factura || '', Producto: lin.Producto || '',
          Presentacion: lin.Presentacion || '', Cantidad: cant,
          Cant_Entregada: Number(lin.Cant_Entregada) || 0, Valor_Unitario: vU,
          Valor_Total: Number(lin.Valor_Total) || (cant * vU),
          Motivo: body.Motivo || '', Observaciones: body.Observaciones || '',
          Estado: _histDev ? (body.Estado || 'Tramitada') : 'Pendiente',
          Remision: _histDev ? (body.Remision || '') : '',
          Fecha_Devolucion: _histDev ? (body.Fecha_Devolucion || '') : '',
          Fecha_Registro: now,
          Historico: _histDev,
          creado_por: _uid()
        };
        if (_histDev) {
          row.Remision_Ingreso = body.Remision_Ingreso || '';
          row.Bodega_Ingreso = body.Bodega_Ingreso || '';
          row.Fecha_Ingreso = body.Fecha_Ingreso || '';
          row.Remision_Salida = body.Remision_Salida || '';
          row.Bodega_Salida = body.Bodega_Salida || '';
          row.Fecha_Salida = body.Fecha_Salida || '';
        }
        return row;
      });
      var res = await _sb.from('Devoluciones').insert(rows);
      if (res.error) return { ok: false, error: res.error.message };
      return { ok: true, added: rows.length };
    }

    if (action === 'editarDevolucion') {
      var cant = Number(body.Cantidad) || 0;
      var vU = Number(body.Valor_Unitario) || 0;
      var upd = {
        Fecha: body.Fecha || '', Empresa: body.Empresa || '', Consecutivo: body.Consecutivo || '',
        Vendedor: body.Vendedor || '', Cliente: body.Cliente || '', NIT: body.NIT || '',
        Direccion: body.Direccion || '', Municipio: body.Municipio || '',
        Departamento: body.Departamento || '', Telefono: body.Telefono || '',
        Num_Factura: body.Num_Factura || '', Producto: body.Producto || '',
        Presentacion: body.Presentacion || '', Cantidad: cant,
        Cant_Entregada: Number(body.Cant_Entregada) || 0, Valor_Unitario: vU,
        Valor_Total: Number(body.Valor_Total) || (cant * vU),
        Motivo: body.Motivo || '', Observaciones: body.Observaciones || ''
      };
      if (body.Remision !== undefined) upd.Remision = body.Remision;
      if (body.Fecha_Devolucion !== undefined) upd.Fecha_Devolucion = body.Fecha_Devolucion;
      if (body.Estado !== undefined) upd.Estado = body.Estado;
      upd.modificado_por = _uid();
      var res = await _sb.from('Devoluciones').update(upd).eq('id', body.row);
      if (res.error) return { ok: false, error: res.error.message };
      return { ok: true, updated: 1 };
    }

    if (action === 'tramitarDevolucion') {
      var lineas = body.lineas || [];
      var nuevasLineas = body.nuevas_lineas || [];
      var genIngreso = body.generar_remision_ingreso !== false;
      var genSalida = body.generar_remision_salida !== false;
      var remIngDev = genIngreso ? (body.Remision_Ingreso || '').trim() : '';
      var remSalDev = genSalida ? (body.Remision_Salida || '').trim() : '';
      var empDev = (body.Empresa || '').trim();
      // Reutiliza la remisión que ya traigan las líneas de un intento anterior
      // (evita quemar un consecutivo nuevo al reintentar tras un error).
      var _devIds = lineas.map(function(l) { return l.id; }).filter(function(x) { return x != null; });
      if (_devIds.length && ((genIngreso && !remIngDev) || (genSalida && !remSalDev))) {
        var peekDev = await _sb.from('Devoluciones')
          .select('Remision_Ingreso,Remision_Salida').in('id', _devIds);
        (peekDev.data || []).forEach(function(rw) {
          if (genIngreso && !remIngDev && String(rw.Remision_Ingreso || '').trim()) remIngDev = String(rw.Remision_Ingreso).trim();
          if (genSalida && !remSalDev && String(rw.Remision_Salida || '').trim()) remSalDev = String(rw.Remision_Salida).trim();
        });
      }
      if (empDev) {
        if (genIngreso && !remIngDev) remIngDev = await _genRem(empDev, 'ENTRADA');
        if (genSalida && !remSalDev) remSalDev = await _genRem(empDev, 'SALIDA');
      }
      var nuevasAdded = 0;
      if (nuevasLineas.length && lineas.length) {
        var refRes = await _sb.from('Devoluciones').select('*').eq('id', lineas[0].id).single();
        if (refRes.data) {
          var ref = refRes.data;
          var now = new Date().toISOString().slice(0, 19).replace('T', ' ');
          var newRows = nuevasLineas.map(function(nl) {
            var cant = Number(nl.Cantidad) || 0;
            var row = {
              Fecha: ref.Fecha || '', Empresa: ref.Empresa || '', Consecutivo: ref.Consecutivo || '',
              Vendedor: ref.Vendedor || '', Cliente: ref.Cliente || '', NIT: ref.NIT || '',
              Direccion: ref.Direccion || '', Municipio: ref.Municipio || '',
              Departamento: ref.Departamento || '', Telefono: ref.Telefono || '',
              Num_Factura: nl.Num_Factura || '', Producto: nl.Producto || '',
              Presentacion: nl.Presentacion || '', Cantidad: cant,
              Cant_Entregada: Number(nl.Cant_Entregada) || 0,
              Valor_Unitario: Number(nl.Valor_Unitario) || 0,
              Valor_Total: Number(nl.Valor_Total) || 0,
              Motivo: ref.Motivo || '', Observaciones: ref.Observaciones || '',
              Estado: 'Tramitada',
              Fecha_Registro: now,
              creado_por: _uid(), modificado_por: _uid()
            };
            if (genIngreso) {
              row.Remision = remIngDev; row.Fecha_Devolucion = body.Fecha_Ingreso || '';
              row.Remision_Ingreso = remIngDev; row.Bodega_Ingreso = body.Bodega_Ingreso || 'Productos Buenos';
              row.Fecha_Ingreso = body.Fecha_Ingreso || '';
            }
            if (genSalida) {
              row.Remision_Salida = remSalDev; row.Bodega_Salida = body.Bodega_Salida || 'Productos Buenos';
              row.Fecha_Salida = body.Fecha_Salida || '';
            }
            return row;
          });
          var insRes = await _sb.from('Devoluciones').insert(newRows);
          if (insRes.error) return { ok: false, error: insRes.error.message };
          nuevasAdded = newRows.length;
        }
      }
      for (var i = 0; i < lineas.length; i++) {
        var lin = lineas[i];
        var upd = {
          Cant_Entregada: Number(lin.Cant_Entregada) || 0,
          Estado: 'Tramitada',
          modificado_por: _uid()
        };
        if (genIngreso) {
          upd.Remision = remIngDev;
          upd.Fecha_Devolucion = body.Fecha_Ingreso || '';
          upd.Remision_Ingreso = remIngDev;
          upd.Bodega_Ingreso = body.Bodega_Ingreso || 'Productos Buenos';
          upd.Fecha_Ingreso = body.Fecha_Ingreso || '';
        }
        if (genSalida) {
          upd.Remision_Salida = remSalDev;
          upd.Bodega_Salida = body.Bodega_Salida || 'Productos Buenos';
          upd.Fecha_Salida = body.Fecha_Salida || '';
        }
        var res = await _sb.from('Devoluciones').update(upd).eq('id', lin.id);
        if (res.error) return { ok: false, error: res.error.message };
      }
      return { ok: true, updated: lineas.length, nuevas_added: nuevasAdded, remision_ingreso: remIngDev, remision_salida: remSalDev };
    }

    // Remisión ADICIONAL de ingreso y/o salida sobre una devolución ya tramitada
    // («↩ Reabrir»). Cada remisión es una fila NUEVA con un solo lado y su propia
    // cantidad (Tipo_Adicional + Linea_Origen_Id); Kardex/Existencias/_kx_movs
    // descartan todo movimiento sin número de remisión, así que la fila de RS no
    // suma entrada y la de RE no resta salida. Las líneas originales no se tocan.
    // Tope por línea (releído del servidor): vigente + nuevo ≤ Cant. Solicitada,
    // sin contar remisiones anuladas.
    if (action === 'agregarRemisionAdicionalDevolucion') {
      var adIng = body.ingreso || null;
      var adSal = body.salida || null;
      if (!adIng && !adSal) return { ok: false, error: 'Elige al menos una remisión (ingreso o salida)' };
      if (adIng && !adIng.Fecha) return { ok: false, error: 'Falta la fecha de ingreso' };
      if (adSal && !adSal.Fecha) return { ok: false, error: 'Falta la fecha de salida' };
      var adLineas = (body.lineas || []).filter(function(l) { return l && l.id != null; });
      if (!adLineas.length) return { ok: false, error: 'No hay líneas para la remisión adicional' };
      var adIds = adLineas.map(function(l) { return l.id; });

      var adOrigRes = await _sb.from('Devoluciones').select('*').in('id', adIds);
      if (adOrigRes.error) return { ok: false, error: adOrigRes.error.message };
      var adExtrasRes = await _sb.from('Devoluciones').select('*').in('Linea_Origen_Id', adIds);
      if (adExtrasRes.error) return { ok: false, error: adExtrasRes.error.message };
      var adOrig = {};
      (adOrigRes.data || []).forEach(function(r) { adOrig[r.id] = r; });
      var adExtrasPorLinea = {};
      var adRems = {};
      (adOrigRes.data || []).forEach(function(r) {
        [r.Remision, r.Remision_Ingreso, r.Remision_Salida].forEach(function(x) { x = String(x || '').trim(); if (x) adRems[x] = true; });
      });
      (adExtrasRes.data || []).forEach(function(e) {
        (adExtrasPorLinea[e.Linea_Origen_Id] = adExtrasPorLinea[e.Linea_Origen_Id] || []).push(e);
        [e.Remision, e.Remision_Ingreso, e.Remision_Salida].forEach(function(x) { x = String(x || '').trim(); if (x) adRems[x] = true; });
      });
      var adAnul = {};
      var adRemList = Object.keys(adRems);
      if (adRemList.length) {
        var adAnulRes = await _sb.from('RemisionesAnuladas').select('Remision').in('Remision', adRemList);
        if (adAnulRes.error) return { ok: false, error: adAnulRes.error.message };
        (adAnulRes.data || []).forEach(function(a) { var x = String(a.Remision || '').trim(); if (x) adAnul[x] = true; });
      }

      var adEmp = '';
      var adPlan = [];   // { o, ci, cs }
      for (var ai = 0; ai < adLineas.length; ai++) {
        var adO = adOrig[adLineas[ai].id];
        if (!adO) return { ok: false, error: 'No se encontró una de las líneas de la devolución' };
        if (adO.Tipo_Adicional) return { ok: false, error: 'No se puede agregar una remisión adicional sobre otra remisión adicional' };
        if (String(adO.Estado || '') !== 'Tramitada') return { ok: false, error: 'La devolución no está tramitada' };
        if (adO.Historico === true) return { ok: false, error: 'Las cargas históricas no admiten remisiones adicionales' };
        if (adO.Muestra_Id != null) return { ok: false, error: 'Las devoluciones de muestras no admiten remisiones adicionales' };
        if (!adEmp) adEmp = String(adO.Empresa || '').trim();
        else if (String(adO.Empresa || '').trim() !== adEmp) return { ok: false, error: 'Las líneas son de empresas distintas' };

        var ciN = adIng ? Number(adLineas[ai].cant_ingreso) : 0;
        var csN = adSal ? Number(adLineas[ai].cant_salida) : 0;
        var ci = (isFinite(ciN) && ciN > 0) ? ciN : 0;
        var cs = (isFinite(csN) && csN > 0) ? csN : 0;
        var adSolic = Number(adO.Cantidad) || 0;
        var adExt = adExtrasPorLinea[adO.id] || [];
        if (ci > 0 && devCantVigente(adO, adExt, 'Ingreso', adAnul) + ci > adSolic + 1e-9) {
          return { ok: false, error: 'Ingreso de ' + (adO.Producto || 'la línea') + ': lo devuelto no puede superar lo solicitado (' + adSolic + ')' };
        }
        if (cs > 0 && devCantVigente(adO, adExt, 'Salida', adAnul) + cs > adSolic + 1e-9) {
          return { ok: false, error: 'Salida de ' + (adO.Producto || 'la línea') + ': lo repuesto no puede superar lo solicitado (' + adSolic + ')' };
        }
        adPlan.push({ o: adO, ci: ci, cs: cs });
      }
      var adHayIng = adPlan.some(function(p) { return p.ci > 0; });
      var adHaySal = adPlan.some(function(p) { return p.cs > 0; });
      if (adIng && !adHayIng) return { ok: false, error: 'Indica la cantidad de ingreso en al menos una línea (o desmarca el ingreso)' };
      if (adSal && !adHaySal) return { ok: false, error: 'Indica la cantidad de salida en al menos una línea (o desmarca la salida)' };
      if (!adEmp) return { ok: false, error: 'Falta la empresa de la devolución' };

      var adRemIng = '', adRemSal = '';
      if (adHayIng) adRemIng = await _genRem(adEmp, 'ENTRADA');
      if (adHaySal) adRemSal = await _genRem(adEmp, 'SALIDA');

      var adNow = new Date().toISOString().slice(0, 19).replace('T', ' ');
      var adNota = String(body.Observaciones || '').trim();
      function adFila(o, tipo, cant) {
        var f = {
          Fecha: o.Fecha || '', Empresa: o.Empresa || '', Consecutivo: o.Consecutivo || '',
          Vendedor: o.Vendedor || '', Cliente: o.Cliente || '', NIT: o.NIT || '',
          Direccion: o.Direccion || '', Municipio: o.Municipio || '',
          Departamento: o.Departamento || '', Telefono: o.Telefono || '',
          Num_Factura: o.Num_Factura || '', Producto: o.Producto || '',
          Presentacion: o.Presentacion || '', Cantidad: cant, Cant_Entregada: cant,
          Valor_Unitario: 0, Valor_Total: 0,
          Motivo: o.Motivo || '', Observaciones: adNota,
          Estado: 'Tramitada', Fecha_Registro: adNow,
          Tipo_Adicional: tipo, Linea_Origen_Id: o.id,
          creado_por: _uid(), modificado_por: _uid()
        };
        if (tipo === 'Ingreso') {
          f.Remision = adRemIng; f.Remision_Ingreso = adRemIng;
          f.Bodega_Ingreso = adIng.Bodega || 'Productos Buenos';
          f.Fecha_Ingreso = adIng.Fecha; f.Fecha_Devolucion = adIng.Fecha;
        } else {
          f.Remision_Salida = adRemSal;
          f.Bodega_Salida = adSal.Bodega || 'Productos Buenos';
          f.Fecha_Salida = adSal.Fecha;
        }
        return f;
      }
      var adFilas = [];
      adPlan.forEach(function(p) {
        if (p.ci > 0) adFilas.push(adFila(p.o, 'Ingreso', p.ci));
        if (p.cs > 0) adFilas.push(adFila(p.o, 'Salida', p.cs));
      });
      var adIns = await _sb.from('Devoluciones').insert(adFilas);
      if (adIns.error) return { ok: false, error: adIns.error.message };
      return { ok: true, added: adFilas.length, remision_ingreso: adRemIng, remision_salida: adRemSal };
    }

    // Devolución de muestras NO utilizadas: vuelven a "Productos Buenos" de la
    // empresa. Se registra directamente TRAMITADA (la mercancía ya llegó) con su
    // remisión de ingreso (RE) — automática o manual. kardex.js / existencias.js
    // ya cuentan una Devolución tramitada como ENTRADA de la empresa; el tope
    // "devuelto ≤ despachado" lo hace cumplir el trigger fn_devoluciones_no_sobre_muestra.
    if (action === 'registrarDevolucionMuestra') {
      var lineasDM = (body.lineas || []).filter(function(l) { return l.muestra_id && Number(l.Cantidad) > 0; });
      if (!lineasDM.length) return { ok: false, error: 'No hay cantidades a devolver' };
      var empDM = (body.Empresa || '').trim();
      if (!empDM) return { ok: false, error: 'Falta la empresa' };
      var remDM = (body.Remision || '').trim();
      if (!remDM) remDM = await _genRem(empDM, 'ENTRADA');
      var nowDM = new Date().toISOString().slice(0, 19).replace('T', ' ');
      var rowsDM = lineasDM.map(function(l) {
        var cantDM = Number(l.Cantidad) || 0;
        return {
          Fecha: body.Fecha || '', Empresa: empDM, Consecutivo: body.Consecutivo || '',
          Vendedor: body.Vendedor || '', Cliente: body.Cliente || '',
          Municipio: body.Municipio || '', Departamento: body.Departamento || '',
          Producto: l.Producto || '', Presentacion: l.Presentacion || '',
          Cantidad: cantDM, Cant_Entregada: cantDM,
          Valor_Unitario: 0, Valor_Total: 0,
          Motivo: body.Motivo || 'Devolución de muestra no utilizada',
          Observaciones: body.Observaciones || '',
          Estado: 'Tramitada', Fecha_Registro: nowDM,
          Remision: remDM, Remision_Ingreso: remDM,
          Bodega_Ingreso: 'Productos Buenos',
          Fecha_Devolucion: body.Fecha || '', Fecha_Ingreso: body.Fecha || '',
          Muestra_Id: l.muestra_id, Muestra_Ref: body.Muestra_Ref || '',
          creado_por: _uid(), modificado_por: _uid()
        };
      });
      var resDM = await _sb.from('Devoluciones').insert(rowsDM);
      if (resDM.error) return { ok: false, error: resDM.error.message };
      return { ok: true, added: rowsDM.length, remision: remDM };
    }

    if (action === 'eliminarDevolucion') {
      var res = await _sb.from('Devoluciones').delete().eq('id', body.row);
      if (res.error) return { ok: false, error: res.error.message };
      return { ok: true, deleted: 1 };
    }

    // ── CAMBIOS DE MERCANCIA ──

    if (action === 'agregarCambio') {
      var now = new Date().toISOString().slice(0, 19).replace('T', ' ');
      var h = body.header || {};
      // Carga histórica: el cambio ya se tramitó, así que se captura
      // resuelto (Estado/remisiones) directamente en el alta, sin pasar
      // por 'gestionarCambio' (que consume el contador vivo de remisiones).
      var _histCam = h.Historico === true;
      var _estadoHistCam = h.Estado || 'Cerrado';
      var allLines = [];
      (body.lineasCambiar || []).forEach(function(lin) {
        var rowCam = {
          Empresa: h.Empresa || '', Fecha_Solicitud: h.Fecha_Solicitud || '',
          Fecha_Recogida: h.Fecha_Recogida || '', Consecutivo: h.Consecutivo || '',
          Cliente: h.Cliente || '', NIT: h.NIT || '', Telefono: h.Telefono || '',
          Sucursal: h.Sucursal || '', Direccion_Envio: h.Direccion_Envio || '',
          Municipio: h.Municipio || '', Departamento: h.Departamento || '',
          Correo: h.Correo || '', Num_Factura: h.Num_Factura || '',
          Fecha_Compra: h.Fecha_Compra || '', Tipo_Linea: 'CAMBIAR',
          Producto: lin.Producto || '', Cantidad: Number(lin.Cantidad) || 0,
          Lote_Vencimiento: lin.Lote_Vencimiento || '',
          Razon_Cambio: lin.Razon_Cambio || '', Fecha_Cambio: '',
          Valor_Cliente: Number(h.Valor_Cliente) || 0,
          Valor_Empresa: Number(h.Valor_Empresa) || 0,
          Observaciones: h.Observaciones || '', Estado: _histCam ? _estadoHistCam : 'Pendiente',
          Fecha_Registro: now, Historico: _histCam, creado_por: _uid()
        };
        if (_histCam) {
          rowCam.Remision_Ingreso = h.Remision_Ingreso || '';
          rowCam.Bodega_Ingreso = h.Bodega_Ingreso || 'Productos Buenos';
          rowCam.Fecha_Ingreso = h.Fecha_Ingreso || '';
        }
        allLines.push(rowCam);
      });
      (body.lineasEntregar || []).forEach(function(lin) {
        var rowEnt = {
          Empresa: h.Empresa || '', Fecha_Solicitud: h.Fecha_Solicitud || '',
          Fecha_Recogida: h.Fecha_Recogida || '', Consecutivo: h.Consecutivo || '',
          Cliente: h.Cliente || '', NIT: h.NIT || '', Telefono: h.Telefono || '',
          Sucursal: h.Sucursal || '', Direccion_Envio: h.Direccion_Envio || '',
          Municipio: h.Municipio || '', Departamento: h.Departamento || '',
          Correo: h.Correo || '', Num_Factura: h.Num_Factura || '',
          Fecha_Compra: h.Fecha_Compra || '', Tipo_Linea: 'ENTREGAR',
          Producto: lin.Producto || '', Cantidad: Number(lin.Cantidad) || 0,
          Lote_Vencimiento: lin.Lote_Vencimiento || '',
          Razon_Cambio: '', Fecha_Cambio: lin.Fecha_Cambio || '',
          Valor_Cliente: Number(h.Valor_Cliente) || 0,
          Valor_Empresa: Number(h.Valor_Empresa) || 0,
          Observaciones: h.Observaciones || '', Estado: _histCam ? _estadoHistCam : 'Pendiente',
          Fecha_Registro: now, Historico: _histCam, creado_por: _uid()
        };
        if (_histCam) {
          rowEnt.Cant_Entregada = Number(lin.Cantidad) || 0;
          rowEnt.Remision_Salida = h.Remision_Salida || '';
          rowEnt.Bodega_Salida = h.Bodega_Salida || 'Productos Buenos';
          rowEnt.Fecha_Salida = h.Fecha_Salida || '';
        }
        allLines.push(rowEnt);
      });
      if (!allLines.length) return { ok: false, error: 'Sin líneas' };
      var res = await _sb.from('CambiosMercancia').insert(allLines);
      if (res.error) return { ok: false, error: res.error.message };
      return { ok: true, added: allLines.length };
    }

    // Trámite parcial: una pasada de ingreso y/o salida con las cantidades reales de cada línea (cada
    // lado con su propia remisión), o el cierre con faltante / sin recepción. Todo ocurre en el RPC
    // tramitar_cambio (atómico y con las filas bloqueadas): si falla, no se escribe nada y apiPost()
    // libera las remisiones que se alcanzaron a generar.
    //   body: { Empresa, ids, lados: 'ambos'|'ingreso'|'salida'|'faltante'|'sinrecepcion', Observacion,
    //           ingreso: {Remision?, Bodega, Fecha, lineas:[{id,cant}]},
    //           salida:  {Remision?, Bodega, Fecha, lineas:[{id,cant,directa}]} }
    if (action === 'tramitarCambio') {
      var ladosT = body.lados || 'ambos';
      var empT = (body.Empresa || '').trim();
      var payloadT = { ids: body.ids || [], lados: ladosT, observacion: String(body.Observacion || '').trim() };
      if (ladosT === 'ambos' || ladosT === 'ingreso') {
        var ingT = body.ingreso || {};
        var remIngT = String(ingT.Remision || '').trim();
        if (!remIngT && empT) remIngT = await _genRem(empT, 'ENTRADA');
        payloadT.ingreso = { rem: remIngT, bodega: ingT.Bodega || 'Productos Buenos', fecha: ingT.Fecha || '', lineas: ingT.lineas || [] };
      }
      if (ladosT === 'ambos' || ladosT === 'salida') {
        var salT = body.salida || {};
        var remSalT = String(salT.Remision || '').trim();
        if (!remSalT && empT) remSalT = await _genRem(empT, 'SALIDA');
        payloadT.salida = { rem: remSalT, bodega: salT.Bodega || 'Productos Buenos', fecha: salT.Fecha || '', lineas: salT.lineas || [] };
      }
      var resT = await _sb.rpc('tramitar_cambio', { p_payload: payloadT });
      if (resT.error) return { ok: false, error: resT.error.message };
      var dT = resT.data || {};
      return {
        ok: true, estado: dT.estado,
        remision_ingreso: dT.remision_ingreso || '', remision_salida: dT.remision_salida || '',
        pend_ing: dT.pend_ing || 0, pend_sal: dT.pend_sal || 0,
        sin_recepcion: ladosT === 'sinrecepcion', con_faltante: ladosT === 'faltante'
      };
    }

    if (action === 'gestionarCambio') {
      var ids = body.ids || [];
      // Versión anterior de «Gestionar» (una remisión por lado, cantidad completa): si el cambio ya se
      // tramitó por partes no se debe pisar con ella (pestaña abierta con el código viejo).
      if (ids.length) {
        var peekMovs = await _sb.from('CambiosMercancia').select('Movs_Ingreso,Movs_Salida').in('id', ids);
        if ((peekMovs.data || []).some(function(rw) { return camTieneMovimientos([rw]); })) {
          return { ok: false, error: 'Este cambio se tramita por partes: recarga la página (Ctrl+F5) para usar la versión actual.' };
        }
      }
      // 'ambos' (default) | 'ingreso' | 'salida' — permite cerrar el cambio en dos pasos
      // 'sinrecepcion' = cerrar sin haber recibido el producto: no crea remisiones,
      // no mueve inventario y exige una observación que justifique el cierre.
      var ladosCam = body.lados || 'ambos';
      var sinRecepCam = ladosCam === 'sinrecepcion';
      var obsCierreCam = String(body.Observacion_Cierre || '').trim();
      if (sinRecepCam && obsCierreCam.length < 10) {
        return { ok: false, error: 'Escribe la observación que justifica cerrar sin recibir el producto (mínimo 10 caracteres)' };
      }
      var doIngCam = ladosCam === 'ambos' || ladosCam === 'ingreso';
      var doSalCam = ladosCam === 'ambos' || ladosCam === 'salida';
      var remIngCam = (body.Remision_Ingreso || '').trim();
      var remSalCam = (body.Remision_Salida || '').trim();
      var empCam = (body.Empresa || '').trim();
      // Si las filas ya traen una remisión de un intento anterior (p. ej. el
      // guardado falló en una línea posterior tras escribir esta), se reutiliza
      // en vez de generar y "quemar" un consecutivo nuevo al reintentar.
      if (ids.length && ((doIngCam && !remIngCam) || (doSalCam && !remSalCam))) {
        var peekCam = await _sb.from('CambiosMercancia')
          .select('Remision_Ingreso,Remision_Salida').in('id', ids);
        (peekCam.data || []).forEach(function(rw) {
          if (doIngCam && !remIngCam && String(rw.Remision_Ingreso || '').trim()) remIngCam = String(rw.Remision_Ingreso).trim();
          if (doSalCam && !remSalCam && String(rw.Remision_Salida || '').trim()) remSalCam = String(rw.Remision_Salida).trim();
        });
      }
      if (empCam) {
        if (doIngCam && !remIngCam) remIngCam = await _genRem(empCam, 'ENTRADA');
        if (doSalCam && !remSalCam) remSalCam = await _genRem(empCam, 'SALIDA');
      }
      var entregasUpd = body.entregasUpdate || {};
      var estadoFinalCam = 'Cerrado';
      for (var i = 0; i < ids.length; i++) {
        var curRes = await _sb.from('CambiosMercancia')
          .select('Remision_Ingreso,Remision_Salida,Cant_Entregada').eq('id', ids[i]).single();
        var curCam = curRes.data || {};
        var rowRemIng = String(curCam.Remision_Ingreso || '').trim();
        var rowRemSal = String(curCam.Remision_Salida || '').trim();
        var updObj = { modificado_por: _uid() };
        if (doIngCam) {
          updObj.Remision_Ingreso = remIngCam;
          updObj.Bodega_Ingreso = body.Bodega_Ingreso || 'Productos Buenos';
          updObj.Fecha_Ingreso = body.Fecha_Ingreso || '';
          rowRemIng = remIngCam;
        }
        if (doSalCam) {
          updObj.Remision_Salida = remSalCam;
          updObj.Bodega_Salida = body.Bodega_Salida || 'Productos Buenos';
          updObj.Fecha_Salida = body.Fecha_Salida || '';
          rowRemSal = remSalCam;
        }
        var estadoRow = (rowRemIng && rowRemSal) ? 'Cerrado' : 'Parcial';
        if (sinRecepCam) {
          // Si ya se recibió el producto no aplica "sin recepción". Una salida ya
          // registrada se respeta tal cual (queda en la fila); solo se cierra.
          if (rowRemIng) return { ok: false, error: 'Este cambio ya tiene el ingreso registrado: no se puede cerrar como "sin recibir producto"' };
          estadoRow = 'Cerrado';
          updObj.Cierre_Sin_Recepcion = true;
          updObj.Observacion_Cierre = obsCierreCam;
        }
        updObj.Estado = estadoRow;
        if (estadoRow !== 'Cerrado') estadoFinalCam = 'Parcial';
        if (doSalCam && entregasUpd[ids[i]]) {
          var prev = (curCam && Number(curCam.Cant_Entregada)) || 0;
          updObj.Cant_Entregada = prev + (entregasUpd[ids[i]].cantDirecta || 0);
        }
        var res = await _sb.from('CambiosMercancia').update(updObj).eq('id', ids[i]);
        if (res.error) return { ok: false, error: res.error.message };
      }
      return {
        ok: true, updated: ids.length,
        remision_ingreso: doIngCam ? remIngCam : '',
        remision_salida: doSalCam ? remSalCam : '',
        estado: estadoFinalCam,
        sin_recepcion: sinRecepCam
      };
    }

    if (action === 'eliminarCambio') {
      var res = await _sb.from('CambiosMercancia').delete().eq('id', body.row);
      if (res.error) return { ok: false, error: res.error.message };
      return { ok: true, deleted: 1 };
    }

    // ── INVENTARIO ──

    if (action === 'agregarInventario') {
      var now = new Date().toISOString().slice(0, 19).replace('T', ' ');
      var lineas = body.lineas || [];
      if (!lineas.length && body.Producto) {
        lineas = [{
          Producto: body.Producto, Presentacion: body.Presentacion, Unidad_Medida: body.Unidad_Medida,
          Cantidad_Caja: body.Cantidad_Caja, Lote: body.Lote, Cantidad: body.Cantidad
        }];
      }
      var rows = lineas.map(function(lin) {
        return {
          Fecha: body.Fecha || '', Empresa: body.Empresa || '',
          Producto: lin.Producto || '', Presentacion: lin.Presentacion || '',
          Unidad_Medida: lin.Unidad_Medida || '', Cantidad_Caja: Number(lin.Cantidad_Caja) || 0,
          Lote: lin.Lote || '', Cantidad: Number(lin.Cantidad) || 0,
          Observaciones: body.Observaciones || '', Fecha_Registro: now,
          creado_por: _uid()
        };
      });
      var res = await _sb.from('Inventario').insert(rows);
      if (res.error) return { ok: false, error: res.error.message };
      return { ok: true, added: rows.length };
    }

    if (action === 'editarInventario') {
      var res = await _sb.from('Inventario').update({
        Fecha: body.Fecha || '', Empresa: body.Empresa || '',
        Producto: body.Producto || '', Presentacion: body.Presentacion || '',
        Unidad_Medida: body.Unidad_Medida || '', Cantidad_Caja: Number(body.Cantidad_Caja) || 0,
        Lote: body.Lote || '', Cantidad: Number(body.Cantidad) || 0,
        Observaciones: body.Observaciones || '',
        modificado_por: _uid()
      }).eq('id', body.row);
      if (res.error) return { ok: false, error: res.error.message };
      return { ok: true, updated: 1 };
    }

    if (action === 'eliminarInventario') {
      var res = await _sb.from('Inventario').delete().eq('id', body.row);
      if (res.error) return { ok: false, error: res.error.message };
      return { ok: true, deleted: 1 };
    }

    // ── ÓRDENES DE COMPRA ──

    if (action === 'agregarOrdenCompra') {
      var now = new Date().toISOString().slice(0, 19).replace('T', ' ');
      var lineas = body.lineas || [];
      if (!lineas.length && body.Producto) {
        lineas = [{
          Producto: body.Producto, Presentacion: body.Presentacion, Cantidad: body.Cantidad,
          Valor_Unitario: body.Valor_Unitario, Valor_Total: body.Valor_Total, Bonificado: body.Bonificado
        }];
      }
      var rows = lineas.map(function(lin) {
        var cant = Number(lin.Cantidad) || 0;
        var vU = Number(lin.Valor_Unitario) || 0;
        return {
          Fecha: body.Fecha || '', Empresa_Destino: body.Empresa_Destino || '',
          Empresa_Origen: body.Empresa_Origen || '', Consecutivo: body.Consecutivo || '',
          Direccion: body.Direccion || '', Bodega: body.Bodega || '', Municipio: body.Municipio || '',
          Producto: lin.Producto || '', Presentacion: lin.Presentacion || '',
          Cantidad: cant, Valor_Unitario: vU,
          Valor_Total: Number(lin.Valor_Total) || (cant * vU),
          Bonificado: lin.Bonificado || '',
          Total_Orden: Number(body.Total_Orden) || 0, Observaciones: body.Observaciones || '',
          Estado: body.Estado || 'Abierta', Fecha_Registro: now, Remision: body.Remision || '',
          Remision_Origen: body.Remision_Origen || '',
          Estado_Aprobacion: body.Estado_Aprobacion || 'Por aprobar',
          creado_por: _uid()
        };
      });
      var res = await _sb.from('OrdenesCompra').insert(rows);
      if (res.error) return { ok: false, error: res.error.message };
      return { ok: true, added: rows.length };
    }

    if (action === 'aprobarOrdenCompra') {
      if (!AUTH.canApproveOC || !AUTH.canApproveOC()) {
        return { ok: false, error: 'No tienes permiso para aprobar órdenes de compra.' };
      }
      var profOC = AUTH.getProfile();
      var aprOC = (profOC && (profOC.nombre || profOC.email)) || '';
      var payloadOC = {
        Estado_Aprobacion: 'Aprobada',
        Aprobada_Por: aprOC,
        Fecha_Aprobacion: new Date().toISOString(),
        Motivo_Rechazo: null,
        modificado_por: _uid()
      };
      var qOC = _sb.from('OrdenesCompra').update(payloadOC);
      if (Array.isArray(body.ids) && body.ids.length) {
        qOC = qOC.in('id', body.ids);
      } else {
        qOC = qOC.eq('Empresa_Destino', body.Empresa_Destino || '')
                 .eq('Empresa_Origen',  body.Empresa_Origen  || '')
                 .eq('Consecutivo',     body.Consecutivo     || '');
      }
      var resOC = await qOC.select('id');
      if (resOC.error) return { ok: false, error: resOC.error.message };
      return { ok: true, updated: (resOC.data || []).length };
    }

    if (action === 'rechazarOrdenCompra') {
      if (!AUTH.canApproveOC || !AUTH.canApproveOC()) {
        return { ok: false, error: 'No tienes permiso para rechazar órdenes de compra.' };
      }
      var profOC2 = AUTH.getProfile();
      var aprOC2 = (profOC2 && (profOC2.nombre || profOC2.email)) || '';
      var payloadOC2 = {
        Estado_Aprobacion: 'Rechazada',
        Aprobada_Por: aprOC2,
        Fecha_Aprobacion: new Date().toISOString(),
        Motivo_Rechazo: body.Motivo_Rechazo || '',
        modificado_por: _uid()
      };
      var qOC2 = _sb.from('OrdenesCompra').update(payloadOC2);
      if (Array.isArray(body.ids) && body.ids.length) {
        qOC2 = qOC2.in('id', body.ids);
      } else {
        qOC2 = qOC2.eq('Empresa_Destino', body.Empresa_Destino || '')
                   .eq('Empresa_Origen',  body.Empresa_Origen  || '')
                   .eq('Consecutivo',     body.Consecutivo     || '');
      }
      var resOC2 = await qOC2.select('id');
      if (resOC2.error) return { ok: false, error: resOC2.error.message };
      return { ok: true, updated: (resOC2.data || []).length };
    }

    if (action === 'editarOrdenCompra') {
      var cant = Number(body.Cantidad) || 0;
      var vU = Number(body.Valor_Unitario) || 0;
      var upd = {
        Fecha: body.Fecha || '', Empresa_Destino: body.Empresa_Destino || '',
        Empresa_Origen: body.Empresa_Origen || '', Consecutivo: body.Consecutivo || '',
        Direccion: body.Direccion || '', Bodega: body.Bodega || '', Municipio: body.Municipio || '',
        Producto: body.Producto || '', Presentacion: body.Presentacion || '',
        Cantidad: cant, Valor_Unitario: vU,
        Valor_Total: Number(body.Valor_Total) || (cant * vU),
        Total_Orden: Number(body.Total_Orden) || 0, Observaciones: body.Observaciones || '',
        Estado: body.Estado || 'Abierta'
      };
      if (body.Bonificado !== undefined) upd.Bonificado = body.Bonificado || '';
      var remOC = (body.Remision !== undefined) ? (body.Remision || '').trim() : undefined;
      var remOrigenOC = (body.Remision_Origen !== undefined) ? (body.Remision_Origen || '').trim() : undefined;
      var empDestOC = (body.Empresa_Destino || '').trim();
      var empOrigOC = (body.Empresa_Origen || '').trim();
      var consecOC = (body.Consecutivo || '').trim();
      var generatedRemOC = {};
      // DIFERIDAS: una OC de traslado de un pedido se legaliza SOLA al remisionar el pedido (RPC
      // tramitar_traslado_oc). Se rechaza aquí ANTES de _genRem para no gastar consecutivos de
      // remisión; la base también lo impide (trigger trg_oc_diferida_guard). Si la columna aún no
      // existe (migración sin aplicar) la lectura falla y se sigue como siempre.
      if (body._legalizar || upd.Estado === 'Cerrada' || remOC || remOrigenOC) {
        var rDif = await _sb.from('OrdenesCompra')
          .select('Traslado_Diferido,Estado,Remision,Remision_Origen').eq('id', body.row).maybeSingle();
        var difOC = rDif.error ? null : rDif.data;
        if (difOC && difOC.Traslado_Diferido && difOC.Estado !== 'Cerrada'
            && !(difOC.Remision || '').trim() && !(difOC.Remision_Origen || '').trim()) {
          return { ok: false, error: 'Esta OC se legaliza sola al remisionar el pedido: no se puede cerrar ni poner remisiones a mano.' };
        }
      }
      // Una orden de compra puede tener varias líneas (una fila por producto)
      // que comparten Empresa_Destino+Empresa_Origen+Consecutivo. Al legalizar
      // la primera línea deben reutilizarse las remisiones ya asignadas a sus
      // hermanas (si las hay) en vez de generar una nueva por cada línea.
      var hermanasOC = [];
      if (body._legalizar && empDestOC && consecOC) {
        var qHerm = await _sb.from('OrdenesCompra').select('id, Remision, Remision_Origen')
          .eq('Empresa_Destino', empDestOC).eq('Empresa_Origen', empOrigOC).eq('Consecutivo', consecOC);
        if (!qHerm.error) hermanasOC = (qHerm.data || []).filter(function(h) { return h.id !== body.row; });
      }
      if (body._legalizar && empDestOC) {
        if (remOC !== undefined && !remOC) {
          var remHermDest = hermanasOC.map(function(h) { return (h.Remision || '').trim(); }).find(function(v) { return v; });
          remOC = remHermDest || await _genRem(empDestOC, 'ENTRADA');
          generatedRemOC.remision_destino = remOC;
        }
        if (remOrigenOC !== undefined && !remOrigenOC && empOrigOC && empOrigOC !== empDestOC) {
          var remHermOrig = hermanasOC.map(function(h) { return (h.Remision_Origen || '').trim(); }).find(function(v) { return v; });
          remOrigenOC = remHermOrig || await _genRem(empOrigOC, 'SALIDA');
          generatedRemOC.remision_origen = remOrigenOC;
        }
      }
      if (remOC !== undefined) upd.Remision = remOC;
      if (remOrigenOC !== undefined) upd.Remision_Origen = remOrigenOC;
      upd.modificado_por = _uid();
      // Al ANULAR se lee antes cómo estaba la OC (el update pisa Remision / Remision_Origen) para no
      // perder sus números: ver _ocRegistrarRemisionesAnuladas.
      var ocPrev = null, avisosAnul = [];
      if (upd.Estado === 'Anulada') {
        var rPrev = await _sb.from('OrdenesCompra')
          .select('id,Consecutivo,Remision,Remision_Origen,Empresa_Destino,Empresa_Origen,Producto,Presentacion,Cantidad')
          .eq('id', body.row).maybeSingle();
        if (rPrev.error || !rPrev.data) avisosAnul.push('no se pudo leer la OC antes de anularla; si tenía remisiones, regístralas en «Remisión anulada»');
        else ocPrev = rPrev.data;
      }
      var res = await _sb.from('OrdenesCompra').update(upd).eq('id', body.row);
      if (res.error) return { ok: false, error: res.error.message };
      var remAnuladas = [];
      if (ocPrev) {
        var quitadas = _ocRemisionesQuitadas(ocPrev, upd);
        if (quitadas.length) {
          var regAnul = await _ocRegistrarRemisionesAnuladas(ocPrev, quitadas);
          remAnuladas = regAnul.registradas;
          avisosAnul = avisosAnul.concat(regAnul.avisos);
        }
      }
      // Propaga la remisión (y el cierre) al resto de líneas de la misma orden
      // para que toda la OC quede legalizada de una sola vez.
      if (body._legalizar && hermanasOC.length && (remOC || remOrigenOC)) {
        var updHerm = { Estado: 'Cerrada', modificado_por: upd.modificado_por };
        if (remOC) updHerm.Remision = remOC;
        if (remOrigenOC) updHerm.Remision_Origen = remOrigenOC;
        await _sb.from('OrdenesCompra').update(updHerm)
          .eq('Empresa_Destino', empDestOC).eq('Empresa_Origen', empOrigOC).eq('Consecutivo', consecOC)
          .neq('id', body.row);
      }
      return Object.assign({ ok: true, updated: 1 }, generatedRemOC, {
        remisiones_anuladas: remAnuladas,
        aviso_remisiones: avisosAnul.join(' · ')
      });
    }

    if (action === 'eliminarOrdenCompra') {
      var res = await _sb.from('OrdenesCompra').delete().eq('id', body.row);
      if (res.error) return { ok: false, error: res.error.message };
      return { ok: true, deleted: 1 };
    }

    // ── SOLICITUD MUESTRAS ──

    if (action === 'agregarMuestra') {
      var now = new Date().toISOString().slice(0, 19).replace('T', ' ');
      var lineas = body.lineas || [];
      if (!lineas.length && body.Producto) {
        lineas = [{ Producto: body.Producto, Presentacion: body.Presentacion, Cantidad: body.Cantidad }];
      }
      // El consecutivo lo asigna la base (generar_consecutivo_muestra),
      // no el navegador: así no se repite aunque la lista en memoria del
      // cliente esté vieja o dos personas creen a la vez. Excepción:
      // cuando se agrega una línea nueva a una solicitud YA EXISTENTE
      // (_reuse_consecutivo), se conserva el consecutivo que ya tiene esa
      // solicitud en vez de pedir uno nuevo (si no, la línea nueva queda
      // separada en un consecutivo distinto, partiendo la solicitud en dos).
      // Carga histórica: el caller (muestras.js) debe mandar
      // _reuse_consecutivo=true + Consecutivo/Remision como texto libre, y
      // omitir _generar_remision, para no consumir las RPC de contador
      // vivo (generar_consecutivo_muestra / generar_remision).
      var _histMu = body.Historico === true;
      var consecMu = (body.Consecutivo || '').trim();
      if (!body._reuse_consecutivo && (body.Empresa || '').trim()) {
        var _cm = await _sb.rpc('generar_consecutivo_muestra', { p_empresa_nombre: body.Empresa });
        if (_cm.error) return { ok: false, error: 'No se pudo asignar el consecutivo: ' + _cm.error.message };
        if (_cm.data != null && String(_cm.data).trim()) consecMu = String(_cm.data).trim();
      }
      var rows = lineas.map(function(lin) {
        return {
          Empresa: body.Empresa || '', Consecutivo: consecMu, Fecha_Solicitud: body.Fecha_Solicitud || null,
          Fecha_Despacho: body.Fecha_Despacho || null, Responsable: body.Responsable || '',
          Departamento: body.Departamento || '', Municipio: body.Municipio || '', Tipo_Cultivo: body.Tipo_Cultivo || '',
          Cliente: String(body.Cliente || '').trim(), NIT: String(body.NIT || '').trim(),
          Fecha_Aplicacion: body.Fecha_Aplicacion || null, Fecha_Seguimiento: body.Fecha_Seguimiento || null,
          Remision: body.Remision || '', Objetivo: body.Objetivo || '',
          Producto: lin.Producto || '', Presentacion: lin.Presentacion || '',
          Cantidad: Number(lin.Cantidad) || 0, Cant_Entregada: Number(lin.Cant_Entregada) || 0,
          Fecha_Entrega: lin.Fecha_Entrega || null, Solicitante: body.Solicitante || '',
          Autoriza: body.Autoriza || '', Estado: body.Estado || 'Pendiente',
          Estado_Aprobacion: body.Estado_Aprobacion || 'Por aprobar',
          Aprobada_Por: body.Aprobada_Por || '', Fecha_Aprobacion: body.Fecha_Aprobacion || null,
          Observaciones: body.Observaciones || '', Fecha_Registro: now,
          Tipo_Solicitud: body.Tipo_Solicitud || 'Despacho',
          responsable_id: body.responsable_id || null,
          Historico: _histMu,
          creado_por: _uid()
        };
      });
      var remMu = (body.Remision || '').trim();
      if (!remMu && body._generar_remision && (body.Empresa || '').trim()) {
        remMu = await _genRem(body.Empresa, 'SALIDA');
        rows.forEach(function(r) { r.Remision = remMu; });
      }
      var res = await _sb.from('SolicitudMuestras').insert(rows);
      if (res.error) return { ok: false, error: res.error.message };
      return { ok: true, added: rows.length, remision: remMu, consecutivo: consecMu };
    }

    if (action === 'aprobarMuestra') {
      if (!AUTH.canApprove || !AUTH.canApprove()) {
        return { ok: false, error: 'No tienes permiso para aprobar solicitudes de muestras.' };
      }
      var prof = AUTH.getProfile();
      var aprobador = (prof && (prof.nombre || prof.email)) || '';
      var payload = {
        Estado_Aprobacion: 'Aprobada',
        Aprobada_Por: aprobador,
        Fecha_Aprobacion: new Date().toISOString(),
        Motivo_Rechazo: null,
        modificado_por: _uid()
      };
      var q = _sb.from('SolicitudMuestras').update(payload);
      if (Array.isArray(body.ids) && body.ids.length) {
        q = q.in('id', body.ids);
      } else {
        q = q.eq('Empresa', body.Empresa || '').eq('Consecutivo', body.Consecutivo || '');
      }
      var res = await q.select('id');
      if (res.error) return { ok: false, error: res.error.message };
      return { ok: true, updated: (res.data || []).length };
    }

    if (action === 'rechazarMuestra') {
      if (!AUTH.canApprove || !AUTH.canApprove()) {
        return { ok: false, error: 'No tienes permiso para rechazar solicitudes de muestras.' };
      }
      var prof2 = AUTH.getProfile();
      var aprobador2 = (prof2 && (prof2.nombre || prof2.email)) || '';
      var payload2 = {
        Estado_Aprobacion: 'Rechazada',
        Aprobada_Por: aprobador2,
        Fecha_Aprobacion: new Date().toISOString(),
        Motivo_Rechazo: body.Motivo_Rechazo || '',
        modificado_por: _uid()
      };
      var q2 = _sb.from('SolicitudMuestras').update(payload2);
      if (Array.isArray(body.ids) && body.ids.length) {
        q2 = q2.in('id', body.ids);
      } else {
        q2 = q2.eq('Empresa', body.Empresa || '').eq('Consecutivo', body.Consecutivo || '');
      }
      var res2 = await q2.select('id');
      if (res2.error) return { ok: false, error: res2.error.message };
      return { ok: true, updated: (res2.data || []).length };
    }

    if (action === 'editarMuestra') {
      var remMuE = (body.Remision || '').trim();
      if (!remMuE && body._generar_remision && (body.Empresa || '').trim()) {
        remMuE = await _genRem(body.Empresa, 'SALIDA');
      }
      var _updMu = {
        Empresa: body.Empresa || '', Consecutivo: body.Consecutivo || '', Fecha_Solicitud: body.Fecha_Solicitud || null,
        Fecha_Despacho: body.Fecha_Despacho || null, Responsable: body.Responsable || '',
        Departamento: body.Departamento || '', Municipio: body.Municipio || '', Tipo_Cultivo: body.Tipo_Cultivo || '',
        Fecha_Aplicacion: body.Fecha_Aplicacion || null, Fecha_Seguimiento: body.Fecha_Seguimiento || null,
        Remision: remMuE, Objetivo: body.Objetivo || '',
        Producto: body.Producto || '', Presentacion: body.Presentacion || '',
        Cantidad: Number(body.Cantidad) || 0, Cant_Entregada: Number(body.Cant_Entregada) || 0,
        Fecha_Entrega: body.Fecha_Entrega || null, Solicitante: body.Solicitante || '',
        Autoriza: body.Autoriza || '', Estado: body.Estado || 'Pendiente',
        Observaciones: body.Observaciones || '',
        modificado_por: _uid()
      };
      // Solo lo tocan los modales de alta/edición; las ediciones línea-a-línea
      // de saveEntregas no lo envían y no deben pisarlo.
      if (body.Tipo_Solicitud !== undefined) _updMu.Tipo_Solicitud = body.Tipo_Solicitud || 'Despacho';
      // Cliente / NIT (opcionales): igual, solo el modal de edición los envía; saveEntregas no.
      if (body.Cliente !== undefined) _updMu.Cliente = String(body.Cliente || '').trim();
      if (body.NIT !== undefined) _updMu.NIT = String(body.NIT || '').trim();
      var res = await _sb.from('SolicitudMuestras').update(_updMu).eq('id', body.row);
      if (res.error) return { ok: false, error: res.error.message };
      return { ok: true, updated: 1, remision: remMuE };
    }

    if (action === 'eliminarMuestra') {
      var res = await _sb.from('SolicitudMuestras').delete().eq('id', body.row);
      if (res.error) return { ok: false, error: res.error.message };
      return { ok: true, deleted: 1 };
    }

    // ── KARDEX AJUSTES ──

    if (action === 'agregarKardexAjuste') {
      var now = new Date().toISOString().slice(0, 19).replace('T', ' ');
      var lineas = body.lineas || [];
      if (!lineas.length && body.Producto) {
        lineas = [{ Producto: body.Producto, Presentacion: body.Presentacion, Cantidad: body.Cantidad }];
      }
      var rows = lineas.map(function(lin) {
        return {
          Fecha: body.Fecha || '', Empresa: body.Empresa || '',
          Producto: lin.Producto || '', Presentacion: lin.Presentacion || '',
          Tipo: body.Tipo || 'Ajuste_Sobrante',
          Cantidad: Number(lin.Cantidad) || 0,
          Observaciones: body.Observaciones || '', Fecha_Registro: now,
          creado_por: _uid()
        };
      });
      var res = await _sb.from('KardexAjustes').insert(rows);
      if (res.error) return { ok: false, error: res.error.message };

      // Register new products in maestro_productos so they appear in search
      var maestroRes = await _sb.from('maestro_productos').select('Producto');
      var existing = {};
      if (maestroRes.data) {
        maestroRes.data.forEach(function(r) {
          existing[r.Producto] = true;
        });
      }
      var newProducts = [];
      lineas.forEach(function(lin) {
        if (lin.Producto && !existing[lin.Producto]) {
          newProducts.push({ Producto: lin.Producto });
          existing[lin.Producto] = true;
        }
      });
      if (newProducts.length) {
        await _sb.from('maestro_productos').insert(newProducts);
      }

      return { ok: true, added: rows.length };
    }

    if (action === 'editarKardexAjuste') {
      var res = await _sb.from('KardexAjustes').update({
        Fecha: body.Fecha || '', Empresa: body.Empresa || '',
        Producto: body.Producto || '', Presentacion: body.Presentacion || '',
        Tipo: body.Tipo || '', Cantidad: Number(body.Cantidad) || 0,
        Observaciones: body.Observaciones || '',
        modificado_por: _uid()
      }).eq('id', body.row);
      if (res.error) return { ok: false, error: res.error.message };
      return { ok: true, updated: 1 };
    }

    if (action === 'eliminarKardexAjuste') {
      var res = await _sb.from('KardexAjustes').delete().eq('id', body.row);
      if (res.error) return { ok: false, error: res.error.message };
      return { ok: true, deleted: 1 };
    }

    // ── INVENTARIO FISICO ──

    if (action === 'guardarInventarioFisico') {
      var now = new Date().toISOString().slice(0, 19).replace('T', ' ');
      var lineas = body.lineas || [];
      var empresa = body.Empresa || '';
      var fechaConteo = body.Fecha_Conteo || '';
      var bodega = body.Bodega || 'Productos Buenos';
      var estado = body.Estado || 'Borrador';
      if (!empresa || !fechaConteo) return { ok: false, error: 'Empresa y fecha son requeridos' };

      // Esta acción borra y reinserta todas las líneas del conteo en cada
      // guardado. Preservamos la autoría de creación (quién y cuándo inició el
      // conteo) a través de los re-guardados; modificado_* refleja el último
      // que guardó/cerró.
      var prevRes = await _sb.from('InventarioFisico')
        .select('creado_por, creado_por_nombre, creado_en')
        .eq('Empresa', empresa).eq('Fecha_Conteo', fechaConteo).eq('Bodega', bodega)
        .order('creado_en', { ascending: true }).limit(1);
      var prevAud = (prevRes.data && prevRes.data[0]) || null;

      var delRes = await _sb.from('InventarioFisico').delete()
        .eq('Empresa', empresa).eq('Fecha_Conteo', fechaConteo).eq('Bodega', bodega);
      if (delRes.error) return { ok: false, error: delRes.error.message };
      if (!lineas.length) return { ok: true, saved: 0 };

      var audExtra = prevAud
        ? { creado_por: prevAud.creado_por, creado_por_nombre: prevAud.creado_por_nombre,
            creado_en: prevAud.creado_en, modificado_por: _uid() }
        : {};
      var rows = lineas.map(function(l) {
        var dif = (Number(l.Cantidad_Fisica) || 0) - (Number(l.Cantidad_Sistema) || 0);
        var row = {
          Fecha_Conteo: fechaConteo, Empresa: empresa, Bodega: bodega,
          Producto: l.Producto || '', Presentacion: l.Presentacion || '',
          Cantidad_Fisica: Number(l.Cantidad_Fisica) || 0,
          Cantidad_Sistema: Number(l.Cantidad_Sistema) || 0,
          Diferencia: dif, Observaciones: l.Observaciones || '',
          Estado: estado, Fecha_Registro: now
        };
        for (var k in audExtra) row[k] = audExtra[k];
        return row;
      });
      var res = await _sb.from('InventarioFisico').insert(rows);
      if (res.error) return { ok: false, error: res.error.message };
      return { ok: true, saved: rows.length };
    }

    if (action === 'eliminarInventarioFisico') {
      var bodega = body.Bodega || 'Productos Buenos';
      var res = await _sb.from('InventarioFisico').delete()
        .eq('Empresa', body.Empresa).eq('Fecha_Conteo', body.Fecha_Conteo).eq('Bodega', bodega);
      if (res.error) return { ok: false, error: res.error.message };
      return { ok: true, deleted: 1 };
    }

    if (action === 'cerrarInventarioFisico') {
      var bodega = body.Bodega || 'Productos Buenos';
      var res = await _sb.from('InventarioFisico').update({ Estado: 'Cerrado', modificado_por: _uid() })
        .eq('Empresa', body.Empresa).eq('Fecha_Conteo', body.Fecha_Conteo).eq('Bodega', bodega);
      if (res.error) return { ok: false, error: res.error.message };
      return { ok: true, closed: 1 };
    }

    if (action === 'generarAjustesDesdeConteo') {
      var now = new Date().toISOString().slice(0, 19).replace('T', ' ');
      var bodega = body.Bodega || 'Productos Buenos';
      var esNC = bodega === 'Producto No Conforme';
      var lineas = body.lineas || [];
      var ajustes = lineas.filter(function(l) { return l.Diferencia && l.Diferencia !== 0; })
        .map(function(l) {
          if (esNC) {
            return {
              Fecha: body.Fecha_Conteo || '', Empresa: body.Empresa || '',
              Producto: l.Producto || '', Presentacion: l.Presentacion || '',
              Tipo: l.Diferencia > 0 ? 'Ingreso_NC' : 'Salida_NC',
              Cantidad: Math.abs(l.Diferencia), Motivo: 'Ajuste inventario fisico',
              Observaciones: 'Inventario fisico ' + (body.Fecha_Conteo || ''),
              Fecha_Registro: now, creado_por: _uid()
            };
          }
          return {
            Fecha: body.Fecha_Conteo || '', Empresa: body.Empresa || '',
            Producto: l.Producto || '', Presentacion: l.Presentacion || '',
            Tipo: l.Diferencia > 0 ? 'Ajuste_Sobrante' : 'Ajuste_Faltante',
            Cantidad: Math.abs(l.Diferencia),
            Observaciones: 'Inventario fisico ' + (body.Fecha_Conteo || ''),
            Fecha_Registro: now, creado_por: _uid()
          };
        });
      if (!ajustes.length) return { ok: true, ajustes: 0 };
      var tabla = esNC ? 'KardexNC' : 'KardexAjustes';

      // Un conteo genera sus ajustes una sola vez por producto. La base repite
      // este candado con un índice único (ajustes_conteo_unico.sql).
      var yaMsg = 'Este conteo ya tiene sus ajustes generados; no se crearon de nuevo.';
      var clave = function(p) { return String(p || '').trim().replace(/\s+/g, ' ').toUpperCase(); };
      var prev = await _sb.from(tabla).select('Producto')
        .eq('Empresa', body.Empresa || '').eq('Fecha', body.Fecha_Conteo || '')
        .eq(esNC ? 'Motivo' : 'Observaciones', esNC ? 'Ajuste inventario fisico' : 'Inventario fisico ' + (body.Fecha_Conteo || ''));
      if (prev.error) return { ok: false, error: prev.error.message };
      var hechos = {};
      (prev.data || []).forEach(function(r) { hechos[clave(r.Producto)] = true; });

      // Dos líneas del mismo producto en el conteo se suman en un solo ajuste.
      var porProducto = {};
      ajustes.forEach(function(a) {
        var k = clave(a.Producto);
        if (hechos[k]) return;
        var signo = (a.Tipo === 'Ajuste_Faltante' || a.Tipo === 'Salida_NC') ? -1 : 1;
        if (!porProducto[k]) porProducto[k] = { fila: a, neto: 0 };
        porProducto[k].neto += signo * a.Cantidad;
      });
      ajustes = Object.keys(porProducto).filter(function(k) { return porProducto[k].neto !== 0; }).map(function(k) {
        var f = porProducto[k].fila, neto = porProducto[k].neto;
        f.Tipo = esNC ? (neto > 0 ? 'Ingreso_NC' : 'Salida_NC') : (neto > 0 ? 'Ajuste_Sobrante' : 'Ajuste_Faltante');
        f.Cantidad = Math.abs(neto);
        return f;
      });
      if (!ajustes.length) return { ok: false, error: yaMsg };

      var res = await _sb.from(tabla).insert(ajustes);
      if (res.error) return { ok: false, error: res.error.code === '23505' ? yaMsg : res.error.message };
      return { ok: true, ajustes: ajustes.length };
    }

    if (action === 'agregarKardexNC') {
      var now = new Date().toISOString().slice(0, 19).replace('T', ' ');
      var lineas = body.lineas || [];
      if (!lineas.length && body.Producto) {
        lineas = [{ Producto: body.Producto, Presentacion: body.Presentacion, Cantidad: body.Cantidad }];
      }
      var rows = lineas.map(function(lin) {
        return {
          Fecha: body.Fecha || '', Empresa: body.Empresa || '',
          Producto: lin.Producto || '', Presentacion: lin.Presentacion || '',
          Tipo: body.Tipo || 'Ingreso_NC',
          Cantidad: Number(lin.Cantidad) || 0,
          Motivo: body.Motivo || '', Remision: body.Remision || '',
          Observaciones: body.Observaciones || '', Fecha_Registro: now,
          Historico: body.Historico === true,
          creado_por: _uid()
        };
      });
      var res = await _sb.from('KardexNC').insert(rows);
      if (res.error) return { ok: false, error: res.error.message };
      return { ok: true, added: rows.length };
    }

    if (action === 'editarKardexNC') {
      var upd = {
        Fecha: body.Fecha || '', Empresa: body.Empresa || '',
        Producto: body.Producto || '', Presentacion: body.Presentacion || '',
        Tipo: body.Tipo || '', Cantidad: Number(body.Cantidad) || 0,
        Motivo: body.Motivo || '', Remision: body.Remision || '',
        Observaciones: body.Observaciones || '',
        modificado_por: _uid()
      };
      var res = await _sb.from('KardexNC').update(upd).eq('id', body.row);
      if (res.error) return { ok: false, error: res.error.message };
      return { ok: true, updated: 1 };
    }

    if (action === 'eliminarKardexNC') {
      var res = await _sb.from('KardexNC').delete().eq('id', body.row);
      if (res.error) return { ok: false, error: res.error.message };
      return { ok: true, deleted: 1 };
    }

    // ── REENVASES ──

    if (action === 'agregarReenvase') {
      var now = new Date().toISOString().slice(0, 19).replace('T', ' ');
      var remReenv = (body.Remision || '').trim();
      var remReenvDest = (body.Remision_Destino || '').trim();
      var empReenv = (body.Empresa || '').trim();
      var empReenvDest = (body.Empresa_Destino || '').trim();
      var _histReenv = body.Historico === true;
      // Carga histórica: nunca consumir el contador vivo de remisiones.
      if (!_histReenv) {
        if (!remReenv && empReenv) {
          remReenv = await _genRem(empReenv, 'SALIDA');
        }
        if (!remReenvDest && empReenvDest && empReenvDest !== empReenv) {
          remReenvDest = await _genRem(empReenvDest, 'ENTRADA');
        }
      }
      var row = {
        Empresa: body.Empresa || '', Empresa_Destino: body.Empresa_Destino || '', Planta: body.Planta || '',
        Producto: body.Producto || '',
        Presentacion: body.Presentacion || '', Cantidad: Number(body.Cantidad) || 0,
        Remision: remReenv, Remision_Destino: remReenvDest, Fecha: body.Fecha || '',
        Observaciones: body.Observaciones || '', Bodega: body.Bodega || 'Productos Buenos',
        Muestra_Ref: (body.Muestra_Ref || '').trim(),
        // Tipo de salida (REENVASE, REETIQUETADO, ...). Si llega vacío, el trigger
        // trg_reenvases_tipo_defecto lo hereda de otra línea de la salida o lo deduce en la base.
        Tipo_Salida: (body.Tipo_Salida || '').trim(),
        Fecha_Registro: now,
        Historico: _histReenv,
        creado_por: _uid()
      };
      var res = await _sb.from('Reenvases').insert([row]);
      if (res.error) return { ok: false, error: res.error.message };
      return { ok: true, added: 1, remision: remReenv, remision_destino: remReenvDest };
    }

    if (action === 'editarReenvase') {
      var remReenvEd = (body.Remision || '').trim();
      var remReenvDestEd = (body.Remision_Destino || '').trim();
      var empReenvEd = (body.Empresa || '').trim();
      var empReenvDestEd = (body.Empresa_Destino || '').trim();
      if (!remReenvEd && empReenvEd && !body._remision_existente) {
        remReenvEd = await _genRem(empReenvEd, 'SALIDA');
      }
      if (!remReenvDestEd && empReenvDestEd && empReenvDestEd !== empReenvEd && !body._remision_destino_existente) {
        remReenvDestEd = await _genRem(empReenvDestEd, 'ENTRADA');
      }
      var _updRe = {
        Empresa: body.Empresa || '', Empresa_Destino: body.Empresa_Destino || '', Planta: body.Planta || '',
        Producto: body.Producto || '',
        Presentacion: body.Presentacion || '', Cantidad: Number(body.Cantidad) || 0,
        Remision: remReenvEd, Remision_Destino: remReenvDestEd, Fecha: body.Fecha || '',
        Observaciones: body.Observaciones || '', Bodega: body.Bodega || 'Productos Buenos',
        modificado_por: _uid()
      };
      if (body.Muestra_Ref !== undefined) _updRe.Muestra_Ref = (body.Muestra_Ref || '').trim();
      // El tipo es de la salida completa: la edición de una línea no lo manda (se cambia con
      // editarTipoSalidaReenvase); si llegara, se guarda tal cual.
      if (body.Tipo_Salida !== undefined) _updRe.Tipo_Salida = (body.Tipo_Salida || '').trim();
      var res = await _sb.from('Reenvases').update(_updRe).eq('id', body.row);
      if (res.error) return { ok: false, error: res.error.message };
      return { ok: true, updated: 1, remision: remReenvEd, remision_destino: remReenvDestEd };
    }

    if (action === 'eliminarReenvase') {
      var res = await _sb.from('Reenvases').delete().eq('id', body.row);
      if (res.error) return { ok: false, error: res.error.message };
      return { ok: true, deleted: 1 };
    }

    // Cierra o reabre una salida a producción (todas sus líneas comparten
    // Remision + Empresa). Estado: 'Pendiente' | 'Cerrada'.
    if (action === 'editarEstadoSalidaReenvase') {
      var _remSal = (body.Remision || '').trim();
      var _empSal = (body.Empresa || '').trim();
      var _estSal = body.Estado === 'Cerrada' ? 'Cerrada' : 'Pendiente';
      if (!_remSal) return { ok: false, error: 'Falta la remisión de la salida.' };
      var _qSal = _sb.from('Reenvases').update({ Estado: _estSal, modificado_por: _uid() })
        .eq('Remision', _remSal);
      if (_empSal) _qSal = _qSal.eq('Empresa', _empSal);
      var res = await _qSal;
      if (res.error) return { ok: false, error: res.error.message };
      return { ok: true, estado: _estSal };
    }

    // Cambia el tipo de una salida a producción: todas sus líneas comparten Remision + Empresa (si la
    // salida no tiene remisión se actualizan las líneas indicadas en body.ids). No acepta SIN_CLASIFICAR:
    // ese valor es solo del histórico sin nota. En la base, un trigger mueve los ingresos de retorno
    // entre REENVASE y REFORMULACION si todavía llevaban el tipo heredado.
    if (action === 'editarTipoSalidaReenvase') {
      var _tipoTs = (body.Tipo_Salida || '').trim();
      var _remTs = (body.Remision || '').trim();
      var _empTs = (body.Empresa || '').trim();
      if (!_tipoTs || _tipoTs === 'SIN_CLASIFICAR') return { ok: false, error: 'Elige el tipo de salida.' };
      var _qTs = _sb.from('Reenvases').update({ Tipo_Salida: _tipoTs, modificado_por: _uid() });
      if (_remTs) {
        _qTs = _qTs.eq('Remision', _remTs);
        if (_empTs) _qTs = _qTs.eq('Empresa', _empTs);
      } else if (Array.isArray(body.ids) && body.ids.length) {
        _qTs = _qTs.in('id', body.ids);
      } else {
        return { ok: false, error: 'Falta la remisión de la salida.' };
      }
      var res = await _qTs;
      if (res.error) return { ok: false, error: res.error.message };
      return { ok: true, tipo: _tipoTs };
    }

    // Cierra o reabre una orden de producción de muestras (todas sus líneas
    // comparten Empresa + Consecutivo). Estado: 'Pendiente' | 'Producida'.
    // Espejo de editarEstadoSalidaReenvase para el sub-flujo de producción.
    if (action === 'editarEstadoProduccionMuestra') {
      if (typeof AUTH !== 'undefined' && AUTH.canEdit && !AUTH.canEdit()) {
        return { ok: false, error: 'No tienes permiso para cerrar la orden.' };
      }
      var _empPm = (body.Empresa || '').trim();
      var _conPm = (body.Consecutivo || '').trim();
      var _estPm = body.Estado === 'Producida' ? 'Producida' : 'Pendiente';
      if (!_empPm || !_conPm) return { ok: false, error: 'Faltan datos de la solicitud.' };
      var res = await _sb.from('SolicitudMuestras')
        .update({ Estado: _estPm, modificado_por: _uid() })
        .eq('Empresa', _empPm).eq('Consecutivo', _conPm).eq('Tipo_Solicitud', 'Produccion');
      if (res.error) return { ok: false, error: res.error.message };
      return { ok: true, estado: _estPm };
    }

    if (action === 'agregarRemisionAnulada') {
      var now = new Date().toISOString().slice(0, 19).replace('T', ' ');
      var row = {
        Empresa: body.Empresa || '', Remision: body.Remision || '',
        Producto: body.Producto || '', Presentacion: body.Presentacion || '',
        Cantidad: Number(body.Cantidad) || 0, Fecha: body.Fecha || '',
        Observaciones: body.Observaciones || '', Fecha_Registro: now,
        creado_por: _uid()
      };
      var res = await _sb.from('RemisionesAnuladas').insert([row]);
      if (res.error) return { ok: false, error: res.error.message };
      return { ok: true, added: 1 };
    }

    if (action === 'eliminarRemisionAnulada') {
      var res = await _sb.from('RemisionesAnuladas').delete().eq('id', body.row);
      if (res.error) return { ok: false, error: res.error.message };
      return { ok: true, deleted: 1 };
    }

    // ── LISTA DE PRECIOS ──

    if (action === 'agregarListaPrecio') {
      var lineas = body.lineas || [];
      if (!lineas.length && body.Producto) {
        lineas = [{ Producto: body.Producto, Precio: body.Precio }];
      }
      var rows = lineas.map(function(lin) {
        return {
          Empresa: body.Empresa || '',
          Tipo_Precio: body.Tipo_Precio || '',
          Proveedor: body.Proveedor || '',
          Producto: lin.Producto || '',
          Precio: Number(lin.Precio) || 0,
          creado_por: _uid()
        };
      });
      var res = await _sb.from('ListaPrecios').upsert(rows, {
        onConflict: 'Empresa,Tipo_Precio,Proveedor,Producto'
      });
      if (res.error) return { ok: false, error: res.error.message };
      return { ok: true, added: rows.length };
    }

    if (action === 'editarListaPrecio') {
      var res = await _sb.from('ListaPrecios').update({
        Empresa: body.Empresa || '',
        Tipo_Precio: body.Tipo_Precio || '',
        Proveedor: body.Proveedor || '',
        Producto: body.Producto || '',
        Precio: Number(body.Precio) || 0,
        modificado_por: _uid()
      }).eq('id', body.row);
      if (res.error) return { ok: false, error: res.error.message };
      return { ok: true, updated: 1 };
    }

    if (action === 'eliminarListaPrecio') {
      var res = await _sb.from('ListaPrecios').delete().eq('id', body.row);
      if (res.error) return { ok: false, error: res.error.message };
      return { ok: true, deleted: 1 };
    }

    if (action === 'eliminarListaPreciosBulk') {
      var q = _sb.from('ListaPrecios').delete();
      if (body.Empresa) q = q.eq('Empresa', body.Empresa);
      if (body.Tipo_Precio) q = q.eq('Tipo_Precio', body.Tipo_Precio);
      var res = await q;
      if (res.error) return { ok: false, error: res.error.message };
      return { ok: true };
    }

    if (action === 'addMaestroProductos') {
      var items = body.items || [];
      if (!items.length) return { ok: true, added: 0 };
      var seen = {};
      var rows = [];
      items.forEach(function(it) {
        if (it.producto && !seen[it.producto]) {
          seen[it.producto] = true;
          rows.push({ Producto: it.producto });
        }
      });
      if (!rows.length) return { ok: true, added: 0 };
      var res = await _sb.from('maestro_productos').upsert(rows, { onConflict: 'Producto', ignoreDuplicates: true });
      if (res.error) return { ok: false, error: res.error.message };
      return { ok: true, added: rows.length };
    }

    // Incluye en el maestro un producto que no está pero tiene existencia (lo valida la base y avisa al admin).
    if (action === 'incluirProductoMaestro') {
      var res = await _sb.rpc('incluir_producto_maestro_con_existencia', { p_producto: body.producto || '' });
      if (res.error) return { ok: false, error: res.error.message };
      var d = res.data || {};
      return { ok: true, producto: d.producto || '', agregado: !!d.agregado, total: d.total, por_empresa: d.por_empresa || {} };
    }

    if (action === 'registrarClienteNuevoDesdePedido') {
      var res = await _sb.rpc('registrar_cliente_nuevo_desde_pedido', {
        p_cliente: body.cliente || '',
        p_nit: body.nit || '',
        p_empresa: body.empresa || '',
        p_telefono: body.telefono || '',
        p_direccion_envio: body.direccion_envio || '',
        p_municipio: body.municipio || '',
        p_departamento: body.departamento || '',
        p_plazo_pago: body.plazo_pago || '',
        p_lista_precio: body.lista_precio || ''
      });
      if (res.error) return { ok: false, error: res.error.message };
      var _d = res.data || {};
      return { ok: true, created: !!_d.created, reason: _d.reason || null, id: _d.id || null };
    }

    if (action === 'agregarClienteUnico') {
      var row = {
        Cliente: body.Cliente || '', Identificacion: body.Identificacion || '',
        Tipo_Identificacion: body.Tipo_Identificacion || '',
        Telefono: body.Telefono || '', Direccion: body.Direccion || '',
        Direccion_Envio: body.Direccion_Envio || '',
        Municipio: body.Municipio || '', Departamento: body.Departamento || '',
        Nombre_Empresa: body.Nombre_Empresa || '',
        Correo_Electronico: body.Correo_Electronico || '',
        Cupo_Credito: body.Cupo_Credito || '',
        Plazo_Pago: body.Plazo_Pago || '',
        Lista_Precio: body.Lista_Precio || '',
        Estado: body.Estado || 'Activo',
        Observaciones_Cartera: body.Observaciones_Cartera || '',
        Estado_Documentacion: body.Estado_Documentacion || 'Sin revisar',
        Observaciones_Documentacion: body.Observaciones_Documentacion || ''
      };
      var res = await _sb.from('ClientesUnicos').insert([row]).select('id');
      if (res.error) return { ok: false, error: res.error.message };
      return { ok: true, added: 1, id: (res.data && res.data[0]) ? res.data[0].id : null };
    }

    if (action === 'editarClienteUnico') {
      var upd = {
        Cliente: body.Cliente || '', Identificacion: body.Identificacion || '',
        Tipo_Identificacion: body.Tipo_Identificacion || '',
        Telefono: body.Telefono || '', Direccion: body.Direccion || '',
        Direccion_Envio: body.Direccion_Envio || '',
        Municipio: body.Municipio || '', Departamento: body.Departamento || '',
        Nombre_Empresa: body.Nombre_Empresa || '',
        Correo_Electronico: body.Correo_Electronico || '',
        Cupo_Credito: body.Cupo_Credito || '',
        Plazo_Pago: body.Plazo_Pago || '',
        Lista_Precio: body.Lista_Precio || '',
        // Al editar/guardar un cliente en el módulo Clientes se considera
        // revisado: se limpia la marca de "cliente nuevo" (alta desde pedido).
        Cliente_Nuevo: false
      };
      if (typeof body.Estado === 'string' && body.Estado) upd.Estado = body.Estado;
      if (typeof body.Observaciones_Cartera === 'string') upd.Observaciones_Cartera = body.Observaciones_Cartera;
      // Documentación de cartera: una por NIT; el trigger sync_documentacion_cliente
      // la replica a los demás registros del cliente.
      if (typeof body.Estado_Documentacion === 'string' && body.Estado_Documentacion) upd.Estado_Documentacion = body.Estado_Documentacion;
      if (typeof body.Observaciones_Documentacion === 'string') upd.Observaciones_Documentacion = body.Observaciones_Documentacion;
      var res = await _sb.from('ClientesUnicos').update(upd).eq('id', body.row);
      if (res.error) return { ok: false, error: res.error.message };
      return { ok: true, updated: 1 };
    }

    if (action === 'setEstadoClientes') {
      var _idsEst = (body.ids || []).filter(function(x) { return x !== null && x !== undefined && x !== ''; });
      var _estNew = String(body.estado || '').trim();
      if (['Activo', 'Inactivo', 'Bloqueado por cartera', 'Suspendido'].indexOf(_estNew) < 0) {
        return { ok: false, error: 'Estado no válido: ' + _estNew };
      }
      if (!_idsEst.length) return { ok: true, updated: 0 };
      var res = await _sb.from('ClientesUnicos').update({ Estado: _estNew }).in('id', _idsEst);
      if (res.error) return { ok: false, error: res.error.message };
      return { ok: true, updated: _idsEst.length };
    }

    // Cupo y plazo de crédito de un cliente (lo fija Cartera al aprobar el primer
    // pedido de un cliente nuevo). Actúa sobre los registros de ClientesUnicos
    // dados (los del mismo NIT) y los da por revisados (Cliente_Nuevo = false).
    // RLS ya permite escribir en ClientesUnicos al rol cartera.
    if (action === 'setCreditoCliente') {
      var _idsCred = (body.ids || []).filter(function(x) { return x !== null && x !== undefined && x !== ''; });
      if (!_idsCred.length) return { ok: true, updated: 0 };
      var _updCred = { Cliente_Nuevo: false };
      if (typeof body.cupo === 'string') _updCred.Cupo_Credito = body.cupo.trim();
      if (typeof body.plazo === 'string') _updCred.Plazo_Pago = body.plazo.trim();
      var res = await _sb.from('ClientesUnicos').update(_updCred).in('id', _idsCred);
      if (res.error) return { ok: false, error: res.error.message };
      return { ok: true, updated: _idsCred.length };
    }

    if (action === 'eliminarClienteUnico') {
      var res = await _sb.from('ClientesUnicos').delete().eq('id', body.row);
      if (res.error) return { ok: false, error: res.error.message };
      return { ok: true, deleted: 1 };
    }

    // Borrado masivo de registros de Clientes (varios a la vez, desde la tabla de
    // clientes.html). Va en lotes de 100 ids para no pasarse del largo de la URL.
    // `.select('id')` devuelve las filas realmente borradas: la RLS descarta sin
    // error las que el usuario no puede borrar, así que `deleted` puede ser menor
    // que `requested` y el llamador debe compararlos. Si un lote falla, `deleted`
    // trae lo que sí alcanzó a borrarse en los anteriores.
    if (action === 'eliminarClientesUnicos') {
      var _idsDelCli = (body.ids || []).filter(function(x) { return x !== null && x !== undefined && x !== ''; });
      if (!_idsDelCli.length) return { ok: true, deleted: 0, requested: 0 };
      var _delCliTotal = 0;
      for (var _dci = 0; _dci < _idsDelCli.length; _dci += 100) {
        var _resDelCli = await _sb.from('ClientesUnicos').delete()
          .in('id', _idsDelCli.slice(_dci, _dci + 100)).select('id');
        if (_resDelCli.error) return { ok: false, error: _resDelCli.error.message, deleted: _delCliTotal, requested: _idsDelCli.length };
        _delCliTotal += (_resDelCli.data || []).length;
      }
      return { ok: true, deleted: _delCliTotal, requested: _idsDelCli.length };
    }

    // ── Bitácora de contacto (por cliente unificado, cruza por NIT) ──
    if (action === 'agregarBitacoraContacto') {
      if (['Llamada', 'WhatsApp', 'Correo', 'Otro'].indexOf(body.Tipo_Contacto) < 0) {
        return { ok: false, error: 'Tipo de contacto no válido: ' + body.Tipo_Contacto };
      }
      var rowBit = {
        NIT: body.NIT || '', Cliente: body.Cliente || '',
        Fecha_Contacto: body.Fecha_Contacto || new Date().toISOString().slice(0, 10),
        Tipo_Contacto: body.Tipo_Contacto,
        Gestion: (body.Gestion || '').trim()
      };
      var res = await _sb.from('BitacoraContactoClientes').insert([rowBit]).select('id');
      if (res.error) return { ok: false, error: res.error.message };
      return { ok: true, added: 1, id: (res.data && res.data[0]) ? res.data[0].id : null };
    }

    if (action === 'editarBitacoraContacto') {
      if (['Llamada', 'WhatsApp', 'Correo', 'Otro'].indexOf(body.Tipo_Contacto) < 0) {
        return { ok: false, error: 'Tipo de contacto no válido: ' + body.Tipo_Contacto };
      }
      var updBit = {
        Fecha_Contacto: body.Fecha_Contacto || new Date().toISOString().slice(0, 10),
        Tipo_Contacto: body.Tipo_Contacto,
        Gestion: (body.Gestion || '').trim()
      };
      var res = await _sb.from('BitacoraContactoClientes').update(updBit).eq('id', body.id);
      if (res.error) return { ok: false, error: res.error.message };
      return { ok: true, updated: 1 };
    }

    if (action === 'eliminarBitacoraContacto') {
      var res = await _sb.from('BitacoraContactoClientes').delete().eq('id', body.id);
      if (res.error) return { ok: false, error: res.error.message };
      return { ok: true, deleted: 1 };
    }

    if (action === 'deleteClientesPorEmpresa') {
      var empresas = body.empresas || [];
      for (var ei = 0; ei < empresas.length; ei++) {
        await _sb.from('ClientesUnicos').delete().eq('Nombre_Empresa', empresas[ei]);
      }
      return { ok: true };
    }

    if (action === 'upsertClientesUnicos') {
      var items = body.items || [];
      if (!items.length) return { ok: true, added: 0 };
      var rows = items.map(function(it) {
        return {
          Cliente: it.cliente || '', Identificacion: it.nit || '',
          Telefono: it.telefono || '', Direccion: it.direccion || '',
          Direccion_Envio: it.direccion_envio || '',
          Municipio: it.municipio || '', Departamento: it.departamento || '',
          Nombre_Empresa: it.empresa || '', Tipo_Identificacion: it.tipo_identificacion || '',
          Correo_Electronico: it.correo || '', Cupo_Credito: it.cupo_credito || '',
          Plazo_Pago: it.plazo_pago || '', Lista_Precio: it.lista_precio || ''
        };
      });
      var res = await _sb.from('ClientesUnicos').insert(rows);
      if (res.error) return { ok: false, error: res.error.message };
      return { ok: true, added: rows.length };
    }

    // ── LEGALIZACIÓN DE GASTOS ──

    if (action === 'agregarLegalizacionGastos') {
      var itemsLG = (body.items || []).filter(function(it) { return (it.Concepto || '').trim() || Number(it.Valor) > 0; });
      if (!itemsLG.length) return { ok: false, error: 'Agrega al menos una línea de gasto' };
      var empresasLG = (body.empresas || []).filter(function(e) { return (e.Empresa || '').trim(); });
      // El reparto entre empresas es opcional en Ruta y Mantenimiento (se maneja como el
      // Combustible en Prorrateo: sin reparto queda "Sin reparto asignado"); solo el Envío lo exige.
      if (!empresasLG.length && (body.header || {}).Tipo === 'Envio') return { ok: false, error: 'Agrega al menos una empresa en el reparto' };
      var hdrLG = body.header || {};
      var payloadLG = {
        Fecha: hdrLG.Fecha || today(),
        Tipo: (hdrLG.Tipo === 'Mantenimiento' || hdrLG.Tipo === 'Envio') ? hdrLG.Tipo : 'Ruta',
        Responsable: hdrLG.Responsable || '',
        Placa: hdrLG.Placa || '',
        Recorrido_Ruta: hdrLG.Recorrido_Ruta || '',
        No_Personas: hdrLG.No_Personas || null,
        Fecha_Salida: hdrLG.Fecha_Salida || null,
        Fecha_Llegada: hdrLG.Fecha_Llegada || null,
        Hora_Salida: hdrLG.Hora_Salida || null,
        Hora_Llegada: hdrLG.Hora_Llegada || null,
        Km_Salida: (hdrLG.Km_Salida != null && hdrLG.Km_Salida !== '') ? Number(hdrLG.Km_Salida) : null,
        Km_Llegada: (hdrLG.Km_Llegada != null && hdrLG.Km_Llegada !== '') ? Number(hdrLG.Km_Llegada) : null,
        Clientes: hdrLG.Clientes || '',
        Remisiones_Relacionadas: hdrLG.Remisiones_Relacionadas || '',
        Anticipo_Entregado: Number(hdrLG.Anticipo_Entregado) || 0,
        Observaciones: hdrLG.Observaciones || '',
        creado_por: _uid()
      };
      var resLG = await _sb.from('LegalizacionGastos').insert(payloadLG).select('id').single();
      if (resLG.error) return { ok: false, error: resLG.error.message };
      var idLG = resLG.data.id;
      var rowsItemsLG = itemsLG.map(function(it) {
        return { Legalizacion_Id: idLG, Concepto: it.Concepto || '', Proveedor: it.Proveedor || '', NIT: it.NIT || '', Valor: Number(it.Valor) || 0, Galones: (it.Galones != null && it.Galones !== '') ? Number(it.Galones) : null, Placa: it.Placa || '', Km_Placa: (it.Km_Placa != null && it.Km_Placa !== '') ? Number(it.Km_Placa) : null, creado_por: _uid() };
      });
      var resItemsLG = await _sb.from('LegalizacionGastosItems').insert(rowsItemsLG);
      if (resItemsLG.error) return { ok: false, error: resItemsLG.error.message };
      if (empresasLG.length) {
        var rowsEmpLG = empresasLG.map(function(e) {
          return { Legalizacion_Id: idLG, Empresa: e.Empresa || '', Monto: Number(e.Monto) || 0, creado_por: _uid() };
        });
        var resEmpLG = await _sb.from('LegalizacionGastosEmpresas').insert(rowsEmpLG);
        if (resEmpLG.error) return { ok: false, error: resEmpLG.error.message };
      }
      return { ok: true, id: idLG };
    }

    if (action === 'editarLegalizacionGastos') {
      if (!body.id) return { ok: false, error: 'Falta el id de la legalización' };
      var itemsLGe = (body.items || []).filter(function(it) { return (it.Concepto || '').trim() || Number(it.Valor) > 0; });
      if (!itemsLGe.length) return { ok: false, error: 'Agrega al menos una línea de gasto' };
      var empresasLGe = (body.empresas || []).filter(function(e) { return (e.Empresa || '').trim(); });
      if (!empresasLGe.length && (body.header || {}).Tipo === 'Envio') return { ok: false, error: 'Agrega al menos una empresa en el reparto' };
      var hdrLGe = body.header || {};
      var updLG = {
        Fecha: hdrLGe.Fecha || today(),
        Tipo: (hdrLGe.Tipo === 'Mantenimiento' || hdrLGe.Tipo === 'Envio') ? hdrLGe.Tipo : 'Ruta',
        Responsable: hdrLGe.Responsable || '',
        Placa: hdrLGe.Placa || '',
        Recorrido_Ruta: hdrLGe.Recorrido_Ruta || '',
        No_Personas: hdrLGe.No_Personas || null,
        Fecha_Salida: hdrLGe.Fecha_Salida || null,
        Fecha_Llegada: hdrLGe.Fecha_Llegada || null,
        Hora_Salida: hdrLGe.Hora_Salida || null,
        Hora_Llegada: hdrLGe.Hora_Llegada || null,
        Km_Salida: (hdrLGe.Km_Salida != null && hdrLGe.Km_Salida !== '') ? Number(hdrLGe.Km_Salida) : null,
        Km_Llegada: (hdrLGe.Km_Llegada != null && hdrLGe.Km_Llegada !== '') ? Number(hdrLGe.Km_Llegada) : null,
        Clientes: hdrLGe.Clientes || '',
        Remisiones_Relacionadas: hdrLGe.Remisiones_Relacionadas || '',
        Anticipo_Entregado: Number(hdrLGe.Anticipo_Entregado) || 0,
        Observaciones: hdrLGe.Observaciones || '',
        modificado_por: _uid()
      };
      var resLGe = await _sb.from('LegalizacionGastos').update(updLG).eq('id', body.id);
      if (resLGe.error) return { ok: false, error: resLGe.error.message };
      var delItemsLG = await _sb.from('LegalizacionGastosItems').delete().eq('Legalizacion_Id', body.id);
      if (delItemsLG.error) return { ok: false, error: delItemsLG.error.message };
      var rowsItemsLGe = itemsLGe.map(function(it) {
        return { Legalizacion_Id: body.id, Concepto: it.Concepto || '', Proveedor: it.Proveedor || '', NIT: it.NIT || '', Valor: Number(it.Valor) || 0, Galones: (it.Galones != null && it.Galones !== '') ? Number(it.Galones) : null, Placa: it.Placa || '', Km_Placa: (it.Km_Placa != null && it.Km_Placa !== '') ? Number(it.Km_Placa) : null, creado_por: _uid() };
      });
      var resItemsLGe = await _sb.from('LegalizacionGastosItems').insert(rowsItemsLGe);
      if (resItemsLGe.error) return { ok: false, error: resItemsLGe.error.message };
      var delEmpLG = await _sb.from('LegalizacionGastosEmpresas').delete().eq('Legalizacion_Id', body.id);
      if (delEmpLG.error) return { ok: false, error: delEmpLG.error.message };
      if (empresasLGe.length) {
        var rowsEmpLGe = empresasLGe.map(function(e) {
          return { Legalizacion_Id: body.id, Empresa: e.Empresa || '', Monto: Number(e.Monto) || 0, creado_por: _uid() };
        });
        var resEmpLGe = await _sb.from('LegalizacionGastosEmpresas').insert(rowsEmpLGe);
        if (resEmpLGe.error) return { ok: false, error: resEmpLGe.error.message };
      }
      return { ok: true, updated: 1 };
    }

    if (action === 'eliminarLegalizacionGastos') {
      if (!body.id) return { ok: false, error: 'Falta el id de la legalización' };
      var resDelLG = await _sb.from('LegalizacionGastos').delete().eq('id', body.id);
      if (resDelLG.error) return { ok: false, error: resDelLG.error.message };
      return { ok: true, deleted: 1 };
    }

    // Remisión externa (Chia Abago): cabecera + líneas producto/cantidad. Con
    // body.id edita (las líneas nuevas se insertan antes de borrar las viejas,
    // para no perder datos si el guardado falla a medias).
    if (action === 'guardarRemisionExterna') {
      var codRE = (body.Remision || '').trim();
      if (!codRE) return { ok: false, error: 'Falta el número de remisión' };
      var lineasRE = (body.lineas || []).filter(function(l) { return (l.Producto || '').trim() && Number(l.Cantidad) > 0; });
      if (!lineasRE.length) return { ok: false, error: 'Agrega al menos un producto con cantidad' };
      var idRE = body.id || null;
      var oldItemsRE = [];
      // Tipo: 'ABAGO' (por defecto) o 'MATERIA_PRIMA' (planta de producción, kilos/litros
      // directos en Unidad KG|L, o UND = unidades por presentación como en Abago, y
      // proveedor libre). El tipo se fija al crear.
      var esMPRE = body.Tipo === 'MATERIA_PRIMA';
      // La materia prima puede llegar a una o varias plantas/empresas: CACHIPAY (empresa
      // PARCELAR), MOSQUERA (GREEN), IASO, IAS o RESO, separadas por coma ("CACHIPAY,IASO");
      // define a qué empresas se cargan sus gastos (en partes iguales). Es opcional: sin
      // planta (NULL) los gastos quedan en el grupo "MATERIAS PRIMAS".
      if (esMPRE && body.Planta) {
        var plantasOk = ['CACHIPAY', 'MOSQUERA', 'IASO', 'IAS', 'RESO'];
        var plantasRE = String(body.Planta).split(',').map(function(p) { return p.trim().toUpperCase(); }).filter(function(p) { return p; });
        if (!plantasRE.length || plantasRE.some(function(p) { return plantasOk.indexOf(p) < 0; })) {
          return { ok: false, error: 'Planta no válida (Cachipay, Mosquera, IASO, IAS o RESO)' };
        }
        body.Planta = plantasOk.filter(function(p) { return plantasRE.indexOf(p) >= 0; }).join(',');
      } else {
        body.Planta = null;
      }
      if (idRE) {
        var updRE = { Remision: codRE, Fecha: body.Fecha || today(), modificado_por: _uid() };
        if (esMPRE) { updRE.Proveedor = (body.Proveedor || '').trim(); updRE.Planta = body.Planta; }
        var resUpdRE = await _sb.from('RemisionesExternas').update(updRE).eq('id', idRE);
        if (resUpdRE.error) return { ok: false, error: resUpdRE.error.code === '23505' ? 'La remisión ' + codRE + ' ya está registrada' : resUpdRE.error.message };
        var resOldRE = await _sb.from('RemisionesExternasItems').select('id').eq('Remision_Id', idRE);
        if (resOldRE.error) return { ok: false, error: resOldRE.error.message };
        oldItemsRE = (resOldRE.data || []).map(function(r) { return r.id; });
      } else {
        var insRE = { Remision: codRE, Fecha: body.Fecha || today(), creado_por: _uid() };
        if (esMPRE) { insRE.Tipo = 'MATERIA_PRIMA'; insRE.Proveedor = (body.Proveedor || '').trim(); insRE.Planta = body.Planta; }
        var resInsRE = await _sb.from('RemisionesExternas').insert(insRE).select('id').single();
        if (resInsRE.error) return { ok: false, error: resInsRE.error.code === '23505' ? 'La remisión ' + codRE + ' ya está registrada' : resInsRE.error.message };
        idRE = resInsRE.data.id;
      }
      var rowsRE = lineasRE.map(function(l) {
        return { Remision_Id: idRE, Producto: (l.Producto || '').trim(), Presentacion: (l.Presentacion || '').trim(), Cantidad: Number(l.Cantidad), Unidad: (esMPRE && (l.Unidad === 'KG' || l.Unidad === 'L' || l.Unidad === 'UND')) ? l.Unidad : null, creado_por: _uid() };
      });
      var resItRE = await _sb.from('RemisionesExternasItems').insert(rowsRE);
      if (resItRE.error) {
        if (!body.id) await _sb.from('RemisionesExternas').delete().eq('id', idRE); // alta a medias: no dejar cabecera huérfana
        return { ok: false, error: resItRE.error.message };
      }
      if (oldItemsRE.length) {
        var resDelRE = await _sb.from('RemisionesExternasItems').delete().in('id', oldItemsRE);
        if (resDelRE.error) return { ok: false, error: resDelRE.error.message };
      }
      return { ok: true, id: idRE };
    }

    if (action === 'eliminarRemisionExterna') {
      if (!body.id) return { ok: false, error: 'Falta el id de la remisión' };
      // Solo el administrador puede borrar (RLS). Sin permiso el DELETE no da error:
      // simplemente no borra nada, así que se verifica con .select().
      var resDelExtRE = await _sb.from('RemisionesExternas').delete().eq('id', body.id).select('id');
      if (resDelExtRE.error) return { ok: false, error: resDelExtRE.error.message };
      if (!resDelExtRE.data || !resDelExtRE.data.length) return { ok: false, error: 'No se eliminó: solo el administrador puede eliminar remisiones externas (o ya no existe)' };
      return { ok: true, deleted: 1 };
    }

    if (action === 'conciliarLegalizacionGastos') {
      var resConcLG = await _sb.rpc('conciliar_legalizacion_gastos', {
        p_id: body.id,
        p_aprobar: !!body.aprobar,
        p_saldo_favor: (body.saldo_favor != null && body.saldo_favor !== '') ? Number(body.saldo_favor) : null,
        p_saldo_reembolsar: (body.saldo_reembolsar != null && body.saldo_reembolsar !== '') ? Number(body.saldo_reembolsar) : null,
        p_motivo_rechazo: body.motivo_rechazo || ''
      });
      if (resConcLG.error) return { ok: false, error: resConcLG.error.message };
      return resConcLG.data || { ok: true };
    }

    // ── Conciliación contable: facturas por empresa (supabase/migrations/legalizacion_gastos_facturas.sql) ──
    // Alta o edición (con body.id) de una factura vigente. Las reglas (valor > 0, rango válido, número
    // único por empresa, quién puede) las hace cumplir la base; aquí solo se traducen sus errores.
    if (action === 'guardarLegalizacionFactura') {
      var rowF = {
        Empresa: (body.Empresa || '').trim(),
        Numero_Documento: (body.Numero_Documento || '').trim(),
        Fecha_Documento: body.Fecha_Documento || null,
        Periodo_Desde: body.Periodo_Desde || null,
        Periodo_Hasta: body.Periodo_Hasta || null,
        Valor: Number(body.Valor),
        Observacion: (body.Observacion || '').trim(),
        Causado_Al_Registrar: (body.Causado_Al_Registrar != null && body.Causado_Al_Registrar !== '' && isFinite(Number(body.Causado_Al_Registrar))) ? Number(body.Causado_Al_Registrar) : null
      };
      var msgErrF = function(err) {
        if (err.code === '23505') return 'Ya hay una factura vigente con el número ' + rowF.Numero_Documento + ' para esa empresa';
        if (err.code === '42501') return 'No tienes permiso para registrar o modificar facturas de esa empresa';
        if (err.code === '23514') return 'Revisa los datos: el valor debe ser mayor que cero y la fecha «hasta» no puede ser anterior a «desde»';
        return err.message;
      };
      if (body.id) {
        rowF.modificado_por = _uid();
        var resUpF = await _sb.from('LegalizacionGastosFacturas').update(rowF).eq('id', body.id).select('id');
        if (resUpF.error) return { ok: false, error: msgErrF(resUpF.error) };
        if (!resUpF.data || !resUpF.data.length) return { ok: false, error: 'No se pudo modificar: la factura ya no existe, está anulada o no tienes permiso sobre ella' };
        return { ok: true, id: body.id };
      }
      rowF.creado_por = _uid();
      var resInF = await _sb.from('LegalizacionGastosFacturas').insert(rowF).select('id').single();
      if (resInF.error) return { ok: false, error: msgErrF(resInF.error) };
      return { ok: true, id: resInF.data.id };
    }

    // Anula una factura vigente (no se borra; queda con motivo, quién y cuándo).
    if (action === 'anularLegalizacionFactura') {
      if (!body.id) return { ok: false, error: 'Falta el id de la factura' };
      var motivoAn = (body.motivo || '').trim();
      if (motivoAn.length < 5) return { ok: false, error: 'Indica el motivo de la anulación (mínimo 5 caracteres)' };
      var resAnF = await _sb.from('LegalizacionGastosFacturas')
        .update({ Estado: 'Anulada', Motivo_Anulacion: motivoAn, modificado_por: _uid() })
        .eq('id', body.id).eq('Estado', 'Vigente').select('id');
      if (resAnF.error) return { ok: false, error: resAnF.error.code === '42501' ? 'No tienes permiso para anular facturas de esa empresa' : resAnF.error.message };
      if (!resAnF.data || !resAnF.data.length) return { ok: false, error: 'No se anuló: la factura ya estaba anulada, ya no existe o no tienes permiso sobre ella' };
      return { ok: true, id: body.id };
    }

    // ── Dashboard → Rentabilidad: costo unitario manual por producto (supabase/migrations/create_costos_producto.sql) ──
    // Alta o edición (con body.id) del costo vigente de un producto. Las reglas (costo > 0, un solo costo por
    // empresa y producto, solo administrador) las hace cumplir la base; aquí solo se traducen sus errores.
    // Devuelve la fila guardada para que la pantalla actualice su caché sin volver a leer la tabla.
    if (action === 'guardarCostoProducto') {
      var COLS_COSTO = 'id,Empresa,Producto,Producto_Clave,Costo_Unitario,Nota,creado_por_nombre,creado_en,modificado_por_nombre,modificado_en';
      var rowCP = {
        Empresa: (body.Empresa || '').trim(),
        Producto: (body.Producto || '').trim(),
        Costo_Unitario: Number(body.Costo_Unitario),
        Nota: (body.Nota || '').trim()
      };
      if (!rowCP.Empresa || !rowCP.Producto) return { ok: false, error: 'Falta la empresa o el producto' };
      if (!isFinite(rowCP.Costo_Unitario) || rowCP.Costo_Unitario <= 0) return { ok: false, error: 'El costo debe ser un número mayor que cero' };
      var msgErrCP = function(err) {
        if (err.code === '42501') return 'Solo un administrador puede registrar o cambiar costos';
        if (err.code === '23505') return 'Ese producto ya tiene un costo guardado (otro usuario lo acaba de crear): actualiza la pestaña e inténtalo de nuevo';
        if (err.code === '23514') return 'Revisa los datos: el costo debe ser mayor que cero y la nota de máximo 300 caracteres';
        if (err.code === '42P01' || err.code === 'PGRST205') return 'Falta aplicar la migración create_costos_producto.sql en la base de datos';
        return err.message;
      };
      if (body.id) {
        rowCP.modificado_por = _uid();
        var resUpCP = await _sb.from('CostosProducto').update(rowCP).eq('id', body.id).select(COLS_COSTO);
        if (resUpCP.error) return { ok: false, error: msgErrCP(resUpCP.error) };
        if (!resUpCP.data || !resUpCP.data.length) return { ok: false, error: 'No se pudo modificar: el costo ya no existe o no tienes permiso sobre él' };
        return { ok: true, id: body.id, costo: resUpCP.data[0] };
      }
      rowCP.creado_por = _uid();
      var resInCP = await _sb.from('CostosProducto').insert(rowCP).select(COLS_COSTO).single();
      if (resInCP.error) return { ok: false, error: msgErrCP(resInCP.error) };
      return { ok: true, id: resInCP.data.id, costo: resInCP.data };
    }

    // «Restablecer»: borra el costo manual y el producto vuelve a su costo automático. El valor anterior
    // queda en audit_log (quién y cuándo).
    // ── Dashboard → «Indicadores PARCELAR»: reemplaza TODAS las ventas del año con las del Excel ──
    // (supabase/migrations/create_ventas_parcelar.sql). Una sola transacción en la base: si falla, queda lo anterior.
    // body: { carga: { Anio, Archivo, Hoja, Corte_Hasta, Filas_Omitidas, Total_Archivo }, filas: [...] }
    if (action === 'cargarVentasParcelar') {
      if (!body.carga || !body.carga.Anio) return { ok: false, error: 'Falta el año de la carga' };
      if (!Array.isArray(body.filas) || !body.filas.length) return { ok: false, error: 'El archivo no trae líneas de venta' };
      var resCvp = await _sb.rpc('cargar_ventas_parcelar', { p_carga: body.carga, p_filas: body.filas });
      if (resCvp.error) {
        var eCvp = resCvp.error;
        if (eCvp.code === '42501') return { ok: false, error: 'Solo un administrador puede cargar las ventas de PARCELAR' };
        if (eCvp.code === 'PGRST202' || eCvp.code === '42883' || eCvp.code === '42P01') return { ok: false, error: 'Falta aplicar la migración create_ventas_parcelar.sql en la base de datos' };
        return { ok: false, error: eCvp.message };
      }
      return { ok: true, resultado: resCvp.data };
    }

    // ── Dashboard → «Rentabilidad Parcelar»: reemplaza TODA la lista de costos con la del Excel ──
    // (supabase/migrations/create_costos_parcelar.sql). Una sola transacción en la base: si falla, queda la lista anterior.
    // body: { carga: { Archivo, Hoja, Fecha_Lista, Lista: 'PARCELAR' | 'CARVAL' }, filas: [{ Linea, Producto, Presentacion, Presentacion_Txt, Costo, Precio_Lista, Pct_Utilidad }] }
    // Reemplaza SOLO la lista indicada (la otra no se toca); sin «Lista» es la de PARCELAR, como antes de la lista de Carval.
    if (action === 'cargarCostosParcelar') {
      if (!Array.isArray(body.filas) || !body.filas.length) return { ok: false, error: 'El archivo no trae costos' };
      var resCcp = await _sb.rpc('cargar_costos_parcelar', { p_carga: body.carga || {}, p_filas: body.filas });
      if (resCcp.error) {
        var eCcp = resCcp.error;
        if (eCcp.code === '42501') return { ok: false, error: 'Solo un administrador puede cargar la lista de costos de PARCELAR' };
        if (eCcp.code === 'PGRST202' || eCcp.code === '42883' || eCcp.code === '42P01') return { ok: false, error: 'Falta aplicar la migración create_costos_parcelar.sql en la base de datos' };
        return { ok: false, error: eCcp.message };
      }
      return { ok: true, resultado: resCcp.data };
    }

    if (action === 'eliminarCostoProducto') {
      if (!body.id) return { ok: false, error: 'Falta el id del costo' };
      var resDelCP = await _sb.from('CostosProducto').delete().eq('id', body.id).select('id');
      if (resDelCP.error) return { ok: false, error: resDelCP.error.code === '42501' ? 'Solo un administrador puede restablecer costos' : resDelCP.error.message };
      if (!resDelCP.data || !resDelCP.data.length) return { ok: false, error: 'No se restableció: el costo ya no existía o no tienes permiso sobre él' };
      return { ok: true, id: body.id };
    }

    // ── Dashboard → Rentabilidad: clasificación por producto (supabase/migrations/create_clasificacion_producto.sql) ──
    // Alta o edición (con body.id) de la clasificación de un producto. Las reglas (2 a 60 caracteres, nunca «Otros»,
    // una por producto, solo administrador) las hace cumplir la base; aquí solo se traducen sus errores. La base
    // conserva la grafía ya usada si la clasificación llega escrita distinto, por eso se devuelve la fila guardada.
    if (action === 'guardarClasificacionProducto') {
      var COLS_CLASIF = 'id,Producto,Producto_Clave,Clasificacion,creado_por_nombre,creado_en,modificado_por_nombre,modificado_en';
      var rowCL = {
        Producto: (body.Producto || '').trim(),
        Clasificacion: (body.Clasificacion || '').trim()
      };
      if (!rowCL.Producto) return { ok: false, error: 'Falta el producto' };
      if (rowCL.Clasificacion.length < 2 || rowCL.Clasificacion.length > 60) return { ok: false, error: 'La clasificación debe tener entre 2 y 60 caracteres' };
      if (rowCL.Clasificacion.toLowerCase() === 'otros') return { ok: false, error: '«Otros» no se guarda: para dejar el producto en «Otros» se quita su clasificación' };
      var msgErrCL = function(err) {
        if (err.code === '42501') return 'Solo un administrador puede cambiar clasificaciones';
        if (err.code === '23505') return 'Ese producto ya tiene una clasificación guardada (otro usuario la acaba de crear): actualiza la pestaña e inténtalo de nuevo';
        if (err.code === '23514') return 'Revisa la clasificación: de 2 a 60 caracteres y distinta de «Otros»';
        if (err.code === '42P01' || err.code === 'PGRST205') return 'Falta aplicar la migración create_clasificacion_producto.sql en la base de datos';
        return err.message;
      };
      if (body.id) {
        rowCL.modificado_por = _uid();
        var resUpCL = await _sb.from('ClasificacionProducto').update(rowCL).eq('id', body.id).select(COLS_CLASIF);
        if (resUpCL.error) return { ok: false, error: msgErrCL(resUpCL.error) };
        if (!resUpCL.data || !resUpCL.data.length) return { ok: false, error: 'No se pudo modificar: la clasificación ya no existe o no tienes permiso sobre ella' };
        return { ok: true, id: body.id, clasificacion: resUpCL.data[0] };
      }
      rowCL.creado_por = _uid();
      var resInCL = await _sb.from('ClasificacionProducto').insert(rowCL).select(COLS_CLASIF).single();
      if (resInCL.error) return { ok: false, error: msgErrCL(resInCL.error) };
      return { ok: true, id: resInCL.data.id, clasificacion: resInCL.data };
    }

    // Dejar un producto en «Otros»: se borra su fila (el valor anterior queda en audit_log).
    if (action === 'eliminarClasificacionProducto') {
      if (!body.id) return { ok: false, error: 'Falta el id de la clasificación' };
      var resDelCL = await _sb.from('ClasificacionProducto').delete().eq('id', body.id).select('id');
      if (resDelCL.error) return { ok: false, error: resDelCL.error.code === '42501' ? 'Solo un administrador puede cambiar clasificaciones' : resDelCL.error.message };
      if (!resDelCL.data || !resDelCL.data.length) return { ok: false, error: 'No se quitó: la clasificación ya no existía o no tienes permiso sobre ella' };
      return { ok: true, id: body.id };
    }

    // Alta de placa nueva (catálogo Vehiculos): usado tanto por la pestaña
    // Vehículos como por el auto-alta al escribir una placa que no existe
    // en el formulario de legalización (mismo patrón que cliente nuevo
    // desde pedido). Si la placa ya existe no falla, simplemente no hace
    // nada (evita una carrera con otro usuario dando de alta la misma placa).
    if (action === 'agregarVehiculo') {
      var placaV = (body.Placa || '').trim();
      if (!placaV) return { ok: false, error: 'Falta la placa' };
      var resV = await _sb.from('Vehiculos').insert({
        Placa: placaV, Descripcion: (body.Descripcion || '').trim(), creado_por: _uid()
      }).select('id').single();
      if (resV.error && resV.error.code !== '23505') return { ok: false, error: resV.error.message };
      return { ok: true };
    }

    if (action === 'editarVehiculo') {
      if (!body.id) return { ok: false, error: 'Falta el id del vehículo' };
      var updV = { modificado_por: _uid() };
      if (body.Descripcion != null) updV.Descripcion = body.Descripcion;
      if (body.Rendimiento_Esperado !== undefined) updV.Rendimiento_Esperado = (body.Rendimiento_Esperado === '' || body.Rendimiento_Esperado == null) ? null : Number(body.Rendimiento_Esperado);
      if (body.Activo != null) updV.Activo = !!body.Activo;
      var resVe = await _sb.from('Vehiculos').update(updV).eq('id', body.id);
      if (resVe.error) return { ok: false, error: resVe.error.message };
      return { ok: true, updated: 1 };
    }

    // Nota de revisión de un número faltante del consecutivo (una por Serie+Numero).
    // Con body.id actualiza la nota existente; sin id la crea (si otro usuario la
    // creó mientras tanto, el UNIQUE lo avisa en vez de pisarla).
    if (action === 'guardarNotaConsecutivoLegalizacion') {
      var notaCL = (body.Nota || '').trim();
      if (!notaCL) return { ok: false, error: 'Escribe la nota de revisión' };
      if (body.id) {
        var resNu = await _sb.from('LegalizacionGastosConsecutivoNotas').update({ Nota: notaCL, modificado_por: _uid() }).eq('id', body.id);
        if (resNu.error) return { ok: false, error: resNu.error.message };
        return { ok: true, updated: 1 };
      }
      if ((body.Serie !== 'LEG' && body.Serie !== 'ENV') || !(Number(body.Numero) > 0)) return { ok: false, error: 'Falta la serie o el número' };
      var resNi = await _sb.from('LegalizacionGastosConsecutivoNotas').insert({
        Serie: body.Serie, Numero: Number(body.Numero), Nota: notaCL, creado_por: _uid()
      });
      if (resNi.error) return { ok: false, error: resNi.error.code === '23505' ? 'Otro usuario ya escribió una nota para este número. Actualiza la pestaña.' : resNi.error.message };
      return { ok: true, inserted: 1 };
    }

    // Quitar la nota reabre el hueco como "Pendiente" (queda en audit_log).
    if (action === 'eliminarNotaConsecutivoLegalizacion') {
      if (!body.id) return { ok: false, error: 'Falta el id de la nota' };
      var resNd = await _sb.from('LegalizacionGastosConsecutivoNotas').delete().eq('id', body.id);
      if (resNd.error) return { ok: false, error: resNd.error.message };
      return { ok: true, deleted: 1 };
    }

    // ── COTIZACIONES ──
    // Todo se escribe por RPC (atómico, con las RLS de quien llama): ver
    // supabase/migrations/create_cotizaciones.sql. El consecutivo COT-<SIGLA>-<n> y el
    // total los calcula la base; el navegador solo manda los datos.
    if (action === 'guardarCotizacion') {
      var resGc = await _sb.rpc('guardar_cotizacion', {
        p_id: body.id || null, p_cab: body.cab || {}, p_lineas: body.lineas || []
      });
      if (resGc.error) return { ok: false, error: resGc.error.message };
      return { ok: true, id: resGc.data && resGc.data.id, consecutivo: resGc.data && resGc.data.consecutivo };
    }
    if (action === 'cambiarEstadoCotizacion') {
      var resEc = await _sb.rpc('cambiar_estado_cotizacion', {
        p_id: body.id, p_estado: body.estado, p_nota: body.nota || null, p_vigente_hasta: body.vigente_hasta || null
      });
      if (resEc.error) return { ok: false, error: resEc.error.message };
      return { ok: true, estado: resEc.data && resEc.data.estado };
    }
    if (action === 'marcarCotizacionConvertida') {
      var resMc = await _sb.rpc('marcar_cotizacion_convertida', {
        p_id: body.id, p_pedido_consecutivo: String(body.pedido_consecutivo || ''), p_pedido_cliente: body.pedido_cliente || ''
      });
      if (resMc.error) return { ok: false, error: resMc.error.message };
      return { ok: true, estado: resMc.data && resMc.data.estado };
    }

    return { error: 'Accion POST no reconocida: ' + action };
  } catch (err) {
    return { ok: false, error: err.message };
  }
}

// ── Utilidades (sin cambios) ──

function fmtMoney(v) {
  var n = Number(v); if (!n && n !== 0) return '—';
  return '$' + n.toLocaleString('es-CO');
}

function fmtDate(v) {
  if (!v) return '—';
  var d;
  if (typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v)) {
    var p = v.split('-');
    d = new Date(Number(p[0]), Number(p[1]) - 1, Number(p[2]));
  } else {
    d = v instanceof Date ? v : new Date(v);
  }
  return isNaN(d) ? String(v) : d.toLocaleDateString('es-CO', { day:'2-digit', month:'2-digit', year:'numeric' });
}

function today() {
  var d = new Date();
  return d.getFullYear() + '-' + String(d.getMonth()+1).padStart(2,'0') + '-' + String(d.getDate()).padStart(2,'0');
}

// ── Conversión de presentación a litros por unidad de empaque ──
// Usado por "Balance de litros" (reportes.js) y por la proporción de gastos
// por producto (legalizacion-gastos.js). Ver detalle de reglas de conversión
// en el comentario de cabecera de la sección LITROS en js/reportes.js.
var LIT_GALON_L = 4;   // 1 galón = 4 L (redondeo comercial de la empresa)
var LIT_BIDON_L = 20;  // bidón / caneca sin cifra = 20 L

function _litNum(s) {
  var m = String(s).replace(',', '.').match(/-?\d+(\.\d+)?/);
  return m ? parseFloat(m[0]) : 0;
}

// Interpreta un segmento de texto ("GALON", "250 ML", "BIDON 20 LITROS"…)
// como litros por unidad de empaque. Devuelve Number, o null si no se
// reconoce como volumen.
function _litSegLitros(seg) {
  if (!seg) return null;
  var s = String(seg).toUpperCase().replace(/\s+/g, ' ').trim();

  // Cifra explícita en litros: "20 LITROS", "3 LITROS", "5 L", "20L", "1 LITRO"
  var mL = s.match(/(\d+(?:[.,]\d+)?)\s*(LITROS?|LTS?|L)\b/);
  if (mL) return _litNum(mL[1]);

  // Mililitros / centímetros cúbicos: "250 ML", "250ML", "200 CC"
  var mMl = s.match(/(\d+(?:[.,]\d+)?)\s*(ML|MILILITROS?|CC|CM3|C\.C\.)\b/);
  if (mMl) return _litNum(mMl[1]) / 1000;

  // Sólidos / conteo → no es volumen
  if (/\b(KILOS?|KILOGRAMOS?|KGS?|K|GRAMOS?|GR|UNIDAD(ES)?|UND|SOBRES?|BOLSAS?|PASTILLAS?|TARROS?)\b/.test(s)) return null;

  // Galón sin cifra
  if (/\bGAL[OÓ]N(ES)?\b/.test(s) || /\bGL\b/.test(s)) return LIT_GALON_L;

  // Fracciones de litro
  if (/\b(MEDIO|1\/2)\s*LITRO\b/.test(s)) return 0.5;
  if (/\b(CUARTO|1\/4)\s*LITRO\b/.test(s)) return 0.25;

  // Litro suelto
  if (/\bLITRO\b/.test(s)) return 1;

  // Envase sin cifra → 20 L
  if (/\b(BIDON|BID[OÓ]N|CANECA|GARRAFA|TAMBOR|CU[ÑN]ETE|PIMPINA)\b/.test(s)) return LIT_BIDON_L;

  return null;
}

// Interpreta un segmento de texto ("25 KILOS", "X KILO", "500 GR"…) como
// kilogramos por unidad de empaque. Devuelve Number, o null si no se
// reconoce como peso (incluye los líquidos y las unidades de conteo, que no
// son peso). Usado por la proporción de gastos por producto de
// legalizacion-gastos.js para prorratear los productos sólidos por kilo,
// en paralelo a como _litSegLitros prorratea los líquidos por litro.
function _kiloSegKilos(seg) {
  if (!seg) return null;
  var s = String(seg).toUpperCase().replace(/\s+/g, ' ').trim();

  // Cifra explícita en kilos: "25 KILOS", "25 KG", "1 KILOGRAMO"
  var mK = s.match(/(\d+(?:[.,]\d+)?)\s*(KILOGRAMOS?|KILOS?|KGS?)\b/);
  if (mK) return _litNum(mK[1]);

  // Gramos: "500 GRAMOS", "500 GR"
  var mG = s.match(/(\d+(?:[.,]\d+)?)\s*(GRAMOS?|GRS?)\b/);
  if (mG) return _litNum(mG[1]) / 1000;

  // Líquidos / conteo → no es peso
  if (/\b(LITROS?|LTS?|L|ML|MILILITROS?|CC|CM3|C\.C\.|GAL[OÓ]N(ES)?|GL|BID[OÓ]N|BIDON|CANECA|GARRAFA|TAMBOR|CU[ÑN]ETE|PIMPINA|UNIDAD(ES)?|UND|SOBRES?|BOLSAS?|PASTILLAS?|TARROS?)\b/.test(s)) return null;

  // Kilo suelto sin cifra
  if (/\bKILO(GRAMO)?S?\b/.test(s)) return 1;

  return null;
}

// Devuelve { ref, litrosUnidad, convertible, kilosUnidad, convertibleKilo }.
function _litParse(nombreRaw, presCol) {
  var nombre = String(nombreRaw || '').replace(/\s+/g, ' ').trim();
  var U = nombre.toUpperCase();

  var seg = '', ref = nombre;
  var xIdx = U.lastIndexOf(' X ');
  if (xIdx >= 0) {
    seg = nombre.slice(xIdx + 3).trim();
    ref = nombre.slice(0, xIdx).trim();
  } else {
    // Sin " X ": ¿termina en una palabra de presentación conocida?
    var mTail = U.match(/\s+(\d+(?:[.,]\d+)?\s*)?(LITROS?|ML|CC|GAL[OÓ]N|BID[OÓ]N|BIDON|CANECA|GARRAFA|KILOGRAMOS?|KILOS?|KGS?|GRAMOS?|GRS?)\s*$/);
    if (mTail) {
      seg = nombre.slice(nombre.length - mTail[0].length).trim();
      ref = nombre.slice(0, nombre.length - mTail[0].length).trim();
    }
  }

  var litros = _litSegLitros(seg);
  if (litros == null && presCol) litros = _litSegLitros(String(presCol).trim());

  var kilos = _kiloSegKilos(seg);
  if (kilos == null && presCol) kilos = _kiloSegKilos(String(presCol).trim());

  // Limpieza del ref: quitar envase suelto o " X" colgando al final.
  ref = ref.replace(/\s+(BIDON|BID[OÓ]N|CANECA|GARRAFA|TAMBOR|FRASCO|BOTELLA|BOLSA)\s*$/i, '').trim();
  ref = ref.replace(/\s+X\s*$/i, '').trim();
  if (!ref) ref = nombre;

  // Normalización final: mayúsculas y sin tildes — así una referencia con el
  // nombre acentuado (movimientos) y sin acentuar (_normProd de existencias)
  // caen en la misma fila.
  ref = ref.toUpperCase().normalize('NFD').replace(/[̀-ͯ]/g, '');

  return {
    ref: ref,
    litrosUnidad: litros == null ? 0 : litros,
    convertible: litros != null && litros > 0,
    kilosUnidad: kilos == null ? 0 : kilos,
    convertibleKilo: kilos != null && kilos > 0
  };
}

function toDateInput(v) {
  if (!v) return '';
  if (typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v)) return v;
  var d = v instanceof Date ? v : new Date(v);
  if (isNaN(d)) return '';
  return d.getFullYear() + '-' + String(d.getMonth()+1).padStart(2,'0') + '-' + String(d.getDate()).padStart(2,'0');
}

// ── Cumplimiento de entrega / OTD (Fase 1) ──────────────────────────────
// Toda la lógica de fecha de compromiso vive aquí (una sola definición para
// pedidos.js / dashboard.js / reportes.js, que hoy ya duplican otras reglas).

// Plazo por defecto al crear un pedido: Fecha_Pedido + N días hábiles (lun-vie,
// sin festivos — no hay tabla de festivos). Ajustar este número si cambia el SLA.
var PLAZO_COMPROMISO_DIAS_HABILES = 8;

// ── Kardex: retorno de Bodega No Conforme a Productos Buenos ────────────
// Una "Salida de Bodega NC" con motivo Reacondicionamiento o Retorno conforme
// reingresa el producto a Productos Buenos (ver NC_MOTIVOS_SALIDA.afectan en
// kardex.js). Los movimientos con fecha anterior a esta quedan pendientes de
// revisión manual de bodega y todavía NO se proyectan al Kardex General ni a
// Existencias. Bajar esta fecha (o ponerla en '') cuando la revisión termine.
// Lo leen js/kardex.js (buildMovimientos) y js/existencias.js (buildKardexStream).
var KX_NC_RETORNO_DESDE = '2026-09-01';

function _isoDia(v) {
  var s = String(v || '').slice(0, 10);
  return /^\d{4}-\d{2}-\d{2}$/.test(s) ? s : '';
}

// Días calendario entre dos fechas ISO (hasta − desde). null si alguna es inválida.
function _calDias(isoDesde, isoHasta) {
  var a = _isoDia(isoDesde), b = _isoDia(isoHasta);
  if (!a || !b) return null;
  return Math.round((new Date(b + 'T00:00:00') - new Date(a + 'T00:00:00')) / 86400000);
}

// Suma n días hábiles (lun-vie) a una fecha ISO. Inverso de _diasDesdePedido.
function addDiasHabiles(iso, n) {
  var s = _isoDia(iso);
  if (!s) return '';
  var p = s.split('-');
  var d = new Date(+p[0], +p[1] - 1, +p[2]);
  var added = 0;
  while (added < n) {
    d.setDate(d.getDate() + 1);
    var dow = d.getDay();
    if (dow !== 0 && dow !== 6) added++;
  }
  return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
}

// Clasifica una orden frente a su fecha de compromiso.
//   o = { fechaCompromiso, fechaUltEntrega, completa (bool), estado2 }
//   → { clase, dias }
//     clase: 'sin_compromiso' | 'a_tiempo' | 'tarde' | 'en_plazo' | 'atrasado' | 'cerrado_sin_entregar'
//     dias : tarde/atrasado → días de atraso (>0); a_tiempo/en_plazo → holgura (>=0); sin_compromiso/cerrado_sin_entregar → null
function _otdClasificar(o) {
  o = o || {};
  var comp = _isoDia(o.fechaCompromiso);
  if (!comp || o.estado2 === 'Anulado') return { clase: 'sin_compromiso', dias: null };
  if (o.completa) {
    var ult = _isoDia(o.fechaUltEntrega);
    if (!ult) return { clase: 'sin_compromiso', dias: null };
    var d = _calDias(comp, ult);
    return d > 0 ? { clase: 'tarde', dias: d } : { clase: 'a_tiempo', dias: -d };
  }
  // Cerrado sin entregar: se cerró administrativamente (Estado_2 = Cerrado en
  // todas las líneas) sin llegar a Entregado/Facturado. Ya no está "abierta"
  // en el sentido que mide el cumplimiento de entregas, así que se excluye de
  // atrasado/en_plazo (igual que Anulado) en vez de arrastrar para siempre un
  // atraso creciente sobre un pedido que el negocio ya dio por cerrado.
  if (o.estado2 === 'Cerrado') return { clase: 'cerrado_sin_entregar', dias: null };
  var dh = _calDias(comp, today());
  return dh > 0 ? { clase: 'atrasado', dias: dh } : { clase: 'en_plazo', dias: -dh };
}

// Badge de color reutilizable para la clasificación OTD.
function _otdBadgeHtml(clase, dias) {
  var map = {
    a_tiempo: { bg: '#dcfce7', fg: '#166534', txt: 'a tiempo' },
    en_plazo: { bg: '#e0f2fe', fg: '#075985', txt: (dias === 0 ? 'vence hoy' : 'faltan ' + dias + ' d') },
    tarde:    { bg: '#fee2e2', fg: '#991b1b', txt: '+' + dias + ' d tarde' },
    atrasado: { bg: '#fee2e2', fg: '#991b1b', txt: '+' + dias + ' d atraso' }
  };
  var m = map[clase];
  if (!m) return '';
  return '<span title="Cumplimiento vs fecha de compromiso" style="background:' + m.bg + ';color:' + m.fg +
    ';padding:2px 8px;border-radius:12px;font-size:0.74rem;font-weight:700;white-space:nowrap">' + m.txt + '</span>';
}

function norm(s) { return (s||'').toLowerCase().trim(); }

// ── Plazo de pago / prioridad de cliente ──────────────────────────
// Canónico para todo el panel (Pedidos, Clientes, apartados).
// "90", "90 días", "90 DIAS" -> "90 días" ; "Contado"/"CONTADO" -> "Contado".
function _normalizePlazo(raw) {
  var s = (raw == null ? '' : String(raw)).replace(/\s+/g, ' ').trim();
  if (!s) return '';
  var low = s.toLowerCase();
  if (low.indexOf('contado') >= 0) return 'Contado';
  var m = low.match(/(\d+)\s*(?:d[ií]as?)?/);
  if (m) return m[1] + ' días';
  return s;
}
// Orden numérico del plazo: Contado = 0, "N días" = N, desconocido = 9999.
function _plazoOrden(p) {
  var s = String(p == null ? '' : p).toLowerCase();
  if (s.indexOf('contado') >= 0) return 0;
  var m = s.match(/(\d+)/);
  return m ? parseInt(m[1], 10) : 9999;
}
function _cmpPlazo(a, b) {
  var oa = _plazoOrden(a), ob = _plazoOrden(b);
  if (oa !== ob) return oa - ob;
  return String(a).localeCompare(String(b));
}
function esContado(plazo) { return _normalizePlazo(plazo) === 'Contado'; }

// ── Cartera: cupo de crédito, NIT base y exposición ───────────────
// ClientesUnicos.Cupo_Credito es texto libre: "NA" (no aplica), vacío, o una
// cifra con o sin separadores ("5000000", "5.000.000", "$ 5,000,000").
// Devuelve { tipo, valor, texto }: 'numero' (valor > 0), 'na' (no aplica),
// 'texto' (texto sin cifra, p. ej. "BLOQUEADO": se muestra tal cual) o 'vacio'
// (sin cupo definido, incluye 0).
function _cupoInfo(raw) {
  var s = String(raw == null ? '' : raw).trim();
  if (!s) return { tipo: 'vacio', valor: null };
  if (/^n\.?\/?a\.?$/i.test(s) || /no\s+aplica/i.test(s)) return { tipo: 'na', valor: null };
  if (!/\d/.test(s)) return { tipo: 'texto', valor: null, texto: s };
  var t = s.replace(/[^\d.,]/g, '');
  var n;
  if (/^\d+[.,]\d{1,2}$/.test(t)) n = parseFloat(t.replace(',', '.'));  // "1500000.50"
  else n = parseInt(t.replace(/\D/g, ''), 10);                          // "5.000.000"
  if (!isFinite(n) || n <= 0) return { tipo: 'vacio', valor: null };
  return { tipo: 'numero', valor: n };
}

// NIT sin dígito de verificación ni separadores, para emparejar el NIT de un
// pedido con el de su cliente ("900.946.020-2" / "900946020 2" / "9009460202"
// → "900946020"). Mismas reglas que nit_normalizado (SQL) y clientes.js.
function _nitBase(raw) {
  var s = String(raw == null ? '' : raw).trim();
  if (!s) return '';
  var sep = /^(.*)[\s.\-](\d)\s*$/.exec(s);
  var work = (sep ? sep[1] : s).replace(/\D/g, '');
  if (work.length === 10 && /^[89]/.test(work)) return work.slice(0, 9);
  return work;
}

// Valor "abierto" de las líneas de un pedido: lo que aún compromete crédito.
// Excluye líneas Anuladas y Cerradas. Devuelve { valor, entregado } donde
// `entregado` es la parte de `valor` ya despachada (Valor_Unitario × Cant_Entregada).
function _valorAbiertoLineas(lines) {
  var valor = 0, entregado = 0;
  (lines || []).forEach(function(l) {
    var e2 = String(l.Estado_2 || 'Abierto').trim();
    if (e2 === 'Anulado' || e2 === 'Cerrado') return;
    var vu = Number(l.Valor_Unitario) || 0;
    var cant = Number(l.Cantidad) || 0;
    var v = Number(l.Valor_Total) || (vu * cant);
    valor += v;
    entregado += Math.min(v, vu * (Number(l.Cant_Entregada) || 0));
  });
  return { valor: valor, entregado: entregado };
}

// Exposición estimada de un cliente = valor de sus pedidos abiertos a crédito
// (plazo distinto de Contado) en todas las empresas. NO es saldo por cobrar: el
// panel no guarda facturas ni pagos. `ordenes`: [{ nitBase, plazo, valor,
// valorEntregado }] con `valor` = valor abierto (ver _valorAbiertoLineas). Un
// plazo vacío se cuenta como crédito (criterio conservador). Devuelve
// { total, entregado, items }: `entregado` es la parte ya despachada sin cerrar.
function _exposicionCredito(ordenes, nitBase) {
  var items = [];
  var total = 0, entregado = 0;
  if (!nitBase) return { total: 0, entregado: 0, items: items };
  (ordenes || []).forEach(function(o) {
    if (o.nitBase !== nitBase) return;
    if (!(Number(o.valor) > 0)) return;
    if (esContado(o.plazo)) return;
    total += Number(o.valor) || 0;
    entregado += Number(o.valorEntregado) || 0;
    items.push(o);
  });
  return { total: total, entregado: entregado, items: items };
}

// Rango de "precio de facturación" para el ranking de liberación de
// apartados: Público es el más protegido, Mayorista el menos.
// Vacío / desconocido → 1 (neutro, como Dealer).
function _precioRank(precio) {
  var s = String(precio == null ? '' : precio).toLowerCase().trim();
  if (s.indexOf('mayorista') >= 0) return 0;
  if (s.indexOf('dealer') >= 0) return 1;
  if (s.indexOf('bl') >= 0 && s.indexOf('co') >= 0) return 2; // "público" con acento perdido
  if (s.indexOf('publico') >= 0 || s.indexOf('público') >= 0) return 2;
  return 1;
}

// Grupo más protegido en el ranking de liberación (lo ÚLTIMO que se
// suelta): 0 = normal · 1 = línea de pedido bonificada · 2 = muestra.
// Una muestra (bonificado por definición) nunca se libera si hay
// cualquier otro apartado que se pueda soltar; un pedido bonificado va
// justo por encima. `x` puede traer `_esMuestra`/`origen==='muestra'` o
// `Bonificado`/`bonificado` ('Sí').
function _grupoProtegido(x) {
  if (x && (x._esMuestra === true || x.origen === 'muestra')) return 2;
  var b = String((x && (x.Bonificado != null ? x.Bonificado : x.bonificado)) || '')
    .trim().toLowerCase();
  if (b === 'sí' || b === 'si') return 1;
  return 0;
}

// Comparador para ordenar apartados/pedidos que compiten por el mismo
// stock, con los MEJORES CANDIDATOS A LIBERAR primero. Criterios (el
// negocio los fijó así): 0) grupo protegido — muestras y pedidos
// bonificados de últimos (nunca se sueltan si hay otra cosa que soltar);
// 1) plazo — Crédito antes que Contado (Contado protegido); 2) precio —
// Mayorista antes que Dealer antes que Público; 3) Fecha_Compromiso más
// lejana primero (liberar antes); sin fecha → al final. `a`/`b`: objetos
// con { Plazo_Pago, Precio_Facturacion, Fecha_Compromiso, Bonificado, _esMuestra }.
function cmpPrioridadLiberacion(a, b) {
  var ga = _grupoProtegido(a);
  var gb = _grupoProtegido(b);
  if (ga !== gb) return ga - gb;
  var ca = esContado(a && a.Plazo_Pago) ? 1 : 0;
  var cb = esContado(b && b.Plazo_Pago) ? 1 : 0;
  if (ca !== cb) return ca - cb;
  var pa = _precioRank(a && a.Precio_Facturacion);
  var pb = _precioRank(b && b.Precio_Facturacion);
  if (pa !== pb) return pa - pb;
  var fa = String((a && a.Fecha_Compromiso) || '') || '0000-00-00';
  var fb = String((b && b.Fecha_Compromiso) || '') || '0000-00-00';
  if (fa !== fb) return fb < fa ? -1 : 1; // descendente: fecha más lejana primero
  return 0;
}

// ¿Esta OC de traslado sigue "viva" como solicitud de compra pendiente?
// Mismo predicado que js/pedidos.js:_buildSolicitudesMap.
function esSolicitudCompraViva(oc) {
  if (!oc) return false;
  if (String(oc.Tipo || '').toLowerCase() !== 'traslado') return false;
  if (String(oc.Remision || '').trim()) return false;
  var est = String(oc.Estado || '').toLowerCase();
  if (est === 'anulada' || est === 'cerrada') return false;
  return true;
}

function showToast(msg, color, ms) {
  var t = document.getElementById('toast');
  t.textContent = msg; t.style.background = color || '#1a5276';
  t.classList.add('show'); setTimeout(function() { t.classList.remove('show'); }, ms || 3500);
}

var _overlayOpenedAt = 0;
document.addEventListener('animationstart', function(e) {
  if (e.animationName === 'pop') _overlayOpenedAt = Date.now();
});
function isBackdropClick(e) {
  if (Date.now() - _overlayOpenedAt < 400) return false;
  return e.target === e.currentTarget && e.offsetX <= e.currentTarget.clientWidth && e.offsetY <= e.currentTarget.clientHeight;
}

// Escape para interpolar datos en innerHTML: cubre contenido de texto y
// atributos con comillas simples o dobles. Definición canónica única.
function escHtml(s) { return String(s||'').replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;').replace(/'/g,'&#39;'); }

function debounce(fn, ms) {
  var t;
  return function() { clearTimeout(t); t = setTimeout(fn, ms); };
}

// ── Tipo de despacho / de entrega: Ruta | Envío | Comercial ──
// Lo usan la pestaña Despachos de Pedidos (tabla TipoDespacho) y la de Muestras
// (tabla TipoDespachoMuestra). Un despacho sin fila guardada es 'Ruta'.
var DESP_TIPOS = ['Ruta', 'Envío', 'Comercial'];
var DESP_TIPO_DEFAULT = 'Ruta';
var DESP_TIPO_ESTILO = {
  'Ruta':      { bg:'#f7fafc', fg:'#2d3748', bd:'#cbd5e0' },
  'Envío':     { bg:'#ebf5fb', fg:'#1a5276', bd:'#aed6f1' },
  'Comercial': { bg:'#fef5e7', fg:'#9c640c', bd:'#f8c471' }
};

function despTipoCss(tipo) {
  var s = DESP_TIPO_ESTILO[tipo] || DESP_TIPO_ESTILO[DESP_TIPO_DEFAULT];
  return 'background:' + s.bg + ';color:' + s.fg + ';border:1px solid ' + s.bd + ';';
}

// ── Auditoría: "Creado / Última modificación" (columnas creado_por_nombre,
// creado_en, modificado_por_nombre, modificado_en en ClientesUnicos,
// maestro_productos, ListaPrecios, InventarioFisico) ──
function _fmtAudTs(ts) {
  if (!ts) return '—';
  var d = new Date(ts);
  if (isNaN(d)) return String(ts);
  var p = function(n) { return String(n).padStart(2, '0'); };
  return p(d.getDate()) + '/' + p(d.getMonth() + 1) + '/' + d.getFullYear() +
         ' ' + p(d.getHours()) + ':' + p(d.getMinutes());
}

// Para registros agrupados (varias filas = un mismo documento): toma la
// creación más antigua y la modificación más reciente del conjunto.
function _auditoriaAgg(rows) {
  if (!rows || !rows.length) return null;
  var acc = null;
  rows.forEach(function(r) {
    if (!r) return;
    if (!acc) {
      acc = {
        creado_por_nombre: r.creado_por_nombre, creado_en: r.creado_en,
        modificado_por_nombre: r.modificado_por_nombre, modificado_en: r.modificado_en
      };
      return;
    }
    if (r.creado_en && (!acc.creado_en || r.creado_en < acc.creado_en)) {
      acc.creado_en = r.creado_en; acc.creado_por_nombre = r.creado_por_nombre;
    }
    if (r.modificado_en && (!acc.modificado_en || r.modificado_en > acc.modificado_en)) {
      acc.modificado_en = r.modificado_en; acc.modificado_por_nombre = r.modificado_por_nombre;
    }
  });
  return acc;
}

// compact=true -> una línea gris tenue (tarjetas/sedes); compact=false ->
// bloque con borde superior (pie de un modal de detalle/edición).
// `r` puede ser un registro o un array de registros (se agrega).
function _auditoriaHtml(r, compact) {
  if (Array.isArray(r)) r = _auditoriaAgg(r);
  var crNom = (r && r.creado_por_nombre) ? escHtml(r.creado_por_nombre) : '—';
  var crEn = _fmtAudTs(r && r.creado_en);
  var moNom = (r && r.modificado_por_nombre) ? escHtml(r.modificado_por_nombre) : '';
  var moEn = (r && r.modificado_en) ? _fmtAudTs(r.modificado_en) : '';

  if (compact) {
    return '<div style="margin-top:8px;padding-top:6px;border-top:1px dashed #edf2f7;font-size:0.72rem;color:#a0aec0">' +
      'Creado ' + crEn + ' por ' + crNom +
      (moNom ? ' &nbsp;·&nbsp; Modif. ' + moEn + ' por ' + moNom : '') +
      '</div>';
  }
  var modTxt = moNom ? (moNom + ' · ' + moEn) : '<span style="color:#a0aec0">Sin modificaciones</span>';
  return '<div style="border-top:1px solid #e2e8f0;margin-top:16px;padding-top:12px;display:flex;gap:28px;flex-wrap:wrap;font-size:0.8rem;color:#4a5568">' +
    '<div><div style="font-size:0.7rem;text-transform:uppercase;color:#a0aec0;font-weight:700;margin-bottom:2px">Creado</div>' + crNom + ' · ' + crEn + '</div>' +
    '<div><div style="font-size:0.7rem;text-transform:uppercase;color:#a0aec0;font-weight:700;margin-bottom:2px">Última modificación</div>' + modTxt + '</div>' +
    '</div>';
}

function initAutocomplete(input, opts) {
  var dd = document.createElement('div');
  dd.className = 'ac-dropdown';
  dd.style.display = 'none';
  document.body.appendChild(dd);
  var selIdx = -1, items = [];

  function pos() {
    var r = input.getBoundingClientRect();
    dd.style.top = r.bottom + 'px';
    dd.style.left = r.left + 'px';
    dd.style.width = Math.max(r.width, 320) + 'px';
  }

  function show() {
    var val = input.value.toLowerCase().trim();
    if (val.length < (opts.minChars != null ? opts.minChars : 2)) { dd.style.display = 'none'; return; }
    var all = typeof opts.items === 'function' ? opts.items() : opts.items;
    items = all.filter(function(it) { return opts.match(it, val); }).slice(0, 10);
    if (!items.length) { dd.style.display = 'none'; return; }
    selIdx = -1;
    dd.innerHTML = items.map(function(it) { return '<div class="ac-item">' + opts.display(it) + '</div>'; }).join('');
    [].slice.call(dd.children).forEach(function(el, i) {
      el.addEventListener('mousedown', function(e) { e.preventDefault(); pick(i); });
    });
    pos();
    dd.style.display = 'block';
  }

  function pick(i) { if (items[i]) { opts.onSelect(items[i]); dd.style.display = 'none'; selIdx = -1; } }

  function hl() {
    [].slice.call(dd.children).forEach(function(el, j) { el.className = 'ac-item' + (j === selIdx ? ' active' : ''); });
    if (selIdx >= 0 && dd.children[selIdx]) dd.children[selIdx].scrollIntoView({ block: 'nearest' });
  }

  input.addEventListener('input', show);
  input.addEventListener('focus', function() { if (input.value.trim().length >= (opts.minChars != null ? opts.minChars : 2)) show(); });
  input.addEventListener('blur', function() { setTimeout(function() { dd.style.display = 'none'; }, 150); });
  input.addEventListener('keydown', function(e) {
    if (dd.style.display === 'none' || !items.length) return;
    if (e.key === 'ArrowDown') { e.preventDefault(); selIdx = Math.min(selIdx + 1, items.length - 1); hl(); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); selIdx = Math.max(selIdx - 1, 0); hl(); }
    else if (e.key === 'Enter' && selIdx >= 0) { e.preventDefault(); pick(selIdx); }
    else if (e.key === 'Escape') { dd.style.display = 'none'; }
  });

  return { destroy: function() { if (dd.parentElement) dd.parentElement.removeChild(dd); } };
}

function setSyncStatus(state, msg) {
  var el = document.getElementById('sync-status');
  var ico = document.getElementById('sync-icon');
  var msgEl = document.getElementById('sync-msg');
  if (!el) return;
  el.className = state === 'ok' ? '' : state === 'syncing' ? 'syncing' : 'error';
  ico.textContent = state === 'ok' ? '☁️' : state === 'syncing' ? '🔄' : '⚠️';
  msgEl.textContent = msg;
}

// ══════════════════════════════════════════════════════════════
// Notificaciones: badges de nuevas solicitudes por módulo
// ══════════════════════════════════════════════════════════════

var NEW_COUNTS_CONFIG = [
  { key: 'pedidos',      href: 'pedidos.html',      tables: ['Pedidos'] },
  { key: 'devoluciones', href: 'devoluciones.html', tables: ['Devoluciones', 'CambiosMercancia'] },
  { key: 'muestras',     href: 'muestras.html',     tables: ['SolicitudMuestras'] }
];

var _newCountsPromise = null;

function getNewCountsPerModule() {
  if (_newCountsPromise) return _newCountsPromise;
  _newCountsPromise = (async function() {
    await _authReady;
    var user = (typeof AUTH !== 'undefined' && AUTH.getUser) ? AUTH.getUser() : null;
    if (!user) return {};
    var prefix = 'lastSeenId_' + user.id + '_';
    var out = {};
    await Promise.all(NEW_COUNTS_CONFIG.map(async function(m) {
      var maxIds = {};
      var totalNew = 0;
      await Promise.all(m.tables.map(async function(t) {
        var maxRes = await _sb.from(t).select('id').order('id', { ascending: false }).limit(1);
        var maxId = (maxRes.data && maxRes.data[0]) ? maxRes.data[0].id : 0;
        maxIds[t] = maxId;
        var seenKey = prefix + t;
        var raw = localStorage.getItem(seenKey);
        if (raw === null) { localStorage.setItem(seenKey, String(maxId)); return; }
        var lastSeen = parseInt(raw, 10);
        if (isNaN(lastSeen) || maxId <= lastSeen) return;
        var cntRes = await _sb.from(t).select('id', { count: 'exact', head: true }).gt('id', lastSeen);
        totalNew += (cntRes.count || 0);
      }));
      out[m.key] = { maxIds: maxIds, newCount: totalNew, prefix: prefix, tables: m.tables };
    }));
    return out;
  })();
  return _newCountsPromise;
}

function markModuleSeen(moduleKey) {
  return getNewCountsPerModule().then(function(counts) {
    var m = counts[moduleKey];
    if (!m) return;
    Object.keys(m.maxIds).forEach(function(t) {
      localStorage.setItem(m.prefix + t, String(m.maxIds[t]));
    });
  });
}

// ── Dropdown de notificaciones (lista de nuevos ítems) ──

var _newItemsCache = {};
var _openNotifDD = null;

var _MODULE_META = {
  pedidos:      { label: 'Pedidos',              href: 'pedidos.html' },
  devoluciones: { label: 'Devoluciones y Cambios', href: 'devoluciones.html' },
  muestras:     { label: 'Solicitud de Muestras', href: 'muestras.html' }
};

function _colsForNotifTable(t) {
  if (t === 'Pedidos')           return 'id,Consecutivo,Cliente,Nombre_Empresa,Fecha_Pedido';
  if (t === 'Devoluciones')      return 'id,Consecutivo,Cliente,Empresa,Fecha,Motivo';
  if (t === 'CambiosMercancia')  return 'id,Consecutivo,Cliente,Empresa,Fecha_Solicitud';
  if (t === 'SolicitudMuestras') return 'id,Consecutivo,Empresa,Fecha_Solicitud,Responsable,Solicitante,Municipio';
  return 'id';
}

function _rowToNotifItem(t, r) {
  var sigla = (typeof getSigla === 'function') ? getSigla(r.Empresa || r.Nombre_Empresa) : (r.Empresa || r.Nombre_Empresa || '');
  var consec = r.Consecutivo || ('#' + r.id);
  if (t === 'Pedidos') return {
    id: r.id, prefix: '',
    title: consec + ' · ' + (r.Cliente || '—'),
    sub: sigla,
    date: (r.Fecha_Pedido || '').slice(0, 10)
  };
  if (t === 'Devoluciones') return {
    id: r.id, prefix: '[DEV] ',
    title: '[DEV] ' + consec + ' · ' + (r.Cliente || '—'),
    sub: sigla + (r.Motivo ? ' · ' + r.Motivo : ''),
    date: (r.Fecha || '').slice(0, 10)
  };
  if (t === 'CambiosMercancia') return {
    id: r.id, prefix: '[CAM] ',
    title: '[CAM] ' + consec + ' · ' + (r.Cliente || '—'),
    sub: sigla,
    date: (r.Fecha_Solicitud || '').slice(0, 10)
  };
  if (t === 'SolicitudMuestras') return {
    id: r.id, prefix: '',
    title: consec + ' · ' + (r.Responsable || r.Solicitante || '—'),
    sub: sigla + (r.Municipio ? ' · ' + r.Municipio : ''),
    date: (r.Fecha_Solicitud || '').slice(0, 10)
  };
  return { id: r.id, prefix: '', title: '#' + r.id, sub: '', date: '' };
}

async function _fetchNewItems(moduleKey, info) {
  if (_newItemsCache[moduleKey]) return _newItemsCache[moduleKey];
  var all = [];
  await Promise.all(info.tables.map(async function(t) {
    var raw = localStorage.getItem(info.prefix + t);
    var maxIdSnapshot = info.maxIds[t] || 0;
    var lastSeen = parseInt(raw, 10);
    if (isNaN(lastSeen)) lastSeen = maxIdSnapshot;
    var res = await _sb.from(t).select(_colsForNotifTable(t))
      .gt('id', lastSeen).order('id', { ascending: false }).limit(30);
    (res.data || []).forEach(function(r) { all.push({ table: t, row: r }); });
  }));
  var groups = {};
  var order = [];
  all.forEach(function(x) {
    var consec = x.row.Consecutivo || ('#' + x.row.id);
    var k = x.table + '|' + consec;
    if (!groups[k]) {
      groups[k] = _rowToNotifItem(x.table, x.row);
      groups[k]._maxId = x.row.id;
      groups[k]._lineas = 0;
      order.push(k);
    }
    groups[k]._lineas += 1;
    if (x.row.id > groups[k]._maxId) groups[k]._maxId = x.row.id;
  });
  var arr = order.map(function(k) { return groups[k]; })
    .sort(function(a, b) { return b._maxId - a._maxId; })
    .slice(0, 10);
  arr.forEach(function(g) {
    if (g._lineas > 1) g.sub = (g.sub ? g.sub + ' · ' : '') + g._lineas + ' líneas';
  });
  _newItemsCache[moduleKey] = arr;
  return arr;
}

function _closeNotifDropdown() {
  if (_openNotifDD) {
    _openNotifDD.remove();
    _openNotifDD = null;
  }
}

function _openNotifDropdown(anchorEl, moduleKey, info) {
  _closeNotifDropdown();
  var dd = document.createElement('div');
  dd.className = 'notif-dd';
  dd.innerHTML = '<div class="notif-dd-loading">Cargando…</div>';
  document.body.appendChild(dd);
  var meta = _MODULE_META[moduleKey] || { label: moduleKey, href: '#' };
  var rect = anchorEl.getBoundingClientRect();
  var top = rect.bottom + window.scrollY + 6;
  var left = Math.max(8, Math.min(window.innerWidth - 340, rect.left + window.scrollX - 20));
  dd.style.top = top + 'px';
  dd.style.left = left + 'px';
  dd._anchor = anchorEl;
  _openNotifDD = dd;

  _fetchNewItems(moduleKey, info).then(function(items) {
    if (_openNotifDD !== dd) return;
    if (!items.length) {
      dd.innerHTML = '<div class="notif-dd-empty">Sin novedades para mostrar.</div>';
      return;
    }
    var html = '<div class="notif-dd-header">🔔 Nuevas de ' + escHtml(meta.label) +
      ' (' + info.newCount + ')</div>';
    html += '<ul class="notif-dd-list">';
    items.forEach(function(it) {
      html += '<li><a href="' + meta.href + '" data-mkey="' + moduleKey + '">' +
        '<div class="notif-dd-title">' + escHtml(it.title) + '</div>' +
        (it.sub ? '<div class="notif-dd-sub">' + escHtml(it.sub) + '</div>' : '') +
        (it.date ? '<div class="notif-dd-date">📅 ' + escHtml(it.date) + '</div>' : '') +
        '</a></li>';
    });
    html += '</ul>';
    html += '<a class="notif-dd-footer" href="' + meta.href + '" data-mkey="' + moduleKey + '">Ver todas →</a>';
    dd.innerHTML = html;
    dd.querySelectorAll('a[data-mkey]').forEach(function(a) {
      a.addEventListener('click', function() { markModuleSeen(moduleKey); });
    });
  }).catch(function() {
    if (_openNotifDD !== dd) return;
    dd.innerHTML = '<div class="notif-dd-empty">Error cargando.</div>';
  });
}

function _bindBadgeDropdown(badgeEl, moduleKey, info) {
  badgeEl.style.cursor = 'pointer';
  badgeEl.addEventListener('click', function(e) {
    e.preventDefault();
    e.stopPropagation();
    if (_openNotifDD && _openNotifDD._anchor === badgeEl) {
      _closeNotifDropdown();
      return;
    }
    _openNotifDropdown(badgeEl, moduleKey, info);
  });
}

document.addEventListener('click', function(e) {
  if (!_openNotifDD) return;
  if (_openNotifDD.contains(e.target)) return;
  var t = e.target;
  if (t && t.classList && (t.classList.contains('nav-badge') || t.classList.contains('card-badge'))) return;
  _closeNotifDropdown();
});
window.addEventListener('resize', _closeNotifDropdown);
window.addEventListener('scroll', _closeNotifDropdown, true);

// Auto-run: pintar badges en el navbar de la página actual
(async function paintNavBadges() {
  try {
    await _authReady;
    var counts = await getNewCountsPerModule();
    NEW_COUNTS_CONFIG.forEach(function(m) {
      var link = document.querySelector('.navbar a[href="' + m.href + '"]');
      if (!link) return;
      if (link.classList.contains('active')) {
        markModuleSeen(m.key);
        return;
      }
      var info = counts[m.key];
      if (!info || info.newCount <= 0) return;
      var badge = document.createElement('span');
      badge.className = 'nav-badge';
      badge.textContent = info.newCount > 99 ? '99+' : String(info.newCount);
      badge.title = 'Ver ' + info.newCount + ' nueva(s)';
      link.appendChild(badge);
      _bindBadgeDropdown(badge, m.key, info);
    });
  } catch (e) { /* silencioso */ }
})();

// ── Nav-dropdown toggle (menús Mercadeo y Admin) ──
// Con más de un desplegable en el navbar, abrir uno cierra el otro.
(function() {
  document.querySelectorAll('.nav-dropdown').forEach(function(dd) {
    var toggle = dd.querySelector('.nav-dropdown-toggle');
    if (!toggle) return;
    toggle.addEventListener('click', function(e) {
      e.stopPropagation();
      var abrir = !dd.classList.contains('open');
      document.querySelectorAll('.nav-dropdown.open').forEach(function(o) { o.classList.remove('open'); });
      if (abrir) dd.classList.add('open');
    });
  });
  document.addEventListener('click', function() {
    document.querySelectorAll('.nav-dropdown.open').forEach(function(dd) {
      dd.classList.remove('open');
    });
  });
})();
