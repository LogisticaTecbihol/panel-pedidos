// ── Resolución de comercial (valor del campo → uuid) contra el directorio ──
// Se llama antes de cada agregar/editar Pedido para poblar comercial_id, que es
// el campo que usa la RLS.
//
// El campo Pedidos.Comercial guarda el CÓDIGO del comercial (formato tipo
// "PDC-C08"), no el nombre. Por eso matcheamos primero por comercial_codigo;
// si no hay match, caemos por nombre para retrocompatibilidad con datos
// anteriores donde el usuario no tiene código asignado.
async function _resolveComercialId(valor) {
  var v = String(valor || '').trim();
  if (!v) return null;
  var vLow = v.toLowerCase();
  if (typeof AUTH !== 'undefined' && AUTH.isComercial && AUTH.isComercial()) {
    var u = AUTH.getUser();
    return u ? u.id : null;
  }
  if (typeof NOTIF === 'undefined' || !NOTIF.getDirectorio) return null;
  try {
    var dir = await NOTIF.getDirectorio();
    var activos = (dir || []).filter(function(x) { return x.activo; });
    // 1) Match por códigos de comercial por empresa (codigos_comercial jsonb array).
    var byCod = activos.filter(function(x) {
      var codes = x.codigos_comercial || [];
      for (var j = 0; j < codes.length; j++) {
        if (String(codes[j].codigo || '').trim().toLowerCase() === vLow) return true;
      }
      return String(x.comercial_codigo || '').trim().toLowerCase() === vLow;
    })[0];
    if (byCod) return byCod.id;
    // 2) Fallback: match por nombre.
    var byName = activos.filter(function(x) {
      return String(x.nombre || '').trim().toLowerCase() === vLow;
    })[0];
    return byName ? byName.id : null;
  } catch (e) { return null; }
}

// ── Sorting ──
var sortLevels = [];

// Nuevo pedido: ¿el usuario tocó manualmente la fecha de compromiso?
var _nvCompromisoTocado = false;

// Días hábiles (lun-vie) transcurridos desde Fecha_Pedido hasta hoy.
// null si no hay fecha válida.
function _diasDesdePedido(f) {
  if (!f) return null;
  var s = String(f).slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return null;
  var p = s.split('-');
  var start = new Date(+p[0], +p[1] - 1, +p[2]);
  var n = new Date();
  var end = new Date(n.getFullYear(), n.getMonth(), n.getDate());
  var count = 0;
  var cur = new Date(start.getTime());
  cur.setDate(cur.getDate() + 1);
  while (cur <= end) {
    var dow = cur.getDay();
    if (dow !== 0 && dow !== 6) count++;
    cur.setDate(cur.getDate() + 1);
  }
  return count;
}

// True si el pedido debe mostrar el indicador de días (activo, no cerrado y no anulado).
function _mostrarDias(c) {
  var est = c._cStatus !== undefined ? c._cStatus : derivedStatus(getLinesFor(c));
  var est2 = c._cEstado2 !== undefined ? c._cEstado2 : derivedEstado2(getLinesFor(c));
  return (est === 'Recibido' || est === 'Alistado' || est === 'Parcial')
      && est2 !== 'Cerrado' && est2 !== 'Anulado';
}

var SORT_COLS = [
  { id:'empresa',     label:'Empresa',      fn: function(c) { return getSigla(c.Nombre_Empresa); } },
  { id:'consecutivo', label:'Consecutivo',  fn: function(c) { return Number(c.Consecutivo)||0; } },
  { id:'cliente',     label:'Cliente',      fn: function(c) { return (c.Cliente||'').toLowerCase(); } },
  { id:'fecha',       label:'Fecha Pedido', fn: function(c) { return +new Date(c.Fecha_Pedido||0); } },
  { id:'compromiso',  label:'Compromiso',  fn: function(c) {
      // Sin compromiso → al fondo en asc (los más urgentes primero).
      return c.Fecha_Compromiso ? +new Date(c.Fecha_Compromiso) : 8.64e15;
    }
  },
  { id:'dias',        label:'Días Háb.',         fn: function(c) {
      // Al ordenar, filas sin indicador van al fondo (valor -1).
      if (!_mostrarDias(c)) return -1;
      var d = _diasDesdePedido(c.Fecha_Pedido);
      return d == null ? -1 : d;
    }
  },
  { id:'comercial',   label:'Comercial',    fn: function(c) { return (c.Comercial||'').toLowerCase(); } },
  { id:'municipio',   label:'Municipio',    fn: function(c) { return (c.Municipio||'').toLowerCase(); } },
  { id:'total',       label:'Total Orden',  fn: function(c) { return Number(c.Total_Orden)||0; } },
  { id:'productos',   label:'Productos',    fn: function(c) { return c._cLines || 0; } },
  { id:'avance',      label:'Avance',       fn: function(c) { return c._cPct || 0; } },
  { id:'estado',      label:'Estado',       fn: function(c) { return c._cStatus || 'Recibido'; } },
  { id:'estado2',     label:'Estado 2',     fn: function(c) { return c._cEstado2 || 'Abierto'; } },
];

function toggleSort(id, e) {
  var shift = e && e.shiftKey;
  var idx = sortLevels.findIndex(function(l) { return l.id === id; });
  if (shift) { if (idx >= 0) sortLevels.splice(idx, 1); }
  else if (idx >= 0) { if (sortLevels[idx].dir === 'asc') sortLevels[idx].dir = 'desc'; else sortLevels.splice(idx, 1); }
  else { sortLevels.push({ id: id, dir: 'asc' }); }
  renderTable();
}

function clearSort() { sortLevels = []; renderTable(); }

function applySort(rows) {
  if (!sortLevels.length) return rows;
  return [].concat(rows).sort(function(a, b) {
    for (var si = 0; si < sortLevels.length; si++) {
      var lvl = sortLevels[si];
      var col = null;
      for (var ci = 0; ci < SORT_COLS.length; ci++) { if (SORT_COLS[ci].id === lvl.id) { col = SORT_COLS[ci]; break; } }
      if (!col) continue;
      var va = col.fn(a), vb = col.fn(b);
      var cmp = typeof va === 'string' ? va.localeCompare(vb, 'es') : va - vb;
      if (cmp !== 0) return lvl.dir === 'asc' ? cmp : -cmp;
    }
    return 0;
  });
}

function renderHeader() {
  var cols = [
    { label:'#', id:null }, { label:'Empresa', id:'empresa' }, { label:'Consecutivo', id:'consecutivo' },
    { label:'Cliente', id:'cliente' }, { label:'Fecha Pedido', id:'fecha' }, { label:'Compromiso', id:'compromiso' }, { label:'Días Háb.', id:'dias' }, { label:'Comercial', id:'comercial' },
    { label:'Municipio', id:'municipio' },
    { label:'Total Orden', id:'total' }, { label:'Productos', id:'productos' }, { label:'Avance', id:'avance' },
    { label:'Estado', id:'estado' }, { label:'Estado 2', id:'estado2' }, { label:'Acción', id:null },
  ];
  document.getElementById('t-head').innerHTML = cols.map(function(col) {
    if (!col.id) return '<th>' + col.label + '</th>';
    var lvlIdx = sortLevels.findIndex(function(l) { return l.id === col.id; });
    var active = lvlIdx >= 0;
    var lvl = active ? sortLevels[lvlIdx] : null;
    var dirCls = active ? (lvl.dir === 'asc' ? 'sort-asc' : 'sort-desc') : '';
    var badge = sortLevels.length > 1 && active ? '<span class="sort-badge">' + (lvlIdx+1) + '</span>' : '';
    return '<th class="sortable ' + dirCls + '" onclick="toggleSort(\'' + col.id + '\',event)">' + col.label + badge + '<span class="sort-icon"></span></th>';
  }).join('');
  var btn = document.getElementById('btn-clear-sort');
  if (btn) btn.style.display = sortLevels.length ? 'inline-block' : 'none';
}

// ── Siglas ──
var SIGLAS = {
  'PARCELAR DE COLOMBIA SAS': 'PARCELAR',
  'GREEN AGROSOLUCIONES DE COLOMBIA SAS': 'GREEN',
  'SOLUCIONES INTEGRALES RESO SAS': 'RESO',
  'INSUMOS AGROPECUARIOS SOSTENIBLES SAS': 'IASO',
  'INSUMOS AGROPECUARIOS DE LA SABANA SAS': 'IAS',
  'INSUMOS AGROPECUARIOS DE LA SABANA SAS ': 'IAS',
};
function getSigla(n) { return SIGLAS[(n||'').trim()] || n || '—'; }
var SIGLA_CLASSES = ['PARCELAR','GREEN','RESO','IASO','IAS'];
function getSiglaClass(n) { var s = getSigla(n); return SIGLA_CLASSES.indexOf(s) >= 0 ? 'sigla-'+s : 'sigla-DEFAULT'; }

// ── Lista de precios IAS (fuente: lista_precios_ias_19082026.xlsx) ──
// [producto, precio_dealer, precio_mayorista, precio_publico]
var _PRECIOS_IAS_RAW = [
  ['AJO AJI ORTIGA X 250 ML',12500,9250,15006],
  ['AJO AJI ORTIGA X GALON',164084,121545,196980],
  ['AJO AJI ORTIGA X LITRO',43251,32038,51922],
  ['AJO AJI ORTIGA X BIDON 20 LITROS',779615,577500,935912],
  ['COOL PLANT X 25 KILOS',621622,460000,746244],
  ['COOL PLANT X KILO',27027,20000,32445],
  ['GREEN FUNGY-BAC X 250 ML',14527,10750,0],
  ['GREEN FUNGY-BAC X GALON',184613,136752,221624],
  ['GREEN FUNGY-BAC X 500 ML',26351,19500,0],
  ['GREEN FUNGY-BAC X LITRO',47252,35002,56725],
  ['GREEN FUNGY-BAC X BIDON 20 LITROS',882889,654000,1059891],
  ['ACTIV CEL X BIDON 20 LITROS',830068,614250,996480],
  ['ACTIV CEL X GALON',175405,129800,210571],
  ['ACTIV CEL X LITRO',54054,40000,64891],
  ['ACTIV CEL X 250 ML',13378,9900,16060],
  ['NUTRI ROOTS X 250 ML',17432,12900,20927],
  ['NUTRI ROOTS X BIDON 20 LITROS',989189,732000,1187502],
  ['NUTRI ROOTS X GALON',203243,150400,243989],
  ['NUTRI ROOTS X LITRO',53514,39600,64242],
  ['ACTIV K 50 X LITRO',57230,42350,68703],
  ['ACTIV K 50 X 250 ML',18378,13600,22063],
  ['ACTIV K 50 X GALON',218108,161400,261834],
  ['ACTIV K 50 X BIDON 20 LITROS',1063514,787000,1276727],
  ['AR-SIL-TRU X LITRO',74324,55000,89225],
  ['AR-SIL-TRU X GALON',286486,212000,343921],
  ['NITRATO DE ZINC X BIDON 20 LITROS',635135,470000,762467],
  ['NITRATO DE ZINC X GALON',127027,94000,0],
  ['NITRATO DE ZINC X LITRO',33784,25000,40557],
  ['UREA FOSFATO X KILO',7432,5500,8922],
  ['CREOLINA X 20 LITROS',482365,356950,579069],
  ['CREOLINA X 250 ML',10405,7700,12491],
  ['CREOLINA X 500 ML',19176,14190,23020],
  ['CREOLINA X GALON',103311,76450,124023],
  ['CREOLINA X LITRO',29730,22000,35690],
  ['DEKATIN X LITRO',70270,52000,84358],
  ['DEKATIN X GALON',267568,198000,321210],
  ['DEKATIN X BIDON 20 LITROS',1324324,980000,1589825],
  ['HUMI 61 X KILO',12162,9000,14600],
  ['HUMI 61 X 25 KILOS',279730,207000,335810],
  ['VASTAGO 9-13-28 PRODUCCION X 25 KILOS',12582,9311,15105],
  ['VASTAGO 9-13-28 PRODUCCION X KILO',290236,214774,348422],
  ['AGROHUMICOL X BIDON 20 LITROS',175676,130000,210895],
  ['AGROHUMICOL X GALON',43243,32000,51913],
  ['AGROHUMICOL X LITRO',12162,9000,14600],
  ['URSUDOL X BLT 25 KILOS',159179,117793,191092],
  ['URSUDOL X KILOS',7340,5432,8812],
  ['20-20-20 DESARROLLO X KILO',12116,8966,14545],
  ['20-20-20 DESARROLLO X 25 KILOS',278576,206146,334425],
  ['25-4-24 PRODUCCION X KILO',11299,8361,13564]
];

// ── Lista de precios GREEN (fuente: lista_precios_iaso_11082026.xlsx) ──
// [producto, precio_dealer, precio_mayorista]
var _PRECIOS_GREEN_RAW = [
  ['GREEN 40F  X 60 LTS',8059399,5970000],
  ['GREEN 40F X BIDON 20 LITROS',2697500,1998100],
  ['GREEN 40F X 250 ML',38800,28800],
  ['GREEN 40F X 500 ML',73500,55000],
  ['GREEN 40F X GALON',545000,403700],
  ['GREEN 40F X LITRO',138950,102900],
  ['GREEN 40F X CANECA 200 LITROS',0,18600000],
  ['GROW GREEN SP X BIDON 20 LITROS',0,1998100],
  ['GROW GREEN SP X GALON',0,403700],
  ['GROW GREEN SP X LITRO',0,102900],
  ['GROW-GREEN SP X 250 ML',0,28800],
  ['GROW-GREEN SP X 500 ML',0,55000],
  ['GROW-GREEN SP X CANECA 200 LITROS',0,18600000],
  ['GROW-GREEN SP  X 60 LTS',0,5970000],
  ['AKAR GREEN X 250 ML',40900,30400],
  ['AKAR GREEN X 500 ML',79200,58800],
  ['AKAR GREEN X BIDON 20 LITROS',2688550,2129000],
  ['AKAR GREEN X GALON',543100,429800],
  ['AKAR GREEN X LITRO',147800,109450],
  ['GREEN CU-ILL X BIDON 20 LITROS',467800,346500],
  ['GREEN CU-ILL X GALON',95150,70500],
  ['GREEN CU-ILL X LITRO',24300,18000],
  ['GREEN CU-ILL X 60 LITROS',1376983,1020000],
  ['GREEN CA-L X CANECA 10 LITROS',308000,229500],
  ['GREEN CA-L X CANECA 20 LITROS',614000,454800],
  ['GREEN CA-L X GALON',128200,95000],
  ['GREEN CA-L X LITRO',34800,25750],
  ['GREEN CA-L  X 60 LITROS',1808977,1340000],
  ['GREEN CORRECTOR X 250 ML',8600,7150],
  ['GREEN CORRECTOR X GALON',121550,101200],
  ['GREEN CORRECTOR X LITRO',33000,27500],
  ['GREEN CORRECTOR X BIDON 20 LITROS',573550,498000],
  ['GREEN CORRECTOR  X 60 LITROS',1997975,1480000],
  ['PEGASSO TOP X BIDON 20 LITROS',354000,295000],
  ['PEGASSO TOP X 250 ML',0,5150],
  ['PEGASSO TOP X GALON',71500,59500],
  ['PEGASSO TOP X LITRO',18600,15500],
  ['PEGASSO TOP X 60 LITROS',1174485,870000],
  ['GREEN AMINO X 500 ML',0,19500],
  ['GREEN AMINO X BIDON 20 LITROS',843700,614250],
  ['GREEN AMINO X GALON',176700,129800],
  ['GREEN AMINO X LITRO',44800,34400],
  ['GREEN AMINO X 250 ML',12900,9900],
  ['GREEN AMINO X 60 LITROS',2456969,1820000],
  ['GREEN FOS X 500 ML',27700,21300],
  ['GREEN FOS X GALON',195550,150400],
  ['GREEN FOS X LITRO',51500,39600],
  ['GREEN FOS X 250 ML',16800,12900],
  ['GREEN FOS X BIDON 20 LITROS',951600,732000],
  ['GREEN FOS X 60 LITROS',2942963,2180000],
  ['GREEN K X 250 ML',17700,13600],
  ['GREEN K X 500 ML',33300,25600],
  ['GREEN K X BIDON 20 LITROS',1023000,787000],
  ['GREEN K X GALON',209800,161400],
  ['GREEN K X LITRO',55000,42350],
  ['GREEN K X 60 LITROS',3158961,2340000],
  ['NEMOCAP X 500 ML',52000,38450],
  ['NEMOCAP X BIDON 20 LITROS',1914300,1418000],
  ['NEMOCAP X BIDON 60 LITROS',5710429,4230000],
  ['NEMOCAP X GALON',388500,287600],
  ['NEMOCAP X LITRO',99800,73900],
  ['JABOTAN EXPORTACION X BIDON 20 LITROS',677800,502000],
  ['JABOTAN EXPORTACION X BIDON 60 LITROS',2011475,1490000],
  ['JABOTAN EXPORTACION X GALON',142000,105200],
  ['JABOTAN EXPORTACION X LITRO',39200,29050],
  ['GREEN YODO  X BIDON 20 LITROS',739800,548000],
  ['GREEN YODO X 250 ML',14300,10600],
  ['GREEN YODO X 500 ML',25000,0],
  ['GREEN YODO X GALON',153400,113600],
  ['GREEN YODO X LITRO',41000,30400],
  ['GREEN YODO X BIDON 60 LITROS',2200472,1630000],
  ['GREEN VAX X 500 ML',50700,39000],
  ['GREEN VAX X LITRO',91000,70000],
  ['GREEN VAX X GALON',344500,265000],
  ['GREEN VAX  X BIDON 20 LITROS',1755000,1300000],
  ['GREEN VAX X BIDON 60 LITROS',5224435,3870000],
  ['GREEN MOLUS-KILL X 250 ML',37400,27700],
  ['GREEN MOLUS-KILL X 500 ML',72400,53600],
  ['GREEN MOLUS-KILL X BIDON 20 LITROS',1959000,1451000],
  ['GREEN MOLUS-KILL X GALON',416800,308700],
  ['GREEN MOLUS-KILL X LITRO',110400,81800],
  ['GREEN MOLUS-KILL X BIDON 60 LITROS',6108674,4525000],
  ['JABOLAN EXPORTACION X BIDON 20 LT',507000,375600],
  ['JABOLAN EXPORTACION X GALON',106800,79200],
  ['JABOLAN EXPORTACION X LITRO',29400,21800],
  ['JABOLAN EXPORTACION X BIDON 60 LITROS',1484981,1100000],
  ['CREOLINA X 20 LITROS',364000,364000],
  ['CREOLINA X 250 ML',7800,7800],
  ['CREOLINA X 500 ML',14300,14300],
  ['CREOLINA X GALON',78000,78000],
  ['CREOLINA X LITRO',21500,21500],
  ['BORCAMAG X BIDON 20 LITROS',608400,468000],
  ['BORCAMAG X GALON',126880,97600],
  ['BORCAMAG X LITRO',34320,26400],
  ['BORCAMAG X 250 ML',12480,9600],
  ['BORCAMAG X 500 ML',19110,14700],
  ['NUTRI ROOTS X BIDON 20 LITROS',0,590000],
  ['NUTRI ROOTS X LITRO',0,29500],
  ['AGROHUMICOL X BIDON 20 LITROS',175700,130000],
  ['AGROHUMICOL X GALON',43300,32000],
  ['AGROHUMICOL X LITRO',12200,9000],
  ['GROW GREEN X 250 ML',38800,38800],
  ['GROW GREEN X 500 ML',73500,73500],
  ['GROW GREEN X BIDON 20 LITROS',2697500,2697500],
  ['GROW GREEN X GALON',545000,545000],
  ['GROW GREEN X LITRO',138950,138950],
  ['GREEN FUNGY-BAC X LITRO',47250,35000],
  ['GREEN DEFENSER-TECH X 250 ML',55393,41032],
  ['GREEN DEFENSER-TECH X LITRO',205376,152130]
];

// ── Lista de precios RESO (fuente: lista_precios_iaso_11082026.xlsx) ──
// [producto, precio_dealer, precio_mayorista, precio_publico]
var _PRECIOS_RESO_RAW = [
  ['ARACK GREEN X 20 LITROS',2874150,2129000,3161565],
  ['ARACK GREEN X 250 ML',45405,30362,49946],
  ['ARACK GREEN X 500 ML',78300,58000,86130],
  ['ARACK GREEN X GALON',580230,429800,638253],
  ['ARACK GREEN X LITRO',147758,109450,162534],
  ['BA-BOR-ZINC X 250 ML',37391,27697,41130],
  ['BA-BOR-ZINC X 500 ML',58832,43579,64715],
  ['BA-BOR-ZINC X BIDON 20 LITROS',2047592,1516735,2252351],
  ['BA-BOR-ZINC X GALON',416641,308623,458305],
  ['BA-BOR-ZINC X LITRO',110392,81772,121431],
  ['CALIMAN X BIDON 20 LITROS',567000,420000,623700],
  ['CALIMAN X CANECA 10 LITROS',291141,215660,320255],
  ['CALIMAN X GALON',128196,94960,141015],
  ['CALIMAN X LITRO',34721,25719,38193],
  ['GEON3 X 250 ML',27540,20400,30294],
  ['GEON3 X 500 ML',0,39950,0],
  ['GEON3 X BIDON 20 LITROS',1914300,1418000,2105730],
  ['GEON3 X GALON',388260,287600,427086],
  ['GEON3 X LITRO',99765,73900,109742],
  ['GROW GREEN SP X BIDON 20 LITROS',3204927,2374020,3525420],
  ['GROW GREEN SP X GALON',640985,474804,705084],
  ['GROW GREEN SP X LITRO',166656,123449,183322],
  ['GROW GREEN SP X 250 ML',0,31599,0],
  ['GROW GREEN 50DBF X 250 ML',38780,28726,42658],
  ['GROW GREEN 50DBF X 500 ML',74856,55449,82342],
  ['GROW GREEN 50DBF X BIDON 20 LITROS',2697435,1998100,2967179],
  ['GROW GREEN 50DBF X GALON',544887,403620,599376],
  ['GROW GREEN 50DBF X LITRO',138922,102905,152814],
  ['JABOTAN X BIDON 20 LITROS',507060,375600,557766],
  ['JABOTAN X GALON',106812,79120,117493],
  ['JABOTAN X LITRO',29403,21780,32343],
  ['JABOTAN EXPORTACION X BIDON 20 LITROS',0,502000,0],
  ['JABOTAN EXPORTACION X GALON',0,105200,0],
  ['JABOTAN EXPORTACION X LITRO',0,29050,0],
  ['KAITOSOL X 250 ML',0,0,60932],
  ['KAITOSOL X BIDON 20 LITROS',0,0,4429161],
  ['KAITOSOL X GALON',0,0,891772],
  ['KAITOSOL X LITRO',0,0,225910],
  ['IKASOL X 250 ML',55393,41032,0],
  ['IKASOL X BIDON 20 LITROS',4026510,2982600,0],
  ['IKASOL X GALON',810702,600520,0],
  ['IKASOL X LITRO',205373,152130,0],
  ['NEEM GREEN  X 500 ML',83387,61768,91726],
  ['NEEM GREEN X 250 ML',44943,33291,49437],
  ['NEEM GREEN X BIDON 20 LITROS',3026876,2242130,3329564],
  ['NEEM GREEN X GALON',614278,455021,675706],
  ['NEEM GREEN X LITRO',156685,116063,172353],
  ['THYME GREEN X 250 ML',44943,33291,49437],
  ['THYME GREEN X 500 ML',83387,61768,91726],
  ['THYME GREEN X BIDON 20 LITROS',3026876,2242130,3329564],
  ['THYME GREEN X GALON',614278,455021,675706],
  ['THYME GREEN X LITRO',156685,95000,172353],
  ['YODO X 250 ML',14310,10600,15741],
  ['YODO X 500 ML',22228,16465,24451],
  ['YODO X BIDON 20 LITROS',739800,548000,813780],
  ['YODO X GALON',153360,113600,168696],
  ['YODO X LITRO',41040,30400,45144],
  ['CALCI-TECH X BIDON 20 LITROS',357750,265000,412000],
  ['CALCI-TECH X GALON',85050,63000,98000],
  ['CALCI-TECH X LITRO',24000,18000,27945],
  ['GENIUS-TECH X 250 ML',34493,25550,46565],
  ['GENIUS-TECH X BIDON 20 LITROS',2443500,1810000,2810025],
  ['GENIUS-TECH X GALON',494100,366000,667035],
  ['GENIUS-TECH X LITRO',127008,94080,171461],
  ['MEKA-TECH X GALON',117450,87000,135068],
  ['MEKA-TECH X LITRO',32400,24000,37300],
  ['MEKA-TECH X BIDON 20 LITROS',560250,415000,756338],
  ['NITRO-TECH X BIDON 20 LITROS',425250,315000,489038],
  ['NITRO-TECH X GALON',90450,67000,104017],
  ['NITRO-TECH X LITRO',25650,19000,29498],
  ['PROTO TECH X BIDON 20 LITROS',614250,455000,706388],
  ['PROTO TECH X GALON',128250,95000,147488],
  ['PROTO TECH X LITRO',35100,26000,40365],
  ['ALGESIL X LT',0,42955,0],
  ['ALTOSAN BIZIN X LT',0,48033,0],
  ['COPFOR',0,45018,0],
  ['MIMOX ZN',0,54752,0],
  ['ROTIP',0,40627,0],
  ['KERBEUS X LT',0,78080,0],
  ['SHAZUGAMYCIN 2 % SL',0,16000,0],
  ['SHARDIZOL 250 EC X LITRO',0,45000,0]
];

// ── Lista de precios PARCELAR (fuente: lista_precios_iaso_11082026.xlsx) ──
// [producto, precio_dealer, precio_mayorista, precio_publico]
var _PRECIOS_PARCELAR_RAW = [
  ['DESESTRES P X GALON',195520,150400,0],
  ['DESESTRES P X 20 LITROS',951600,732000,0],
  ['DESESTRES P X 250 ML',16770,12900,0],
  ['DESESTRES P X 500 ML',27690,21300,0],
  ['DESESTRES P X LITRO',51480,39600,0],
  ['ENGORDE K X BIDON 20 LITROS',1023100,787000,0],
  ['ENGORDE K X 250 ML',17680,13600,0],
  ['ENGORDE K X GALON',209820,161400,0],
  ['ENGORDE K X 500 ML',33280,25600,0],
  ['ENGORDE K X LITRO',55055,42350,0],
  ['AFINADOR CAB X BIDON 20 LITROS',403000,310000,0],
  ['AFINADOR CAB X 250 ML',9750,7500,0],
  ['AFINADOR CAB X 500 ML',0,12000,0],
  ['AFINADOR CAB X GALON',83200,64000,0],
  ['AFINADOR CAB X LITRO',23400,18000,0],
  ['MERO BRIO X BIDON 20 LITROS',2353000,1810000,0],
  ['MERO BRIO X 250 ML',34320,26400,0],
  ['MERO BRIO X GALON',475800,366000,0],
  ['MERO BRIO X LITRO',121550,93500,0],
  ['FERTI-HUMI 16 X BIDON 20 LITROS',265200,204000,0],
  ['FERTI-HUMI 16 X GALON',58240,44800,0],
  ['FERTI-HUMI 16 X LITRO',17160,13200,0],
  ['MICROZUL FZ&V LOMBRI-CROP  X 20 LITROS',379600,292000,0],
  ['MICROZUL FZ&V LOMBRI-CROP  X GALON',81120,62400,0],
  ['MICROZUL FZ&V LOMBRI-CROP  X LITRO',22880,17600,0],
  ['CALIMAN X GALON',128196,94960,0],
  ['CALIMAN X CANECA 10 LITROS',308000,237400,0],
  ['CALIMAN X BIDON 20 LITROS',613980,454800,0],
  ['CALIMAN X LITRO',34749,25740,0],
  ['CLEAN CROP X 20 LITROS',2697435,1998100,0],
  ['CLEAN CROP X 250 ML',38780,28726,0],
  ['CLEAN CROP X GALON',544887,403620,0],
  ['CLEAN CROP X LITRO',138922,102905,0],
  ['BORDEL CROP X BIDON 20 LITROS',810000,600000,0],
  ['BORDEL CROP X 250 ML',15188,11250,0],
  ['BORDEL CROP X GALON',167400,124000,0],
  ['BORDEL CROP X LITRO',44550,33000,0],
  ['TRIP CROP X LITRO',156668,116050,0],
  ['TRIP CROP X 250 ML',43216,32012,0],
  ['TRIP CROP X GALON',615870,456200,0],
  ['TRIP CROP X BIDON 20 LITROS',3052350,2261000,0],
  ['ESPAIDER CROP X BIDON 20 LITROS',2874150,2129000,0],
  ['ESPAIDER CROP X 250 ML',40989,30362,0],
  ['ESPAIDER CROP X LITRO',147758,109450,0],
  ['ESPAIDER CROP X GALON',580230,429800,0],
  ['NOI-1 X BIDON 20 LITROS',4026510,2982600,0],
  ['NOI-1 X 250 ML',55393,41032,0],
  ['NOI-1 X GALON',810702,600520,0],
  ['NOI-1 X LITRO',205376,152130,0],
  ['NEMATO CROP X BIDON 20 LITROS',1914300,1418000,0],
  ['NEMATO CROP X 250 ML',0,21500,0],
  ['NEMATO CROP X GALON',388260,287600,0],
  ['NEMATO CROP X 500 ML',51908,38450,0],
  ['NEMATO CROP X LITRO',99765,73900,0],
  ['YODO X GALON',153360,113600,0],
  ['YODO X LITRO',41040,30400,0],
  ['YODO X BIDON 20 LITROS',739800,548000,0],
  ['YODO X 250 ML',14310,10600,0],
  ['JABOLAN X 250 ML',11475,8500,0],
  ['JABOLAN X BIDON 20 LITROS',507060,375600,0],
  ['JABOLAN X GALON',106812,79120,0],
  ['JABOLAN X LITRO',29403,21780,0],
  ['CREOLINA X 20 LITROS',481883,356950,0],
  ['CREOLINA X 250 ML',10395,7700,0],
  ['CREOLINA X GALON',103208,76450,0],
  ['CREOLINA X 500 ML',19157,14190,0],
  ['CREOLINA X LITRO',29700,22000,0],
  ['PEGASSO PH X BIDON 20 LITROS',546000,420000,0],
  ['PEGASSO PH X 250 ML',11700,9000,0],
  ['PEGASSO PH X 60 LITROS',0,1150000,0],
  ['PEGASSO PH X GALON',114400,88000,0],
  ['PEGASSO PH X LITRO',31200,24000,0],
  ['PEGASSO PH X CANECA 200 LITROS',0,3800000,0],
  ['PEGASSO OIL X BIDON 20 LITROS',468000,360000,0],
  ['PEGASSO OIL X 250 ML',10725,8250,0],
  ['PEGASSO OIL X 60 LITROS',0,950000,0],
  ['PEGASSO OIL X GALON',98800,76000,0],
  ['PEGASSO OIL X LITRO',27300,21000,0],
  ['PEGASSO OIL X CANECA 200 LITROS',0,3200000,0],
  ['GREEN 40F X BIDON 20 LITROS',2697500,0,0],
  ['GREEN 40F X 250 ML',39000,0,0],
  ['GREEN 40F X 500 ML',74300,0,0],
  ['GREEN 40F X GALON',545000,0,0],
  ['GREEN 40F X LITRO',139000,0,0],
  ['GREEN MOLUS-KILL X 250 ML',37400,0,0],
  ['GREEN MOLUS-KILL X 500 ML',72400,0,0],
  ['GREEN MOLUS-KILL X BIDON 20 LITROS',1958900,0,0],
  ['GREEN MOLUS-KILL X GALON',417000,0,0],
  ['GREEN MOLUS-KILL X LITRO',110500,0,0],
  ['GREEN VAX X 500 ML',52700,0,0],
  ['GREEN VAX X LITRO',94500,0,0],
  ['GREEN VAX X GALON',357800,0,0],
  ['GREEN VAX X BIDON 20 LITROS',1755000,0,0],
  ['FOSTAL 80 WP X 500 GR CV',13500,0,15882],
  ['CUFIGA 80 WP X 500 GR CV',12300,0,14471],
  ['TABUS 50 WG X 40 GR CV',13500,0,15882],
  ['SAGUM 25 SC X 500 ML CV',48000,0,56471],
  ['SAGUM X LITRO CV',65000,0,76471],
  ['CERTUS 70 WS X 50 GR',18800,0,22118],
  ['CERTUS 70 WS X 100 GR CV',32000,0,37647],
  ['CERTUS 70 WS X 500 GR CV',142000,0,167059],
  ['FIPRID 75 SC 100ML CV',20600,0,24235],
  ['FIPRID X 500 ML',78800,0,92706],
  ['LAMBDA CIHALOTRINA X 100 ML',10300,0,12118],
  ['LAMBDA CIHALOTRINA X 500 ML',41200,0,48471],
  ['LAMBDA CIHALOTRINA X LITRO',80000,0,94118],
  ['SHOCK UPI 36 EG X 500G',181000,0,212941],
  ['SHOCK UPI 36 EG X KG',345000,0,405882],
  ['AMETRINA 80WG X KILO',45000,0,52941],
  ['HEXAZINONA 300 GR',35500,0,41765],
  ['HEXAZINONA 75 X KILO',94000,0,110588],
  ['DIRVO 60% WG X 20 GR CV',2200,0,2588],
  ['DIRVO 60% WG X KILO ( METSULFURON) CV',53000,0,62353],
  ['FICLORAM LITRO',21000,0,24706],
  ['FICLORAM SL X GALON',67000,0,78824],
  ['FICLORAM SL X 20 LITROS',271000,0,318824],
  ['RUDOWN X 1 KG',26000,0,30588],
  ['RUDOWN X 50 GR',2200,0,2588]
];

function _mergePreciosEmbedded() {
  if (!listaPreciosCache) listaPreciosCache = [];
  if (!productosCache) productosCache = [];
  var empresa = 'PARCELAR DE COLOMBIA SAS';
  var existingP = {};
  listaPreciosCache.forEach(function(lp) {
    existingP[_normStr(lp.Empresa) + '||' + _normStr(lp.Tipo_Precio) + '||' + _normStr(lp.Producto)] = true;
  });
  var existingM = {};
  productosCache.forEach(function(p) {
    existingM[_normStr(p.producto)] = true;
  });
  var sets = [
    { raw: _PRECIOS_PARCELAR_RAW, empresa: 'PARCELAR DE COLOMBIA SAS' },
    { raw: _PRECIOS_IAS_RAW, empresa: 'INSUMOS AGROPECUARIOS DE LA SABANA SAS' },
    { raw: _PRECIOS_GREEN_RAW, empresa: 'GREEN AGROSOLUCIONES DE COLOMBIA SAS' },
    { raw: _PRECIOS_RESO_RAW, empresa: 'SOLUCIONES INTEGRALES RESO SAS' }
  ];
  sets.forEach(function(set) {
    var emp = set.empresa;
    set.raw.forEach(function(r) {
      var prod = r[0], dealer = r[1], mayo = r[2], publico = r[3] || 0;
      var prodNorm = _normStr(prod);
      if (!existingM[prodNorm]) {
        existingM[prodNorm] = true;
        productosCache.push({ producto: prod, presentacion: '', empresa: emp });
      }
      if (dealer) {
        var kd = _normStr(emp) + '||dealer||' + prodNorm;
        if (!existingP[kd]) { existingP[kd] = true; listaPreciosCache.push({ Empresa: emp, Tipo_Precio: 'Dealer', Producto: prod, Precio: dealer }); }
      }
      if (mayo) {
        var km = _normStr(emp) + '||mayorista||' + prodNorm;
        if (!existingP[km]) { existingP[km] = true; listaPreciosCache.push({ Empresa: emp, Tipo_Precio: 'Mayorista', Producto: prod, Precio: mayo }); }
      }
      if (publico) {
        var kp = _normStr(emp) + '||publico||' + prodNorm;
        if (!existingP[kp]) { existingP[kp] = true; listaPreciosCache.push({ Empresa: emp, Tipo_Precio: 'Público', Producto: prod, Precio: publico }); }
      }
    });
  });
}

// ── State ──
var consecs = [];
var pedidos = [];
var _linesIndex = {};
var activeIdx = null;
var editIdx = null;
var editKey = null;
var editWorkingLines = [];
var detailWorkingLines = [];
// True mientras el modal de detalle muestra un pedido "Bloqueado por cartera":
// se veta el registro de entregas de producto.
var _detailBloqueadoCartera = false;
// True mientras el modal de detalle muestra un pedido "Pendiente de aprobación"
// (primer pedido de un cliente nuevo). También activa _detailBloqueadoCartera:
// mismo veto de trámite (entregas, apartados, solicitudes de compra), distinto
// mensaje.
var _detailPendienteAprobacion = false;
function _txtVetoTramite() {
  return _detailPendienteAprobacion ? 'pendiente de aprobación de Cartera' : 'bloqueado por cartera';
}
// True mientras el modal de detalle muestra un pedido con Estado = "Anulado".
// Es informativo: hace que CADA mención de remisión en las líneas se marque
// como anulada (además de la marca independiente por remisión registrada en
// Reportes → Remisiones Anuladas). No bloquea botones ni campos.
var _detailPedidoAnulado = false;
// Snapshot de existencias para el modal de detalle (empresa origen del stock)
var existSnapshot = null;

// Índice de solicitudes de compra abiertas (OCs Tipo='Traslado' con
// Ref_Pedido apuntando a un pedido y Remisión Destino aún vacía).
// Clave: _keySC(Nombre_Empresa, Consecutivo)  (SIN cliente — el consecutivo
// se numera por comercial, así que un mismo N° se repite entre pedidos de
// clientes distintos). Cada entrada lleva _pedKey = _keyPed(...) del pedido
// exacto que originó la OC (resuelto por OrdenesCompra.pedido_id), o null si
// es una OC histórica sin resolver. Los lookups (_solicitudesCompraDe /
// _ocsLegalizadasDe) filtran por ese _pedKey para no cruzar pedidos #N°.
// Se reconstruye en cada loadFromAPI().
var solicitudesCompraPorPedido = {};
var ocsLegalizadasPorPedido = {};

// pedidoId (Pedidos.id / __row) → fila de pedido. Se reconstruye en loadFromAPI.
var _pedidoPorId = {};

// Apartados de stock activos (tabla apartados_pedido, estado='Activo').
// Se reconstruyen en cada loadFromAPI().
//   apartadosPorPedido[_keyPed(empresa, consecutivo, cliente)] = [{pedido_id, producto,
//     empresa_stock, cantidad, presentacion}]  → badge en la fila y "Descomprometer"
//   apartadosPorProdEmp[_normProdSel(producto) + '||' + norm(empresa_stock)] =
//     [{pedido_id, _pedKey, empresa_pedido, consecutivo, cliente, cantidad}]  → panel de prioridad
// Se indexan con _keyPed (cliente incluido), NO con (empresa, consecutivo): el N° se
// numera por comercial y dos clientes pueden compartirlo.
var apartadosPorPedido = {};
var apartadosPorProdEmp = {};
var apartadosPorLinea = {};

// Unidades de cada LÍNEA que están en una OC de traslado aún sin legalizar (sin Remisión
// de destino y no anulada): ya se pidieron a otra empresa, así que NO se pueden despachar
// del stock de la empresa ni volver a pedir; salen cuando la OC se legalice y esas
// unidades queden apartadas para la línea (migración reservar_stock_oc_traslado).
//   ocEnCaminoPorLinea[Pedidos.id] = { cant, entregable, bloqueada, ocs: [{id, consecutivo, cantidad, aprobacion, origen, diferida}] }
//   (entregable = unidades en OC diferidas ya aprobadas: se entregan con «Entregar con OC»; bloqueada = el resto)
var ocEnCaminoPorLinea = {};

// Remisiones anuladas (registro manual en Reportes → "Registrar remisión
// anulada", tabla RemisionesAnuladas). Mismo criterio que usan Kardex y
// Existencias: por N° de remisión, sin distinguir empresa ni producto.
// Se reconstruye en cada loadFromAPI().
var remAnuladasSet = {};

// _keyPed del pedido al que pertenece un apartado. Se resuelve por pedido_id
// (exacto, vía _pedidoPorId) y solo si la línea no se encuentra cae al cliente
// guardado en el apartado. Requiere _pedidoPorId ya poblado.
function _apartadoPedKey(a) {
  return _pedKeyPorId(a.pedido_id) || _keyPed(a.empresa_pedido, a.consecutivo, a.cliente);
}

// N° de la(s) OC de traslado que respaldan un apartado. La migración
// reservar_stock_oc_traslado deja en `notas` «Reservado por OC <consecutivo> (n ud)»
// (varias separadas por « | » si llegaron varias OC a la misma línea). Un apartado
// manual no trae esa nota: devuelve ''.
function _apartadoOrigenOC(a) {
  var vistos = {}, out = [];
  String((a && a.notas) || '').replace(/Reservado por OC ([^\s(|]+)/g, function(_, cons) {
    if (!vistos[cons]) { vistos[cons] = 1; out.push(cons); }
    return _;
  });
  return out.join(', ');
}

function _buildApartadosMaps(rows, muRows) {
  apartadosPorPedido = {};
  apartadosPorProdEmp = {};
  apartadosPorLinea = {};
  (rows || []).forEach(function(a) {
    if (String(a.estado || '') !== 'Activo') return;
    var cant = Number(a.cantidad) || 0;
    if (cant <= 0) return;
    var kP = _apartadoPedKey(a);
    (apartadosPorPedido[kP] || (apartadosPorPedido[kP] = [])).push({
      pedido_id: a.pedido_id, producto: a.producto, presentacion: a.presentacion || '',
      empresa_stock: a.empresa_stock, cantidad: cant, bonificado: a.bonificado || ''
    });
    var kE = _normProdSel(a.producto) + '||' + norm(a.empresa_stock);
    (apartadosPorProdEmp[kE] || (apartadosPorProdEmp[kE] = [])).push({
      pedido_id: a.pedido_id, _pedKey: kP, empresa_pedido: a.empresa_pedido, consecutivo: a.consecutivo,
      cliente: a.cliente || '', cantidad: cant, empresa_stock: a.empresa_stock,
      bonificado: a.bonificado || '', _esMuestra: false
    });
    (apartadosPorLinea[a.pedido_id] || (apartadosPorLinea[a.pedido_id] = [])).push({
      empresa_stock: a.empresa_stock, cantidad: cant, bonificado: a.bonificado || '',
      orden_compra_id: a.orden_compra_id != null ? a.orden_compra_id : null,
      origenOC: _apartadoOrigenOC(a)
    });
  });
  // Apartados de MUESTRAS que compiten por el mismo (producto, empresa_stock):
  // se listan en el panel "quién tiene este producto apartado" y son el grupo
  // más protegido (cmpPrioridadLiberacion los pone de últimos).
  (muRows || []).forEach(function(a) {
    if (String(a.estado || '') !== 'Activo') return;
    var cant = Number(a.cantidad) || 0;
    if (cant <= 0) return;
    var kE = _normProdSel(a.producto) + '||' + norm(a.empresa_stock);
    (apartadosPorProdEmp[kE] || (apartadosPorProdEmp[kE] = [])).push({
      _esMuestra: true, muestra_id: a.muestra_id,
      empresa_pedido: a.empresa_muestra, consecutivo: a.consecutivo,
      cliente: a.responsable || a.solicitante || '', cantidad: cant, empresa_stock: a.empresa_stock,
      Fecha_Compromiso: a.fecha_aplicacion || ''
    });
  });
}

function _normSC(s) { return String(s || '').toLowerCase().trim(); }
function _keySC(empresa, consecutivo) {
  return _normSC(empresa) + '||' + String(consecutivo == null ? '' : consecutivo).trim();
}
// Clave de pedido que SÍ distingue pedidos que comparten (empresa, consecutivo)
// pero son de clientes distintos.
function _keyPed(empresa, consecutivo, cliente) {
  return _keySC(empresa, consecutivo) + '||' + _normSC(cliente);
}
// OrdenesCompra.pedido_id → _keyPed del pedido que originó esa OC, o null si
// no se resuelve (OC histórica sin backfill, o no ligada a un pedido).
function _pedKeyPorId(pedidoId) {
  if (pedidoId == null) return null;
  var p = _pedidoPorId[pedidoId];
  return p ? _keyPed(p.Nombre_Empresa, p.Consecutivo, p.Cliente) : null;
}
// "CARVAL #123" → { empresa: 'CARVAL', consecutivo: '123' }
function _parseRefPedido(ref) {
  var s = String(ref || '').trim();
  if (!s) return null;
  var idx = s.lastIndexOf(' #');
  if (idx < 0) return null;
  var empresa = s.slice(0, idx).trim();
  var consecutivo = s.slice(idx + 2).trim();
  if (!empresa || !consecutivo) return null;
  return { empresa: empresa, consecutivo: consecutivo };
}

// Solicitudes de compra / OCs legalizadas que pertenecen a ESTE pedido `c`
// (y no a otro pedido que comparte empresa+consecutivo). Filtra por _pedKey;
// las entradas sin resolver (_pedKey null: OC histórica) se muestran en todos
// los #N° como antes del backfill.
function _solicitudesCompraDe(c) {
  var arr = solicitudesCompraPorPedido[_keySC(c.Nombre_Empresa, c.Consecutivo)] || [];
  var mk = _keyPed(c.Nombre_Empresa, c.Consecutivo, c.Cliente);
  return arr.filter(function(s) { return !s._pedKey || s._pedKey === mk; });
}
function _ocsLegalizadasDe(c) {
  var arr = ocsLegalizadasPorPedido[_keySC(c.Nombre_Empresa, c.Consecutivo)] || [];
  var mk = _keyPed(c.Nombre_Empresa, c.Consecutivo, c.Cliente);
  return arr.filter(function(g) { return !g._pedKey || g._pedKey === mk; });
}

// Igual que _ocsLegalizadasDe(c), pero consultando OrdenesCompra en vivo
// en vez de la foto en memoria (ocsLegalizadasPorPedido), que solo se
// refresca en el loadFromAPI() completo de esta pestaña. Sin esto, si la
// OC de traslado se legaliza en la pestaña de Órdenes segundos antes de
// despachar el pedido en esta pestaña, el paquete se arma con la versión
// vieja de la OC (todavía "Abierta", sin remisión) y contabilidad se
// queda sin ese documento aunque en la base ya estuviera legalizada
// antes del despacho (caso real: IASO-RS-0059, 2026-09-15 — legalizada
// a las 15:51:10, pedido despachado a las 15:51:32).
//
// Se usa justo antes de armar el paquete (descarga y envío a
// contabilidad); _ocsLegalizadasDe(c) sigue siendo la fuente para los
// badges de la tabla, donde no vale la pena pagar el round-trip.
async function _ocsLegalizadasDeFresco(c) {
  var refPedido = String(c.Nombre_Empresa || '') + ' #' + String(c.Consecutivo || '');
  try {
    var res = await _sb.from('OrdenesCompra')
      .select('id,Fecha,Empresa_Destino,Empresa_Origen,Consecutivo,Producto,Presentacion,Cantidad,Remision,Remision_Origen,Estado,Observaciones,Municipio,Bodega,Direccion,Tipo,Ref_Pedido,pedido_id,Bonificado')
      .eq('Tipo', 'Traslado')
      .eq('Ref_Pedido', refPedido);
    if (res.error) throw new Error(res.error.message);
    var mk = _keyPed(c.Nombre_Empresa, c.Consecutivo, c.Cliente);
    var byConsec = {};
    (res.data || []).forEach(function(oc) {
      if (!String(oc.Remision || '').trim() && !String(oc.Remision_Origen || '').trim()) return;
      var pk = _pedKeyPorId(oc.pedido_id);
      if (pk && pk !== mk) return; // pertenece a otro pedido con el mismo empresa+consecutivo
      var consec = String(oc.Consecutivo || '');
      (byConsec[consec] || (byConsec[consec] = [])).push(oc);
    });
    return Object.keys(byConsec).map(function(k) { return byConsec[k]; });
  } catch (e) {
    console.error('_ocsLegalizadasDeFresco (uso foto en memoria como respaldo)', e);
    return _ocsLegalizadasDe(c);
  }
}

// Traslados que corresponden a UNA entrega del pedido.
//
// Cuando un pedido tiene entregas parciales, el paquete que va a contabilidad
// debe llevar solo las remisiones de traslado (RE/RS) de ESA entrega: las de
// las entregas anteriores ya salieron en su momento. El sistema no guarda qué
// OC alimentó qué entrega (el stock se maneja por empresa), así que se asignan
// por tiempo: pertenecen a la entrega los traslados legalizados DESPUÉS de la
// entrega parcial anterior del pedido y hasta esta entrega. La hora de
// legalización sale del RPC oc_fecha_legalizacion (bitácora de auditoría);
// OrdenesCompra.modificado_en no sirve porque se mueve con cualquier edición
// posterior. La hora de cada entrega es EntregasPedido.creado_en (primera
// fila de esa remisión, entre las líneas de ESTE pedido).
//
// Recibe los grupos de _ocsLegalizadasDeFresco y devuelve { grupos, omitidos,
// fallo }. Ante cualquier dato que falte (RPC sin aplicar, entrega sin hora,
// OC sin hora) deja los traslados: a contabilidad le llega de más, nunca de
// menos. `fallo` trae el motivo cuando no se pudo separar nada.
// lineasExtra: líneas del modal aún no indexadas (detailWorkingLines).
async function _trasladosDeLaEntrega(c, remNum, ocGroups, lineasExtra) {
  var todos = { grupos: ocGroups || [], omitidos: 0, fallo: '' };
  try {
    if (!ocGroups || !ocGroups.length) return todos;
    var rem = String(remNum == null ? '' : remNum).trim();
    if (!rem) return todos;

    var idsSet = {};
    getLinesFor(c).concat(lineasExtra || []).forEach(function(l) {
      if (l && l.__row != null) idsSet[l.__row] = true;
    });
    var pedIds = Object.keys(idsSet).map(Number);
    if (!pedIds.length) return todos;

    var re = await _sb.from('EntregasPedido').select('remision,creado_en').in('pedido_id', pedIds);
    if (re.error) throw new Error(re.error.message);
    var tPorRem = {};
    (re.data || []).forEach(function(r) {
      var k = String(r.remision || '').trim();
      var t = r.creado_en ? new Date(r.creado_en).getTime() : NaN;
      if (!k || isNaN(t)) return;
      if (tPorRem[k] == null || t < tPorRem[k]) tPorRem[k] = t;
    });
    var tEntrega = tPorRem[rem];
    if (tEntrega == null) return todos;            // entrega sin hora (anterior a EntregasPedido)
    var tPrevia = -Infinity;                       // entrega parcial inmediatamente anterior
    Object.keys(tPorRem).forEach(function(k) {
      if (k !== rem && tPorRem[k] < tEntrega && tPorRem[k] > tPrevia) tPrevia = tPorRem[k];
    });

    function _idOC(l) { var id = (l.id != null ? l.id : l.__row); return id == null ? null : Number(id); }
    var ocIds = [];
    ocGroups.forEach(function(g) { (g || []).forEach(function(l) { var id = _idOC(l); if (id != null) ocIds.push(id); }); });
    if (!ocIds.length) return todos;
    var rl = await _sb.rpc('oc_fecha_legalizacion', { p_oc_ids: ocIds });
    if (rl.error) throw new Error(rl.error.message);
    var legPorId = {};
    (rl.data || []).forEach(function(r) {
      var t = r.legalizada_en ? new Date(r.legalizada_en).getTime() : NaN;
      if (!isNaN(t)) legPorId[r.oc_id] = t;
    });

    var omitidosPar = {};
    var grupos = [];
    ocGroups.forEach(function(g) {
      var keep = (g || []).filter(function(l) {
        var t = legPorId[_idOC(l)];
        if (t == null) return true;                // sin hora: se deja
        if (t > tPrevia && t <= tEntrega) return true;
        omitidosPar[String(l.Remision || '').trim() + '||' + String(l.Remision_Origen || '').trim()] = true;
        return false;
      });
      if (keep.length) grupos.push(keep);
    });
    return { grupos: grupos, omitidos: Object.keys(omitidosPar).length, fallo: '' };
  } catch (e) {
    console.error('_trasladosDeLaEntrega (se dejan todos los traslados)', e);
    todos.fallo = (e && e.message) ? e.message : String(e);
    return todos;
  }
}

// Renderiza la sección de solicitudes de compra pendientes dentro
// del modal detalle. Se oculta si no hay OCs abiertas para ese
// pedido. Fuente de verdad: solicitudesCompraPorPedido (indexado
// desde OrdenesCompra en cada loadFromAPI).
function renderSolicitudesCompraSection(c) {
  var host = document.getElementById('solicitudes-compra-section');
  if (!host) return;
  var list = _solicitudesCompraDe(c);
  if (!list.length) {
    host.style.display = 'none';
    host.innerHTML = '';
    return;
  }
  var items = list.map(function(s) {
    var esc = function(v) { return String(v == null ? '' : v).replace(/[&<>"']/g, function(ch) {
      return { '&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;' }[ch];
    }); };
    var lib = _btnLiberarOC(s.id, 'Anula la OC ' + s.Consecutivo + ' y libera esas ' + s.Cantidad + ' ud en ' + getSigla(s.Empresa_Origen) + '. La línea del pedido no se borra.');
    return '<div class="sol-item"' + (lib ? ' style="grid-template-columns:80px 1fr 90px 110px 90px auto"' : '') + '>' +
      '<span class="sol-oc" title="Consecutivo de la OC">' + esc(s.Consecutivo) + '</span>' +
      '<span class="sol-prod">' + esc(s.Producto) + (s.Presentacion ? ' <span style="color:#718096;font-weight:400">· ' + esc(s.Presentacion) + '</span>' : '') + '</span>' +
      '<span class="sol-cant">' + esc(s.Cantidad) + ' ud</span>' +
      '<span class="sol-origen" title="Empresa origen del traslado">desde ' + esc(getSigla(s.Empresa_Origen) || s.Empresa_Origen) + '</span>' +
      '<span class="sol-estado">' + esc(s.Estado) + '</span>' +
      lib +
    '</div>';
  }).join('');
  host.style.display = 'block';
  host.className = 'sol-panel';
  host.innerHTML =
    '<label class="sol-title">🛒 ' + list.length + ' solicitud' + (list.length === 1 ? '' : 'es') +
      ' de compra pendiente' + (list.length === 1 ? '' : 's') + ' para este pedido</label>' +
    '<div style="font-size:0.76rem;color:#7d2820;margin-bottom:8px">' +
      'Estas OC deben <strong>aprobarse</strong> en el módulo Órdenes de Compra. Una vez aprobadas, usa «Entregar con OC» en la línea al remisionar el pedido: ' +
      'la OC se legaliza sola y el producto sale de la empresa origen <strong>en ese momento</strong> (antes no se mueve el inventario de <strong>' + escHtml(c.Nombre_Empresa || '') + '</strong> ni el del origen).' +
    '</div>' +
    '<div class="sol-list">' + items + '</div>';
}

function _buildSolicitudesMap(ordenes) {
  var map = {};
  (ordenes || []).forEach(function(oc) {
    if (String(oc.Tipo || '').toLowerCase() !== 'traslado') return;
    // "Legalizada" = tiene Remisión Destino cargada.
    if (String(oc.Remision || '').trim()) return;
    // Anulada o Cerrada (sin remisión, edge case manual) no cuentan
    // como solicitud viva. Mantiene la semántica idéntica al
    // predicado _esSolicitudPedidoPendiente de ordenes.js.
    var est = String(oc.Estado || '').toLowerCase();
    if (est === 'anulada' || est === 'cerrada') return;
    var ref = _parseRefPedido(oc.Ref_Pedido);
    if (!ref) return;
    var k = _keySC(ref.empresa, ref.consecutivo);
    if (!map[k]) map[k] = [];
    map[k].push({
      id: oc.id,
      Consecutivo: oc.Consecutivo || '',
      Producto: oc.Producto || '',
      Presentacion: oc.Presentacion || '',
      Cantidad: Number(oc.Cantidad) || 0,
      Empresa_Origen: oc.Empresa_Origen || '',
      Fecha: oc.Fecha || '',
      Estado: oc.Estado || 'Abierta',
      _pedKey: _pedKeyPorId(oc.pedido_id)
    });
  });
  return map;
}

// OC de traslado vivas (esSolicitudCompraViva) agrupadas por la línea de pedido que las
// originó (OrdenesCompra.pedido_id). Las OC históricas sin pedido_id no se pueden atar a
// una línea y no restringen nada.
// OC «diferidas» (Traslado_Diferido): su existencia se mueve SOLO al remisionar el pedido. Una
// diferida ya APROBADA es entregable con «Entregar con OC» (entregable); la que sigue «Por aprobar»
// (o cualquier OC viva que no sea diferida) sigue bloqueando esas unidades (bloqueada).
function _buildOCEnCaminoMap(ordenes) {
  var map = {};
  (ordenes || []).forEach(function(oc) {
    if (!esSolicitudCompraViva(oc) || oc.pedido_id == null) return;
    var cant = Number(oc.Cantidad) || 0;
    if (cant <= 0) return;
    var m = map[oc.pedido_id] || (map[oc.pedido_id] = { cant: 0, entregable: 0, bloqueada: 0, ocs: [] });
    var diferida = !!oc.Traslado_Diferido;
    var aprobada = oc.Estado_Aprobacion === 'Aprobada';
    m.cant += cant;
    if (diferida && aprobada) m.entregable += cant; else m.bloqueada += cant;
    m.ocs.push({
      id: oc.id, consecutivo: oc.Consecutivo || '', cantidad: cant,
      aprobacion: oc.Estado_Aprobacion || '', origen: oc.Empresa_Origen || '',
      diferida: diferida
    });
  });
  return map;
}

// Relee de OrdenesCompra las OC de traslado de esas líneas (el mapa de la carga de la
// página puede estar viejo: una OC se aprueba o se legaliza en otra pestaña). Devuelve el
// mapa nuevo, o null si no se pudo leer (quien llama no restringe con datos dudosos).
async function _leerOCEnCamino(lineIds) {
  if (!lineIds || !lineIds.length) return {};
  try {
    var res = await _sb.from('OrdenesCompra')
      .select('id,Consecutivo,Tipo,Estado,Estado_Aprobacion,Remision,Cantidad,Empresa_Origen,pedido_id,Traslado_Diferido')
      .eq('Tipo', 'Traslado')
      .in('pedido_id', lineIds);
    if (res.error) throw new Error(res.error.message);
    return _buildOCEnCaminoMap(res.data);
  } catch (e) {
    console.warn('No se pudieron releer las OC de traslado de las líneas:', e);
    return null;
  }
}

async function _refrescarOCEnCamino(lineIds) {
  var fresco = await _leerOCEnCamino(lineIds);
  if (!fresco) return;
  lineIds.forEach(function(id) { delete ocEnCaminoPorLinea[id]; });
  Object.keys(fresco).forEach(function(k) { ocEnCaminoPorLinea[k] = fresco[k]; });
}

// Cant_Entregada vigente de esas líneas (null si no se pudo leer).
async function _leerEntregadas(lineIds) {
  if (!lineIds || !lineIds.length) return {};
  try {
    var res = await _sb.from('Pedidos').select('id,Cant_Entregada').in('id', lineIds);
    if (res.error) throw new Error(res.error.message);
    var out = {};
    (res.data || []).forEach(function(r) { out[r.id] = Number(r.Cant_Entregada) || 0; });
    return out;
  } catch (e) {
    console.warn('No se pudo releer lo entregado de las líneas:', e);
    return null;
  }
}

function _ocEnCaminoLinea(l) {
  var m = (l && l.__row != null) ? ocEnCaminoPorLinea[l.__row] : null;
  return m || { cant: 0, entregable: 0, bloqueada: 0, ocs: [] };
}

function _ocEnCaminoTxt(m) {
  return (m.ocs || []).map(function(o) {
    var est = o.aprobacion === 'Aprobada'
      ? (o.diferida ? 'aprobada, se traslada al remisionar' : 'aprobada, falta legalizar')
      : 'por aprobar';
    return o.consecutivo + ' (' + o.cantidad + ' ud, ' + est + ')';
  }).join(', ');
}

function _buildOCsLegalizadasMap(ordenes) {
  var map = {};
  (ordenes || []).forEach(function(oc) {
    if (String(oc.Tipo || '').toLowerCase() !== 'traslado') return;
    var remDest = String(oc.Remision || '').trim();
    var remOrig = String(oc.Remision_Origen || '').trim();
    if (!remDest && !remOrig) return;
    var ref = _parseRefPedido(oc.Ref_Pedido);
    if (!ref) return;
    var k = _keySC(ref.empresa, ref.consecutivo);
    if (!map[k]) map[k] = {};
    var consec = String(oc.Consecutivo || '');
    if (!map[k][consec]) map[k][consec] = [];
    map[k][consec].push(oc);
  });
  var result = {};
  Object.keys(map).forEach(function(k) {
    result[k] = Object.keys(map[k]).map(function(c) {
      var grupo = map[k][c];
      // Todas las líneas de una OC de traslado nacen del mismo pedido; toma la
      // clave de la primera línea que la tenga resuelta (pedido_id → _keyPed).
      var pk = null;
      for (var i = 0; i < grupo.length; i++) {
        var cand = _pedKeyPorId(grupo[i].pedido_id);
        if (cand) { pk = cand; break; }
      }
      grupo._pedKey = pk;
      return grupo;
    });
  });
  return result;
}

// ── Load from API ──
async function loadFromAPI() {
  await _authReady;
  OCComoPedido.invalidar(); // las OC de IASO (pestaña Pedidos IASO / Despachos) se vuelven a leer
  // incluirGranel=true: la muestra solo a quien ya tenga GRANEL asignada
  // (AUTH.getFilteredEmpresas filtra por usuario_empresas), igual que en
  // Ingresos/Salidas/Reenvases. Los pedidos de Granel solo descuentan su
  // propio stock — ver renderAsignacionCell/_competenciaApartadoHtml.
  populateEmpresaSelect('nv-empresa', null, null, false, true);
  var loadZone = document.getElementById('load-zone');
  var mainEl = document.getElementById('main');
  var errEl = document.getElementById('load-error');
  var retryBtn = document.getElementById('btn-retry');
  var spinnerEl = document.getElementById('load-spinner');

  if (mainEl.style.display === 'block') {
    setSyncStatus('syncing', 'Actualizando datos...');
  } else {
    loadZone.style.display = 'block';
    spinnerEl.style.display = 'inline-block';
    errEl.style.display = 'none';
    retryBtn.style.display = 'none';
  }

  try {
    // Cargamos pedidos + OCs de traslado abiertas en paralelo. Las
    // OCs las usamos para el índice de "solicitudes de compra
    // pendientes" que se muestran como badge en la lista y como
    // sección en el modal detalle. Si getOrdenesCompra falla, seguimos
    // sin badges (los pedidos siguen cargando).
    var pedidosPromise = apiGet('getPedidos');
    var ordenesPromise = apiGet('getOrdenesCompra', {
      columns: 'id,Consecutivo,Tipo,Estado,Estado_Aprobacion,Remision,Remision_Origen,Empresa_Origen,Empresa_Destino,Producto,Presentacion,Cantidad,Valor_Unitario,Valor_Total,Fecha,Ref_Pedido,pedido_id,Traslado_Diferido'
    }).catch(function() { return { ok: true, ordenes: [] }; });
    var apartadosPromise = apiGet('getApartadosPedido', {
      columns: 'id,pedido_id,empresa_pedido,consecutivo,cliente,producto,presentacion,empresa_stock,cantidad,estado,bonificado,orden_compra_id,notas'
    }).catch(function() { return { ok: true, apartados: [] }; });
    var apartadosMuPromise = apiGet('getApartadosMuestra', {
      columns: 'id,muestra_id,empresa_muestra,consecutivo,responsable,solicitante,producto,presentacion,empresa_stock,cantidad,estado,fecha_aplicacion'
    }).catch(function() { return { ok: true, apartados: [] }; });
    var remAnuladasPromise = apiGet('getRemisionesAnuladas', { columns: 'Remision' })
      .catch(function() { return { ok: true, remisionesAnuladas: [] }; });
    var results = await Promise.all([pedidosPromise, ordenesPromise, apartadosPromise, apartadosMuPromise, remAnuladasPromise]);
    var data = results[0];
    var ocData = results[1];
    if (!data.ok) throw new Error(data.error || 'Error desconocido');
    var allOCs = (ocData && ocData.ok && ocData.ordenes) || [];
    // Los mapas de apartados se arman más abajo, DESPUÉS de poblar `_pedidoPorId`
    // (indexan cada apartado por su pedido exacto, cliente incluido).
    var apartadosRows = (results[2] && results[2].apartados) || [];
    var apartadosMuRows = (results[3] && results[3].apartados) || [];
    remAnuladasSet = {};
    ((results[4] && results[4].remisionesAnuladas) || []).forEach(function(ra) {
      var r = String(ra.Remision || '').trim();
      if (r) remAnuladasSet[r] = true;
    });
    // solicitudesCompraPorPedido / ocsLegalizadasPorPedido se arman más abajo,
    // DESPUÉS de poblar `pedidos` y `_pedidoPorId` (los necesitan para resolver
    // OrdenesCompra.pedido_id → cliente y no cruzar pedidos #N° distintos).

    var EXPECTED = ['Fecha_Procesamiento','Nombre_Empresa','Consecutivo','Fecha_Pedido',
      'Cliente','NIT','Telefono','Direccion_Envio','Municipio','Departamento',
      'Comercial','Plazo_Pago','Precio_Facturacion','Producto','Presentacion',
      'Cantidad','Valor_Unitario','Valor_Total','Total_Orden','Archivo_Fuente',
      'Estado','ID_Cliente','ID_Comercial','ID_Producto',
      'Cant_Entregada','Cant_Pendiente','Estado_Entrega','Fecha_Ult_Entrega','Remisiones','Observaciones','Estado_2','Bonificado'];

    if (data.headers && data.headers[0] !== 'Fecha_Procesamiento') {
      var oldHeaders = data.headers;
      var posMap = {};
      for (var pi = 0; pi < oldHeaders.length; pi++) {
        var hKey = String(oldHeaders[pi]);
        if (!(hKey in posMap)) posMap[hKey] = [];
        posMap[hKey].push(pi);
      }
      var fixedFirst = {};
      for (var hi = 0; hi < EXPECTED.length && hi < oldHeaders.length; hi++) {
        fixedFirst[EXPECTED[hi]] = oldHeaders[hi];
      }
      fixedFirst.__row = 1;
      var fixedPedidos = [fixedFirst];
      for (var ri = 0; ri < data.pedidos.length; ri++) {
        var oldRow = data.pedidos[ri];
        var vals = [];
        for (var vi = 0; vi < oldHeaders.length; vi++) vals.push(undefined);
        for (var hk in posMap) {
          if (!posMap.hasOwnProperty(hk)) continue;
          var positions = posMap[hk];
          var rawVal = oldRow[hk];
          if (positions.length === 1) {
            vals[positions[0]] = rawVal;
          } else {
            for (var pp = 0; pp < positions.length; pp++) {
              vals[positions[pp]] = rawVal;
            }
          }
        }
        var newRow = {};
        for (var ci = 0; ci < EXPECTED.length && ci < vals.length; ci++) {
          newRow[EXPECTED[ci]] = vals[ci] !== undefined ? vals[ci] : '';
        }
        newRow.__row = oldRow.__row || (ri + 2);
        fixedPedidos.push(newRow);
      }
      data.pedidos = fixedPedidos;
      data.headers = EXPECTED;
    }

    data.pedidos = data.pedidos.filter(function(p) {
      return p.Nombre_Empresa !== 'Nombre_Empresa' && p.Cliente !== 'Cliente';
    });

    pedidos = data.pedidos.map(function(p) {
      if (p.Consecutivo !== null && p.Consecutivo !== undefined) {
        var n = Number(p.Consecutivo);
        if (!isNaN(n)) p.Consecutivo = n;
      }
      if (!p.Cant_Entregada && p.Cant_Entregada !== 0) {
        p.Cant_Entregada = 0;
        p.Cant_Pendiente = Number(p.Cantidad) || 0;
        p.Estado_Entrega = 'Recibido';
        p.Fecha_Ult_Entrega = null;
        p.Remisiones = '';
      }
      if (!p.Estado_2) p.Estado_2 = 'Abierto';
      if (!p.Estado_Entrega || p.Estado_Entrega.trim() === '') p.Estado_Entrega = 'Recibido';
      var cantE = Number(p.Cant_Entregada) || 0;
      var cantP = Number(p.Cant_Pendiente) || 0;
      var cantQ = Number(p.Cantidad) || 0;
      // Sólo se rellena Cantidad cuando NO viene informada (datos antiguos sin
      // cantidad). Si viene informada y es MENOR que lo ya entregado NO se infla:
      // es una inconsistencia real (posible doble despacho) que debe verse y no
      // ocultarse — el candado de BD impide que se produzcan nuevas.
      if (cantQ === 0 && (cantE + cantP) > 0) {
        p.Cantidad = cantE + cantP;
      }
      return p;
    });

    rebuildConsecs();

    // Índice pedido_id → fila de pedido, y los mapas de OC de traslado por
    // pedido que lo usan para amarrar cada OC a su pedido exacto (dos pedidos
    // pueden compartir empresa+consecutivo: el N° se numera por comercial).
    _pedidoPorId = {};
    pedidos.forEach(function(p) { if (p.__row != null) _pedidoPorId[p.__row] = p; });
    _buildApartadosMaps(apartadosRows, apartadosMuRows);
    solicitudesCompraPorPedido = _buildSolicitudesMap(allOCs);
    ocsLegalizadasPorPedido = _buildOCsLegalizadasMap(allOCs);
    ocEnCaminoPorLinea = _buildOCEnCaminoMap(allOCs);

    populateFilters();
    renderTable();
    initDespachosTab();
    initCargasHistTab();
    initIasoTab();
    if (typeof initCotizacionesTab === 'function') initCotizacionesTab();

    // La mayoría de los pedidos de gerente_iaso (IASO) terminan en Histórico
    // (ya entregados/cerrados); abrir ahí por defecto en la primera carga
    // evita que la pestaña "Activos" luzca casi vacía. No se repite en
    // recargas posteriores (tras guardar/eliminar) para no pisar la pestaña
    // que el usuario haya elegido.
    if (!_initialTabSet) {
      _initialTabSet = true;
      if (AUTH.isGerenteIaso() && typeof switchPedidoTab === 'function') switchPedidoTab('historico');
    }

    loadZone.style.display = 'none';
    mainEl.style.display = 'block';
    if (typeof applyDeepLinkFilters === 'function') applyDeepLinkFilters();
    setSyncStatus('ok', 'Conectado a la nube. Última actualización: ' + new Date().toLocaleTimeString('es-CO'));
    document.getElementById('hdr-status').textContent = '☁️ Supabase · ' + pedidos.length + ' líneas';
    setTimeout(function() { loadAdjuntosIndex(); }, 0);
  } catch (err) {
    if (mainEl.style.display === 'block') {
      setSyncStatus('error', 'Error al actualizar: ' + err.message);
    } else {
      spinnerEl.style.display = 'none';
      errEl.textContent = '⚠️ ' + err.message;
      errEl.style.display = 'block';
      retryBtn.style.display = 'inline-block';
    }
  }
}

// ── Parse data ──
function rebuildConsecs() {
  rebuildLinesIndex();
  var seen = {};
  pedidos.forEach(function(p) {
    var k = keyOf(p.Nombre_Empresa, p.Consecutivo, p.Cliente);
    if (!seen[k]) seen[k] = {
      Nombre_Empresa: p.Nombre_Empresa, Consecutivo: p.Consecutivo,
      Fecha_Pedido: p.Fecha_Pedido, Fecha_Compromiso: p.Fecha_Compromiso || '',
      Cliente: p.Cliente, NIT: p.NIT,
      Sucursal: p.Sucursal,
      Telefono: p.Telefono, Direccion_Envio: p.Direccion_Envio,
      Comercial: p.Comercial, Municipio: p.Municipio, Departamento: p.Departamento,
      Plazo_Pago: p.Plazo_Pago, Precio_Facturacion: p.Precio_Facturacion, Total_Orden: p.Total_Orden,
      Facturar_A: p.Facturar_A, NIT_Adicional: p.NIT_Adicional,
      Consignacion: p.Consignacion, Bodega_Facturacion: p.Bodega_Facturacion,
      Observaciones: p.Observaciones,
      Historico: p.Historico || false,
      _ModTs: null, _ModTipo: null,
    };
    var pts = p.Fecha_Modificacion_Cant;
    if (pts) {
      var cur = seen[k]._ModTs;
      if (!cur || new Date(pts).getTime() > new Date(cur).getTime()) {
        seen[k]._ModTs = pts;
        seen[k]._ModTipo = p.Tipo_Modificacion_Cant || 'ambos';
      }
    }
  });
  consecs = Object.values(seen).sort(function(a, b) {
    var da = +new Date(a.Fecha_Pedido), db = +new Date(b.Fecha_Pedido);
    return db - da || (b.Consecutivo||0) - (a.Consecutivo||0);
  }).map(function(c, i) { c['N°'] = i + 1; c._idx = i; return c; });
  _cacheConsecsDerivados();
}

function _cacheConsecsDerivados() {
  consecs.forEach(function(c) {
    var lines = getLinesFor(c);
    c._cLines = lines.length;
    c._cStatus = derivedStatus(lines);
    c._cEstado2 = derivedEstado2(lines);
    c._cPct = derivedPct(lines);
    c._cProds = lines.map(function(l) { return (l.Producto || '').trim(); }).filter(Boolean);
    // ── OTD / cumplimiento de entrega ──
    var ult = '';
    lines.forEach(function(l) {
      var f = String(l.Fecha_Ult_Entrega || '').slice(0, 10);
      if (f && f > ult) ult = f;
    });
    c._cUltEntrega = ult;
    c._cCompleta = (c._cStatus === 'Entregado' || c._cStatus === 'Facturado');
    c._cOtd = _otdClasificar({
      fechaCompromiso: c.Fecha_Compromiso,
      fechaUltEntrega: ult,
      completa: c._cCompleta,
      estado2: c._cEstado2
    });
  });
}

// ── Helpers ──
function keyOf(emp, con, cli) { return (emp||'') + '||' + String(con||'').trim() + '||' + (cli||''); }

// ── Modificaciones (server-side + dismissal local por usuario) ──
// El servidor marca cada pedido con Fecha_Modificacion_Cant + Tipo_Modificacion_Cant
// cuando cambia la cantidad pedida o se agregan líneas. Todos los usuarios
// autorizados ven la marca. Cada usuario descarta su vista guardando la
// fecha "vista" en localStorage; si el servidor registra una modificación
// posterior, el resalte reaparece.
var MOD_SEEN_KEY = 'pedidos_mod_vistos_v1';
function _loadModSeen() {
  try { return JSON.parse(localStorage.getItem(MOD_SEEN_KEY) || '{}') || {}; }
  catch (e) { return {}; }
}
function _saveModSeen(m) {
  try { localStorage.setItem(MOD_SEEN_KEY, JSON.stringify(m)); } catch (e) {}
}
function isPedidoModificadoPendiente(key, serverTs) {
  if (!key || !serverTs) return false;
  var dis = _loadModSeen()[key];
  if (!dis) return true;
  return new Date(serverTs).getTime() > new Date(dis).getTime();
}
function dismissPedidoModificado(key, serverTs, ev) {
  if (ev) { ev.stopPropagation(); ev.preventDefault(); }
  if (!key || !serverTs) return;
  var m = _loadModSeen();
  m[key] = serverTs;
  _saveModSeen(m);
  renderTable();
}

function rebuildLinesIndex() {
  _linesIndex = {};
  pedidos.forEach(function(p) {
    var k = keyOf(p.Nombre_Empresa, p.Consecutivo, p.Cliente);
    if (!_linesIndex[k]) _linesIndex[k] = [];
    _linesIndex[k].push(p);
  });
}

function getLinesFor(c) {
  var k = keyOf(c.Nombre_Empresa, c.Consecutivo, c.Cliente);
  return _linesIndex[k] || [];
}

// «Facturado» es una línea entregada que además ya tiene factura: para bloquearla,
// contarla y pintarla vale lo mismo que «Entregado».
function _lineaEntregada(estado) {
  var e = norm(estado || '');
  return e === 'entregado' || e === 'facturado';
}

function derivedStatus(lines) {
  if (!lines.length) return 'Recibido';
  var fac = lines.filter(function(l) { return norm(l.Estado_Entrega) === 'facturado'; }).length;
  var ent = lines.filter(function(l) { return norm(l.Estado_Entrega) === 'entregado'; }).length;
  var ali = lines.filter(function(l) { return norm(l.Estado_Entrega) === 'alistado'; }).length;
  var par = lines.filter(function(l) { return norm(l.Estado_Entrega) === 'parcial'; }).length;
  if (fac === lines.length) return 'Facturado';
  if ((fac + ent) === lines.length) return 'Entregado';
  if ((fac + ent + ali) === lines.length) return 'Alistado';
  if (fac > 0 || ent > 0 || ali > 0 || par > 0) return 'Parcial';
  return 'Recibido';
}

function derivedEstado2(lines) {
  if (!lines.length) return 'Abierto';
  var vals = lines.map(function(l) { return (l.Estado_2 || 'Abierto').trim(); });
  if (vals.indexOf('Anulado') >= 0) return 'Anulado';
  if (vals.indexOf('Pendiente de aprobación') >= 0) return 'Pendiente de aprobación';
  if (vals.indexOf('Bloqueado por cartera') >= 0) return 'Bloqueado por cartera';
  if (vals.indexOf('Entregado por proveedor') >= 0) return 'Entregado por proveedor';
  var allCerrado = vals.every(function(v) { return v === 'Cerrado'; });
  if (allCerrado) return 'Cerrado';
  var allCerradoOrAlistado = vals.every(function(v) { return v === 'Cerrado' || v === 'Alistado'; });
  if (allCerradoOrAlistado) return 'Alistado';
  return 'Abierto';
}

// El estado "Bloqueado por cartera" se gestiona SOLO con el botón 🔒/🔓 (que
// llama a la RPC set_bloqueo_cartera_pedido). En los <select> de Estado 2 de los
// modales se quita como opción seleccionable; si el pedido ya está bloqueado el
// <select> se deshabilita (la opción sigue en el DOM para que .value sea correcto
// al guardar otros campos).
function _gateEstado2Select(sel, actual) {
  if (!sel) return;
  var opt = sel.querySelector('option[value="Bloqueado por cartera"]');
  // "Alistado" ya no es seleccionable manualmente (lo reemplaza el apartado de
  // stock). Solo se muestra si el pedido ya lo tiene, para no perder el valor.
  var optAli = sel.querySelector('option[value="Alistado"]');
  if (optAli) {
    var esAli = actual === 'Alistado';
    optAli.hidden = !esAli;
    optAli.disabled = !esAli;
  }
  // "Pendiente de aprobación" solo se resuelve con los botones ✅/❌ (RPC
  // resolver_aprobacion_pedido); nunca es una opción elegible a mano.
  var optPend = sel.querySelector('option[value="Pendiente de aprobación"]');
  if (optPend) {
    var esPend = actual === 'Pendiente de aprobación';
    optPend.hidden = !esPend;
    optPend.disabled = !esPend;
  }
  if (actual === 'Pendiente de aprobación') {
    if (opt) { opt.hidden = true; opt.disabled = true; }
    sel.disabled = true;
    sel.title = 'Pedido de cliente nuevo: lo aprueba o rechaza Cartera o administración (botones ✅/❌)';
  } else if (actual === 'Bloqueado por cartera') {
    if (opt) { opt.hidden = false; opt.disabled = false; }
    sel.disabled = true;
    sel.title = 'El bloqueo por cartera se gestiona con el botón 🔒/🔓 de la lista de pedidos';
  } else {
    if (opt) { opt.hidden = true; opt.disabled = true; }
    sel.disabled = false;
    sel.title = '';
  }
}

// Bloquear / liberar un pedido por cartera (botón de la columna Acción).
async function toggleBloqueoCartera(idx) {
  var c = consecs[idx];
  if (!c) return;
  if ((c._cEstado2 || 'Abierto') === 'Pendiente de aprobación') {
    showToast('⏳ Pedido pendiente de aprobación: apruébalo o recházalo primero', '#e67e22');
    return;
  }
  var bloqueado = (c._cEstado2 || 'Abierto') === 'Bloqueado por cartera';
  var bloquear = !bloqueado;
  // Se actúa sobre las líneas de ESTE pedido (cliente incluido): empresa +
  // consecutivo no bastan, otro cliente puede compartir el N°.
  var ids = getLinesFor(c).map(function(l) { return l.__row; })
    .filter(function(id) { return id != null; });
  if (!ids.length) { showToast('❌ No se pudieron identificar las líneas del pedido', '#e74c3c'); return; }
  var obs = '';
  if (bloquear) {
    obs = prompt('BLOQUEAR por cartera el pedido #' + c.Consecutivo + ' (' + (c.Cliente || '') + ').\n\nMientras esté bloqueado no se podrá registrar entrega de producto.\n\nEscribe la observación del bloqueo (obligatoria):');
    if (obs === null) return;
    obs = obs.trim();
    if (!obs) { showToast('Indica la observación del bloqueo', '#e74c3c'); return; }
  } else if (!confirm('¿LIBERAR el pedido #' + c.Consecutivo + ' (' + (c.Cliente || '') + ') del bloqueo por cartera?\n\nQuedará en estado "Abierto". La observación del bloqueo queda guardada como historial.')) {
    return;
  }
  try {
    var r = await apiPost({
      action: 'setBloqueoCartera',
      pedido_ids: ids,
      bloquear: bloquear,
      observacion: obs
    });
    if (!r || r.ok === false) throw new Error((r && r.error) || 'Error al actualizar');
    showToast(bloquear ? '🔒 Pedido bloqueado por cartera' : '🔓 Pedido liberado de cartera');

    // Aviso: ofrecer bloquear también al cliente (NO es automático).
    // Solo al bloquear, no al liberar.
    if (bloquear && AUTH.canToggleBloqueoCartera()) {
      var quiere = confirm(
        'El pedido quedó bloqueado por cartera.\n\n' +
        '¿Bloquear también al CLIENTE "' + (c.Cliente || '—') + '"' +
        (c.NIT ? ' (NIT ' + c.NIT + ')' : '') + ' en ' + getSigla(c.Nombre_Empresa) + ' dentro del módulo Clientes?\n\n' +
        'Esto le impedirá crear pedidos NUEVOS en ' + getSigla(c.Nombre_Empresa) + ' hasta que Cartera lo libere. ' +
        'No afecta su relación con las demás empresas del holding, ni los pedidos que ya tiene.'
      );
      if (quiere) {
        try {
          var rc = await apiPost({ action: 'bloquearClientePorNit', nit: c.NIT || '', cliente: c.Cliente || '', empresa: c.Nombre_Empresa || '' });
          if (!rc || rc.ok === false) throw new Error((rc && rc.error) || 'Error');
          if ((rc.updated || 0) > 0) showToast('🔒 Cliente bloqueado por cartera en ' + getSigla(c.Nombre_Empresa) + ' (módulo Clientes)');
          else if ((rc.found || 0) > 0) showToast('El cliente ya estaba bloqueado por cartera en ' + getSigla(c.Nombre_Empresa), '#e67e22');
          else showToast('⚠️ No se encontró un registro de este cliente en Clientes para ' + getSigla(c.Nombre_Empresa) + '; créalo/bloquéalo manualmente allí', '#e67e22');
        } catch (e2) {
          showToast('⚠️ Pedido bloqueado, pero no se pudo bloquear el cliente: ' + (e2.message || e2), '#e67e22');
        }
      }
    }

    await loadFromAPI();
  } catch (err) {
    showToast('❌ ' + (err.message || err), '#e74c3c');
  }
}

// ── Aprobación del pedido de un cliente nuevo ───────────────────────
// El primer pedido manual de un cliente que aún no está en el maestro nace con
// Estado_2 = 'Pendiente de aprobación' (lo fija un trigger en la BD). Solo
// Cartera o administración lo aprueban (→ Abierto) o lo rechazan (→ Anulado, con
// motivo) vía la RPC resolver_aprobacion_pedido.
async function resolverAprobacionPedido(idx, aprobar, desdeDetalle) {
  var c = consecs[idx];
  if (!c) return;
  var ids = getLinesFor(c).map(function(l) { return l.__row; })
    .filter(function(id) { return id != null; });
  if (!ids.length) { showToast('❌ No se pudieron identificar las líneas del pedido', '#e74c3c'); return; }
  var nota = '';
  var ref = '#' + c.Consecutivo + ' (' + (c.Cliente || '') + ')';
  if (aprobar) {
    if (!confirm('¿APROBAR el pedido ' + ref + '?\n\nEs el primer pedido de un cliente nuevo. Al aprobarlo queda en "Abierto" y se le podrá dar trámite.')) return;
  } else {
    nota = prompt('RECHAZAR el pedido ' + ref + '.\n\nQuedará ANULADO. Escribe el motivo del rechazo:');
    if (nota === null) return;
    nota = nota.trim();
    if (!nota) { showToast('Indica el motivo del rechazo', '#e74c3c'); return; }
  }
  try {
    var r = await apiPost({ action: 'resolverAprobacionPedido', pedido_ids: ids, aprobar: aprobar, nota: nota });
    if (!r || r.ok === false) throw new Error((r && r.error) || 'Error al actualizar');
    showToast(aprobar ? '✅ Pedido aprobado: ya se le puede dar trámite' : '❌ Pedido rechazado (Anulado)');
    _notifyCreadorAprobacionPedido(c, aprobar, nota);
    if (desdeDetalle) closeModal();
    await loadFromAPI();
  } catch (err) {
    showToast('❌ ' + (err.message || err), '#e74c3c');
  }
}

// Botones ✅/❌ del banner del modal de detalle.
function resolverAprobacionActivo(aprobar) {
  if (activeIdx === null) return;
  resolverAprobacionPedido(activeIdx, aprobar, true);
}

// Línea de un pedido pendiente de aprobación que Cartera dejó "Revisado – en
// espera" (la observación es la razón por la que todavía no se aprueba). Solo
// aplica mientras el pedido siga pendiente.
function _revisionLinea(lines) {
  return (lines || []).filter(function(x) { return x.Revision_En && (x.Estado_2 || '').trim() === 'Pendiente de aprobación'; })
    .sort(function(a, b) { return String(b.Revision_En).localeCompare(String(a.Revision_En)); })[0] || null;
}
function _revisionHtml(lines) {
  var l = _revisionLinea(lines);
  if (!l) return '';
  return '<strong>⏸ Revisado por Cartera – en espera</strong>' +
    '<div style="margin-top:4px">Cartera ya revisó este pedido pero todavía no lo aprueba. <u>Razón:</u> ' + escHtml(l.Revision_Nota || '(sin observación registrada)') + '</div>' +
    '<div style="margin-top:4px;font-size:0.76rem;color:#6b7280">' + escHtml(l.Revision_Por_Nombre || 'Cartera') +
      (l.Revision_En ? ' · ' + escHtml(_fmtAudTs(l.Revision_En)) : '') + '</div>';
}

// Rastro de la decisión de Cartera/admin (quién, cuándo, nota) en el detalle.
function _aprobacionHtml(lines) {
  var l = (lines || []).filter(function(x) { return x.Aprobacion_Por_Nombre; })[0];
  if (!l) return '';
  var cuando = l.Aprobacion_En ? _fmtAudTs(l.Aprobacion_En) : '';
  return '<div style="margin-top:6px;font-size:0.76rem;color:#92400e">' +
    '✔ Aprobación de cliente nuevo resuelta por <strong>' + escHtml(l.Aprobacion_Por_Nombre) + '</strong>' +
    (cuando ? ' · ' + escHtml(cuando) : '') +
    (l.Aprobacion_Nota ? ' · ' + escHtml(l.Aprobacion_Nota) : '') +
  '</div>';
}

// Observación del bloqueo por cartera (quién, cuándo, por qué). Con
// `activo` = true es la del bloqueo vigente (va en el banner rojo del detalle);
// con false es el historial del último bloqueo ya liberado (pie del detalle).
function _bloqueoObsLinea(lines) {
  return (lines || []).filter(function(x) { return x.Bloqueo_En || x.Bloqueo_Observacion; })[0] || null;
}
function _bloqueoHtml(lines, activo) {
  var l = _bloqueoObsLinea(lines);
  if (!l) return '';
  var quien = l.Bloqueo_Por_Nombre ? ' · bloqueó <strong>' + escHtml(l.Bloqueo_Por_Nombre) + '</strong>' : '';
  var cuando = l.Bloqueo_En ? ' · ' + escHtml(_fmtAudTs(l.Bloqueo_En)) : '';
  var obs = escHtml(l.Bloqueo_Observacion || '(sin observación registrada)');
  if (activo) {
    return '<div style="font-weight:700;margin-bottom:2px">Observación del bloqueo</div>' +
      '<div style="white-space:pre-wrap">' + obs + '</div>' +
      '<div style="font-size:0.74rem;color:#991b1b;margin-top:4px">' + quien.replace(/^ · /, '') + cuando + '</div>';
  }
  var lib = l.Desbloqueo_En
    ? ' · liberó <strong>' + escHtml(l.Desbloqueo_Por_Nombre || '—') + '</strong> · ' + escHtml(_fmtAudTs(l.Desbloqueo_En))
    : '';
  return '<div style="margin-top:6px;font-size:0.76rem;color:#7f1d1d">' +
    '🔓 Último bloqueo por cartera: <em>' + obs + '</em>' + quien + cuando + lib +
  '</div>';
}

// Avisos por la campana (NOTIF): no bloquean el flujo si fallan.
// 1) A todo Cartera y admin cuando nace un pedido pendiente de aprobación.
async function _notifyAprobadoresClienteNuevo(info) {
  if (typeof NOTIF === 'undefined' || !NOTIF.notifyUsers) return;
  try {
    var res = await _sb.rpc('find_aprobadores_cliente_nuevo');
    var ids = (res.data || []).map(function(r) { return r.usuario_id; });
    if (!ids.length) return;
    await NOTIF.notifyUsers({
      para_ids: ids,
      modulo: 'pedidos',
      referencia: String(info.consecutivo || ''),
      titulo: '⏳ Pedido por aprobar (cliente nuevo): ' + info.sigla + ' #' + info.consecutivo + ' — ' + info.cliente,
      mensaje: info.nLineas + ' línea(s) · Total: ' + fmtMoney(info.total) + (info.nit ? ' · NIT ' + info.nit : '')
    });
  } catch (e) { /* silencioso */ }
}

// 1b) Solo a Cartera, a modo informativo: se dio de alta un cliente nuevo desde un
//     pedido que NO necesita aprobación (p.ej. PARCELAR está exceptuada).
async function _notifyCarteraClienteNuevoInfo(info) {
  if (typeof NOTIF === 'undefined' || !NOTIF.notifyUsers || !NOTIF.getDirectorio) return;
  try {
    var dir = await NOTIF.getDirectorio();
    var ids = (dir || [])
      .filter(function(u) { return u.activo && u.rol === 'cartera'; })
      .map(function(u) { return u.id; });
    if (!ids.length) return;
    await NOTIF.notifyUsers({
      para_ids: ids,
      modulo: 'pedidos',
      referencia: String(info.consecutivo || ''),
      titulo: '🆕 Cliente nuevo: ' + info.sigla + ' #' + info.consecutivo + ' — ' + info.cliente,
      mensaje: 'Informativo, no requiere aprobación · ' + info.nLineas + ' línea(s) · Total: ' + fmtMoney(info.total) + (info.nit ? ' · NIT ' + info.nit : '')
    });
  } catch (e) { /* silencioso */ }
}

// Estado_2 que la BD le dio al pedido recién creado (el trigger decide si nace
// 'Pendiente de aprobación'); null si no se pudo leer.
async function _estado2PedidoCreado(empresa, consecutivo, cliente) {
  try {
    var r = await _sb.from('Pedidos').select('Estado_2')
      .eq('Nombre_Empresa', empresa).eq('Consecutivo', String(consecutivo)).eq('Cliente', cliente)
      .order('id', { ascending: false }).limit(1);
    if (r.error || !r.data || !r.data.length) return null;
    return r.data[0].Estado_2 || 'Abierto';
  } catch (e) { return null; }
}

// 2) A quien creó el pedido cuando Cartera/admin lo aprueba o rechaza.
async function _notifyCreadorAprobacionPedido(c, aprobar, nota) {
  if (typeof NOTIF === 'undefined' || !NOTIF.notifyUsers) return;
  try {
    var ln = getLinesFor(c).filter(function(l) { return l.creado_por; })[0];
    if (!ln) return;
    var ref = getSigla(c.Nombre_Empresa) + ' #' + c.Consecutivo + ' — ' + (c.Cliente || '');
    await NOTIF.notifyUsers({
      para_ids: [ln.creado_por],
      modulo: 'pedidos',
      referencia: String(c.Consecutivo || ''),
      titulo: (aprobar ? '✅ Pedido aprobado: ' : '❌ Pedido rechazado: ') + ref,
      mensaje: aprobar
        ? 'Cartera aprobó tu pedido de cliente nuevo; ya se le puede dar trámite.'
        : 'Motivo: ' + (nota || 'sin motivo')
    });
  } catch (e) { /* silencioso */ }
}

// ── Apartados de stock: descomprometer + prioridad ──────────────────

// Otros pedidos que reservan (producto, empresa_stock), enriquecidos con
// plazo / precio / fecha de compromiso (de la línea exacta, por pedido_id) y
// ordenados con los MEJORES CANDIDATOS A LIBERAR primero
// (cmpPrioridadLiberacion). excludeKey = el _keyPed del pedido actual (se omite
// de la lista). Las muestras no llevan _pedKey, así que nunca se excluyen.
function _apartadoCompetencia(producto, empresaStock, excludeKey) {
  var k = _normProdSel(producto) + '||' + norm(empresaStock);
  var out = [];
  (apartadosPorProdEmp[k] || []).forEach(function(r) {
    if (r._pedKey === excludeKey) return;
    if (r._esMuestra) {
      out.push({
        _esMuestra: true, muestra_id: r.muestra_id,
        empresa_pedido: r.empresa_pedido, consecutivo: r.consecutivo,
        empresa_stock: r.empresa_stock || empresaStock,
        cliente: r.cliente || '', cantidad: r.cantidad,
        Plazo_Pago: '', Precio_Facturacion: '', Fecha_Compromiso: r.Fecha_Compromiso || ''
      });
      return;
    }
    var c = _pedidoPorId[r.pedido_id] || null;
    out.push({
      pedido_id: r.pedido_id,
      empresa_pedido: r.empresa_pedido,
      consecutivo: r.consecutivo,
      empresa_stock: r.empresa_stock || empresaStock,
      cliente: r.cliente || (c && c.Cliente) || '',
      cantidad: r.cantidad,
      bonificado: r.bonificado || '',
      Plazo_Pago: c ? (c.Plazo_Pago || '') : '',
      Precio_Facturacion: c ? (c.Precio_Facturacion || '') : '',
      Fecha_Compromiso: c ? (c.Fecha_Compromiso || '') : ''
    });
  });
  out.sort(cmpPrioridadLiberacion);
  return out;
}

// Botón "Descomprometer" de la fila: libera TODO el apartado del pedido.
async function descomprometerPedido(idx) {
  var c = consecs[idx];
  if (!c) return;
  var key = _keyPed(c.Nombre_Empresa, c.Consecutivo, c.Cliente);
  var apaList = apartadosPorPedido[key] || [];
  if (!apaList.length) { showToast('Este pedido no tiene stock apartado', '#e67e22'); return; }

  var totApa = apaList.reduce(function(s, a) { return s + (Number(a.cantidad) || 0); }, 0);
  var contado = esContado(c.Plazo_Pago);
  var _esBonif = function(v) { var s = String(v || '').trim().toLowerCase(); return s === 'sí' || s === 'si'; };
  var hayBonif = apaList.some(function(a) { return _esBonif(a.bonificado); });
  var protegido = contado || hayBonif;
  var hayCreditoEsperando = apaList.some(function(a) {
    return _apartadoCompetencia(a.producto, a.empresa_stock, key).some(function(x) { return !x._esMuestra && !esContado(x.Plazo_Pago) && !_esBonif(x.bonificado); });
  });
  var lineasTxt = apaList.map(function(a) {
    return '  • ' + a.cantidad + ' ud · ' + (a.producto || '') + ' (' + getSigla(a.empresa_stock) + ')' + (_esBonif(a.bonificado) ? ' · BONIFICADO' : '');
  }).join('\n');
  var head = 'Pedido #' + c.Consecutivo + ' — ' + (c.Cliente || '') +
    '\nPlazo: ' + (_normalizePlazo(c.Plazo_Pago) || '—') + '   ·   Precio: ' + (c.Precio_Facturacion || '—');

  if (protegido) {
    var msg = '⚠️  ' + (contado ? 'Este pedido es de CONTADO.' : 'Este pedido tiene línea(s) BONIFICADAS.') +
      ' Grupo protegido.\n\n' + head +
      '\n\nVas a LIBERAR ' + totApa + ' ud de stock apartado:\n' + lineasTxt +
      (hayCreditoEsperando ? '\n\nEse stock puede quedar disponible para un pedido de CRÉDITO.' : '') +
      '\n\n¿Confirmas la liberación?';
    if (!confirm(msg)) return;
    var motivo = (window.prompt('Estás liberando stock de un pedido protegido (Contado / bonificado).\nEscribe el motivo (obligatorio):', '') || '').trim();
    if (!motivo) { showToast('Liberación cancelada: falta el motivo', '#e67e22'); return; }
    await _liberarApartados(c, null, null, motivo);
  } else {
    if (!confirm('¿Descomprometer el pedido #' + c.Consecutivo + ' (' + (c.Cliente || '') + ')?\n\n' + head +
      '\n\nSe liberan ' + totApa + ' ud de stock apartado:\n' + lineasTxt +
      '\n\nVolverá a estar disponible para otros pedidos.')) return;
    await _liberarApartados(c, null, null, '');
  }
}

// Llama a la RPC liberar_apartados_pedido y recarga.
//   pedidoId / empresaStock: null = liberación TOTAL del pedido.
async function _liberarApartados(c, pedidoId, empresaStock, motivo) {
  try {
    // Liberación total: se acota a las líneas de ESTE pedido (cliente incluido).
    // Empresa + consecutivo no bastan: otro cliente puede compartir el N° y sus
    // apartados / OC de traslado no deben tocarse.
    var pedidoIds = null;
    if (pedidoId == null) {
      pedidoIds = getLinesFor(c).map(function(l) { return l.__row; })
        .filter(function(id) { return id != null; });
      if (!pedidoIds.length) throw new Error('No se pudieron identificar las líneas del pedido');
    }
    var r = await apiPost({
      action: 'liberarApartadosPedido',
      empresa: c.Nombre_Empresa,
      consecutivo: c.Consecutivo,
      pedido_ids: pedidoIds,
      pedido_id: (pedidoId != null ? pedidoId : null),
      empresa_stock: (empresaStock != null ? empresaStock : null),
      motivo: motivo || ''
    });
    if (!r || r.ok === false) throw new Error((r && r.error) || 'Error al descomprometer');
    var extra = (r.ocs_anuladas || 0) > 0 ? ' · ' + r.ocs_anuladas + ' OC de traslado anulada(s)' : '';
    showToast('🔓 Stock descomprometido (' + (r.liberados || 0) + ' apartado' + ((r.liberados || 0) === 1 ? '' : 's') + ')' + extra);

    // Si el modal de detalle sigue abierto sobre este pedido, reabrirlo en su
    // nuevo índice tras recargar (consecs se reordena en loadFromAPI).
    var reopenKey = (activeIdx != null && consecs[activeIdx])
      ? keyOf(consecs[activeIdx].Nombre_Empresa, consecs[activeIdx].Consecutivo, consecs[activeIdx].Cliente)
      : null;

    await loadFromAPI();

    if (reopenKey) {
      var ni = consecs.findIndex(function(cc) { return keyOf(cc.Nombre_Empresa, cc.Consecutivo, cc.Cliente) === reopenKey; });
      if (ni >= 0) openDetail(ni);
    }
  } catch (err) {
    showToast('❌ ' + (err.message || err), '#e74c3c');
  }
}

function derivedPct(lines) {
  var totPed = lines.reduce(function(s, l) { return s + (Number(l.Cantidad)||0); }, 0);
  var totEnt = lines.reduce(function(s, l) { return s + (Number(l.Cant_Entregada)||0); }, 0);
  return totPed > 0 ? Math.round(totEnt / totPed * 100) : 0;
}

// ── Multi-select Municipio filter ──
var _muniSelected = [];
var _muniAllOptions = [];

function toggleMuniDropdown(e) {
  if (e) e.stopPropagation();
  var dd = document.getElementById('f-muni-dropdown');
  var tg = document.getElementById('f-muni-toggle');
  var isOpen = dd.classList.contains('open');
  if (isOpen) {
    dd.classList.remove('open');
    tg.classList.remove('open');
  } else {
    dd.classList.add('open');
    tg.classList.add('open');
    var search = document.getElementById('f-muni-search');
    search.value = '';
    filterMuniOptions();
    setTimeout(function() { search.focus(); }, 50);
  }
}

function _closeMuniDropdown() {
  var dd = document.getElementById('f-muni-dropdown');
  var tg = document.getElementById('f-muni-toggle');
  if (dd) dd.classList.remove('open');
  if (tg) tg.classList.remove('open');
}

document.addEventListener('click', function(e) {
  var wrap = document.getElementById('f-muni-wrap');
  if (wrap && !wrap.contains(e.target)) _closeMuniDropdown();
});

function filterMuniOptions() {
  var q = (document.getElementById('f-muni-search').value || '').toLowerCase();
  var opts = document.getElementById('f-muni-options');
  var matches = _muniAllOptions.filter(function(m) {
    return !q || m.toLowerCase().indexOf(q) >= 0;
  });
  if (!matches.length) {
    opts.innerHTML = '<div class="ms-no-results">Sin resultados</div>';
    return;
  }
  opts.innerHTML = matches.map(function(m, i) {
    var checked = _muniSelected.indexOf(m) >= 0;
    return '<label class="ms-opt' + (checked ? ' selected' : '') + '" data-muni-idx="' + i + '" onclick="_onMuniOptClick(this, event)">' +
      '<input type="checkbox"' + (checked ? ' checked' : '') + '>' +
      '<span>' + escHtml(m) + '</span></label>';
  }).join('');
  opts._muniMatches = matches;
}

function _onMuniOptClick(el, e) {
  if (e) e.stopPropagation();
  var idx = Number(el.getAttribute('data-muni-idx'));
  var opts = document.getElementById('f-muni-options');
  var val = (opts._muniMatches || [])[idx];
  if (!val) return;
  var si = _muniSelected.indexOf(val);
  if (si >= 0) _muniSelected.splice(si, 1);
  else _muniSelected.push(val);
  _renderMuniToggle();
  filterMuniOptions();
  currentPage = 1;
  renderTable();
}

function _removeMuniByIdx(i, e) {
  if (e) { e.stopPropagation(); e.preventDefault(); }
  _muniSelected.splice(i, 1);
  _renderMuniToggle();
  filterMuniOptions();
  currentPage = 1;
  renderTable();
}

function _renderMuniToggle() {
  var tg = document.getElementById('f-muni-toggle');
  var ph = document.getElementById('f-muni-placeholder');
  if (!_muniSelected.length) {
    if (ph) ph.style.display = '';
    var chips = tg.querySelectorAll('.ms-chip,.ms-more');
    for (var i = 0; i < chips.length; i++) chips[i].remove();
    return;
  }
  if (ph) ph.style.display = 'none';
  var html = '';
  var show = Math.min(_muniSelected.length, 2);
  for (var i = 0; i < show; i++) {
    html += '<span class="ms-chip">' + escHtml(_muniSelected[i]) + '<span class="ms-chip-x" onclick="_removeMuniByIdx(' + i + ', event)">&times;</span></span>';
  }
  if (_muniSelected.length > 2) {
    html += '<span class="ms-more">+' + (_muniSelected.length - 2) + '</span>';
  }
  tg.innerHTML = '<span class="ms-placeholder" id="f-muni-placeholder" style="display:none">Todos</span>' + html;
}

function _renderMuniOptions() {
  var search = document.getElementById('f-muni-search');
  if (search) search.value = '';
  filterMuniOptions();
}

// ── Filters ──
var filtersAttached = false;
function populateFilters() {
  var emps = []; var clis = []; var coms = []; var prods = {}; var munis = [];
  consecs.forEach(function(c) {
    if (c.Nombre_Empresa && emps.indexOf(c.Nombre_Empresa) < 0) emps.push(c.Nombre_Empresa);
    if (c.Cliente && clis.indexOf(c.Cliente) < 0) clis.push(c.Cliente);
    var com = (c.Comercial || '').trim();
    if (com && coms.indexOf(com) < 0) coms.push(com);
    var mun = (c.Municipio || '').trim();
    if (mun && munis.indexOf(mun) < 0) munis.push(mun);
    (c._cProds || []).forEach(function(p) { if (p) prods[p] = 1; });
  });
  emps.sort(); clis.sort(); coms.sort(function(a, b) { return a.localeCompare(b, 'es'); });
  munis.sort(function(a, b) { return a.localeCompare(b, 'es'); });
  var prodList = Object.keys(prods).sort(function(a, b) { return a.localeCompare(b, 'es'); });
  var fe = document.getElementById('f-emp');
  var fc = document.getElementById('f-cli');
  var fcom = document.getElementById('f-com');
  var fp = document.getElementById('f-prod');
  var prevEmp = fe.value;
  var prevCli = fc.value;
  var prevCom = fcom ? fcom.value : '';
  var prevProd = fp ? fp.value : '';
  fe.innerHTML = '<option value="">Todas</option>' + emps.map(function(e) { return '<option value="' + escHtml(e) + '">' + escHtml(getSigla(e)) + ' — ' + escHtml(e) + '</option>'; }).join('');
  document.getElementById('dl-f-cli').innerHTML = clis.map(function(c) { return '<option value="' + escHtml(c) + '">'; }).join('');
  if (fcom) fcom.innerHTML = '<option value="">Todos</option>' + coms.map(function(c) { return '<option value="' + escHtml(c) + '">' + escHtml(c) + '</option>'; }).join('');
  var dlProd = document.getElementById('dl-f-prod');
  if (dlProd) dlProd.innerHTML = prodList.map(function(p) { return '<option value="' + escHtml(p) + '">'; }).join('');
  _muniAllOptions = munis;
  _renderMuniOptions();
  if (prevEmp) fe.value = prevEmp;
  if (prevCli) fc.value = prevCli;
  if (fcom && prevCom) fcom.value = prevCom;
  if (fp && prevProd) fp.value = prevProd;
  if (!filtersAttached) {
    function onFilterChange() { currentPage = 1; renderTable(); }
    ['f-emp','f-com','f-cli','f-est','f-est2','f-otd','f-prod','f-fec-desde','f-fec-hasta','f-mostrar-historicos'].forEach(function(id) {
      var el = document.getElementById(id);
      if (!el) return;
      el.addEventListener('change', onFilterChange);
    });
    var fTxt = document.getElementById('f-txt');
    if (fTxt) fTxt.addEventListener('input', debounce(onFilterChange, 300));
    filtersAttached = true;
  }
}

// Ámbito de la vista de órdenes: 'activos' (Recibido/Parcial + Estado 2 Abierto o
// Bloqueado por cartera) o 'historico' (el resto, solo consulta)
var pedidoScope = 'activos';
var _initialTabSet = false;

function esPedidoActivo(c) {
  var st = c._cStatus || 'Recibido';
  var e2 = c._cEstado2 || 'Abierto';
  // Los pedidos frenados por cartera siguen siendo gestión activa: se quedan en
  // "Activos" hasta que Cartera los libere o se cierren.
  var enGestion = e2 === 'Abierto' || e2 === 'Bloqueado por cartera' || e2 === 'Pendiente de aprobación';
  return enGestion && (st === 'Recibido' || st === 'Parcial');
}

// opts.cargasHist = true: la pestaña "Cargas históricas" (ver renderCargasHist)
// reutiliza los filtros globales pero ignora el ámbito Activos/Histórico y la
// casilla "Mostrar cargas históricas"; en su lugar aplica el filtro de origen.
function filtered(opts) {
  var chMode = !!(opts && opts.cargasHist);
  var fe = document.getElementById('f-emp').value;
  var fcomEl = document.getElementById('f-com');
  var fcom = fcomEl ? fcomEl.value : '';
  var fc = document.getElementById('f-cli').value;
  var fs = document.getElementById('f-est').value;
  var fs2 = document.getElementById('f-est2').value;
  var fOtdEl = document.getElementById('f-otd');
  var fOtd = fOtdEl ? fOtdEl.value : '';
  var fpEl = document.getElementById('f-prod');
  var fp = fpEl ? fpEl.value.trim().toLowerCase() : '';
  var fdEl = document.getElementById('f-fec-desde');
  var fhEl = document.getElementById('f-fec-hasta');
  var fdesde = fdEl ? fdEl.value : '';   // ISO YYYY-MM-DD
  var fhasta = fhEl ? fhEl.value : '';
  var ft = document.getElementById('f-txt').value.toLowerCase();
  var fmunis = _muniSelected.slice();
  var fMostrarHist = document.getElementById('f-mostrar-historicos');
  var mostrarHistoricos = !!(fMostrarHist && fMostrarHist.checked);
  return consecs.filter(function(c) {
    if (chMode) { if (!_chOrigenOk(c)) return false; }
    else if (!mostrarHistoricos && c.Historico) return false;
    if (fe && c.Nombre_Empresa !== fe) return false;
    if (fcom && (c.Comercial||'').trim() !== fcom) return false;
    if (fc && (c.Cliente||'').toLowerCase().indexOf(fc.toLowerCase()) < 0) return false;
    if (fmunis.length && fmunis.indexOf((c.Municipio||'').trim()) < 0) return false;
    if (fdesde || fhasta) {
      // Fecha_Pedido puede venir como 'YYYY-MM-DD' o ISO con hora; comparar por prefijo YYYY-MM-DD.
      var fp10 = String(c.Fecha_Pedido || '').slice(0, 10);
      if (!fp10) return false;
      if (fdesde && fp10 < fdesde) return false;
      if (fhasta && fp10 > fhasta) return false;
    }
    if (fp) {
      var prods = c._cProds || [];
      var any = prods.some(function(p) { return p.toLowerCase().indexOf(fp) >= 0; });
      if (!any) return false;
    }
    if (!chMode) {
      var esActivo = esPedidoActivo(c);
      if (pedidoScope === 'activos' && !esActivo) return false;
      if (pedidoScope === 'historico' && esActivo) return false;
    }
    var est = c._cStatus || 'Recibido';
    if (fs && norm(est) !== norm(fs)) return false;
    if (fs2) { var e2 = c._cEstado2 || 'Abierto'; if (e2 !== fs2) return false; }
    if (fOtd && (c._cOtd ? c._cOtd.clase : 'sin_compromiso') !== fOtd) return false;
    if (ft) {
      var hay = [c.Cliente, String(c.Consecutivo), getSigla(c.Nombre_Empresa), c.Comercial].join(' ').toLowerCase();
      if (hay.indexOf(ft) < 0) return false;
    }
    return true;
  });
}

function clearFilters() {
  document.getElementById('f-emp').value = '';
  var fcomEl = document.getElementById('f-com');
  if (fcomEl) fcomEl.value = '';
  document.getElementById('f-cli').value = '';
  document.getElementById('f-est').value = '';
  document.getElementById('f-est2').value = '';
  var fOtd = document.getElementById('f-otd'); if (fOtd) fOtd.value = '';
  document.getElementById('f-txt').value = '';
  var fp = document.getElementById('f-prod');   if (fp) fp.value = '';
  var fd = document.getElementById('f-fec-desde'); if (fd) fd.value = '';
  var fh = document.getElementById('f-fec-hasta'); if (fh) fh.value = '';
  var fMostrarHistClr = document.getElementById('f-mostrar-historicos'); if (fMostrarHistClr) fMostrarHistClr.checked = false;
  var chOrClr = document.getElementById('ch-f-origen'); if (chOrClr) chOrClr.value = '';
  _muniSelected = [];
  _renderMuniToggle();
  _renderMuniOptions();
  currentPage = 1;
  renderTable();
}

// ── Pagination ──
var currentPage = 1;
var pageSize = 25;

function goToPage(p) {
  currentPage = p;
  renderTable();
  var card = document.querySelector('#panel-ordenes .card');
  if (card) card.scrollIntoView({ behavior: 'smooth', block: 'start' });
}

function changePageSize(val) {
  pageSize = Number(val) || 25;
  currentPage = 1;
  renderTable();
}

function renderPagination(totalRows) {
  var el = document.getElementById('pagination');
  if (!el) return;
  var totalPages = Math.ceil(totalRows / pageSize);
  if (totalPages <= 1) { el.innerHTML = ''; return; }

  var start = (currentPage - 1) * pageSize + 1;
  var end = Math.min(currentPage * pageSize, totalRows);
  var html = '<span class="pg-info">' + start + '–' + end + ' de ' + totalRows + '</span>';

  html += '<button ' + (currentPage <= 1 ? 'disabled' : 'onclick="goToPage(1)"') + ' title="Primera">«</button>';
  html += '<button ' + (currentPage <= 1 ? 'disabled' : 'onclick="goToPage(' + (currentPage - 1) + ')"') + ' title="Anterior">‹</button>';

  var range = [];
  if (totalPages <= 7) {
    for (var i = 1; i <= totalPages; i++) range.push(i);
  } else {
    range.push(1);
    if (currentPage > 3) range.push('...');
    for (var i = Math.max(2, currentPage - 1); i <= Math.min(totalPages - 1, currentPage + 1); i++) range.push(i);
    if (currentPage < totalPages - 2) range.push('...');
    range.push(totalPages);
  }
  range.forEach(function(p) {
    if (p === '...') { html += '<span class="pg-ellipsis">…</span>'; return; }
    html += '<button class="' + (p === currentPage ? 'pg-active' : '') + '" onclick="goToPage(' + p + ')">' + p + '</button>';
  });

  html += '<button ' + (currentPage >= totalPages ? 'disabled' : 'onclick="goToPage(' + (currentPage + 1) + ')"') + ' title="Siguiente">›</button>';
  html += '<button ' + (currentPage >= totalPages ? 'disabled' : 'onclick="goToPage(' + totalPages + ')"') + ' title="Última">»</button>';

  html += '<select onchange="changePageSize(this.value)">';
  [25, 50, 100].forEach(function(n) {
    html += '<option value="' + n + '"' + (pageSize === n ? ' selected' : '') + '>' + n + ' / pág</option>';
  });
  html += '</select>';

  el.innerHTML = html;
}

// ── Render table ──
function renderTable() {
  var rows = applySort(filtered());
  var sRec = 0, sPar = 0, sEnt = 0;
  consecs.forEach(function(c) {
    var st = c._cStatus || 'Recibido', e2 = c._cEstado2 || 'Abierto';
    var enGestion = e2 === 'Abierto' || e2 === 'Bloqueado por cartera' || e2 === 'Pendiente de aprobación';
    if (st === 'Recibido' && enGestion) sRec++;
    else if (st === 'Parcial' && enGestion) sPar++;
    if (_lineaEntregada(st) || ((st === 'Recibido' || st === 'Parcial') && e2 === 'Cerrado')) sEnt++;
  });
  document.getElementById('s-rec').textContent = sRec;
  document.getElementById('s-par').textContent = sPar;
  document.getElementById('s-ent').textContent = sEnt;
  document.getElementById('s-tot').textContent = consecs.length;

  var totalRows = rows.length;
  var totalPages = Math.ceil(totalRows / pageSize) || 1;
  if (currentPage > totalPages) currentPage = totalPages;
  document.getElementById('row-ct').textContent = '(' + totalRows + ' mostradas)';

  var histTotalCard = document.getElementById('s-hist-total-card');
  if (histTotalCard) {
    if (pedidoScope === 'historico') {
      var sumaTotalOrden = rows.reduce(function(s, c) { return s + (Number(c.Total_Orden) || 0); }, 0);
      document.getElementById('s-hist-total').textContent = fmtMoney(sumaTotalOrden);
      histTotalCard.style.display = '';
    } else {
      histTotalCard.style.display = 'none';
    }
  }
  var ordTitle = document.getElementById('ord-title');
  if (ordTitle) ordTitle.textContent = pedidoScope === 'historico' ? 'Histórico de pedidos (consulta)' : 'Órdenes activas';

  renderHeader();

  // Antes del return temprano de abajo: si la pestaña Cargas históricas está
  // abierta debe refrescarse aunque el ámbito Activos/Histórico quede vacío.
  var chPanel = document.getElementById('panel-cargashist');
  if (chPanel && chPanel.style.display !== 'none') renderCargasHist();

  var tbody = document.getElementById('t-body');
  if (!rows.length) {
    tbody.innerHTML = '<tr><td colspan="15"><div class="empty">No hay órdenes con los filtros seleccionados.</div></td></tr>';
    renderPagination(0);
    return;
  }

  var startIdx = (currentPage - 1) * pageSize;
  var pageRows = rows.slice(startIdx, startIdx + pageSize);

  tbody.innerHTML = pageRows.map(function(c) {
    var est = c._cStatus || 'Recibido';
    var est2 = c._cEstado2 || 'Abierto';
    var pct = c._cPct || 0;
    var lineCount = c._cLines || 0;
    var badge = est === 'Recibido' ? 'b-rec' : est === 'Parcial' ? 'b-par' : est === 'Alistado' ? 'b-alistado' : est === 'Facturado' ? 'b-fac' : 'b-ent';
    var badge2 = est2 === 'Abierto' ? 'b-abierto' : est2 === 'Alistado' ? 'b-alistado' : est2 === 'Cerrado' ? 'b-cerrado' : est2 === 'Bloqueado por cartera' ? 'b-bloqueado' : est2 === 'Pendiente de aprobación' ? 'b-pendiente-aprob' : est2 === 'Entregado por proveedor' ? 'b-entregado-prov' : 'b-anulado';
    var done = _lineaEntregada(est) || est === 'Alistado';
    var idx = c._idx;
    var rowKey = keyOf(c.Nombre_Empresa, c.Consecutivo, c.Cliente);
    var modPend = isPedidoModificadoPendiente(rowKey, c._ModTs);
    var bloqCartera = est2 === 'Bloqueado por cartera';
    var pendAprob = est2 === 'Pendiente de aprobación';
    var _bqLn = bloqCartera ? _bloqueoObsLinea(getLinesFor(c)) : null;
    var bqObsHtml = (_bqLn && _bqLn.Bloqueo_Observacion)
      ? '<div title="' + escHtml(_bqLn.Bloqueo_Observacion) + '" style="font-size:0.68rem;color:#b91c1c;max-width:150px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;margin-top:2px">💬 ' + escHtml(_bqLn.Bloqueo_Observacion) + '</div>'
      : '';
    // "Revisado – en espera": Cartera ya lo miró pero aún no lo aprueba (sigue pendiente).
    var _revLn = pendAprob ? _revisionLinea(getLinesFor(c)) : null;
    if (_revLn) {
      badge2 = 'b-revision-espera';
      bqObsHtml = '<div class="rev-nota" title="' + escHtml(_revLn.Revision_Nota || '') + '">💬 ' + escHtml(_revLn.Revision_Nota || '') + '</div>';
    }
    var otd = c._cOtd || { clase: 'sin_compromiso', dias: null };
    var _apaListRow = apartadosPorPedido[_keyPed(c.Nombre_Empresa, c.Consecutivo, c.Cliente)] || [];
    var _trCls = [];
    if (modPend) _trCls.push('row-modificada');
    if (bloqCartera) _trCls.push('row-bloqueada-cartera');
    if (pendAprob) _trCls.push('row-pendiente-aprobacion');
    if (otd.clase === 'atrasado') _trCls.push('row-atrasada');
    if (_apaListRow.length && !bloqCartera && !pendAprob) _trCls.push('row-apartada');
    var trClass = _trCls.length ? ' class="' + _trCls.join(' ') + '"' : '';
    var modBadge = '';
    if (modPend) {
      var tipo = c._ModTipo || 'ambos';
      var modLabel = tipo === 'linea_nueva' ? 'NUEVO' : tipo === 'cantidad' ? 'CANT.' : 'MOD.';
      var modTitle = tipo === 'linea_nueva'
        ? 'Se agregó una línea nueva a este pedido — clic para descartar'
        : tipo === 'cantidad'
          ? 'Se modificó la cantidad pedida — clic para descartar'
          : 'Se modificó cantidad y se agregaron líneas — clic para descartar';
      var keyAttr = escHtml(rowKey).replace(/&#39;/g, "\\'");
      var tsAttr = escHtml(String(c._ModTs)).replace(/&#39;/g, "\\'");
      modBadge = '<span class="mod-badge" title="' + modTitle + '" onclick="dismissPedidoModificado(\'' + keyAttr + '\', \'' + tsAttr + '\', event)">✏️ ' + modLabel + '</span>';
    }
    var solList = _solicitudesCompraDe(c);
    var solBadge = '';
    if (solList.length > 0) {
      var solTitle = solList.length === 1
        ? '1 solicitud de compra pendiente — legalizar la OC en Órdenes para poder emitir la remisión'
        : solList.length + ' solicitudes de compra pendientes — legalizar las OC en Órdenes para poder emitir la remisión';
      solBadge = '<span class="sol-badge" title="' + solTitle + '">🛒 ' + solList.length + '</span>';
    }
    var apaList = _apaListRow;
    var apaBadge = '';
    if (apaList.length > 0) {
      var apaTot = apaList.reduce(function(s, a) { return s + (Number(a.cantidad) || 0); }, 0);
      apaBadge = '<span class="apartado-badge" title="' + apaList.length + ' línea(s) con stock apartado sin remisionar (' + apaTot + ' ud). Reduce el disponible de otros pedidos; se libera con «Descomprometer».">🔒 Apartado</span>';
    }
    return '<tr' + trClass + '>' +
      '<td style="color:#718096;font-size:0.78rem">' + escHtml(c['N°']||'') + '</td>' +
      '<td title="' + escHtml(c.Nombre_Empresa||'') + '"><span class="sigla-badge ' + getSiglaClass(c.Nombre_Empresa) + '">' + escHtml(getSigla(c.Nombre_Empresa)) + '</span></td>' +
      '<td style="text-align:center;font-weight:700">' + escHtml(c.Consecutivo||'') + modBadge + solBadge + apaBadge + '<span class="adjunto-badge-cell" data-adj-key="' + escHtml(getSigla(c.Nombre_Empresa)) + '_' + escHtml(c.Consecutivo) + '_' + sanitizeForPath(c.Cliente) + '"></span></td>' +
      '<td style="max-width:170px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap" title="' + escHtml(c.Cliente||'') + '">' + escHtml(c.Cliente||'—') + '</td>' +
      '<td style="white-space:nowrap;font-size:0.78rem">' + fmtDate(c.Fecha_Pedido) + '</td>' +
      '<td style="white-space:nowrap;font-size:0.78rem">' +
        (c.Fecha_Compromiso
          ? fmtDate(c.Fecha_Compromiso) + (otd.clase !== 'sin_compromiso' ? ' ' + _otdBadgeHtml(otd.clase, otd.dias) : '')
          : '<span style="color:#cbd5e0">—</span>') +
      '</td>' +
      (function() {
        if (!_mostrarDias(c)) return '<td style="text-align:center;color:#cbd5e0">—</td>';
        var d = _diasDesdePedido(c.Fecha_Pedido);
        if (d == null) return '<td style="text-align:center;color:#cbd5e0">—</td>';
        // Semaforo: <=3 verde, 4-7 amarillo, >7 rojo. Solo pinta si es pertinente.
        var bg = d <= 3 ? '#dcfce7' : d <= 7 ? '#fef3c7' : '#fee2e2';
        var fg = d <= 3 ? '#166534' : d <= 7 ? '#92400e' : '#991b1b';
        var title = 'Días hábiles transcurridos desde la fecha del pedido';
        return '<td style="text-align:center"><span title="' + title + '" style="background:' + bg + ';color:' + fg + ';padding:2px 9px;border-radius:12px;font-size:0.78rem;font-weight:700">' + d + ' dh</span></td>';
      })() +
      '<td style="font-size:0.78rem">' + escHtml(c.Comercial||'—') + '</td>' +
      '<td style="font-size:0.78rem;white-space:nowrap">' + escHtml(c.Municipio||'—') + '</td>' +
      '<td class="money">' + fmtMoney(c.Total_Orden) + '</td>' +
      '<td style="text-align:center">' +
        (lineCount ? '<span style="background:#e8f4fb;color:#1a5276;padding:2px 9px;border-radius:12px;font-size:0.75rem;font-weight:700">' + lineCount + '</span>' : '<span class="tag-sin">—</span>') +
      '</td>' +
      '<td><div class="prog"><div class="prog-bar"><div class="prog-fill" style="width:' + pct + '%"></div></div><div class="prog-pct">' + pct + '%</div></div></td>' +
      '<td><span class="badge ' + badge + '">' + escHtml(est) + '</span></td>' +
      '<td><span class="badge ' + badge2 + '"' + (_revLn ? ' title="Revisado por ' + escHtml((_revLn.Revision_Por_Nombre || 'Cartera') + (_revLn.Revision_En ? ' · ' + _fmtAudTs(_revLn.Revision_En) : '')) + '"' : '') + '>' +
        escHtml(_revLn ? '⏸ Revisado – en espera' : est2) + '</span>' + bqObsHtml + '</td>' +
      '<td><div style="display:flex;gap:6px;align-items:center">' +
        '<button class="btn-ver ' + (done?'done':'') + '" onclick="openDetail(' + idx + ')">' +
          (lineCount === 0 ? '👁 Ver' : done ? '✓ Entregado' : '📦 Ver pedido') +
        '</button>' +
        (AUTH.canEdit() && pedidoScope === 'activos' ? '<button class="btn-edit" onclick="openEdit(' + idx + ')" title="Editar pedido">✏️</button>' : '') +
        (AUTH.canDeleteIn('pedidos') && pedidoScope === 'activos' ? '<button class="btn-del" onclick="openDelete(' + idx + ')" title="Eliminar pedido">🗑️</button>' : '') +
        (AUTH.canApproveNuevoCliente() && pendAprob
          ? '<button class="btn-aprobar-pedido" onclick="resolverAprobacionPedido(' + idx + ', true)" title="Aprobar el pedido de este cliente nuevo">✅ Aprobar</button>'
            + '<button class="btn-rechazar-pedido" onclick="resolverAprobacionPedido(' + idx + ', false)" title="Rechazar el pedido (queda Anulado)">❌ Rechazar</button>'
          : '') +
        (AUTH.canToggleBloqueoCartera() && (pedidoScope === 'activos' || bloqCartera) && est2 !== 'Anulado' && !pendAprob
          ? '<button onclick="toggleBloqueoCartera(' + idx + ')" title="' + (bloqCartera ? 'Liberar el pedido del bloqueo por cartera' : 'Bloquear el pedido por cartera') + '" '
            + 'style="border:1px solid ' + (bloqCartera ? '#16a34a' : '#dc2626') + ';background:' + (bloqCartera ? '#f0fdf4' : '#fef2f2') + ';color:' + (bloqCartera ? '#15803d' : '#b91c1c') + ';border-radius:6px;padding:3px 8px;cursor:pointer;font-size:0.78rem;font-weight:700;white-space:nowrap">'
            + (bloqCartera ? '🔓 Liberar' : '🔒 Cartera') + '</button>'
          : '') +
        (AUTH.canDescomprometer() && apaList.length > 0 && est2 !== 'Anulado'
          ? '<button onclick="descomprometerPedido(' + idx + ')" title="Liberar el stock apartado de este pedido — vuelve a estar disponible para otros pedidos" '
            + 'style="border:1px solid #b45309;background:#fffbeb;color:#b45309;border-radius:6px;padding:3px 8px;cursor:pointer;font-size:0.78rem;font-weight:700;white-space:nowrap">🔓 Descomprometer</button>'
          : '') +
      '</div></td>' +
    '</tr>';
  }).join('');

  renderPagination(totalRows);
  updateAdjuntosBadges();
  _renderOtdBanner();
  _renderPendAprobBanner();

  var detPanel = document.getElementById('panel-detalle');
  if (detPanel && detPanel.style.display !== 'none') renderDetalle();
}

// ── Aviso de cumplimiento (in-app, computado en cliente) ──
function _renderOtdBanner() {
  var el = document.getElementById('otd-banner');
  if (!el) return;
  var atrasados = 0, porVencer = 0;
  consecs.forEach(function(c) {
    if (!esPedidoActivo(c)) return;
    var o = c._cOtd || {};
    if (o.clase === 'atrasado') atrasados++;
    else if (o.clase === 'en_plazo' && o.dias != null && o.dias <= 2) porVencer++;
  });
  if (!atrasados && !porVencer) { el.style.display = 'none'; return; }
  var parts = [];
  if (atrasados) parts.push(atrasados + ' pedido' + (atrasados === 1 ? '' : 's') + ' atrasado' + (atrasados === 1 ? '' : 's'));
  if (porVencer) parts.push(porVencer + ' vence' + (porVencer === 1 ? '' : 'n') + ' en ≤2 días');
  document.getElementById('otd-banner-text').textContent = parts.join(' · ') + ' (vs fecha de compromiso)';
  el.style.display = 'flex';
}

// Contador para Cartera/admin: pedidos de cliente nuevo esperando aprobación.
function _renderPendAprobBanner() {
  var el = document.getElementById('pend-aprob-banner');
  if (!el) return;
  if (!AUTH.canApproveNuevoCliente()) { el.style.display = 'none'; return; }
  var n = consecs.filter(function(c) { return (c._cEstado2 || 'Abierto') === 'Pendiente de aprobación'; }).length;
  if (!n) { el.style.display = 'none'; return; }
  document.getElementById('pend-aprob-banner-text').textContent =
    n + ' pedido' + (n === 1 ? '' : 's') + ' de cliente nuevo pendiente' + (n === 1 ? '' : 's') + ' de aprobación';
  el.style.display = 'flex';
}

function _verPendientesAprobacion() {
  if (pedidoScope !== 'activos' && typeof switchPedidoTab === 'function') switchPedidoTab('activos');
  var f = document.getElementById('f-est2');
  if (f) { f.value = 'Pendiente de aprobación'; currentPage = 1; renderTable(); }
  var tbl = document.getElementById('t-body');
  if (tbl) tbl.scrollIntoView({ behavior: 'smooth', block: 'start' });
}

function _verAtrasados() {
  if (pedidoScope !== 'activos' && typeof switchPedidoTab === 'function') switchPedidoTab('activos');
  var f = document.getElementById('f-otd');
  if (f) { f.value = 'atrasado'; currentPage = 1; renderTable(); }
  var tbl = document.getElementById('t-body');
  if (tbl) tbl.scrollIntoView({ behavior: 'smooth', block: 'start' });
}

// ── Detail Modal ──
async function openDetail(idx) {
  activeIdx = idx;
  var c = consecs[idx];
  var lines = getLinesFor(c);

  // Cargar snapshot de existencias para poblar los selectores de empresa origen.
  // No bloqueamos la apertura si falla; simplemente el selector queda vacío.
  var _acP = [];
  if (!productosCache) _acP.push(apiGet('getMaestroProductos').then(function(r) { if (r.ok) productosCache = r.productos || []; }).catch(function() { productosCache = []; }));
  if (!listaPreciosCache) _acP.push(apiGet('getListaPrecios').then(function(r) { if (r.ok) listaPreciosCache = r.precios || []; }).catch(function() { listaPreciosCache = []; }));
  try { existSnapshot = await Existencias.loadSnapshot(); }
  catch (e) { existSnapshot = null; console.warn('No se pudo cargar existencias:', e); }
  // Los apartados del panel «Stock ya apartado para este pedido» se leyeron al cargar la
  // página; si una OC se legalizó después, su reserva nueva no estaría. Se rearman con la
  // lectura fresca de existencias.
  _reconstruirApartadosDesdeSnapshot(existSnapshot);
  // Igual con las OC sin legalizar de cada línea: se releen para que el tope sea el de ahora.
  await _refrescarOCEnCamino(lines.map(function(l) { return l.__row; }).filter(Boolean));
  if (_acP.length) await Promise.all(_acP);
  _mergePreciosEmbedded();

  // Cargar datos de factura de entregas existentes (por remisión).
  var _facturaMap = {};
  try {
    var lineIds = lines.map(function(l) { return l.__row; }).filter(Boolean);
    if (lineIds.length) {
      var epRes = await _sb.from('EntregasPedido').select('pedido_id,remision,num_factura,fecha_factura').in('pedido_id', lineIds);
      if (epRes.data) epRes.data.forEach(function(r) {
        if ((r.num_factura || '').trim() || (r.fecha_factura || '').trim()) {
          _facturaMap[r.remision] = { num_factura: r.num_factura || '', fecha_factura: r.fecha_factura || '' };
        }
      });
    }
  } catch (e) { console.warn('No se pudo cargar factura de entregas:', e); }
  window._facturaMapDetail = _facturaMap;
  window._facturaGuardadaDetail = Object.assign({}, _facturaMap); // lo que está en la base

  document.getElementById('m-titulo').textContent = '[' + getSigla(c.Nombre_Empresa) + '] ' + (c.Nombre_Empresa||'—') + ' · Orden #' + (c.Consecutivo||'');
  document.getElementById('md-cliente').value = c.Cliente || '';
  document.getElementById('md-nit').value = c.NIT || '';
  document.getElementById('md-fecha-pedido').value = toDateInput(c.Fecha_Pedido);
  document.getElementById('md-compromiso').value = toDateInput(c.Fecha_Compromiso) || addDiasHabiles(c.Fecha_Pedido, PLAZO_COMPROMISO_DIAS_HABILES);
  document.getElementById('md-comercial').value = c.Comercial || '';
  document.getElementById('md-municipio').value = c.Municipio || '';
  document.getElementById('md-departamento').value = c.Departamento || '';
  document.getElementById('md-telefono').value = c.Telefono || '';
  document.getElementById('md-direccion').value = c.Direccion_Envio || '';
  document.getElementById('md-plazo').value = c.Plazo_Pago || '';
  document.getElementById('md-precio').value = c.Precio_Facturacion || '';
  document.getElementById('md-facturar-a').value = c.Facturar_A || c.Cliente || '';
  document.getElementById('md-nit-adicional').value = c.NIT_Adicional || '';
  _populateSucursalDL(c.Cliente);
  document.getElementById('md-sucursal').value = c.Sucursal || '';
  document.getElementById('md-consignacion').value = c.Consignacion || 'No';
  document.getElementById('md-bodega-facturacion').value = _normBodegaFacturacion(c.Bodega_Facturacion || '');
  _toggleBodegaField('md', c.Nombre_Empresa);
  var _mdEsTraslado = !!c.Bodega_Consignacion_Id;
  _toggleTrasladoFields('md', _mdEsTraslado);
  if (_mdEsTraslado) populateBodegaDestinoSelect('md', c.Nombre_Empresa, c.Bodega_Consignacion_Id);
  document.getElementById('md-estado2').value = derivedEstado2(lines);
  _gateEstado2Select(document.getElementById('md-estado2'), derivedEstado2(lines));

  // Pedido anulado: aviso puramente informativo (no bloquea botones ni
  // campos, a diferencia del bloqueo por cartera). Cascada a cada mención
  // de remisión en las líneas (ver renderEntregasHTML / renderFacturaRemisiones).
  _detailPedidoAnulado = derivedEstado2(lines) === 'Anulado';
  var _anulBanner = document.getElementById('md-anulado');
  if (_anulBanner) _anulBanner.style.display = _detailPedidoAnulado ? 'block' : 'none';

  // Pedido bloqueado por cartera: se avisa en un banner y NO se permite
  // registrar entrega de producto (se ocultan la barra de entrega y los
  // selectores de asignación; el guardado de entregas queda vetado).
  _detailPendienteAprobacion = derivedEstado2(lines) === 'Pendiente de aprobación';
  _detailBloqueadoCartera = _detailPendienteAprobacion || derivedEstado2(lines) === 'Bloqueado por cartera';
  var _bqBanner = document.getElementById('md-bloqueo-cartera');
  if (_bqBanner) _bqBanner.style.display = (_detailBloqueadoCartera && !_detailPendienteAprobacion) ? 'block' : 'none';
  var _bqObs = document.getElementById('md-bloqueo-obs');
  if (_bqObs) {
    var _bqObsHtml = (_detailBloqueadoCartera && !_detailPendienteAprobacion) ? _bloqueoHtml(lines, true) : '';
    _bqObs.innerHTML = _bqObsHtml;
    _bqObs.style.display = _bqObsHtml ? 'block' : 'none';
  }
  var _paBanner = document.getElementById('md-pendiente-aprobacion');
  if (_paBanner) _paBanner.style.display = _detailPendienteAprobacion ? 'block' : 'none';
  var _paRev = document.getElementById('md-pend-revision');
  if (_paRev) {
    var _paRevHtml = _detailPendienteAprobacion ? _revisionHtml(lines) : '';
    _paRev.innerHTML = _paRevHtml;
    _paRev.style.display = _paRevHtml ? 'block' : 'none';
  }
  var _paAcc = document.getElementById('md-pend-acciones');
  if (_paAcc) _paAcc.style.display = (_detailPendienteAprobacion && AUTH.canApproveNuevoCliente()) ? 'flex' : 'none';
  var _bqDelBar = document.getElementById('md-delivery-bar');
  if (_bqDelBar) _bqDelBar.style.display = _detailBloqueadoCartera ? 'none' : '';

  document.getElementById('m-total').textContent = fmtMoney(c.Total_Orden);
  var obsText = c.Observaciones || lines.reduce(function(a, l) { return a || l.Observaciones; }, '') || '';
  document.getElementById('m-observaciones').value = obsText ? String(obsText).trim() : '';
  var _mdA = document.getElementById('md-audit');
  if (_mdA) _mdA.innerHTML = _auditoriaHtml(lines, false) + _aprobacionHtml(lines) +
    ((_detailBloqueadoCartera && !_detailPendienteAprobacion) ? '' : _bloqueoHtml(lines, false));
  renderSolicitudesCompraSection(c);
  document.getElementById('m-fecha').value = today();
  document.getElementById('m-remision').value = '';
  document.getElementById('m-remision').classList.remove('error');
  var _elPR = document.getElementById('m-remision');
  _elPR.readOnly = true; _elPR.style.background = '#f0f4f8'; _elPR.placeholder = '(Auto al guardar)';
  var _chkPR = document.getElementById('m-remision-auto'); if (_chkPR) _chkPR.checked = true;
  document.getElementById('btn-confirmar').disabled = false;
  document.getElementById('btn-confirmar').textContent = '✓ Guardar cambios y enviar';
  // El rol 'cartera' es de solo lectura sobre Pedidos: no puede guardar.
  var _noGuardar = (AUTH.isCartera && AUTH.isCartera());
  document.getElementById('btn-confirmar').style.display = _noGuardar ? 'none' : '';
  var _btnApa = document.getElementById('btn-apartar');
  if (_btnApa) {
    _btnApa.disabled = false;
    _btnApa.textContent = '🔒 Apartar stock (sin remisionar)';
    _btnApa.style.display = (_noGuardar || _detailBloqueadoCartera) ? 'none' : '';
  }

  detailWorkingLines = lines.map(function(l) {
    var copy = Object.assign({}, l);
    copy._entregas = parseEntregas(l.Remisiones, Number(l.Cant_Entregada) || 0, l.Fecha_Ult_Entrega);
    copy._asignaciones = []; // { empresa_stock, cantidad } — pendientes de guardar
    return copy;
  });

  var tbody = document.getElementById('m-lines');
  if (!lines.length) {
    tbody.innerHTML = '<tr><td colspan="12"><div class="no-lines">⚠ Esta orden no tiene líneas de producto registradas.</div></td></tr>';
  } else {
    var orderStatus = derivedStatus(detailWorkingLines);
    var orderEntregado = orderStatus === 'Entregado' || orderStatus === 'Facturado';
    tbody.innerHTML = detailWorkingLines.map(function(l, i) {
      var pedida = Number(l.Cantidad)||0;
      var entregada = Number(l.Cant_Entregada)||0;
      var pendiente = Math.max(0, pedida - entregada);
      var rawEst = (l.Estado_Entrega || '').trim();
      var estL = (!rawEst || norm(rawEst) === 'recibido') ? (entregada > 0 ? 'Parcial' : 'Recibido') : rawEst;
      var badgeL = norm(estL) === 'recibido' ? 'b-rec' : norm(estL) === 'parcial' ? 'b-par' : norm(estL) === 'alistado' ? 'b-alistado' : norm(estL) === 'facturado' ? 'b-fac' : 'b-ent';
      var done = _lineaEntregada(estL) || norm(estL) === 'alistado';
      var lockEntregado = _lineaEntregada(rawEst) && !AUTH.isAdmin();
      var lockCant = !AUTH.hasModule('pedidos_editar_cantidad');
      var lockAttr = lockEntregado ? ' disabled' : '';
      var lockStyle = lockEntregado ? ';background:#f7fafc;opacity:0.7' : '';
      var prodNombre = l.Producto || '';
      var textoTieneBonif = /bonificado/i.test(prodNombre);
      var prodLimpio = textoTieneBonif ? prodNombre.replace(/\s*bonificado\s*/gi, ' ').trim() : prodNombre;
      var vUnit = Number(l.Valor_Unitario) || 0;
      var bonif = (l.Bonificado || '').trim();
      var esBonif = bonif === 'Sí' || textoTieneBonif || (vUnit > 0 && vUnit < 10);
      var prodEsc = prodLimpio.replace(/"/g,'&quot;').replace(/'/g,'&#39;');
      var presEsc = (l.Presentacion||'').replace(/"/g,'&quot;').replace(/'/g,'&#39;');
      var lockBadge = lockEntregado ? '<div style="font-size:0.68rem;color:#92400e;background:#fef3c7;border:1px solid #fcd34d;padding:2px 6px;border-radius:4px;margin-top:2px;font-weight:600">🔒 Solo administrador puede modificar</div>' : '';
      var lineTieneRemision = (l._entregas || []).some(function(e) { return e.remision && e.remision.trim(); });
      var lineRemAnulada = (l._entregas || []).some(function(e) { return e.remision && remAnuladasSet[e.remision]; });
      var lineAnulMotivos = [];
      if (lineTieneRemision && _detailPedidoAnulado) lineAnulMotivos.push('el pedido está marcado como Anulado');
      if (lineRemAnulada) lineAnulMotivos.push('su remisión está registrada en Reportes → Remisiones Anuladas');
      var lineAnuladaBadge = lineAnulMotivos.length ? ' <span class="badge" style="background:#fef2f2;color:#b91c1c;border:1px solid #fecaca" title="' + escHtml('Anulada: ' + lineAnulMotivos.join(' y ')) + '">⛔ Anulada</span>' : '';
      return '<tr>' +
        '<td style="color:#a0aec0;font-size:0.74rem">' + (i+1) + '</td>' +
        '<td class="sticky-prod"><input class="ef md-prod" data-i="' + i + '" data-prod-orig="' + escHtml(prodNombre) + '" type="text" value="' + prodEsc + '" style="min-width:260px;font-weight:700' + lockStyle + '"' + lockAttr + '></td>' +
        '<td><input class="ef md-pres" data-i="' + i + '" type="text" value="' + presEsc + '" style="width:90px' + lockStyle + '"' + lockAttr + '></td>' +
        '<td style="text-align:center">' + (esBonif ? '<span style="background:#d5f5e3;color:#1e8449;padding:2px 8px;border-radius:10px;font-size:0.75rem;font-weight:700">Sí</span>' : '<span style="color:#718096;font-size:0.75rem">No</span>') + '</td>' +
        '<td><input class="ef md-cant" data-i="' + i + '" type="number" min="0" value="' + pedida + '" style="width:70px;text-align:right' + (lockEntregado || lockCant ? ';background:#f7fafc;opacity:0.7' : '') + '"' + (lockEntregado || lockCant ? ' disabled' : '') + (lockEntregado || lockCant ? '' : ' oninput="updateDetailLine(' + i + ')"') + '></td>' +
        '<td><input class="ef md-ent" data-i="' + i + '" data-saved="' + entregada + '" type="number" value="' + entregada + '" style="width:70px;text-align:right;color:#27ae60;font-weight:700;background:#f0fff4" readonly tabindex="-1" title=""></td>' +
        '<td class="money"><span class="pend-tag ' + (pendiente > 0 ? 'pend' : 'ok') + '" id="md-pend-' + i + '">' + pendiente + '</span></td>' +
        '<td style="min-width:280px"><span class="badge ' + badgeL + '">' + escHtml(estL) + '</span>' + lineAnuladaBadge + lockBadge +
          '<div class="entregas-wrap" data-i="' + i + '">' + renderEntregasHTML(i, l._entregas || []) + '</div>' +
        '</td>' +
        '<td><input class="ef md-vuni" data-i="' + i + '" type="number" min="0" value="' + vUnit + '" style="width:90px;text-align:right' + lockStyle + '"' + lockAttr + (lockEntregado ? '' : ' oninput="updateDetailLine(' + i + ')"') + '></td>' +
        '<td class="money" style="font-size:0.78rem" id="md-vtot-' + i + '">' + fmtMoney(l.Valor_Total) + '</td>' +
        '<td data-row="' + l.__row + '" data-idx="' + i + '" style="min-width:220px">' + renderAsignacionCell(i, l, c.Nombre_Empresa) + '</td>' +
        '<td style="text-align:center">' +
          (orderEntregado || lockEntregado
            ? ''
            : entregada > 0
              ? '<span style="font-size:0.85rem;color:#a0aec0" title="Tiene entregas registradas — no se puede eliminar">🔒</span>'
              : '<button onclick="removeDetailLine(' + i + ')" style="background:#e74c3c;color:white;border:none;padding:4px 10px;border-radius:5px;cursor:pointer;font-size:0.78rem;font-weight:700" title="Eliminar línea">✕</button>') +
        '</td>' +
      '</tr>';
    }).join('');
    _vuniMarcarTodos('.md-vuni');   // una línea ya guardada con decimales sale en rojo al abrir
  }

  // Rol comercial: el nombre del producto en el detalle solo sale del maestro, así que lleva buscador.
  _mdProdACs.forEach(function(ac) { ac.destroy(); });
  _mdProdACs = [];
  if (_prodMaestroAplica()) {
    [].slice.call(document.querySelectorAll('.md-prod')).forEach(function(input) {
      if (input.disabled) return;
      _mdProdACs.push(initAutocomplete(input, {
        items: function() { return _prodItemsAC(c.Nombre_Empresa); },
        display: _prodDisplayAC,
        match: function(p, val) {
          return ((p.producto||'') + ' ' + (p.presentacion||'')).toLowerCase().indexOf(val) >= 0;
        },
        onSelect: function(p) { input.value = p.producto || ''; }
      }));
    });
  }

  resetNewLineForm();
  if (nlProdAC) { nlProdAC.destroy(); nlProdAC = null; }
  var nlProd = document.getElementById('nl-producto');
  nlProd.placeholder = _prodMaestroAplica() ? 'Escribe y elige de la lista' : 'Nombre del producto';
  if (productosCache) {
    nlProdAC = initAutocomplete(nlProd, {
      items: function() { return _prodItemsAC(c.Nombre_Empresa); },
      display: _prodDisplayAC,
      match: function(p, val) {
        return ((p.producto||'') + ' ' + (p.presentacion||'')).toLowerCase().indexOf(val) >= 0;
      },
      onSelect: function(p) {
        nlProd.value = p.producto || '';
        var nlPres = document.getElementById('nl-presentacion');
        if (nlPres) nlPres.value = p.presentacion || '';
        var nlBonif = document.getElementById('nl-bonificado');
        if (nlBonif && nlBonif.checked) {
          document.getElementById('nl-vunitario').value = 1;
          calcNewLineTotal();
        } else {
          var precio = _lookupPrecio(c.Nombre_Empresa, document.getElementById('md-precio').value.trim(), p.producto);
          if (precio !== null) {
            document.getElementById('nl-vunitario').value = precio;
            calcNewLineTotal();
          }
        }
      }
    });
  }
  nlProd.onblur = function() {
    var prod = nlProd.value.trim();
    if (!prod || activeIdx === null) return;
    var cDet = consecs[activeIdx];
    var nlPres = document.getElementById('nl-presentacion');
    if (nlPres && !nlPres.value.trim()) {
      var pres = _autoFillPresentacion(prod, cDet.Nombre_Empresa);
      if (pres) nlPres.value = pres;
    }
    var precio = _lookupPrecio(cDet.Nombre_Empresa, document.getElementById('md-precio').value.trim(), prod);
    if (precio !== null) {
      document.getElementById('nl-vunitario').value = precio;
      calcNewLineTotal();
    }
  };
  renderFacturaRemisiones();
  document.getElementById('overlay').classList.add('show');
  destroyGeoAC('md');
  geoACs.md = setupGeoAutocomplete(
    document.getElementById('md-departamento'),
    document.getElementById('md-municipio')
  );
  loadAdjuntos(c.Nombre_Empresa, c.Consecutivo, c.Cliente);

  if (typeof NOTIF !== 'undefined' && NOTIF.verificarBtn) {
    var _sigP = (typeof getSigla === 'function' ? getSigla(c.Nombre_Empresa) : '') || '';
    var _btnPed = document.querySelector('#overlay button[onclick*="exportarPedidoDesdeModal"]');
    if (_btnPed) {
      var _refPed = (_sigP ? _sigP + ' ' : '') + (c.Consecutivo || '');
      NOTIF.verificarBtn(_btnPed, 'pedidos', _refPed);
      if (!_btnPed.disabled) { _btnPed.textContent = '📨 Enviar Pedido'; _btnPed.title = 'Enviar el PDF del pedido a otro usuario del panel'; }
    }
    var _btnRem = document.getElementById('btn-export-rem-share');
    if (_btnRem) {
      _btnRem.disabled = false; _btnRem.style.opacity = ''; _btnRem.style.cursor = '';
      _btnRem.textContent = '📨 Enviar Remisión ▾';
      _btnRem.title = 'Enviar remisión a otro usuario del panel';
    }
  }
}

function closeModal() {
  document.getElementById('overlay').classList.remove('show');
  activeIdx = null;
  if (nlProdAC) { nlProdAC.destroy(); nlProdAC = null; }
  _mdProdACs.forEach(function(ac) { ac.destroy(); });
  _mdProdACs = [];
  destroyGeoAC('md');
  if (typeof closeRemPicker === 'function') closeRemPicker();
  if (typeof closeFmtPickers === 'function') closeFmtPickers();
}

document.getElementById('overlay').addEventListener('click', function(e) { if (isBackdropClick(e)) closeModal(); });

// ── Detail line helpers ──
// ── Valor unitario con decimales (2026-12-02, caso RESO #135) ──
// En Colombia se escribe el punto de miles («102.905»), pero el campo numérico lo toma como punto
// decimal: queda en 102,905 pesos y el total sale 1.000 veces menor. Ninguna lista de precios trae
// decimales, así que un valor unitario con decimales (o un texto que el campo no entiende, como
// «1.234.567») se marca en rojo con la sugerencia y NO deja guardar hasta corregirlo.
// Campos: detalle de la orden (.md-vuni), «Agregar línea de producto» (#nl-vunitario),
// «Editar» (.ed-vuni) y Nuevo Pedido / Traslado / Cotización (.nv-vuni).
// Un campo deshabilitado (línea entregada, sin ser admin) no se marca ni frena: no se puede corregir.
function _esCampoVuni(el) {
  return !!(el && el.classList && (el.id === 'nl-vunitario' ||
    el.classList.contains('md-vuni') || el.classList.contains('ed-vuni') || el.classList.contains('nv-vuni')));
}
function _vuniProblema(inp) {
  if (!inp || inp.disabled) return '';
  if (inp.validity && inp.validity.badInput) return 'invalido';
  var n = Number(inp.value);
  return (isFinite(n) && n % 1 !== 0) ? 'decimales' : '';
}
// Lo que probablemente quiso escribir: «102.905» → 102905; «1.234.567» (el campo lo deja en 1.234567)
// → 1234567; «18.6» (guardado así desde «18.600») → 18600. Con menos de 3 cifras tras el punto se
// completan con ceros; con 3 o más basta quitar el punto. Es solo la sugerencia del aviso: nunca se aplica sola.
function _vuniSugerido(valor) {
  var m = /^\s*(\d*)\.(\d+)\s*$/.exec(String(valor));
  if (m) return Number((m[1] || '0') + (m[2].length < 3 ? (m[2] + '000').slice(0, 3) : m[2]));
  return Math.round(Number(valor) * 1000);
}
function _vuniMensaje(inp) {
  var p = _vuniProblema(inp);
  if (p === 'invalido') return 'Valor no válido: escríbelo sin puntos ni comas (p. ej. 102905).';
  if (p === 'decimales') {
    var sug = _vuniSugerido(inp.value);
    return 'Tiene decimales. ¿Quisiste decir ' + fmtMoney(sug) + '? Escríbelo sin punto: ' + sug + '.';
  }
  return '';
}
// Pinta (o quita) el aviso del campo. Devuelve true si el campo tiene el problema.
function _vuniMarcar(inp) {
  if (!inp || !inp.parentNode) return false;
  var msg = _vuniMensaje(inp);
  inp.classList.toggle('vuni-error', !!msg);
  var av = inp.parentNode.querySelector('.vuni-aviso');
  if (msg) {
    if (!av) { av = document.createElement('div'); av.className = 'vuni-aviso'; inp.parentNode.appendChild(av); }
    av.textContent = msg;
  } else if (av) {
    av.parentNode.removeChild(av);
  }
  return !!msg;
}
function _vuniMarcarTodos(selector) {
  [].slice.call(document.querySelectorAll(selector)).forEach(_vuniMarcar);
}
// Antes de guardar: marca todos los campos del selector y, si alguno está mal, avisa, lleva el foco
// al primero y devuelve false (no se guarda nada).
function _vuniValidarAntesDeGuardar(selector) {
  var malos = [].slice.call(document.querySelectorAll(selector)).filter(_vuniMarcar);
  if (!malos.length) return true;
  var inp = malos[0];
  var tr = inp.closest ? inp.closest('tr') : null;
  var prodInp = tr ? tr.querySelector('input[type="text"]') : null;
  var prod = prodInp && prodInp.value ? ' (' + prodInp.value.trim() + ')' : '';
  var linea = inp.dataset && inp.dataset.i !== undefined ? 'de la línea ' + (Number(inp.dataset.i) + 1) + prod : 'del producto nuevo';
  showToast('⚠️ Revisa el valor unitario ' + linea + ': ' + _vuniMensaje(inp) +
    (malos.length > 1 ? ' Hay ' + malos.length + ' valores por corregir.' : '') + ' No se guardó nada.', '#e74c3c', 9000);
  try { inp.focus(); if (inp.select) inp.select(); } catch (e) {}
  return false;
}
document.addEventListener('input', function(e) { if (_esCampoVuni(e.target)) _vuniMarcar(e.target); });

// ── Rol comercial: el producto debe salir del maestro de productos (pedido 2026-12-07) ──
// Un usuario con rol «comercial» solo puede usar nombres de maestro_productos en Nuevo Pedido / Traslado /
// Cotización (.nv-prod), «Agregar línea de producto» (#nl-producto), «Editar» (.ed-prod) y el nombre del
// producto en el detalle de la orden (.md-prod). Los demás roles siguen escribiendo libre, como siempre.
// Se compara sin tildes, mayúsculas ni espacios de más (_normTxt) y, si coincide, el campo toma el nombre
// exacto del maestro. Una línea ya guardada cuyo nombre no cambió (atributo data-prod-orig) no se revisa
// aunque no esté en el maestro: solo frena lo que se escribe o se cambia ahora. Candado en la base con las
// mismas reglas: supabase/migrations/producto_maestro_comercial.sql (Pedidos y CotizacionLineas).
var _PROD_MAESTRO_MSG = 'No está en el maestro de productos: elígelo de la lista.';
function _prodMaestroAplica() {
  return !!(typeof AUTH !== 'undefined' && AUTH.isComercial && AUTH.isComercial());
}
function _esCampoProd(el) {
  return !!(el && el.classList && (el.id === 'nl-producto' ||
    el.classList.contains('nv-prod') || el.classList.contains('ed-prod') || el.classList.contains('md-prod')));
}
// OJO: productosCache NO es solo el maestro. _mergePreciosEmbedded le suma los nombres de las listas de precios
// incluidas en este archivo (_PRECIOS_*_RAW), con `empresa` lleno; al 2026-12-07 14 de ellos no están en
// maestro_productos (p. ej. «CALIMAN X BIDON 20 LITROS»). Del maestro son las filas sin empresa (así las da
// getMaestroProductos) o las marcadas _maestro (agregarProductosNuevosAlMaestro, ya insertadas en la tabla).
var _prodMaestroLista = null;   // maestro leído aparte cuando productosCache no lo trae (falló la carga inicial)
function _prodEsMaestro(p) { return !!p && (!p.empresa || !!p._maestro); }
// ¿Se leyó el maestro COMPLETO? (filas de getMaestroProductos: sin empresa y sin la marca _maestro, que solo
// llevan los productos agregados en esta sesión). Sin él no se puede decir que un nombre «no está».
function _prodMaestroCargado() {
  return !!(_prodMaestroLista && _prodMaestroLista.length) ||
    (productosCache || []).some(function(p) { return p && !p.empresa && !p._maestro; });
}
function _prodMaestroItems() {
  var desdeCache = (productosCache || []).filter(_prodEsMaestro);
  if (!_prodMaestroLista) return desdeCache;
  var ya = {};
  _prodMaestroLista.forEach(function(p) { ya[_normTxt(p.producto)] = true; });
  return _prodMaestroLista.concat(desdeCache.filter(function(p) { return !ya[_normTxt(p.producto)]; }));
}
// ── Productos con existencia que NO están en el maestro: el comercial los puede incluir ──
// RPC productos_con_existencia_fuera_maestro (supabase/migrations/producto_maestro_incluir_con_existencia.sql):
// existencia > 0 en alguna empresa del holding, mismo cálculo que Kardex. Se relee cada 5 minutos; si falla
// (o la migración no está), la opción simplemente no aparece y se reintenta al minuto.
var _prodFuera = null, _prodFueraEn = 0, _prodFueraCargando = null, _prodFueraOk = false;
var _PROD_FUERA_TTL = 5 * 60 * 1000;
function _prodFueraCargar(forzar) {
  if (!_prodMaestroAplica()) return Promise.resolve([]);
  if (!forzar && _prodFuera && Date.now() - _prodFueraEn < _PROD_FUERA_TTL) return Promise.resolve(_prodFuera);
  if (_prodFueraCargando) return _prodFueraCargando;
  _prodFueraCargando = Promise.resolve()
    .then(function() { return apiGet('getProductosExistenciaFueraMaestro'); })
    .then(function(r) {
      if (r && r.ok) { _prodFuera = r.productos || []; _prodFueraEn = Date.now(); _prodFueraOk = true; }
      else { _prodFuera = _prodFuera || []; _prodFueraEn = Date.now() - _PROD_FUERA_TTL + 60000; }
      return _prodFuera;
    })
    .catch(function() { _prodFuera = _prodFuera || []; _prodFueraEn = Date.now() - _PROD_FUERA_TTL + 60000; return _prodFuera; })
    .then(function(lista) { _prodFueraCargando = null; return lista; });
  return _prodFueraCargando;
}
// El producto con existencia fuera del maestro que corresponde a `nombre` (sin tildes ni mayúsculas), o null.
function _prodFueraBuscar(nombre) {
  var k = _normTxt(nombre);
  if (!k || !_prodFuera) return null;
  for (var i = 0; i < _prodFuera.length; i++) {
    if (_normTxt(_prodFuera[i].producto) === k && !_prodMaestroCanonico(_prodFuera[i].producto)) return _prodFuera[i];
  }
  return null;
}
// «RESO 93 ud · IAS 5 ud»
function _prodExistTxt(f) {
  var pe = (f && f.por_empresa) || {};
  return Object.keys(pe).map(function(emp) {
    return { s: getSigla(emp), q: Number(pe[emp]) || 0 };
  }).sort(function(a, b) { return a.s < b.s ? -1 : a.s > b.s ? 1 : 0; }).map(function(x) {
    return x.s + ' ' + x.q.toLocaleString('es-CO') + ' ud';
  }).join(' · ');
}
// Sugerencias del buscador de producto: para el comercial, el maestro y, al final, los productos con existencia
// que no están en el maestro (elegir uno pregunta si se incluye); para los demás, como siempre.
function _prodItemsAC(emp) {
  if (_prodMaestroAplica()) {
    if (!_prodFuera || Date.now() - _prodFueraEn >= _PROD_FUERA_TTL) _prodFueraCargar();   // para la próxima búsqueda
    var fuera = (_prodFuera || []).filter(function(f) { return !_prodMaestroCanonico(f.producto); })
      .map(function(f) { return { producto: f.producto, presentacion: '', empresa: '', _fuera: f }; });
    return _prodMaestroItems().concat(fuera);
  }
  var prods = productosCache || [];
  if (emp) prods = prods.filter(function(p) { return !p.empresa || p.empresa === emp; });
  return prods;
}
function _prodDisplayAC(p) {
  if (p && p._fuera) {
    return '<strong>' + escHtml(p.producto) + '</strong> <span class="ac-sub ac-fuera">➕ no está en el maestro · existencia: ' +
      escHtml(_prodExistTxt(p._fuera)) + ' · elígelo para incluirlo</span>';
  }
  return '<strong>' + escHtml(p.producto) + '</strong>' +
         (p.presentacion ? ' <span class="ac-sub">— ' + escHtml(p.presentacion) + '</span>' : '');
}
// Deja `nombre` como producto del maestro en la caché de esta página (ya se insertó en la base).
function _prodMarcarEnMaestro(nombre) {
  if (!productosCache) productosCache = [];
  var k = _normTxt(nombre), hay = false;
  productosCache.forEach(function(p) { if (_normTxt(p.producto) === k) { p._maestro = true; hay = true; } });
  if (!hay) productosCache.push({ producto: nombre, presentacion: '', empresa: '', _maestro: true });
  _prodMaestroIdx = null;   // reconstruir el índice
}
// «➕ Incluir en el maestro»: confirma, lo agrega con la RPC (que vuelve a comprobar la existencia y avisa al
// administrador) y deja el campo con el nombre incluido. `onSelect`: el del buscador del campo, si lo hay.
async function _prodIncluir(inp, f, onSelect) {
  if (!inp || !f || inp._prodIncluyendo) return false;
  var ok = confirm('«' + f.producto + '» no está en el maestro de productos, pero tiene existencia: ' + _prodExistTxt(f) + '.\n\n' +
    '¿Incluirlo en el maestro? Quedará disponible para todos y se le avisará al administrador.');
  if (!ok) return false;
  inp._prodIncluyendo = true;
  try {
    var r = await apiPost({ action: 'incluirProductoMaestro', producto: f.producto });
    if (!r || !r.ok) {
      showToast('⚠️ No se pudo incluir «' + f.producto + '» en el maestro: ' + ((r && r.error) || 'error desconocido'), '#e74c3c', 9000);
      _prodFueraCargar(true);   // la existencia pudo cambiar
      return false;
    }
    var nombre = r.producto || f.producto;
    _prodMarcarEnMaestro(nombre);
    _prodFuera = (_prodFuera || []).filter(function(x) { return _normTxt(x.producto) !== _normTxt(nombre); });
    var sel = onSelect || inp._acOnSelect;
    if (sel) sel({ producto: nombre, presentacion: '', empresa: '' });
    if (inp.value !== nombre) inp.value = nombre;
    _prodMaestroRevisar(inp, true);
    showToast(r.agregado
      ? '✅ «' + nombre + '» quedó incluido en el maestro de productos. Se le avisó al administrador.'
      : '✅ «' + nombre + '» ya estaba en el maestro de productos.', '#27ae60', 6000);
    return true;
  } catch (e) {
    showToast('⚠️ No se pudo incluir «' + f.producto + '» en el maestro: ' + (e && e.message ? e.message : e), '#e74c3c', 9000);
    return false;
  } finally {
    inp._prodIncluyendo = false;
  }
}
var _prodMaestroIdx = null, _prodMaestroIdxSrc = null, _prodMaestroIdxLen = -1, _prodMaestroIdxExtra = null;
// Nombre exacto del maestro que corresponde a `nombre`, o null si no está.
function _prodMaestroCanonico(nombre) {
  var k = _normTxt(nombre);
  if (!k) return null;
  var lenCache = productosCache ? productosCache.length : -1;
  if (!_prodMaestroIdx || _prodMaestroIdxSrc !== productosCache || _prodMaestroIdxLen !== lenCache ||
      _prodMaestroIdxExtra !== _prodMaestroLista) {
    _prodMaestroIdx = {};
    _prodMaestroItems().forEach(function(p) {
      var pk = _normTxt(p.producto);
      if (pk && !_prodMaestroIdx[pk]) _prodMaestroIdx[pk] = p.producto;
    });
    _prodMaestroIdxSrc = productosCache;
    _prodMaestroIdxLen = lenCache;
    _prodMaestroIdxExtra = _prodMaestroLista;
  }
  return _prodMaestroIdx[k] || null;
}
// Carga el maestro si aún no está (o si la carga anterior falló). true si hay maestro para comparar.
async function _prodMaestroCargar() {
  if (_prodMaestroCargado()) return true;
  try {
    var r = await apiGet('getMaestroProductos');
    if (r && r.ok && r.productos && r.productos.length) { _prodMaestroLista = r.productos; _prodMaestroIdx = null; }
  } catch (e) { /* se informa abajo */ }
  return _prodMaestroCargado();
}
// Mapa __row → nombre guardado, para el atributo data-prod-orig de las líneas existentes.
function _prodOrigPorRow(c) {
  var m = {};
  (c ? getLinesFor(c) : []).forEach(function(l) { if (l.__row) m[l.__row] = l.Producto || ''; });
  return m;
}
// Hay que revisarlo: rol comercial, campo habilitado y línea nueva o nombre cambiado.
function _prodMaestroRevisable(inp) {
  if (!_prodMaestroAplica() || !inp || inp.disabled) return false;
  var orig = inp.getAttribute('data-prod-orig');
  return orig === null || _normTxt(inp.value) !== _normTxt(orig);
}
// Aviso bajo el campo. Con `fuera` (producto con existencia fuera del maestro) lleva el botón «➕ Incluir en el
// maestro». Si el aviso ya es el mismo no se rehace: el clic en el botón dispara antes el focusout del campo.
function _prodMaestroPintar(inp, msg, fuera) {
  if (!inp || !inp.parentNode) return;
  inp.classList.toggle('prod-error', !!msg);
  var av = inp.parentNode.querySelector('.prod-aviso');
  if (!msg) { if (av) av.parentNode.removeChild(av); return; }
  var clave = msg + '|' + (fuera ? fuera.producto : '');
  if (av && av.getAttribute('data-clave') === clave) return;
  if (!av) { av = document.createElement('div'); av.className = 'prod-aviso'; inp.parentNode.appendChild(av); }
  av.setAttribute('data-clave', clave);
  av.textContent = msg;
  if (fuera) {
    var b = document.createElement('button');
    b.type = 'button';
    b.className = 'prod-incluir';
    b.textContent = '➕ Incluir en el maestro';
    b.addEventListener('mousedown', function(e) { e.preventDefault(); });   // no le quita el foco al campo
    b.addEventListener('click', function(e) { e.preventDefault(); e.stopPropagation(); _prodIncluir(inp, fuera); });
    av.appendChild(document.createTextNode(' '));
    av.appendChild(b);
  }
}
// Revisa un campo: si el nombre está en el maestro lo deja con la grafía exacta; si no está pero tiene
// existencia, lo deja con la grafía del inventario y ofrece incluirlo; si no, lo marca en rojo.
// `vacioOk`: un campo vacío no se marca. Devuelve el problema ('' si está bien o no aplica).
function _prodMaestroRevisar(inp, vacioOk) {
  if (!_prodMaestroRevisable(inp)) { _prodMaestroPintar(inp, ''); return ''; }
  var v = inp.value.trim();
  if (!v) {
    var mv = vacioOk ? '' : 'Falta el producto: elígelo de la lista.';
    _prodMaestroPintar(inp, mv);
    return mv;
  }
  if (!_prodMaestroCargado()) return '';   // sin maestro no se marca; al guardar se reintenta
  var canon = _prodMaestroCanonico(v);
  if (canon) {
    if (inp.value !== canon) inp.value = canon;
    _prodMaestroPintar(inp, '');
    return '';
  }
  var f = _prodFueraBuscar(v);
  if (f) {
    if (inp.value !== f.producto) inp.value = f.producto;
    var mf = 'No está en el maestro de productos, pero tiene existencia (' + _prodExistTxt(f) + ').';
    _prodMaestroPintar(inp, mf, f);
    return mf;
  }
  _prodMaestroPintar(inp, _PROD_MAESTRO_MSG);
  if (!_prodFuera || Date.now() - _prodFueraEn >= _PROD_FUERA_TTL) {   // lista sin cargar o vieja: se consulta y se vuelve a revisar
    var val = inp.value;
    _prodFueraCargar().then(function() {
      if (_prodFuera && inp.isConnected && inp.value === val) _prodMaestroRevisar(inp, vacioOk);
    });
  }
  return _PROD_MAESTRO_MSG;
}
// Antes de guardar: revisa los campos del selector; si alguno no está en el maestro avisa, lleva el foco al
// primero y devuelve false (no se guarda nada). Para cualquier rol que no sea comercial devuelve true.
async function _prodMaestroValidarAntesDeGuardar(selector, vacioOk) {
  if (!_prodMaestroAplica()) return true;
  var campos = [].slice.call(document.querySelectorAll(selector)).filter(_prodMaestroRevisable);
  if (!campos.length) return true;
  if (!(await _prodMaestroCargar())) {
    showToast('⚠️ No se pudo cargar el maestro de productos para revisar los productos. Revisa la conexión e intenta de nuevo. No se guardó nada.', '#e74c3c', 9000);
    return false;
  }
  try { await _prodFueraCargar(); } catch (e) { /* sin la lista solo no se ofrece incluir */ }
  var malos = campos.filter(function(inp) { return !!_prodMaestroRevisar(inp, vacioOk); });
  if (!malos.length) return true;
  var inp = malos[0];
  var v = inp.value.trim();
  var linea = inp.dataset && inp.dataset.i !== undefined ? 'de la línea ' + (Number(inp.dataset.i) + 1) : 'que vas a agregar';
  var fv = v ? _prodFueraBuscar(v) : null;
  var msg = !v
    ? '⚠️ Falta el producto ' + linea + ': elígelo de la lista.'
    : fv
      ? '⚠️ El producto ' + linea + ' («' + v + '») no está en el maestro de productos, pero tiene existencia (' + _prodExistTxt(fv) +
        '): usa «➕ Incluir en el maestro» junto al campo, o elige otro de la lista.'
      : '⚠️ El producto ' + linea + ' («' + v + '») no está en el maestro de productos' + (_prodFueraOk ? ' y no tiene existencia' : '') +
        '. Elígelo de la lista; si es un producto nuevo, pide que lo creen en Productos.';
  showToast(msg + (malos.length > 1 ? ' Hay ' + malos.length + ' productos por corregir.' : '') + ' No se guardó nada.', '#e74c3c', 9000);
  try { inp.focus(); if (inp.select) inp.select(); } catch (e) {}
  return false;
}
// Al salir del campo se revisa (y se corrige la grafía); al escribir, el rojo se quita apenas coincide.
document.addEventListener('focusout', function(e) { if (_esCampoProd(e.target)) _prodMaestroRevisar(e.target, true); });
document.addEventListener('input', function(e) {
  var t = e.target;
  if (_esCampoProd(t) && t.classList.contains('prod-error') && _prodMaestroCanonico(t.value)) _prodMaestroPintar(t, '');
});

function updateDetailLine(i) {
  var dl = detailWorkingLines[i];
  if (dl && _lineaEntregada(dl.Estado_Entrega) && !AUTH.isAdmin()) return;
  if (!AUTH.hasModule('pedidos_editar_cantidad')) return;
  var cants = document.querySelectorAll('.md-cant');
  var vunis = document.querySelectorAll('.md-vuni');
  var ents = document.querySelectorAll('.md-ent');
  var cant = parseFloat(cants[i] && cants[i].value) || 0;
  var vuni = parseFloat(vunis[i] && vunis[i].value) || 0;
  // La columna "Entregada" puede mostrar una vista previa (guardado + sesión);
  // el valor GUARDADO real vive en data-saved.
  var entregada = ents[i] ? (Number(ents[i].dataset.saved) || 0) : 0;
  if (ents[i]) {
    if (entregada > cant) {
      ents[i].classList.add('error');
      showToast('La cantidad no puede quedar por debajo de lo ya entregado (' + entregada + ')', '#e74c3c');
    } else {
      ents[i].classList.remove('error');
    }
  }
  var vtot = cant * vuni;
  var vtotEl = document.getElementById('md-vtot-' + i);
  if (vtotEl) vtotEl.textContent = fmtMoney(vtot);
  if (detailWorkingLines[i]) {
    detailWorkingLines[i].Cantidad = cant;
    detailWorkingLines[i].Valor_Unitario = vuni;
    detailWorkingLines[i].Valor_Total = vtot;
    detailWorkingLines[i].Cant_Entregada = entregada;
  }
  var pendiente = Math.max(0, cant - entregada - _sesionEntregaLinea(i));
  var pendEl = document.getElementById('md-pend-' + i);
  if (pendEl) {
    pendEl.textContent = pendiente;
    pendEl.className = 'pend-tag ' + (pendiente > 0 ? 'pend' : 'ok');
  }
  // Re-render de la celda de asignación: si el pendiente pasó a 0
  // se oculta el selector; si aumentó, vuelve a aparecer.
  if (typeof refreshAsignacionCell === 'function') refreshAsignacionCell(i);
  updateDetailTotal();
}

function updateDeliveryMax(i) {
  var qtyInput = document.querySelectorAll('.qty-input')[i];
  if (!qtyInput || !detailWorkingLines[i]) return;
  var cants = document.querySelectorAll('.md-cant');
  var ents = document.querySelectorAll('.md-ent');
  var cant = parseFloat(cants[i] && cants[i].value) || 0;
  var entregada = parseFloat(ents[i] && ents[i].value) || 0;
  var pendiente = Math.max(0, cant - entregada);
  var val = Number(qtyInput.value) || 0;
  if (val > pendiente) {
    qtyInput.value = pendiente;
    qtyInput.classList.add('error');
  } else {
    qtyInput.classList.remove('error');
  }
}

function updateDetailTotal() {
  var total = detailWorkingLines.reduce(function(s, l) { return s + (Number(l.Valor_Total)||0); }, 0);
  document.getElementById('m-total').textContent = fmtMoney(total);
}

function parseEntregas(remStr, cantTotal, fechaUlt) {
  if (!remStr || !remStr.trim()) {
    if (cantTotal > 0) return [{ remision: '', cantidad: cantTotal, fecha: fechaUlt ? toDateInput(fechaUlt) : '' }];
    return [];
  }
  var parts = remStr.split(',').map(function(s) { return s.trim(); }).filter(Boolean);
  var hasStructured = parts.some(function(p) { return p.indexOf('|') >= 0; });
  if (hasStructured) {
    var fallbackFecha = fechaUlt ? toDateInput(fechaUlt) : '';
    return parts.map(function(p) {
      var segs = p.split('|');
      return { remision: segs[0] || '', cantidad: Number(segs[1]) || 0, fecha: segs[2] || fallbackFecha };
    });
  }
  if (cantTotal > 0) {
    return [{ remision: remStr, cantidad: cantTotal, fecha: fechaUlt ? toDateInput(fechaUlt) : '' }];
  }
  return [];
}

function formatEntregas(entries) {
  var valid = entries.filter(function(e) { return (e.cantidad > 0) || e.remision; });
  if (!valid.length) return '';
  return valid.map(function(e) {
    return (e.remision || '') + '|' + (e.cantidad || 0) + '|' + (e.fecha || '');
  }).join(',');
}

function renderEntregasHTML(lineIdx, entregas) {
  if (!entregas.length) return '';
  var fmap = window._facturaMapDetail || {};
  var html = '';
  html += entregas.map(function(e, ei) {
    var fechaFmt = e.fecha ? formatDateShort(e.fecha) : '';
    var remTxt = e.remision || '';
    var cantTxt = e.cantidad || 0;
    var parts = [];
    if (cantTxt) parts.push('<strong>' + escHtml(cantTxt) + '</strong> ud');
    if (remTxt) parts.push('Rem: ' + escHtml(remTxt));
    if (fechaFmt) parts.push(escHtml(fechaFmt));
    var facData = remTxt ? (fmap[remTxt] || {}) : {};
    var nf = facData.num_factura || '';
    var ff = facData.fecha_factura || '';
    if (nf && ff) parts.push('<span style="color:#3730a3;font-weight:700">Fac: ' + escHtml(nf) + '</span>');
    var remAnulada = !!(remTxt && remAnuladasSet[remTxt]);
    var pedAnulado = !!(remTxt && _detailPedidoAnulado);
    var anyAnulada = remAnulada || pedAnulado;
    var anuladaTag = '';
    if (pedAnulado) anuladaTag += ' <span style="color:#dc2626;font-weight:700" title="El pedido está marcado como Anulado">🚫 Pedido anulado</span>';
    if (remAnulada) anuladaTag += ' <span style="color:#dc2626;font-weight:700" title="Registrada en Reportes → Remisiones Anuladas — se excluye del Kardex">⛔ Remisión anulada</span>';
    return '<div style="display:flex;align-items:center;gap:4px;margin-top:2px;font-size:0.7rem;color:#4a5568;background:' + (anyAnulada ? '#fef2f2' : '#f7fafc') + ';padding:2px 6px;border-radius:4px;border:1px solid ' + (anyAnulada ? '#fecaca' : '#e2e8f0') + '">' +
      '<span style="flex:1' + (anyAnulada ? ';text-decoration:line-through;text-decoration-color:#fca5a5' : '') + '">' + parts.join(' · ') + '</span>' + anuladaTag +
      // En una remisión anulada el ✕ no sirve: solo quita la entrega en pantalla y
      // guardarTodo la vuelve a leer del servidor. Se usa "↩ Reabrir entrega".
      (remAnulada ? '' : '<button onclick="removeEntrega(' + lineIdx + ',' + ei + ')" style="background:none;border:none;color:#c0392b;cursor:pointer;font-size:0.72rem;padding:0 2px;line-height:1" title="Eliminar entrega">✕</button>') +
    '</div>';
  }).join('');
  return html;
}

function formatDateShort(dateStr) {
  if (!dateStr) return '';
  var parts = dateStr.split('-');
  if (parts.length === 3) return parts[2] + '/' + parts[1] + '/' + parts[0];
  return dateStr;
}

function renderEntregasUI(lineIdx) {
  var wrap = document.querySelector('.entregas-wrap[data-i="' + lineIdx + '"]');
  if (!wrap) return;
  wrap.innerHTML = renderEntregasHTML(lineIdx, detailWorkingLines[lineIdx]._entregas || []);
}

function renderFacturaRemisiones() {
  var section = document.getElementById('factura-remisiones-section');
  var list = document.getElementById('factura-remisiones-list');
  if (!section || !list) return;
  var fmap = window._facturaMapDetail || {};
  // Recopilar remisiones únicas de todas las líneas
  var remisiones = {};
  detailWorkingLines.forEach(function(l) {
    (l._entregas || []).forEach(function(e) {
      var rem = (e.remision || '').trim();
      if (!rem) return;
      if (!remisiones[rem]) {
        remisiones[rem] = { remision: rem, fecha: e.fecha || '', productos: [] };
      }
      remisiones[rem].productos.push((l.Producto || '') + (e.cantidad ? ' (' + e.cantidad + ')' : ''));
    });
  });
  var keys = Object.keys(remisiones);
  if (!keys.length) { section.style.display = 'none'; return; }
  section.style.display = '';
  list.innerHTML = keys.map(function(rem, ri) {
    var r = remisiones[rem];
    var fac = fmap[rem] || {};
    var nf = fac.num_factura || '';
    var ff = fac.fecha_factura || '';
    var fechaFmt = r.fecha ? formatDateShort(r.fecha) : '';
    var prodsText = r.productos.join(', ');
    var facturado = nf && ff;
    var remAnulada = !!remAnuladasSet[rem];
    var pedAnulado = !!_detailPedidoAnulado;
    var anyAnulada = remAnulada || pedAnulado;
    var anuladaTag = '';
    if (pedAnulado) anuladaTag += ' <span style="color:#dc2626;font-weight:700" title="El pedido está marcado como Anulado">🚫 Pedido anulado</span>';
    if (remAnulada) anuladaTag += ' <span style="color:#dc2626;font-weight:700" title="Registrada en Reportes → Remisiones Anuladas — se excluye del Kardex">⛔ Remisión anulada</span>';
    // Anular la remisión no devuelve la entrega al pedido: este botón sí.
    var reabrirBtn = (remAnulada && !pedAnulado && AUTH.canReabrirEntrega())
      ? '<button type="button" data-rem="' + escHtml(rem) + '" onclick="reabrirEntregaRemision(this.dataset.rem)" title="Devuelve a pendiente las líneas que esta remisión había entregado, para poder volver a despacharlas" style="background:#fff;color:#b91c1c;border:1px solid #b91c1c;border-radius:5px;padding:4px 10px;font-size:0.74rem;font-weight:700;cursor:pointer;white-space:nowrap">↩ Reabrir entrega</button>'
      : '';
    return '<div style="display:flex;align-items:center;gap:10px;padding:8px 10px;margin-bottom:6px;background:' + (anyAnulada ? '#fef2f2' : facturado ? '#eef2ff' : '#f7fafc') + ';border:1px solid ' + (anyAnulada ? '#fecaca' : facturado ? '#c7d2fe' : '#e2e8f0') + ';border-radius:6px;flex-wrap:wrap">' +
      '<div style="flex:1;min-width:200px">' +
        '<div style="font-weight:700;font-size:0.8rem;color:#1a5276">Rem: ' + escHtml(rem) + (fechaFmt ? ' <span style="font-weight:400;color:#718096">· ' + escHtml(fechaFmt) + '</span>' : '') + anuladaTag + '</div>' +
        '<div style="font-size:0.7rem;color:#718096;margin-top:2px">' + escHtml(prodsText) + '</div>' +
      '</div>' +
      '<div style="display:flex;gap:6px;align-items:center">' +
        reabrirBtn +
        '<label style="font-size:0.72rem;color:#4a5568;font-weight:600;white-space:nowrap">N° Factura</label>' +
        '<input type="text" class="fac-rem-num" data-rem="' + escHtml(rem) + '" value="' + escHtml(nf) + '" placeholder="Ej: FAC-001" style="width:120px;font-size:0.78rem;padding:4px 8px;border:1px solid #d1d5db;border-radius:5px" onchange="onFacturaSeccionChange(this)">' +
        '<label style="font-size:0.72rem;color:#4a5568;font-weight:600;white-space:nowrap">Fecha</label>' +
        '<input type="date" class="fac-rem-fecha" data-rem="' + escHtml(rem) + '" value="' + escHtml(ff) + '" style="width:140px;font-size:0.78rem;padding:4px 8px;border:1px solid #d1d5db;border-radius:5px" onchange="onFacturaSeccionChange(this)">' +
        (facturado ? '<span style="color:#3730a3;font-weight:700;font-size:1rem" title="Facturado">✓</span>' : '') +
      '</div>' +
    '</div>';
  }).join('');
}

// Guarda el N° y la fecha de factura en las entregas de una remisión. Un UPDATE
// que la RLS filtra, o una remisión sin fila en EntregasPedido, NO da error:
// afecta 0 filas. Por eso se piden las filas devueltas y, sin ninguna, falla
// (antes salía «Factura actualizada» y el dato desaparecía al recargar).
async function _escribirFacturaEntregas(remision, numFactura, fechaFactura, pedidoIds) {
  var q = _sb.from('EntregasPedido')
    .update({ num_factura: numFactura, fecha_factura: fechaFactura })
    .eq('remision', remision);
  if (pedidoIds) q = q.in('pedido_id', pedidoIds);
  var res = await q.select('id,pedido_id');
  if (res.error) throw res.error;
  if (!res.data || !res.data.length) {
    throw new Error('la remisión no tiene registro de entrega donde guardarla, o tu usuario no tiene permiso');
  }
  return res.data;
}

function _avisarFacturaNoGuardada(remision, numFactura, fechaFactura, e) {
  var digitado = [numFactura, fechaFactura ? formatDateShort(fechaFactura) : ''].filter(Boolean).join(' · ');
  console.error('Factura no guardada:', remision, e);
  showToast('⚠ NO se guardó la factura de ' + remision + (digitado ? ' (' + digitado + ')' : '') + ': ' +
    ((e && e.message) || e) + '. Anótala aparte y avisa a logística.', '#c0392b', 12000);
}

function onFacturaSeccionChange(el) {
  var rem = el.dataset.rem;
  if (!rem) return;
  var numEl = document.querySelector('.fac-rem-num[data-rem="' + CSS.escape(rem) + '"]');
  var fechaEl = document.querySelector('.fac-rem-fecha[data-rem="' + CSS.escape(rem) + '"]');
  var nf = numEl ? numEl.value.trim() : '';
  var ff = fechaEl ? fechaEl.value.trim() : '';
  var fmap = window._facturaMapDetail || {};
  fmap[rem] = { num_factura: nf, fecha_factura: ff };
  window._facturaMapDetail = fmap;
  // Propagar a _entregas
  detailWorkingLines.forEach(function(l) {
    (l._entregas || []).forEach(function(e) {
      if ((e.remision || '').trim() === rem) {
        e._num_factura = nf;
        e._fecha_factura = ff;
      }
    });
  });
  // Re-render chips para mostrar/ocultar indicador de factura
  detailWorkingLines.forEach(function(l, li) { renderEntregasUI(li); });
  // Re-render la sección para mostrar/ocultar ✓
  renderFacturaRemisiones();
  // Guardar en EntregasPedido y actualizar estados
  _guardarFacturaRemision(rem, nf, ff);
}

async function _guardarFacturaRemision(remision, numFactura, fechaFactura) {
  try {
    var lineIds = detailWorkingLines.map(function(l) { return l.__row; }).filter(Boolean);
    if (!lineIds.length) return;
    var lineas = detailWorkingLines; // antes del await: se puede abrir otra orden mientras guarda
    try {
      await _escribirFacturaEntregas(remision, numFactura, fechaFactura, lineIds);
    } catch (e) {
      // No quedó guardada: se deshace lo pintado y NO se toca el estado del pedido.
      _restaurarFacturaDetalle(remision);
      _avisarFacturaNoGuardada(remision, numFactura, fechaFactura, e);
      return;
    }
    (window._facturaGuardadaDetail || (window._facturaGuardadaDetail = {}))[remision] =
      { num_factura: numFactura, fecha_factura: fechaFactura };
    var cambios = await _actualizarEstadoFacturado(remision, lineIds);
    lineas.forEach(function(dl, i) {
      var nuevo = cambios[dl.__row];
      if (!nuevo) return;
      dl.Estado_Entrega = nuevo;
      var badgeEl = lineas === detailWorkingLines && document.querySelector('#m-lines tr:nth-child(' + (i+1) + ') .badge');
      if (badgeEl) {
        badgeEl.textContent = nuevo;
        badgeEl.className = 'badge ' + (nuevo === 'Facturado' ? 'b-fac' : nuevo === 'Alistado' ? 'b-alistado' : 'b-ent');
      }
    });
  } catch (e) {
    console.error('Error guardando factura:', e);
    showToast('Error al guardar factura: ' + e.message, '#e74c3c');
  }
}

// Pasa a «Facturado» (o lo quita) las líneas entregadas que salieron en esa remisión. Lo usan el
// detalle y Despachos, y decide con lo que hay en la base (remisiones de cada línea y sus facturas).
// Devuelve {id de línea: estado nuevo} con las que cambiaron.
async function _actualizarEstadoFacturado(remision, lineIds) {
  var cambios = {};
  if (!lineIds.length) return cambios;
  var ped = await _sb.from('Pedidos').select('id,Estado_Entrega,Remisiones,Cant_Entregada,Fecha_Ult_Entrega').in('id', lineIds);
  if (ped.error) throw ped.error;
  var res = await _sb.from('EntregasPedido').select('remision,num_factura,fecha_factura').in('pedido_id', lineIds);
  if (res.error) throw res.error;
  var facturadas = {};
  (res.data || []).forEach(function(r) {
    if ((r.num_factura || '').trim() && (r.fecha_factura || '').trim()) facturadas[(r.remision || '').trim()] = true;
  });
  var filas = ped.data || [];
  for (var i = 0; i < filas.length; i++) {
    var p = filas[i];
    var entradas = parseEntregas(p.Remisiones, Number(p.Cant_Entregada) || 0, p.Fecha_Ult_Entrega);
    var rems = entradas.map(function(e) { return (e.remision || '').trim(); }).filter(Boolean);
    if (rems.indexOf(remision) === -1) continue;
    var todas = rems.every(function(r) { return facturadas[r]; });
    var actual = norm(p.Estado_Entrega);
    var nuevo = '';
    if (todas && (actual === 'entregado' || actual === 'alistado')) {
      nuevo = 'Facturado';
    } else if (!todas && actual === 'facturado') {
      nuevo = rems.length === entradas.length ? 'Entregado' : 'Alistado';
    }
    if (!nuevo) continue;
    var up = await _sb.from('Pedidos').update({ Estado_Entrega: nuevo, modificado_por: _uid() }).eq('id', p.id).select('id');
    if (up.error || !up.data || !up.data.length) {
      showToast('La factura se guardó, pero la línea no pasó a «' + nuevo + '»' +
        (up.error ? ': ' + up.error.message : ' (sin permiso para cambiar el pedido).'), '#c0392b', 9000);
      continue;
    }
    cambios[p.id] = nuevo;
  }
  _reflejarEstadosEnLista(cambios);
  return cambios;
}

// Lleva los estados recién cambiados a las líneas que usa la lista, para que no quede vieja.
function _reflejarEstadosEnLista(cambios) {
  if (!Object.keys(cambios).length) return;
  var tocadas = {};
  pedidos.forEach(function(l) {
    if (!cambios[l.__row]) return;
    l.Estado_Entrega = cambios[l.__row];
    tocadas[keyOf(l.Nombre_Empresa, l.Consecutivo, l.Cliente)] = true;
  });
  consecs.forEach(function(c) {
    if (tocadas[keyOf(c.Nombre_Empresa, c.Consecutivo, c.Cliente)]) c._cStatus = derivedStatus(getLinesFor(c));
  });
  renderTable();
}

// Vuelve a pintar en el detalle lo último que sí quedó guardado de una remisión.
function _restaurarFacturaDetalle(remision) {
  var guardada = (window._facturaGuardadaDetail || {})[remision];
  var fmap = window._facturaMapDetail || {};
  if (guardada) fmap[remision] = guardada; else delete fmap[remision];
  detailWorkingLines.forEach(function(l) {
    (l._entregas || []).forEach(function(e) {
      if ((e.remision || '').trim() !== remision) return;
      e._num_factura = guardada ? guardada.num_factura : '';
      e._fecha_factura = guardada ? guardada.fecha_factura : '';
    });
  });
  detailWorkingLines.forEach(function(l, li) { renderEntregasUI(li); });
  renderFacturaRemisiones();
}

// ── Reabrir la entrega de una remisión anulada ──
// Anular una remisión (Reportes → Remisiones Anuladas) solo la excluye del
// Kardex y la marca en rojo: NO toca Pedidos. Las líneas seguían con
// Cant_Entregada = Cantidad y la celda de asignación decía "sin pendiente por
// asignar", sin forma de volver a despachar (AGROMAX #134 de IASO, remisión
// IASO-RS-0114, 2026-10-08). Este botón devuelve a pendiente solo lo que ESA
// remisión entregó: quita su entrada de Pedidos.Remisiones, resta su cantidad
// de Cant_Entregada, recalcula Estado_Entrega y borra sus filas de
// EntregasPedido (si no, el Dashboard contaría la entrega dos veces).
// Todo se lee del servidor, no del modal: guardarTodo también refresca las
// entregas desde el servidor y pisaría cualquier baja hecha solo en pantalla.
var _reabriendoEntrega = false;
async function reabrirEntregaRemision(rem) {
  rem = String(rem || '').trim();
  if (!rem || activeIdx == null || !consecs[activeIdx]) return;
  if (!AUTH.canReabrirEntrega()) { showToast('No tienes permiso para reabrir entregas', '#e74c3c'); return; }
  if (_reabriendoEntrega || _guardadoEnCurso) return;
  if (_detailPedidoAnulado) { showToast('El pedido está anulado: no se puede reabrir una entrega', '#e74c3c'); return; }
  var c = consecs[activeIdx];
  var lineIds = detailWorkingLines.map(function(l) { return l && l.__row; }).filter(Boolean);
  if (!lineIds.length) return;
  if (!window.confirm('¿Reabrir la entrega de la remisión ' + rem + '?\n\n' +
      'Las líneas de este pedido que salieron en esa remisión vuelven a quedar pendientes de entrega ' +
      '(y se borra su registro de entrega). La remisión sigue anulada y su número no se reutiliza.\n\n' +
      'Los cambios sin guardar de esta ventana se perderán.')) return;

  _reabriendoEntrega = true;
  try {
    var anul = await _sb.from('RemisionesAnuladas').select('id').eq('Remision', rem).limit(1);
    if (anul.error) throw anul.error;
    if (!anul.data || !anul.data.length) throw new Error('La remisión ' + rem + ' no está registrada como anulada (Reportes → Remisiones Anuladas)');

    var ped = await _sb.from('Pedidos').select('id,Cantidad,Cant_Entregada,Remisiones,Fecha_Ult_Entrega,Estado_2').in('id', lineIds);
    if (ped.error) throw ped.error;
    var ent = await _sb.from('EntregasPedido').select('id,num_factura,fecha_factura').eq('remision', rem).in('pedido_id', lineIds);
    if (ent.error) throw ent.error;
    var conFactura = (ent.data || []).some(function(r) { return (r.num_factura || '').trim() || (r.fecha_factura || '').trim(); });
    if (conFactura) throw new Error('La remisión ' + rem + ' tiene factura registrada. Borra el N° de factura y la fecha (sección Facturación por remisión) y vuelve a intentar.');

    var cambios = [];
    (ped.data || []).forEach(function(p) {
      var entradas = parseEntregas(p.Remisiones, Number(p.Cant_Entregada) || 0, p.Fecha_Ult_Entrega);
      var quitar = entradas.filter(function(e) { return (e.remision || '').trim() === rem; });
      if (!quitar.length) return;
      var resto = entradas.filter(function(e) { return (e.remision || '').trim() !== rem; });
      var cantQuitada = quitar.reduce(function(s, e) { return s + (Number(e.cantidad) || 0); }, 0);
      var pedida = Number(p.Cantidad) || 0;
      var nuevaEnt = Math.max(0, (Number(p.Cant_Entregada) || 0) - cantQuitada);
      // Mismo criterio de Estado_Entrega que guardarTodo.
      var estado;
      if (pedida > 0 && nuevaEnt >= pedida) {
        estado = (resto.length > 0 && resto.every(function(e) { return (e.remision || '').trim() !== ''; })) ? 'Entregado' : 'Alistado';
      } else if (nuevaEnt > 0) {
        estado = 'Parcial';
      } else {
        estado = 'Recibido';
      }
      var maxFecha = '';
      resto.forEach(function(e) { if (e.fecha && e.fecha > maxFecha) maxFecha = e.fecha; });
      cambios.push({ id: p.id, upd: {
        Cant_Entregada: nuevaEnt,
        Cant_Pendiente: Math.max(0, pedida - nuevaEnt),
        Estado_Entrega: estado,
        Remisiones: formatEntregas(resto) || null,
        Fecha_Ult_Entrega: maxFecha || null,
        modificado_por: _uid()
      } });
    });

    for (var i = 0; i < cambios.length; i++) {
      var ru = await _sb.from('Pedidos').update(cambios[i].upd).eq('id', cambios[i].id).select('id');
      if (ru.error) throw ru.error;
      if (!ru.data || !ru.data.length) throw new Error('No se pudo actualizar la línea ' + cambios[i].id + ' (sin permiso sobre esta empresa). Vuelve a intentar.');
    }

    // Pedido "Cerrado" → vuelve a "Abierto" para poder despachar de nuevo.
    var reabrirPedido = cambios.length > 0 && derivedEstado2(ped.data || []) === 'Cerrado';
    if (reabrirPedido) {
      var r2 = await _sb.from('Pedidos').update({ Estado_2: 'Abierto', modificado_por: _uid() }).in('id', (ped.data || []).map(function(p) { return p.id; }));
      if (r2.error) throw r2.error;
    }

    // Se borra sobre TODAS las líneas del pedido (no solo las cambiadas) para que
    // un reintento tras un fallo a medias también limpie estas filas.
    var avisoEP = '';
    var del = await _sb.from('EntregasPedido').delete().eq('remision', rem).in('pedido_id', lineIds).select('id');
    if (del.error) avisoEP = ' · ⚠ no se pudo borrar el registro en EntregasPedido: ' + del.error.message;
    else if ((ent.data || []).length > (del.data || []).length) avisoEP = ' · ⚠ quedaron filas de EntregasPedido sin borrar (revisa permisos)';

    showToast(cambios.length
      ? '↩ Entrega reabierta: ' + cambios.length + ' línea(s) de la remisión ' + rem + ' vuelven a pendiente' + (reabrirPedido ? ' · el pedido pasó a Abierto' : '') + avisoEP
      : 'Ninguna línea de este pedido tiene ya la remisión ' + rem + ' (se recarga el pedido)' + avisoEP,
      avisoEP ? '#e67e22' : undefined);

    // Recargar y reabrir el modal sobre el mismo pedido (consecs se reordena).
    var reopenKey = keyOf(c.Nombre_Empresa, c.Consecutivo, c.Cliente);
    await loadFromAPI();
    var ni = consecs.findIndex(function(cc) { return keyOf(cc.Nombre_Empresa, cc.Consecutivo, cc.Cliente) === reopenKey; });
    if (ni >= 0) openDetail(ni);
  } catch (err) {
    showToast('❌ ' + ((err && err.message) || err), '#e74c3c');
  } finally {
    _reabriendoEntrega = false;
  }
}

// Apartado activo de ESTA línea (por empresa origen). Se renderiza
// encima del selector: convierte a entrega ("Emitir entrega" añade un
// chip que salta el tope de disponible neto, porque consume la reserva)
// o lo libera ("Liberar").
function _apartadoLineaHtml(i, l, empresaPedido) {
  if (!l || !l.__row) return '';
  var apas = apartadosPorLinea[l.__row] || [];
  if (!apas.length) return '';
  var c = (activeIdx != null) ? consecs[activeIdx] : null;
  var contado = c ? esContado(c.Plazo_Pago) : false;
  var lineaBonif = /bonificado/i.test(String(l.Producto || '')) ||
    (function(v) { var s = String(v || '').trim().toLowerCase(); return s === 'sí' || s === 'si'; })(l.Bonificado);
  var protegido = contado || lineaBonif;
  var rows = apas.map(function(a) {
    var sig = getSigla(a.empresa_stock);
    return '<div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;margin-top:3px">' +
      '<span style="font-weight:700">🔒 ' + a.cantidad + ' ud apartadas · ' + escHtml(sig) + '</span>' +
      (a.origenOC
        ? '<span title="Estas unidades llegaron con la orden de compra de traslado de este pedido: solo esta línea puede despacharlas" style="font-size:0.68rem;background:#ede9fe;color:#6d28d9;padding:1px 6px;border-radius:8px;font-weight:700">de OC ' + escHtml(a.origenOC) + '</span>'
        : '') +
      '<button type="button" onclick="emitirEntregaApartado(' + i + ',\'' + escHtml(a.empresa_stock).replace(/'/g,"\\'") + '\',' + a.cantidad + ')" ' +
        'style="background:#16a34a;color:#fff;border:none;border-radius:4px;padding:2px 8px;font-size:0.72rem;font-weight:700;cursor:pointer">Emitir entrega</button>' +
      (AUTH.canDescomprometer()
        ? '<button type="button" onclick="descomprometerLinea(' + i + ',\'' + escHtml(a.empresa_stock).replace(/'/g,"\\'") + '\',' + a.cantidad + ',' + (protegido ? 'true' : 'false') + ')" ' +
            'style="background:#fffbeb;color:#b45309;border:1px solid #b45309;border-radius:4px;padding:2px 8px;font-size:0.72rem;font-weight:700;cursor:pointer">Liberar</button>'
        : '') +
    '</div>';
  }).join('');
  return '<div style="font-size:0.72rem;color:#7c4a03;background:#fffbeb;border:1px solid #fde68a;padding:4px 6px;border-radius:4px;margin-bottom:4px">' +
    'Stock ya apartado para este pedido:' + rows + '</div>';
}

// Panel "Quién tiene este producto apartado" — se muestra cuando el
// disponible neto de la línea NO alcanza para cubrir lo pendiente.
// Lista los OTROS pedidos que reservan el producto, ordenados con los
// mejores candidatos a liberar arriba (cmpPrioridadLiberacion).
function _competenciaApartadoHtml(l, empresaPedido) {
  if (!l || !existSnapshot) return '';
  var prodStock = _normProdSel(l.Producto);
  var pend = Math.max(0, (Number(l.Cantidad) || 0) - (Number(l.Cant_Entregada) || 0));
  if (pend <= 0) return '';
  // disponible neto total (empresas visibles) para este producto. Un pedido
  // de GRANEL solo compite por el stock de GRANEL (nunca por el del holding).
  var lista = Existencias.getPorEmpresa(existSnapshot, prodStock, l.Presentacion, { neto: true, soloGranel: _esGranel(empresaPedido) });
  var netoTotal = lista.reduce(function(s, x) { return s + Math.max(0, x.disponibleNeto || 0); }, 0);
  if (netoTotal >= pend) return '';

  var thisKey = (activeIdx != null && consecs[activeIdx])
    ? _keyPed(consecs[activeIdx].Nombre_Empresa, consecs[activeIdx].Consecutivo, consecs[activeIdx].Cliente) : '';
  // reunir competencia sobre TODAS las empresas donde hay apartado de este producto
  var vistos = {}, comp = [];
  Object.keys(apartadosPorProdEmp).forEach(function(k) {
    if (k.indexOf(prodStock + '||') !== 0) return;
    (apartadosPorProdEmp[k] || []).forEach(function(r) {
      if (r._pedKey === thisKey) return;
      var vk = (r._esMuestra ? 'M|' + _keySC(r.empresa_pedido, r.consecutivo) : 'P|' + r._pedKey) + '||' + norm(r.empresa_stock);
      if (vistos[vk]) return; vistos[vk] = 1;
      if (r._esMuestra) {
        comp.push({
          _esMuestra: true, muestra_id: r.muestra_id,
          empresa_pedido: r.empresa_pedido, consecutivo: r.consecutivo,
          cliente: r.cliente || '', cantidad: r.cantidad,
          _empStock: r.empresa_stock, _empStockSigla: getSigla(r.empresa_stock),
          Plazo_Pago: '', Precio_Facturacion: '', Fecha_Compromiso: r.Fecha_Compromiso || ''
        });
        return;
      }
      var c = _pedidoPorId[r.pedido_id] || null;
      comp.push({
        pedido_id: r.pedido_id, empresa_pedido: r.empresa_pedido, consecutivo: r.consecutivo,
        cliente: r.cliente || (c && c.Cliente) || '', cantidad: r.cantidad,
        _empStock: r.empresa_stock, _empStockSigla: getSigla(r.empresa_stock),
        bonificado: r.bonificado || '',
        Plazo_Pago: c ? (c.Plazo_Pago || '') : '',
        Precio_Facturacion: c ? (c.Precio_Facturacion || '') : '',
        Fecha_Compromiso: c ? (c.Fecha_Compromiso || '') : ''
      });
    });
  });
  comp.sort(cmpPrioridadLiberacion);
  var puede = AUTH.canDescomprometer();
  if (!comp.length) {
    // Neto bajo pero sin apartados de otros pedidos en tabla → lo retiene
    // stock reservado vía solicitudes de compra a otras empresas (OC de traslado).
    return '<div style="font-size:0.72rem;background:#fef9c3;border:1px solid #fde047;padding:5px 7px;border-radius:4px;margin-bottom:4px;color:#854d0e">' +
      '⚠️ Disponible neto insuficiente (' + Math.round(netoTotal) + ' / ' + pend + ' pend.). El stock está reservado por solicitudes de compra a otras empresas — revisa el módulo Órdenes de Compra.' +
    '</div>';
  }
  var filas = comp.slice(0, 5).map(function(x) {
    var esC = esContado(x.Plazo_Pago);
    var esBonif = String(x.bonificado || '').trim().toLowerCase() === 'sí' || String(x.bonificado || '').trim().toLowerCase() === 'si';
    var tipoBadge;
    if (x._esMuestra) {
      tipoBadge = '<span style="background:#ede9fe;color:#6d28d9;padding:1px 6px;border-radius:8px;font-size:0.68rem;font-weight:700" title="Grupo más protegido">Muestra</span>';
    } else if (esBonif) {
      tipoBadge = '<span style="background:#ede9fe;color:#6d28d9;padding:1px 6px;border-radius:8px;font-size:0.68rem;font-weight:700" title="Grupo más protegido">Bonificado</span>';
    } else {
      var plBadge = '<span style="background:' + (esC ? '#dcfce7' : '#f1f5f9') + ';color:' + (esC ? '#166534' : '#475569') + ';padding:1px 6px;border-radius:8px;font-size:0.68rem;font-weight:700">' + (esC ? 'Contado' : (_normalizePlazo(x.Plazo_Pago) || 'Crédito')) + '</span>';
      var pr = String(x.Precio_Facturacion || '').trim();
      var prRank = _precioRank(pr);
      var prBadge = pr ? '<span style="background:' + (prRank >= 2 ? '#dcfce7' : '#f1f5f9') + ';color:' + (prRank >= 2 ? '#166534' : '#475569') + ';padding:1px 6px;border-radius:8px;font-size:0.68rem;font-weight:700">' + escHtml(pr) + '</span>' : '';
      tipoBadge = plBadge + prBadge;
    }
    var fc = x.Fecha_Compromiso ? ((x._esMuestra ? 'aplic. ' : 'entrega ') + fmtDate(x.Fecha_Compromiso)) : 'sin fecha';
    var libBtn = puede
      ? (x._esMuestra
          ? '<button type="button" onclick="descomprometerOtroMuestra(\'' + escHtml(String(x.empresa_pedido)).replace(/'/g,"\\'") + '\',\'' + escHtml(String(x.consecutivo)).replace(/'/g,"\\'") + '\',' + x.muestra_id + ',\'' + escHtml(String(x._empStock)).replace(/'/g,"\\'") + '\')" ' +
              'style="background:#fff;color:#6d28d9;border:1px solid #6d28d9;border-radius:4px;padding:1px 7px;font-size:0.7rem;font-weight:700;cursor:pointer;white-space:nowrap">Liberar</button>'
          : '<button type="button" onclick="descomprometerOtro(\'' + escHtml(x.empresa_pedido).replace(/'/g,"\\'") + '\',\'' + escHtml(String(x.consecutivo)).replace(/'/g,"\\'") + '\',' + x.pedido_id + ',\'' + escHtml(x._empStock).replace(/'/g,"\\'") + '\',' + ((esC || esBonif) ? 'true' : 'false') + ')" ' +
              'style="background:#fff;color:#b45309;border:1px solid #b45309;border-radius:4px;padding:1px 7px;font-size:0.7rem;font-weight:700;cursor:pointer;white-space:nowrap">Liberar</button>')
      : '';
    return '<div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;padding:3px 0;border-top:1px solid #f1f5f9">' +
      '<span style="font-weight:700">' + escHtml(getSigla(x.empresa_pedido)) + (x._esMuestra ? ' Muestra' : '') + ' #' + escHtml(String(x.consecutivo)) + '</span>' +
      '<span style="color:#475569">' + escHtml(x.cliente || '—') + '</span>' +
      tipoBadge +
      '<span style="color:#64748b;font-size:0.7rem">' + x.cantidad + ' ud · ' + escHtml(x._empStockSigla) + ' · ' + fc + '</span>' +
      libBtn +
    '</div>';
  }).join('');
  var mas = comp.length > 5 ? '<div style="color:#64748b;font-size:0.7rem;margin-top:2px">… y ' + (comp.length - 5) + ' más</div>' : '';
  return '<div style="font-size:0.72rem;background:#fef9c3;border:1px solid #fde047;padding:5px 7px;border-radius:4px;margin-bottom:4px">' +
    '<div style="font-weight:700;color:#854d0e;margin-bottom:2px">⚠️ Disponible neto insuficiente (' + Math.round(netoTotal) + ' / ' + pend + ' pend.). Quién tiene este producto apartado — mejores candidatos a liberar arriba:</div>' +
    filas + mas +
  '</div>';
}

// Una fila del detalle «para qué pedidos está apartado»: pedido, cliente, unidades y de qué tipo
// es la reserva. Marca la del pedido que se está gestionando.
function _apartadoDetalleFila(d, l) {
  var propio = d.pedido_id != null && l && Number(d.pedido_id) === Number(l.__row);
  var ped, cli, tag;
  if (d.tipo === 'muestra') {
    ped = getSigla(d.empresa_pedido) + ' Muestra #' + d.consecutivo;
    cli = d.cliente;
    tag = 'muestra';
  } else if (d.tipo === 'solicitud') {
    var ref = _parseRefPedido(d.ref_pedido);
    var p = d.pedido_id != null ? _pedidoPorId[d.pedido_id] : null;
    ped = ref ? getSigla(ref.empresa) + ' #' + ref.consecutivo : String(d.ref_pedido || '');
    cli = p ? (p.Cliente || '') : '';
    tag = 'solicitud de compra OC ' + d.oc_consecutivo + ' (' + (d.aprobacion === 'Aprobada' ? (d.diferida ? 'aprobada, se traslada al remisionar el pedido' : 'aprobada, falta legalizar') : 'por aprobar') + ')';
  } else {
    var oc = _apartadoOrigenOC(d);
    ped = getSigla(d.empresa_pedido) + ' #' + d.consecutivo;
    cli = d.cliente;
    tag = 'apartado' + (oc ? ' · de OC ' + oc : '');
  }
  return '<div style="margin-left:8px">• <b>' + escHtml(ped) + '</b>' + (cli ? ' · ' + escHtml(cli) : '') +
    ' · ' + d.cantidad + ' ud · <span style="color:#64748b">' + escHtml(tag) + '</span>' +
    (propio ? ' <span style="background:#dbeafe;color:#1d4ed8;padding:0 5px;border-radius:8px;font-weight:700">este pedido</span>' : '') +
    (d.tipo === 'solicitud'
      ? ' ' + _btnLiberarOC(d.oc_id, 'Anula la OC ' + d.oc_consecutivo + ' y libera esas ' + d.cantidad + ' ud en ' + getSigla(d.empresa_stock) + '. La línea del pedido no se borra.')
      : '') +
  '</div>';
}

// Botón «Liberar» de una OC de traslado viva (ver liberarOC). Solo a quien puede descomprometer.
function _btnLiberarOC(ocId, titulo, etiqueta) {
  if (ocId == null || !AUTH.canDescomprometer()) return '';
  return '<button type="button" onclick="liberarOC(' + Number(ocId) + ')" title="' + escHtml(titulo) + '" ' +
    'style="background:#fff;color:#b45309;border:1px solid #b45309;border-radius:4px;padding:1px 7px;font-size:0.7rem;font-weight:700;cursor:pointer;white-space:nowrap">' +
    escHtml(etiqueta || 'Liberar') + '</button>';
}

// Detalle de PARA QUÉ PEDIDOS está apartado el producto de la línea, por empresa de stock.
// Es lo que hay detrás del «(n apartado)» de cada opción del selector: apartados de pedidos,
// de muestras y solicitudes de compra a esa empresa. Va plegado; al elegir una empresa en el
// selector se abre y resalta su grupo (onAsignEmpresaChange).
function _apartadoDetalleHtml(i, l, empresaPedido) {
  if (!l || !existSnapshot || typeof Existencias === 'undefined' || !Existencias.getApartadoDetalle) return '';
  var det = Existencias.getApartadoDetalle(existSnapshot, _normProdSel(l.Producto), { soloGranel: _esGranel(empresaPedido) });
  if (!det.length) return '';
  var porEmp = {}, orden = [];
  det.forEach(function(d) {
    var k = norm(d.empresa_stock);
    if (!porEmp[k]) { porEmp[k] = { emp: d.empresa_stock, total: 0, filas: [] }; orden.push(k); }
    porEmp[k].total += d.cantidad;
    porEmp[k].filas.push(d);
  });
  orden.sort(function(a, b) { return getSigla(porEmp[a].emp).localeCompare(getSigla(porEmp[b].emp), 'es'); });
  var resumen = orden.map(function(k) { return getSigla(porEmp[k].emp) + ' ' + Math.round(porEmp[k].total * 100) / 100; }).join(' · ');
  var grupos = orden.map(function(k) {
    var g = porEmp[k];
    return '<div class="asig-apa-grupo" data-emp="' + escHtml(k) + '" style="margin-top:3px;padding:2px 4px;border-radius:4px">' +
      '<b>' + escHtml(getSigla(g.emp)) + '</b> · ' + Math.round(g.total * 100) / 100 + ' ud apartadas' +
      g.filas.map(function(d) { return _apartadoDetalleFila(d, l); }).join('') +
    '</div>';
  }).join('');
  return '<details class="asig-apa-det" data-i="' + i + '" style="font-size:0.70rem;color:#7c4a03;background:#fffbeb;border:1px solid #fde68a;padding:3px 6px;border-radius:4px;margin-top:3px">' +
    '<summary style="cursor:pointer;font-weight:700">🔒 Apartado (' + escHtml(resumen) + ') — ver para qué pedidos</summary>' +
    grupos +
  '</details>';
}

// ── Asignación de existencias a la entrega ────────────────
// Renderiza la celda que reemplaza al viejo qty-input libre.
// Muestra un selector de empresa origen (con las existencias
// disponibles para el producto/presentación de la línea) + input
// cantidad + botón añadir, y una lista de chips con las
// asignaciones ya cargadas (aún no persistidas).
function renderAsignacionCell(i, l, empresaPedido) {
  // Si la línea no tiene pendiente (Cant_Entregada ≥ Cantidad) no se
  // permite asignar más stock. Se muestra un aviso en lugar del
  // selector. Se sigue reservando un contenedor de chips vacío para
  // que refreshAsignacionCell/renderAsignacionChips no fallen.
  // Pedido bloqueado por cartera: no se permite asignar stock / registrar entrega.
  if (_detailBloqueadoCartera) {
    return '<div style="font-size:0.72rem;color:#b91c1c;background:#fef2f2;border:1px solid #fecaca;padding:4px 8px;border-radius:4px;font-weight:700">' +
             (_detailPendienteAprobacion ? '⏳ Pendiente de aprobación de Cartera' : '🚫 Bloqueado por cartera') + ' — no se puede registrar entrega' +
           '</div>' +
           '<div class="asig-chips" data-i="' + i + '" style="margin-top:4px"></div>';
  }

  var pedida = Number(l.Cantidad) || 0;
  var yaEntregada = Number(l.Cant_Entregada) || 0;
  var pendienteBase = Math.max(0, pedida - yaEntregada);
  if (pendienteBase <= 0) {
    return '<div style="font-size:0.72rem;color:#276749;background:#f0fff4;border:1px solid #9ae6b4;padding:4px 8px;border-radius:4px;font-weight:700">' +
             '✓ Línea entregada — sin pendiente por asignar' +
           '</div>' +
           '<div class="asig-chips" data-i="' + i + '" style="margin-top:4px"></div>';
  }

  // Unidades de esta línea que ya están en una OC sin legalizar: no se asignan ahora.
  var ocLinea = _ocEnCaminoLinea(l);
  var libreBase = Math.max(0, pendienteBase - ocLinea.cant);

  var prodStock = _normProdSel(l.Producto);
  var opciones = '';
  if (existSnapshot && typeof Existencias !== 'undefined') {
    // {neto:true} → el selector ofrece "disponible neto" = existencia física
    // − apartado (de este y otros pedidos). Así no se sobre-promete stock ya
    // reservado. La conversión del apartado PROPIO a entrega va por los chips
    // "🔒 apartadas" de abajo, que no pasan por este tope.
    // Un pedido de GRANEL solo puede descontar de GRANEL (nunca se le arma
    // una solicitud de compra/traslado desde otra empresa del holding).
    var lista = Existencias.getPorEmpresa(existSnapshot, prodStock, l.Presentacion, { neto: true, soloGranel: _esGranel(empresaPedido) });
    lista.sort(function(a, b) {
      var aEsPedido = norm(a.empresa) === norm(empresaPedido) ? 0 : 1;
      var bEsPedido = norm(b.empresa) === norm(empresaPedido) ? 0 : 1;
      if (aEsPedido !== bEsPedido) return aEsPedido - bEsPedido;
      return a.sigla.localeCompare(b.sigla, 'es');
    });
    opciones = lista.map(function(x) {
      var marca = norm(x.empresa) === norm(empresaPedido) ? ' ★' : '';
      var netoRaw = Math.round((x.disponibleNeto != null ? x.disponibleNeto : x.disponible) * 100) / 100;
      var apaRaw = Math.round((x.apartado || 0) * 100) / 100;
      var yaSesion = _asignadoEnSesion(x.empresa, prodStock);
      var dispRest = Math.max(0, netoRaw - yaSesion);
      var etiqueta = x.sigla + marca + ' · ' + dispRest + ' disp. neto'
        + (apaRaw > 0 ? ' (' + apaRaw + ' apartado)' : '')
        + (yaSesion > 0 ? ' · base ' + netoRaw : '');
      return '<option value="' + escHtml(x.empresa) + '" data-disp="' + netoRaw + '">' +
        escHtml(etiqueta) + '</option>';
    }).join('');
  }
  var selectHTML = opciones
    ? '<select class="asig-empresa" data-i="' + i + '" onchange="onAsignEmpresaChange(' + i + ')" style="width:100%;font-size:0.75rem;padding:2px 4px">' +
        '<option value="">— Empresa origen —</option>' + opciones +
      '</select>'
    : '<div style="font-size:0.72rem;color:#a94442;background:#fdecea;border:1px solid #f5c2c0;padding:2px 6px;border-radius:4px">Sin disponible neto (todo el stock está apartado o no hay existencia)</div>';
  var refBar = '<div class="asig-ref-bar" style="display:flex;gap:8px;font-size:0.70rem;margin-bottom:4px;padding:2px 6px;background:#eef6fc;border-radius:4px;color:#1a5276;font-weight:600">' +
    '<span>Pedida: <b>' + pedida + '</b></span>' +
    '<span style="color:#b0bec5">|</span>' +
    '<span>Pend: <b style="color:' + (pendienteBase > 0 ? '#e67e22' : '#27ae60') + '">' + pendienteBase + '</b></span>' +
    (ocLinea.cant > 0
      ? '<span style="color:#b0bec5">|</span><span title="Unidades en una OC de traslado pendiente (el inventario se mueve al remisionar el pedido)">En OC: <b style="color:#c0392b">' + ocLinea.cant + '</b></span>'
      : '') +
  '</div>';
  // Todo lo pendiente está en OC: solo queda lo que ya esté apartado (Emitir entrega).
  if (ocLinea.cant > 0 && libreBase <= 0) {
    return refBar + _apartadoLineaHtml(i, l, empresaPedido) + _ocEnCaminoHtml(ocLinea, 0, i) +
      '<div class="asig-chips" data-i="' + i + '" style="margin-top:4px"></div>';
  }
  return refBar + _apartadoLineaHtml(i, l, empresaPedido) +
    (ocLinea.cant > 0 ? _ocEnCaminoHtml(ocLinea, libreBase, i) : '') +
    _competenciaApartadoHtml(l, empresaPedido) + selectHTML +
    _apartadoDetalleHtml(i, l, empresaPedido) +
    '<div style="display:flex;gap:4px;margin-top:3px">' +
      '<input type="number" class="asig-cant" data-i="' + i + '" min="0" step="1" placeholder="0" style="width:60px;font-size:0.75rem;padding:2px 4px;text-align:right" oninput="validateAsignCant(' + i + ')">' +
      '<button type="button" onclick="addAsignacion(' + i + ')" ' +
        'style="background:#3498db;color:#fff;border:none;border-radius:4px;padding:2px 8px;font-size:0.75rem;font-weight:700;cursor:pointer">+ Añadir</button>' +
    '</div>' +
    '<div class="asig-chips" data-i="' + i + '" style="margin-top:4px"></div>';
}

// Re-renderiza la celda de asignación (por ejemplo cuando cambia la
// cantidad pedida y ahora hay o deja de haber pendiente). Preserva
// las asignaciones ya cargadas en memoria (dl._asignaciones).
function refreshAsignacionCell(i) {
  if (activeIdx == null) return;
  var td = document.querySelector('#m-lines td[data-idx="' + i + '"]');
  if (!td) return;
  var c = consecs[activeIdx];
  var l = detailWorkingLines[i];
  if (!c || !l) return;
  td.innerHTML = renderAsignacionCell(i, l, c.Nombre_Empresa);
  renderAsignacionChips(i);
}

// Máximo asignable ahora mismo para la línea i:
// mínimo entre lo pendiente por entregar y lo disponible libre
// en la empresa seleccionada. Devuelve null si aún no hay empresa
// seleccionada (no se puede acotar el tope).
function _maxAsignable(i) {
  var sel = document.querySelector('.asig-empresa[data-i="' + i + '"]');
  if (!sel || !sel.value) return null;
  var dl = detailWorkingLines[i];
  if (!dl) return null;
  var disp = Number(sel.selectedOptions[0] && sel.selectedOptions[0].dataset.disp) || 0;
  var pendiente = _pendienteLibre(i);
  var yaEnSesion = _asignadoEnSesion(sel.value, dl.Producto, i);
  var libre = Math.max(0, disp - yaEnSesion);
  return Math.min(pendiente, libre);
}

function onAsignEmpresaChange(i) {
  // Si la empresa elegida tiene unidades apartadas, abre el detalle de para qué pedidos y
  // resalta su grupo; las demás empresas quedan sin resaltar.
  var det = document.querySelector('.asig-apa-det[data-i="' + i + '"]');
  if (det) {
    var selE = document.querySelector('.asig-empresa[data-i="' + i + '"]');
    var empN = selE && selE.value ? norm(selE.value) : '';
    var hay = false;
    [].forEach.call(det.querySelectorAll('.asig-apa-grupo'), function(g) {
      var es = !!empN && g.getAttribute('data-emp') === empN;
      g.style.background = es ? '#fef3c7' : '';
      if (es) hay = true;
    });
    if (hay) det.open = true;
  }
  // Ajusta el placeholder + revalida el input actual al cambiar la empresa.
  var inp = document.querySelector('.asig-cant[data-i="' + i + '"]');
  if (!inp) return;
  var tope = _maxAsignable(i);
  if (tope == null) {
    inp.removeAttribute('max');
    inp.placeholder = '0';
    inp.classList.remove('error');
    inp.title = '';
    return;
  }
  inp.max = tope;
  inp.placeholder = 'máx ' + tope;
  validateAsignCant(i);
}

// Validación en vivo mientras el usuario tipea la cantidad.
// Estrategia:
//   • Sin empresa seleccionada → borde rojo + tooltip explicativo,
//     no se puede clampear porque no conocemos el tope.
//   • Con empresa seleccionada → si el valor supera el tope
//     (min pendiente, disponible libre), se recorta al tope al
//     instante y se avisa mediante un tooltip persistente.
function validateAsignCant(i, _skipPropagate) {
  var inp = document.querySelector('.asig-cant[data-i="' + i + '"]');
  var sel = document.querySelector('.asig-empresa[data-i="' + i + '"]');
  if (!inp) return;
  var cant = Number(inp.value) || 0;
  if (cant <= 0) {
    inp.classList.remove('error');
    inp.title = '';
    if (!_skipPropagate) _propagateValidationSameProducto(i);
    return;
  }
  if (!sel || !sel.value) {
    inp.classList.add('error');
    inp.title = 'Selecciona primero la empresa origen';
    if (!_skipPropagate) _propagateValidationSameProducto(i);
    return;
  }
  var dl = detailWorkingLines[i];
  var pendiente = _pendienteLibre(i);
  var enOC = dl ? _ocEnCaminoLinea(dl).cant : 0;
  var disp = Number(sel.selectedOptions[0] && sel.selectedOptions[0].dataset.disp) || 0;
  var yaEnSesion = dl ? _asignadoEnSesion(sel.value, dl.Producto, i) : 0;
  var libre = Math.max(0, disp - yaEnSesion);
  var tope = Math.min(pendiente, libre);

  if (cant > tope) {
    // Auto-clamp: no dejamos que el input tenga valores fuera de rango.
    inp.value = tope;
    inp.max = tope;
    var motivo = (tope === pendiente && pendiente <= libre)
      ? (enOC > 0
          ? 'Ajustado a lo que no está en una OC de traslado (' + pendiente + '): las ' + enOC + ' ud en OC se entregan con «Entregar con OC» cuando estén aprobadas'
          : 'Ajustado al pendiente por entregar (' + pendiente + ')')
      : 'Ajustado al disponible en esa empresa (' + libre + ')';
    inp.title = motivo;
    // Marcamos el borde rojo brevemente como feedback visual del recorte,
    // luego lo quitamos para no confundir con un error persistente.
    inp.classList.add('error');
    clearTimeout(inp._clampTimer);
    inp._clampTimer = setTimeout(function() { inp.classList.remove('error'); }, 900);
    if (!_skipPropagate) _propagateValidationSameProducto(i);
    return;
  }
  inp.classList.remove('error');
  inp.title = '';
  if (!_skipPropagate) _propagateValidationSameProducto(i);
}

// Al cambiar el valor tipeado en la línea i, revalidamos las líneas
// hermanas que comparten producto: si el usuario tipea 100 en la
// línea A del mismo pool, la línea B del mismo producto tiene que
// recortarse al pool restante. Se marca con _skipPropagate=true para
// evitar recursión infinita.
function _propagateValidationSameProducto(i) {
  var dl = detailWorkingLines[i];
  if (!dl) return;
  var prodN = _normProdSel(dl.Producto);
  (detailWorkingLines || []).forEach(function(other, j) {
    if (j === i || !other) return;
    if (_normProdSel(other.Producto) !== prodN) return;
    validateAsignCant(j, true);
  });
}

function _pendienteRestante(i) {
  var dl = detailWorkingLines[i];
  if (!dl) return 0;
  var pedida = Number(dl.Cantidad) || 0;
  var yaEntregada = (dl._entregas || []).reduce(function(s, e) { return s + (e.cantidad || 0); }, 0);
  var yaAsignada = (dl._asignaciones || []).reduce(function(s, a) { return s + (a.cantidad || 0); }, 0);
  return Math.max(0, pedida - yaEntregada - yaAsignada);
}

// Lo que de la línea i aún se puede asignar AHORA con el selector de empresa: lo pendiente
// menos lo que ya está en una OC de traslado sin legalizar. Esas unidades no se despachan
// del stock de la empresa ni se vuelven a pedir: salen cuando la OC se legalice, ya
// apartadas para esta línea («Emitir entrega»). Lo no cubierto por una OC no cambia.
function _pendienteLibre(i) {
  var dl = detailWorkingLines[i];
  if (!dl) return 0;
  var m = _ocEnCaminoLinea(dl);
  // Lo entregable por OC que aún no tiene chip sigue reservado para «Entregar con OC»: no es libre.
  var sinChip = Math.max(0, (m.entregable || 0) - _chipsOCLinea(i));
  return Math.max(0, _pendienteRestante(i) - (m.bloqueada || 0) - sinChip);
}

// Unidades de la línea i que ya tienen un chip «Entregar con OC» en esta sesión.
function _chipsOCLinea(i) {
  var dl = detailWorkingLines[i];
  return ((dl && dl._asignaciones) || []).reduce(function(s, a) {
    return a._fromOC ? s + (Number(a.cantidad) || 0) : s;
  }, 0);
}

// Cuánto se puede entregar AHORA con las OC diferidas aprobadas de la línea i.
function _ocEntregableAhora(i) {
  var dl = detailWorkingLines[i];
  if (!dl) return 0;
  var m = _ocEnCaminoLinea(dl);
  return Math.max(0, Math.min((m.entregable || 0) - _chipsOCLinea(i), _pendienteRestante(i)));
}

// Aviso del modal para una línea con unidades en OC sin legalizar. Si hay OC diferidas ya
// aprobadas ofrece «Entregar con OC»: al remisionar el pedido la OC se legaliza sola y el stock
// sale de la empresa origen en ese momento (no antes).
function _ocEnCaminoHtml(m, libre, i) {
  var entAhora = (i != null) ? _ocEntregableAhora(i) : 0;
  var entregable = m.entregable || 0;
  var bloqueada = m.bloqueada || 0;
  return '<div style="font-size:0.72rem;color:#7d2820;background:#fdf2f0;border:1px solid #f5c2c0;padding:4px 6px;border-radius:4px;margin-bottom:4px">' +
    '🛒 <b>' + m.cant + ' ud</b> de esta línea están en una orden de compra de traslado: ' + escHtml(_ocEnCaminoTxt(m)) + '. ' +
    (libre > 0
      ? 'Ahora solo puedes asignar ' + libre + ' ud de otro stock; '
      : 'Por ahora no se puede asignar nada más de esta línea de otro stock; ') +
    (entregable > 0
      ? 'las ' + entregable + ' ud de OC aprobadas se entregan con «Entregar con OC» (el stock sale de la empresa origen al remisionar el pedido, no antes)'
        + (bloqueada > 0 ? '; las ' + bloqueada + ' ud restantes se pueden entregar cuando se aprueben en Órdenes.' : '.')
      : 'esas ' + m.cant + ' ud se pueden entregar cuando la OC esté aprobada en Órdenes.') +
    (entAhora > 0
      ? '<div style="margin-top:3px"><button type="button" onclick="entregarConOC(' + i + ',' + entAhora + ')" ' +
        'style="background:#16a34a;color:#fff;border:none;border-radius:4px;padding:2px 8px;font-size:0.72rem;font-weight:700;cursor:pointer" ' +
        'title="Agrega a esta entrega las unidades de la OC aprobada. Al guardar con remisión, la OC se legaliza sola (RE/RS) y el inventario se mueve en ese momento.">🚚 Entregar ' + entAhora + ' ud con OC</button></div>'
      : '') +
    (AUTH.canDescomprometer()
      ? '<div style="display:flex;gap:6px;flex-wrap:wrap;margin-top:3px">' + (m.ocs || []).map(function(o) {
          return _btnLiberarOC(o.id, 'Anula la OC ' + o.consecutivo + ' y libera esas ' + o.cantidad + ' ud en ' + getSigla(o.origen) + '. La línea del pedido no se borra.', 'Liberar ' + o.cantidad + ' ud');
        }).join('') + '</div>'
      : '') +
  '</div>';
}

// Normalización de producto compatible con Existencias._normProd
// (whitespace-collapse + trim, sin cambiar mayúsculas). Debe coincidir
// para que el "disponible por empresa/producto" del snapshot y las
// sumas de esta sesión hablen del mismo producto.
function _normProdSel(s) { return String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/\s*bonificado\s*/gi, ' ').replace(/\s+/g, ' ').trim(); }

// Suma en TODA la sesión (todas las líneas del pedido) las cantidades
// dirigidas a esa (empresa_stock, producto). Incluye:
//   • chips ya confirmados en cualquier línea (dl._asignaciones);
//   • valores tipeados aún sin confirmar en las OTRAS líneas
//     (input .asig-cant) — así, tan pronto como el usuario tipea 100
//     en la línea A, la línea B ya ve el pool restante recalculado
//     sin necesidad de que la línea A haga clic en "+ Añadir".
// excludeLineIdx: índice de la línea que se está validando (se
//   excluye del "typed" para no contarse a sí misma).
function _asignadoEnSesion(empresa, producto, excludeLineIdx) {
  var empN = norm(empresa);
  var prodN = _normProdSel(producto);
  var total = 0;
  (detailWorkingLines || []).forEach(function(dl, j) {
    if (!dl) return;
    if (_normProdSel(dl.Producto) !== prodN) return;
    // Chips confirmados (cuentan siempre, también en la propia línea
    // porque validamos una asignación NUEVA sobre el resto). Los chips
    // "_fromApartado" NO cuentan: consumen una reserva que el disponible
    // neto ya tiene descontada (sería doble resta).
    if (dl._asignaciones) {
      dl._asignaciones.forEach(function(a) {
        if (a._fromApartado) return;
        // «Entregar con OC»: el stock viene de la OC (se traslada al remisionar), no del disponible
        // del destino: tampoco cuenta contra el pool de esa empresa.
        if (a._fromOC) return;
        if (norm(a.empresa_stock) === empN) total += (Number(a.cantidad) || 0);
      });
    }
    // Valor tipeado en otras líneas (aún sin +Añadir) — se cuenta
    // sólo si la empresa seleccionada en esa otra línea coincide.
    if (j !== excludeLineIdx) {
      var sel = document.querySelector('.asig-empresa[data-i="' + j + '"]');
      var inp = document.querySelector('.asig-cant[data-i="' + j + '"]');
      if (sel && inp && norm(sel.value) === empN) {
        var v = Number(inp.value) || 0;
        if (v > 0) total += v;
      }
    }
  });
  return total;
}

function addAsignacion(i) {
  var dl = detailWorkingLines[i];
  if (!dl) return;
  if (_detailBloqueadoCartera) {
    showToast('🚫 Pedido ' + _txtVetoTramite() + ': no se puede registrar entrega de producto', '#e74c3c');
    return;
  }
  var sel = document.querySelector('.asig-empresa[data-i="' + i + '"]');
  var inp = document.querySelector('.asig-cant[data-i="' + i + '"]');
  if (!sel || !inp) return;
  var empresa = sel.value;
  var cant = Number(inp.value) || 0;
  if (!empresa) { showToast('Selecciona la empresa origen', '#e67e22'); return; }
  if (cant <= 0) { showToast('Ingresa una cantidad mayor a 0', '#e67e22'); return; }

  // Reutiliza la validación en vivo. Si quedó en error, mostramos
  // el motivo (guardado en title) y bloqueamos.
  validateAsignCant(i);
  if (inp.classList.contains('error')) {
    showToast(inp.title || 'Cantidad inválida', '#e74c3c');
    return;
  }

  dl._asignaciones.push({ empresa_stock: empresa, cantidad: cant });
  inp.value = '';
  sel.selectedIndex = 0;
  inp.removeAttribute('max');
  inp.placeholder = '0';
  inp.classList.remove('error');
  inp.title = '';
  renderAsignacionChips(i);
  // Actualizar el "disp." mostrado en las líneas hermanas que
  // comparten producto (misma normalización), para que reflejen el
  // nuevo pool restante de esa empresa.
  _refreshSameProductoCells(i);
}

function removeAsignacion(i, k) {
  var dl = detailWorkingLines[i];
  if (!dl || !dl._asignaciones) return;
  dl._asignaciones.splice(k, 1);
  renderAsignacionChips(i);
  _refreshSameProductoCells(i);
}

// Convierte el apartado propio de la línea en una asignación (chip) para
// entregarlo. No pasa por el tope de "disponible neto" del selector porque
// consume una reserva que ya estaba descontada. Al guardar con remisión,
// guardarTodo llama a consumir_apartados_pedido.
function emitirEntregaApartado(i, empresaStock, cant) {
  var dl = detailWorkingLines[i];
  if (!dl) return;
  if (_detailBloqueadoCartera) { showToast('🚫 Pedido ' + _txtVetoTramite(), '#e74c3c'); return; }
  var tope = _pendienteRestante(i);
  var n = Math.min(Number(cant) || 0, tope);
  if (n <= 0) { showToast('La línea ya no tiene pendiente por asignar', '#e67e22'); return; }
  if (!dl._asignaciones) dl._asignaciones = [];
  // Si la reserva viene de una OC de traslado, la entrega queda ligada a esa OC
  // (EntregasPedido.orden_compra_id): así se ve de qué OC salió lo despachado.
  var _apa = (apartadosPorLinea[dl.__row] || []).filter(function(x) { return norm(x.empresa_stock) === norm(empresaStock); })[0] || {};
  dl._asignaciones.push({
    empresa_stock: empresaStock, cantidad: n, _fromApartado: true,
    orden_compra_id: _apa.orden_compra_id != null ? _apa.orden_compra_id : null,
    _origenOC: _apa.origenOC || ''
  });
  renderAsignacionChips(i);
  _refreshSameProductoCells(i);
  showToast('Añadida entrega de ' + n + ' ud desde ' + getSigla(empresaStock) + ' (apartado). Guarda con «✓ Guardar cambios y enviar».');
}

// «Entregar con OC»: agrega a esta entrega unidades que cubre una OC de traslado DIFERIDA ya aprobada
// (OrdenesCompra.Traslado_Diferido). El chip va a nombre de la empresa del pedido (sale con su remisión
// de siempre) pero NO consume stock ni apartados del destino: al guardar, guardarTodo manda `tramites`
// y la RPC guardar_pedido_con_traslados legaliza la OC (RE/RS, dividiéndola si la entrega es parcial)
// y escribe el pedido en una sola transacción. Recién ahí sale la existencia del origen.
function entregarConOC(i, cant) {
  var dl = detailWorkingLines[i];
  if (!dl) return;
  if (_detailBloqueadoCartera) { showToast('🚫 Pedido ' + _txtVetoTramite(), '#e74c3c'); return; }
  var c = (activeIdx != null) ? consecs[activeIdx] : null;
  if (!c) return;
  var tope = _ocEntregableAhora(i);
  var n = Math.floor(Math.min(Number(cant) || 0, tope));
  if (n <= 0) { showToast('No hay unidades de OC aprobadas por entregar en esta línea', '#e67e22'); return; }
  if (!dl._asignaciones) dl._asignaciones = [];
  var m = _ocEnCaminoLinea(dl);
  var orig = (m.ocs || []).filter(function(o) { return o.diferida && o.aprobacion === 'Aprobada'; });
  dl._asignaciones.push({
    empresa_stock: c.Nombre_Empresa, cantidad: n, _fromOC: true,
    _origenOC: orig.map(function(o) { return o.consecutivo; }).join(', '),
    _origenEmpresa: orig.length ? orig[0].origen : ''
  });
  refreshAsignacionCell(i);
  _refreshSameProductoCells(i);
  showToast('Añadida entrega de ' + n + ' ud con OC aprobada. Guarda con «✓ Guardar cambios y enviar»: ahí se legaliza la OC y sale el inventario del origen.');
}

// Liberar el apartado de UNA línea/empresa desde el modal.
async function descomprometerLinea(i, empresaStock, cant, protegido) {
  if (activeIdx == null) return;
  var c = consecs[activeIdx];
  var dl = detailWorkingLines[i];
  if (!c || !dl || !dl.__row) return;
  var motivo = '';
  if (protegido) {
    if (!confirm('⚠️  Grupo protegido (Contado o bonificado · ' + (c.Cliente || '') + ').\n\nLiberar ' + cant + ' ud apartadas en ' + getSigla(empresaStock) + '. ¿Confirmas?')) return;
    motivo = (window.prompt('Motivo de liberar stock de un pedido protegido (obligatorio):', '') || '').trim();
    if (!motivo) { showToast('Liberación cancelada: falta el motivo', '#e67e22'); return; }
  } else {
    if (!confirm('¿Liberar ' + cant + ' ud apartadas en ' + getSigla(empresaStock) + ' de este pedido?')) return;
  }
  await _liberarApartados(c, dl.__row, empresaStock, motivo);
}

// Liberar el apartado de OTRO pedido (desde el panel de competencia).
async function descomprometerOtro(empresa, consecutivo, pedidoId, empresaStock, protegido) {
  var motivo = '';
  var etq = getSigla(empresa) + ' #' + consecutivo;
  if (protegido) {
    if (!confirm('⚠️  El pedido ' + etq + ' está en el grupo protegido (Contado o bonificado).\n\nVas a liberar su stock apartado en ' + getSigla(empresaStock) + '. ¿Confirmas?')) return;
    motivo = (window.prompt('Motivo de liberar stock de un pedido protegido (obligatorio):', '') || '').trim();
    if (!motivo) { showToast('Liberación cancelada: falta el motivo', '#e67e22'); return; }
  } else {
    if (!confirm('¿Liberar el stock apartado del pedido ' + etq + ' en ' + getSigla(empresaStock) + '?')) return;
  }
  await _liberarApartados({ Nombre_Empresa: empresa, Consecutivo: consecutivo }, pedidoId, empresaStock, motivo);
}

// Recarga la página y vuelve a abrir el pedido que estaba en el modal (consecs se reordena).
async function _recargarYReabrirDetalle() {
  var reopenKey = (activeIdx != null && consecs[activeIdx])
    ? keyOf(consecs[activeIdx].Nombre_Empresa, consecs[activeIdx].Consecutivo, consecs[activeIdx].Cliente)
    : null;
  await loadFromAPI();
  if (reopenKey) {
    var ni = consecs.findIndex(function(cc) { return keyOf(cc.Nombre_Empresa, cc.Consecutivo, cc.Cliente) === reopenKey; });
    if (ni >= 0) openDetail(ni);
  }
}

// «Liberar» una OC de traslado viva (sin legalizar), la propia o la de otro pedido: la ANULA
// (Estado='Anulada', como la cascada al anular un pedido y el «Descomprometer» del pedido
// completo) y su stock en la empresa origen queda libre. La línea del pedido NO se toca: esas
// unidades vuelven a quedar por asignar. Solo admin/editor, igual que los demás «Liberar».
// Relee la OC antes de anular: si entre tanto se legalizó, cerró o anuló, no hace nada. Una OC
// de OTRO pedido pide además un motivo, que queda en las Observaciones de la OC.
async function liberarOC(ocId) {
  if (!AUTH.canDescomprometer()) { showToast('Sin permiso para liberar stock de una OC', '#e74c3c'); return; }
  var c = (activeIdx != null) ? consecs[activeIdx] : null;
  try {
    var r = await _sb.from('OrdenesCompra')
      .select('id,Consecutivo,Tipo,Producto,Cantidad,Empresa_Origen,Empresa_Destino,Ref_Pedido,pedido_id,Estado,Estado_Aprobacion,Remision,Remision_Origen,Observaciones,Traslado_Diferido')
      .eq('id', ocId).maybeSingle();
    if (r.error) throw new Error(r.error.message);
    var oc = r.data;
    if (!oc || !esSolicitudCompraViva(oc) || String(oc.Remision_Origen || '').trim()) {
      showToast('Esa OC ya no está pendiente (se legalizó, cerró o anuló). Se actualiza la pantalla.', '#e67e22', 6000);
      await _recargarYReabrirDetalle();
      return;
    }
    var cant = Number(oc.Cantidad) || 0;
    var propias = c ? getLinesFor(c).map(function(l) { return Number(l.__row); }) : [];
    var esPropia = oc.pedido_id != null && propias.indexOf(Number(oc.pedido_id)) >= 0;
    var sinGuardar = (detailWorkingLines || []).some(function(dl) { return dl && (dl._asignaciones || []).length; });
    var msg = 'Liberar el stock que retiene la OC ' + oc.Consecutivo + '.\n\n' +
      'Se ANULA la OC: ' + cant + ' ud de ' + (oc.Producto || '') + ' (' + getSigla(oc.Empresa_Origen) + ' → ' + getSigla(oc.Empresa_Destino) + '), ' +
      (oc.Estado_Aprobacion === 'Aprobada' ? (oc.Traslado_Diferido ? 'aprobada, se traslada al remisionar el pedido' : 'aprobada, falta legalizar') : 'por aprobar') + '.\n' +
      (esPropia
        ? 'La línea del pedido no se modifica: esas ' + cant + ' ud vuelven a quedar por asignar.'
        : '⚠️ Es una OC de OTRO pedido (' + (oc.Ref_Pedido || 'sin pedido') + '): su línea no se borra, pero pierde esta solicitud de compra.') +
      (sinGuardar ? '\n\nLa pantalla se recarga: se pierden las asignaciones de este modal que aún no guardaste.' : '') +
      '\n\n¿Confirmas?';
    if (!confirm(msg)) return;
    var motivo = '';
    if (!esPropia) {
      motivo = (window.prompt('Motivo de anular la OC de otro pedido (obligatorio):', '') || '').trim();
      if (!motivo) { showToast('Liberación cancelada: falta el motivo', '#e67e22'); return; }
    }
    var perfil = AUTH.getProfile();
    var quien = (perfil && (perfil.nombre || perfil.email)) || '';
    var nota = 'Anulada desde Pedidos' + (c ? ' (' + getSigla(c.Nombre_Empresa) + ' #' + c.Consecutivo + ')' : '') +
      (quien ? ' por ' + quien : '') + (motivo ? ': ' + motivo : '');
    var obs = String(oc.Observaciones || '').trim();
    var q = _sb.from('OrdenesCompra')
      .update({ Estado: 'Anulada', Observaciones: (obs ? obs + ' | ' : '') + nota, modificado_por: _uid() })
      .eq('id', oc.id);
    if (oc.Estado) q = q.eq('Estado', oc.Estado); // si alguien la cambió desde la lectura, no pisa
    var u = await q.select('id');
    if (u.error) throw new Error(u.error.message);
    if (!u.data || !u.data.length) {
      showToast('La OC cambió mientras tanto y no se anuló. Se actualiza la pantalla.', '#e67e22', 6000);
    } else {
      showToast('🔓 OC ' + oc.Consecutivo + ' anulada: ' + cant + ' ud liberadas en ' + getSigla(oc.Empresa_Origen));
    }
    await _recargarYReabrirDetalle();
  } catch (err) {
    showToast('❌ ' + ((err && err.message) || err), '#e74c3c');
  }
}

// "Liberar" en el panel de competencia cuando quien retiene el stock es una MUESTRA.
async function descomprometerOtroMuestra(empresa, consecutivo, muestraId, empresaStock) {
  if (!AUTH.canDescomprometer()) { showToast('Sin permiso para descomprometer', '#e74c3c'); return; }
  if (!confirm('⚠️  Vas a liberar stock apartado a una MUESTRA (' + getSigla(empresa) + ' Muestra #' + consecutivo + ') en ' + getSigla(empresaStock) + '.\n\nLas muestras son el grupo más protegido. ¿Confirmas?')) return;
  var motivo = (window.prompt('Motivo de liberar stock apartado a una muestra (obligatorio):', '') || '').trim();
  if (!motivo) { showToast('Liberación cancelada: falta el motivo', '#e67e22'); return; }
  try {
    var r = await apiPost({
      action: 'liberarApartadosMuestra', empresa: empresa, consecutivo: consecutivo,
      muestra_id: muestraId, empresa_stock: empresaStock, motivo: motivo
    });
    if (!r || r.ok === false) throw new Error((r && r.error) || 'Error al descomprometer');
    showToast('🔓 Apartado de la muestra liberado (' + (r.liberados || 0) + ')');
    var reopenKey = (activeIdx != null && consecs[activeIdx])
      ? keyOf(consecs[activeIdx].Nombre_Empresa, consecs[activeIdx].Consecutivo, consecs[activeIdx].Cliente) : null;
    await loadFromAPI();
    if (reopenKey) {
      var ni = consecs.findIndex(function(cc) { return keyOf(cc.Nombre_Empresa, cc.Consecutivo, cc.Cliente) === reopenKey; });
      if (ni >= 0) openDetail(ni);
    }
  } catch (err) {
    showToast('❌ ' + (err.message || err), '#e74c3c');
  }
}

// Re-renderiza las celdas de asignación de todas las líneas que
// comparten producto con la línea i (excepto la propia). Necesario
// tras agregar/quitar una asignación para que la etiqueta "disp."
// del dropdown refleje el pool disponible en esta sesión.
function _refreshSameProductoCells(i) {
  var dl = detailWorkingLines[i];
  if (!dl) return;
  var prodN = _normProdSel(dl.Producto);
  (detailWorkingLines || []).forEach(function(other, j) {
    if (j === i) return;
    if (!other) return;
    if (_normProdSel(other.Producto) !== prodN) return;
    if (typeof refreshAsignacionCell === 'function') refreshAsignacionCell(j);
  });
}

function renderAsignacionChips(i) {
  var wrap = document.querySelector('.asig-chips[data-i="' + i + '"]');
  var dl = detailWorkingLines[i];
  var arr = (dl && dl._asignaciones) || [];
  if (!wrap) { _refreshEntregadaPreview(); return; }
  if (!arr.length) { wrap.innerHTML = ''; _refreshEntregadaPreview(); return; }
  var c = consecs[activeIdx];
  var empPedido = c ? norm(c.Nombre_Empresa) : '';
  wrap.innerHTML = arr.map(function(a, k) {
    var sigla = getSigla(a.empresa_stock);
    var traslado = norm(a.empresa_stock) !== empPedido;
    var tag = traslado
      ? '<span title="Genera SOLO una solicitud de compra (OC de traslado, Estado Abierta). La remisión al cliente NO se emite ahora: primero hay que legalizar la OC en Órdenes para que el stock quede en la empresa del pedido." style="color:#c0392b;font-weight:700">🛒 solicitud de compra (remisión pendiente)</span>'
      : '<span style="color:#27ae60;font-weight:700">✓ mismo origen — genera remisión</span>';
    if (a._fromApartado) tag = '<span style="color:#16a34a;font-weight:700">🔒→✓ desde apartado' + (a._origenOC ? ' (OC ' + escHtml(a._origenOC) + ')' : '') + '</span> · ' + tag;
    if (a._fromOC) tag = '<span title="Al guardar con remisión, la OC se legaliza sola (RE/RS) y el inventario sale de ' + escHtml(a._origenEmpresa ? getSigla(a._origenEmpresa) : 'la empresa origen') + ' en ese momento." style="color:#16a34a;font-weight:700">🚚→✓ con OC ' + escHtml(a._origenOC || '') + ' (se traslada al remisionar)</span>';
    return '<div style="display:flex;align-items:center;gap:4px;margin-top:2px;font-size:0.7rem;background:#eef5ff;padding:2px 6px;border-radius:4px;border:1px solid #cfe1ff">' +
      '<span style="flex:1"><strong>' + escHtml(a.cantidad) + '</strong> ud · ' + escHtml(sigla) + ' · ' + tag + '</span>' +
      '<button type="button" onclick="removeAsignacion(' + i + ',' + k + ')" style="background:none;border:none;color:#c0392b;cursor:pointer;font-size:0.72rem;padding:0 2px" title="Quitar asignación">✕</button>' +
    '</div>';
  }).join('');
  _refreshEntregadaPreview();
}

// Suma en la sesión el suministro dirigido a la línea i desde la MISMA
// empresa del pedido (los chips de otra empresa generan OC de traslado y
// NO suben Cant_Entregada). Es lo que la vista previa añade al valor guardado.
function _sesionEntregaLinea(i) {
  var dl = detailWorkingLines[i];
  if (!dl || !dl._asignaciones) return 0;
  var c = (activeIdx != null) ? consecs[activeIdx] : null;
  var empN = c ? norm(c.Nombre_Empresa) : '';
  return dl._asignaciones.reduce(function(s, a) {
    return s + (norm(a.empresa_stock) === empN ? (Number(a.cantidad) || 0) : 0);
  }, 0);
}

// Refresca en vivo las columnas "Entregada" y "Pendiente" del modal:
// Entregada = valor guardado (data-saved) + asignado en la sesión;
// Pendiente = Cantidad − Entregada(preview). El input real conserva el
// valor guardado en data-saved para que updateDetailLine no lo infle.
function _refreshEntregadaPreview() {
  (detailWorkingLines || []).forEach(function(dl, i) {
    if (!dl) return;
    var inp = document.querySelector('.md-ent[data-i="' + i + '"]');
    var pendEl = document.getElementById('md-pend-' + i);
    var base = inp ? (Number(inp.dataset.saved) || 0) : (Number(dl.Cant_Entregada) || 0);
    var ses = _sesionEntregaLinea(i);
    var total = base + ses;
    if (inp) {
      inp.value = total;
      inp.style.background = ses > 0 ? '#dcfce7' : '#f0fff4';
      inp.title = ses > 0 ? ('Incluye ' + ses + ' ud sin guardar — se confirman al «Guardar cambios y enviar»') : '';
    }
    if (pendEl) {
      var pend = Math.max(0, (Number(dl.Cantidad) || 0) - total);
      pendEl.textContent = pend;
      pendEl.className = 'pend-tag ' + (pend > 0 ? 'pend' : 'ok');
    }
  });
}

function syncEntregaTotal(lineIdx) {
  var entregas = detailWorkingLines[lineIdx]._entregas || [];
  var total = entregas.reduce(function(s, e) { return s + (e.cantidad || 0); }, 0);
  var entInput = document.querySelector('.md-ent[data-i="' + lineIdx + '"]');
  if (entInput) { entInput.value = total; entInput.dataset.saved = total; }
  detailWorkingLines[lineIdx].Cant_Entregada = total;
  updateDetailLine(lineIdx);
  _refreshEntregadaPreview();
}

function removeEntrega(lineIdx, entIdx) {
  if (!detailWorkingLines[lineIdx] || !detailWorkingLines[lineIdx]._entregas) return;
  detailWorkingLines[lineIdx]._entregas.splice(entIdx, 1);
  renderEntregasUI(lineIdx);
  syncEntregaTotal(lineIdx);
}

// ── Wrapper: confirmación contabilidad → guardar ──
var _pendingContab = null;
// Candado anti doble-envío: el botón "Guardar cambios y enviar" no se
// deshabilitaba hasta bien dentro de guardarTodo (después del diálogo de
// contabilidad + generar remisión + resolver comercial), así que un 2º clic
// lanzaba un guardarTodo concurrente que corrompía detailWorkingLines
// (p. ej. GREEN #80: línea con Cant_Entregada=120 sobre 60 y remisión duplicada).
var _guardadoEnCurso = false;
async function guardarYEnviar() {
  if (activeIdx === null) return;
  var c = consecs[activeIdx];
  if (!c) return;
  if (_guardadoEnCurso) return;                       // ya hay un guardado corriendo
  _guardadoEnCurso = true;
  var _btnGuardar = document.getElementById('btn-confirmar');
  if (_btnGuardar) _btnGuardar.disabled = true;       // deshabilitar YA, sin esperar awaits internos
  try {
    await _guardarYEnviarCore(c);
  } finally {
    _guardadoEnCurso = false;
    if (_btnGuardar) _btnGuardar.disabled = false;    // en éxito el modal ya cerró; en error deja reintentar
  }
}

async function _guardarYEnviarCore(c) {
  // Antes de preguntar por el envío a contabilidad: un valor unitario con decimales no se guarda.
  if (!_vuniValidarAntesDeGuardar('.md-vuni')) return;
  // Rol comercial: un nombre de producto cambiado tiene que estar en el maestro.
  if (!(await _prodMaestroValidarAntesDeGuardar('.md-prod', false))) return;
  // Solo se envía el paquete a contabilidad cuando este guardado emite
  // una remisión al cliente, es decir cuando hay entregas directas
  // pendientes (asignaciones desde la misma empresa del pedido). Si solo
  // se cambió el estado / encabezado / etc. no se genera remisión nueva y
  // no se debe activar el envío ni pedir confirmación: solo guardar.
  var empPedidoN = norm(c.Nombre_Empresa);
  var hayEntregaDirecta = detailWorkingLines.some(function(dl) {
    return ((dl && dl._asignaciones) || []).some(function(a) {
      return (Number(a.cantidad) || 0) > 0 && norm(a.empresa_stock) === empPedidoN;
    });
  });

  _pendingContab = null;
  if (hayEntregaDirecta && typeof NOTIF !== 'undefined' && NOTIF.confirmarEnvioContabilidad) {
    var r = await NOTIF.confirmarEnvioContabilidad(c.Nombre_Empresa, 'pedidos');
    if (!r.confirmed) return;
    _pendingContab = r;
  }
  await guardarTodo();
}

// ── "🔒 Apartar stock (sin remisionar)" ──────────────────────────────
// Reserva las asignaciones (chips) SIN emitir remisión ni descontar la
// existencia física:
//   • chips de la MISMA empresa del pedido → fila en apartados_pedido
//   • chips de OTRA empresa                → OC de traslado 'Abierta' (igual
//                                            que "Guardar y enviar", sin remisión)
// NO guarda ediciones de encabezado/líneas: para eso está "Guardar cambios y
// enviar" o el modal de edición.
async function apartarSinRemisionar() {
  if (activeIdx === null) return;
  var c = consecs[activeIdx];
  if (!c) return;
  if (_detailBloqueadoCartera) { showToast('🚫 Pedido ' + _txtVetoTramite(), '#e74c3c'); return; }

  var empPedidoN = norm(c.Nombre_Empresa);
  var items = [];             // apartados misma empresa
  var solicitudesCompra = []; // traslados otra empresa
  detailWorkingLines.forEach(function(dl, i) {
    ((dl && dl._asignaciones) || []).forEach(function(a) {
      if (a._fromApartado || a._fromOC) return; // esos son para entregar, no re-apartar
      var cant = Number(a.cantidad) || 0;
      if (cant <= 0 || !dl.__row) return;
      if (norm(a.empresa_stock) === empPedidoN) {
        items.push({ pedido_id: dl.__row, empresa_stock: a.empresa_stock, cantidad: cant });
      } else {
        solicitudesCompra.push({ row: dl.__row, _idx: i, cantidad: cant, empresa_stock: a.empresa_stock });
      }
    });
  });

  if (!items.length && !solicitudesCompra.length) {
    showToast('No hay asignaciones para apartar. Elige empresa origen + cantidad y pulsa «+ Añadir».', '#e67e22');
    return;
  }

  var fecha = document.getElementById('m-fecha').value || new Date().toISOString().slice(0, 10);
  var obs = (document.getElementById('m-observaciones') || {}).value || '';
  var resumen = [];
  if (items.length) resumen.push(items.reduce(function(s, x) { return s + x.cantidad; }, 0) + ' ud apartadas (' + c.Nombre_Empresa.split(' ')[0] + ')');
  if (solicitudesCompra.length) resumen.push(solicitudesCompra.reduce(function(s, x) { return s + x.cantidad; }, 0) + ' ud vía solicitud de compra a otra empresa');
  if (!confirm('¿Apartar stock para el pedido #' + c.Consecutivo + '?\n\n' + resumen.join('\n') +
      '\n\nNO se emite remisión ni se descuenta la existencia física. El pedido queda en Activos con el distintivo 🔒 Apartado.')) return;

  var btn = document.getElementById('btn-apartar');
  if (btn) { btn.disabled = true; btn.textContent = '⏳ Apartando...'; }
  try {
    if (items.length) {
      var r = await apiPost({ action: 'crearApartados', items: items });
      if (!r || r.ok === false) throw new Error((r && r.error) || 'Error al apartar');
    }
    if (solicitudesCompra.length) {
      await persistirEntregasYTraslados([], solicitudesCompra, c, '', fecha, obs);
    }
    // limpiar los chips consumidos
    detailWorkingLines.forEach(function(dl) {
      if (dl && dl._asignaciones) dl._asignaciones = dl._asignaciones.filter(function(a) { return a._fromApartado || a._fromOC; });
    });
    showToast('🔒 Stock apartado' + (solicitudesCompra.length ? ' · solicitud(es) de compra creada(s)' : '') + '. El pedido sigue en Activos.');

    var reopenKey = keyOf(c.Nombre_Empresa, c.Consecutivo, c.Cliente);
    await loadFromAPI();
    var ni = consecs.findIndex(function(cc) { return keyOf(cc.Nombre_Empresa, cc.Consecutivo, cc.Cliente) === reopenKey; });
    if (ni >= 0) openDetail(ni);
  } catch (err) {
    showToast('❌ ' + (err.message || err), '#e74c3c');
  } finally {
    if (btn) { btn.disabled = false; btn.textContent = '🔒 Apartar stock (sin remisionar)'; }
  }
}

// Rearma los mapas de apartados con los apartados de un snapshot de existencias
// recién leído. Solo si esa lectura salió bien (snap.apartadosOk): con una lectura
// fallida los mapas quedarían vacíos y se esconderían apartados reales.
function _reconstruirApartadosDesdeSnapshot(snap) {
  if (!snap || !snap.apartadosOk || !Array.isArray(snap.apartados)) return;
  _buildApartadosMaps(
    snap.apartados.filter(function(a) { return !a._esMuestra; }),
    snap.apartados.filter(function(a) { return a._esMuestra; })
  );
}

// Revalida lo que se va a guardar (entregas directas y solicitudes de compra nuevas)
// contra datos LEÍDOS DE NUEVO. El selector del modal se arma al abrir el pedido: si pasó
// un rato y otra persona apartó, despachó, aprobó o legalizó una OC, esos topes están
// viejos y la entrega podía usar unidades de otro pedido o de una OC que aún no llega.
//
//  1. Unidades en OC sin legalizar: de cada línea, lo que se asigna ahora (entregas +
//     solicitudes) no puede pasar de pedida − entregada − lo que ya está en una OC viva.
//  2. Stock libre: por línea y empresa de stock, las unidades que salen de SU PROPIO
//     apartado (el de la OC o el manual) se descuentan de lo que pide; solo lo que exceda
//     ese apartado debe caber en el stock LIBRE (existencia − apartados de todos).
//
// Si algo no cabe se frena el guardado, se refresca el modal con los datos nuevos y se
// dice por qué (y qué pedidos tienen apartado el producto). Lo que no se pudo releer no
// frena (el selector ya validó con los datos que tenía).
async function _validarEntregasContraStockFresco(entregas, solicitudes) {
  entregas = entregas || [];
  solicitudes = solicitudes || [];
  if (!entregas.length && !solicitudes.length) return true;
  // Los chips «Entregar con OC» (_fromOC) no salen del stock del destino: se validan contra lo que
  // las OC diferidas aprobadas pueden entregar, no contra existencias libres.
  var entregasStock = entregas.filter(function(e) { return !e._fromOC; });
  var btn = document.getElementById('btn-confirmar');
  var txtBtn = btn ? btn.textContent : '';
  if (btn) { btn.disabled = true; btn.textContent = '⏳ Verificando existencias...'; }
  var todas = entregas.concat(solicitudes);
  var rowsAfectadas = {};
  todas.forEach(function(x) { if (x.row != null) rowsAfectadas[x.row] = true; });
  var rowIds = Object.keys(rowsAfectadas).map(Number);
  var snap = null, ocFresco = null, entregadasFresco = null;
  try {
    var lecturas = await Promise.all([
      (entregasStock.length && typeof Existencias !== 'undefined')
        ? Existencias.loadSnapshot().catch(function(e) { console.warn('No se pudo releer las existencias antes de guardar:', e); return null; })
        : null,
      _leerOCEnCamino(rowIds),
      _leerEntregadas(rowIds)
    ]);
    snap = lecturas[0]; ocFresco = lecturas[1]; entregadasFresco = lecturas[2];
  } finally { if (btn) { btn.disabled = false; btn.textContent = txtBtn; } }

  // 1. Unidades de la línea que ya están en una OC sin legalizar.
  var porOC = [];
  if (ocFresco) {
    rowIds.forEach(function(row) {
      var m = ocFresco[row] || { cant: 0, entregable: 0, bloqueada: 0, ocs: [] };
      var dl = detailWorkingLines.filter(function(l) { return l && Number(l.__row) === row; })[0];
      if (!dl) return;
      var yaEnt = (entregadasFresco && entregadasFresco[row] != null)
        ? entregadasFresco[row]
        : (dl._entregas || []).reduce(function(s, e) { return s + (e.cantidad || 0); }, 0);
      var ahoraOC = todas.reduce(function(s, x) { return (Number(x.row) === row && x._fromOC) ? s + (Number(x.cantidad) || 0) : s; }, 0);
      var ahora = todas.reduce(function(s, x) { return (Number(x.row) === row && !x._fromOC) ? s + (Number(x.cantidad) || 0) : s; }, 0);
      // 1a. Entregas con OC: no pueden pasar de lo que las OC diferidas aprobadas cubren hoy.
      if (ahoraOC > (m.entregable || 0) + 1e-6) {
        porOC.push('«' + (dl.Producto || '') + '»: quieres entregar ' + ahoraOC + ' ud con OC y solo hay ' + (m.entregable || 0) +
          ' ud en OC aprobadas pendientes' + (m.ocs && m.ocs.length ? ' (' + _ocEnCaminoTxt(m) + ')' : ''));
      }
      // 1b. Lo demás: lo que está en una OC (por aprobar o aprobada, menos lo que se entrega con OC) no sale del stock.
      if (m.cant > 0) {
        var cabe = Math.max(0, (Number(dl.Cantidad) || 0) - yaEnt - m.cant);
        if (ahora > cabe + 1e-6) {
          porOC.push('«' + (dl.Producto || '') + '»: ' + m.cant + ' ud están en la OC ' + _ocEnCaminoTxt(m) +
            '; ahora solo puedes asignar ' + cabe + ' de otro stock y asignaste ' + ahora);
        }
      }
    });
  }

  // 2. Stock libre.
  var faltas = (snap && snap.apartadosOk) ? _faltasStockLibre(snap, entregasStock) : [];
  if (!porOC.length && !faltas.length) return true;

  // Datos viejos en pantalla: se actualizan para que el usuario vea el tope real.
  if (snap) { existSnapshot = snap; _reconstruirApartadosDesdeSnapshot(snap); }
  if (ocFresco) {
    rowIds.forEach(function(id) { delete ocEnCaminoPorLinea[id]; });
    Object.keys(ocFresco).forEach(function(k) { ocEnCaminoPorLinea[k] = ocFresco[k]; });
  }
  detailWorkingLines.forEach(function(_, i) { refreshAsignacionCell(i); });
  var partes = [];
  if (porOC.length) partes.push('Hay unidades en OC de traslado: ' + porOC.join(' · '));
  if (faltas.length) partes.push('Otro pedido apartó o despachó ese stock mientras tenías este abierto: ' + faltas.join(' · '));
  showToast('🚫 ' + partes.join('. ') + '. Ajusta las cantidades y vuelve a guardar.', '#e74c3c', 12000);
  return false;
}

// Entregas directas que no caben en el stock LIBRE de su empresa, con los datos de
// `snap` (existencias y apartados recién leídos). Devuelve los textos de aviso.
function _faltasStockLibre(snap, entregas) {
  var apas = (snap.apartados || []).filter(function(a) {
    return !a._esMuestra && String(a.estado || '') === 'Activo';
  });
  // Lo que se entrega ahora por (línea, empresa de stock), menos su propio apartado.
  var porLinea = {};
  entregas.forEach(function(ent) {
    var k = ent.row + '||' + norm(ent.empresa_stock);
    if (!porLinea[k]) porLinea[k] = { row: ent.row, emp: ent.empresa_stock, idx: ent._idx, cant: 0 };
    porLinea[k].cant += Number(ent.cantidad) || 0;
  });
  var libres = {};
  Object.keys(porLinea).forEach(function(k) {
    var g = porLinea[k];
    var dl = detailWorkingLines[g.idx] || {};
    var propio = apas.reduce(function(s, a) {
      return (Number(a.pedido_id) === Number(g.row) && norm(a.empresa_stock) === norm(g.emp))
        ? s + (Number(a.cantidad) || 0) : s;
    }, 0);
    var delLibre = Math.max(0, g.cant - propio);
    if (delLibre <= 0) return;
    var prodN = _normProdSel(dl.Producto);
    var pk = prodN + '||' + norm(g.emp);
    if (!libres[pk]) libres[pk] = { prod: dl.Producto || '', prodN: prodN, emp: g.emp, necesita: 0 };
    libres[pk].necesita += delLibre;
  });

  function leer(mapa, prodN, emp) {
    var porEmp = (mapa && mapa[prodN]) || {};
    var total = 0;
    Object.keys(porEmp).forEach(function(e) { if (norm(e) === norm(emp)) total += Number(porEmp[e]) || 0; });
    return total;
  }
  var propiasRows = {};
  detailWorkingLines.forEach(function(l) { if (l && l.__row != null) propiasRows[l.__row] = true; });
  var faltas = [];
  Object.keys(libres).forEach(function(pk) {
    var g = libres[pk];
    var neto = Math.round((leer(snap.saldos, g.prodN, g.emp) - leer(snap.apartadoPorEmpresa, g.prodN, g.emp)) * 100) / 100;
    if (g.necesita > neto + 1e-6) {
      var quien = apas.filter(function(a) {
        return !propiasRows[a.pedido_id] && _normProdSel(a.producto) === g.prodN && norm(a.empresa_stock) === norm(g.emp);
      }).slice(0, 3).map(function(a) {
        return getSigla(a.empresa_pedido) + ' #' + a.consecutivo + ' (' + (a.cliente || '—') + ') ' + (Number(a.cantidad) || 0) + ' ud';
      });
      faltas.push('«' + g.prod + '» en ' + getSigla(g.emp) + ': necesitas ' + g.necesita + ' de stock libre y hay ' + Math.max(0, neto) +
        (quien.length ? ' (apartado por: ' + quien.join(', ') + ')' : ''));
    }
  });
  return faltas;
}

// ── Una remisión = una sola orden ────────────────────────────────────
// Caso IASO-RS-0171 (2026-11-03): un número escrito a mano (casilla «Auto»
// desmarcada) se reutilizó en otra orden de OTRO cliente. Aquí se avisa ANTES
// de gastar el consecutivo o tocar la base; el respaldo es el trigger
// trg_pedidos_remision_unica_por_orden (supabase/migrations/
// remision_unica_por_orden_pedidos.sql). «Misma orden» = mismo Consecutivo y
// mismo Cliente (keyOf), igual que la agrupa este módulo y que el trigger.

// Clave canónica de UN número de remisión. Debe dar lo mismo que fn_remision_clave en la base
// (supabase/migrations/remision_unica_por_orden_pedidos_variantes.sql): si cambias una, cambia la otra.
//   · «IASO-RS-0171», «iaso rs 171», «IASO_RS_171», «IASORS171» → «IASO-RS-171» (RS y RE no se mezclan)
//   · número suelto (solo dígitos): sin ceros a la izquierda («0090» = «90»); NUNCA se iguala a uno
//     estándar («171» ≠ «IASO-RS-171»): hay cientos de números sueltos históricos que chocarían por azar
//   · cualquier otro texto: tal cual, con los espacios compactados
function _remisionClave(cod) {
  var s = String(cod == null ? '' : cod).trim().toUpperCase();
  if (!s) return '';
  var m = s.replace(/[^A-Z0-9]/g, '').match(/^([A-Z]+?)(RS|RE)([0-9]+)$/);
  if (m) return m[1] + '-' + m[2] + '-' + (m[3].replace(/^0+/, '') || '0');
  if (/^[0-9]+$/.test(s)) return s.replace(/^0+/, '') || '0';
  return s.replace(/\s+/g, ' ');
}

// Pura (sin red): de las filas de Pedidos que mencionan `rem` (o una variante suya, por clave
// canónica), devuelve la primera que NO es de esta orden —con `_cod` = cómo figura allí—, o null.
// `idsPropios` = ids de las líneas del modal.
function _remisionFilaOtraOrden(filas, rem, c, idsPropios) {
  var clave = _remisionClave(rem);
  if (!clave) return null;
  var propios = {};
  (idsPropios || []).forEach(function(id) { propios[id] = true; });
  var cons = String(c.Consecutivo || '').trim();
  var cli = norm(c.Cliente);
  for (var i = 0; i < (filas || []).length; i++) {
    var f = filas[i];
    if (propios[f.id]) continue;
    var cods = String(f.Remisiones || '').split(',').map(function(s) { return s.split('|')[0].trim(); });
    var hallado = null;
    for (var k = 0; k < cods.length; k++) {
      if (cods[k] && _remisionClave(cods[k]) === clave) { hallado = cods[k]; break; }
    }
    if (hallado === null) continue;
    if (String(f.Consecutivo || '').trim() === cons && norm(f.Cliente) === cli) continue;
    return Object.assign({}, f, { _cod: hallado });
  }
  return null;
}

// Devuelve la fila de otra orden de la MISMA empresa que ya usa `rem` (o una variante), o null.
// Si no se puede consultar, no frena (el trigger de la base es el respaldo).
async function _remisionUsadaEnOtraOrden(rem, c, idsPropios) {
  var code = String(rem || '').trim();
  var clave = _remisionClave(code);
  if (!clave) return null;
  // Prefiltro en el servidor: las variantes se escriben distinto, pero el número sin ceros a la
  // izquierda aparece en todas («171» está en «IASO-RS-0171»). La comparación exacta es por clave, aquí.
  // (PostgREST devuelve a lo sumo ~1000 filas: con un número muy corto puede quedar incompleto; el trigger cubre.)
  var dig = /^[A-Z]+-R[SE]-[0-9]+$/.test(clave) ? clave.match(/([0-9]+)$/)[1] : (/^[0-9]+$/.test(clave) ? clave : null);
  var patron = '%' + (dig !== null ? dig : code.replace(/[\\%_]/g, '\\$&')) + '%';
  var res = await _sb.from('Pedidos').select('id,Consecutivo,Cliente,Remisiones')
    .eq('Nombre_Empresa', c.Nombre_Empresa).ilike('Remisiones', patron);
  if (res.error) { console.warn('No se pudo verificar si la remisión ya está en otra orden:', res.error.message); return null; }
  return _remisionFilaOtraOrden(res.data, code, c, idsPropios);
}

// ── Save all changes (edits + deliveries) ──
async function guardarTodo() {
  if (activeIdx === null) return;
  var c = consecs[activeIdx];
  if (!_vuniValidarAntesDeGuardar('.md-vuni')) return;
  if (!(await _prodMaestroValidarAntesDeGuardar('.md-prod', false))) return;

  // Antes de generar la remisión consecutiva más abajo: si cancela, no se "quema".
  if (!_avisarCompromisoMismoDia(
        document.getElementById('md-fecha-pedido').value,
        document.getElementById('md-compromiso').value,
        c.Fecha_Compromiso)) {
    document.getElementById('md-compromiso').focus();
    return;
  }

  var prods = [].slice.call(document.querySelectorAll('.md-prod'));
  var press = [].slice.call(document.querySelectorAll('.md-pres'));
  var cants = [].slice.call(document.querySelectorAll('.md-cant'));
  var vunis = [].slice.call(document.querySelectorAll('.md-vuni'));
  detailWorkingLines.forEach(function(l, i) {
    if (_lineaEntregada(l.Estado_Entrega) && !AUTH.isAdmin()) return;
    l.Producto = prods[i] ? prods[i].value.trim() : l.Producto;
    l.Presentacion = press[i] ? press[i].value.trim() : l.Presentacion;
    l.Cantidad = Number(cants[i] && cants[i].value) || 0;
    l.Valor_Unitario = Number(vunis[i] && vunis[i].value) || 0;
    l.Valor_Total = l.Cantidad * l.Valor_Unitario;
  });

  var fecha = document.getElementById('m-fecha').value;
  var rem = document.getElementById('m-remision').value.trim();

  var entregas = [];
  var solicitudesCompra = [];
  var empPedidoN = norm(c.Nombre_Empresa);
  detailWorkingLines.forEach(function(dl, i) {
    var asigs = (dl && dl._asignaciones) || [];
    asigs.forEach(function(a) {
      var cant = Number(a.cantidad) || 0;
      if (cant <= 0) return;
      var item = {
        row: dl.__row,
        _idx: i,
        cantidad: cant,
        empresa_stock: a.empresa_stock,
        remision: rem,
        fecha: fecha,
        // OC de traslado que respalda la reserva de la que sale esta entrega (si la hay)
        orden_compra_id: a.orden_compra_id != null ? a.orden_compra_id : null,
        // «Entregar con OC»: la OC diferida se legaliza en este mismo guardado (RPC con `tramites`)
        _fromOC: !!a._fromOC
      };
      if (norm(a.empresa_stock) === empPedidoN) entregas.push(item);
      else solicitudesCompra.push(item);
    });
  });

  // Veto de entregas cuando el pedido está bloqueado por cartera. El resto
  // de cambios del encabezado (incluido cambiar el Estado para liberarlo) sí
  // se guardan.
  if (_detailBloqueadoCartera && (entregas.length > 0 || solicitudesCompra.length > 0)) {
    showToast('🚫 Pedido ' + _txtVetoTramite() + ': no se puede registrar entrega de producto ni solicitudes de compra', '#e74c3c');
    return;
  }

  // Número escrito a mano (casilla «Auto» desmarcada): no puede ser de otra
  // orden. Antes de gastar el consecutivo y de escribir nada en la base.
  if (rem) {
    var _otraOrden = await _remisionUsadaEnOtraOrden(rem, c, detailWorkingLines.map(function(l) { return l && l.__row; }).filter(Boolean));
    if (_otraOrden) {
      var _elRem = document.getElementById('m-remision');
      _elRem.classList.add('error');
      var _figura = String(_otraOrden._cod || '').toUpperCase() !== rem.toUpperCase() ? ' (allí figura como ' + _otraOrden._cod + ')' : '';
      showToast('🚫 La remisión ' + rem + ' ya pertenece a la orden ' + (_otraOrden.Consecutivo || '?') + ' (' + (_otraOrden.Cliente || 'sin cliente') + ')' + _figura + '. Una remisión corresponde a una sola orden: deja «Auto» para generar un número nuevo o escribe otro.', '#e74c3c', 9000);
      _elRem.focus();
      return;
    }
  }

  // Antes de gastar el consecutivo de la remisión: las entregas no pueden usar
  // unidades que otro pedido (o su OC) apartó mientras este modal estaba abierto.
  if (!(await _validarEntregasContraStockFresco(entregas, solicitudesCompra))) return;

  var remGenerada = '';
  if (entregas.length > 0 && !rem) {
    try {
      rem = await generarRemisionConsecutivo(c.Nombre_Empresa, 'SALIDA');
      remGenerada = rem;
      entregas.forEach(function(e) { e.remision = rem; });
      document.getElementById('m-remision').value = rem;
    } catch (err) {
      showToast('Error generando remisión: ' + err.message, '#e74c3c');
      return;
    }
  }
  if ((entregas.length > 0 || solicitudesCompra.length > 0) && !fecha) {
    showToast('Selecciona la fecha', '#e74c3c');
    return;
  }

  // Refrescar desde el servidor lo YA entregado de cada línea justo antes
  // de fusionar. Si este modal se abrió antes de que otra persona
  // registrara una entrega sobre el mismo pedido, dl._entregas queda vieja
  // (aunque esta vez no se agregue ninguna asignación nueva) y guardar
  // sobre ella borraría esa entrega ajena. Así ocurrió con el pedido #838
  // de Parcelar / remisión RS-0116 (2026-09-23): un guardado sin entregas
  // nuevas pisó la entrega que otro usuario acababa de registrar minutos
  // antes, dejando el pedido en "Recibido" y sin descuento en Kardex.
  var _rowIds = detailWorkingLines.map(function(l) { return l && l.__row; }).filter(Boolean);
  if (_rowIds.length) {
    var _freshRes = await _sb.from('Pedidos')
      .select('id,Cant_Entregada,Estado_Entrega,Remisiones,Fecha_Ult_Entrega')
      .in('id', _rowIds);
    if (_freshRes.error) {
      showToast('No se pudo verificar el estado actual del pedido antes de guardar. Intenta de nuevo.', '#e74c3c');
      return;
    }
    var _freshByRow = {};
    (_freshRes.data || []).forEach(function(r) { _freshByRow[r.id] = r; });
    detailWorkingLines.forEach(function(l) {
      if (!l || !l.__row) return;
      var f = _freshByRow[l.__row];
      if (!f) return;
      l._entregas = parseEntregas(f.Remisiones, Number(f.Cant_Entregada) || 0, f.Fecha_Ult_Entrega);
      if (f.Estado_Entrega) l.Estado_Entrega = f.Estado_Entrega;
    });
  }

  // Volcar SOLO las entregas directas para que el resto del flujo
  // (Cant_Entregada, Remisiones, Estado_Entrega, PDF de remisión) opere
  // únicamente sobre lo que realmente se entrega al cliente. Los traslados
  // no cuentan como entrega hasta que la OC se legalice y se registre la
  // entrega desde la empresa del pedido en una sesión posterior.
  //
  // Se calcula sobre una copia local (_mergePorIdx) y NO se muta dl._entregas
  // hasta DESPUÉS de persistir con éxito: así reintentar guardarTodo sobre el
  // mismo modal (p. ej. tras un error de red) es idempotente y no puede
  // duplicar la entrega ni inflar Cant_Entregada.
  var _nuevasPorIdx = {};
  entregas.forEach(function(ent) {
    (_nuevasPorIdx[ent._idx] || (_nuevasPorIdx[ent._idx] = [])).push({
      remision: ent.remision,
      cantidad: ent.cantidad,
      fecha: ent.fecha,
      empresa_stock: ent.empresa_stock
    });
  });
  var _mergePorIdx = detailWorkingLines.map(function(l, i) {
    return (l && l._entregas ? l._entregas.slice() : []).concat(_nuevasPorIdx[i] || []);
  });

  var entregadaExcedida = false;
  detailWorkingLines.forEach(function(l, i) {
    var entries = _mergePorIdx[i];
    l.Cant_Entregada = entries.reduce(function(s, e) { return s + (e.cantidad || 0); }, 0);
    l.Remisiones = formatEntregas(entries);
    var maxDate = '';
    entries.forEach(function(e) { if (e.fecha && e.fecha > maxDate) maxDate = e.fecha; });
    if (maxDate) l.Fecha_Ult_Entrega = maxDate;
    l.Cant_Pendiente = Math.max(0, (Number(l.Cantidad) || 0) - l.Cant_Entregada);
    if (l.Cant_Entregada > (Number(l.Cantidad) || 0) + 1e-6) entregadaExcedida = true;
  });
  if (entregadaExcedida) { showToast('La cantidad total de entregas supera la pedida', '#e74c3c'); return; }

  if (rem && entregas.length === 0) {
    detailWorkingLines.forEach(function(l, i) {
      var entries = _mergePorIdx[i];
      if ((Number(l.Cant_Entregada) || 0) > 0 && entries.some(function(e) { return !(e.remision || '').trim(); })) {
        entries.forEach(function(e) {
          if (!(e.remision || '').trim()) e.remision = rem;
        });
        l.Remisiones = formatEntregas(entries);
      }
    });
  }

  detailWorkingLines.forEach(function(l, i) {
    var pedida = Number(l.Cantidad) || 0;
    var entregada = Number(l.Cant_Entregada) || 0;
    var _ent = _mergePorIdx[i] || [];
    if (pedida > 0 && entregada >= pedida) {
      var todasRemision = _ent.length > 0 && _ent.every(function(e) { return (e.remision || '').trim() !== ''; });
      // Guardar el pedido no toca la facturación: una línea ya «Facturado» sin entregas nuevas sigue así.
      var yaFacturada = norm(l.Estado_Entrega || '') === 'facturado' && !_nuevasPorIdx[i];
      l.Estado_Entrega = yaFacturada ? 'Facturado' : (todasRemision ? 'Entregado' : 'Alistado');
    } else if (entregada > 0) {
      l.Estado_Entrega = 'Parcial';
    } else {
      l.Estado_Entrega = 'Recibido';
    }
  });

  var hdr = {
    Cliente: document.getElementById('md-cliente').value.trim(),
    NIT: document.getElementById('md-nit').value.trim(),
    Fecha_Pedido: document.getElementById('md-fecha-pedido').value || null,
    Fecha_Compromiso: document.getElementById('md-compromiso').value || null,
    Comercial: document.getElementById('md-comercial').value.trim(),
    Municipio: document.getElementById('md-municipio').value.trim(),
    Departamento: document.getElementById('md-departamento').value.trim(),
    Telefono: document.getElementById('md-telefono').value.trim(),
    Direccion_Envio: document.getElementById('md-direccion').value.trim(),
    Plazo_Pago: document.getElementById('md-plazo').value.trim(),
    Precio_Facturacion: document.getElementById('md-precio').value.trim(),
    Facturar_A: document.getElementById('md-facturar-a').value.trim(),
    NIT_Adicional: document.getElementById('md-nit-adicional').value.trim(),
    Sucursal: document.getElementById('md-sucursal').value.trim(),
    Consignacion: document.getElementById('md-consignacion').value,
    Bodega_Facturacion: document.getElementById('md-bodega-facturacion').value,
    Bodega_Consignacion_Id: document.getElementById('md-bodega-destino').value || null,
    Total_Orden: detailWorkingLines.reduce(function(s, l) { return s + (Number(l.Valor_Total)||0); }, 0),
    Estado_2: document.getElementById('md-estado2').value,
    Nombre_Empresa: c.Nombre_Empresa,
    Consecutivo: c.Consecutivo
  };
  var _geo = normalizarMunicipio(hdr.Municipio, hdr.Departamento);
  hdr.Municipio = _geo.municipio;
  hdr.Departamento = _geo.departamento || normalizarDepartamento(hdr.Departamento);
  hdr.comercial_id = await _resolveComercialId(hdr.Comercial);

  // OC de traslado diferidas que cubren parte de esta entrega («Entregar con OC»): por línea de pedido,
  // cuántas unidades. La RPC las reparte entre las OC aprobadas de la línea, genera RE/RS y escribe el
  // pedido en la misma transacción (si algo falla no queda nada a medias).
  var _tramPorLinea = {};
  entregas.forEach(function(ent) {
    if (ent._fromOC && ent.row != null) _tramPorLinea[ent.row] = (_tramPorLinea[ent.row] || 0) + (Number(ent.cantidad) || 0);
  });
  var tramites = Object.keys(_tramPorLinea).length ? {
    fecha: fecha,
    remision_pedido: rem,
    lineas: Object.keys(_tramPorLinea).map(function(k) { return { pedido_id: Number(k), cantidad: _tramPorLinea[k] }; })
  } : null;
  var _tramiteHecho = false;

  var btn = document.getElementById('btn-confirmar');
  btn.disabled = true;
  btn.textContent = '⏳ Guardando...';

  try {
    var obs = document.getElementById('m-observaciones').value.trim();
    var editResult = await apiPost({
      action: 'editarPedido',
      header: hdr,
      lineas: detailWorkingLines.map(function(l) { var c = Object.assign({}, l); delete c._entregas; return c; }),
      deleteRows: [],
      tramites: tramites
    });
    if (!editResult.ok) throw new Error(editResult.error || 'Error al guardar edición');
    var _tramiteRes = editResult.tramite || null;
    if (tramites) {
      // El pedido y las OC ya quedaron escritos (una sola transacción). Se consolida YA el buffer local
      // y se descartan los chips de la misma empresa (los de traslado, que aún no se crearon, se
      // conservan): si algo falla más abajo, un reintento NO debe volver a entregar ni a tramitar.
      _tramiteHecho = true;
      detailWorkingLines.forEach(function(dl, i) {
        if (!dl) return;
        dl._entregas = _mergePorIdx[i];
        dl._asignaciones = (dl._asignaciones || []).filter(function(a) { return norm(a.empresa_stock) !== empPedidoN; });
      });
    }

    for (var di = 0; di < detailWorkingLines.length; di++) {
      var dl = detailWorkingLines[di];
      if (dl.__row) {
        var upd = {};
        if (dl.Estado_Entrega) upd.Estado_Entrega = dl.Estado_Entrega;
        if (dl.Fecha_Ult_Entrega) upd.Fecha_Ult_Entrega = dl.Fecha_Ult_Entrega;
        upd.Remisiones = dl.Remisiones || null;
        upd.Cant_Entregada = dl.Cant_Entregada || 0;
        upd.Cant_Pendiente = dl.Cant_Pendiente || 0;
        if (obs) upd.Observaciones = obs;
        if (Object.keys(upd).length > 0) {
          upd.modificado_por = _uid();
          await _sb.from('Pedidos').update(upd).eq('id', dl.__row);
        }
      }
    }

    // Registrar EntregasPedido de las entregas directas + OCs de
    // "solicitud de compra" para los traslados. Ver la regla en el
    // encabezado del bucket splitting arriba.
    if (entregas.length > 0 || solicitudesCompra.length > 0) {
      await persistirEntregasYTraslados(entregas, solicitudesCompra, c, rem, fecha, obs, _tramiteRes);
    }

    // Persistido OK: recién ahora se consolida el buffer local en dl._entregas
    // y se descartan las asignaciones pendientes, para que un reintento o un
    // 2º "Guardar" sobre este mismo modal no vuelva a registrar nada.
    detailWorkingLines.forEach(function(dl, i) {
      if (!dl) return;
      dl._entregas = _mergePorIdx[i];
      dl._asignaciones = [];
    });

    // Consumir el apartado que respalda cada entrega directa: pasa a
    // 'Consumido' (o baja su cantidad) para que el descuento de Kardex
    // ocurra una sola vez. Si no había apartado, no pasa nada. Si el RPC falla la
    // entrega ya quedó registrada, pero el apartado seguiría activo y restaría dos
    // veces del disponible neto: se avisa al terminar para que lo libren a mano.
    var _consFallos = [];
    if (entregas.length > 0) {
      var _consAgg = {};
      entregas.forEach(function(ent) {
        if (!ent.row || !ent.empresa_stock) return;
        // «Entregar con OC»: no hay apartado del destino que consumir (el stock viene de la OC).
        // Mezclarlo en este agregado consumiría de más el apartado propio de la línea.
        if (ent._fromOC) return;
        var k = ent.row + '||' + ent.empresa_stock;
        _consAgg[k] = (_consAgg[k] || 0) + (Number(ent.cantidad) || 0);
      });
      for (var _ck in _consAgg) {
        if (!_consAgg.hasOwnProperty(_ck)) continue;
        var _parts = _ck.split('||');
        try {
          var _consRes = await apiPost({
            action: 'consumirApartados',
            pedido_id: Number(_parts[0]),
            empresa_stock: _parts.slice(1).join('||'),
            cantidad: _consAgg[_ck],
            remision: rem || ''
          });
          if (_consRes && _consRes.ok === false) {
            console.warn('consumirApartados:', _consRes.error);
            _consFallos.push(_consRes.error || 'sin detalle');
          }
        } catch (e) {
          console.warn('consumirApartados:', e);
          _consFallos.push((e && e.message) || String(e));
        }
      }
    }

    if (entregas.length > 0 && rem) {
      var entregasPDF = entregas.map(function(ent) {
        var dl = detailWorkingLines[ent._idx];
        var vUni = dl ? (Number(dl.Valor_Unitario) || 0) : 0;
        return {
          producto: dl ? dl.Producto : '',
          presentacion: dl ? dl.Presentacion : '',
          cantidad: ent.cantidad,
          valor_unitario: vUni,
          valor_total: ent.cantidad * vUni,
          bonificado: dl ? (dl.Bonificado || '') : ''
        };
      });
      var totalEntrega = entregasPDF.reduce(function(s, e) { return s + (e.valor_total || 0); }, 0);
      var _pdfData = {
        empresa: c.Nombre_Empresa,
        consecutivo: c.Consecutivo,
        fecha_pedido: hdr.Fecha_Pedido,
        cliente: hdr.Cliente,
        nit: hdr.NIT,
        comercial: hdr.Comercial,
        municipio: hdr.Municipio,
        departamento: hdr.Departamento,
        telefono: hdr.Telefono,
        direccion: c.Direccion_Envio || '',
        plazo: hdr.Plazo_Pago,
        precio: hdr.Precio_Facturacion,
        consignacion: hdr.Consignacion,
        facturar_a: hdr.Facturar_A,
        nit_adicional: hdr.NIT_Adicional,
        sucursal: hdr.Sucursal,
        bodega_facturacion: hdr.Bodega_Facturacion,
        observaciones: obs,
        remision: rem,
        fecha_entrega: fecha,
        entregas: entregasPDF,
        total: totalEntrega
      };
      // Paquete completo de documentos: Pedido + Remisión + remisiones de
      // traslado de las OCs YA LEGALIZADAS ligadas a este pedido. Se usa
      // tanto para la descarga local como para el envío automático a
      // contabilidad. Las líneas del pedido salen de detailWorkingLines
      // (recién guardadas), no del snapshot previo a la edición.
      var _pkgSigla = (typeof getSigla === 'function' ? getSigla(c.Nombre_Empresa) : '') || 'EMP';
      var _pedidoPkgData = _dataPedidoDesdeModal(c, detailWorkingLines);
      _pedidoPkgData.total = hdr.Total_Orden;
      var _ocGroupsPkg = await _ocsLegalizadasDeFresco(c);

      try {
        var _dlDoc = _construirPaquetePedidoPDF(_pedidoPkgData, _pdfData, _ocGroupsPkg, {});
        if (_dlDoc) _dlDoc.save('Paquete_' + _pkgSigla + '_' + (c.Consecutivo || '') + '_Rem' + rem + '.pdf');
        else { generarRemisionPDF(_pdfData); showToast('⚠ No se pudo armar el paquete; se descargó solo la remisión.', '#e67e22'); }
      } catch (e) {
        console.error('Error armando paquete PDF, se descarga solo la remisión', e);
        try { generarRemisionPDF(_pdfData); } catch (e2) { console.error(e2); }
        showToast('⚠ No se pudo armar el paquete; se descargó solo la remisión.', '#e67e22');
      }

      // Se envía aunque la contabilidad del pedido no esté definida: el paquete
      // puede llevar remisiones de traslado de otras empresas, y NOTIF suma la
      // contabilidad de cada una.
      if (_pendingContab && typeof NOTIF !== 'undefined') {
        try {
          // A contabilidad solo le van los traslados de ESTA entrega: los de las
          // entregas parciales anteriores ya salieron en su paquete. La descarga
          // local de arriba y el botón «Enviar paquete completo» llevan todo.
          var _tr = await _trasladosDeLaEntrega(c, rem, _ocGroupsPkg, detailWorkingLines);
          var _ocGroupsContab = _tr.grupos;
          if (_tr.fallo) {
            showToast('⚠ No se pudieron separar los traslados de entregas anteriores; a contabilidad se envían todos los del pedido.', '#e67e22');
          }
          var _cr = _construirPaquetePedidoPDF(_pedidoPkgData, _pdfData, _ocGroupsContab, { contabilidad: true });
          if (!_cr) throw new Error('no se pudo armar el paquete PDF');
          var _refsOC = NOTIF.refsDeOCs(_ocGroupsContab);
          await NOTIF.enviarPDFContabilidad(_cr, {
            modulo: 'pedidos', referencia: rem,
            titulo: 'Paquete Pedido ' + c.Consecutivo + ' — Rem ' + rem +
                    (_ocGroupsContab.length ? ' + OC' : ''),
            docLabel: 'Paquete',
            accionManual: 'Enviar Pedido',
            empresas: _refsOC.empresas,
            remisiones: [rem].concat(_refsOC.remisiones),
            contabIds: _pendingContab.contabIds || [], contabNames: _pendingContab.contabNames
          });
        } catch (e) {
          // falloEnvio deja además una franja roja que no se pierde (el toast de «guardado» lo pisaba al instante).
          if (NOTIF.falloEnvio) NOTIF.falloEnvio(e, '📨 Enviar Pedido');
          else {
            console.error('Auto-send contabilidad error', e);
            showToast('⚠ Contabilidad NO notificada (' + (_pendingContab.contabNames || '') + ') · Paquete: ' +
                      (e && e.message ? e.message : e) + '. Reenvíalo manualmente con "📨 Enviar Pedido".', '#e74c3c');
          }
        }
      }
      _pendingContab = null;
    }
    _pendingContab = null;

    closeModal();
    var partes = [];
    if (entregas.length > 0) partes.push(entregas.length + ' entrega(s) registrada(s)');
    if (tramites && _tramiteRes && (_tramiteRes.pares || []).length) {
      partes.push('OC de traslado legalizada(s) al remisionar (' + _tramiteRes.pares.map(function(p) { return p.re + (p.rs ? ' / ' + p.rs : ''); }).join(', ') + ')');
    }
    if (solicitudesCompra.length > 0) partes.push(solicitudesCompra.length + ' solicitud(es) de compra creada(s)');
    var msg = partes.length > 0
      ? '✅ Cambios guardados + ' + partes.join(' + ')
      : '✅ Cambios guardados en la nube';
    showToast(msg);
    if (solicitudesCompra.length > 0) {
      showToast('⚠ ' + solicitudesCompra.length + ' solicitud(es) de compra pendiente(s) — cuando se aprueben en Órdenes, vuelve a este pedido y usa «Entregar con OC»: la OC se legaliza sola al remisionar y el inventario se mueve en ese momento', '#e67e22');
    }
    if (_consFallos.length > 0) {
      showToast('⚠ La entrega quedó registrada, pero no se pudo descontar el apartado del pedido (' + _consFallos[0] + '). Revisa el apartado del pedido y libéralo con «Descomprometer» para que no reste dos veces del disponible.', '#e67e22', 12000);
    }
    await loadFromAPI();
  } catch (err) {
    if (_tramiteHecho) {
      // La transacción del pedido + OC ya se confirmó: lo que falló es un registro posterior.
      showToast('❌ Error: ' + err.message + ' — OJO: el pedido YA quedó remisionado (remisión ' + rem + ') y las OC de traslado ya se legalizaron. NO repitas la entrega: cierra el modal y revisa el pedido.', '#e74c3c', 15000);
    } else {
      showToast('❌ Error: ' + err.message, '#e74c3c');
    }
    // Si la remisión se generó en este intento y el guardado no llegó a
    // ningún registro, devolvemos el consecutivo al contador (best-effort;
    // el RPC no la libera si ya quedó en algún registro).
    // Excepción: si el rechazo fue «la remisión ya pertenece a otra orden» NO se devuelve el consecutivo.
    // liberar_remision solo compara texto exacto; si el choque es por una variante (p. ej. «IASO-RS-200»
    // escrito antes de que el contador llegue a 0200) lo devolvería y cada intento generaría el mismo número.
    var _esRepetida = /ya pertenece a la orden/.test(String((err && err.message) || ''));
    if (remGenerada && !_esRepetida) await liberarRemisionConsecutivo(c.Nombre_Empresa, 'SALIDA', remGenerada);
    btn.disabled = false;
    btn.textContent = '✓ Guardar cambios y enviar';
    _pendingContab = null;
  }
}

// ── Persistencia de entregas + OC de "solicitud de compra" ──
//
// Se reciben dos buckets ya separados por guardarTodo():
//
//   • entregas (empresa_stock === empresa del pedido):
//     Se inserta la fila en EntregasPedido; el descuento del stock
//     lo hace Existencias/Kardex al considerar EntregasPedido +
//     la Remisiones del pedido.
//
//   • solicitudesCompra (empresa_stock !== empresa del pedido):
//     Se crea SOLO una OC con Tipo='Traslado', Estado='Abierta' y
//     Remision='' — es una "solicitud de compra". NO se crea
//     EntregasPedido y NO se toca el pedido (Cant_Entregada,
//     Remisiones, Estado_Entrega). La OC nace «diferida»
//     (OrdenesCompra.Traslado_Diferido): NO afecta la existencia
//     al aprobarse (solo sigue apartando stock en el origen). Una
//     vez aprobada en Órdenes, el usuario vuelve a este pedido y
//     usa «Entregar con OC»: al remisionar el pedido, la RPC
//     guardar_pedido_con_traslados legaliza la OC (RE/RS) en la
//     cantidad despachada y recién ahí Existencias y Kardex la
//     cuentan (Salida en el origen, Entrada y Salida en el destino).
//
//   • entregas «con OC» (_fromOC): ya las trató la RPC guardar_pedido_con_traslados (legalizó las OC
//     diferidas aprobadas de la línea). Aquí solo se deja el rastro en EntregasPedido: UNA fila por pieza
//     tramitada (tramite.por_linea[<pedido_id>] = [{oc_id, cantidad, remision_re, remision_rs}]) con
//     orden_compra_id = esa OC, para ver de qué OC salió cada despacho.
async function persistirEntregasYTraslados(entregas, solicitudesCompra, c, rem, fecha, obs, tramite) {
  var uid = _uid();
  var stamp = new Date();
  var pad = function(n) { return n < 10 ? '0' + n : '' + n; };
  var ymd = stamp.getFullYear() + pad(stamp.getMonth() + 1) + pad(stamp.getDate());
  var hms = pad(stamp.getHours()) + pad(stamp.getMinutes()) + pad(stamp.getSeconds());
  var counter = 0;
  var _filasOCHechas = {};

  // 1) Entregas directas → sólo EntregasPedido, sin OC.
  for (var e = 0; e < entregas.length; e++) {
    var ent = entregas[e];
    var dl = detailWorkingLines[ent._idx] || {};
    if (ent._fromOC) {
      // Todas las unidades «con OC» de esta línea se registran de una vez, una fila por pieza.
      var kRow = String(ent.row);
      if (_filasOCHechas[kRow]) continue;
      _filasOCHechas[kRow] = true;
      var piezasL = (tramite && tramite.por_linea && tramite.por_linea[kRow]) || [];
      if (piezasL.length) {
        for (var pi = 0; pi < piezasL.length; pi++) {
          var epPieza = {
            pedido_id: ent.row,
            empresa_pedido: c.Nombre_Empresa,
            empresa_stock: ent.empresa_stock,
            producto: dl.Producto || '',
            presentacion: dl.Presentacion || '',
            cantidad: Number(piezasL[pi].cantidad) || 0,
            remision: rem,
            fecha: fecha || null,
            orden_compra_id: piezasL[pi].oc_id != null ? piezasL[pi].oc_id : null,
            observaciones: obs || '',
            creado_por: uid
          };
          var epPRes = await _sb.from('EntregasPedido').insert(epPieza);
          if (epPRes.error) throw new Error('EntregasPedido: ' + epPRes.error.message);
        }
        continue;
      }
      // Sin detalle de piezas (no debería pasar): se registra la entrega normal, sin OC.
    }
    var epRow = {
      pedido_id: ent.row,
      empresa_pedido: c.Nombre_Empresa,
      empresa_stock: ent.empresa_stock,
      producto: dl.Producto || '',
      presentacion: dl.Presentacion || '',
      cantidad: ent.cantidad,
      remision: rem,
      fecha: fecha || null,
      orden_compra_id: ent.orden_compra_id != null ? ent.orden_compra_id : null,
      observaciones: obs || '',
      creado_por: uid
    };
    var epRes = await _sb.from('EntregasPedido').insert(epRow);
    if (epRes.error) throw new Error('EntregasPedido: ' + epRes.error.message);
  }

  // 2) Solicitudes de compra → OC de traslado, sin EntregasPedido.
  //
  // Se agrupan por empresa_origen para que una sola "solicitud de
  // orden de compra" contenga TODAS las líneas de producto que van
  // desde esa misma empresa origen. Todas las líneas del grupo
  // comparten Consecutivo, Fecha, Empresa_Destino, Empresa_Origen y
  // Ref_Pedido — sólo cambia Producto/Presentación/Cantidad. Así el
  // PDF de la solicitud y el PDF de las remisiones agrupan todos los
  // productos relacionados.
  var solPorOrigen = {};
  solicitudesCompra.forEach(function(sol) {
    var key = _normSC(sol.empresa_stock);
    if (!solPorOrigen[key]) solPorOrigen[key] = { empresa_stock: sol.empresa_stock, items: [] };
    solPorOrigen[key].items.push(sol);
  });
  var origenKeys = Object.keys(solPorOrigen);
  for (var gi = 0; gi < origenKeys.length; gi++) {
    var grupo = solPorOrigen[origenKeys[gi]];
    counter += 1;
    var siglaOrig = (typeof getSigla === 'function' ? getSigla(grupo.empresa_stock) : '') || '';
    var consecTras = 'T-' + ymd + '-' + hms + (siglaOrig ? '-' + siglaOrig : '') +
                     (counter > 1 && !siglaOrig ? '-' + counter : '');
    var obsGrupo = 'Solicitud de compra automática por pedido ' +
      c.Nombre_Empresa + ' #' + c.Consecutivo +
      ' — una vez aprobada, se legaliza sola (RE/RS) cuando se remisione el pedido ' +
      '(«Entregar con OC»): el inventario del origen no se mueve antes.';
    for (var li = 0; li < grupo.items.length; li++) {
      var sol = grupo.items[li];
      var dls = detailWorkingLines[sol._idx] || {};
      var ocRow = {
        Fecha: fecha || ymd,
        Empresa_Destino: c.Nombre_Empresa,
        Empresa_Origen: grupo.empresa_stock,
        Consecutivo: consecTras,
        Tipo: 'Traslado',
        Ref_Pedido: c.Nombre_Empresa + ' #' + c.Consecutivo,
        // Línea de pedido exacta que originó esta OC: desambigua pedidos que
        // comparten empresa+consecutivo (el N° se numera por comercial).
        pedido_id: (sol.row != null ? sol.row : null),
        Producto: dls.Producto || '',
        Presentacion: dls.Presentacion || '',
        Cantidad: sol.cantidad,
        Valor_Unitario: 0,
        Valor_Total: 0,
        Total_Orden: 0,
        Estado: 'Abierta',
        Remision: '',
        Bodega: 'Productos Buenos',
        Observaciones: obsGrupo,
        creado_por: uid
      };
      var ocRes = await _sb.from('OrdenesCompra').insert(ocRow);
      if (ocRes.error) throw new Error('OC solicitud compra: ' + ocRes.error.message);
    }
    // Notificar aprobadores de OC para la empresa origen
    _notifyAprobadoresOCDesdePedido({
      empresaOrig: grupo.empresa_stock,
      empresaDest: c.Nombre_Empresa,
      consecutivo: consecTras,
      nLineas: grupo.items.length,
      refPedido: c.Nombre_Empresa + ' #' + c.Consecutivo
    });
  }
}

async function _notifyAprobadoresOCDesdePedido(info) {
  if (typeof NOTIF === 'undefined' || !NOTIF.notifyUsers) return;
  try {
    var res = await _sb.rpc('find_oc_approvers', { p_empresa: info.empresaOrig });
    var ids = (res.data || []).map(function(r) { return r.usuario_id; });
    if (!ids.length) return;
    var siglaD = getSigla(info.empresaDest);
    var siglaO = getSigla(info.empresaOrig);
    await NOTIF.notifyUsers({
      para_ids: ids,
      modulo: 'ordenes',
      referencia: info.consecutivo || '',
      titulo: '🛒 Solicitud de compra por aprobar: ' + siglaD + ' ← ' + siglaO + ' #' + (info.consecutivo || ''),
      mensaje: info.nLineas + ' línea(s) · Ref: ' + info.refPedido
    });
  } catch (e) { console.warn('No se pudo notificar aprobadores OC:', e); }
}

// ── Add new line from detail modal ──
function toggleNewLine() {
  var form = document.getElementById('new-line-form');
  var btn = document.getElementById('btn-toggle-newline');
  if (form.style.display === 'none') {
    form.style.display = 'block';
    btn.textContent = 'Ocultar';
  } else {
    form.style.display = 'none';
    btn.textContent = 'Mostrar';
  }
}

function calcNewLineTotal() {
  var cant = Number(document.getElementById('nl-cantidad').value) || 0;
  var vuni = Number(document.getElementById('nl-vunitario').value) || 0;
  document.getElementById('nl-vtotal').value = cant * vuni;
  _vuniMarcar(document.getElementById('nl-vunitario'));
}

function resetNewLineForm() {
  document.getElementById('nl-producto').value = '';
  document.getElementById('nl-presentacion').value = '';
  document.getElementById('nl-cantidad').value = '';
  document.getElementById('nl-vunitario').value = '';
  _vuniMarcar(document.getElementById('nl-vunitario'));
  document.getElementById('nl-vtotal').value = '';
  var nlBonif = document.getElementById('nl-bonificado');
  if (nlBonif) nlBonif.checked = false;
  document.getElementById('new-line-form').style.display = 'none';
  document.getElementById('btn-toggle-newline').textContent = 'Mostrar';
}

async function agregarNuevaLinea() {
  if (activeIdx === null) return;
  if (!_vuniValidarAntesDeGuardar('#nl-vunitario')) return;
  if (!(await _prodMaestroValidarAntesDeGuardar('#nl-producto', true))) return;
  var producto = document.getElementById('nl-producto').value.trim();
  var presentacion = document.getElementById('nl-presentacion').value.trim();
  var cantidad = Number(document.getElementById('nl-cantidad').value) || 0;
  var vunitario = Number(document.getElementById('nl-vunitario').value) || 0;
  var vtotal = Number(document.getElementById('nl-vtotal').value) || 0;

  if (!producto) { showToast('Ingresa el nombre del producto', '#e74c3c'); return; }
  if (cantidad <= 0) { showToast('La cantidad debe ser mayor a 0', '#e74c3c'); return; }

  var c = consecs[activeIdx];
  var newLine = {
    __row: null,
    Nombre_Empresa: c.Nombre_Empresa,
    Consecutivo: c.Consecutivo,
    Fecha_Pedido: c.Fecha_Pedido,
    Producto: producto,
    Presentacion: presentacion,
    Cantidad: cantidad,
    Valor_Unitario: vunitario,
    Valor_Total: vtotal,
    Cant_Entregada: 0,
    Cant_Pendiente: cantidad,
    Estado_Entrega: 'Recibido',
    Estado: 'recibido',
    Estado_2: 'Abierto',
    Bonificado: (document.getElementById('nl-bonificado') && document.getElementById('nl-bonificado').checked) ? 'Sí' : ''
  };

  var hdr = {
    Cliente: c.Cliente, NIT: c.NIT, Fecha_Pedido: c.Fecha_Pedido,
    Fecha_Compromiso: c.Fecha_Compromiso || null,
    Comercial: c.Comercial, Municipio: c.Municipio, Departamento: c.Departamento,
    Telefono: c.Telefono, Plazo_Pago: c.Plazo_Pago, Precio_Facturacion: c.Precio_Facturacion,
    Nombre_Empresa: c.Nombre_Empresa, Consecutivo: c.Consecutivo,
    Total_Orden: (Number(c.Total_Orden) || 0) + vtotal
  };
  hdr.comercial_id = c.comercial_id || await _resolveComercialId(hdr.Comercial);

  var btn = document.getElementById('btn-add-newline');
  btn.disabled = true;
  btn.textContent = '⏳ Guardando...';

  var savedKey = keyOf(c.Nombre_Empresa, c.Consecutivo, c.Cliente);

  try {
    var result = await apiPost({
      action: 'editarPedido',
      header: hdr,
      lineas: [newLine],
      deleteRows: [],
      modificacionTipo: 'linea_nueva'
    });
    if (!result || !result.ok) throw new Error((result && result.error) || 'Error al guardar');

    resetNewLineForm();
    showToast('✅ Línea de producto agregada al pedido');
    await loadFromAPI();
    var newIdx = consecs.findIndex(function(cc) { return keyOf(cc.Nombre_Empresa, cc.Consecutivo, cc.Cliente) === savedKey; });
    if (newIdx >= 0) {
      openDetail(newIdx);
    }
  } catch (err) {
    showToast('❌ Error: ' + err.message, '#e74c3c');
    btn.disabled = false;
    btn.textContent = '✓ Agregar línea al pedido';
  }
}

async function removeDetailLine(i) {
  var l = detailWorkingLines[i];
  if (!l || !l.__row) return;
  if (_lineaEntregada(l.Estado_Entrega) && !AUTH.isAdmin()) {
    showToast('Solo el administrador puede eliminar líneas entregadas', '#e74c3c');
    return;
  }
  if ((Number(l.Cant_Entregada) || 0) > 0) {
    showToast('No se puede eliminar una línea con entregas registradas', '#e74c3c');
    return;
  }
  if (!confirm('¿Eliminar la línea "' + (l.Producto || '') + '" del pedido?')) return;
  try {
    var c = consecs[activeIdx];
    var savedKey = keyOf(c.Nombre_Empresa, c.Consecutivo, c.Cliente);
    var res = await _sb.from('Pedidos').delete().eq('id', l.__row);
    if (res.error) throw new Error(res.error.message);
    detailWorkingLines.splice(i, 1);
    var newTotal = detailWorkingLines.reduce(function(s, dl) { return s + (Number(dl.Valor_Total) || 0); }, 0);
    if (detailWorkingLines.length > 0) {
      await _sb.from('Pedidos')
        .update({ Total_Orden: newTotal, modificado_por: _uid() })
        .eq('Nombre_Empresa', c.Nombre_Empresa)
        .eq('Consecutivo', String(c.Consecutivo));
    }
    showToast('✅ Línea eliminada del pedido');
    await loadFromAPI();
    var newIdx = consecs.findIndex(function(cc) { return keyOf(cc.Nombre_Empresa, cc.Consecutivo, cc.Cliente) === savedKey; });
    if (newIdx >= 0) openDetail(newIdx);
  } catch (err) {
    showToast('❌ Error: ' + err.message, '#e74c3c');
  }
}

// ── Edit Modal ──
async function openEdit(idx) {
  editIdx = idx;
  var c = consecs[idx];
  var acPromises = [];
  if (!productosCache) acPromises.push(apiGet('getMaestroProductos').then(function(r) { if (r.ok) productosCache = r.productos || []; }).catch(function() { productosCache = []; }));
  if (!listaPreciosCache) acPromises.push(apiGet('getListaPrecios').then(function(r) { if (r.ok) listaPreciosCache = r.precios || []; }).catch(function() { listaPreciosCache = []; }));
  if (acPromises.length) await Promise.all(acPromises);
  _mergePreciosEmbedded();
  editKey = keyOf(c.Nombre_Empresa, c.Consecutivo, c.Cliente);
  editWorkingLines = getLinesFor(c).map(function(l) { return Object.assign({}, l); });

  document.getElementById('ed-titulo').textContent = '✏️ [' + getSigla(c.Nombre_Empresa) + '] Orden #' + (c.Consecutivo||'');
  document.getElementById('ed-cliente').value = c.Cliente || '';
  document.getElementById('ed-nit').value = c.NIT || '';
  document.getElementById('ed-fecha').value = toDateInput(c.Fecha_Pedido);
  document.getElementById('ed-compromiso').value = toDateInput(c.Fecha_Compromiso) || addDiasHabiles(c.Fecha_Pedido, PLAZO_COMPROMISO_DIAS_HABILES);
  document.getElementById('ed-comercial').value = c.Comercial || '';
  document.getElementById('ed-municipio').value = c.Municipio || '';
  document.getElementById('ed-departamento').value = c.Departamento || '';
  document.getElementById('ed-telefono').value = c.Telefono || '';
  document.getElementById('ed-plazo').value = c.Plazo_Pago || '';
  document.getElementById('ed-precio').value = c.Precio_Facturacion || '';
  document.getElementById('ed-facturar-a').value = c.Facturar_A || c.Cliente || '';
  document.getElementById('ed-nit-adicional').value = c.NIT_Adicional || '';
  _populateSucursalDL(c.Cliente);
  document.getElementById('ed-sucursal').value = c.Sucursal || '';
  document.getElementById('ed-consignacion').value = c.Consignacion || 'No';
  document.getElementById('ed-bodega-facturacion').value = _normBodegaFacturacion(c.Bodega_Facturacion || '');
  _toggleBodegaField('ed', c.Nombre_Empresa);
  var _edEsTraslado = !!c.Bodega_Consignacion_Id;
  _toggleTrasladoFields('ed', _edEsTraslado);
  if (_edEsTraslado) populateBodegaDestinoSelect('ed', c.Nombre_Empresa, c.Bodega_Consignacion_Id);
  document.getElementById('ed-estado2').value = derivedEstado2(getLinesFor(c));
  _gateEstado2Select(document.getElementById('ed-estado2'), derivedEstado2(getLinesFor(c)));
  document.getElementById('btn-saveEdit').disabled = false;
  document.getElementById('btn-saveEdit').textContent = '✓ Aplicar cambios';

  renderEditLines();
  document.getElementById('edit-overlay').classList.add('show');
  destroyGeoAC('ed');
  geoACs.ed = setupGeoAutocomplete(
    document.getElementById('ed-departamento'),
    document.getElementById('ed-municipio')
  );
}

function closeEdit() {
  document.getElementById('edit-overlay').classList.remove('show');
  editIdx = null; editKey = null; editWorkingLines = [];
  edProdACs.forEach(function(ac) { ac.destroy(); });
  edProdACs = [];
  destroyGeoAC('ed');
}

document.getElementById('edit-overlay').addEventListener('click', function(e) { if (isBackdropClick(e)) closeEdit(); });

function renderEditLines() {
  var tbody = document.getElementById('ed-lines');
  var _edPedidoAnulado = derivedEstado2(editWorkingLines) === 'Anulado';
  // Nombre guardado de cada línea existente (rol comercial: una línea cuyo nombre no cambió no se revisa).
  var _edProdOrig = _prodOrigPorRow(editIdx !== null ? consecs[editIdx] : null);
  tbody.innerHTML = editWorkingLines.map(function(l, i) {
    var _origAttr = (l.__row && _edProdOrig[l.__row] !== undefined) ? ' data-prod-orig="' + escHtml(_edProdOrig[l.__row]) + '"' : '';
    var locked = (Number(l.Cant_Entregada)||0) > 0;
    var lockEntregado = _lineaEntregada(l.Estado_Entrega) && !AUTH.isAdmin();
    var lockCant = !AUTH.hasModule('pedidos_editar_cantidad');
    var disAttr = lockEntregado ? ' disabled' : '';
    var disBg = lockEntregado ? ';background:#f7fafc;opacity:0.7' : '';
    var cantDisAttr = (lockEntregado || lockCant) ? ' disabled' : '';
    var cantDisBg = (lockEntregado || lockCant) ? ';background:#f7fafc;opacity:0.7' : '';
    var prod = (l.Producto||'').replace(/"/g,'&quot;').replace(/'/g,'&#39;');
    var pres = (l.Presentacion||'').replace(/"/g,'&quot;').replace(/'/g,'&#39;');
    var textoTieneBonif = /bonificado/i.test(l.Producto || '');
    var vUnit = Number(l.Valor_Unitario) || 0;
    var bonif = (l.Bonificado || '').trim();
    var esBonif = bonif === 'Sí' || textoTieneBonif || (vUnit > 0 && vUnit < 10);
    var _edEntregas = parseEntregas(l.Remisiones, Number(l.Cant_Entregada) || 0, l.Fecha_Ult_Entrega);
    var edTieneRemision = _edEntregas.some(function(e) { return e.remision && e.remision.trim(); });
    var edRemAnulada = _edEntregas.some(function(e) { return e.remision && remAnuladasSet[e.remision]; });
    var edAnulMotivos = [];
    if (edTieneRemision && _edPedidoAnulado) edAnulMotivos.push('el pedido está Anulado');
    if (edRemAnulada) edAnulMotivos.push('registrada en Reportes → Remisiones Anuladas');
    var edAnuladaTag = edAnulMotivos.length ? '<div style="font-size:0.66rem;color:#b91c1c;font-weight:700;margin-top:2px;white-space:nowrap" title="' + escHtml(edAnulMotivos.join(' y ')) + '">⛔ Anulada</div>' : '';
    return '<tr>' +
      '<td style="color:#a0aec0;font-size:0.74rem">' + (i+1) + '</td>' +
      '<td><input class="ef ed-prod" data-i="' + i + '"' + _origAttr + ' type="text" value="' + prod + '" style="min-width:260px' + (locked || lockEntregado ? ';background:#f7fafc' : '') + (lockEntregado ? ';opacity:0.7' : '') + '"' + disAttr + '></td>' +
      '<td><input class="ef ed-pres" data-i="' + i + '" type="text" value="' + pres + '" style="' + (locked || lockEntregado ? 'background:#f7fafc' : '') + (lockEntregado ? ';opacity:0.7' : '') + '"' + disAttr + '></td>' +
      '<td style="text-align:center"><input type="checkbox" class="ed-bonif" data-i="' + i + '"' + (esBonif ? ' checked' : '') + ' style="width:16px;height:16px;cursor:pointer"' + disAttr + '></td>' +
      '<td><input class="ef ed-cant" data-i="' + i + '" type="number" min="0" value="' + (l.Cantidad||0) + '" style="width:80px;text-align:right' + cantDisBg + '"' + cantDisAttr + (lockEntregado || lockCant ? '' : ' oninput="updateLineTotal(' + i + ')"') + '></td>' +
      '<td><input class="ef ed-vuni" data-i="' + i + '" type="number" min="0" value="' + (l.Valor_Unitario||0) + '" style="width:100px;text-align:right' + disBg + '"' + disAttr + (lockEntregado ? '' : ' oninput="updateLineTotal(' + i + ')"') + '></td>' +
      '<td><input class="ef ed-vtot" data-i="' + i + '" type="number" value="' + (l.Valor_Total||0) + '" style="width:100px;text-align:right;background:#f7fafc" readonly></td>' +
      '<td><input class="ef ed-rem" data-i="' + i + '" type="text" value="' + (l.Remisiones||'').replace(/"/g,'&quot;') + '" placeholder="' + (locked ? 'Ej: REM-001' : '') + '" style="width:120px;font-size:0.78rem' + disBg + '"' + disAttr + '>' + edAnuladaTag + '</td>' +
      '<td style="text-align:center">' +
        (lockEntregado
          ? '<span style="font-size:0.85rem;color:#92400e" title="Entregado — solo administrador puede modificar">🔒</span>'
          : locked
            ? '<span style="font-size:0.85rem;color:#a0aec0" title="Tiene entregas registradas">🔒</span>'
            : '<button onclick="removeEditLine(' + i + ')" style="background:#e74c3c;color:white;border:none;padding:4px 10px;border-radius:5px;cursor:pointer;font-size:0.78rem;font-weight:700">✕</button>') +
      '</td></tr>';
  }).join('');
  updateEditTotal();
  _vuniMarcarTodos('.ed-vuni');
  edProdACs.forEach(function(ac) { ac.destroy(); });
  edProdACs = [];
  if (productosCache && editIdx !== null) {
    var emp = consecs[editIdx].Nombre_Empresa;
    [].slice.call(document.querySelectorAll('.ed-prod')).forEach(function(input, i) {
      var lockEntregado = editWorkingLines[i] && _lineaEntregada(editWorkingLines[i].Estado_Entrega) && !AUTH.isAdmin();
      if (lockEntregado) return;
      edProdACs.push(initAutocomplete(input, {
        items: function() { return _prodItemsAC(emp); },
        display: _prodDisplayAC,
        match: function(p, val) {
          return ((p.producto||'') + ' ' + (p.presentacion||'')).toLowerCase().indexOf(val) >= 0;
        },
        onSelect: function(p) {
          input.value = p.producto || '';
          var presInputs = document.querySelectorAll('.ed-pres');
          var idx = [].slice.call(document.querySelectorAll('.ed-prod')).indexOf(input);
          if (idx >= 0 && presInputs[idx]) presInputs[idx].value = p.presentacion || '';
          var bonifInputs = document.querySelectorAll('.ed-bonif');
          var esBonif = idx >= 0 && bonifInputs[idx] && bonifInputs[idx].checked;
          if (esBonif) {
            var vunis = document.querySelectorAll('.ed-vuni');
            if (idx >= 0 && vunis[idx]) { vunis[idx].value = 1; updateLineTotal(idx); }
          } else {
            var precio = _lookupPrecio(emp, document.getElementById('ed-precio').value.trim(), p.producto);
            if (precio !== null) {
              var vunis = document.querySelectorAll('.ed-vuni');
              if (idx >= 0 && vunis[idx]) { vunis[idx].value = precio; updateLineTotal(idx); }
            }
          }
        }
      }));
    });
  }
}

function updateLineTotal(i) {
  var cants = document.querySelectorAll('.ed-cant');
  var vunis = document.querySelectorAll('.ed-vuni');
  var vtots = document.querySelectorAll('.ed-vtot');
  var cant = parseFloat(cants[i] && cants[i].value) || 0;
  var vuni = parseFloat(vunis[i] && vunis[i].value) || 0;
  var vtot = cant * vuni;
  if (vtots[i]) vtots[i].value = vtot;
  if (editWorkingLines[i]) {
    editWorkingLines[i].Cantidad = cant;
    editWorkingLines[i].Valor_Unitario = vuni;
    editWorkingLines[i].Valor_Total = vtot;
  }
  updateEditTotal();
}

function updateEditTotal() {
  var total = editWorkingLines.reduce(function(s, l) { return s + (Number(l.Valor_Total)||0); }, 0);
  document.getElementById('ed-total-calc').textContent = fmtMoney(total);
}

function addEditLine() {
  editWorkingLines.push({
    Producto:'', Presentacion:'', Cantidad:0, Valor_Unitario:0, Valor_Total:0,
    Cant_Entregada:0, Cant_Pendiente:0, Estado_Entrega:'Recibido',
    Fecha_Ult_Entrega:null, Remisiones:'', Bonificado:'', __row: null
  });
  renderEditLines();
  var wrap = document.querySelector('#edit-overlay .prod-wrap');
  if (wrap) wrap.scrollTop = wrap.scrollHeight;
}

function removeEditLine(i) {
  var l = editWorkingLines[i];
  if (l && _lineaEntregada(l.Estado_Entrega) && !AUTH.isAdmin()) {
    showToast('Solo el administrador puede modificar líneas entregadas', '#e74c3c');
    return;
  }
  editWorkingLines.splice(i, 1);
  renderEditLines();
}

async function saveEdit() {
  if (editIdx === null) return;
  if (!_vuniValidarAntesDeGuardar('.ed-vuni')) return;
  if (!(await _prodMaestroValidarAntesDeGuardar('.ed-prod', false))) return;

  if (!_avisarCompromisoMismoDia(
        document.getElementById('ed-fecha').value,
        document.getElementById('ed-compromiso').value,
        consecs[editIdx] && consecs[editIdx].Fecha_Compromiso)) {
    document.getElementById('ed-compromiso').focus();
    return;
  }

  var prods = [].slice.call(document.querySelectorAll('.ed-prod'));
  var press = [].slice.call(document.querySelectorAll('.ed-pres'));
  var cants = [].slice.call(document.querySelectorAll('.ed-cant'));
  var vunis = [].slice.call(document.querySelectorAll('.ed-vuni'));
  var vtots = [].slice.call(document.querySelectorAll('.ed-vtot'));
  var rems = [].slice.call(document.querySelectorAll('.ed-rem'));
  var bonifs = [].slice.call(document.querySelectorAll('.ed-bonif'));

  // Refrescar Cant_Entregada/Estado_Entrega/Fecha_Ult_Entrega desde el
  // servidor antes de guardar: este modal no trae input para editarlos
  // (solo el texto libre de Remisiones), así que si quedó abierto mientras
  // alguien más registraba una entrega, editWorkingLines está viejo y
  // volver a guardarlo la borraría (mismo bug que en guardarTodo — ver
  // pedido #838 / RS-0116, 2026-09-23). El texto de Remisiones solo se
  // reemplaza por el del servidor si el usuario no lo tocó en este modal;
  // si lo editó a mano, se respeta lo que escribió.
  var _edRowIds = editWorkingLines.map(function(l) { return l && l.__row; }).filter(Boolean);
  var _edFreshByRow = {};
  if (_edRowIds.length) {
    var _edFreshRes = await _sb.from('Pedidos')
      .select('id,Cant_Entregada,Estado_Entrega,Remisiones,Fecha_Ult_Entrega')
      .in('id', _edRowIds);
    if (_edFreshRes.error) {
      showToast('No se pudo verificar el estado actual del pedido antes de guardar. Intenta de nuevo.', '#e74c3c');
      return;
    }
    (_edFreshRes.data || []).forEach(function(r) { _edFreshByRow[r.id] = r; });
  }

  editWorkingLines.forEach(function(l, i) {
    if (_lineaEntregada(l.Estado_Entrega) && !AUTH.isAdmin()) {
      // Bloqueada: no se edita, pero su estado es el de la base (pudo quedar «Facturado»).
      var actual = l.__row ? _edFreshByRow[l.__row] : null;
      if (actual && actual.Estado_Entrega) l.Estado_Entrega = actual.Estado_Entrega;
      return;
    }
    var remInput = rems[i] ? rems[i].value.trim() : '';
    var remSinTocar = remInput === (l.Remisiones || '').trim();
    var fresh = l.__row ? _edFreshByRow[l.__row] : null;
    l.Producto = prods[i] ? prods[i].value.trim() : '';
    l.Presentacion = press[i] ? press[i].value.trim() : '';
    l.Cantidad = Number(cants[i] && cants[i].value) || 0;
    l.Valor_Unitario = Number(vunis[i] && vunis[i].value) || 0;
    l.Valor_Total = Number(vtots[i] && vtots[i].value) || 0;
    l.Bonificado = bonifs[i] && bonifs[i].checked ? 'Sí' : '';
    if (fresh) {
      l.Cant_Entregada = Number(fresh.Cant_Entregada) || 0;
      l.Estado_Entrega = fresh.Estado_Entrega || l.Estado_Entrega;
      l.Fecha_Ult_Entrega = fresh.Fecha_Ult_Entrega || l.Fecha_Ult_Entrega;
      l.Remisiones = remSinTocar ? (fresh.Remisiones || '') : remInput;
    } else {
      l.Remisiones = remInput;
    }
    l.Cant_Pendiente = Math.max(0, l.Cantidad - (Number(l.Cant_Entregada)||0));
  });

  var hdr = {
    Cliente: document.getElementById('ed-cliente').value.trim(),
    NIT: document.getElementById('ed-nit').value.trim(),
    Fecha_Pedido: document.getElementById('ed-fecha').value || null,
    Fecha_Compromiso: document.getElementById('ed-compromiso').value || null,
    Comercial: document.getElementById('ed-comercial').value.trim(),
    Municipio: document.getElementById('ed-municipio').value.trim(),
    Departamento: document.getElementById('ed-departamento').value.trim(),
    Telefono: document.getElementById('ed-telefono').value.trim(),
    Plazo_Pago: document.getElementById('ed-plazo').value.trim(),
    Precio_Facturacion: document.getElementById('ed-precio').value.trim(),
    Facturar_A: document.getElementById('ed-facturar-a').value.trim(),
    NIT_Adicional: document.getElementById('ed-nit-adicional').value.trim(),
    Sucursal: document.getElementById('ed-sucursal').value.trim(),
    Consignacion: document.getElementById('ed-consignacion').value,
    Bodega_Facturacion: document.getElementById('ed-bodega-facturacion').value,
    Bodega_Consignacion_Id: document.getElementById('ed-bodega-destino').value || null,
    Total_Orden: editWorkingLines.reduce(function(s, l) { return s + (Number(l.Valor_Total)||0); }, 0),
    Estado_2: document.getElementById('ed-estado2').value,
  };
  var _geoEd = normalizarMunicipio(hdr.Municipio, hdr.Departamento);
  hdr.Municipio = _geoEd.municipio;
  hdr.Departamento = _geoEd.departamento || normalizarDepartamento(hdr.Departamento);
  hdr.comercial_id = await _resolveComercialId(hdr.Comercial);

  var c = consecs[editIdx];
  var originalLines = getLinesFor(c);
  var originalRows = originalLines.map(function(l) { return l.__row; });
  var keepRows = editWorkingLines.filter(function(l) { return l.__row; }).map(function(l) { return l.__row; });
  var deleteRows = originalRows.filter(function(r) { return keepRows.indexOf(r) < 0; });

  // Detectar cambios que ameriten resaltar el pedido como modificado.
  var origCantMap = {};
  originalLines.forEach(function(ol) { if (ol.__row) origCantMap[ol.__row] = Number(ol.Cantidad) || 0; });
  var cantChanged = false, lineaNueva = false;
  editWorkingLines.forEach(function(l) {
    if (!l.__row) lineaNueva = true;
    else if ((Number(l.Cantidad) || 0) !== (origCantMap[l.__row] || 0)) cantChanged = true;
  });
  var tipoMod = (cantChanged && lineaNueva) ? 'ambos' : cantChanged ? 'cantidad' : lineaNueva ? 'linea_nueva' : null;

  var btn = document.getElementById('btn-saveEdit');
  btn.disabled = true;
  btn.textContent = '⏳ Guardando...';

  try {
    var result = await apiPost({
      action: 'editarPedido',
      header: Object.assign({}, hdr, { Nombre_Empresa: c.Nombre_Empresa, Consecutivo: c.Consecutivo }),
      lineas: editWorkingLines,
      deleteRows: deleteRows,
      modificacionTipo: tipoMod
    });
    if (!result.ok) throw new Error(result.error || 'Error al guardar');

    closeEdit();
    showToast('✅ Pedido actualizado en la nube');
    await loadFromAPI();
  } catch (err) {
    showToast('❌ Error: ' + err.message, '#e74c3c');
    btn.disabled = false;
    btn.textContent = '✓ Aplicar cambios';
  }
}

async function agregarProductosNuevosAlMaestro(productos, empresa) {
  if (!productosCache) return;
  var nuevos = [];
  productos.forEach(function(p) {
    if (!p.producto) return;
    if (p._normalizado) return;
    var np = _normTxt(p.producto);
    var exists = productosCache.some(function(m) { return _normTxt(m.producto) === np; });
    if (!exists) {
      var yaAgregado = nuevos.some(function(n) { return _normTxt(n.producto) === np; });
      if (!yaAgregado) nuevos.push({ producto: p.producto, presentacion: p.presentacion || '', empresa: empresa || '' });
    }
  });
  if (!nuevos.length) return;
  try {
    var res = await apiPost({ action: 'addMaestroProductos', items: nuevos });
    if (res.ok && res.added) {
      nuevos.forEach(function(n) { n._maestro = true; productosCache.push(n); });   // ya están en maestro_productos
      showToast(res.added + ' producto(s) nuevo(s) agregado(s) al maestro', '#2E86C1');
    }
  } catch(e) {}
}

// ── Upload Order from Excel ──
var uploadData = null;

function _normTxt(s) {
  if (!s && s !== 0) return '';
  return String(s).normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/\s+/g, ' ').trim();
}

function _normVolume(s) {
  s = s.replace(/\bbidon(?:\s+de)?\s+20\s*(?:litros?|lts?)\b/g, '1 bidon');
  s = s.replace(/\bgalon(?:\s+de)?\s+4\s*(?:litros?|lts?)\b/g, '1 galon');
  s = s.replace(/\b20\s*(?:litros?|lts?)\b/g, '1 bidon');
  s = s.replace(/\b4\s*(?:litros?|lts?)\b/g, '1 galon');
  return s;
}

function normalizarProductosConMaestro(productos) {
  if (!productosCache || !productosCache.length) return productos;
  var maestro = {};
  var maestroVol = {};
  productosCache.forEach(function(m) {
    var key = _normTxt(m.producto) + '|' + _normTxt(m.presentacion);
    if (!maestro[key]) maestro[key] = m;
    var vkey = _normVolume(key);
    if (!maestroVol[vkey]) maestroVol[vkey] = m;
  });
  var maestroKeys = Object.keys(maestro);
  var maestroVolKeys = Object.keys(maestroVol);

  return productos.map(function(p) {
    var np = _normTxt(p.producto);
    var nq = _normTxt(p.presentacion);
    var key = np + '|' + nq;

    if (maestro[key]) {
      var m = maestro[key];
      if (m.producto === p.producto && (m.presentacion || '') === (p.presentacion || ''))
        return p;
      var r = Object.assign({}, p, { producto: m.producto, presentacion: m.presentacion || p.presentacion, _normalizado: true, _original: p.producto });
      return r;
    }

    var vkey = _normVolume(key);
    if (maestroVol[vkey]) {
      var m = maestroVol[vkey];
      return Object.assign({}, p, { producto: m.producto, presentacion: m.presentacion || p.presentacion, _normalizado: true, _original: p.producto });
    }

    var candProd = [];
    maestroKeys.forEach(function(k) { if (k.split('|')[0] === np) candProd.push(maestro[k]); });
    if (candProd.length === 1) {
      var m = candProd[0];
      if (m.producto === p.producto) return p;
      return Object.assign({}, p, { producto: m.producto, presentacion: m.presentacion || p.presentacion, _normalizado: true, _original: p.producto });
    }

    if (!candProd.length) {
      var vnp = _normVolume(np);
      var candVolProd = [];
      maestroVolKeys.forEach(function(k) { if (k.split('|')[0] === vnp) candVolProd.push(maestroVol[k]); });
      if (candVolProd.length === 1) {
        var m = candVolProd[0];
        return Object.assign({}, p, { producto: m.producto, presentacion: m.presentacion || p.presentacion, _normalizado: true, _original: p.producto });
      }
    }

    var bestScore = 0, bestKey = null;
    var queryStr = _normVolume(np + ' ' + nq);
    maestroKeys.forEach(function(k) {
      var parts = k.split('|');
      var candStr = _normVolume(parts[0] + ' ' + parts[1]);
      var longer = Math.max(queryStr.length, candStr.length);
      if (!longer) return;
      var dp = [];
      for (var i = 0; i <= queryStr.length; i++) { dp[i] = []; for (var j = 0; j <= candStr.length; j++) dp[i][j] = 0; }
      for (var i = 1; i <= queryStr.length; i++)
        for (var j = 1; j <= candStr.length; j++)
          dp[i][j] = queryStr[i-1] === candStr[j-1] ? dp[i-1][j-1] + 1 : Math.max(dp[i-1][j], dp[i][j-1]);
      var lcs = dp[queryStr.length][candStr.length];
      var score = (2 * lcs) / (queryStr.length + candStr.length);
      if (score > bestScore) { bestScore = score; bestKey = k; }
    });
    if (bestScore >= 0.75 && bestKey) {
      var m = maestro[bestKey];
      return Object.assign({}, p, { producto: m.producto, presentacion: m.presentacion || p.presentacion, _normalizado: true, _original: p.producto });
    }

    return p;
  });
}

function handleFileUpload(input) {
  var file = input.files[0];
  if (!file) return;
  input.value = '';
  var reader = new FileReader();
  reader.onload = async function(e) {
    try {
      var data = new Uint8Array(e.target.result);
      var parsed = parseOrderExcel(data, file.name);
      uploadData = parsed;
      await showUploadPreview(parsed);
    } catch (err) {
      showToast('Error al leer el archivo: ' + err.message, '#e74c3c');
    }
  };
  reader.readAsArrayBuffer(file);
}

function parseOrderExcel(data, filename) {
  var wb = XLSX.read(data, {type: 'array', cellDates: true});
  var ws = wb.Sheets[wb.SheetNames[0]];
  var rows = XLSX.utils.sheet_to_json(ws, {header: 1, defval: null, raw: true});

  function get(r, c) {
    if (r >= rows.length) return null;
    var row = rows[r] || [];
    return c < row.length ? row[c] : null;
  }

  function str(v) { return v != null ? String(v).trim() : null; }

  function dateFmt(v) {
    if (!v) return null;
    if (v instanceof Date) return v.getFullYear() + '-' + String(v.getMonth()+1).padStart(2,'0') + '-' + String(v.getDate()).padStart(2,'0');
    return String(v);
  }

  function findRow(label, col) {
    col = col || 0;
    for (var i = 0; i < rows.length; i++) {
      var cell = get(i, col);
      if (cell != null && String(cell).trim().toUpperCase().indexOf(label) >= 0) return i;
    }
    return null;
  }

  function findSelectedOption(row, skipCol) {
    if (!row) return null;
    skipCol = skipCol || 0;
    var labeled = [];
    for (var i = 0; i < row.length; i++) {
      if (row[i] != null && i > skipCol) labeled.push({i: i, v: row[i]});
    }
    var xItems = labeled.filter(function(item) { return String(item.v).trim().toLowerCase() === 'x'; });
    if (!xItems.length) return null;
    var xp = xItems[0].i;
    var before = labeled.filter(function(item) { return String(item.v).trim().toLowerCase() !== 'x' && item.i < xp; });
    if (!before.length) return null;
    before.sort(function(a, b) { return b.i - a.i; });
    return String(before[0].v).trim();
  }

  var rEmpresa = findRow('NOMBRE DE LA EMPRESA');
  var rFecha = findRow('FECHA');
  var rCliente = findRow('CLIENTE');
  var rDirEnvio = findRow('DIRECCION DE ENVIO') || findRow('DIRECCI');
  var rMunicipio = findRow('MUNICIPIO');
  var rPlazo = findRow('PLAZO DE PAGO');
  var rPrecio = findRow('PRECIO FACTURA');

  function findLabeledValue(label) {
    for (var i = 0; i < rows.length; i++) {
      var row = rows[i] || [];
      for (var c = 0; c < row.length; c++) {
        var cell = row[c];
        if (cell == null) continue;
        var upper = String(cell).trim().toUpperCase();
        if (upper.indexOf(label) < 0) continue;
        for (var cc = c + 1; cc < row.length; cc++) {
          if (row[cc] != null && String(row[cc]).trim() !== '') return { row: i, col: cc };
        }
      }
    }
    return null;
  }

  var consecInfo = findLabeledValue('CONSECUTIVO');
  var comercialInfo = findLabeledValue('COMERCIAL');
  var nitInfo = findLabeledValue('NIT');
  var telInfo = findLabeledValue('TEL');
  var deptoInfo = findLabeledValue('DEPARTAMENTO');

  var prodHeader = null, obsRow = null, totalRow = null;
  for (var i = 0; i < rows.length; i++) {
    if (rows[i] && str(rows[i][0]) === 'PRODUCTOS') prodHeader = i;
    if (rows[i] && str(rows[i][0]) === 'OBSERVACIONES') obsRow = i;
    for (var c = 0; c < (rows[i]||[]).length; c++) {
      if (rows[i][c] != null && String(rows[i][c]).indexOf('TOTAL A PAGAR') >= 0) { totalRow = i; break; }
    }
  }

  var cantCol = 5, vuCol = 10, vtCol = 15;
  if (prodHeader !== null) {
    var hdr = rows[prodHeader] || [];
    for (var c = 0; c < hdr.length; c++) {
      var h = str(hdr[c]) || '';
      if (h.toUpperCase().indexOf('CANTIDAD') >= 0) cantCol = c;
      if (h.toUpperCase().indexOf('VALOR UNITARIO') >= 0) vuCol = c;
      if (h.toUpperCase().indexOf('VALOR TOTAL') >= 0) vtCol = c;
    }
  }

  var productos = [];
  if (prodHeader !== null) {
    var endRow = obsRow || rows.length;
    for (var r = prodHeader + 1; r < endRow; r++) {
      var nombre = get(r, 0);
      if (nombre == null) continue;
      var nombreStr = String(nombre);
      var textoTieneBonif = /bonificado/i.test(nombreStr);
      var productoLimpio = textoTieneBonif ? nombreStr.replace(/\s*bonificado\s*/gi, ' ').trim() : nombreStr;
      var vUnitario = Number(get(r, vuCol)) || 0;
      var esBonificado = textoTieneBonif || (vUnitario > 0 && vUnitario < 10);
      productos.push({
        producto: productoLimpio,
        presentacion: get(r, 1),
        cantidad: get(r, cantCol),
        valor_unitario: get(r, vuCol),
        valor_total: get(r, vtCol),
        bonificado: esBonificado ? 'Sí' : '',
      });
    }
  }

  var observaciones = null;
  if (obsRow !== null) {
    var obsParts = [];
    var obsRowData = rows[obsRow] || [];
    for (var oi = 1; oi < obsRowData.length; oi++) {
      if (obsRowData[oi] != null && String(obsRowData[oi]).trim()) obsParts.push(String(obsRowData[oi]).trim());
    }
    if (obsParts.length) observaciones = obsParts.join(' ');
  }

  return {
    nombre_empresa: rEmpresa !== null ? str(get(rEmpresa, 1)) : null,
    consecutivo: consecInfo ? get(consecInfo.row, consecInfo.col) : null,
    fecha_pedido: rFecha !== null ? dateFmt(get(rFecha, 1)) : null,
    cliente: rCliente !== null ? str(get(rCliente, 1)) : null,
    nit: nitInfo ? get(nitInfo.row, nitInfo.col) : null,
    telefono: telInfo ? get(telInfo.row, telInfo.col) : null,
    direccion_envio: rDirEnvio !== null ? str(get(rDirEnvio, 1)) : null,
    municipio: rMunicipio !== null ? str(get(rMunicipio, 1)) : null,
    departamento: deptoInfo ? str(get(deptoInfo.row, deptoInfo.col)) : null,
    comercial: comercialInfo ? str(get(comercialInfo.row, comercialInfo.col)) : null,
    plazo_pago: rPlazo !== null ? findSelectedOption(rows[rPlazo]) : null,
    precio_facturacion: rPrecio !== null ? findSelectedOption(rows[rPrecio]) : null,
    total_orden: totalRow !== null ? get(totalRow, vtCol) : null,
    observaciones: observaciones,
    productos: productos,
    archivo_fuente: filename,
  };
}

async function showUploadPreview(data) {
  if (!productosCache) {
    try { var r = await apiGet('getMaestroProductos'); if (r.ok) productosCache = r.productos || []; } catch(e) { productosCache = []; }
  }
  data.productos = normalizarProductosConMaestro(data.productos);

  document.getElementById('up-archivo').textContent = 'Archivo: ' + data.archivo_fuente;
  document.getElementById('up-empresa').textContent = data.nombre_empresa || '—';
  document.getElementById('up-consecutivo').textContent = data.consecutivo || '—';
  document.getElementById('up-fecha').textContent = data.fecha_pedido || '—';
  data.fecha_compromiso = addDiasHabiles(data.fecha_pedido, PLAZO_COMPROMISO_DIAS_HABILES);
  document.getElementById('up-compromiso').textContent = data.fecha_compromiso || '—';
  document.getElementById('up-cliente').textContent = data.cliente || '—';
  document.getElementById('up-nit').textContent = data.nit || '—';
  document.getElementById('up-comercial').textContent = data.comercial || '—';
  document.getElementById('up-municipio').textContent = data.municipio || '—';
  document.getElementById('up-departamento').textContent = data.departamento || '—';
  document.getElementById('up-plazo').textContent = data.plazo_pago || '—';
  var obsWrap = document.getElementById('up-obs-wrap');
  if (data.observaciones) {
    document.getElementById('up-observaciones').textContent = data.observaciones;
    obsWrap.style.display = 'block';
  } else {
    obsWrap.style.display = 'none';
  }
  document.getElementById('up-total').textContent = fmtMoney(data.total_orden);

  var normCount = data.productos.filter(function(p) { return p._normalizado; }).length;

  var tbody = document.getElementById('up-lines');
  if (!data.productos.length) {
    tbody.innerHTML = '<tr><td colspan="6" style="text-align:center;color:#a0aec0;padding:16px">Sin productos</td></tr>';
  } else {
    tbody.innerHTML = data.productos.map(function(p, i) {
      var normBadge = '';
      if (p._normalizado) {
        normBadge = '<span title="Original: ' + escHtml(p._original) + '" style="background:#fff3cd;color:#856404;padding:1px 6px;border-radius:8px;font-size:0.65rem;margin-left:4px;cursor:help">corregido</span>';
      }
      return '<tr>' +
        '<td style="color:#a0aec0;font-size:0.74rem">' + (i+1) + '</td>' +
        '<td style="font-weight:700">' + escHtml(p.producto||'—') + normBadge + '</td>' +
        '<td>' + escHtml(p.presentacion||'') + '</td>' +
        '<td class="money">' + escHtml(p.cantidad||0) + '</td>' +
        '<td class="money">' + fmtMoney(p.valor_unitario) + '</td>' +
        '<td class="money">' + fmtMoney(p.valor_total) + '</td>' +
        '<td style="text-align:center">' + (p.bonificado ? '<span style="background:#d5f5e3;color:#1e8449;padding:2px 8px;border-radius:10px;font-size:0.75rem;font-weight:700">Sí</span>' : '<span style="color:#718096;font-size:0.75rem">No</span>') + '</td>' +
        '</tr>';
    }).join('');
  }
  var oldBanner = document.querySelector('.norm-banner');
  if (oldBanner) oldBanner.remove();
  if (normCount > 0) {
    var banner = document.createElement('div');
    banner.className = 'norm-banner';
    banner.style.cssText = 'background:#fff3cd;color:#856404;padding:8px 12px;border-radius:6px;margin-bottom:8px;font-size:0.85rem';
    banner.innerHTML = '⚠️ ' + normCount + ' producto(s) corregido(s) segun maestro de productos. Pase el cursor sobre <span style="background:#fff3cd;border:1px solid #856404;padding:0 4px;border-radius:4px;font-size:0.65rem">corregido</span> para ver el nombre original.';
    var prodWrap = tbody.closest('.prod-wrap');
    prodWrap.parentElement.insertBefore(banner, prodWrap);
  }

  var dupWarn = document.getElementById('up-dup-warn');
  dupWarn.style.display = 'none';
  try {
    var dupResult = await apiPost({
      action: 'checkDuplicado',
      consecutivo: data.consecutivo,
      cliente: data.cliente,
      fecha_pedido: data.fecha_pedido,
      nombre_empresa: data.nombre_empresa
    });
    if (dupResult.ok && dupResult.duplicado) dupWarn.style.display = 'block';
  } catch(e) {}

  document.getElementById('btn-upload').disabled = false;
  document.getElementById('btn-upload').textContent = '📥 Cargar pedido';
  document.getElementById('upload-overlay').classList.add('show');
}

function closeUpload() {
  document.getElementById('upload-overlay').classList.remove('show');
  uploadData = null;
}

document.getElementById('upload-overlay').addEventListener('click', function(e) { if (isBackdropClick(e)) closeUpload(); });

async function confirmUpload() {
  if (!uploadData) return;
  var btn = document.getElementById('btn-upload');
  btn.disabled = true;
  btn.textContent = '⏳ Cargando...';

  try {
    var comercialIdUp = await _resolveComercialId(uploadData.comercial);
    var _geoUp = normalizarMunicipio(uploadData.municipio, uploadData.departamento);
    uploadData.municipio = _geoUp.municipio;
    uploadData.departamento = _geoUp.departamento || normalizarDepartamento(uploadData.departamento);
    var result = await apiPost({
      action: 'agregarPedido',
      nombre_empresa: uploadData.nombre_empresa,
      consecutivo: uploadData.consecutivo,
      fecha_pedido: uploadData.fecha_pedido,
      fecha_compromiso: uploadData.fecha_compromiso || addDiasHabiles(uploadData.fecha_pedido, PLAZO_COMPROMISO_DIAS_HABILES),
      cliente: uploadData.cliente,
      nit: uploadData.nit,
      telefono: uploadData.telefono,
      direccion_envio: uploadData.direccion_envio,
      municipio: uploadData.municipio,
      departamento: uploadData.departamento,
      comercial: uploadData.comercial,
      comercial_id: comercialIdUp,
      plazo_pago: uploadData.plazo_pago,
      precio_facturacion: uploadData.precio_facturacion,
      total_orden: uploadData.total_orden,
      observaciones: uploadData.observaciones,
      productos: uploadData.productos.map(function(p) {
        return { producto: p.producto, presentacion: p.presentacion, cantidad: p.cantidad,
                 valor_unitario: p.valor_unitario, valor_total: p.valor_total, bonificado: p.bonificado || '' };
      }),
      archivo_fuente: uploadData.archivo_fuente,
    });
    if (!result.ok) throw new Error(result.error || 'Error al cargar');
    await agregarProductosNuevosAlMaestro(uploadData.productos, uploadData.nombre_empresa);
    generarPedidoPDF({
      empresa: uploadData.nombre_empresa,
      consecutivo: uploadData.consecutivo,
      fecha: uploadData.fecha_pedido,
      cliente: uploadData.cliente,
      nit: uploadData.nit,
      telefono: uploadData.telefono,
      direccion: uploadData.direccion_envio,
      municipio: uploadData.municipio,
      departamento: uploadData.departamento,
      comercial: uploadData.comercial,
      plazo: uploadData.plazo_pago,
      precio: uploadData.precio_facturacion,
      bodega_facturacion: uploadData.bodega_facturacion || '',
      observaciones: uploadData.observaciones,
      total: uploadData.total_orden,
      productos: uploadData.productos,
      archivo: uploadData.archivo_fuente
    });
    closeUpload();
    showToast('Pedido cargado: ' + (result.added||0) + ' linea(s) agregadas');
    await loadFromAPI();
  } catch (err) {
    showToast('Error: ' + err.message, '#e74c3c');
    btn.disabled = false;
    btn.textContent = '📥 Cargar pedido';
  }
}

// ── Delete Order ──
var deleteIdx = null;

function openDelete(idx) {
  deleteIdx = idx;
  var c = consecs[idx];
  var lines = getLinesFor(c);
  var est = derivedStatus(lines);
  document.getElementById('del-msg').textContent = '¿Eliminar el pedido #' + (c.Consecutivo||'') + ' de ' + getSigla(c.Nombre_Empresa) + '?';
  document.getElementById('del-detail').innerHTML =
    'Cliente: <strong>' + escHtml(c.Cliente||'—') + '</strong><br>' +
    'Productos: ' + lines.length + ' línea(s) · Estado: ' + escHtml(est) + '<br>' +
    'Total: ' + fmtMoney(c.Total_Orden) + '<br><br>' +
    '<span style="color:#e74c3c;font-weight:700">Se eliminarán todas las líneas de este pedido de la base de datos.</span>';
  document.getElementById('btn-del-confirm').disabled = false;
  document.getElementById('btn-del-confirm').textContent = '🗑️ Sí, eliminar';
  document.getElementById('delete-overlay').classList.add('show');
}

function closeDelete() {
  document.getElementById('delete-overlay').classList.remove('show');
  deleteIdx = null;
}

document.getElementById('delete-overlay').addEventListener('click', function(e) { if (isBackdropClick(e)) closeDelete(); });

async function confirmDelete() {
  if (deleteIdx === null) return;
  var c = consecs[deleteIdx];
  var btn = document.getElementById('btn-del-confirm');
  btn.disabled = true;
  btn.textContent = '⏳ Eliminando...';

  try {
    var result = await apiPost({
      action: 'eliminarPedido',
      empresa: c.Nombre_Empresa,
      consecutivo: String(c.Consecutivo)
    });
    if (!result.ok) throw new Error(result.error || 'Error al eliminar');
    closeDelete();
    showToast('🗑️ Pedido eliminado: ' + (result.deleted||0) + ' línea(s) removidas');
    await loadFromAPI();
  } catch (err) {
    showToast('❌ Error: ' + err.message, '#e74c3c');
    btn.disabled = false;
    btn.textContent = '🗑️ Sí, eliminar';
  }
}

// ── Autocomplete ──
// escHtml(): definición canónica única en js/shared.js

var clientesCache = null;
var productosCache = null;
var listaPreciosCache = null;
var bodegasConsignacionCache = null;
var clienteAC = null;
var nitAC = null;
var nlProdAC = null;
var productoACs = [];
var edProdACs = [];
var _mdProdACs = [];   // buscador del nombre del producto en el detalle (solo rol comercial)
var geoACs = { nv: null, md: null, ed: null };

function _extraerPresentacion(nombre) {
  if (!nombre) return '';
  var s = String(nombre).trim();
  var patterns = [
    /\b(bid[oó]n\s+\d+\s*(?:litros?|lts?|l))\b/i,
    /\b(caneca\s+\d+\s*(?:litros?|lts?|l))\b/i,
    /\b(garrafa\s+\d+\s*(?:litros?|lts?|l))\b/i,
    /\b(tambor\s+\d+\s*(?:litros?|lts?|l|galones?))\b/i,
    /\b(frasco\s+\d+\s*(?:ml|cc|litros?|lts?|l|g|gr|oz))\b/i,
    /\b(bolsa\s+\d+\s*(?:kg|g|gr|lb|litros?|lts?|l|ml))\b/i,
    /\b(saco\s+\d+\s*(?:kg|lb))\b/i,
    /\b(bulto\s+\d+\s*(?:kg|lb))\b/i,
    /\b(caja\s+\d+\s*(?:unidades|uds?|kg|g|gr|litros?|lts?|l))\b/i,
    /\b(sobre\s+\d+\s*(?:g|gr|ml|cc))\b/i,
    /\b(\d+\s*(?:x\s*\d+\s*)?galones?)\b/i,
    /\b(\d+\s*(?:x\s*\d+\s*)?litros?)\b/i,
    /\b(\d+\s*(?:x\s*\d+\s*)?lts?)\b/i,
    /\b(\d+\s*l)\b(?![\wáéíóú])/i,
    /\b(\d+\s*ml)\b/i,
    /\b(\d+\s*cc)\b/i,
    /\b(\d+\s*(?:x\s*\d+\s*)?kg)\b/i,
    /\b(\d+\s*g(?:r(?:amos?)?)?)\b(?!\s*al)/i,
    /\b(\d+\s*lb)\b/i,
    /\b(\d+\s*oz)\b/i,
    /\b(gal[oó]n)\b/i,
    /\b(litro)\b/i,
  ];
  for (var pi = 0; pi < patterns.length; pi++) {
    var m = s.match(patterns[pi]);
    if (m) return m[1].trim();
  }
  return '';
}

function _autoFillPresentacion(productoNombre, empresa) {
  if (!productoNombre) return '';
  var prodNorm = productoNombre.toLowerCase().trim();
  if (productosCache) {
    var filtrados = empresa
      ? productosCache.filter(function(p) { return !p.empresa || p.empresa === empresa; })
      : productosCache;
    for (var i = 0; i < filtrados.length; i++) {
      if ((filtrados[i].producto || '').toLowerCase().trim() === prodNorm) {
        if (filtrados[i].presentacion) return filtrados[i].presentacion;
        break;
      }
    }
  }
  return _extraerPresentacion(productoNombre);
}

function destroyGeoAC(key) {
  if (geoACs[key]) {
    if (geoACs[key].deptAC) geoACs[key].deptAC.destroy();
    if (geoACs[key].muniAC) geoACs[key].muniAC.destroy();
    geoACs[key] = null;
  }
}

async function loadAutocompleteData() {
  var promises = [];
  if (!clientesCache) promises.push(apiGet('getClientesUnicos').then(function(r) { if (r.ok) clientesCache = r.clientes || []; }).catch(function() { clientesCache = []; }));
  if (!productosCache) promises.push(apiGet('getMaestroProductos').then(function(r) { if (r.ok) productosCache = r.productos || []; }).catch(function() { productosCache = []; }));
  if (!listaPreciosCache) promises.push(apiGet('getListaPrecios').then(function(r) { if (r.ok) listaPreciosCache = r.precios || []; }).catch(function() { listaPreciosCache = []; }));
  if (promises.length) await Promise.all(promises);
  _mergePreciosEmbedded();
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
    if (val.length < (opts.minChars || 2)) { dd.style.display = 'none'; return; }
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

  input._acOnSelect = opts.onSelect;   // lo usa «➕ Incluir en el maestro» (_prodIncluir)
  function pick(i) {
    var it = items[i];
    if (!it) return;
    dd.style.display = 'none'; selIdx = -1;
    // Producto con existencia que no está en el maestro (solo rol comercial): pregunta si se incluye.
    if (it._fuera) { _prodIncluir(input, it._fuera, opts.onSelect); return; }
    opts.onSelect(it);
    if (_esCampoProd(input)) _prodMaestroRevisar(input, true);   // quita el rojo al elegir de la lista
  }

  function hl() {
    [].slice.call(dd.children).forEach(function(el, j) { el.className = 'ac-item' + (j === selIdx ? ' active' : ''); });
    if (selIdx >= 0 && dd.children[selIdx]) dd.children[selIdx].scrollIntoView({ block: 'nearest' });
  }

  input.addEventListener('input', show);
  input.addEventListener('focus', function() { if (input.value.trim().length >= (opts.minChars || 2)) show(); });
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

function destroyProductoACs() { productoACs.forEach(function(ac) { ac.destroy(); }); productoACs = []; }

function _normStr(s) { return (s || '').trim().toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/\s+/g, ' '); }

function _lookupPrecio(empresa, tipoPrecio, productoNombre) {
  if (!listaPreciosCache || !empresa || !tipoPrecio || !productoNombre) return null;
  var empNorm = _normStr(empresa);
  var tipoNorm = _normStr(tipoPrecio);
  var prodNorm = _normStr(productoNombre);
  for (var i = 0; i < listaPreciosCache.length; i++) {
    var lp = listaPreciosCache[i];
    if (_normStr(lp.Empresa) === empNorm &&
        _normStr(lp.Tipo_Precio) === tipoNorm &&
        _normStr(lp.Producto) === prodNorm) {
      return Number(lp.Precio) || 0;
    }
  }
  return null;
}

function _reapplyPreciosNuevo() {
  syncNuevoFromDOM();
  // Cambiar lista, empresa o cliente es un pedido explícito de re-precio: suelta la
  // marca de «precio de la cotización» (ver js/cotizaciones.js).
  nuevoProductos.forEach(function(p) { p.precio_fijo = false; });
  var prodInputs = document.querySelectorAll('.nv-prod');
  for (var j = 0; j < prodInputs.length; j++) {
    if (prodInputs[j].value.trim()) _applyPrecioToLine(j);
  }
}

function _applyPrecioToLine(lineIdx) {
  var empresa = document.getElementById('nv-empresa').value;
  var tipoPrecio = document.getElementById('nv-precio').value.trim();
  var prodInputs = document.querySelectorAll('.nv-prod');
  var vuniInputs = document.querySelectorAll('.nv-vuni');
  var bonifInputs = document.querySelectorAll('.nv-bonif');
  if (!prodInputs[lineIdx] || !vuniInputs[lineIdx]) return;
  var esBonif = bonifInputs[lineIdx] && bonifInputs[lineIdx].checked;
  if (esBonif) {
    vuniInputs[lineIdx].value = 1;
    syncNuevoFromDOM();
    updateNuevoLine(lineIdx);
    return;
  }
  var producto = prodInputs[lineIdx].value.trim();
  var precio = _lookupPrecio(empresa, tipoPrecio, producto);
  if (precio !== null) {
    vuniInputs[lineIdx].value = precio;
    syncNuevoFromDOM();
    updateNuevoLine(lineIdx);
  }
}

function setupProductoAutocomplete() {
  destroyProductoACs();
  if (!productosCache) return;
  [].slice.call(document.querySelectorAll('.nv-prod')).forEach(function(input, i) {
    productoACs.push(initAutocomplete(input, {
      items: function() { return _prodItemsAC(document.getElementById('nv-empresa').value); },
      display: _prodDisplayAC,
      match: function(p, val) {
        return ((p.producto||'') + ' ' + (p.presentacion||'')).toLowerCase().indexOf(val) >= 0;
      },
      onSelect: function(p) {
        input.value = p.producto || '';
        var presInputs = document.querySelectorAll('.nv-pres');
        if (presInputs[i]) presInputs[i].value = p.presentacion || '';
        syncNuevoFromDOM();
        // Eligió otro producto: el precio ya no es el negociado en la cotización.
        if (nuevoProductos[i]) nuevoProductos[i].precio_fijo = false;
        _applyPrecioToLine(i);
      }
    }));
    input.addEventListener('blur', function() {
      var idx = [].slice.call(document.querySelectorAll('.nv-prod')).indexOf(input);
      if (idx >= 0 && input.value.trim()) {
        var presInput = document.querySelectorAll('.nv-pres')[idx];
        if (presInput && !presInput.value.trim()) {
          var emp = document.getElementById('nv-empresa').value;
          var pres = _autoFillPresentacion(input.value.trim(), emp);
          if (pres) presInput.value = pres;
          syncNuevoFromDOM();
        }
        // Línea precargada desde una cotización (js/cotizaciones.js): conserva el precio
        // cotizado aunque la persona solo pase por el campo (cambiar lista, empresa o
        // cliente sí lo reaplica: ver _reapplyPreciosNuevo).
        if (!(nuevoProductos[idx] && nuevoProductos[idx].precio_fijo)) _applyPrecioToLine(idx);
      }
    });
  });
}

// Aviso temprano cuando el cliente seleccionado no está 'Activo'.
// El bloqueo efectivo lo aplica el backend (apiPost 'agregarPedido').
function _avisarEstadoCliente(c) {
  var est = ((c && c.estado) || 'Activo').trim();
  if (est === 'Inactivo' || est === 'Bloqueado por cartera' || est === 'Suspendido') {
    var obs = (c && c.observaciones_cartera) ? String(c.observaciones_cartera).trim() : '';
    var msg = '⚠️ Cliente en estado "' + est + '": no se podrá registrar el pedido. Consulta con Cartera.';
    if (obs && (est === 'Bloqueado por cartera' || est === 'Suspendido')) msg += ' Motivo: "' + obs + '".';
    showToast(msg, '#e74c3c');
  }
}

// ── New Order Manual Entry ──
function getLastOrderForClient(clienteName) {
  if (!clienteName || !pedidos.length) return null;
  var normClient = clienteName.toLowerCase().trim();
  var clientOrders = pedidos.filter(function(p) {
    return (p.Cliente || '').toLowerCase().trim() === normClient;
  });
  if (!clientOrders.length) return null;
  clientOrders.sort(function(a, b) {
    return +new Date(b.Fecha_Pedido || 0) - +new Date(a.Fecha_Pedido || 0);
  });
  return clientOrders[0];
}

var _sucursalMap = {};
function _populateSucursalDL(clienteName) {
  var seen = {};
  var opts = [];
  _sucursalMap = {};
  if (!clienteName) return;
  var normCli = clienteName.toLowerCase().trim();
  var munCount = {};
  var addEntry = function(mun, dir, suc, dep) {
    mun = (mun || '').trim();
    if (!mun) return;
    var mk = mun.toLowerCase();
    if (!munCount[mk]) munCount[mk] = [];
    dir = (dir || '').trim();
    suc = (suc || '').trim();
    var exists = munCount[mk].some(function(e) { return e.dir === dir; });
    if (!exists) munCount[mk].push({ dir: dir, suc: suc, mun: mun, dep: (dep || '').trim() });
  };
  if (clientesCache) {
    clientesCache.forEach(function(c) {
      if ((c.cliente || '').toLowerCase().trim() !== normCli) return;
      addEntry(c.municipio, c.direccion_envio || c.direccion, '', c.departamento);
    });
  }
  pedidos.forEach(function(p) {
    if ((p.Cliente || '').toLowerCase().trim() !== normCli) return;
    addEntry(p.Municipio, p.Direccion_Envio, p.Sucursal, p.Departamento);
  });
  Object.keys(munCount).forEach(function(mk) {
    var entries = munCount[mk];
    var needDisambig = entries.length > 1;
    entries.forEach(function(e) {
      var label = e.suc || (needDisambig && e.dir ? e.mun + ' – ' + e.dir : e.mun);
      var key = label.toLowerCase();
      if (seen[key]) return;
      seen[key] = true;
      opts.push(label);
      _sucursalMap[key] = {
        direccion: e.dir,
        municipio: e.mun,
        departamento: e.dep
      };
    });
  });
  var dl = document.getElementById('dl-sucursal');
  if (dl) dl.innerHTML = opts.map(function(o) {
    return '<option value="' + escHtml(o) + '">';
  }).join('');
}

function _onSucursalChange(prefix) {
  var val = document.getElementById(prefix + '-sucursal').value.trim().toLowerCase();
  var match = _sucursalMap[val];
  if (!match) return;
  var dirEl = document.getElementById(prefix + '-direccion');
  if (dirEl) dirEl.value = match.direccion;
  var munEl = document.getElementById(prefix + '-municipio');
  if (munEl) munEl.value = match.municipio;
  var depEl = document.getElementById(prefix + '-departamento');
  if (depEl) depEl.value = match.departamento;
}

var nuevoProductos = [];

function populateNuevoDataLists() {
  var plazos = {};
  pedidos.forEach(function(p) {
    var pl = (p.Plazo_Pago || '').trim();
    if (pl) plazos[pl] = true;
  });
  document.getElementById('dl-plazo').innerHTML = Object.keys(plazos).sort().map(function(v) {
    return '<option value="' + escHtml(v) + '">';
  }).join('');
}

function populateComercialSelect(empresa) {
  var dl = document.getElementById('dl-comercial');
  var seen = {};
  var list = [];
  pedidos.forEach(function(p) {
    if (empresa && (p.Nombre_Empresa || '') !== empresa) return;
    var c = (p.Comercial || '').trim();
    if (c && !seen[c.toLowerCase()]) { seen[c.toLowerCase()] = true; list.push(c); }
  });
  list.sort(function(a, b) { return a.localeCompare(b, 'es'); });
  dl.innerHTML = list.map(function(c) { return '<option value="' + escHtml(c) + '">'; }).join('');
}

function nextConsecutivoPorComercial(comercial) {
  if (!comercial) return '';
  var cLow = comercial.trim().toLowerCase();
  var max = 0;
  pedidos.forEach(function(p) {
    if ((p.Comercial || '').trim().toLowerCase() === cLow) {
      var n = Number(p.Consecutivo) || 0;
      if (n > max) max = n;
    }
  });
  return max + 1;
}

function actualizarConsecutivoNuevo() {
  var chkHistPedCons = document.getElementById('nv-chk-historico');
  if (chkHistPedCons && chkHistPedCons.checked) return; // carga histórica: consecutivo manual
  var comercial = document.getElementById('nv-comercial').value.trim();
  document.getElementById('nv-consecutivo').value = comercial ? nextConsecutivoPorComercial(comercial) : '';
}

// Carga histórica (solo admin): registro anterior al 2026-07-01 que no debe
// afectar existencias/Kardex (se excluye vía columna Historico). El pedido
// ya fue entregado, así que la entrega se captura en el mismo alta en vez
// de pasar por el flujo normal de "registrar entrega".
function toggleCargaHistoricaPed(on) {
  var wrap = document.getElementById('nv-hist-wrap');
  if (wrap) wrap.style.display = on ? '' : 'none';
  var consecEl = document.getElementById('nv-consecutivo');
  if (consecEl) {
    consecEl.readOnly = !on;
    consecEl.style.background = on ? '' : '#f0f0f0';
    consecEl.placeholder = on ? 'N° pedido original' : 'Automático al seleccionar comercial';
  }
  var fechaEl = document.getElementById('nv-fecha');
  if (fechaEl) fechaEl.min = on ? '' : today();
  var compEl = document.getElementById('nv-compromiso');
  if (compEl) compEl.min = on ? '' : fechaEl.value;
  if (on) {
    var fEntEl = document.getElementById('nv-hist-fecha-entrega');
    if (fEntEl && !fEntEl.value) fEntEl.value = fechaEl.value || today();
  }
}

function _normBodegaFacturacion(v) {
  if (v === 'Productos Buenos' || v === 'Bodega principal') return 'Bodega Principal';
  return v;
}

function _toggleBodegaField(prefix, empresa) {
  var wrap = document.getElementById(prefix + '-bodega-wrap');
  if (!wrap) return;
  wrap.style.display = (getSigla(empresa) === 'PARCELAR') ? '' : 'none';
  var sel = document.getElementById(prefix + '-bodega-facturacion');
  if (!sel) return;
  if (wrap.style.display === 'none') {
    sel.value = '';
  } else if (!sel.value) {
    sel.value = 'Bodega Principal';
  }
}

// ── Traslados a bodega en consignación ──
// Reutilizan el modal de Nuevo Pedido: Consignacion queda fija en 'Sí',
// el campo Cliente se reemplaza por un selector del catálogo
// BodegasConsignacion (por empresa) y se ocultan los campos de
// facturación porque no hay un tercero a quien facturar. El nombre de
// la bodega elegida se copia igual a Cliente/Sucursal para que
// js/bodegas-consignacion.js siga detectándolo sin cambios.
var _nvEsTraslado = false;

// Cotizaciones (js/cotizaciones.js): el mismo modal en «modo cotización»
// (_nvEsCotizacion), editando una cotización ya guardada (_nvCotizacionId) o
// precargado desde una cotización ACEPTADA para convertirla en pedido
// (_nvCotizacionOrigen = { id, numero }). openNuevoPedido y closeNuevo las apagan.
var _nvEsCotizacion = false;
var _nvCotizacionId = null;
var _nvCotizacionOrigen = null;

// El catálogo cambia (se agregan bodegas desde otra sesión), así que
// populateBodegaDestinoSelect lo pide de nuevo cada vez (forzar). Si la
// consulta falla se conserva la última lista buena en vez de vaciarla.
async function _loadBodegasConsignacionCache(forzar) {
  if (bodegasConsignacionCache && !forzar) return bodegasConsignacionCache;
  var res = await apiGet('getBodegasConsignacion');
  if (res.ok) bodegasConsignacionCache = res.bodegas || [];
  return bodegasConsignacionCache || [];
}

function _toggleTrasladoFields(prefix, esTraslado) {
  ['nit', 'plazo', 'precio', 'facturar-a', 'nit-adicional', 'consignacion'].forEach(function(suf) {
    var wrap = document.getElementById(prefix + '-' + suf + '-wrap');
    if (wrap) wrap.style.display = esTraslado ? 'none' : '';
  });
  var clienteWrap = document.getElementById(prefix + '-cliente-wrap');
  var bodegaWrap = document.getElementById(prefix + '-bodega-destino-wrap');
  if (clienteWrap) clienteWrap.style.display = esTraslado ? 'none' : '';
  if (bodegaWrap) bodegaWrap.style.display = esTraslado ? '' : 'none';
}

async function populateBodegaDestinoSelect(prefix, empresa, selectedId) {
  var sel = document.getElementById(prefix + '-bodega-destino');
  if (!sel) return;
  // Si llega otra llamada mientras esta espera la red (ej. cambio de empresa),
  // solo la última pinta el selector.
  var tok = sel._bdTok = (sel._bdTok || 0) + 1;
  var bodegas = await _loadBodegasConsignacionCache(true);
  if (sel._bdTok !== tok) return;
  var opciones = bodegas.filter(function(b) {
    return b.Activo !== false && (b.Nombre_Empresa || '') === (empresa || '');
  });
  sel.innerHTML = '<option value="">— Seleccionar —</option>' + opciones.map(function(b) {
    return '<option value="' + b.id + '">' + escHtml(b.Nombre) + '</option>';
  }).join('');
  sel.value = selectedId ? String(selectedId) : '';
}

function _aplicarBodegaDestino(prefix) {
  var sel = document.getElementById(prefix + '-bodega-destino');
  if (!sel) return;
  var bodega = (bodegasConsignacionCache || []).find(function(b) { return String(b.id) === String(sel.value); });
  if (!bodega) return;
  var set = function(suf, val) {
    var el = document.getElementById(prefix + '-' + suf);
    if (el) el.value = val || '';
  };
  set('cliente', bodega.Nombre);
  set('sucursal', bodega.Nombre);
  set('municipio', bodega.Municipio);
  set('departamento', bodega.Departamento);
  set('direccion', bodega.Direccion);
}

async function openNuevoTraslado() {
  await openNuevoPedido();
  _nvEsTraslado = true;
  document.getElementById('nv-titulo').textContent = '🚚 Nuevo Traslado a Bodega';
  document.getElementById('nv-subtitulo').textContent = 'Registra el envío de mercancía a una bodega propia en consignación (no se factura a un tercero)';
  document.getElementById('btn-guardar-nuevo').textContent = '🚚 Guardar traslado';
  document.getElementById('nv-consignacion').value = 'Sí';
  _toggleTrasladoFields('nv', true);
  _toggleNvProductos();
  await populateBodegaDestinoSelect('nv', document.getElementById('nv-empresa').value, '');
}

async function openNuevoPedido() {
  document.getElementById('nv-empresa').value = '';
  document.getElementById('nv-consecutivo').value = '';
  var nvFecha = document.getElementById('nv-fecha');
  nvFecha.value = today();
  nvFecha.min = today();
  if (!AUTH.isAdmin()) {
    nvFecha.readOnly = true;
    nvFecha.style.background = '#f0f0f0';
  } else {
    nvFecha.readOnly = false;
    nvFecha.style.background = '';
  }
  // Fecha de compromiso: default = Fecha_Pedido + N días hábiles; editable.
  var nvComp = document.getElementById('nv-compromiso');
  nvComp.value = addDiasHabiles(nvFecha.value, PLAZO_COMPROMISO_DIAS_HABILES);
  nvComp.min = nvFecha.value;
  _nvCompromisoTocado = false;
  nvComp.oninput = function() { _nvCompromisoTocado = true; };
  nvFecha.oninput = function() {
    nvComp.min = nvFecha.value;
    if (!_nvCompromisoTocado) nvComp.value = addDiasHabiles(nvFecha.value, PLAZO_COMPROMISO_DIAS_HABILES);
  };
  document.getElementById('nv-cliente').value = '';
  document.getElementById('nv-nit').value = '';
  document.getElementById('nv-sucursal').value = '';
  document.getElementById('nv-comercial').value = '';
  document.getElementById('nv-telefono').value = '';
  document.getElementById('nv-direccion').value = '';
  document.getElementById('nv-municipio').value = '';
  document.getElementById('nv-departamento').value = '';
  document.getElementById('nv-plazo').value = '';
  document.getElementById('nv-precio').value = '';
  document.getElementById('nv-facturar-a').value = '';
  document.getElementById('nv-facturar-a').removeAttribute('data-edited');
  document.getElementById('nv-nit-adicional').value = '';
  document.getElementById('nv-consignacion').value = 'No';
  document.getElementById('nv-bodega-facturacion').value = '';
  document.getElementById('nv-bodega-facturacion').removeAttribute('data-edited');
  _toggleBodegaField('nv', '');
  document.getElementById('nv-observaciones').value = '';
  document.getElementById('nv-cupo-info').style.display = 'none';
  document.getElementById('nv-dup-warn').style.display = 'none';
  var _chkHistPed = document.getElementById('nv-chk-historico');
  if (_chkHistPed) _chkHistPed.checked = false;
  var _histWrapPed = document.getElementById('nv-hist-wrap');
  if (_histWrapPed) _histWrapPed.style.display = 'none';
  var _histEntPed = document.getElementById('nv-hist-entregado');
  if (_histEntPed) _histEntPed.checked = true;
  var _histFechaEntPed = document.getElementById('nv-hist-fecha-entrega');
  if (_histFechaEntPed) _histFechaEntPed.value = '';
  var _histRemPed = document.getElementById('nv-hist-remision');
  if (_histRemPed) _histRemPed.value = '';
  document.getElementById('btn-guardar-nuevo').disabled = false;
  document.getElementById('btn-guardar-nuevo').textContent = '✏️ Guardar pedido';
  _nvEsTraslado = false;
  _nvEsCotizacion = false; _nvCotizacionId = null; _nvCotizacionOrigen = null;
  if (typeof cotAplicarModo === 'function') cotAplicarModo(false);
  document.getElementById('nv-titulo').textContent = '✏️ Nuevo Pedido Manual';
  document.getElementById('nv-subtitulo').textContent = 'Ingresa los datos del pedido directamente';
  document.getElementById('nv-bodega-destino').innerHTML = '<option value="">— Seleccionar —</option>';
  _toggleTrasladoFields('nv', false);
  nuevoProductos = [{ producto:'', presentacion:'', cantidad:0, valor_unitario:0, valor_total:0, bonificado:'' }];
  populateComercialSelect('');
  var nvEmpSel = document.getElementById('nv-empresa');
  nvEmpSel.onchange = function() {
    document.getElementById('nv-comercial').value = '';
    populateComercialSelect(nvEmpSel.value);
    actualizarConsecutivoNuevo();
    _toggleBodegaField('nv', nvEmpSel.value);
    document.getElementById('nv-bodega-facturacion').removeAttribute('data-edited');
    _reapplyPreciosNuevo();
    if (_nvEsTraslado) populateBodegaDestinoSelect('nv', nvEmpSel.value, '');
  };
  document.getElementById('nv-bodega-facturacion').onchange = function() {
    this.setAttribute('data-edited', '1');
  };
  document.getElementById('nv-bodega-destino').onchange = function() {
    _aplicarBodegaDestino('nv');
  };
  var nvPrecioEl = document.getElementById('nv-precio');
  nvPrecioEl.oninput = function() { _reapplyPreciosNuevo(); _toggleNvProductos(); };
  nvPrecioEl.onchange = function() { _reapplyPreciosNuevo(); _toggleNvProductos(); };
  document.getElementById('nv-comercial').oninput = actualizarConsecutivoNuevo;
  document.getElementById('nv-cliente').addEventListener('input', function() {
    var fa = document.getElementById('nv-facturar-a');
    if (!fa.dataset.edited) fa.value = this.value;
  });
  document.getElementById('nv-facturar-a').addEventListener('input', function() {
    this.dataset.edited = '1';
  });
  populateNuevoDataLists();
  renderNuevoLines();
  // Rol 'comercial': fija el campo Comercial al código por empresa y lo bloquea.
  if (AUTH.isComercial && AUTH.isComercial()) {
    var _setComercialPorEmpresa = function() {
      var emp = document.getElementById('nv-empresa').value;
      var nvC = document.getElementById('nv-comercial');
      if (!nvC) return;
      var sigla = (typeof getSigla === 'function') ? getSigla(emp) : emp;
      var code = AUTH.getComercialCodigo(sigla) || AUTH.getComercialCodigo(emp);
      var prof = AUTH.getProfile();
      var val = code || (prof && prof.nombre) || '';
      nvC.value = val;
      nvC.readOnly = true;
      nvC.style.background = '#f1f5f9';
      nvC.title = code
        ? 'Código de comercial para esta empresa: ' + code
        : 'No tienes código de comercial para esta empresa — pedí al admin que lo asigne';
    };
    var _nvEmpEl = document.getElementById('nv-empresa');
    if (_nvEmpEl) {
      var _prevOnChange = _nvEmpEl.onchange;
      _nvEmpEl.onchange = function() {
        if (_prevOnChange) _prevOnChange.call(this);
        _setComercialPorEmpresa();
        actualizarConsecutivoNuevo();
      };
    }
    _setComercialPorEmpresa();
  }
  document.getElementById('nuevo-overlay').classList.add('show');

  await loadAutocompleteData();
  if (clienteAC) { clienteAC.destroy(); clienteAC = null; }
  clienteAC = initAutocomplete(document.getElementById('nv-cliente'), {
    items: function() {
      var emp = document.getElementById('nv-empresa').value;
      var cls = clientesCache || [];
      if (emp) {
        var exact = cls.filter(function(c) { return c.empresa === emp; });
        cls = exact.length ? exact : cls;
      }
      var seen = {};
      return cls.filter(function(c) {
        var key = (c.cliente || '').toLowerCase() + '|' + (c.nit || '').toLowerCase();
        if (seen[key]) return false;
        seen[key] = true;
        return true;
      });
    },
    display: function(c) {
      var sigla = c.empresa ? getSigla(c.empresa) : '';
      var badge = sigla ? '<span class="ac-badge sigla-badge ' + getSiglaClass(c.empresa) + '">' + escHtml(sigla) + '</span> ' : '';
      return badge + '<strong>' + escHtml(c.cliente) + '</strong>' +
             (c.nit ? '<div class="ac-sub">' + escHtml(c.tipo_identificacion || 'NIT') + ': ' + escHtml(c.nit) + '</div>' : '') +
             (c.municipio ? '<div class="ac-sub">' + escHtml(c.municipio) + '</div>' : '');
    },
    match: function(c, val) {
      return ((c.cliente||'') + ' ' + (c.nit||'') + ' ' + (c.municipio||'') + ' ' + (c.telefono||'')).toLowerCase().indexOf(val) >= 0;
    },
    onSelect: function(c) {
      _avisarEstadoCliente(c);
      document.getElementById('nv-cliente').value = c.cliente || '';
      document.getElementById('nv-facturar-a').value = c.cliente || '';
      if (c.nit) document.getElementById('nv-nit').value = c.nit;
      if (c.telefono) document.getElementById('nv-telefono').value = c.telefono;
      if (c.plazo_pago) document.getElementById('nv-plazo').value = c.plazo_pago;
      if (c.lista_precio) document.getElementById('nv-precio').value = c.lista_precio;
      var cupoEl = document.getElementById('nv-cupo-info');
      if (c.cupo_credito && c.cupo_credito !== 'NA') {
        document.getElementById('nv-cupo-text').textContent = 'Cupo Crédito: ' + fmtMoney(Number(c.cupo_credito) || 0);
        cupoEl.style.display = 'block';
      } else if (c.cupo_credito === 'NA') {
        document.getElementById('nv-cupo-text').textContent = 'Cupo Crédito: No aplica';
        cupoEl.style.display = 'block';
      } else {
        cupoEl.style.display = 'none';
      }
      _populateSucursalDL(c.cliente);
      var multiDir = Object.keys(_sucursalMap).length > 1;
      document.getElementById('nv-sucursal').value = '';
      if (!multiDir) {
        if (c.direccion_envio) {
          document.getElementById('nv-direccion').value = c.direccion_envio;
        } else if (c.direccion) {
          document.getElementById('nv-direccion').value = c.direccion;
        }
        if (c.municipio) document.getElementById('nv-municipio').value = c.municipio;
        if (c.departamento) document.getElementById('nv-departamento').value = c.departamento;
      }
      var lastOrder = getLastOrderForClient(c.cliente);
      if (lastOrder) {
        if (!multiDir) {
          if (!c.direccion_envio && lastOrder.Direccion_Envio) document.getElementById('nv-direccion').value = lastOrder.Direccion_Envio;
          if (!c.municipio && lastOrder.Municipio) document.getElementById('nv-municipio').value = lastOrder.Municipio;
          if (!c.departamento && lastOrder.Departamento) document.getElementById('nv-departamento').value = lastOrder.Departamento;
          if (lastOrder.Sucursal) document.getElementById('nv-sucursal').value = lastOrder.Sucursal;
        }
        if (lastOrder.Facturar_A) document.getElementById('nv-facturar-a').value = lastOrder.Facturar_A;
        if (lastOrder.NIT_Adicional) document.getElementById('nv-nit-adicional').value = lastOrder.NIT_Adicional;
        if (lastOrder.Consignacion) document.getElementById('nv-consignacion').value = lastOrder.Consignacion;
        var _bfEl = document.getElementById('nv-bodega-facturacion');
        if (lastOrder.Bodega_Facturacion && !_bfEl.dataset.edited) _bfEl.value = lastOrder.Bodega_Facturacion;
        if (lastOrder.Comercial && !document.getElementById('nv-comercial').value) {
          document.getElementById('nv-comercial').value = lastOrder.Comercial;
          actualizarConsecutivoNuevo();
        }
      }
      var emp = document.getElementById('nv-empresa').value;
      _toggleBodegaField('nv', emp);
      _reapplyPreciosNuevo(); _toggleNvProductos();
    }
  });
  if (nitAC) { nitAC.destroy(); nitAC = null; }
  nitAC = initAutocomplete(document.getElementById('nv-nit'), {
    minChars: 3,
    items: function() {
      var emp = document.getElementById('nv-empresa').value;
      var cls = (clientesCache || []).filter(function(c) { return c.nit; });
      if (emp) {
        var exact = cls.filter(function(c) { return c.empresa === emp; });
        if (exact.length) cls = exact;
      }
      var seen = {};
      return cls.filter(function(c) {
        var key = (c.cliente || '').toLowerCase() + '|' + (c.nit || '').toLowerCase();
        if (seen[key]) return false;
        seen[key] = true;
        return true;
      });
    },
    display: function(c) {
      var sigla = c.empresa ? getSigla(c.empresa) : '';
      var badge = sigla ? '<span class="ac-badge sigla-badge ' + getSiglaClass(c.empresa) + '">' + escHtml(sigla) + '</span> ' : '';
      var tipoTag = c.tipo_identificacion ? '<span style="color:#718096;font-size:0.72rem">' + escHtml(c.tipo_identificacion) + '</span> ' : '';
      return badge + tipoTag + '<strong>' + escHtml(c.nit) + '</strong>' +
             '<div class="ac-sub">' + escHtml(c.cliente) + '</div>' +
             (c.municipio ? '<div class="ac-sub">' + escHtml(c.municipio) + '</div>' : '');
    },
    match: function(c, val) {
      var nitClean = (c.nit || '').replace(/[-.\s]/g, '').toLowerCase();
      var valClean = val.replace(/[-.\s]/g, '').toLowerCase().replace(/^(nit|cc|ce|ti|pa)\s*/i, '');
      return nitClean.indexOf(valClean) >= 0;
    },
    onSelect: function(c) {
      _avisarEstadoCliente(c);
      document.getElementById('nv-nit').value = c.nit || '';
      document.getElementById('nv-cliente').value = c.cliente || '';
      var fa = document.getElementById('nv-facturar-a');
      if (!fa.dataset.edited) fa.value = c.cliente || '';
      if (c.telefono) document.getElementById('nv-telefono').value = c.telefono;
      if (c.plazo_pago) document.getElementById('nv-plazo').value = c.plazo_pago;
      if (c.lista_precio) document.getElementById('nv-precio').value = c.lista_precio;
      if (c.cupo_credito && c.cupo_credito !== 'NA') {
        document.getElementById('nv-cupo-text').textContent = 'Cupo Crédito: ' + fmtMoney(Number(c.cupo_credito) || 0);
        document.getElementById('nv-cupo-info').style.display = 'block';
      } else {
        document.getElementById('nv-cupo-info').style.display = 'none';
      }
      _populateSucursalDL(c.cliente);
      var multiDir = Object.keys(_sucursalMap).length > 1;
      document.getElementById('nv-sucursal').value = '';
      if (!multiDir) {
        if (c.direccion_envio) {
          document.getElementById('nv-direccion').value = c.direccion_envio;
        } else if (c.direccion) {
          document.getElementById('nv-direccion').value = c.direccion;
        }
        if (c.municipio) document.getElementById('nv-municipio').value = c.municipio;
        if (c.departamento) document.getElementById('nv-departamento').value = c.departamento;
      }
      var lastOrder = getLastOrderForClient(c.cliente);
      if (lastOrder) {
        if (!multiDir) {
          if (!c.direccion_envio && lastOrder.Direccion_Envio) document.getElementById('nv-direccion').value = lastOrder.Direccion_Envio;
          if (!c.municipio && lastOrder.Municipio) document.getElementById('nv-municipio').value = lastOrder.Municipio;
          if (!c.departamento && lastOrder.Departamento) document.getElementById('nv-departamento').value = lastOrder.Departamento;
          if (lastOrder.Sucursal) document.getElementById('nv-sucursal').value = lastOrder.Sucursal;
        }
        if (lastOrder.Facturar_A) document.getElementById('nv-facturar-a').value = lastOrder.Facturar_A;
        if (lastOrder.NIT_Adicional) document.getElementById('nv-nit-adicional').value = lastOrder.NIT_Adicional;
        if (lastOrder.Consignacion) document.getElementById('nv-consignacion').value = lastOrder.Consignacion;
        var _bfEl2 = document.getElementById('nv-bodega-facturacion');
        if (lastOrder.Bodega_Facturacion && !_bfEl2.dataset.edited) _bfEl2.value = lastOrder.Bodega_Facturacion;
        if (lastOrder.Comercial && !document.getElementById('nv-comercial').value) {
          document.getElementById('nv-comercial').value = lastOrder.Comercial;
          actualizarConsecutivoNuevo();
        }
      }
      var emp = document.getElementById('nv-empresa').value;
      _toggleBodegaField('nv', emp);
      _reapplyPreciosNuevo(); _toggleNvProductos();
    }
  });
  setupProductoAutocomplete();
  destroyGeoAC('nv');
  geoACs.nv = setupGeoAutocomplete(
    document.getElementById('nv-departamento'),
    document.getElementById('nv-municipio')
  );
}

function closeNuevo() {
  document.getElementById('nuevo-overlay').classList.remove('show');
  nuevoProductos = [];
  _nvEsCotizacion = false; _nvCotizacionId = null; _nvCotizacionOrigen = null;
  if (typeof cotAplicarModo === 'function') cotAplicarModo(false);
  if (clienteAC) { clienteAC.destroy(); clienteAC = null; }
  if (nitAC) { nitAC.destroy(); nitAC = null; }
  destroyProductoACs();
  destroyGeoAC('nv');
}

document.getElementById('nuevo-overlay').addEventListener('click', function(e) { if (isBackdropClick(e)) closeNuevo(); });
document.getElementById('nuevo-overlay').addEventListener('scroll', function() {
  [].slice.call(document.querySelectorAll('.ac-dropdown')).forEach(function(dd) { dd.style.display = 'none'; });
}, true);

document.getElementById('nv-sucursal').addEventListener('change', function() { _onSucursalChange('nv'); });
document.getElementById('md-sucursal').addEventListener('change', function() { _onSucursalChange('md'); });
document.getElementById('ed-sucursal').addEventListener('change', function() { _onSucursalChange('ed'); });

function _toggleNvProductos() {
  var precio = (document.getElementById('nv-precio').value || '').trim();
  var disabled = !precio && !_nvEsTraslado;
  var wrap = document.querySelector('#nuevo-overlay .prod-wrap');
  if (wrap) {
    wrap.style.opacity = disabled ? '0.45' : '';
    wrap.style.pointerEvents = disabled ? 'none' : '';
  }
  var btnAdd = document.querySelector('#nuevo-overlay button[onclick*="addNuevoProducto"]');
  if (btnAdd) {
    btnAdd.disabled = disabled;
    btnAdd.style.opacity = disabled ? '0.45' : '';
  }
  var msg = document.getElementById('nv-precio-warn');
  if (!msg) {
    var ref = wrap || document.getElementById('nv-lines');
    if (ref && ref.parentNode) {
      msg = document.createElement('div');
      msg.id = 'nv-precio-warn';
      msg.style.cssText = 'color:#c0392b;font-size:0.8rem;font-weight:600;margin-bottom:6px;display:none';
      msg.textContent = 'Selecciona el Precio Facturación antes de agregar productos.';
      ref.parentNode.insertBefore(msg, ref);
    }
  }
  if (msg) msg.style.display = disabled ? '' : 'none';
}

function renderNuevoLines() {
  var tbody = document.getElementById('nv-lines');
  tbody.innerHTML = nuevoProductos.map(function(p, i) {
    var prod = (p.producto||'').replace(/"/g,'&quot;').replace(/'/g,'&#39;');
    var pres = (p.presentacion||'').replace(/"/g,'&quot;').replace(/'/g,'&#39;');
    return '<tr>' +
      '<td style="color:#a0aec0;font-size:0.74rem">' + (i+1) + '</td>' +
      '<td><input class="ef nv-prod" data-i="' + i + '" type="text" value="' + prod + '" placeholder="' + (_prodMaestroAplica() ? 'Escribe y elige de la lista' : 'Nombre del producto') + '" style="min-width:260px"></td>' +
      '<td><input class="ef nv-pres" data-i="' + i + '" type="text" value="' + pres + '" placeholder="Ej: 1L, 20KG" style="width:100px"></td>' +
      '<td><input class="ef nv-cant" data-i="' + i + '" type="number" min="0" value="' + (p.cantidad||'') + '" placeholder="0" style="width:80px;text-align:right" oninput="updateNuevoLine(' + i + ')"></td>' +
      '<td><input class="ef nv-vuni" data-i="' + i + '" type="number" min="0" value="' + (p.valor_unitario||'') + '" placeholder="0" style="width:100px;text-align:right" oninput="updateNuevoLine(' + i + ')"></td>' +
      '<td><input class="ef nv-vtot" data-i="' + i + '" type="number" value="' + (p.valor_total||0) + '" style="width:100px;text-align:right;background:#f7fafc" readonly></td>' +
      '<td style="text-align:center"><input type="checkbox" class="nv-bonif" data-i="' + i + '"' + (p.bonificado === 'Sí' ? ' checked' : '') + ' onchange="onNvBonifChange(' + i + ',this.checked)"></td>' +
      '<td style="text-align:center">' +
        (nuevoProductos.length > 1
          ? '<button onclick="removeNuevoLine(' + i + ')" style="background:#e74c3c;color:white;border:none;padding:4px 10px;border-radius:5px;cursor:pointer;font-size:0.78rem;font-weight:700">✕</button>'
          : '') +
      '</td></tr>';
  }).join('');
  updateNuevoTotal();
  setupProductoAutocomplete();
  _toggleNvProductos();
  _vuniMarcarTodos('.nv-vuni');
}

function updateNuevoLine(i) {
  syncNuevoFromDOM();
  var cant = nuevoProductos[i].cantidad;
  var vuni = nuevoProductos[i].valor_unitario;
  nuevoProductos[i].valor_total = cant * vuni;
  var vtots = document.querySelectorAll('.nv-vtot');
  if (vtots[i]) vtots[i].value = nuevoProductos[i].valor_total;
  updateNuevoTotal();
  _vuniMarcar(document.querySelectorAll('.nv-vuni')[i]);   // también cuando el precio lo pone la lista
}

function onNvBonifChange(i, checked) {
  if (checked) {
    var vunis = document.querySelectorAll('.nv-vuni');
    if (vunis[i]) vunis[i].value = 1;
    updateNuevoLine(i);
  } else {
    _applyPrecioToLine(i);
  }
}

function updateNuevoTotal() {
  var total = nuevoProductos.reduce(function(s, p) { return s + (Number(p.valor_total)||0); }, 0);
  document.getElementById('nv-total-calc').textContent = fmtMoney(total);
}

function syncNuevoFromDOM() {
  var prods = document.querySelectorAll('.nv-prod');
  var press = document.querySelectorAll('.nv-pres');
  var cants = document.querySelectorAll('.nv-cant');
  var vunis = document.querySelectorAll('.nv-vuni');
  var vtots = document.querySelectorAll('.nv-vtot');
  var bonifs = document.querySelectorAll('.nv-bonif');
  nuevoProductos.forEach(function(p, i) {
    p.producto = prods[i] ? prods[i].value.trim() : '';
    p.presentacion = press[i] ? press[i].value.trim() : '';
    p.cantidad = Number(cants[i] && cants[i].value) || 0;
    p.valor_unitario = Number(vunis[i] && vunis[i].value) || 0;
    p.valor_total = Number(vtots[i] && vtots[i].value) || 0;
    p.bonificado = bonifs[i] && bonifs[i].checked ? 'Sí' : '';
  });
}

function addNuevoProducto() {
  syncNuevoFromDOM();
  nuevoProductos.push({ producto:'', presentacion:'', cantidad:0, valor_unitario:0, valor_total:0, bonificado:'' });
  renderNuevoLines();
  var wrap = document.querySelector('#nuevo-overlay .prod-wrap');
  if (wrap) wrap.scrollTop = wrap.scrollHeight;
}

function removeNuevoLine(i) {
  syncNuevoFromDOM();
  nuevoProductos.splice(i, 1);
  renderNuevoLines();
}

// Aviso cuando la fecha de compromiso queda IGUAL a la del pedido (entrega
// prometida el mismo día): si no se despacha ese día el pedido aparece atrasado
// desde el día siguiente y cuenta como incumplido en el OTD. Devuelve true si
// se puede seguir guardando. `original` solo se pasa al EDITAR: si el
// compromiso ya venía así no se vuelve a avisar en cada guardado.
function _avisarCompromisoMismoDia(fecha, compromiso, original) {
  if (!fecha || !compromiso || compromiso !== fecha) return true;
  if (original !== undefined && toDateInput(original) === compromiso) return true;
  return confirm('⚠️  La fecha de compromiso (' + fmtDate(compromiso) + ') es la MISMA fecha del pedido.\n\n' +
    'Eso significa prometer la entrega el mismo día. Si no se despacha ese día, el pedido aparecerá atrasado desde el día siguiente y contará como incumplido en el cumplimiento de entregas (OTD).\n\n' +
    'El plazo habitual es ' + PLAZO_COMPROMISO_DIAS_HABILES + ' días hábiles (' + fmtDate(addDiasHabiles(fecha, PLAZO_COMPROMISO_DIAS_HABILES)) + ').\n\n' +
    '¿Confirmas que la entrega es el mismo día?');
}

async function guardarNuevoPedido() {
  // Vale para pedido, traslado y cotización (mismo formulario): un valor unitario con decimales no se guarda.
  if (!_vuniValidarAntesDeGuardar('.nv-vuni')) return;
  // Rol comercial (pedido, traslado y cotización): cada producto tiene que estar en el maestro.
  if (!(await _prodMaestroValidarAntesDeGuardar('.nv-prod', true))) return;
  // «Modo cotización»: el mismo botón guarda una cotización (js/cotizaciones.js), no un pedido.
  if (_nvEsCotizacion) return guardarCotizacion();
  syncNuevoFromDOM();

  var empresa = document.getElementById('nv-empresa').value;
  var consecutivo = document.getElementById('nv-consecutivo').value.trim();
  var fecha = document.getElementById('nv-fecha').value;
  var compromiso = document.getElementById('nv-compromiso').value || addDiasHabiles(fecha, PLAZO_COMPROMISO_DIAS_HABILES);
  var cliente = document.getElementById('nv-cliente').value.trim();
  var _chkHistPedSave = document.getElementById('nv-chk-historico');
  var esHistoricoPed = !!(_chkHistPedSave && _chkHistPedSave.checked && AUTH.isAdmin());
  var histEntregadoPed = esHistoricoPed && document.getElementById('nv-hist-entregado').checked;
  var histFechaEntregaPed = document.getElementById('nv-hist-fecha-entrega').value || fecha;
  var histRemisionPed = document.getElementById('nv-hist-remision').value.trim();

  if (!empresa) { showToast('Selecciona la empresa', '#e74c3c'); return; }
  if (!consecutivo) { showToast(esHistoricoPed ? 'Ingresa el N° de pedido original' : 'Selecciona un comercial para generar el consecutivo', '#e74c3c'); return; }
  if (!fecha) { showToast('Selecciona la fecha del pedido', '#e74c3c'); return; }
  if (!esHistoricoPed && !AUTH.isAdmin() && fecha < today()) { showToast('La fecha del pedido no puede ser anterior a hoy', '#e74c3c'); return; }
  if (histEntregadoPed && !histFechaEntregaPed) { showToast('Indica la fecha de entrega', '#e74c3c'); return; }
  if (!compromiso) { showToast('Indica la fecha de compromiso', '#e74c3c'); return; }
  if (compromiso < fecha) { showToast('La fecha de compromiso no puede ser anterior a la del pedido', '#e74c3c'); return; }
  if (_nvEsTraslado && !document.getElementById('nv-bodega-destino').value) {
    showToast('Selecciona la bodega destino', '#e74c3c'); return;
  }
  if (!cliente) { showToast(_nvEsTraslado ? 'Selecciona la bodega destino' : 'Ingresa el nombre del cliente', '#e74c3c'); return; }
  if (getSigla(empresa) === 'PARCELAR' && !document.getElementById('nv-bodega-facturacion').value) {
    showToast('Selecciona la Bodega de Facturación', '#e74c3c'); return;
  }

  var productosValidos = nuevoProductos.filter(function(p) { return p.producto && p.cantidad > 0; });
  if (!productosValidos.length) { showToast('Agrega al menos un producto con cantidad', '#e74c3c'); return; }

  // Antes de consumir el consecutivo (RPC): si cancela, el N° no se "quema".
  if (!esHistoricoPed && !_avisarCompromisoMismoDia(fecha, compromiso)) {
    document.getElementById('nv-compromiso').focus();
    return;
  }

  var btn = document.getElementById('btn-guardar-nuevo');
  btn.disabled = true;
  btn.textContent = '⏳ Guardando...';

  try {
    // El N° que muestra el formulario sale de los pedidos cargados en esta
    // pestaña y puede estar desactualizado: el servidor asigna el definitivo
    // (RPC generar_consecutivo_pedido) para no repetirlo entre clientes.
    // Carga histórica: nunca consumir el contador vivo — se conserva el N°
    // original que se tecleó (texto libre).
    var nvComercial = document.getElementById('nv-comercial').value.trim();
    if (!esHistoricoPed) {
      var _rpcPed = await _sb.rpc('generar_consecutivo_pedido', {
        p_empresa: empresa, p_comercial: nvComercial
      });
      if (_rpcPed.error) throw new Error('No se pudo asignar el N° de pedido: ' + _rpcPed.error.message);
      var _nPed = String(_rpcPed.data == null ? '' : _rpcPed.data).trim();
      if (!_nPed) throw new Error('No se pudo asignar el N° de pedido (respuesta vacía)');
      if (_nPed !== String(consecutivo)) {
        showToast('ℹ️ El N° de pedido cambió de ' + consecutivo + ' a ' + _nPed + ' (otro pedido del comercial ya usaba el ' + consecutivo + ')', '#e67e22');
        consecutivo = _nPed;
        document.getElementById('nv-consecutivo').value = _nPed;
      }
    }

    var dupResult = await apiPost({
      action: 'checkDuplicado',
      consecutivo: consecutivo,
      cliente: cliente,
      fecha_pedido: fecha,
      nombre_empresa: empresa
    });
    if (dupResult.ok && dupResult.duplicado) {
      document.getElementById('nv-dup-warn').style.display = 'block';
    }

    var totalOrden = productosValidos.reduce(function(s, p) { return s + (Number(p.valor_total)||0); }, 0);

    var comercialIdNv = await _resolveComercialId(nvComercial);
    var _geoNv = normalizarMunicipio(document.getElementById('nv-municipio').value.trim(), document.getElementById('nv-departamento').value.trim());
    var result = await apiPost({
      action: 'agregarPedido',
      nombre_empresa: empresa,
      consecutivo: consecutivo,
      fecha_pedido: fecha,
      fecha_compromiso: compromiso,
      cliente: cliente,
      nit: document.getElementById('nv-nit').value.trim(),
      sucursal: document.getElementById('nv-sucursal').value.trim(),
      telefono: document.getElementById('nv-telefono').value.trim(),
      direccion_envio: document.getElementById('nv-direccion').value.trim(),
      municipio: _geoNv.municipio,
      departamento: _geoNv.departamento || normalizarDepartamento(document.getElementById('nv-departamento').value.trim()),
      comercial: nvComercial,
      comercial_id: comercialIdNv,
      plazo_pago: document.getElementById('nv-plazo').value.trim(),
      precio_facturacion: document.getElementById('nv-precio').value.trim(),
      facturar_a: document.getElementById('nv-facturar-a').value.trim() || cliente,
      nit_adicional: document.getElementById('nv-nit-adicional').value.trim(),
      consignacion: document.getElementById('nv-consignacion').value,
      bodega_facturacion: document.getElementById('nv-bodega-facturacion').value,
      bodega_consignacion_id: _nvEsTraslado ? (document.getElementById('nv-bodega-destino').value || null) : null,
      total_orden: totalOrden,
      observaciones: document.getElementById('nv-observaciones').value.trim(),
      productos: productosValidos.map(function(p) {
        return { producto: p.producto, presentacion: p.presentacion, cantidad: p.cantidad,
                 valor_unitario: p.valor_unitario, valor_total: p.valor_total, bonificado: p.bonificado };
      }),
      archivo_fuente: esHistoricoPed ? 'Carga histórica' : 'Ingreso manual',
      historico: esHistoricoPed,
      historico_entregado: histEntregadoPed,
      historico_fecha_entrega: histEntregadoPed ? histFechaEntregaPed : '',
      historico_remision: histEntregadoPed ? histRemisionPed : '',
    });

    if (!result.ok) throw new Error(result.error || 'Error al guardar');

    // Si el NIT del cliente no estaba en el maestro de Clientes, se da de alta
    // ahí y queda marcado como "nuevo" en el módulo Clientes. Sin NIT no se
    // crea nada. No bloquea la creación del pedido si algo falla.
    var _nitNuevo = document.getElementById('nv-nit').value.trim();
    var _cliCreado = false; // el cliente se dio de alta en Clientes con este pedido
    if (_nitNuevo) {
      try {
        var _cliNuevo = await apiPost({
          action: 'registrarClienteNuevoDesdePedido',
          cliente: cliente,
          nit: _nitNuevo,
          empresa: empresa,
          telefono: document.getElementById('nv-telefono').value.trim(),
          direccion_envio: document.getElementById('nv-direccion').value.trim(),
          municipio: _geoNv.municipio,
          departamento: _geoNv.departamento || normalizarDepartamento(document.getElementById('nv-departamento').value.trim()),
          plazo_pago: document.getElementById('nv-plazo').value.trim(),
          lista_precio: document.getElementById('nv-precio').value.trim()
        });
        if (_cliNuevo && _cliNuevo.ok && _cliNuevo.created) {
          clientesCache = null;
          _cliCreado = true;
        }
      } catch (e) { /* no bloquea la creación del pedido */ }
    }

    // Pedido creado desde una cotización ACEPTADA (js/cotizaciones.js): deja el vínculo
    // y la marca «Convertida». Si falla, el pedido ya existe: solo se avisa (ver el toast final).
    var _cotVinculo = null;
    if (_nvCotizacionOrigen && typeof cotMarcarConvertida === 'function') {
      _cotVinculo = await cotMarcarConvertida(_nvCotizacionOrigen, consecutivo, cliente);
    }

    // Si el pedido queda "Pendiente de aprobación" lo decide el trigger de la BD (no
    // depende de que el cliente sea nuevo: PARCELAR está exceptuada y un cliente ya
    // cargado sin pedidos previos sí queda pendiente), así que se lee el estado real.
    var _pendAprob = false;
    if (!esHistoricoPed) {
      var _e2Nuevo = await _estado2PedidoCreado(empresa, consecutivo, cliente);
      _pendAprob = _e2Nuevo === null ? _cliCreado : _e2Nuevo === 'Pendiente de aprobación';
      var _infoAviso = {
        sigla: getSigla(empresa), consecutivo: consecutivo, cliente: cliente,
        nit: _nitNuevo, nLineas: productosValidos.length, total: totalOrden
      };
      if (_pendAprob) await _notifyAprobadoresClienteNuevo(_infoAviso);
      else if (_cliCreado) await _notifyCarteraClienteNuevoInfo(_infoAviso);
    }

    await agregarProductosNuevosAlMaestro(productosValidos, empresa);
    generarPedidoPDF({
      empresa: empresa,
      consecutivo: consecutivo,
      fecha: fecha,
      cliente: cliente,
      nit: document.getElementById('nv-nit').value.trim(),
      sucursal: document.getElementById('nv-sucursal').value.trim(),
      telefono: document.getElementById('nv-telefono').value.trim(),
      direccion: document.getElementById('nv-direccion').value.trim(),
      municipio: document.getElementById('nv-municipio').value.trim(),
      departamento: document.getElementById('nv-departamento').value.trim(),
      comercial: document.getElementById('nv-comercial').value.trim(),
      plazo: document.getElementById('nv-plazo').value.trim(),
      precio: document.getElementById('nv-precio').value.trim(),
      facturar_a: document.getElementById('nv-facturar-a').value.trim() || cliente,
      nit_adicional: document.getElementById('nv-nit-adicional').value.trim(),
      consignacion: document.getElementById('nv-consignacion').value,
      bodega_facturacion: document.getElementById('nv-bodega-facturacion').value,
      observaciones: document.getElementById('nv-observaciones').value.trim(),
      total: totalOrden,
      productos: productosValidos,
      archivo: 'Ingreso manual'
    });
    closeNuevo();
    var _msgPedido = _pendAprob
      ? '⏳ Cliente nuevo: pedido creado y PENDIENTE DE APROBACIÓN de Cartera'
      : '✅ Pedido creado: ' + (result.added||0) + ' línea(s) agregadas' + (_cliCreado ? ' · cliente nuevo registrado en Clientes' : '');
    var _colorPedido = _pendAprob ? '#d97706' : undefined;
    var _msPedido;
    if (_cotVinculo && _cotVinculo.ok) {
      _msgPedido += ' · ' + _cotVinculo.numero + ' convertida';
    } else if (_cotVinculo) {
      _msgPedido += ' ⚠️ PERO ' + _cotVinculo.numero + ' no quedó marcada como convertida (' + _cotVinculo.error + '). Avisa a un administrador para no duplicar el pedido.';
      _colorPedido = '#e67e22';
      _msPedido = 15000;
    }
    showToast(_msgPedido, _colorPedido, _msPedido);
    await loadFromAPI();
  } catch (err) {
    showToast('❌ Error: ' + err.message, '#e74c3c');
    btn.disabled = false;
    btn.textContent = '✏️ Guardar pedido';
  }
}

// ── Tab switching ──
// 'activos' e 'historico' comparten el panel de órdenes (cambian el ámbito de filtrado);
// 'detalle', 'despachos' y 'cargashist' son paneles propios.
var _filtrosOcultosPorCot = false;
function switchPedidoTab(tab) {
  if (tab === 'cargashist' && !AUTH.isAdmin()) return;
  if (tab === 'iaso' && !AUTH.verPedidosIASO()) return;
  if (tab === 'cotizaciones' && !(AUTH.verCotizaciones && AUTH.verCotizaciones())) return;
  var scopeTab = (tab === 'activos' || tab === 'historico');
  if (scopeTab) {
    if (pedidoScope !== tab) currentPage = 1;
    pedidoScope = tab;
  }

  ['activos', 'historico', 'detalle', 'despachos', 'cargashist', 'iaso', 'cotizaciones'].forEach(function(t) {
    var btn = document.getElementById('tab-' + t);
    if (btn) btn.style.background = t === tab ? '#1a5276' : '#718096';
  });

  // Las estadísticas y los filtros de arriba son de pedidos: en Cotizaciones se ocultan
  // (y solo se restauran al salir de ahí, para no pisar lo que ya oculta el despachador).
  var _enCot = tab === 'cotizaciones';
  if (_enCot !== _filtrosOcultosPorCot) {
    _filtrosOcultosPorCot = _enCot;
    ['.stats', '.filters'].forEach(function(sel) {
      var el = document.querySelector(sel);
      if (el) el.style.display = _enCot ? 'none' : '';
    });
  }

  var panelOrd = document.getElementById('panel-ordenes');
  if (panelOrd) {
    panelOrd.style.display = scopeTab ? 'block' : 'none';
    panelOrd.classList.toggle('solo-lectura', pedidoScope === 'historico');
  }
  var panelDet = document.getElementById('panel-detalle');
  if (panelDet) panelDet.style.display = tab === 'detalle' ? 'block' : 'none';
  var panelDesp = document.getElementById('panel-despachos');
  if (panelDesp) panelDesp.style.display = tab === 'despachos' ? 'block' : 'none';
  var panelCh = document.getElementById('panel-cargashist');
  if (panelCh) panelCh.style.display = tab === 'cargashist' ? 'block' : 'none';
  var panelIaso = document.getElementById('panel-iaso');
  if (panelIaso) panelIaso.style.display = tab === 'iaso' ? 'block' : 'none';
  var panelCot = document.getElementById('panel-cotizaciones');
  if (panelCot) panelCot.style.display = _enCot ? 'block' : 'none';

  if (_enCot && typeof cotMostrar === 'function') cotMostrar();
  if (scopeTab) renderTable();
  if (tab === 'detalle') renderDetalle();
  if (tab === 'despachos') buildDespachos();
  if (tab === 'cargashist') renderCargasHist();
  if (tab === 'iaso') OCComoPedido.render();
}

// La pestaña "Pedidos IASO" (OC de IASO a PARCELAR vistas como pedidos, solo
// consulta; ver js/oc-como-pedido.js) solo la ve quien cumpla AUTH.verPedidosIASO();
// el botón nace oculto y se muestra aquí.
function initIasoTab() {
  var btn = document.getElementById('tab-iaso');
  if (btn && AUTH.verPedidosIASO()) btn.style.display = 'inline-block';
}

// La pestaña "Cargas históricas" es solo para admin (único rol que crea
// registros con Historico = true); el botón nace oculto y se muestra aquí.
function initCargasHistTab() {
  var btn = document.getElementById('tab-cargashist');
  if (btn && AUTH.isAdmin()) btn.style.display = 'inline-block';
}

function initDespachosTab() {
  var btn = document.getElementById('tab-despachos');
  if (!btn) return;
  btn.style.display = 'inline-block';
  if (AUTH.isDespachador()) {
    document.getElementById('tab-activos').style.display = 'none';
    document.getElementById('tab-historico').style.display = 'none';
    document.getElementById('tab-detalle').style.display = 'none';
    var stats = document.querySelector('.stats');
    if (stats) stats.style.display = 'none';
    var filters = document.querySelector('.filters');
    if (filters) filters.style.display = 'none';
    switchPedidoTab('despachos');
  }
  var despEmpSel = document.getElementById('desp-f-empresa');
  if (despEmpSel) {
    despEmpSel.addEventListener('change', function() { renderDespachos(); });
  }
  var despBuscar = document.getElementById('desp-f-buscar');
  if (despBuscar) {
    despBuscar.addEventListener('input', debounce(function() { renderDespachos(); }, 300));
  }
}

// ── Vista Detallada (read-only) ──
// Orden por defecto igual que las pestañas Activos e Histórico: primero los
// pedidos más recientes (fecha desc y, a igualdad de fecha, consecutivo desc).
var detSort = [{ col: 'fecha', dir: 'desc' }, { col: 'consecutivo', dir: 'desc' }];

function toggleDetSort(col, e) {
  var shift = e && e.shiftKey;
  var idx = detSort.findIndex(function(l) { return l.col === col; });
  if (shift) {
    if (idx >= 0) detSort.splice(idx, 1);
    else detSort.push({ col: col, dir: col === 'cantidad' || col === 'pendiente' ? 'desc' : 'asc' });
  } else {
    if (idx >= 0) {
      if (detSort[idx].dir === 'asc') detSort[idx].dir = 'desc';
      else detSort.splice(idx, 1);
    } else {
      detSort = [{ col: col, dir: col === 'cantidad' || col === 'pendiente' ? 'desc' : 'asc' }];
    }
  }
  renderDetalle();
}

function renderDetalle() {
  var fe = document.getElementById('f-emp').value;
  var fcomEl = document.getElementById('f-com');
  var fcom = fcomEl ? fcomEl.value : '';
  var fc = document.getElementById('f-cli').value;
  var fs = document.getElementById('f-est').value;
  var fs2 = document.getElementById('f-est2').value;
  var fpEl = document.getElementById('f-prod');
  var fp = fpEl ? fpEl.value.trim().toLowerCase() : '';
  var fdEl = document.getElementById('f-fec-desde');
  var fhEl = document.getElementById('f-fec-hasta');
  var fdesde = fdEl ? fdEl.value : '';
  var fhasta = fhEl ? fhEl.value : '';
  var ft = document.getElementById('f-txt').value.toLowerCase();
  var fmunis = _muniSelected.slice();

  var rows = pedidos.filter(function(p) {
    if (fe && p.Nombre_Empresa !== fe) return false;
    if (fcom && (p.Comercial || '').trim() !== fcom) return false;
    if (fc && (p.Cliente || '').toLowerCase().indexOf(fc.toLowerCase()) < 0) return false;
    if (fmunis.length && fmunis.indexOf((p.Municipio||'').trim()) < 0) return false;
    if (fdesde || fhasta) {
      var fp10 = String(p.Fecha_Pedido || '').slice(0, 10);
      if (!fp10) return false;
      if (fdesde && fp10 < fdesde) return false;
      if (fhasta && fp10 > fhasta) return false;
    }
    if (fp && String(p.Producto || '').toLowerCase().indexOf(fp) < 0) return false;
    if (fs) {
      var rawEst = norm(p.Estado_Entrega || 'Recibido');
      if (rawEst !== norm(fs)) return false;
    }
    if (fs2) {
      var e2 = (p.Estado_2 || 'Abierto').trim();
      if (e2 !== fs2) return false;
    }
    if (ft) {
      var hay = [p.Cliente, String(p.Consecutivo), getSigla(p.Nombre_Empresa), p.Comercial, p.Producto].join(' ').toLowerCase();
      if (hay.indexOf(ft) < 0) return false;
    }
    return true;
  });

  if (detSort.length) {
    rows = [].concat(rows).sort(function(a, b) {
      for (var s = 0; s < detSort.length; s++) {
        var col = detSort[s].col, dir = detSort[s].dir;
        var va, vb;
        if (col === 'empresa') { va = getSigla(a.Nombre_Empresa); vb = getSigla(b.Nombre_Empresa); }
        else if (col === 'cliente') { va = (a.Cliente||'').toLowerCase(); vb = (b.Cliente||'').toLowerCase(); }
        else if (col === 'consecutivo') { va = Number(a.Consecutivo)||0; vb = Number(b.Consecutivo)||0; }
        else if (col === 'producto') { va = (a.Producto||'').toLowerCase(); vb = (b.Producto||'').toLowerCase(); }
        else if (col === 'presentacion') { va = (a.Presentacion||'').toLowerCase(); vb = (b.Presentacion||'').toLowerCase(); }
        else if (col === 'cantidad') { va = Number(a.Cantidad)||0; vb = Number(b.Cantidad)||0; }
        else if (col === 'pendiente') { va = Number(a.Cant_Pendiente)||0; vb = Number(b.Cant_Pendiente)||0; }
        else if (col === 'estado') { va = (a.Estado_Entrega||'Recibido'); vb = (b.Estado_Entrega||'Recibido'); }
        else if (col === 'estado2') { va = (a.Estado_2||'Abierto'); vb = (b.Estado_2||'Abierto'); }
        else if (col === 'fecha') { va = +(new Date(a.Fecha_Pedido||0)); vb = +(new Date(b.Fecha_Pedido||0)); }
        else { va = ''; vb = ''; }
        var cmp = typeof va === 'string' ? va.localeCompare(vb, 'es') : va - vb;
        if (cmp !== 0) return dir === 'asc' ? cmp : -cmp;
      }
      return 0;
    });
  }

  document.getElementById('det-count').textContent = '(' + rows.length + ' líneas)';

  var cols = [
    { id: 'empresa', label: 'Empresa' },
    { id: 'cliente', label: 'Cliente' },
    { id: 'consecutivo', label: 'Consecutivo' },
    { id: 'fecha', label: 'Fecha Pedido' },
    { id: 'producto', label: 'Producto' },
    { id: 'presentacion', label: 'Presentación' },
    { id: 'cantidad', label: 'Cant. Pedida' },
    { id: 'pendiente', label: 'Pendiente' },
    { id: 'estado', label: 'Estado' },
    { id: 'estado2', label: 'Estado 2' },
  ];

  document.getElementById('det-head').innerHTML = cols.map(function(c) {
    var idx = detSort.findIndex(function(l) { return l.col === c.id; });
    var cls = idx >= 0 ? (detSort[idx].dir === 'asc' ? 'sort-asc' : 'sort-desc') : '';
    var badge = idx >= 0 && detSort.length > 1 ? '<span style="font-size:0.6rem;vertical-align:super;color:#2980b9">' + (idx+1) + '</span>' : '';
    return '<th class="sortable ' + cls + '" onclick="toggleDetSort(\'' + c.id + '\',event)">' + c.label + badge + '<span class="sort-icon"></span></th>';
  }).join('');

  var tbody = document.getElementById('det-body');
  if (!rows.length) {
    tbody.innerHTML = '<tr><td colspan="10"><div class="empty">No hay líneas con los filtros seleccionados.</div></td></tr>';
    return;
  }

  tbody.innerHTML = rows.map(function(p) {
    var est = (p.Estado_Entrega || 'Recibido').trim();
    var est2 = (p.Estado_2 || 'Abierto').trim();
    var badgeEst = norm(est) === 'recibido' ? 'b-rec' : norm(est) === 'parcial' ? 'b-par' : norm(est) === 'alistado' ? 'b-alistado' : 'b-ent';
    var badgeEst2 = est2 === 'Abierto' ? 'b-abierto' : est2 === 'Alistado' ? 'b-alistado' : est2 === 'Cerrado' ? 'b-cerrado' : est2 === 'Bloqueado por cartera' ? 'b-bloqueado' : est2 === 'Pendiente de aprobación' ? 'b-pendiente-aprob' : est2 === 'Entregado por proveedor' ? 'b-entregado-prov' : 'b-anulado';
    return '<tr>' +
      '<td><span class="sigla-badge ' + getSiglaClass(p.Nombre_Empresa) + '">' + escHtml(getSigla(p.Nombre_Empresa)) + '</span></td>' +
      '<td style="max-width:180px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap" title="' + escHtml(p.Cliente||'') + '">' + escHtml(p.Cliente||'—') + '</td>' +
      '<td style="text-align:center;font-weight:700">' + escHtml(p.Consecutivo||'') + '</td>' +
      '<td style="white-space:nowrap;font-size:0.78rem">' + fmtDate(p.Fecha_Pedido) + '</td>' +
      '<td style="font-weight:600">' + escHtml(p.Producto||'—') + '</td>' +
      '<td>' + escHtml(p.Presentacion||'—') + '</td>' +
      '<td class="money">' + (Number(p.Cantidad)||0).toLocaleString('es-CO') + '</td>' +
      '<td class="money" style="color:#e74c3c;font-weight:600">' + (Number(p.Cant_Pendiente)||0).toLocaleString('es-CO') + '</td>' +
      '<td><span class="badge ' + badgeEst + '">' + escHtml(est) + '</span></td>' +
      '<td><span class="badge ' + badgeEst2 + '">' + escHtml(est2) + '</span></td>' +
    '</tr>';
  }).join('');
}

function exportDetalleExcel() {
  var fe = document.getElementById('f-emp').value;
  var fcomEl = document.getElementById('f-com');
  var fcom = fcomEl ? fcomEl.value : '';
  var fc = document.getElementById('f-cli').value;
  var fs = document.getElementById('f-est').value;
  var fs2 = document.getElementById('f-est2').value;
  var ft = document.getElementById('f-txt').value.toLowerCase();

  var rows = pedidos.filter(function(p) {
    if (fe && p.Nombre_Empresa !== fe) return false;
    if (fcom && (p.Comercial || '').trim() !== fcom) return false;
    if (fc && (p.Cliente || '').toLowerCase().indexOf(fc.toLowerCase()) < 0) return false;
    if (fs && norm(p.Estado_Entrega || 'Recibido') !== norm(fs)) return false;
    if (fs2 && (p.Estado_2 || 'Abierto').trim() !== fs2) return false;
    if (ft) {
      var hay = [p.Cliente, String(p.Consecutivo), getSigla(p.Nombre_Empresa), p.Comercial, p.Producto].join(' ').toLowerCase();
      if (hay.indexOf(ft) < 0) return false;
    }
    return true;
  });

  if (!rows.length) { showToast('No hay datos para exportar', '#e74c3c'); return; }

  var data = rows.map(function(p) {
    return {
      'Empresa': getSigla(p.Nombre_Empresa),
      'Cliente': p.Cliente || '',
      'Sucursal': p.Sucursal || '',
      'Consecutivo': p.Consecutivo || '',
      'Fecha Pedido': p.Fecha_Pedido ? new Date(p.Fecha_Pedido) : '',
      'Producto': p.Producto || '',
      'Presentacion': p.Presentacion || '',
      'Cant Pedida': Number(p.Cantidad) || 0,
      'Pendiente': Number(p.Cant_Pendiente) || 0,
      'Estado': p.Estado_Entrega || 'Recibido',
      'Estado 2': p.Estado_2 || 'Abierto'
    };
  });

  var ws = XLSX.utils.json_to_sheet(data);
  ws['!cols'] = [
    {wch:12},{wch:28},{wch:12},{wch:12},{wch:28},{wch:18},{wch:12},{wch:12},{wch:14},{wch:10}
  ];
  var wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, 'Detalle');
  XLSX.writeFile(wb, 'detalle_pedidos_' + today() + '.xlsx');
  showToast('Excel exportado: ' + rows.length + ' líneas', '#27ae60');
}

// ── Cargas históricas (solo admin, solo consulta) ──
// Vista para validar lo cargado antes del corte de saldo inicial: los pedidos
// registrados con la casilla "Carga histórica" (Historico = true) más
// cualquier pedido con Fecha_Pedido anterior al corte aunque no se haya
// marcado. La columna Origen distingue ambos casos. Reutiliza los filtros
// globales de la página vía filtered({ cargasHist: true }).
var CARGA_HIST_CORTE = '2026-07-01';
var chSort = [{ col: 'fecha', dir: 'desc' }, { col: 'consecutivo', dir: 'desc' }];

// 'marcada' = Historico = true; 'premarca' = fecha < corte sin marcar; '' = no entra.
function _chOrigen(c) {
  if (c.Historico) return 'marcada';
  var f = String(c.Fecha_Pedido || '').slice(0, 10);
  return (f && f < CARGA_HIST_CORTE) ? 'premarca' : '';
}

// Pertenece a la vista y cumple el selector de origen del panel.
function _chOrigenOk(c) {
  var o = _chOrigen(c);
  if (!o) return false;
  var sel = document.getElementById('ch-f-origen');
  var v = sel ? sel.value : '';
  return !v || v === o;
}

// Datos que no están en el encabezado del pedido (consecs): cantidades,
// archivo fuente y quién/cuándo lo cargó salen de sus líneas.
function _chResumen(c) {
  var lines = getLinesFor(c);
  var pedida = 0, entregada = 0, fuente = '';
  lines.forEach(function(l) {
    pedida += Number(l.Cantidad) || 0;
    entregada += Number(l.Cant_Entregada) || 0;
    if (!fuente && l.Archivo_Fuente) fuente = String(l.Archivo_Fuente).trim();
  });
  var aud = _auditoriaAgg(lines) || {};
  return {
    c: c, origen: _chOrigen(c), pedida: pedida, entregada: entregada, fuente: fuente,
    cargadoPor: aud.creado_por_nombre || '', cargadoEn: aud.creado_en || ''
  };
}

var CH_COLS = [
  { id: 'origen',      label: 'Origen',        fn: function(r) { return r.origen; } },
  { id: 'empresa',     label: 'Empresa',       fn: function(r) { return getSigla(r.c.Nombre_Empresa); } },
  { id: 'consecutivo', label: 'Consecutivo',   fn: function(r) { return Number(r.c.Consecutivo) || 0; } },
  { id: 'cliente',     label: 'Cliente',       fn: function(r) { return (r.c.Cliente || '').toLowerCase(); } },
  { id: 'fecha',       label: 'Fecha Pedido',  fn: function(r) { return +new Date(r.c.Fecha_Pedido || 0); } },
  { id: 'comercial',   label: 'Comercial',     fn: function(r) { return (r.c.Comercial || '').toLowerCase(); } },
  { id: 'total',       label: 'Total Orden',   fn: function(r) { return Number(r.c.Total_Orden) || 0; }, num: true },
  { id: 'productos',   label: 'Productos',     fn: function(r) { return r.c._cLines || 0; }, num: true },
  { id: 'pedida',      label: 'Cant. Pedida',  fn: function(r) { return r.pedida; }, num: true },
  { id: 'entregada',   label: 'Cant. Entregada', fn: function(r) { return r.entregada; }, num: true },
  { id: 'estado',      label: 'Estado',        fn: function(r) { return r.c._cStatus || 'Recibido'; } },
  { id: 'estado2',     label: 'Estado 2',      fn: function(r) { return r.c._cEstado2 || 'Abierto'; } },
  { id: 'fuente',      label: 'Fuente',        fn: function(r) { return r.fuente.toLowerCase(); } },
  { id: 'cargado',     label: 'Cargado',       fn: function(r) { return r.cargadoEn ? +new Date(r.cargadoEn) : 0; } },
];

function toggleChSort(col, e) {
  var shift = e && e.shiftKey;
  var def = CH_COLS.filter(function(c) { return c.id === col; })[0];
  var dir = def && def.num ? 'desc' : 'asc';
  var idx = chSort.findIndex(function(l) { return l.col === col; });
  if (shift) {
    if (idx >= 0) chSort.splice(idx, 1);
    else chSort.push({ col: col, dir: dir });
  } else if (idx >= 0) {
    if (chSort[idx].dir === 'asc') chSort[idx].dir = 'desc';
    else chSort.splice(idx, 1);
  } else {
    chSort = [{ col: col, dir: dir }];
  }
  renderCargasHist();
}

// Filas filtradas (filtros globales + origen) y ordenadas, ya resumidas.
function _chBuildRows() {
  var rows = filtered({ cargasHist: true }).map(_chResumen);
  if (!chSort.length) return rows;
  return rows.sort(function(a, b) {
    for (var s = 0; s < chSort.length; s++) {
      var def = CH_COLS.filter(function(c) { return c.id === chSort[s].col; })[0];
      if (!def) continue;
      var va = def.fn(a), vb = def.fn(b);
      var cmp = typeof va === 'string' ? va.localeCompare(vb, 'es') : va - vb;
      if (cmp !== 0) return chSort[s].dir === 'asc' ? cmp : -cmp;
    }
    return 0;
  });
}

function renderCargasHist() {
  var rows = _chBuildRows();

  var lineas = 0, total = 0;
  rows.forEach(function(r) { lineas += r.c._cLines || 0; total += Number(r.c.Total_Orden) || 0; });
  document.getElementById('ch-count').textContent =
    '(' + rows.length + ' pedido' + (rows.length === 1 ? '' : 's') + ' · ' + lineas + ' línea' + (lineas === 1 ? '' : 's') + ' · ' + fmtMoney(total) + ')';

  document.getElementById('ch-head').innerHTML = '<th>#</th>' + CH_COLS.map(function(col) {
    var idx = chSort.findIndex(function(l) { return l.col === col.id; });
    var cls = idx >= 0 ? (chSort[idx].dir === 'asc' ? 'sort-asc' : 'sort-desc') : '';
    var badge = idx >= 0 && chSort.length > 1 ? '<span style="font-size:0.6rem;vertical-align:super;color:#2980b9">' + (idx + 1) + '</span>' : '';
    return '<th class="sortable ' + cls + '" onclick="toggleChSort(\'' + col.id + '\',event)">' + col.label + badge + '<span class="sort-icon"></span></th>';
  }).join('') + '<th>Acción</th>';

  var tbody = document.getElementById('ch-body');
  if (!rows.length) {
    tbody.innerHTML = '<tr><td colspan="' + (CH_COLS.length + 2) + '"><div class="empty">No hay pedidos de carga histórica con los filtros seleccionados.</div></td></tr>';
    return;
  }

  tbody.innerHTML = rows.map(function(r, i) {
    var c = r.c;
    var est = c._cStatus || 'Recibido';
    var est2 = c._cEstado2 || 'Abierto';
    var badgeEst = est === 'Recibido' ? 'b-rec' : est === 'Parcial' ? 'b-par' : est === 'Alistado' ? 'b-alistado' : est === 'Facturado' ? 'b-fac' : 'b-ent';
    var badgeEst2 = est2 === 'Abierto' ? 'b-abierto' : est2 === 'Alistado' ? 'b-alistado' : est2 === 'Cerrado' ? 'b-cerrado' : est2 === 'Bloqueado por cartera' ? 'b-bloqueado' : est2 === 'Pendiente de aprobación' ? 'b-pendiente-aprob' : est2 === 'Entregado por proveedor' ? 'b-entregado-prov' : 'b-anulado';
    var origenHtml = r.origen === 'marcada'
      ? '<span title="Registrado con la casilla «Carga histórica»" style="background:#fef3c7;color:#92400e;padding:2px 9px;border-radius:12px;font-size:0.74rem;font-weight:700;white-space:nowrap">📜 Carga histórica</span>'
      : '<span title="Fecha anterior al ' + CARGA_HIST_CORTE + ' sin la marca de carga histórica" style="background:#e2e8f0;color:#4a5568;padding:2px 9px;border-radius:12px;font-size:0.74rem;font-weight:700;white-space:nowrap">Pre-corte</span>';
    var cargadoHtml = r.cargadoPor || r.cargadoEn
      ? escHtml(r.cargadoPor || '—') + '<div style="color:#a0aec0;font-size:0.7rem">' + _fmtAudTs(r.cargadoEn) + '</div>'
      : '<span style="color:#cbd5e0">—</span>';
    return '<tr>' +
      '<td style="color:#718096;font-size:0.78rem">' + (i + 1) + '</td>' +
      '<td>' + origenHtml + '</td>' +
      '<td title="' + escHtml(c.Nombre_Empresa || '') + '"><span class="sigla-badge ' + getSiglaClass(c.Nombre_Empresa) + '">' + escHtml(getSigla(c.Nombre_Empresa)) + '</span></td>' +
      '<td style="text-align:center;font-weight:700">' + escHtml(c.Consecutivo || '') + '</td>' +
      '<td style="max-width:170px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap" title="' + escHtml(c.Cliente || '') + '">' + escHtml(c.Cliente || '—') + '</td>' +
      '<td style="white-space:nowrap;font-size:0.78rem">' + fmtDate(c.Fecha_Pedido) + '</td>' +
      '<td style="font-size:0.78rem">' + escHtml(c.Comercial || '—') + '</td>' +
      '<td class="money">' + fmtMoney(c.Total_Orden) + '</td>' +
      '<td style="text-align:center">' + (c._cLines || 0) + '</td>' +
      '<td class="money">' + r.pedida.toLocaleString('es-CO') + '</td>' +
      '<td class="money">' + r.entregada.toLocaleString('es-CO') + '</td>' +
      '<td><span class="badge ' + badgeEst + '">' + escHtml(est) + '</span></td>' +
      '<td><span class="badge ' + badgeEst2 + '">' + escHtml(est2) + '</span></td>' +
      '<td style="max-width:150px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-size:0.76rem" title="' + escHtml(r.fuente) + '">' + (r.fuente ? escHtml(r.fuente) : '<span style="color:#cbd5e0">—</span>') + '</td>' +
      '<td style="font-size:0.76rem;white-space:nowrap">' + cargadoHtml + '</td>' +
      '<td><button class="btn-ver" onclick="openDetail(' + c._idx + ')">👁 Ver pedido</button></td>' +
    '</tr>';
  }).join('');
}

// Dos hojas: una fila por pedido (control de totales) y una por línea
// (para cotejar producto a producto contra el documento original).
function exportCargasHistExcel() {
  var rows = _chBuildRows();
  if (!rows.length) { showToast('No hay pedidos para exportar', '#e74c3c'); return; }

  var origenTxt = function(o) { return o === 'marcada' ? 'Carga histórica' : 'Pre-corte'; };
  var f10 = function(v) { return String(v || '').slice(0, 10); };

  var pedidosData = rows.map(function(r) {
    var c = r.c;
    return {
      'Origen': origenTxt(r.origen),
      'Empresa': getSigla(c.Nombre_Empresa),
      'Consecutivo': c.Consecutivo || '',
      'Cliente': c.Cliente || '',
      'NIT': c.NIT || '',
      'Fecha Pedido': f10(c.Fecha_Pedido),
      'Comercial': c.Comercial || '',
      'Municipio': c.Municipio || '',
      'Total Orden': Number(c.Total_Orden) || 0,
      'Productos': c._cLines || 0,
      'Cant. Pedida': r.pedida,
      'Cant. Entregada': r.entregada,
      'Estado': c._cStatus || 'Recibido',
      'Estado 2': c._cEstado2 || 'Abierto',
      'Archivo fuente': r.fuente,
      'Cargado por': r.cargadoPor,
      'Cargado en': r.cargadoEn ? _fmtAudTs(r.cargadoEn) : ''
    };
  });

  var lineasData = [];
  rows.forEach(function(r) {
    var c = r.c;
    getLinesFor(c).forEach(function(l) {
      lineasData.push({
        'Origen': origenTxt(r.origen),
        'Empresa': getSigla(c.Nombre_Empresa),
        'Consecutivo': c.Consecutivo || '',
        'Cliente': c.Cliente || '',
        'Fecha Pedido': f10(c.Fecha_Pedido),
        'Producto': l.Producto || '',
        'Presentación': l.Presentacion || '',
        'Cantidad': Number(l.Cantidad) || 0,
        'Valor Unitario': Number(l.Valor_Unitario) || 0,
        'Valor Total': Number(l.Valor_Total) || 0,
        'Bonificado': l.Bonificado || '',
        'Cant. Entregada': Number(l.Cant_Entregada) || 0,
        'Cant. Pendiente': Number(l.Cant_Pendiente) || 0,
        'Estado': l.Estado_Entrega || 'Recibido',
        'Remisiones': l.Remisiones || '',
        'Fecha Últ. Entrega': f10(l.Fecha_Ult_Entrega)
      });
    });
  });

  var wb = XLSX.utils.book_new();
  var wsP = XLSX.utils.json_to_sheet(pedidosData);
  wsP['!cols'] = [{wch:16},{wch:10},{wch:12},{wch:30},{wch:14},{wch:12},{wch:18},{wch:16},{wch:14},{wch:10},{wch:12},{wch:14},{wch:12},{wch:12},{wch:34},{wch:22},{wch:16}];
  XLSX.utils.book_append_sheet(wb, wsP, 'Pedidos');
  var wsL = XLSX.utils.json_to_sheet(lineasData);
  wsL['!cols'] = [{wch:16},{wch:10},{wch:12},{wch:30},{wch:12},{wch:28},{wch:16},{wch:10},{wch:14},{wch:14},{wch:10},{wch:14},{wch:14},{wch:12},{wch:28},{wch:16}];
  XLSX.utils.book_append_sheet(wb, wsL, 'Líneas');
  XLSX.writeFile(wb, 'cargas_historicas_pedidos_' + today() + '.xlsx');
  showToast('Excel exportado: ' + rows.length + ' pedidos · ' + lineasData.length + ' líneas', '#27ae60');
}

// ── Export órdenes a Excel ──
function exportOrdenesExcel() {
  var rows = applySort(filtered());
  if (!rows.length) { showToast('No hay órdenes para exportar', '#e74c3c'); return; }

  var data = rows.map(function(c) {
    return {
      'Empresa': getSigla(c.Nombre_Empresa),
      'Consecutivo': c.Consecutivo || '',
      'Cliente': c.Cliente || '',
      'NIT': c.NIT || '',
      'Fecha Pedido': c.Fecha_Pedido ? new Date(c.Fecha_Pedido) : '',
      'Comercial': c.Comercial || '',
      'Municipio': c.Municipio || '',
      'Departamento': c.Departamento || '',
      'Productos': c._cLines || 0,
      'Total Orden': Number(c.Total_Orden) || 0,
      'Avance %': c._cPct || 0,
      'Estado': c._cStatus || 'Recibido',
      'Estado 2': c._cEstado2 || 'Abierto'
    };
  });

  var ws = XLSX.utils.json_to_sheet(data);
  var colWidths = [
    {wch:12},{wch:12},{wch:28},{wch:16},{wch:12},{wch:18},{wch:16},{wch:16},{wch:10},{wch:14},{wch:10},{wch:12},{wch:10}
  ];
  ws['!cols'] = colWidths;
  var wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, 'Pedidos');
  XLSX.writeFile(wb, 'Pedidos_' + today() + '.xlsx');
  showToast('Excel exportado: ' + rows.length + ' órdenes', '#27ae60');
}

// ── PDF Export ──
function closeRemPicker() {
  ['rem-picker', 'rem-picker-share', 'rem-picker-completo'].forEach(function(id) {
    var el = document.getElementById(id);
    if (el) { el.style.display = 'none'; el.innerHTML = ''; }
  });
  document.removeEventListener('mousedown', _remPickerOutside, true);
}
function _remPickerOutside(ev) {
  var picker = document.getElementById('rem-picker');
  var pickerShare = document.getElementById('rem-picker-share');
  var btn = document.getElementById('btn-export-rem');
  var btnShare = document.getElementById('btn-export-rem-share');
  var pickerCompleto = document.getElementById('rem-picker-completo');
  var btnCompleto = document.getElementById('btn-export-rem-completo');
  var inside = false;
  [picker, pickerShare, btn, btnShare, pickerCompleto, btnCompleto].forEach(function(el) {
    if (el && el.contains(ev.target)) inside = true;
  });
  if (inside) return;
  closeRemPicker();
}

// ── Format picker (PDF / Excel) ──
function toggleFmtPicker(id, ev) {
  if (ev && ev.stopPropagation) ev.stopPropagation();
  var el = document.getElementById(id);
  if (!el) return;
  var showing = el.style.display === 'block';
  closeFmtPickers();
  if (!showing) {
    el.style.display = 'block';
    setTimeout(function() { document.addEventListener('mousedown', _fmtPickerOutside, true); }, 0);
  }
}
function closeFmtPickers() {
  document.querySelectorAll('.fmt-picker').forEach(function(p) { p.style.display = 'none'; });
  document.removeEventListener('mousedown', _fmtPickerOutside, true);
}
function _fmtPickerOutside(ev) {
  var inside = false;
  document.querySelectorAll('.fmt-picker').forEach(function(p) {
    if (p.contains(ev.target)) inside = true;
  });
  if (!inside) closeFmtPickers();
}

// ── Excel export: Pedido ──
function exportarPedidoExcelDesdeModal() {
  if (activeIdx == null) return;
  var c = consecs[activeIdx];
  var data = _dataPedidoDesdeModal(c);
  var sigla = (typeof getSigla === 'function' ? getSigla(data.empresa) : '') || '';

  var rows = [];
  rows.push(['PEDIDO #' + (data.consecutivo || '')]);
  rows.push(['Empresa', data.empresa]);
  rows.push(['Fecha', data.fecha || '']);
  rows.push([]);
  rows.push(['Cliente', data.cliente]);
  rows.push(['NIT', data.nit]);
  if (data.facturar_a && data.facturar_a !== data.cliente) rows.push(['Facturar a', data.facturar_a]);
  if (data.nit_adicional) rows.push(['NIT Adicional', data.nit_adicional]);
  rows.push(['Telefono', data.telefono]);
  rows.push(['Comercial', data.comercial]);
  rows.push(['Municipio', data.municipio]);
  rows.push(['Departamento', data.departamento]);
  if (data.plazo) rows.push(['Plazo de Pago', data.plazo]);
  if (data.precio) rows.push(['Precio Facturacion', data.precio]);
  if (data.consignacion === 'Si' || data.consignacion === 'Sí') rows.push(['Consignacion', 'Si']);
  if (data.bodega_facturacion) rows.push(['Bodega Facturacion', data.bodega_facturacion]);
  if (data.observaciones) rows.push(['Observaciones', data.observaciones]);
  rows.push([]);

  rows.push(['#', 'Producto', 'Presentacion', 'Cantidad', 'Val. Unitario', 'Val. Total', 'Bonif.']);
  (data.productos || []).forEach(function(p, i) {
    var vUnit = Number(p.valor_unitario) || 0;
    var textoTieneBonif = /bonificado/i.test(String(p.producto || ''));
    var esBonif = (p.bonificado || '').trim() === 'Si' || textoTieneBonif || (vUnit > 0 && vUnit < 10);
    rows.push([
      i + 1,
      p.producto || '',
      p.presentacion || '',
      Number(p.cantidad) || 0,
      Number(p.valor_unitario) || 0,
      Number(p.valor_total) || 0,
      esBonif ? 'Si' : 'No'
    ]);
  });
  rows.push([]);
  rows.push(['', '', '', '', 'TOTAL', Number(data.total) || 0]);

  var ws = XLSX.utils.aoa_to_sheet(rows);
  ws['!cols'] = [{wch:4},{wch:36},{wch:18},{wch:12},{wch:14},{wch:14},{wch:8}];
  var wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, 'Pedido');
  XLSX.writeFile(wb, 'Pedido_' + (sigla || 'EMP') + '_' + (data.consecutivo || 'nuevo') + '.xlsx');
  showToast('Excel del pedido exportado', '#27ae60');
}

// ── Excel export: Remision ──
function _exportarRemisionExcelEspecifica(rem) {
  if (activeIdx == null) return;
  if (!rem || !rem.remision || !String(rem.remision).trim()) {
    showToast('La remision debe tener numero asignado para exportarse.', '#e67e22');
    return;
  }
  var c = consecs[activeIdx];
  var sigla = (typeof getSigla === 'function' ? getSigla(c.Nombre_Empresa) : '') || '';

  var rows = [];
  rows.push(['REMISION N° ' + rem.remision]);
  rows.push(['Empresa', c.Nombre_Empresa || '']);
  rows.push(['Pedido #', c.Consecutivo || '']);
  rows.push(['Fecha remision', rem.fecha || '']);
  rows.push([]);
  rows.push(['Cliente', document.getElementById('md-cliente').value.trim() || c.Cliente || '']);
  rows.push(['NIT', document.getElementById('md-nit').value.trim() || c.NIT || '']);
  rows.push(['Comercial', document.getElementById('md-comercial').value.trim() || c.Comercial || '']);
  rows.push(['Telefono', document.getElementById('md-telefono').value.trim() || c.Telefono || '']);
  rows.push(['Sucursal', document.getElementById('md-sucursal').value.trim() || c.Sucursal || '']);
  rows.push(['Direccion', document.getElementById('md-direccion').value.trim() || c.Direccion_Envio || '']);
  rows.push(['Municipio', document.getElementById('md-municipio').value.trim() || c.Municipio || '']);
  rows.push(['Departamento', document.getElementById('md-departamento').value.trim() || c.Departamento || '']);
  rows.push([]);

  rows.push(['#', 'Producto', 'Presentacion', 'Cant. Entregada', 'Bonif.']);
  (rem.items || []).forEach(function(p, i) {
    var vUnit = Number(p.valor_unitario) || 0;
    var textoTieneBonif = /bonificado/i.test(String(p.producto || ''));
    var esBonif = (p.bonificado || '') === 'Si' || (p.bonificado || '') === 'Sí' || textoTieneBonif || (vUnit > 0 && vUnit < 10);
    rows.push([
      i + 1,
      p.producto || '',
      p.presentacion || '',
      Number(p.cantidad) || 0,
      esBonif ? 'Si' : 'No'
    ]);
  });

  var ws = XLSX.utils.aoa_to_sheet(rows);
  ws['!cols'] = [{wch:4},{wch:36},{wch:18},{wch:16},{wch:8}];
  var wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, 'Remision');
  XLSX.writeFile(wb, 'Remision_' + (sigla || 'EMP') + '_' + (c.Consecutivo || '') + '_' + rem.remision + '.xlsx');
  showToast('Excel de remision exportado', '#27ae60');
}

function exportarRemisionExcelDesdeModal() {
  var remisiones = _buildRemisionesAgrupadas();
  if (!remisiones.length) {
    showToast('No hay remisiones con numero asignado para exportar.', '#e67e22');
    return;
  }
  if (remisiones.length === 1) {
    _exportarRemisionExcelEspecifica(remisiones[0]);
    return;
  }
  var picker = document.getElementById('rem-picker');
  if (!picker) { _exportarRemisionExcelEspecifica(remisiones[0]); return; }
  if (picker.style.display === 'block') { closeRemPicker(); return; }
  var html = '<div style="padding:8px 12px;font-size:0.75rem;font-weight:700;color:#4a5568;background:#f7fafc;border-bottom:1px solid #e2e8f0">Seleccionar remision (Excel)</div>';
  remisiones.forEach(function(r, i) {
    var label = (r.remision || '(sin numero)');
    var meta = (r.fecha ? escHtml(r.fecha) + ' · ' : '') + r.items.length + ' producto' + (r.items.length === 1 ? '' : 's');
    html += '<div data-idx="' + i + '" class="rem-picker-item" style="padding:9px 12px;cursor:pointer;border-bottom:1px solid #edf2f7;font-size:0.82rem">' +
      '<div style="font-weight:700;color:#1a5276">' + escHtml(label) + '</div>' +
      '<div style="font-size:0.72rem;color:#718096;margin-top:2px">' + meta + '</div>' +
      '</div>';
  });
  picker.innerHTML = html;
  picker.style.display = 'block';
  picker.querySelectorAll('.rem-picker-item').forEach(function(el) {
    el.addEventListener('mouseover', function() { this.style.background = '#f0f8ff'; });
    el.addEventListener('mouseout', function() { this.style.background = 'white'; });
    el.addEventListener('click', function() {
      var idx = Number(this.getAttribute('data-idx'));
      closeRemPicker();
      _exportarRemisionExcelEspecifica(remisiones[idx]);
    });
  });
  setTimeout(function() {
    document.addEventListener('mousedown', _remPickerOutside, true);
  }, 0);
}

function _buildRemisionesAgrupadas() {
  if (activeIdx == null) return [];
  var c = consecs[activeIdx];
  var lines = getLinesFor(c);
  var mapa = {};
  lines.forEach(function(l) {
    var vUni = Number(l.Valor_Unitario) || 0;
    var entregas = parseEntregas(l.Remisiones, Number(l.Cant_Entregada) || 0, l.Fecha_Ult_Entrega);
    entregas.forEach(function(e) {
      var numRem = (e.remision || '').trim();
      if (!numRem) return;
      var key = numRem + '|' + (e.fecha || '');
      if (!mapa[key]) mapa[key] = { remision: numRem, fecha: e.fecha || '', items: [], total: 0 };
      var cant = Number(e.cantidad) || 0;
      if (cant <= 0) return;
      var vt = cant * vUni;
      mapa[key].items.push({
        producto: l.Producto,
        presentacion: l.Presentacion,
        cantidad: cant,
        valor_unitario: vUni,
        valor_total: vt,
        bonificado: l.Bonificado || ''
      });
      mapa[key].total += vt;
    });
  });
  var arr = Object.keys(mapa).map(function(k) { return mapa[k]; })
    .filter(function(r) { return r.items.length > 0; });
  arr.sort(function(a, b) {
    if (a.fecha && b.fecha && a.fecha !== b.fecha) return a.fecha > b.fecha ? -1 : 1;
    return (a.remision || '').localeCompare(b.remision || '');
  });
  return arr;
}

async function _exportarRemisionEspecifica(rem, opts) {
  opts = opts || {};
  if (activeIdx == null) return;
  if (!rem || !rem.remision || !String(rem.remision).trim()) {
    showToast('La remisión debe tener número asignado para imprimirse.', '#e67e22');
    return;
  }
  var c = consecs[activeIdx];
  var obsEl = document.getElementById('m-observaciones');
  var lines = getLinesFor(c);
  var obsPed = (obsEl ? obsEl.value.trim() : '') || (lines[0] && lines[0].Observaciones) || c.Observaciones || '';
  var data = {
    empresa: c.Nombre_Empresa,
    consecutivo: c.Consecutivo,
    fecha_pedido: c.Fecha_Pedido,
    cliente: document.getElementById('md-cliente').value.trim() || c.Cliente,
    nit: document.getElementById('md-nit').value.trim() || c.NIT,
    telefono: document.getElementById('md-telefono').value.trim() || c.Telefono,
    comercial: document.getElementById('md-comercial').value.trim() || c.Comercial,
    municipio: document.getElementById('md-municipio').value.trim() || c.Municipio,
    departamento: document.getElementById('md-departamento').value.trim() || c.Departamento,
    direccion: document.getElementById('md-direccion').value.trim() || c.Direccion_Envio || '',
    plazo: document.getElementById('md-plazo').value.trim() || c.Plazo_Pago || '',
    precio: document.getElementById('md-precio').value.trim() || c.Precio_Facturacion || '',
    consignacion: (document.getElementById('md-consignacion') && document.getElementById('md-consignacion').value) || c.Consignacion || 'No',
    bodega_facturacion: (document.getElementById('md-bodega-facturacion') && document.getElementById('md-bodega-facturacion').value) || c.Bodega_Facturacion || '',
    facturar_a: document.getElementById('md-facturar-a') ? (document.getElementById('md-facturar-a').value.trim() || c.Facturar_A || '') : (c.Facturar_A || ''),
    nit_adicional: document.getElementById('md-nit-adicional') ? (document.getElementById('md-nit-adicional').value.trim() || c.NIT_Adicional || '') : (c.NIT_Adicional || ''),
    sucursal: document.getElementById('md-sucursal') ? (document.getElementById('md-sucursal').value.trim() || c.Sucursal || '') : (c.Sucursal || ''),
    observaciones: obsPed,
    remision: rem.remision,
    fecha_entrega: rem.fecha,
    entregas: rem.items,
    total: rem.total
  };
  var sig = (typeof getSigla === 'function' ? getSigla(c.Nombre_Empresa) : '') || '';
  var dataPedidoPkg = _dataPedidoDesdeModal(c);
  var ocGroupsPkg = await _ocsLegalizadasDeFresco(c);

  // Envío a contabilidad / usuarios: por defecto solo los traslados de ESA
  // entrega (opts.completo = «Enviar paquete completo» manda todos, como
  // la descarga PDF).
  if (opts.share && !opts.completo) {
    var _tr = await _trasladosDeLaEntrega(c, rem.remision, ocGroupsPkg);
    ocGroupsPkg = _tr.grupos;
    if (_tr.fallo) {
      showToast('⚠ No se pudieron separar los traslados de entregas anteriores; el paquete lleva todos los del pedido.', '#e67e22');
    }
  }

  if (opts.share) {
    if (typeof NOTIF === 'undefined' || !NOTIF.openModalEnviar) {
      showToast('Módulo de notificaciones no cargado.', '#e74c3c'); return;
    }
    NOTIF.openModalEnviar({
      modulo: 'pedidos',
      referencia: (sig ? sig + ' ' : '') + (c.Consecutivo || '') + ' · Rem ' + rem.remision,
      titulo: (opts.completo ? 'Paquete completo Pedido #' : 'Paquete Pedido #') + (c.Consecutivo || '') + ' — Rem ' + rem.remision +
              (ocGroupsPkg.length ? ' + OC' : '') + ' — ' + (data.cliente || 'sin cliente'),
      empresa: c.Nombre_Empresa || '',
      // El paquete incluye las remisiones de traslado de las OC: la contabilidad
      // de las empresas dueñas de esos consecutivos también recibe copia.
      empresas: NOTIF.refsDeOCs(ocGroupsPkg).empresas,
      remisiones: [rem.remision].concat(NOTIF.refsDeOCs(ocGroupsPkg).remisiones),
      triggerBtn: opts.triggerBtn || null,
      buildDoc: function() {
        return _construirPaquetePedidoPDF(dataPedidoPkg, data, ocGroupsPkg, { contabilidad: true });
      }
    });
    return;
  }

  // Exportación normal: un solo PDF con pedido + remisión + OCs de traslado legalizadas.
  var pkgDoc = null;
  try {
    pkgDoc = _construirPaquetePedidoPDF(dataPedidoPkg, data, ocGroupsPkg, {});
  } catch (e) {
    console.error('Error armando paquete PDF, se exporta solo la remisión', e);
  }
  if (!pkgDoc) { generarRemisionPDF(data); return; }
  pkgDoc.save('Paquete_' + (sig || 'EMP') + '_' + (c.Consecutivo || '') + '_Rem' + rem.remision + '.pdf');
  showToast('Paquete descargado: pedido + remisión' +
            (ocGroupsPkg.length ? ' + ' + ocGroupsPkg.length + ' OC(s) de traslado' : ''), '#27ae60');
}

function exportarRemisionDesdeModal(ev, opts) {
  if (ev && ev.stopPropagation) ev.stopPropagation();
  opts = opts || {};
  var remisiones = _buildRemisionesAgrupadas();
  if (!remisiones.length) {
    showToast('No hay remisiones con número asignado para imprimir.', '#e67e22');
    return;
  }
  if (remisiones.length === 1) {
    _exportarRemisionEspecifica(remisiones[0], opts);
    return;
  }
  var pickerId = opts.completo ? 'rem-picker-completo' : (opts.share ? 'rem-picker-share' : 'rem-picker');
  var picker = document.getElementById(pickerId) || document.getElementById('rem-picker');
  if (!picker) { _exportarRemisionEspecifica(remisiones[0], opts); return; }
  if (picker.style.display === 'block') { closeRemPicker(); return; }
  var html = '<div style="padding:8px 12px;font-size:0.75rem;font-weight:700;color:#4a5568;background:#f7fafc;border-bottom:1px solid #e2e8f0">Seleccionar remisión</div>';
  remisiones.forEach(function(r, i) {
    var label = (r.remision || '(sin número)');
    var meta = (r.fecha ? escHtml(r.fecha) + ' · ' : '') + r.items.length + ' producto' + (r.items.length === 1 ? '' : 's');
    html += '<div data-idx="' + i + '" class="rem-picker-item" style="padding:9px 12px;cursor:pointer;border-bottom:1px solid #edf2f7;font-size:0.82rem">' +
      '<div style="font-weight:700;color:#1a5276">' + escHtml(label) + '</div>' +
      '<div style="font-size:0.72rem;color:#718096;margin-top:2px">' + meta + '</div>' +
      '</div>';
  });
  picker.innerHTML = html;
  picker.style.display = 'block';
  var sigPicker = (typeof getSigla === 'function' ? getSigla(consecs[activeIdx].Nombre_Empresa) : '') || '';
  var consPicker = consecs[activeIdx].Consecutivo || '';
  picker.querySelectorAll('.rem-picker-item').forEach(function(el) {
    var idx = Number(el.getAttribute('data-idx'));
    var refCheck = (sigPicker ? sigPicker + ' ' : '') + consPicker + ' · Rem ' + remisiones[idx].remision;
    if (typeof NOTIF !== 'undefined' && NOTIF.fueEnviada && NOTIF.fueEnviada('pedidos', refCheck)) {
      el.style.opacity = '0.55';
      el.querySelector('div').insertAdjacentHTML('afterend', '<span style="font-size:0.7rem;color:#27ae60;font-weight:700;margin-left:6px">✅ Enviada</span>');
    }
    el.addEventListener('mouseover', function() { this.style.background = '#f0f8ff'; });
    el.addEventListener('mouseout', function() { this.style.background = 'white'; });
    el.addEventListener('click', function() {
      closeRemPicker();
      var perRemOpts = Object.assign({}, opts);
      delete perRemOpts.triggerBtn;
      _exportarRemisionEspecifica(remisiones[idx], perRemOpts);
    });
  });
  setTimeout(function() {
    document.addEventListener('mousedown', _remPickerOutside, true);
  }, 0);
}

function _dataPedidoDesdeModal(c, linesOverride) {
  var lines = (linesOverride && linesOverride.length) ? linesOverride : getLinesFor(c);
  var obsEl = document.getElementById('m-observaciones');
  var obsText = (obsEl ? obsEl.value.trim() : '') || (lines[0] && lines[0].Observaciones) || c.Observaciones || '';
  var archivo = lines.length ? (lines[0].Archivo_Fuente || '') : '';
  function _v(id, fallback) {
    var el = document.getElementById(id);
    return (el && el.value != null && String(el.value).trim()) || fallback || '';
  }
  return {
    empresa: c.Nombre_Empresa,
    consecutivo: c.Consecutivo,
    fecha: c.Fecha_Pedido,
    cliente: _v('md-cliente', c.Cliente),
    nit: _v('md-nit', c.NIT),
    telefono: _v('md-telefono', c.Telefono),
    direccion: _v('md-direccion', c.Direccion_Envio),
    municipio: _v('md-municipio', c.Municipio),
    departamento: _v('md-departamento', c.Departamento),
    comercial: _v('md-comercial', c.Comercial),
    plazo: _v('md-plazo', c.Plazo_Pago),
    precio: _v('md-precio', c.Precio_Facturacion),
    facturar_a: _v('md-facturar-a', c.Facturar_A || c.Cliente),
    nit_adicional: _v('md-nit-adicional', c.NIT_Adicional),
    sucursal: _v('md-sucursal', c.Sucursal || ''),
    consignacion: _v('md-consignacion', c.Consignacion || 'No'),
    bodega_facturacion: _v('md-bodega-facturacion', c.Bodega_Facturacion || ''),
    observaciones: obsText,
    total: c.Total_Orden,
    productos: lines.map(function(l) {
      return {
        producto: l.Producto,
        presentacion: l.Presentacion,
        cantidad: l.Cantidad,
        valor_unitario: l.Valor_Unitario,
        valor_total: l.Valor_Total,
        bonificado: l.Bonificado
      };
    }),
    archivo: archivo
  };
}

// ── Paquete completo de documentos del pedido ──
//
// Arma un ÚNICO jsPDF con, en este orden:
//   1) Pedido
//   2) Remisión seleccionada (si remData != null)
//   3) Remisiones de traslado de las OCs de traslado YA LEGALIZADAS
//      ligadas a este pedido (ocGroups = ocsLegalizadasPorPedido[...]).
//      Las solicitudes de compra abiertas (sin remisión) NO se incluyen.
//
// opts.contabilidad => sella remisión y traslados como
// "COPIA - CONTABILIDAD" (para el envío automático a contabilidad).
//
// Devuelve el jsPDF doc, o null si no se pudo generar la base (pedido).
function _construirPaquetePedidoPDF(pedidoData, remData, ocGroups, opts) {
  opts = opts || {};
  var rp = generarPedidoPDF(Object.assign({}, pedidoData, { return_doc: true }));
  if (!rp || !rp.doc) return null;
  var doc = rp.doc;

  if (remData) {
    var remExtra = { return_doc: true, _doc: doc };
    if (opts.contabilidad) remExtra.copies = ['COPIA - CONTABILIDAD'];
    generarRemisionPDF(Object.assign({}, remData, remExtra));
  }

  // Cada LÍNEA de OC se agrupa por su propio par (Remisión Destino, Remisión
  // Origen): una misma OC de traslado puede haberse legalizado en varias
  // remesas, cada una con su par de remisiones (ej. RE-0004/RS-0052 y
  // RE-0005/RS-0053 de la misma OC no deben fundirse en un solo documento).
  var mergedByRem = {};
  (ocGroups || []).forEach(function(ocLines) {
    (ocLines || []).forEach(function(l) {
      var kRem = String(l.Remision || '').trim() + '||' + String(l.Remision_Origen || '').trim();
      if (kRem === '||') return; // línea sin remisión de traslado → no legalizada
      if (!mergedByRem[kRem]) mergedByRem[kRem] = [];
      mergedByRem[kRem].push(l);
    });
  });
  Object.keys(mergedByRem).forEach(function(k) {
    generarRemisionesTrasladoPDF(mergedByRem[k], { return_doc: true, _doc: doc, contabilidad: !!opts.contabilidad });
  });

  return doc;
}

function exportarPedidoDesdeModal(opts) {
  opts = opts || {};
  if (activeIdx == null) return;
  var c = consecs[activeIdx];
  var data = _dataPedidoDesdeModal(c);
  if (opts.share) {
    if (typeof NOTIF === 'undefined' || !NOTIF.openModalEnviar) {
      showToast('Módulo de notificaciones no cargado.', '#e74c3c'); return;
    }
    var sig = (typeof getSigla === 'function' ? getSigla(c.Nombre_Empresa) : '') || '';
    NOTIF.openModalEnviar({
      modulo: 'pedidos',
      referencia: (sig ? sig + ' ' : '') + (c.Consecutivo || ''),
      titulo: 'Pedido #' + (c.Consecutivo || '') + ' — ' + (data.cliente || 'sin cliente'),
      empresa: c.Nombre_Empresa || '',
      triggerBtn: opts.triggerBtn || null,
      buildDoc: function() {
        var r = generarPedidoPDF(Object.assign({}, data, { return_doc: true }));
        return r ? r.doc : null;
      }
    });
    return;
  }
  generarPedidoPDF(data);
}

// Helpers de PDF de remisión (_pdfLogos, _pdfPaletteFor, _pdfHeaderLogoFor,
// generarRemisionPDF, _drawRemisionCopy, _drawRemisionCopyFooter) viven ahora
// en js/pdf-remision.js — compartidos con muestras y otros módulos.

function generarPedidoPDF(data) {
  var doc = data._doc || _nuevoPdfDoc();
  if (data._doc) doc.addPage();
  var startPage = doc.internal.getNumberOfPages();
  var pw = doc.internal.pageSize.getWidth();
  var ph = doc.internal.pageSize.getHeight();

  var palette = _pdfPaletteFor(data.empresa);
  var primary = palette.accent;
  var totalFill = palette.light;
  var darkText = [45, 55, 72];
  var grayText = [113, 128, 150];

  var left = [
    ['Cliente', data.cliente],
    ['Sucursal', data.sucursal],
    ['NIT', data.nit],
    // Siempre se muestra lo mismo que el campo «Facturar a nombre de» del formulario
    // (que cae al cliente cuando no hay otro nombre). Antes se ocultaba si era igual
    // al cliente y el PDF decía «—» aunque el campo tuviera el nombre.
    ['Facturar a', String(data.facturar_a || '').trim() || data.cliente],
    ['NIT Adicional', data.nit_adicional],
    ['Teléfono', data.telefono],
    ['Municipio', data.municipio],
    ['Departamento', data.departamento],
  ];
  // "Observaciones" no va en la rejilla: se muestra en su propio recuadro
  // amarillo debajo (evita duplicar y alargar la rejilla).
  var right = [
    ['Comercial', data.comercial],
    ['Plazo de Pago', data.plazo],
    ['Precio Facturación', data.precio],
    ['Dir. Envío', data.direccion],
    ['Consignación', data.consignacion || ''],
  ];
  if (data.bodega_facturacion) right.splice(4, 0, ['Bodega Fact.', data.bodega_facturacion]);

  // Encabezado + rejilla de datos. Se repite en cada página del pedido
  // (igual que en las remisiones). Devuelve el Y donde termina la rejilla.
  function drawPageTop() {
    doc.setFillColor(255, 255, 255);
    doc.rect(0, 0, pw, 15.5, 'F');
    doc.setDrawColor(primary[0], primary[1], primary[2]);
    doc.setLineWidth(1.2);
    doc.line(0, 15.5, pw, 15.5);

    var logoP = _pdfHeaderLogoFor(data.empresa);
    var titleXP = 14;
    if (logoP) {
      try {
        var lbP = (typeof _pdfLogoBox === 'function') ? _pdfLogoBox(logoP, 20, 11) : { w: 11, h: 11 };
        doc.addImage(logoP.data, 'PNG', 6, 2, lbP.w, lbP.h);
        titleXP = 6 + lbP.w + 3;
      } catch (e) {}
    }

    doc.setTextColor(primary[0], primary[1], primary[2]);
    doc.setFontSize(11.5);
    doc.setFont(undefined, 'bold');
    doc.text('PEDIDO #' + String(data.consecutivo || ''), titleXP, 6.8);
    doc.setFontSize(6.8);
    doc.text('Fecha: ' + String(data.fecha || ''), pw - 14, 6.8, { align: 'right' });

    doc.setFontSize(7);
    doc.setFont(undefined, 'normal');
    doc.setTextColor(darkText[0], darkText[1], darkText[2]);
    var empresaFit = doc.splitTextToSize(String(data.empresa || ''), (pw - 60) - titleXP);
    doc.text(empresaFit[0] + (empresaFit.length > 1 ? '…' : ''), titleXP, 11.4);

    if (data.archivo) {
      doc.setFontSize(5);
      doc.setFont(undefined, 'normal');
      doc.setTextColor(grayText[0], grayText[1], grayText[2]);
      var archivoFit = doc.splitTextToSize(String(data.archivo), 44);
      doc.text(archivoFit[0] + (archivoFit.length > 1 ? '…' : ''), pw - 14, 11.4, { align: 'right' });
    }

    var y = 23;
    doc.setTextColor(darkText[0], darkText[1], darkText[2]);
    doc.setFontSize(7.5);

    var totalW = pw - 28;
    var leftBlockW = totalW * 0.55;
    var leftValX = 14 + 28;
    var rightLabelX = 14 + leftBlockW + 4;
    var rightValX = rightLabelX + 30;
    var leftValMaxW = (14 + leftBlockW) - leftValX - 4;
    var rightValMaxW = pw - 14 - rightValX;
    var maxF = Math.max(left.length, right.length);
    var infoTop = y - 4.5;
    var midX = 14 + leftBlockW;
    var rowGap = 3.2;
    for (var fi = 0; fi < maxF; fi++) {
      var rowH = 0;
      if (fi < left.length) {
        doc.setFont(undefined, 'bold');
        doc.setTextColor(primary[0], primary[1], primary[2]);
        doc.text(left[fi][0] + ':', 16, y);
        doc.setFont(undefined, 'normal');
        var lVal = left[fi][1] ? String(left[fi][1]) : '—';
        doc.setTextColor(left[fi][1] ? darkText[0] : grayText[0], left[fi][1] ? darkText[1] : grayText[1], left[fi][1] ? darkText[2] : grayText[2]);
        var lLines = doc.splitTextToSize(lVal, leftValMaxW);
        doc.text(lLines, leftValX, y);
        rowH = Math.max(rowH, (lLines.length - 1) * 3);
      }
      if (fi < right.length) {
        doc.setFont(undefined, 'bold');
        doc.setTextColor(primary[0], primary[1], primary[2]);
        doc.text(right[fi][0] + ':', rightLabelX + 2, y);
        doc.setFont(undefined, 'normal');
        var rVal = right[fi][1] ? String(right[fi][1]) : '—';
        doc.setTextColor(right[fi][1] ? darkText[0] : grayText[0], right[fi][1] ? darkText[1] : grayText[1], right[fi][1] ? darkText[2] : grayText[2]);
        var rLines = doc.splitTextToSize(rVal, rightValMaxW);
        doc.text(rLines, rightValX, y);
        rowH = Math.max(rowH, (rLines.length - 1) * 3);
      }
      y += rowGap + rowH;
      if (fi < maxF - 1) {
        doc.setDrawColor(200, 210, 220);
        doc.setLineWidth(0.2);
        doc.line(14, y - 2.6, pw - 14, y - 2.6);
      }
    }
    var infoBottom = y - 3;
    doc.setDrawColor(140, 155, 175);
    doc.setLineWidth(0.4);
    doc.rect(14, infoTop, pw - 28, infoBottom - infoTop);
    doc.setLineWidth(0.2);
    doc.setDrawColor(200, 210, 220);
    doc.line(midX, infoTop, midX, infoBottom);
    return infoBottom;
  }

  var gridBottom = drawPageTop();
  var tableTop = gridBottom + 4;

  // Observaciones (recuadro): solo en la primera página.
  var tableStartY = tableTop;
  if (data.observaciones) {
    var oy = gridBottom + 6;
    doc.setFont(undefined, 'normal');
    doc.setFontSize(7);
    var obsLines = doc.splitTextToSize(String(data.observaciones), pw - 28 - 40);
    var obsH = Math.max(9, obsLines.length * 3.1 + 4);
    doc.setFillColor(254, 249, 231);
    doc.roundedRect(14, oy - 4, pw - 28, obsH, 2, 2, 'F');
    doc.setFont(undefined, 'bold');
    doc.setTextColor(125, 102, 8);
    doc.text('Observaciones:', 18, oy);
    doc.setFont(undefined, 'normal');
    doc.text(obsLines, 54, oy);
    tableStartY = oy - 4 + obsH + 3;
  }

  doc.setTextColor(darkText[0], darkText[1], darkText[2]);

  var tableBody = (data.productos || []).map(function(p, i) {
    var vUnit = Number(p.valor_unitario) || 0;
    var textoTieneBonif = /bonificado/i.test(String(p.producto || ''));
    var esBonif = (p.bonificado || '').trim() === 'Sí' || textoTieneBonif || (vUnit > 0 && vUnit < 10);
    return [
      i + 1,
      String(p.producto || ''),
      String(p.presentacion || ''),
      Number(p.cantidad) || 0,
      fmtMoney(p.valor_unitario),
      fmtMoney(p.valor_total),
      esBonif ? 'Sí' : 'No'
    ];
  });

  doc.autoTable({
    startY: tableStartY,
    head: [['#', 'Producto', 'Presentación', 'Cantidad', 'Val. Unitario', 'Val. Total', 'Bonif.']],
    body: tableBody,
    theme: 'grid',
    headStyles: { fillColor: primary, fontSize: 7, fontStyle: 'bold', halign: 'center', lineColor: [90, 90, 90], lineWidth: 0.35, cellPadding: 1.2 },
    bodyStyles: { fontSize: 7, lineColor: [90, 90, 90], lineWidth: 0.3 },
    columnStyles: {
      0: { halign: 'center', cellWidth: 10 },
      1: { cellWidth: 58 },
      3: { halign: 'right', cellWidth: 18 },
      4: { halign: 'right', cellWidth: 26 },
      5: { halign: 'right', cellWidth: 26 },
      6: { halign: 'center', cellWidth: 14 }
    },
    // Repite encabezado + rejilla en cada página y reserva ~20 mm al pie
    // para que el recuadro de Total nunca quede huérfano.
    margin: { top: tableTop, left: 14, right: 14, bottom: 20 },
    styles: { cellPadding: 1.2, lineColor: [90, 90, 90], lineWidth: 0.3 },
    tableLineColor: [60, 60, 60],
    tableLineWidth: 0.5,
    didDrawPage: function(hookData) {
      if (hookData.pageNumber > 1) drawPageTop();
    }
  });

  var finalY = doc.lastAutoTable.finalY + 5;
  if (finalY + 10 > ph - 3) {
    doc.addPage();
    finalY = drawPageTop() + 9;
  }
  doc.setFillColor(totalFill[0], totalFill[1], totalFill[2]);
  doc.roundedRect(pw - 82, finalY - 4, 68, 9, 2.5, 2.5, 'F');
  doc.setFontSize(9);
  doc.setTextColor(primary[0], primary[1], primary[2]);
  doc.setFont(undefined, 'bold');
  doc.text('Total: ' + fmtMoney(data.total), pw - 16, finalY + 2, { align: 'right' });

  // Pie de página con numeración (por sección, igual que las remisiones).
  var endPage = doc.internal.getNumberOfPages();
  var totalPg = endPage - startPage + 1;
  var genStamp = new Date().toLocaleString('es-CO');
  for (var pp = startPage; pp <= endPage; pp++) {
    doc.setPage(pp);
    doc.setFontSize(5.5);
    doc.setFont(undefined, 'normal');
    doc.setTextColor(grayText[0], grayText[1], grayText[2]);
    doc.text('Generado: ' + genStamp, 14, ph - 3.5);
    doc.setFont(undefined, 'bold');
    doc.setFontSize(6.5);
    doc.setTextColor(primary[0], primary[1], primary[2]);
    doc.text('PEDIDO #' + String(data.consecutivo || ''), pw / 2, ph - 3.5, { align: 'center' });
    doc.setFont(undefined, 'normal');
    doc.setFontSize(5.5);
    doc.setTextColor(grayText[0], grayText[1], grayText[2]);
    doc.text('Pagina ' + (pp - startPage + 1) + ' de ' + totalPg, pw - 14, ph - 3.5, { align: 'right' });
  }

  var sigla = getSigla(data.empresa) || 'Pedido';
  var fileName = 'Pedido_' + sigla + '_' + (data.consecutivo || 'nuevo') + '.pdf';
  if (data.return_doc) return { doc: doc, filename: fileName };
  doc.save(fileName);
}

// ── Adjuntos (Supabase Storage) ──
var ADJUNTOS_BUCKET = 'pedidos-adjuntos';
var adjuntosCache = {};
var adjuntosIndex = {};
var adjuntosUploaders = {};
var _usuariosNombresCache = {};

// Una sola consulta (RPC get_adjuntos_pedidos_resumen) en lugar de un listado de Storage por
// empresa + uno por carpeta (~399 por carga, saturaban la BD → "statement timeout").
// Devuelve una fila por (sigla, carpeta del pedido, quien subió).
async function loadAdjuntosIndex() {
  var siglas = EMPRESAS_HOLDING.map(function(e) { return e.sigla; });
  var res = await _sb.rpc('get_adjuntos_pedidos_resumen');
  if (res.error) {
    // Respaldo barato (una llamada por empresa): al menos los 📎; los nombres de "Adjuntado por" quedan como estaban.
    console.warn('get_adjuntos_pedidos_resumen:', res.error.message);
    var nuevo = {};
    await Promise.all(siglas.map(function(sigla) {
      return _sb.storage.from(ADJUNTOS_BUCKET).list(sigla, { limit: 1000 }).then(function(r) {
        (r.data || []).filter(function(f) { return f.name && !f.id; }).forEach(function(f) {
          nuevo[sigla + '_' + f.name] = true;
        });
      }).catch(function() {});
    }));
    adjuntosIndex = nuevo;
    updateAdjuntosBadges();
    return;
  }

  var index = {};
  var owners = {};   // clave del pedido → [uid de quien subió]
  (res.data || []).forEach(function(r) {
    if (siglas.indexOf(r.sigla) < 0) return;
    var key = r.sigla + '_' + r.carpeta;
    index[key] = true;
    if (r.owner_id) (owners[key] = owners[key] || []).push(r.owner_id);
  });
  adjuntosIndex = index;
  updateAdjuntosBadges();
  await loadAdjuntosUploaders(owners);
}

async function loadAdjuntosUploaders(owners) {
  var allOwners = {};
  Object.keys(owners).forEach(function(key) {
    owners[key].forEach(function(uid) { allOwners[uid] = true; });
  });

  var uidsToFetch = Object.keys(allOwners).filter(function(uid) { return !_usuariosNombresCache[uid]; });
  if (uidsToFetch.length) {
    var res = await _sb.from('usuarios').select('id, nombre, email').in('id', uidsToFetch);
    if (res.data) {
      res.data.forEach(function(u) {
        _usuariosNombresCache[u.id] = u.nombre || u.email || u.id.substring(0, 8);
      });
    }
  }

  var uploaders = {};
  Object.keys(owners).forEach(function(key) {
    uploaders[key] = owners[key].map(function(uid) {
      return _usuariosNombresCache[uid] || uid.substring(0, 8);
    });
  });
  adjuntosUploaders = uploaders;

  renderDespachos();
}

function updateAdjuntosBadges() {
  var badges = document.querySelectorAll('.adjunto-badge-cell');
  badges.forEach(function(el) {
    var key = el.getAttribute('data-adj-key');
    if (key && adjuntosIndex[key]) {
      el.innerHTML = ' <span title="Tiene archivos adjuntos" style="cursor:help;font-size:0.85rem">📎</span>';
    }
  });
}

function sanitizeForPath(s) {
  return (s || '').replace(/[^a-zA-Z0-9_-]/g, '_').substring(0, 40);
}

function adjuntoFolder(empresa, consecutivo, cliente) {
  var emp = getSigla(empresa).replace(/[^a-zA-Z0-9_-]/g, '_');
  return emp + '/' + consecutivo + '_' + sanitizeForPath(cliente);
}

function adjuntoPath(empresa, consecutivo, cliente, filename) {
  return adjuntoFolder(empresa, consecutivo, cliente) + '/' + filename;
}

function adjuntoKey(empresa, consecutivo, cliente) {
  return getSigla(empresa) + '_' + consecutivo + '_' + sanitizeForPath(cliente);
}

async function loadAdjuntos(empresa, consecutivo, cliente) {
  var listEl = document.getElementById('adjuntos-list');
  var countEl = document.getElementById('adjuntos-count');
  listEl.innerHTML = '<div class="adjuntos-loading">Cargando adjuntos...</div>';

  var folder = adjuntoFolder(empresa, consecutivo, cliente);
  var res2 = await _sb.storage.from(ADJUNTOS_BUCKET).list(folder, { limit: 50 });

  var files = (res2.data || []).filter(function(f) { return f.name && f.id; });
  var key = adjuntoKey(empresa, consecutivo, cliente);
  adjuntosCache[key] = files;

  if (!files.length) {
    listEl.innerHTML = '<div class="adjuntos-empty">Sin archivos adjuntos</div>';
    countEl.textContent = '';
    return;
  }

  countEl.textContent = '(' + files.length + ')';
  listEl.innerHTML = files.map(function(f) {
    var ext = (f.name.split('.').pop() || '').toLowerCase();
    var icon = ext === 'pdf' ? '📄' : '🖼️';
    var size = f.metadata && f.metadata.size ? formatFileSize(f.metadata.size) : '';
    var path = folder + '/' + f.name;
    var nameEsc = f.name.replace(/"/g, '&quot;').replace(/'/g, '&#39;');
    var pathEsc = path.replace(/"/g, '&quot;').replace(/'/g, '&#39;');
    return '<div class="adjunto-item">' +
      '<div class="adjunto-icon">' + icon + '</div>' +
      '<div class="adjunto-info">' +
        '<div class="adjunto-name" title="' + nameEsc + '">' + nameEsc + '</div>' +
        '<div class="adjunto-meta">' + ext.toUpperCase() + (size ? ' · ' + size : '') + '</div>' +
      '</div>' +
      '<div class="adjunto-actions">' +
        '<button class="btn-adj-ver" onclick="previewAdjunto(\'' + pathEsc.replace(/'/g, "\\'") + '\',\'' + ext + '\')">👁 Ver</button>' +
        '<button class="btn-adj-ver" onclick="downloadAdjunto(\'' + pathEsc.replace(/'/g, "\\'") + '\',\'' + nameEsc.replace(/'/g, "\\'") + '\')">⬇ Descargar</button>' +
        (AUTH.canUploadAdjuntos() ? '<button class="btn-adj-del" onclick="deleteAdjunto(\'' + pathEsc.replace(/'/g, "\\'") + '\')">🗑️</button>' : '') +
      '</div>' +
    '</div>';
  }).join('');
}

function formatFileSize(bytes) {
  if (bytes < 1024) return bytes + ' B';
  if (bytes < 1048576) return (bytes / 1024).toFixed(1) + ' KB';
  return (bytes / 1048576).toFixed(1) + ' MB';
}

async function handleAdjuntoUpload(input) {
  var file = input.files && input.files[0];
  if (!file) return;
  input.value = '';

  var maxSize = 5 * 1024 * 1024;
  if (file.size > maxSize) {
    showToast('El archivo excede 5 MB. Selecciona un archivo más pequeño.', '#e74c3c');
    return;
  }

  var allowed = ['application/pdf', 'image/jpeg', 'image/png', 'image/webp'];
  if (allowed.indexOf(file.type) < 0) {
    showToast('Tipo de archivo no permitido. Usa PDF, JPG, PNG o WEBP.', '#e74c3c');
    return;
  }

  if (activeIdx === null) return;
  var c = consecs[activeIdx];
  var empresa = c.Nombre_Empresa;
  var consecutivo = c.Consecutivo;
  var cliente = c.Cliente;

  var timestamp = Date.now();
  var safeName = file.name.replace(/[^a-zA-Z0-9._-]/g, '_');
  var finalName = timestamp + '_' + safeName;
  var path = adjuntoPath(empresa, consecutivo, cliente, finalName);

  var progWrap = document.getElementById('adjunto-progress');
  var progFill = document.getElementById('adjunto-prog-fill');
  var progText = document.getElementById('adjunto-prog-text');
  progWrap.style.display = 'block';
  progFill.style.width = '30%';
  progText.textContent = 'Subiendo ' + file.name + '...';

  var res = await _sb.storage.from(ADJUNTOS_BUCKET).upload(path, file, {
    cacheControl: '3600',
    upsert: false
  });

  progFill.style.width = '100%';

  if (res.error) {
    progWrap.style.display = 'none';
    showToast('Error al subir: ' + res.error.message, '#e74c3c');
    return;
  }

  progText.textContent = 'Listo';
  setTimeout(function() { progWrap.style.display = 'none'; progFill.style.width = '0%'; }, 1200);

  showToast('Archivo adjuntado correctamente', '#27ae60');
  adjuntosIndex[adjuntoKey(empresa, consecutivo, cliente)] = true;
  updateAdjuntosBadges();
  await loadAdjuntos(empresa, consecutivo, cliente);
}

async function previewAdjunto(path, ext) {
  var res = _sb.storage.from(ADJUNTOS_BUCKET).getPublicUrl(path);
  var url = res.data && res.data.publicUrl;
  if (!url) {
    var signed = await _sb.storage.from(ADJUNTOS_BUCKET).createSignedUrl(path, 3600);
    url = signed.data && signed.data.signedUrl;
  }
  if (!url) { showToast('No se pudo obtener el archivo', '#e74c3c'); return; }

  var contentEl = document.getElementById('adjunto-preview-content');
  contentEl.innerHTML = '';
  if (ext === 'pdf') {
    var f = document.createElement('iframe');
    f.src = url;
    contentEl.appendChild(f);
  } else {
    var im = document.createElement('img');
    im.src = url;
    im.alt = 'Preview';
    contentEl.appendChild(im);
  }
  document.getElementById('adjunto-preview-overlay').classList.add('show');
}

function closeAdjuntoPreview() {
  document.getElementById('adjunto-preview-overlay').classList.remove('show');
  document.getElementById('adjunto-preview-content').innerHTML = '';
}

async function downloadAdjunto(path, filename) {
  var res = _sb.storage.from(ADJUNTOS_BUCKET).getPublicUrl(path);
  var url = res.data && res.data.publicUrl;
  if (!url) {
    var signed = await _sb.storage.from(ADJUNTOS_BUCKET).createSignedUrl(path, 3600);
    url = signed.data && signed.data.signedUrl;
  }
  if (!url) { showToast('No se pudo obtener el archivo', '#e74c3c'); return; }
  var a = document.createElement('a');
  a.href = url;
  a.download = filename || 'archivo';
  a.target = '_blank';
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
}

async function deleteAdjunto(path) {
  if (!confirm('¿Eliminar este archivo adjunto?')) return;
  var res = await _sb.storage.from(ADJUNTOS_BUCKET).remove([path]);
  if (res.error) {
    showToast('Error al eliminar: ' + res.error.message, '#e74c3c');
    return;
  }
  showToast('Archivo eliminado', '#e67e22');
  if (activeIdx !== null) {
    var c = consecs[activeIdx];
    await loadAdjuntos(c.Nombre_Empresa, c.Consecutivo, c.Cliente);
  }
}

// Drag & drop
(function() {
  var dz = document.getElementById('adjunto-dropzone');
  if (!dz) return;
  dz.addEventListener('dragover', function(e) { e.preventDefault(); dz.classList.add('drag-over'); });
  dz.addEventListener('dragleave', function() { dz.classList.remove('drag-over'); });
  dz.addEventListener('drop', function(e) {
    e.preventDefault();
    dz.classList.remove('drag-over');
    var file = e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0];
    if (!file) return;
    var input = document.getElementById('adjunto-input');
    var dt = new DataTransfer();
    dt.items.add(file);
    input.files = dt.files;
    handleAdjuntoUpload(input);
  });
})();

// ══════════════════════════════════════════
// ── DESPACHOS ──
// ══════════════════════════════════════════

var despachosData = [];
var despachosFiltered = [];
var _despActivo = null;
var _despActivoIdx = -1;
var _despFacturaMap = {};

// Tipo de despacho: tabla TipoDespacho, una fila por (empresa, consecutivo,
// cliente, remisión) — la misma clave de la lista. Solo se guarda lo que alguien
// cambia; un despacho sin fila es 'Ruta' (también los históricos).
// Tipos, valor por defecto y colores: DESP_TIPOS / DESP_TIPO_* / despTipoCss en shared.js.
var _despTipoMap = {};

function _despTipoKey(d) {
  return [d.empresa || '', d.consecutivo || '', d.cliente || '', d.remision || ''].join('||');
}

function _despTipo(d) {
  return _despTipoMap[_despTipoKey(d)] || DESP_TIPO_DEFAULT;
}

async function onDespTipoChange(el) {
  var d = despachosFiltered[Number(el.dataset.idx)];
  if (!d) return;
  var nuevo = el.value;
  var key = _despTipoKey(d);
  var previo = _despTipoMap[key] || DESP_TIPO_DEFAULT;
  if (nuevo === previo) return;

  el.disabled = true;
  try {
    var res = await _sb.from('TipoDespacho').upsert({
      empresa: d.empresa || '',
      consecutivo: d.consecutivo || '',
      cliente: d.cliente || '',
      remision: d.remision || '',
      tipo: nuevo
    }, { onConflict: 'empresa,consecutivo,cliente,remision' });
    if (res.error) throw res.error;
    _despTipoMap[key] = nuevo;
    el.style.cssText += despTipoCss(nuevo);
    showToast('Despacho ' + d.remision + ': ' + nuevo, '#27ae60');
  } catch (e) {
    el.value = previo;
    showToast('Error al guardar el tipo de despacho: ' + (e.message || e), '#e74c3c');
  } finally {
    el.disabled = false;
  }
}

var sortLevelsDesp = [];
var SORT_COLS_DESP = [
  { id:'empresa',   label:'Empresa',       fn: function(d) { return (getSigla(d.empresa)||'').toLowerCase(); } },
  { id:'remision',  label:'Remisión',      fn: function(d) { return (d.remision||'').toLowerCase(); } },
  { id:'cliente',   label:'Cliente',       fn: function(d) { return (d.cliente||'').toLowerCase(); } },
  { id:'fecha',     label:'Fecha',         fn: function(d) { return d.fecha || ''; } },
  { id:'tipo',      label:'Tipo de despacho', fn: function(d) { return _despTipo(d).toLowerCase(); } },
  { id:'valor',     label:'Valor Remisión', fn: function(d) { return d.valor || 0; }, style:'text-align:right' },
  { id:'adjuntos',  label:'📎',          fn: function(d) { return adjuntosIndex[adjuntoKey(d.empresa, d.consecutivo, d.cliente)] ? 1 : 0; }, style:'width:60px;text-align:center' },
  { id:'uploaders', label:'Adjuntado por', fn: function(d) { return (adjuntosUploaders[adjuntoKey(d.empresa, d.consecutivo, d.cliente)] || []).join(', ').toLowerCase(); } },
  { id:'num_factura',   label:'N° Factura',    fn: function(d) { return (_despFac(d).num_factura || '').toLowerCase(); } },
  { id:'fecha_factura', label:'Fecha Factura', fn: function(d) { return _despFac(d).fecha_factura || ''; } },
];

// Factura de una remisión: la de las OC de IASO viene en la propia fila (ocVirtual);
// las demás, de EntregasPedido (_despFacturaMap).
function _despFac(d) {
  return d.ocVirtual ? (d.factura || {}) : (_despFacturaMap[d.remision] || {});
}

function toggleSortDesp(id, e) {
  var shift = e && e.shiftKey;
  var idx = sortLevelsDesp.findIndex(function(l) { return l.id === id; });
  if (shift) { if (idx >= 0) sortLevelsDesp.splice(idx, 1); }
  else if (idx >= 0) { if (sortLevelsDesp[idx].dir === 'asc') sortLevelsDesp[idx].dir = 'desc'; else sortLevelsDesp.splice(idx, 1); }
  else { sortLevelsDesp.push({ id: id, dir: 'asc' }); }
  renderDespachos();
}

function clearSortDesp() { sortLevelsDesp = []; renderDespachos(); }

function applySortDesp(rows) {
  if (!sortLevelsDesp.length) return rows;
  return [].concat(rows).sort(function(a, b) {
    for (var si = 0; si < sortLevelsDesp.length; si++) {
      var lvl = sortLevelsDesp[si];
      var col = null;
      for (var ci = 0; ci < SORT_COLS_DESP.length; ci++) { if (SORT_COLS_DESP[ci].id === lvl.id) { col = SORT_COLS_DESP[ci]; break; } }
      if (!col) continue;
      var va = col.fn(a), vb = col.fn(b);
      var cmp = typeof va === 'string' ? va.localeCompare(vb, 'es') : va - vb;
      if (cmp !== 0) return lvl.dir === 'asc' ? cmp : -cmp;
    }
    return 0;
  });
}

function renderDespHeader() {
  var cols = [
    { label:'#', id:null, style:'width:30px' },
  ];
  SORT_COLS_DESP.forEach(function(c) {
    cols.push({ label: c.label, id: c.id, style: c.style || '' });
  });
  cols.push({ label:'Acción', id:null, style:'width:90px' });

  document.getElementById('desp-thead').innerHTML = cols.map(function(col) {
    if (!col.id) return '<th' + (col.style ? ' style="' + col.style + '"' : '') + '>' + col.label + '</th>';
    var lvlIdx = sortLevelsDesp.findIndex(function(l) { return l.id === col.id; });
    var active = lvlIdx >= 0;
    var lvl = active ? sortLevelsDesp[lvlIdx] : null;
    var dirCls = active ? (lvl.dir === 'asc' ? 'sort-asc' : 'sort-desc') : '';
    var badge = sortLevelsDesp.length > 1 && active ? '<span class="sort-badge">' + (lvlIdx+1) + '</span>' : '';
    return '<th class="sortable ' + dirCls + '"' + (col.style ? ' style="' + col.style + '"' : '') + ' onclick="toggleSortDesp(\'' + col.id + '\',event)">' + col.label + badge + '<span class="sort-icon"></span></th>';
  }).join('');

  var btn = document.getElementById('btn-clear-sort-desp');
  if (btn) btn.style.display = sortLevelsDesp.length ? 'inline-block' : 'none';
}

async function buildDespachos() {
  var remMap = {};
  // Estado_2 del pedido y "Remisión anulada" (RemisionesAnuladas) son dos
  // señales independientes: un pedido puede estar Anulado sin que nadie haya
  // registrado sus remisiones en Reportes, o viceversa. Se muestran por
  // separado para que el usuario vea cuál de las dos falta.
  var _pedAnuladoCache = {};
  function _pedidoAnulado(p) {
    var k = keyOf(p.Nombre_Empresa, p.Consecutivo, p.Cliente);
    if (!(k in _pedAnuladoCache)) {
      _pedAnuladoCache[k] = derivedEstado2(_linesIndex[k] || [p]) === 'Anulado';
    }
    return _pedAnuladoCache[k];
  }
  pedidos.forEach(function(p) {
    if (!p.Remisiones) return;
    var pedAnulado = _pedidoAnulado(p);
    var segs = String(p.Remisiones).split(',');
    // Valor de la remisión = Σ (cantidad de esa remisión × Valor_Unitario de la
    // línea), igual que el total de la remisión impresa (_buildRemisionesAgrupadas).
    // Formato viejo sin '|' ("1281"): no trae cantidad por remisión, se usa
    // Cant_Entregada de la línea, contada una sola vez.
    var vUni = Number(p.Valor_Unitario) || 0;
    var remEstructurada = String(p.Remisiones).indexOf('|') >= 0;
    var legacyContada = false;
    segs.forEach(function(s) {
      var parts = s.split('|');
      var rem = (parts[0] || '').trim();
      if (!rem) return;
      var fecha = parts[2] || p.Fecha_Ult_Entrega || '';
      var key = (p.Nombre_Empresa || '') + '||' + (p.Consecutivo || '') + '||' + (p.Cliente || '') + '||' + rem;
      var cant;
      if (remEstructurada) cant = Number(parts[1]) || 0;
      else { cant = legacyContada ? 0 : (Number(p.Cant_Entregada) || 0); legacyContada = true; }
      if (!remMap[key]) {
        remMap[key] = {
          empresa: p.Nombre_Empresa || '',
          consecutivo: p.Consecutivo || '',
          cliente: p.Cliente || '',
          remision: rem,
          fecha: fecha,
          valor: 0,
          pedidoAnulado: pedAnulado,
          remisionAnulada: !!remAnuladasSet[rem]
        };
      } else {
        if (pedAnulado) remMap[key].pedidoAnulado = true;
        if (remAnuladasSet[rem]) remMap[key].remisionAnulada = true;
      }
      remMap[key].valor += cant * vUni;
    });
  });
  // Remisiones de las OC de IASO a PARCELAR (solo para quien ve la pestaña
  // «Pedidos IASO»): filas de solo consulta, marcadas ocVirtual. Si la consulta
  // falla, Despachos sigue mostrando los pedidos normales.
  if (AUTH.verPedidosIASO()) {
    try {
      (await OCComoPedido.despachos()).forEach(function(o) {
        var k = o.empresa + '||' + o.consecutivo + '||' + o.cliente + '||' + o.remision;
        if (remMap[k]) return;
        o.pedidoAnulado = false;
        o.remisionAnulada = !!remAnuladasSet[o.remision];
        remMap[k] = o;
      });
    } catch (e) { console.warn('No se pudieron cargar las OC de IASO en Despachos:', e); }
  }
  despachosData = Object.keys(remMap).sort(function(a, b) {
    return remMap[b].fecha.localeCompare(remMap[a].fecha) || a.localeCompare(b);
  }).map(function(k) { remMap[k].valor = Math.round(remMap[k].valor * 100) / 100; return remMap[k]; });

  try {
    var tipoRes = await _fetchAllRows('TipoDespacho', 'empresa,consecutivo,cliente,remision,tipo');
    if (tipoRes.error) throw tipoRes.error;
    _despTipoMap = {};
    (tipoRes.data || []).forEach(function(r) { _despTipoMap[_despTipoKey(r)] = r.tipo; });
  } catch (e) { console.warn('No se pudo cargar el tipo de despacho:', e); }

  var selEmp = document.getElementById('desp-f-empresa');
  var prev = selEmp.value;
  var emps = {};
  despachosData.forEach(function(d) { if (d.empresa) emps[d.empresa] = 1; });
  selEmp.innerHTML = '<option value="">— Todas —</option>' +
    Object.keys(emps).sort().map(function(e) {
      var sig = getSigla(e) || e;
      return '<option value="' + escHtml(e) + '">' + escHtml(sig) + '</option>';
    }).join('');
  selEmp.value = prev || '';
  renderDespachos();

  // Las remisiones de OC traen su factura en la propia OC: no se buscan en EntregasPedido.
  var allRems = despachosData.filter(function(d) { return !d.ocVirtual; }).map(function(d) { return d.remision; }).filter(Boolean);
  if (allRems.length) {
    try {
      var batchSize = 200;
      var facResults = [];
      for (var bi = 0; bi < allRems.length; bi += batchSize) {
        var batch = allRems.slice(bi, bi + batchSize);
        var r = await _sb.from('EntregasPedido').select('remision,num_factura,fecha_factura').in('remision', batch);
        if (r.data) facResults = facResults.concat(r.data);
      }
      facResults.forEach(function(row) {
        var rem = (row.remision || '').trim();
        if (!rem) return;
        if ((row.num_factura || '').trim() || (row.fecha_factura || '').trim()) {
          _despFacturaMap[rem] = { num_factura: row.num_factura || '', fecha_factura: row.fecha_factura || '' };
        }
      });
    } catch (e) { console.warn('No se pudo cargar facturas de despachos:', e); }
  }

  renderDespachos();
}

function renderDespachos() {
  try {
    renderDespHeader();
    var buscarEl = document.getElementById('desp-f-buscar');
    var empresaEl = document.getElementById('desp-f-empresa');
    var desdeEl = document.getElementById('desp-f-desde');
    var hastaEl = document.getElementById('desp-f-hasta');
    var buscar = (buscarEl ? buscarEl.value : '').toLowerCase().trim();
    var empresa = empresaEl ? empresaEl.value : '';
    var desde = desdeEl ? desdeEl.value : '';
    var hasta = hastaEl ? hastaEl.value : '';
    var tipoFEl = document.getElementById('desp-f-tipo');
    var tipoF = tipoFEl ? tipoFEl.value : '';
    var remFEl = document.getElementById('desp-f-remision');
    var remF = (remFEl ? remFEl.value : '').toLowerCase().trim();

    var total = despachosData.length;
    var filtered = despachosData.filter(function(d) {
      if (empresa && d.empresa !== empresa) return false;
      if (tipoF && _despTipo(d) !== tipoF) return false;
      if (remF && String(d.remision || '').toLowerCase().indexOf(remF) < 0) return false;
      if (desde || hasta) {
        var f10 = String(d.fecha || '').slice(0, 10);
        if (!f10) return false;
        if (desde && f10 < desde) return false;
        if (hasta && f10 > hasta) return false;
      }
      if (buscar) {
        var fac = _despFac(d);
        var txt = (d.cliente + ' ' + d.remision + ' ' + d.consecutivo + ' ' + (fac.num_factura || '')).toLowerCase();
        if (txt.indexOf(buscar) < 0) return false;
      }
      return true;
    });
    despachosFiltered = applySortDesp(filtered);

    var countEl = document.getElementById('desp-count');
    if (empresa || tipoF || remF || buscar || desde || hasta) {
      countEl.textContent = '(' + despachosFiltered.length + ' de ' + total + ' remisiones)';
    } else {
      countEl.textContent = '(' + despachosFiltered.length + ' remisiones)';
    }

    if (empresaEl) {
      empresaEl.style.borderColor = empresa ? '#1a5276' : '#cbd5e0';
      empresaEl.style.fontWeight = empresa ? '700' : '400';
    }
    if (tipoFEl) {
      tipoFEl.style.borderColor = tipoF ? '#1a5276' : '#cbd5e0';
      tipoFEl.style.fontWeight = tipoF ? '700' : '400';
    }
    if (remFEl) {
      remFEl.style.borderColor = remF ? '#1a5276' : '#cbd5e0';
      remFEl.style.fontWeight = remF ? '700' : '400';
    }

    var tbody = document.getElementById('desp-body');
    if (!despachosFiltered.length) {
      tbody.innerHTML = '<tr><td colspan="12" style="text-align:center;padding:32px;color:#718096">No hay despachos con los filtros seleccionados.</td></tr>';
      return;
    }

    var canEdit = AUTH.canEdit();
    var canSetTipo = AUTH.canSetTipoDespacho();
    tbody.innerHTML = despachosFiltered.map(function(d, i) {
      var sig = getSigla(d.empresa) || d.empresa;
      var key = adjuntoKey(d.empresa, d.consecutivo, d.cliente);
      var badge = adjuntosIndex[key] ? '📎' : '';
      var fechaFmt = d.fecha ? formatDateShort(d.fecha) : '';
      var uploaders = adjuntosUploaders[key] || [];
      var uploadersHtml = uploaders.length
        ? uploaders.map(function(n) { return '<span style="display:inline-block;background:#ebf5fb;color:#1a5276;padding:1px 7px;border-radius:10px;font-size:0.72rem;font-weight:600;margin:1px 2px">' + escHtml(n) + '</span>'; }).join('')
        : '<span style="color:#cbd5e0;font-size:0.75rem">—</span>';
      var fac = _despFac(d);
      var nf = escHtml(fac.num_factura || '');
      var ff = fac.fecha_factura || '';
      var facIcon = (nf && ff) ? ' <span style="color:#3730a3;font-weight:700" title="Facturado">✓</span>' : '';
      var remEsc = escHtml(d.remision);
      // Las remisiones de OC de IASO son de solo consulta (ocVirtual): sin campos que escriban.
      var editaFac = canEdit && !d.ocVirtual;
      var ocTag = d.ocVirtual ? ' <span title="Orden de compra de IASO a PARCELAR (solo consulta)" style="background:#ebf5fb;color:#1a5276;padding:1px 6px;border-radius:9px;font-size:0.68rem;font-weight:700">OC</span>' : '';
      var numFacCell = editaFac
        ? '<input type="text" value="' + nf + '" placeholder="—" data-rem="' + remEsc + '" class="desp-fac-num" onchange="onDespFacturaChange(this)" style="width:100px;font-size:0.78rem;padding:3px 6px;border:1px solid #d1d5db;border-radius:5px">' + facIcon
        : '<span style="font-size:0.78rem">' + (nf || '—') + '</span>' + facIcon;
      var fechaFacCell = editaFac
        ? '<input type="date" value="' + ff + '" data-rem="' + remEsc + '" class="desp-fac-fecha" onchange="onDespFacturaChange(this)" style="width:130px;font-size:0.78rem;padding:3px 6px;border:1px solid #d1d5db;border-radius:5px">'
        : '<span style="font-size:0.78rem">' + (ff ? formatDateShort(ff) : '—') + '</span>';
      var anulTags = '';
      if (d.pedidoAnulado) anulTags += ' <span style="display:inline-block;background:#fef2f2;color:#b91c1c;border:1px solid #fecaca;padding:0px 6px;border-radius:9px;font-size:0.68rem;font-weight:700" title="El pedido de esta remisión está marcado como Anulado">🚫 Pedido anulado</span>';
      if (d.remisionAnulada) anulTags += ' <span style="display:inline-block;background:#fef2f2;color:#b91c1c;border:1px solid #fecaca;padding:0px 6px;border-radius:9px;font-size:0.68rem;font-weight:700" title="Registrada en Reportes → Remisiones Anuladas — excluida del Kardex">⛔ Remisión anulada</span>';
      var rowCls = (d.pedidoAnulado || d.remisionAnulada) ? ' class="row-bloqueada-cartera"' : '';
      var tipo = _despTipo(d);
      var tipoCell = (canSetTipo && !d.ocVirtual)
        ? '<select class="desp-tipo" data-idx="' + i + '" onchange="onDespTipoChange(this)" style="font-size:0.78rem;padding:3px 6px;border-radius:5px;font-weight:600;' + despTipoCss(tipo) + '">' +
            DESP_TIPOS.map(function(t) { return '<option value="' + t + '"' + (t === tipo ? ' selected' : '') + '>' + t + '</option>'; }).join('') +
          '</select>'
        : '<span style="display:inline-block;padding:2px 9px;border-radius:10px;font-size:0.76rem;font-weight:600;' + despTipoCss(tipo) + '">' + escHtml(tipo) + '</span>';
      return '<tr' + rowCls + '>' +
        '<td style="color:#718096;font-size:0.78rem">' + (i + 1) + '</td>' +
        '<td style="font-size:0.82rem;font-weight:600">' + escHtml(sig) + '</td>' +
        '<td style="font-size:0.82rem">' + escHtml(d.remision) + ocTag + anulTags + '</td>' +
        '<td style="font-size:0.82rem;max-width:220px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap" title="' + escHtml(d.cliente) + '">' + escHtml(d.cliente) + '</td>' +
        '<td style="font-size:0.82rem">' + fechaFmt + '</td>' +
        '<td style="white-space:nowrap">' + tipoCell + '</td>' +
        '<td class="money" style="font-size:0.82rem;white-space:nowrap">' + fmtMoney(d.valor || 0) + '</td>' +
        '<td style="text-align:center;font-size:0.9rem">' + badge + '</td>' +
        '<td style="font-size:0.78rem">' + uploadersHtml + '</td>' +
        '<td style="white-space:nowrap">' + numFacCell + '</td>' +
        '<td style="white-space:nowrap">' + fechaFacCell + '</td>' +
        '<td><button class="btn-export" style="background:#1a5276;font-size:0.76rem;padding:4px 10px" onclick="openDespachoAdjuntos(' + i + ')">📤 Adjuntos</button></td>' +
        '</tr>';
    }).join('');
  } catch (err) {
    console.error('Error en renderDespachos:', err);
    showToast('Error al renderizar despachos: ' + err.message, '#e74c3c');
  }
}

// ── Export despachos a Excel ──
function exportDespachosExcel() {
  var rows = despachosFiltered || [];
  if (!rows.length) { showToast('No hay despachos para exportar', '#e74c3c'); return; }

  function fechaCell(s) {
    if (!s) return '';
    var m = /^(\d{4})-(\d{2})-(\d{2})/.exec(s);
    if (m) return new Date(+m[1], +m[2] - 1, +m[3]);
    return s;
  }

  var data = rows.map(function(d) {
    var key = adjuntoKey(d.empresa, d.consecutivo, d.cliente);
    var fac = _despFac(d);
    var anulLabels = [];
    if (d.pedidoAnulado) anulLabels.push('Pedido anulado');
    if (d.remisionAnulada) anulLabels.push('Remisión anulada');
    return {
      'Empresa': getSigla(d.empresa) || d.empresa || '',
      'Remisión': d.remision || '',
      'Cliente': d.cliente || '',
      'Consecutivo': d.consecutivo || '',
      'Fecha': fechaCell(d.fecha),
      'Tipo de despacho': _despTipo(d),
      'Valor Remisión': d.valor || 0,
      'Adjuntos': adjuntosIndex[key] ? 'Sí' : 'No',
      'Adjuntado por': (adjuntosUploaders[key] || []).join(', '),
      'N° Factura': fac.num_factura || '',
      'Fecha Factura': fechaCell(fac.fecha_factura),
      'Anulado': anulLabels.join(' + ')
    };
  });

  var ws = XLSX.utils.json_to_sheet(data);
  ws['!cols'] = [
    {wch:12},{wch:14},{wch:30},{wch:14},{wch:12},{wch:16},{wch:16},{wch:10},{wch:24},{wch:14},{wch:14},{wch:26}
  ];
  // Valor Remisión = columna G (índice 6): formato moneda, sin decimales
  for (var ri = 0; ri < data.length; ri++) {
    var cell = ws[XLSX.utils.encode_cell({ c: 6, r: ri + 1 })];
    if (cell) cell.z = '"$"#,##0';
  }
  var wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, 'Despachos');
  XLSX.writeFile(wb, 'Despachos_' + today() + '.xlsx');
  showToast('Excel exportado: ' + rows.length + ' remisiones', '#27ae60');
}

async function onDespFacturaChange(el) {
  var rem = el.dataset.rem;
  if (!rem) return;
  var numEl = document.querySelector('.desp-fac-num[data-rem="' + CSS.escape(rem) + '"]');
  var fechaEl = document.querySelector('.desp-fac-fecha[data-rem="' + CSS.escape(rem) + '"]');
  var nf = numEl ? numEl.value.trim() : '';
  var ff = fechaEl ? fechaEl.value.trim() : '';

  try {
    var filas = await _escribirFacturaEntregas(rem, nf, ff);
    _despFacturaMap[rem] = { num_factura: nf, fecha_factura: ff };

    var facIcon = el.closest('tr').querySelector('span[title="Facturado"]');
    if (nf && ff) {
      if (!facIcon) {
        var numTd = numEl.parentElement;
        numTd.insertAdjacentHTML('beforeend', ' <span style="color:#3730a3;font-weight:700" title="Facturado">✓</span>');
      }
    } else if (facIcon) {
      facIcon.remove();
    }

    showToast('Factura actualizada: ' + rem, '#27ae60');

    // La factura ya quedó guardada: un fallo al cambiar el estado no debe revertirla en pantalla.
    try {
      var ids = [];
      filas.forEach(function(f) { if (f.pedido_id && ids.indexOf(f.pedido_id) === -1) ids.push(f.pedido_id); });
      var cambios = await _actualizarEstadoFacturado(rem, ids);
      var n = Object.keys(cambios).filter(function(k) { return cambios[k] === 'Facturado'; }).length;
      if (n) showToast('Factura actualizada: ' + rem + ' · ' + n + ' línea(s) del pedido en «Facturado»', '#27ae60');
    } catch (e2) {
      console.error('Estado Facturado no actualizado:', rem, e2);
      showToast('La factura de ' + rem + ' se guardó, pero no se pudo actualizar el estado del pedido: ' + ((e2 && e2.message) || e2), '#c0392b', 9000);
    }
  } catch (e) {
    // No quedó guardada: la fila vuelve a mostrar lo último que sí está en la base.
    var guardada = _despFacturaMap[rem] || {};
    if (numEl) numEl.value = guardada.num_factura || '';
    if (fechaEl) fechaEl.value = guardada.fecha_factura || '';
    _avisarFacturaNoGuardada(rem, nf, ff, e);
  }
}

function openDespachoAdjuntos(idx) {
  var d = despachosFiltered[idx];
  if (!d) return;
  _despActivo = { empresa: d.empresa, consecutivo: d.consecutivo, cliente: d.cliente, remision: d.remision };

  document.getElementById('desp-adj-title').textContent = '📎 Adjuntos — ' + getSigla(d.empresa) + ' / ' + d.remision + ' / ' + d.cliente;
  var panel = document.getElementById('desp-adjuntos-panel');
  panel.style.display = 'block';

  // Las remisiones de OC de IASO (ocVirtual) son de solo consulta: no se suben adjuntos.
  var canUpload = AUTH.canUploadAdjuntos() && !d.ocVirtual;
  document.getElementById('desp-adjunto-dropzone').style.display = canUpload ? 'block' : 'none';

  loadDespachoAdjuntos();
  // El panel va debajo de toda la tabla: se baja hasta él para que el clic se note.
  _despActivoIdx = idx;
  panel.scrollIntoView({ behavior: 'smooth', block: 'start' });
}

function closeDespachoAdjuntos() {
  document.getElementById('desp-adjuntos-panel').style.display = 'none';
  _despActivo = null;
  // Vuelve a la fila desde la que se abrió, en vez de dejar al usuario al final de la lista.
  var row = document.getElementById('desp-body').rows[_despActivoIdx];
  _despActivoIdx = -1;
  if (row) row.scrollIntoView({ behavior: 'smooth', block: 'center' });
}

async function loadDespachoAdjuntos() {
  if (!_despActivo) return;
  var listEl = document.getElementById('desp-adjuntos-list');
  listEl.innerHTML = '<div class="adjuntos-loading">Cargando adjuntos...</div>';

  var folder = adjuntoFolder(_despActivo.empresa, _despActivo.consecutivo, _despActivo.cliente);
  var res2 = await _sb.storage.from(ADJUNTOS_BUCKET).list(folder, { limit: 50 });

  var files = (res2.data || []).filter(function(f) { return f.name && f.id; });

  if (!files.length) {
    listEl.innerHTML = '<div class="adjuntos-empty">Sin archivos adjuntos</div>';
    return;
  }

  listEl.innerHTML = files.map(function(f) {
    var ext = (f.name.split('.').pop() || '').toLowerCase();
    var icon = ext === 'pdf' ? '📄' : '🖼️';
    var size = f.metadata && f.metadata.size ? formatFileSize(f.metadata.size) : '';
    var path = folder + '/' + f.name;
    var nameEsc = f.name.replace(/"/g, '&quot;').replace(/'/g, '&#39;');
    var pathEsc = path.replace(/"/g, '&quot;').replace(/'/g, '&#39;');
    return '<div class="adjunto-item">' +
      '<div class="adjunto-icon">' + icon + '</div>' +
      '<div class="adjunto-info">' +
        '<div class="adjunto-name" title="' + nameEsc + '">' + nameEsc + '</div>' +
        '<div class="adjunto-meta">' + ext.toUpperCase() + (size ? ' · ' + size : '') + '</div>' +
      '</div>' +
      '<div class="adjunto-actions">' +
        '<button class="btn-adj-ver" onclick="previewAdjunto(\'' + pathEsc.replace(/'/g, "\\'") + '\',\'' + ext + '\')">👁 Ver</button>' +
        '<button class="btn-adj-ver" onclick="downloadAdjunto(\'' + pathEsc.replace(/'/g, "\\'") + '\',\'' + nameEsc.replace(/'/g, "\\'") + '\')">⬇ Descargar</button>' +
        (AUTH.canUploadAdjuntos() ? '<button class="btn-adj-del" onclick="deleteDespachoAdjunto(\'' + pathEsc.replace(/'/g, "\\'") + '\')">🗑️</button>' : '') +
      '</div>' +
    '</div>';
  }).join('');
}

async function handleDespachoUpload(input) {
  var file = input.files && input.files[0];
  if (!file) return;
  input.value = '';

  var maxSize = 5 * 1024 * 1024;
  if (file.size > maxSize) {
    showToast('El archivo excede 5 MB. Selecciona un archivo más pequeño.', '#e74c3c');
    return;
  }

  var allowed = ['application/pdf', 'image/jpeg', 'image/png', 'image/webp'];
  if (allowed.indexOf(file.type) < 0) {
    showToast('Tipo de archivo no permitido. Usa PDF, JPG, PNG o WEBP.', '#e74c3c');
    return;
  }

  if (!_despActivo) return;

  var timestamp = Date.now();
  var safeName = file.name.replace(/[^a-zA-Z0-9._-]/g, '_');
  var finalName = timestamp + '_' + safeName;
  var path = adjuntoPath(_despActivo.empresa, _despActivo.consecutivo, _despActivo.cliente, finalName);

  var progWrap = document.getElementById('desp-adjunto-progress');
  var progFill = document.getElementById('desp-adjunto-prog-fill');
  var progText = document.getElementById('desp-adjunto-prog-text');
  progWrap.style.display = 'block';
  progFill.style.width = '30%';
  progText.textContent = 'Subiendo ' + file.name + '...';

  var res = await _sb.storage.from(ADJUNTOS_BUCKET).upload(path, file, {
    cacheControl: '3600',
    upsert: false
  });

  progFill.style.width = '100%';

  if (res.error) {
    progWrap.style.display = 'none';
    showToast('Error al subir: ' + res.error.message, '#e74c3c');
    return;
  }

  progText.textContent = 'Listo';
  setTimeout(function() { progWrap.style.display = 'none'; progFill.style.width = '0%'; }, 1200);

  showToast('Archivo adjuntado correctamente', '#27ae60');
  var _dKey = adjuntoKey(_despActivo.empresa, _despActivo.consecutivo, _despActivo.cliente);
  adjuntosIndex[_dKey] = true;
  var _prof = (typeof AUTH !== 'undefined' && AUTH.getProfile) ? AUTH.getProfile() : null;
  var _myName = _prof ? (_prof.nombre || _prof.email || '') : '';
  if (_myName && (!adjuntosUploaders[_dKey] || adjuntosUploaders[_dKey].indexOf(_myName) < 0)) {
    adjuntosUploaders[_dKey] = (adjuntosUploaders[_dKey] || []).concat(_myName);
  }
  renderDespachos();
  await loadDespachoAdjuntos();
}

async function deleteDespachoAdjunto(path) {
  if (!confirm('¿Eliminar este archivo adjunto?')) return;
  var res = await _sb.storage.from(ADJUNTOS_BUCKET).remove([path]);
  if (res.error) {
    showToast('Error al eliminar: ' + res.error.message, '#e74c3c');
    return;
  }
  showToast('Archivo eliminado', '#e67e22');
  await loadDespachoAdjuntos();
}

// Drag & drop para despachos
(function() {
  var dz = document.getElementById('desp-adjunto-dropzone');
  if (!dz) return;
  dz.addEventListener('dragover', function(e) { e.preventDefault(); dz.classList.add('drag-over'); });
  dz.addEventListener('dragleave', function() { dz.classList.remove('drag-over'); });
  dz.addEventListener('drop', function(e) {
    e.preventDefault();
    dz.classList.remove('drag-over');
    var file = e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0];
    if (!file) return;
    var input = document.getElementById('desp-adjunto-input');
    var dt = new DataTransfer();
    dt.items.add(file);
    input.files = dt.files;
    handleDespachoUpload(input);
  });
})();

// ── Importar Clientes desde Excel ──

var clientImportData = null;

function handleClientImport(input) {
  var file = input.files && input.files[0];
  input.value = '';
  if (!file) return;
  var reader = new FileReader();
  reader.onload = function(e) {
    try {
      var wb = XLSX.read(new Uint8Array(e.target.result), { type: 'array' });
      var ws = wb.Sheets[wb.SheetNames[0]];
      var rows = XLSX.utils.sheet_to_json(ws, { defval: '' });
      if (!rows.length) { showToast('El archivo está vacío', '#e74c3c'); return; }
      var parsed = parseClientExcel(rows);
      if (!parsed.length) { showToast('No se encontraron clientes válidos', '#e74c3c'); return; }
      clientImportData = parsed;
      showClientImportPreview(parsed);
    } catch (err) {
      showToast('Error al leer Excel: ' + err.message, '#e74c3c');
    }
  };
  reader.readAsArrayBuffer(file);
}

function parseClientExcel(rows) {
  var siglaToEmpresa = {};
  EMPRESAS_HOLDING.forEach(function(e) { siglaToEmpresa[e.sigla.toUpperCase()] = e.value; });

  var headerMap = {};
  var firstRow = rows[0];
  Object.keys(firstRow).forEach(function(key) {
    var k = key.toUpperCase().trim().replace(/[^A-Z0-9_ ]/g, '');
    if (k.indexOf('EMPRESA') >= 0) headerMap.empresa = key;
    else if (k === 'CLIENTE' || k.indexOf('RAZON') >= 0 || k.indexOf('NOMBRE') >= 0) headerMap.cliente = key;
    else if (k.indexOf('TIPO') >= 0 && k.indexOf('IDENT') >= 0) headerMap.tipo_id = key;
    else if (k === 'NIT' || k.indexOf('IDENTIFICACION') >= 0 || k.indexOf('CEDULA') >= 0 || k.indexOf('DOCUMENTO') >= 0) headerMap.nit = key;
    else if (k.indexOf('CORREO') >= 0 || k.indexOf('EMAIL') >= 0 || k.indexOf('ELECTRONICO') >= 0) headerMap.correo = key;
    else if (k.indexOf('DIRECCION') >= 0 || k.indexOf('ENVIO') >= 0) headerMap.direccion = key;
    else if (k.indexOf('TELEFONO') >= 0 || k.indexOf('CELULAR') >= 0 || k.indexOf('TEL') >= 0) headerMap.telefono = key;
    else if (k.indexOf('MUNICIPIO') >= 0 || k.indexOf('CIUDAD') >= 0) headerMap.municipio = key;
    else if (k.indexOf('CUPO') >= 0 || k.indexOf('CREDITO') >= 0) headerMap.cupo = key;
    else if (k.indexOf('PLAZO') >= 0 || k.indexOf('PAGO') >= 0) headerMap.plazo = key;
  });

  var results = [];
  rows.forEach(function(r) {
    var cliente = String(r[headerMap.cliente] || '').trim();
    if (!cliente) return;

    var empRaw = String(r[headerMap.empresa] || '').trim().toUpperCase();
    var empresa = siglaToEmpresa[empRaw] || empRaw;

    var cupoRaw = String(r[headerMap.cupo] || '').trim();
    var cupo = cupoRaw;
    if (cupoRaw && cupoRaw !== 'NA') {
      var cupoNum = Number(String(cupoRaw).replace(/[^\d.-]/g, ''));
      if (!isNaN(cupoNum) && cupoNum > 0) cupo = String(cupoNum);
    }

    results.push({
      cliente: cliente,
      nit: String(r[headerMap.nit] || '').trim(),
      telefono: String(r[headerMap.telefono] || '').trim(),
      direccion: String(r[headerMap.direccion] || '').trim(),
      municipio: String(r[headerMap.municipio] || '').trim(),
      departamento: '',
      empresa: empresa,
      tipo_identificacion: String(r[headerMap.tipo_id] || '').trim(),
      correo: String(r[headerMap.correo] || '').trim(),
      cupo_credito: cupo,
      plazo_pago: String(r[headerMap.plazo] || '').trim()
    });
  });
  return results;
}

function showClientImportPreview(clients) {
  var empresas = {};
  clients.forEach(function(c) { var s = c.empresa ? getSigla(c.empresa) : '?'; empresas[s] = (empresas[s]||0) + 1; });
  var empList = Object.keys(empresas).map(function(s) { return s + ': ' + empresas[s]; }).join(', ');
  document.getElementById('ci-summary').innerHTML =
    '<strong>' + clients.length + ' clientes</strong> detectados · ' + empList;

  var tbody = document.getElementById('ci-lines');
  tbody.innerHTML = clients.slice(0, 20).map(function(c, i) {
    return '<tr>' +
      '<td>' + (i+1) + '</td>' +
      '<td>' + escHtml(c.cliente) + '</td>' +
      '<td>' + escHtml(c.nit) + '</td>' +
      '<td>' + escHtml(c.tipo_identificacion) + '</td>' +
      '<td>' + escHtml(c.telefono) + '</td>' +
      '<td>' + escHtml(c.municipio) + '</td>' +
      '<td>' + escHtml(c.plazo_pago) + '</td>' +
      '<td>' + (c.cupo_credito && c.cupo_credito !== 'NA' ? fmtMoney(Number(c.cupo_credito)||0) : c.cupo_credito || '') + '</td>' +
      '</tr>';
  }).join('');
  if (clients.length > 20) {
    tbody.innerHTML += '<tr><td colspan="8" style="text-align:center;color:#718096;font-style:italic">... y ' + (clients.length - 20) + ' más</td></tr>';
  }

  document.getElementById('btn-ci-confirm').disabled = false;
  document.getElementById('btn-ci-confirm').textContent = '📋 Importar ' + clients.length + ' clientes';
  document.getElementById('client-import-overlay').classList.add('show');
}

function closeClientImport() {
  document.getElementById('client-import-overlay').classList.remove('show');
  clientImportData = null;
}

document.getElementById('client-import-overlay').addEventListener('click', function(e) { if (isBackdropClick(e)) closeClientImport(); });

async function confirmClientImport() {
  if (!clientImportData || !clientImportData.length) return;
  var btn = document.getElementById('btn-ci-confirm');
  btn.disabled = true;
  btn.textContent = '⏳ Importando...';

  try {
    var empresas = {};
    clientImportData.forEach(function(c) { if (c.empresa) empresas[c.empresa] = true; });
    var empList = Object.keys(empresas);
    if (empList.length) {
      var delRes = await apiPost({ action: 'deleteClientesPorEmpresa', empresas: empList });
      if (!delRes.ok) throw new Error(delRes.error || 'Error al limpiar clientes existentes');
    }
    var batchSize = 200;
    var total = 0;
    for (var i = 0; i < clientImportData.length; i += batchSize) {
      var batch = clientImportData.slice(i, i + batchSize);
      var result = await apiPost({ action: 'upsertClientesUnicos', items: batch });
      if (!result.ok) throw new Error(result.error || 'Error en la importación');
      total += result.added || 0;
    }
    clientesCache = null;
    await loadAutocompleteData();
    closeClientImport();
    showToast('✅ ' + total + ' clientes importados correctamente');
  } catch (err) {
    showToast('❌ Error: ' + err.message, '#e74c3c');
    btn.disabled = false;
    btn.textContent = '📋 Importar';
  }
}

// ── Auto-load on page open ──
loadFromAPI();
