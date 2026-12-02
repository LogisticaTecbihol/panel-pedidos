// ── State ──
var devoluciones = [];
var editDev = null;
var catalogoProductosDev = [];
var catalogoClientesDev = [];
var devLineas = [];
var tramitarDevLines = [];
var tramitarNewLines = [];
var tramitarDevKey = null;
// true cuando el modal de tramitar se abre sobre una devolución YA tramitada
// solo para registrar la remisión que le falta (ingreso o salida). En ese modo
// el lado ya tramitado queda bloqueado y no se tocan cantidades ni se agregan líneas.
var tramitarModoCompletar = false;
var selectedDevKeys = {};
var devCurrentPage = 1;
var devPageSize = 25;
// Orden por defecto igual que las sub-pestañas Pendientes/Tramitadas:
// fecha desc (solicitudes más recientes primero).
var devDetSort = [{ col: 'fecha', dir: 'desc' }];
var devViewingKey = null;
// Sub-pestaña activa de la lista: 'pendientes' o 'tramitadas' (esta última solo lectura)
var devScope = 'pendientes';
// Remisiones ADICIONALES («↩ Reabrir»): filas de Devoluciones con Tipo_Adicional
// ('Ingreso' | 'Salida') y Linea_Origen_Id = id de la línea original. No son líneas
// de la devolución: no cuentan en «# Prod.», cantidades ni valores del grupo.
var devRemAnuladas = {};   // { 'REM-001': true } — remisiones anuladas (Reportes)
var reabrirDevKey = null;
var reabrirDevLines = [];

function devEsAdicional(r) { return !!(r && r.Tipo_Adicional); }

// Líneas ORIGINALES del grupo (sin las filas de remisión adicional).
// Si por alguna razón solo quedan filas adicionales (la original se borró), se
// devuelven esas para que el grupo no desaparezca.
function devLineasBase(key) {
  var all = devoluciones.filter(function(r) { return devGroupKey(r) === key; });
  var base = all.filter(function(r) { return !devEsAdicional(r); });
  return base.length ? base : all;
}

function devLineasAdicionales(key) {
  return devoluciones.filter(function(r) { return devGroupKey(r) === key && devEsAdicional(r); });
}

// N° de la remisión de una fila adicional (RE para 'Ingreso', RS para 'Salida').
function devRemDeAdicional(r) {
  return String(r.Tipo_Adicional === 'Ingreso' ? (r.Remision_Ingreso || r.Remision || '') : (r.Remision_Salida || '')).trim();
}

// Agrupa las filas adicionales por remisión: [{ tipo, remision, bodega, fecha, anulada, rows }]
// (una remisión puede cubrir varias líneas de producto), en el orden en que se emitieron.
function devRemisionesAdicionales(extras) {
  var map = {}, order = [];
  extras.forEach(function(e) {
    var rem = devRemDeAdicional(e);
    var k = e.Tipo_Adicional + '||' + rem;
    if (!map[k]) {
      var ing = e.Tipo_Adicional === 'Ingreso';
      map[k] = {
        tipo: e.Tipo_Adicional, remision: rem,
        bodega: ing ? (e.Bodega_Ingreso || '') : (e.Bodega_Salida || ''),
        fecha: ing ? (e.Fecha_Ingreso || e.Fecha_Devolucion || '') : (e.Fecha_Salida || ''),
        anulada: !!(rem && devRemAnuladas[rem]), rows: []
      };
      order.push(k);
    }
    map[k].rows.push(e);
  });
  return order.map(function(k) { return map[k]; });
}

// ── Constants ──
function getSiglaDev(n) { return getSigla(n); }
function getSiglaClassDev(n) { return getSiglaClass(n); }

function fmtMoney(v) {
  var n = Number(v) || 0;
  return '$' + n.toLocaleString('es-CO');
}

// ── Sorting ──
// Orden inicial: fecha desc (solicitudes más nuevas primero)
var sortLevelsDev = [
  { id: 'fecha',    dir: 'desc' },
];

var SORT_COLS_DEV = [
  { id:'fecha',      label:'Fecha',       fn: function(r) { return +new Date(r.Fecha||0); } },
  { id:'empresa',    label:'Empresa',     fn: function(r) { return getSiglaDev(r.Empresa); } },
  { id:'cliente',    label:'Cliente',     fn: function(r) { return (r.Cliente||'').toLowerCase(); } },
  { id:'cantidad',   label:'Cantidad',    fn: function(r) { return Number(r.Cantidad)||0; } },
  { id:'valor_total',label:'Valor Total', fn: function(r) { return Number(r.Valor_Total)||0; } },
  { id:'vendedor',   label:'Vendedor',    fn: function(r) { return (r.Vendedor||'').toLowerCase(); } },
];

function toggleSortDev(id, e) {
  var shift = e && e.shiftKey;
  var idx = sortLevelsDev.findIndex(function(l) { return l.id === id; });
  if (shift) { if (idx >= 0) sortLevelsDev.splice(idx, 1); }
  else if (idx >= 0) { if (sortLevelsDev[idx].dir === 'asc') sortLevelsDev[idx].dir = 'desc'; else sortLevelsDev.splice(idx, 1); }
  else { sortLevelsDev.push({ id: id, dir: 'asc' }); }
  renderDevTable();
}

function clearSortDev() { sortLevelsDev = []; renderDevTable(); }

function applySortDev(rows) {
  if (!sortLevelsDev.length) return rows;
  return [].concat(rows).sort(function(a, b) {
    for (var si = 0; si < sortLevelsDev.length; si++) {
      var lvl = sortLevelsDev[si];
      var col = null;
      for (var ci = 0; ci < SORT_COLS_DEV.length; ci++) { if (SORT_COLS_DEV[ci].id === lvl.id) { col = SORT_COLS_DEV[ci]; break; } }
      if (!col) continue;
      var va = col.fn(a), vb = col.fn(b);
      var cmp = typeof va === 'string' ? va.localeCompare(vb, 'es') : va - vb;
      if (cmp !== 0) return lvl.dir === 'asc' ? cmp : -cmp;
    }
    return 0;
  });
}

// ── Load from API ──
async function loadDevoluciones() {
  await _authReady;
  populateEmpresaSelect('f-empresa', 'Todas');
  populateEmpresaSelect('fc-empresa', 'Todas');
  populateEmpresaSelect('fp-empresa', 'Todas');
  populateEmpresaSelect('dev-empresa');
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
    var data = await apiGet('getDevoluciones');
    if (!data.ok) throw new Error(data.error || 'Error desconocido');

    devoluciones = (data.devoluciones || []).map(function(r) {
      if (r.Fecha instanceof Date) r.Fecha = r.Fecha.toISOString().slice(0,10);
      return r;
    });

    // Remisiones anuladas (para marcarlas en el detalle y descontarlas del tope
    // de «↩ Reabrir»). Si falla, el resto de la pantalla sigue funcionando.
    await devCargarAnuladas();

    populateDevFilters();
    renderDevTable();

    loadZone.style.display = 'none';
    mainEl.style.display = 'block';
    if (typeof applyDeepLinkFilters === 'function') applyDeepLinkFilters();
    setSyncStatus('ok', 'Conectado a la nube. Última actualización: ' + new Date().toLocaleTimeString('es-CO'));
    document.getElementById('hdr-status').textContent = '☁️ Supabase · ' + devoluciones.length + ' registros';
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

async function devCargarAnuladas() {
  try {
    var ra = await apiGet('getRemisionesAnuladas', { columns: 'Remision' });
    if (ra && ra.ok) {
      devRemAnuladas = {};
      (ra.remisionesAnuladas || []).forEach(function(x) {
        var n = String(x.Remision || '').trim();
        if (n) devRemAnuladas[n] = true;
      });
    }
  } catch (e) {}
  return devRemAnuladas;
}

async function loadCatalogoDev() {
  try {
    var data = await apiGet('getMaestroProductos');
    if (data.ok) catalogoProductosDev = data.productos || [];
  } catch(e) {}
}

async function loadClientesDev() {
  try {
    var data = await apiGet('getClientesUnicos');
    if (data.ok) catalogoClientesDev = data.clientes || [];
  } catch(e) {}
}

// ── Client search/autocomplete ──
var activeClientAutocompleteDev = null;

function buildClientSearchDev() {
  var inp = document.getElementById('dev-cliente');
  if (!inp || inp._clientSearchBound) return;
  inp._clientSearchBound = true;

  inp.addEventListener('input', function() {
    var q = this.value.toLowerCase().trim();
    closeClientAutocompleteDev();
    if (q.length < 1 || !catalogoClientesDev.length) return;

    var matches = catalogoClientesDev.filter(function(c) {
      return (c.cliente || '').toLowerCase().indexOf(q) >= 0 ||
             (c.nit || '').toLowerCase().indexOf(q) >= 0;
    });

    if (!matches.length) return;

    var list = document.createElement('div');
    list.className = 'autocomplete-list client-autocomplete';
    list.style.cssText = 'position:absolute;z-index:100;background:white;border:1px solid #cbd5e0;border-radius:6px;box-shadow:0 4px 16px rgba(0,0,0,0.12);max-height:220px;overflow-y:auto;width:100%;left:0;top:100%';

    matches.slice(0, 20).forEach(function(c) {
      var item = document.createElement('div');
      item.style.cssText = 'padding:8px 12px;cursor:pointer;font-size:0.82rem;border-bottom:1px solid #f0f4f8';
      var nitLabel = c.nit ? ' <span style="color:#718096;font-size:0.75rem">NIT: ' + escHtml(c.nit) + '</span>' : '';
      var muniLabel = c.municipio ? ' <span style="color:#a0aec0;font-size:0.72rem">· ' + escHtml(c.municipio) + '</span>' : '';
      item.innerHTML = '<span style="font-weight:600">' + escHtml(c.cliente) + '</span>' + nitLabel + muniLabel;
      item.addEventListener('mousedown', function(ev) {
        ev.preventDefault();
        fillClientFields(c);
        closeClientAutocompleteDev();
      });
      item.addEventListener('mouseover', function() { this.style.background = '#f0f8ff'; });
      item.addEventListener('mouseout', function() { this.style.background = 'white'; });
      list.appendChild(item);
    });

    var wrapper = inp.parentElement;
    wrapper.style.position = 'relative';
    wrapper.appendChild(list);
    activeClientAutocompleteDev = list;
  });

  inp.addEventListener('blur', function() {
    setTimeout(closeClientAutocompleteDev, 150);
  });
}

function fillClientFields(c) {
  document.getElementById('dev-cliente').value = c.cliente || '';
  document.getElementById('dev-nit').value = c.nit || '';
  document.getElementById('dev-direccion').value = c.direccion || '';
  document.getElementById('dev-municipio').value = c.municipio || '';
  document.getElementById('dev-departamento').value = c.departamento || '';
  document.getElementById('dev-telefono').value = c.telefono || '';
}

function closeClientAutocompleteDev() {
  document.querySelectorAll('.client-autocomplete').forEach(function(el) { el.remove(); });
  activeClientAutocompleteDev = null;
}

// ── Filters ──
function onDevFilterChange() {
  devCurrentPage = 1;
  renderDevTable();
  var detallePanel = document.getElementById('panel-dev-detalle');
  if (detallePanel && detallePanel.style.display !== 'none') {
    renderDevDetalle();
  }
}

var devFiltersAttached = false;
function populateDevFilters() {
  var productos = [], clientes = [], motivos = [];
  devoluciones.forEach(function(r) {
    if (r.Producto && productos.indexOf(r.Producto) < 0) productos.push(r.Producto);
    if (r.Cliente && clientes.indexOf(r.Cliente) < 0) clientes.push(r.Cliente);
    if (r.Motivo && motivos.indexOf(r.Motivo) < 0) motivos.push(r.Motivo);
  });
  productos.sort();
  clientes.sort();
  motivos.sort();

  var fp = document.getElementById('f-prod');
  fp.innerHTML = '<option value="">Todos</option>' + productos.map(function(p) { return '<option value="' + escHtml(p) + '">' + escHtml(p) + '</option>'; }).join('');

  var fc = document.getElementById('f-cliente');
  fc.innerHTML = '<option value="">Todos</option>' + clientes.map(function(c) { return '<option value="' + escHtml(c) + '">' + escHtml(c) + '</option>'; }).join('');

  var fm = document.getElementById('f-motivo');
  fm.innerHTML = '<option value="">Todos</option>' + motivos.map(function(m) { return '<option value="' + escHtml(m) + '">' + escHtml(m) + '</option>'; }).join('');

  if (!devFiltersAttached) {
    ['f-empresa','f-cliente','f-motivo','f-prod','f-mostrar-historicos'].forEach(function(id) {
      var elDevF = document.getElementById(id);
      if (elDevF) elDevF.addEventListener('change', onDevFilterChange);
    });
    document.getElementById('f-txt').addEventListener('input', debounce(onDevFilterChange, 300));
    devFiltersAttached = true;
  }
}

function filteredDev() {
  var fe = document.getElementById('f-empresa').value;
  var fc = document.getElementById('f-cliente').value;
  var fm = document.getElementById('f-motivo').value;
  var fp = document.getElementById('f-prod').value;
  var ft = document.getElementById('f-txt').value.toLowerCase();
  var fMostrarHistDev = document.getElementById('f-mostrar-historicos');
  var mostrarHistoricosDev = !!(fMostrarHistDev && fMostrarHistDev.checked);
  return devoluciones.filter(function(r) {
    if (!mostrarHistoricosDev && r.Historico) return false;
    if (fe && r.Empresa !== fe) return false;
    if (fc && r.Cliente !== fc) return false;
    if (fm && r.Motivo !== fm) return false;
    if (fp && r.Producto !== fp) return false;
    if (ft) {
      var hay = [r.Cliente, r.Vendedor, r.Producto, r.Presentacion, r.Num_Factura, r.Motivo, r.Observaciones, r.Consecutivo, r.NIT, r.Remision, r.Estado].join(' ').toLowerCase();
      if (hay.indexOf(ft) < 0) return false;
    }
    return true;
  });
}

function clearDevFilters() {
  document.getElementById('f-empresa').value = '';
  document.getElementById('f-cliente').value = '';
  document.getElementById('f-motivo').value = '';
  document.getElementById('f-prod').value = '';
  document.getElementById('f-txt').value = '';
  var fMostrarHistDevClr = document.getElementById('f-mostrar-historicos');
  if (fMostrarHistDevClr) fMostrarHistDevClr.checked = false;
  renderDevTable();
}

// ── Group devoluciones ──
// Clave de agrupación: empresa + cliente + vendedor + fecha.
// Todas las devoluciones (consecutivos) que compartan estos cuatro valores se
// visualizan como una sola fila y se gestionan en bloque.
function devGroupKey(r) {
  return (r.Empresa || '') + '||' + (r.Cliente || '') + '||' + (r.Vendedor || '') + '||' + (r.Fecha || '');
}

function groupDevoluciones(rows) {
  var map = {};
  var order = [];
  rows.forEach(function(r) {
    var key = devGroupKey(r);
    if (!map[key]) {
      map[key] = { head: null, lines: [], extras: [], key: key };
      order.push(key);
    }
    (devEsAdicional(r) ? map[key].extras : map[key].lines).push(r);
  });
  return order.map(function(k) {
    var g = map[k];
    // Una búsqueda por el N° de una remisión adicional deja pasar solo esa fila:
    // las líneas originales del grupo se toman de la lista completa.
    if (!g.lines.length) g.lines = devLineasBase(k);
    g.head = Object.assign({}, g.lines[0]);
    var consecSet = {};
    g.lines.forEach(function(l) { if (l.Consecutivo != null && l.Consecutivo !== '') consecSet[l.Consecutivo] = 1; });
    var consecs = Object.keys(consecSet).sort(function(a, b) { return (Number(a)||0) - (Number(b)||0); });
    g.head._key = k;
    g.head._extras = devLineasAdicionales(k);
    g.head._nProds = g.lines.length;
    g.head._lines = g.lines;
    g.head._totalValor = g.lines.reduce(function(s, l) { return s + (Number(l.Valor_Total)||0); }, 0);
    g.head._totalCant = g.lines.reduce(function(s, l) { return s + (Number(l.Cantidad)||0); }, 0);
    g.head._lineIds = g.lines.map(function(l) { return l.__row || l.id; });
    g.head._estado = g.lines.every(function(l) { return l.Estado === 'Tramitada'; }) ? 'Tramitada' : 'Pendiente';
    g.head._remision = g.lines[0].Remision || '';
    g.head._fechaDevolucion = g.lines[0].Fecha_Devolucion || '';
    g.head._consecutivos = consecs;
    g.head._nConsec = consecs.length;
    return g.head;
  });
}

// ── Render ──
function getSelectedDevCount() {
  return Object.keys(selectedDevKeys).filter(function(k) { return selectedDevKeys[k]; }).length;
}

function toggleSelectAllDev(cb) {
  var grouped = groupDevoluciones(applySortDev(filteredDev()));
  grouped.forEach(function(r) {
    if ((r._estado || 'Pendiente') !== 'Pendiente') return;
    selectedDevKeys[r._key] = cb.checked;
  });
  renderDevTable();
}

function toggleSelectDev(key, checked) {
  selectedDevKeys[key] = checked;
  updateBulkBarDev();
}

function updateBulkBarDev() {
  var count = getSelectedDevCount();
  var bar = document.getElementById('bulk-bar-dev');
  if (!bar) return;
  if (count > 0 && devScope === 'pendientes') {
    bar.style.display = 'flex';
    document.getElementById('bulk-count-dev').textContent = count;
  } else {
    bar.style.display = 'none';
  }
  var selectAllCb = document.getElementById('dev-select-all');
  if (selectAllCb) {
    var grouped = groupDevoluciones(applySortDev(filteredDev()));
    var pendientes = grouped.filter(function(r) { return (r._estado || 'Pendiente') === 'Pendiente'; });
    var selectedPendientes = pendientes.filter(function(r) { return selectedDevKeys[r._key]; }).length;
    selectAllCb.checked = pendientes.length > 0 && selectedPendientes === pendientes.length;
    selectAllCb.indeterminate = selectedPendientes > 0 && selectedPendientes < pendientes.length;
  }
}

function clearSelectionDev() {
  selectedDevKeys = {};
  renderDevTable();
}

function renderDevHeader() {
  var cols = [
    { label: devScope === 'tramitadas' ? '' : '<input type="checkbox" id="dev-select-all" onclick="toggleSelectAllDev(this)" title="Seleccionar todos los pendientes">', id:null },
    { label:'#', id:null },
    { label:'Fecha', id:'fecha' },
    { label:'Empresa', id:'empresa' },
    { label:'Consec.(s)', id:null },
    { label:'Factura', id:null },
    { label:'Cliente', id:'cliente' },
    { label:'Vendedor', id:'vendedor' },
    { label:'# Prod.', id:null },
    { label:'Cant. Total', id:'cantidad' },
    { label:'V. Total', id:'valor_total' },
    { label:'Motivo', id:null },
    { label:'Estado', id:null },
    { label:'Acción', id:null },
  ];
  document.getElementById('t-head-dev').innerHTML = cols.map(function(col) {
    if (!col.id) return '<th>' + col.label + '</th>';
    var lvlIdx = sortLevelsDev.findIndex(function(l) { return l.id === col.id; });
    var active = lvlIdx >= 0;
    var lvl = active ? sortLevelsDev[lvlIdx] : null;
    var dirCls = active ? (lvl.dir === 'asc' ? 'sort-asc' : 'sort-desc') : '';
    var badge = sortLevelsDev.length > 1 && active ? '<span class="sort-badge">' + (lvlIdx+1) + '</span>' : '';
    return '<th class="sortable ' + dirCls + '" onclick="toggleSortDev(\'' + col.id + '\',event)">' + col.label + badge + '<span class="sort-icon"></span></th>';
  }).join('');
  var btn = document.getElementById('btn-clear-sort-dev');
  if (btn) btn.style.display = sortLevelsDev.length ? 'inline-block' : 'none';
}

function renderDevTable() {
  var filtered = filteredDev();
  var grouped = groupDevoluciones(applySortDev(filtered));

  // Ámbito de la sub-pestaña: Pendientes vs Tramitadas
  if (devScope === 'tramitadas') grouped = grouped.filter(function(g) { return (g._estado || 'Pendiente') === 'Tramitada'; });
  else grouped = grouped.filter(function(g) { return (g._estado || 'Pendiente') !== 'Tramitada'; });

  var listTitle = document.getElementById('dev-list-title');
  if (listTitle) listTitle.textContent = devScope === 'tramitadas' ? 'Devoluciones tramitadas (consulta)' : 'Devoluciones pendientes';

  var allGrouped = groupDevoluciones(devoluciones);
  var totalRegs = allGrouped.length;
  var totalValor = devoluciones.reduce(function(s, r) { return s + (Number(r.Valor_Total)||0); }, 0);
  var now = new Date();
  var mesActual = groupDevoluciones(devoluciones.filter(function(r) {
    var d = new Date(r.Fecha);
    return d.getMonth() === now.getMonth() && d.getFullYear() === now.getFullYear();
  })).length;
  var clientesSet = {};
  devoluciones.forEach(function(r) { if (r.Cliente) clientesSet[r.Cliente] = true; });
  var clientesCount = Object.keys(clientesSet).length;

  document.getElementById('s-total').textContent = totalRegs;
  document.getElementById('s-valor').textContent = fmtMoney(totalValor);
  document.getElementById('s-mes').textContent = mesActual;
  document.getElementById('s-clientes').textContent = clientesCount;
  document.getElementById('row-ct-dev').textContent = '(' + grouped.length + ' mostrados)';

  renderDevHeader();

  var totalRows = grouped.length;
  var totalPages = Math.ceil(totalRows / devPageSize) || 1;
  if (devCurrentPage > totalPages) devCurrentPage = totalPages;

  var tbody = document.getElementById('t-body-dev');
  if (!grouped.length) {
    var devEmptyMsg = devScope === 'tramitadas' ? 'No hay devoluciones tramitadas.' : 'No hay devoluciones pendientes.';
    tbody.innerHTML = '<tr><td colspan="14"><div class="empty">' + devEmptyMsg + '</div></td></tr>';
    renderDevPagination(0);
    updateBulkBarDev();
    return;
  }

  var startIdx = (devCurrentPage - 1) * devPageSize;
  var pageRows = grouped.slice(startIdx, startIdx + devPageSize);

  tbody.innerHTML = pageRows.map(function(r, ri) {
    var i = startIdx + ri;
    var keyEsc = escHtml(r._key || '').replace(/&#39;/g, "\\'");
    var estado = r._estado || 'Pendiente';
    var esTramitada = estado === 'Tramitada';
    var estadoBadge = esTramitada
      ? '<span style="background:#d4edda;color:#155724;padding:3px 10px;border-radius:10px;font-size:0.74rem;font-weight:700">Tramitada</span>'
      : '<span style="background:#fff3cd;color:#856404;padding:3px 10px;border-radius:10px;font-size:0.74rem;font-weight:700">Pendiente</span>';
    var tramitarBtn;
    if (!AUTH.canEdit()) {
      tramitarBtn = '';
    } else if (devScope === 'tramitadas') {
      // Solo en la lista de Tramitadas: permitir COMPLETAR la remisión que falta
      var _hasInT = !!(r.Remision_Ingreso || r.Remision);
      var _hasOutT = !!r.Remision_Salida;
      // Las devoluciones de muestras (Muestra_Id) son solo de ingreso: nunca tienen "lado salida" que completar.
      tramitarBtn = (esTramitada && (!_hasInT || !_hasOutT) && r.Muestra_Id == null)
        ? '<button class="btn-edit" onclick="openTramitarDev(\'' + keyEsc + '\')" title="Registrar la remisión que falta" style="background:#e67e22;font-size:0.72rem;padding:4px 8px;border-radius:5px;color:white;border:none;cursor:pointer;font-weight:700">📝 Completar</button>'
        : '';
    } else {
      tramitarBtn = esTramitada
        ? '<button class="btn-edit" onclick="openTramitarDev(\'' + keyEsc + '\')" title="Ver/editar trámite" style="background:#6c757d;font-size:0.72rem;padding:4px 8px;border-radius:5px;color:white;border:none;cursor:pointer;font-weight:700">📝 Editar</button>'
        : '<button class="btn-edit" onclick="openTramitarDev(\'' + keyEsc + '\')" title="Tramitar devolución" style="background:#27ae60;font-size:0.72rem;padding:4px 8px;border-radius:5px;color:white;border:none;cursor:pointer;font-weight:700">📝 Tramitar</button>';
    }
    // «↩ Reabrir»: emitir una remisión de ingreso/salida ADICIONAL sobre una
    // devolución ya tramitada (solo admin / remisionador). No aplica a cargas
    // históricas ni a devoluciones de muestras.
    if (devScope === 'tramitadas' && esTramitada && AUTH.canReabrirDevolucion() && !r.Historico && r.Muestra_Id == null) {
      tramitarBtn += '<button class="btn-edit" onclick="openReabrirDev(\'' + keyEsc + '\')" title="Emitir una remisión de ingreso o salida adicional" style="background:#6b46c1;font-size:0.72rem;padding:4px 8px;border-radius:5px;color:white;border:none;cursor:pointer;font-weight:700">↩ Reabrir</button>';
    }
    var nExtras = devRemisionesAdicionales(r._extras || []).length;
    if (nExtras) {
      estadoBadge += '<div style="font-size:0.68rem;color:#6b46c1;font-weight:700;margin-top:3px" title="Remisiones de ingreso/salida adicionales emitidas con «Reabrir»">+' + nExtras + ' rem. adicional' + (nExtras > 1 ? 'es' : '') + '</div>';
    }
    var checkboxTd = !AUTH.canEdit()
      ? '<td></td>'
      : esTramitada
        ? '<td></td>'
        : '<td style="text-align:center"><input type="checkbox" class="dev-row-cb" data-key="' + keyEsc + '" ' + (selectedDevKeys[r._key] ? 'checked' : '') + ' onchange="toggleSelectDev(\'' + keyEsc + '\',this.checked)"></td>';
    return '<tr' + (selectedDevKeys[r._key] ? ' style="background:#edf7ed"' : '') + '>' +
      checkboxTd +
      '<td style="color:#718096;font-size:0.78rem">' + (i+1) + '</td>' +
      '<td style="white-space:nowrap;font-size:0.78rem">' + fmtDate(r.Fecha) + '</td>' +
      '<td title="' + escHtml(r.Empresa||'') + '"><span class="sigla-badge ' + getSiglaClassDev(r.Empresa) + '">' + escHtml(getSiglaDev(r.Empresa)) + '</span></td>' +
      '<td style="text-align:center;font-weight:600;font-size:0.78rem" title="' + escHtml((r._consecutivos||[]).join(', ')) + '">' + escHtml((r._consecutivos||[]).length ? (r._consecutivos.length > 3 ? r._consecutivos.slice(0,3).join(', ') + ' +' + (r._consecutivos.length-3) : r._consecutivos.join(', ')) : '—') + '</td>' +
      '<td style="font-size:0.78rem">' + escHtml((function(){ var fs={}; (r._lines||[r]).forEach(function(l){ if(l.Num_Factura) fs[l.Num_Factura]=1; }); var k=Object.keys(fs); return k.length ? k.join(', ') : '—'; })()) + '</td>' +
      '<td style="font-weight:600;font-size:0.82rem">' + escHtml(r.Cliente||'—') + '</td>' +
      '<td style="font-size:0.78rem">' + escHtml(r.Vendedor||'—') + '</td>' +
      '<td style="text-align:center"><span style="background:#edf2f7;padding:2px 8px;border-radius:10px;font-weight:700;font-size:0.8rem">' + (r._nProds||0) + '</span></td>' +
      '<td style="text-align:center;font-weight:600">' + (r._totalCant||0) + '</td>' +
      '<td style="text-align:right;font-weight:700;font-size:0.82rem">' + fmtMoney(r._totalValor) + '</td>' +
      '<td style="font-size:0.76rem;max-width:140px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap" title="' + escHtml((function(){ var ms={}; (r._lines||[r]).forEach(function(l){ if(l.Motivo) ms[l.Motivo]=1; }); return Object.keys(ms).join(' · '); })()) + '">' + escHtml((function(){ var ms={}; (r._lines||[r]).forEach(function(l){ if(l.Motivo) ms[l.Motivo]=1; }); var k=Object.keys(ms); return k.length ? k.join(' · ') : '—'; })()) + '</td>' +
      '<td style="text-align:center">' + estadoBadge + '</td>' +
      '<td><div style="display:flex;gap:6px;align-items:center">' +
        '<button class="btn-edit" onclick="viewDevDetail(\'' + keyEsc + '\')" title="Ver detalle" style="background:#3498db;font-size:0.72rem;padding:4px 8px;border-radius:5px;color:white;border:none;cursor:pointer;font-weight:700">📋 Ver</button>' +
        tramitarBtn +
        (AUTH.canDeleteIn('devoluciones') && devScope !== 'tramitadas' ? '<button class="btn-del" onclick="openDeleteDevGroup(\'' + keyEsc + '\')" title="Eliminar devolución">🗑️</button>' : '') +
      '</div></td>' +
    '</tr>';
  }).join('');

  renderDevPagination(totalRows);
  updateBulkBarDev();
}

// ── Detail view modal ──
function viewDevDetail(key) {
  var lines = devLineasBase(key);
  if (!lines.length) return;
  var extrasRems = devRemisionesAdicionales(devLineasAdicionales(key));
  var r = lines[0];

  var consecSet = {}; lines.forEach(function(l) { if (l.Consecutivo != null && l.Consecutivo !== '') consecSet[l.Consecutivo] = 1; });
  var consecList = Object.keys(consecSet).sort(function(a, b) { return (Number(a)||0) - (Number(b)||0); });
  var motivoSet = {}; lines.forEach(function(l) { if (l.Motivo) motivoSet[l.Motivo] = 1; });
  var motivoList = Object.keys(motivoSet);
  var allTramitada = lines.every(function(l) { return l.Estado === 'Tramitada'; });

  function devField(label, val) {
    return '<div><span style="font-weight:700;color:#4a5568;font-size:0.76rem;text-transform:uppercase">' + label + '</span><br>' +
      '<span style="font-size:0.85rem;color:#2d3748">' + escHtml(val || '—') + '</span></div>';
  }
  // devFieldHtml: cuando el valor YA es HTML de confianza (badges), no escapar.
  function devFieldHtml(label, htmlVal) {
    return '<div><span style="font-weight:700;color:#4a5568;font-size:0.76rem;text-transform:uppercase">' + label + '</span><br>' + htmlVal + '</div>';
  }

  var estadoLabel = allTramitada
    ? '<span style="background:#d4edda;color:#155724;padding:2px 8px;border-radius:8px;font-size:0.82rem;font-weight:700">Tramitada</span>'
    : '<span style="background:#fff3cd;color:#856404;padding:2px 8px;border-radius:8px;font-size:0.82rem;font-weight:700">Pendiente</span>';

  var html = '<div style="display:grid;grid-template-columns:1fr 1fr 1fr;gap:10px 24px;margin-bottom:18px;font-size:0.85rem">' +
    devField('Empresa', getSiglaDev(r.Empresa)) +
    devField('Fecha', fmtDate(r.Fecha)) +
    devField('Consecutivo(s)', consecList.length ? consecList.join(', ') : '—') +
    devField('Vendedor', r.Vendedor) +
    devField('Cliente', r.Cliente) +
    devField('NIT', r.NIT) +
    devField('Dirección', r.Direccion) +
    devField('Municipio', r.Municipio) +
    devField('Departamento', r.Departamento) +
    devField('Teléfono', r.Telefono) +
    devField('Motivo', motivoList.length ? motivoList.join(' · ') : '—') +
    devFieldHtml('Estado', estadoLabel) +
    '</div>' +
    (function() {
      var hasIngreso = r.Remision_Ingreso || r.Remision;
      var hasSalida = r.Remision_Salida;
      if (!hasIngreso && !hasSalida) return '';
      var html = '<div style="display:grid;grid-template-columns:1fr 1fr;gap:14px;margin-bottom:18px">';
      var _reBase = r.Remision_Ingreso || r.Remision || '';
      var _rsBase = r.Remision_Salida || '';
      html += '<div style="background:#fff8e1;border:1px solid #ffe082;border-radius:8px;padding:12px 14px">' +
        '<div style="font-weight:700;font-size:0.82rem;color:#e65100;margin-bottom:8px">📥 Remisión de Ingreso</div>' +
        devField('N° Remisión', _reBase + (_reBase && devRemAnuladas[String(_reBase).trim()] ? ' (ANULADA)' : '')) +
        devField('Bodega', r.Bodega_Ingreso || '') +
        devField('Fecha', (r.Fecha_Ingreso || r.Fecha_Devolucion) ? fmtDate(r.Fecha_Ingreso || r.Fecha_Devolucion) : '—') +
        '</div>';
      html += '<div style="background:#e8f5e9;border:1px solid #a5d6a7;border-radius:8px;padding:12px 14px">' +
        '<div style="font-weight:700;font-size:0.82rem;color:#2e7d32;margin-bottom:8px">📤 Remisión de Salida</div>' +
        devField('N° Remisión', _rsBase + (_rsBase && devRemAnuladas[String(_rsBase).trim()] ? ' (ANULADA)' : '')) +
        devField('Bodega', r.Bodega_Salida || '') +
        devField('Fecha', r.Fecha_Salida ? fmtDate(r.Fecha_Salida) : '—') +
        '</div>';
      html += '</div>';
      return html;
    })();

  if (r.Observaciones) {
    html += '<div style="margin-bottom:14px"><div style="font-weight:700;font-size:0.78rem;color:#4a5568;text-transform:uppercase;margin-bottom:4px">Observaciones</div>' +
      '<div style="font-size:0.85rem;color:#2d3748;background:#f7fafc;padding:10px 14px;border-radius:6px">' + escHtml(r.Observaciones || '') + '</div></div>';
  }

  html += '<div style="border-top:1px solid #e2e8f0;padding-top:14px;margin-bottom:10px;display:flex;justify-content:space-between;align-items:center">' +
    '<div style="font-weight:700;font-size:0.84rem;color:#2d3748">📦 Productos (' + lines.length + ')</div>' +
    '</div>';

  html += '<div style="overflow-x:auto"><table style="font-size:0.82rem;width:100%"><thead><tr style="background:#f7fafc">' +
    '<th style="text-align:center">Consec.</th><th>Factura</th><th>Producto</th><th>Presentación</th><th style="text-align:right">Cantidad</th>' +
    '<th style="text-align:right">Cant. Devuelta</th><th style="text-align:right">V. Unitario</th>' +
    '<th style="text-align:right">V. Total</th><th style="width:80px"></th>' +
    '</tr></thead><tbody>';

  var totalValor = 0;
  lines.forEach(function(x) {
    totalValor += Number(x.Valor_Total) || 0;
    html += '<tr>' +
      '<td style="text-align:center;font-weight:600;font-size:0.78rem">' + escHtml(x.Consecutivo || '—') + '</td>' +
      '<td style="font-size:0.78rem">' + escHtml(x.Num_Factura || '—') + '</td>' +
      '<td style="font-weight:600">' + escHtml(x.Producto || '—') + '</td>' +
      '<td>' + escHtml(x.Presentacion || '—') + '</td>' +
      '<td style="text-align:right">' + (x.Cantidad || 0) + '</td>' +
      '<td style="text-align:right">' + escHtml(x.Cant_Entregada || '—') + '</td>' +
      '<td style="text-align:right">' + fmtMoney(x.Valor_Unitario) + '</td>' +
      '<td style="text-align:right;font-weight:700">' + fmtMoney(x.Valor_Total) + '</td>' +
      '<td style="white-space:nowrap">' +
        (AUTH.canEdit() ? '<button class="btn-edit" onclick="closeViewDev();openEditDev(' + x.__row + ')" style="font-size:0.75rem;padding:3px 8px" title="Editar línea">✏️</button> ' : '') +
        (AUTH.canDeleteIn('devoluciones') ? '<button class="btn-del" onclick="closeViewDev();openDeleteDev(0,' + (x.__row||0) + ')" style="font-size:0.75rem;padding:3px 8px" title="Eliminar línea">🗑️</button>' : '') +
      '</td></tr>';
  });

  html += '<tr style="background:#fef9f2;font-weight:700;border-top:2px solid #e2e8f0">' +
    '<td colspan="7" style="text-align:right">TOTAL:</td>' +
    '<td style="text-align:right">' + fmtMoney(totalValor) + '</td><td></td></tr>';
  html += '</tbody></table></div>';

  // Remisiones adicionales emitidas con «↩ Reabrir» (una tarjeta por remisión)
  devExtrasVista = extrasRems;
  if (extrasRems.length) {
    html += '<div style="border-top:1px solid #e2e8f0;padding-top:14px;margin:16px 0 10px;font-weight:700;font-size:0.84rem;color:#6b46c1">↩ Remisiones adicionales (' + extrasRems.length + ')</div>';
    extrasRems.forEach(function(er, ei) {
      var ing = er.tipo === 'Ingreso';
      var f0 = er.rows[0];
      var quien = f0.creado_por_nombre ? ' · Emitida por ' + escHtml(f0.creado_por_nombre) : '';
      html += '<div style="background:' + (ing ? '#fff8e1' : '#e8f5e9') + ';border:1px solid ' + (ing ? '#ffe082' : '#a5d6a7') + ';border-radius:8px;padding:10px 14px;margin-bottom:10px' + (er.anulada ? ';opacity:0.65' : '') + '">' +
        '<div style="display:flex;justify-content:space-between;align-items:center;gap:10px;flex-wrap:wrap;margin-bottom:6px">' +
          '<div style="font-weight:700;font-size:0.82rem;color:' + (ing ? '#e65100' : '#2e7d32') + '">' + (ing ? '📥 Remisión de Ingreso' : '📤 Remisión de Salida') + ' · ' + escHtml(er.remision || '—') +
            (er.anulada ? ' <span style="background:#fed7d7;color:#9b2c2c;padding:1px 8px;border-radius:8px;font-size:0.7rem">ANULADA</span>' : '') + '</div>' +
          '<div style="display:flex;align-items:center;gap:10px"><span style="font-size:0.76rem;color:#4a5568">' + escHtml(er.bodega || '—') + ' · ' + (er.fecha ? fmtDate(er.fecha) : '—') + quien + '</span>' +
          '<button class="btn-cancel" onclick="exportarDevRemisionAdicionalPDF(' + ei + ')" style="font-size:0.72rem;padding:3px 10px">📄 PDF</button></div>' +
        '</div>' +
        '<table style="font-size:0.8rem;width:100%"><thead><tr><th style="text-align:left">Producto</th><th style="text-align:left">Presentación</th><th style="text-align:right">' + (ing ? 'Cant. Devuelta' : 'Cant. Repuesta') + '</th></tr></thead><tbody>' +
        er.rows.map(function(x) {
          return '<tr><td style="font-weight:600">' + escHtml(x.Producto || '—') + '</td><td>' + escHtml(x.Presentacion || '—') + '</td><td style="text-align:right;font-weight:700">' + (Number(x.Cant_Entregada) || 0) + '</td></tr>';
        }).join('') +
        '</tbody></table>' +
        (f0.Observaciones ? '<div style="font-size:0.78rem;color:#4a5568;margin-top:6px">📝 ' + escHtml(f0.Observaciones) + '</div>' : '') +
      '</div>';
    });
  }

  html += devAdjuntosSeccionHtml(consecList);
  html += _auditoriaHtml(lines, false);

  document.getElementById('view-dev-meta').innerHTML =
    '<span>📋 Consec: ' + escHtml(consecList.length ? consecList.join(', ') : '—') + '</span>' +
    '<span>📅 ' + fmtDate(r.Fecha) + '</span>' +
    '<span>👤 ' + escHtml(r.Cliente || '—') + '</span>';

  document.getElementById('view-dev-body').innerHTML = html;
  document.getElementById('view-dev-overlay').classList.add('show');

  devViewingKey = key;
  initDevDropzone();
  loadDevAdjuntos();
  var btnIn = document.getElementById('btn-dev-rem-ingreso');
  var btnOut = document.getElementById('btn-dev-rem-salida');
  var sendIn = document.getElementById('btn-dev-send-ingreso');
  var sendOut = document.getElementById('btn-dev-send-salida');
  var hasIn = !!(r.Remision_Ingreso || r.Remision);
  var hasOut = !!r.Remision_Salida;
  if (btnIn) btnIn.style.display = hasIn ? 'inline-block' : 'none';
  if (btnOut) btnOut.style.display = hasOut ? 'inline-block' : 'none';
  if (sendIn) sendIn.style.display = 'none';
  if (sendOut) sendOut.style.display = 'none';

  // Botón para completar la remisión faltante (solo si ya está tramitada y falta un lado)
  var btnCompletarDev = document.getElementById('btn-dev-completar');
  if (btnCompletarDev) {
    btnCompletarDev.style.display = (AUTH.canEdit() && allTramitada && (!hasIn || !hasOut) && r.Muestra_Id == null)
      ? 'inline-block' : 'none';
  }
  // Botón «↩ Reabrir»: remisión de ingreso/salida adicional (admin / remisionador)
  var btnReabrirDev = document.getElementById('btn-dev-reabrir');
  if (btnReabrirDev) {
    btnReabrirDev.style.display = (AUTH.canReabrirDevolucion() && allTramitada && !r.Historico && r.Muestra_Id == null)
      ? 'inline-block' : 'none';
  }

  if (typeof NOTIF !== 'undefined' && NOTIF.verificarBtn) {
    var _cDev = r.Consecutivo || '';
    var _remIng = (r.Remision_Ingreso || r.Remision || '').trim();
    var _remSal = (r.Remision_Salida || '').trim();
    var _btnSolDev = document.querySelector('#view-dev-overlay button[onclick*="exportarDevSolicitudPDF"]');
    if (_btnSolDev) {
      _btnSolDev.disabled = false; _btnSolDev.style.opacity = ''; _btnSolDev.style.cursor = '';
      _btnSolDev.textContent = '📨 Enviar Solicitud';
      if (_cDev) NOTIF.verificarBtn(_btnSolDev, 'devoluciones', _cDev);
    }
    if (sendIn) {
      sendIn.disabled = false; sendIn.style.opacity = ''; sendIn.style.cursor = '';
      sendIn.textContent = '📨 Enviar Ingreso';
      if (_remIng) NOTIF.verificarBtn(sendIn, 'devoluciones', _cDev + ' · Rem ' + _remIng);
    }
    if (sendOut) {
      sendOut.disabled = false; sendOut.style.opacity = ''; sendOut.style.cursor = '';
      sendOut.textContent = '📨 Enviar Salida';
      if (_remSal) NOTIF.verificarBtn(sendOut, 'devoluciones', _cDev + ' · Rem ' + _remSal);
    }
  }
}

function closeViewDev() {
  document.getElementById('view-dev-overlay').classList.remove('show');
  devViewingKey = null;
}

// ── Archivos de soporte (Supabase Storage, bucket privado devoluciones-adjuntos) ──
// Se eligen en el formulario «Registrar Devolución» (js/adjuntos-soporte.js, se suben al guardar) y aquí se ven, descargan,
// agregan y eliminan. Un grupo del listado (misma empresa/cliente/vendedor/fecha) puede tener varios consecutivos: cada uno
// tiene su carpeta y se listan todas. Mismo esquema de carpeta que Cambios (camAdjuntoFolder).
var DEV_ADJUNTOS_BUCKET = 'devoluciones-adjuntos';
var devSoporte = aspCrear('dev-soporte');
var devAdjuntosVista = [];   // archivos del detalle abierto: [{ path, name, ext, consec, size }]

function devAdjuntoFolder(empresa, consecutivo, cliente) {
  var emp = getSiglaDev(empresa).replace(/[^a-zA-Z0-9_-]/g, '_');
  return emp + '/' + consecutivo + '_' + String(cliente || '').replace(/[^a-zA-Z0-9_-]/g, '_').substring(0, 40);
}

// Consecutivos distintos de las líneas, de menor a mayor.
function devConsecutivosDe(lines) {
  var set = {};
  lines.forEach(function(l) { if (l.Consecutivo != null && l.Consecutivo !== '') set[l.Consecutivo] = 1; });
  return Object.keys(set).sort(function(a, b) { return (Number(a)||0) - (Number(b)||0); });
}

function devAdjuntosSeccionHtml(consecList) {
  var puede = AUTH.canEdit() && consecList.length > 0;
  return '<div class="adjuntos-section" id="dev-adjuntos-section">' +
    '<div class="adjuntos-header">' +
      '<h4>📎 Archivos de soporte <span class="adjuntos-count" id="dev-adjuntos-count"></span></h4>' +
      (puede ? '<button class="btn-adjuntar" onclick="document.getElementById(\'dev-adjunto-input\').click()">📤 Adjuntar archivos</button>' : '') +
    '</div>' +
    '<div class="adjuntos-list" id="dev-adjuntos-list"><div class="adjuntos-loading">Cargando adjuntos...</div></div>' +
    (puede && consecList.length > 1
      ? '<div style="margin-top:8px;font-size:0.76rem;color:#4a5568">Adjuntar al consecutivo: <select class="ef" id="dev-adjunto-consec" style="width:auto;padding:3px 8px;display:inline-block">' +
          consecList.map(function(c) { return '<option value="' + escHtml(c) + '">' + escHtml(c) + '</option>'; }).join('') + '</select></div>'
      : '') +
    (puede ? '<div class="adjunto-dropzone" id="dev-adjunto-dropzone" onclick="document.getElementById(\'dev-adjunto-input\').click()">' +
      'Arrastra archivos aquí o haz clic para seleccionar · PDF, JPG, PNG, WEBP (máx. ' + (ASP_MAX_BYTES / 1048576) + ' MB c/u)' +
      '<input type="file" id="dev-adjunto-input" multiple accept="' + ASP_ACCEPT + '" onclick="event.stopPropagation()" onchange="handleDevAdjuntoUpload(Array.prototype.slice.call(this.files));this.value=\'\'">' +
    '</div>' : '') +
    '<div class="adjunto-upload-progress" id="dev-adjunto-progress">' +
      '<div class="prog-bar"><div class="prog-fill" id="dev-adjunto-prog-fill" style="width:0%"></div></div>' +
      '<div class="prog-text" id="dev-adjunto-prog-text">Subiendo...</div>' +
    '</div>' +
  '</div>';
}

async function loadDevAdjuntos() {
  var key = devViewingKey;
  var listEl = document.getElementById('dev-adjuntos-list');
  var countEl = document.getElementById('dev-adjuntos-count');
  if (!key || !listEl) return;
  var lines = devLineasBase(key);
  if (!lines.length) return;
  var r = lines[0];
  var consecs = devConsecutivosDe(lines);
  if (!consecs.length) {
    devAdjuntosVista = [];
    listEl.innerHTML = '<div class="adjuntos-empty">Esta solicitud no tiene consecutivo: no se pueden adjuntar archivos</div>';
    return;
  }

  var grupos = await Promise.all(consecs.map(function(c) {
    var folder = devAdjuntoFolder(r.Empresa, c, r.Cliente);
    return _sb.storage.from(DEV_ADJUNTOS_BUCKET).list(folder, { limit: 100 }).then(function(res) {
      return {
        error: res.error,
        files: (res.data || []).filter(function(f) { return f.name && f.id; }).map(function(f) {
          return { path: folder + '/' + f.name, name: f.name, ext: aspExtension(f.name), consec: c, size: f.metadata && f.metadata.size };
        })
      };
    });
  }));
  if (devViewingKey !== key) return;   // se cerró o cambió el detalle mientras cargaba

  var fallo = grupos.filter(function(g) { return g.error; })[0];
  if (fallo) {
    devAdjuntosVista = [];
    listEl.innerHTML = '<div class="adjuntos-empty">No se pudieron cargar los archivos: ' + escHtml(fallo.error.message) + '</div>';
    if (countEl) countEl.textContent = '';
    return;
  }
  devAdjuntosVista = [].concat.apply([], grupos.map(function(g) { return g.files; }));
  if (!devAdjuntosVista.length) {
    listEl.innerHTML = '<div class="adjuntos-empty">Sin archivos adjuntos</div>';
    if (countEl) countEl.textContent = '';
    return;
  }
  if (countEl) countEl.textContent = '(' + devAdjuntosVista.length + ')';
  listEl.innerHTML = devAdjuntosVista.map(function(a, i) {
    return '<div class="adjunto-item">' +
      '<div class="adjunto-icon">' + (a.ext === 'pdf' ? '📄' : '🖼️') + '</div>' +
      '<div class="adjunto-info">' +
        '<div class="adjunto-name" title="' + escHtml(aspNombreVisible(a.name)) + '">' + escHtml(aspNombreVisible(a.name)) +
          (consecs.length > 1 ? '<span class="adjunto-consec">Consec. ' + escHtml(a.consec) + '</span>' : '') + '</div>' +
        '<div class="adjunto-meta">' + a.ext.toUpperCase() + (a.size ? ' · ' + aspTamano(a.size) : '') + '</div>' +
      '</div>' +
      '<div class="adjunto-actions">' +
        '<button class="btn-adj-ver" onclick="previewDevAdjunto(' + i + ')">👁 Ver</button>' +
        '<button class="btn-adj-ver" onclick="downloadDevAdjunto(' + i + ')">⬇ Descargar</button>' +
        (AUTH.canUploadAdjuntos() ? '<button class="btn-adj-del" onclick="deleteDevAdjunto(' + i + ')">🗑️</button>' : '') +
      '</div>' +
    '</div>';
  }).join('');
}

// Sube los archivos elegidos desde el detalle (varios a la vez) a la carpeta del consecutivo indicado.
async function handleDevAdjuntoUpload(files) {
  var key = devViewingKey;
  if (!key) return;
  var lines = devLineasBase(key);
  if (!lines.length) return;
  var r = lines[0];
  var selEl = document.getElementById('dev-adjunto-consec');
  var consec = selEl ? selEl.value : devConsecutivosDe(lines)[0];
  if (!consec) return;

  var f = aspFiltrar(files, 0, null);
  aspAvisar(f.msgs);
  if (!f.ok.length) return;

  var progWrap = document.getElementById('dev-adjunto-progress');
  var progFill = document.getElementById('dev-adjunto-prog-fill');
  var progText = document.getElementById('dev-adjunto-prog-text');
  if (progWrap) progWrap.style.display = 'block';
  if (progFill) progFill.style.width = '30%';
  var res = await aspSubir(DEV_ADJUNTOS_BUCKET, devAdjuntoFolder(r.Empresa, consec, r.Cliente), f.ok, function(n, total, nombre) {
    if (progFill) progFill.style.width = Math.round(30 + 60 * (n - 1) / total) + '%';
    if (progText) progText.textContent = 'Subiendo ' + n + ' de ' + total + ': ' + nombre + '...';
  });
  if (progFill) progFill.style.width = '100%';
  if (progText) progText.textContent = 'Listo';
  setTimeout(function() { if (progWrap) progWrap.style.display = 'none'; if (progFill) progFill.style.width = '0%'; }, 1200);

  if (res.fallos.length) {
    showToast('⚠️ ' + (res.subidos ? res.subidos + ' archivo(s) subido(s), pero ' : '') + 'no se pudo subir: ' +
      res.fallos.map(function(x) { return '«' + x.nombre + '» (' + x.error + ')'; }).join(', '), '#e67e22', 9000);
  } else {
    showToast(res.subidos === 1 ? 'Archivo adjuntado correctamente' : res.subidos + ' archivos adjuntados correctamente', '#27ae60');
  }
  await loadDevAdjuntos();
}

// Bucket privado: siempre URL firmada (1 h). «descargar» fuerza la descarga con el nombre original.
async function devAdjuntoUrl(a, descargar) {
  var res = await _sb.storage.from(DEV_ADJUNTOS_BUCKET).createSignedUrl(a.path, 3600, descargar ? { download: aspNombreVisible(a.name) } : undefined);
  return res.data && res.data.signedUrl;
}

async function previewDevAdjunto(i) {
  var a = devAdjuntosVista[i];
  if (!a) return;
  var url = await devAdjuntoUrl(a, false);
  if (!url) { showToast('No se pudo obtener el archivo', '#e74c3c'); return; }
  var contentEl = document.getElementById('dev-adjunto-preview-content');
  contentEl.innerHTML = '';
  if (a.ext === 'pdf') {
    var fr = document.createElement('iframe');
    fr.src = url;
    contentEl.appendChild(fr);
  } else {
    var im = document.createElement('img');
    im.src = url;
    im.alt = 'Vista previa';
    contentEl.appendChild(im);
  }
  document.getElementById('dev-adjunto-preview-overlay').classList.add('show');
}

function closeDevAdjuntoPreview() {
  document.getElementById('dev-adjunto-preview-overlay').classList.remove('show');
  document.getElementById('dev-adjunto-preview-content').innerHTML = '';
}

async function downloadDevAdjunto(i) {
  var a = devAdjuntosVista[i];
  if (!a) return;
  var url = await devAdjuntoUrl(a, true);
  if (!url) { showToast('No se pudo obtener el archivo', '#e74c3c'); return; }
  var l = document.createElement('a');
  l.href = url;
  l.download = aspNombreVisible(a.name);
  document.body.appendChild(l);
  l.click();
  document.body.removeChild(l);
}

async function deleteDevAdjunto(i) {
  var a = devAdjuntosVista[i];
  if (!a) return;
  if (!confirm('¿Eliminar este archivo adjunto?')) return;
  var res = await _sb.storage.from(DEV_ADJUNTOS_BUCKET).remove([a.path]);
  if (res.error) { showToast('Error al eliminar: ' + res.error.message, '#e74c3c'); return; }
  // Storage no da error cuando una política impide borrar: simplemente no devuelve el objeto
  if (!res.data || !res.data.length) { showToast('No se pudo eliminar el archivo (sin permiso)', '#e74c3c'); return; }
  showToast('Archivo eliminado', '#e67e22');
  await loadDevAdjuntos();
}

function initDevDropzone() {
  var dz = document.getElementById('dev-adjunto-dropzone');
  if (!dz) return;
  dz.addEventListener('dragover', function(e) { e.preventDefault(); dz.classList.add('drag-over'); });
  dz.addEventListener('dragleave', function() { dz.classList.remove('drag-over'); });
  dz.addEventListener('drop', function(e) {
    e.preventDefault();
    dz.classList.remove('drag-over');
    if (e.dataTransfer && e.dataTransfer.files) handleDevAdjuntoUpload(Array.prototype.slice.call(e.dataTransfer.files));
  });
}

var devExtrasVista = [];

// Abre «↩ Reabrir» desde la vista de detalle
function openReabrirDesdeDetalle() {
  var key = devViewingKey;
  if (!key) return;
  closeViewDev();
  openReabrirDev(key);
}

// Abre el modal de tramitar en modo "completar" desde la vista de detalle
function openCompletarDesdeDetalle() {
  var key = devViewingKey;
  if (!key) return;
  closeViewDev();
  openTramitarDev(key);
}

// ── PDF Export (Devoluciones) ──
function _devViewContext() {
  if (!devViewingKey) { showToast('No hay devolución seleccionada.', '#e67e22'); return null; }
  if (typeof window.jspdf === 'undefined' || !window.jspdf.jsPDF) {
    showToast('El generador de PDF aún no está listo. Intenta de nuevo en unos segundos.', '#e67e22');
    return null;
  }
  if (typeof generarRemisionPDF !== 'function') {
    showToast('Módulo de remisión no cargado.', '#e74c3c');
    return null;
  }
  var lines = devLineasBase(devViewingKey);
  if (!lines.length) { showToast('Devolución no encontrada.', '#e74c3c'); return null; }
  return { head: lines[0], lines: lines };
}

// PDF de una remisión ADICIONAL (índice dentro de devExtrasVista, armado en viewDevDetail)
function exportarDevRemisionAdicionalPDF(idx) {
  var ctx = _devViewContext();
  if (!ctx) return;
  var er = devExtrasVista[idx];
  if (!er) { showToast('Remisión adicional no encontrada.', '#e74c3c'); return; }
  var head = ctx.head;
  var esIngreso = er.tipo === 'Ingreso';
  var entregas = _devEntregas(er.rows, true);
  if (!entregas.length) { showToast('No hay productos para incluir en la remisión.', '#e67e22'); return; }
  generarRemisionPDF({
    empresa: head.Empresa || '',
    consecutivo: head.Consecutivo || '',
    doc_title: esIngreso ? 'REMISION DE INGRESO' : 'REMISION DE SALIDA',
    ref_label: 'Devolucion',
    date_label: 'Fecha remision',
    fecha_entrega: er.fecha || '',
    remision: er.remision,
    cliente: head.Cliente || '',
    nit: head.NIT || '',
    telefono: head.Telefono || '',
    comercial: head.Vendedor || '',
    municipio: head.Municipio || '',
    departamento: head.Departamento || '',
    direccion: head.Direccion || '',
    left_fields: [['Cliente', head.Cliente || ''], ['NIT', head.NIT || ''], ['Vendedor', head.Vendedor || ''], ['Telefono', head.Telefono || '']],
    right_fields: [['Direccion', head.Direccion || ''], ['Municipio', head.Municipio || ''], ['Departamento', head.Departamento || ''], ['Bodega', er.bodega || '']],
    // La nota de una remisión adicional se guarda en sus propias filas (no en la devolución original).
    observaciones: (er.rows && er.rows[0] && er.rows[0].Observaciones) || '',
    entregas: entregas,
    qty_header: esIngreso ? 'Cant. Devuelta' : 'Cant. Repuesta',
    file_prefix: esIngreso ? 'Remision_Ingreso_Devolucion' : 'Remision_Salida_Devolucion'
  });
}

function _devEntregas(lines, useEntregada) {
  return lines.map(function(x) {
    var cant;
    if (useEntregada) {
      cant = Number(x.Cant_Entregada) || 0;
    } else {
      cant = Number(x.Cantidad) || 0;
    }
    return {
      producto: x.Producto || '',
      presentacion: x.Presentacion || '',
      cantidad: cant,
      valor_unitario: Number(x.Valor_Unitario) || 0,
      valor_total: Number(x.Valor_Total) || 0,
      bonificado: 'No'
    };
  }).filter(function(p) { return useEntregada ? p.cantidad > 0 : ((p.cantidad || 0) > 0 || p.producto); });
}

function _dataDevSolicitud(ctx) {
  var head = ctx.head;
  var entregas = _devEntregas(ctx.lines, false);
  if (!entregas.length) return null;
  var facturas = (function() {
    var fs = {};
    ctx.lines.forEach(function(l) { if (l.Num_Factura) fs[l.Num_Factura] = 1; });
    return Object.keys(fs).join(', ');
  })();
  var left = [
    ['Cliente', head.Cliente || ''],
    ['NIT', head.NIT || ''],
    ['Vendedor', head.Vendedor || ''],
    ['Telefono', head.Telefono || ''],
    ['Municipio', head.Municipio || ''],
    ['Departamento', head.Departamento || '']
  ];
  var right = [
    ['Direccion', head.Direccion || ''],
    ['Factura(s)', facturas || ''],
    ['Motivo', head.Motivo || ''],
    ['Observaciones', head.Observaciones || '']
  ];
  return {
    empresa: head.Empresa || '',
    consecutivo: head.Consecutivo || '',
    doc_title: 'DEVOLUCION',
    doc_number: head.Consecutivo || '',
    ref_label: '',
    date_label: 'Fecha solicitud',
    fecha_entrega: head.Fecha || '',
    remision: '',
    left_fields: left,
    right_fields: right,
    entregas: entregas,
    qty_header: 'Cantidad',
    show_valores: true,
    copies: [''],
    hide_signatures: true,
    file_prefix: 'Solicitud_Devolucion'
  };
}

// Agrega la solicitud de devolución al final del PDF de remisiones que va a contabilidad (lo mismo que
// hace el botón «📨 Enviar Ingreso / Salida»). Si no se puede armar, el PDF sale solo con las remisiones:
// lo indispensable es que la remisión llegue.
function _devAgregarSolicitudPDF(doc, head, lines) {
  if (!doc || !lines || !lines.length) return false;
  try {
    var sd = _dataDevSolicitud({ head: head || lines[0], lines: lines });
    if (!sd) return false;
    generarRemisionPDF(Object.assign({}, sd, { return_doc: true, _doc: doc }));
    return true;
  } catch (e) {
    console.error('No se pudo agregar la solicitud de devolución al PDF', e);
    return false;
  }
}

function exportarDevSolicitudPDF(opts) {
  opts = opts || {};
  var ctx = _devViewContext();
  if (!ctx) return;
  var head = ctx.head;
  var data = _dataDevSolicitud(ctx);
  if (!data) { showToast('No hay productos para incluir en la solicitud.', '#e67e22'); return; }
  if (opts.share) {
    enviarRemisionPDF(data, {
      modulo: 'devoluciones',
      referencia: head.Consecutivo || '',
      titulo: 'Solicitud devolución #' + (head.Consecutivo || '') + ' — ' + (head.Cliente || 'sin cliente'),
      triggerBtn: opts.triggerBtn || null
    });
    return;
  }
  generarRemisionPDF(data);
}

function exportarDevRemisionPDF(tipo, opts) {
  opts = opts || {};
  var ctx = _devViewContext();
  if (!ctx) return;
  var head = ctx.head;
  var esIngreso = tipo === 'ingreso';
  var remision = esIngreso ? (head.Remision_Ingreso || head.Remision || '') : (head.Remision_Salida || '');
  var bodega = esIngreso ? (head.Bodega_Ingreso || '') : (head.Bodega_Salida || '');
  var fechaRem = esIngreso ? (head.Fecha_Ingreso || head.Fecha_Devolucion || '') : (head.Fecha_Salida || '');
  if (!remision) {
    showToast('Esta devolución no tiene remisión de ' + tipo + ' registrada.', '#e67e22');
    return;
  }
  var entregas = _devEntregas(ctx.lines, true);
  if (!entregas.length) { showToast('No hay productos para incluir en la remisión.', '#e67e22'); return; }

  var left = [
    ['Cliente', head.Cliente || ''],
    ['NIT', head.NIT || ''],
    ['Vendedor', head.Vendedor || ''],
    ['Telefono', head.Telefono || '']
  ];
  var right = [
    ['Direccion', head.Direccion || ''],
    ['Municipio', head.Municipio || ''],
    ['Departamento', head.Departamento || ''],
    ['Bodega', bodega || '']
  ];

  var data = {
    empresa: head.Empresa || '',
    consecutivo: head.Consecutivo || '',
    doc_title: esIngreso ? 'REMISION DE INGRESO' : 'REMISION DE SALIDA',
    ref_label: 'Devolucion',
    date_label: 'Fecha remision',
    fecha_entrega: fechaRem || '',
    remision: remision,
    cliente: head.Cliente || '',
    nit: head.NIT || '',
    telefono: head.Telefono || '',
    comercial: head.Vendedor || '',
    municipio: head.Municipio || '',
    departamento: head.Departamento || '',
    direccion: head.Direccion || '',
    left_fields: left,
    right_fields: right,
    observaciones: head.Observaciones || '',
    entregas: entregas,
    qty_header: 'Cant. Devuelta',
    file_prefix: esIngreso ? 'Remision_Ingreso_Devolucion' : 'Remision_Salida_Devolucion'
  };
  if (opts.share) {
    if (typeof NOTIF === 'undefined' || !NOTIF.openModalEnviar) {
      showToast('Módulo de notificaciones no cargado.', '#e74c3c'); return;
    }
    var solicitudData = _dataDevSolicitud(ctx);
    NOTIF.openModalEnviar({
      modulo: 'devoluciones',
      referencia: (head.Consecutivo || '') + ' · Rem ' + remision,
      titulo: 'Remisión ' + (esIngreso ? 'ingreso' : 'salida') + ' devolución #' + remision,
      empresa: head.Empresa || '',
      triggerBtn: opts.triggerBtn || null,
      buildDoc: function() {
        var r = generarRemisionPDF(Object.assign({}, data, { return_doc: true, copies: ['COPIA - CONTABILIDAD'] }));
        if (!r) return null;
        var doc = r.doc;
        if (solicitudData) {
          generarRemisionPDF(Object.assign({}, solicitudData, { return_doc: true, _doc: doc }));
        }
        return doc;
      }
    });
    return;
  }
  generarRemisionPDF(data);
}

document.getElementById('view-dev-overlay').addEventListener('click', function(e) { if (isBackdropClick(e)) closeViewDev(); });

// ── Delete group ──
function openDeleteDevGroup(key) {
  var lines = devoluciones.filter(function(r) {
    return devGroupKey(r) === key;
  });
  if (!lines.length) return;
  if (lines.some(devEsAdicional)) {
    showToast('Esta devolución tiene remisiones adicionales y no se puede eliminar completa.', '#e67e22');
    return;
  }
  var r = lines[0];
  var consecSetD = {}; lines.forEach(function(l) { if (l.Consecutivo != null && l.Consecutivo !== '') consecSetD[l.Consecutivo] = 1; });
  var consecListD = Object.keys(consecSetD).sort(function(a, b) { return (Number(a)||0) - (Number(b)||0); });
  deleteDevGroupIds = lines.map(function(l) { return l.__row || l.id; });
  document.getElementById('del-dev-msg').textContent = '¿Eliminar esta devolución completa?';
  document.getElementById('del-dev-detail').innerHTML =
    'Cliente: <strong>' + escHtml(r.Cliente||'—') + '</strong> · Fecha: <strong>' + fmtDate(r.Fecha) + '</strong><br>' +
    'Consec(s): <strong>' + escHtml(consecListD.length ? consecListD.join(', ') : '—') + '</strong> · Vendedor: <strong>' + escHtml(r.Vendedor||'—') + '</strong><br>' +
    'Productos: ' + lines.length + ' · Valor: ' + fmtMoney(lines.reduce(function(s,l){return s+(Number(l.Valor_Total)||0);},0)) + '<br><br>' +
    '<span style="color:#e74c3c;font-weight:700">Se eliminarán ' + lines.length + ' registro(s) de la base de datos.</span>';
  document.getElementById('btn-del-dev-confirm').disabled = false;
  document.getElementById('btn-del-dev-confirm').textContent = '🗑️ Sí, eliminar';
  document.getElementById('delete-dev-overlay').classList.add('show');
}

var deleteDevGroupIds = null;

// ── Product search/autocomplete ──
var activeAutocompleteDev = null;

// Se posiciona con position:fixed y se cuelga de document.body para que la
// lista no quede recortada por los contenedores overflow-x:auto de las
// tablas ni por el scroll interno del modal (.mbody).
function _positionAcDropdownDev(inp, list, minWidth) {
  var rect = inp.getBoundingClientRect();
  var vw = window.innerWidth, vh = window.innerHeight;
  var width = Math.max(rect.width, minWidth || 0);
  var left = Math.min(rect.left, vw - width - 8);
  if (left < 8) left = 8;
  list.style.left = left + 'px';
  list.style.width = width + 'px';
  var spaceBelow = vh - rect.bottom - 12;
  var spaceAbove = rect.top - 12;
  if (spaceBelow < 160 && spaceAbove > spaceBelow) {
    list.style.top = '';
    list.style.bottom = (vh - rect.top + 4) + 'px';
    list.style.maxHeight = Math.max(Math.min(320, spaceAbove), 100) + 'px';
  } else {
    list.style.bottom = '';
    list.style.top = (rect.bottom + 4) + 'px';
    list.style.maxHeight = Math.max(Math.min(320, spaceBelow), 100) + 'px';
  }
}

function buildProductSearchDev(lineIdx) {
  var inp = document.querySelector('.dev-prod-search[data-line="' + lineIdx + '"]');
  if (!inp) return;

  inp.addEventListener('input', function() {
    var q = this.value.toLowerCase().trim();
    var empSel = document.getElementById('dev-empresa').value;
    closeAllAutocompleteDev();
    if (q.length < 1) return;

    var matches = catalogoProductosDev.filter(function(p) {
      var matchName = (p.producto||'').toLowerCase().indexOf(q) >= 0;
      var matchEmp = !empSel || !p.empresa || p.empresa === empSel;
      return matchName && matchEmp;
    });

    var seen = {};
    matches = matches.filter(function(p) {
      var key = p.producto + '||' + p.presentacion;
      if (seen[key]) return false;
      seen[key] = true;
      return true;
    });

    if (!matches.length) return;

    var list = document.createElement('div');
    list.className = 'autocomplete-list';
    list.style.cssText = 'position:fixed;z-index:2000;background:white;border:1px solid #cbd5e0;border-radius:6px;box-shadow:0 4px 16px rgba(0,0,0,0.12);overflow-y:auto';

    matches.slice(0, 15).forEach(function(p) {
      var item = document.createElement('div');
      item.style.cssText = 'padding:8px 12px;cursor:pointer;font-size:0.84rem;border-bottom:1px solid #f0f4f8;display:flex;justify-content:space-between;align-items:center;gap:16px';
      item.innerHTML = '<span style="font-weight:600;white-space:nowrap;overflow:hidden;text-overflow:ellipsis">' + escHtml(p.producto||'') + '</span><span style="color:#718096;font-size:0.76rem;white-space:nowrap;flex-shrink:0">' + escHtml(p.presentacion||'') + '</span>';
      item.addEventListener('mousedown', function(ev) {
        ev.preventDefault();
        inp.value = p.producto;
        var presInp = document.querySelector('.dev-pres[data-line="' + lineIdx + '"]');
        if (presInp) presInp.value = p.presentacion || '';
        devLineas[lineIdx].Producto = p.producto;
        devLineas[lineIdx].Presentacion = p.presentacion || '';
        closeAllAutocompleteDev();
      });
      item.addEventListener('mouseover', function() { this.style.background = '#f0f8ff'; });
      item.addEventListener('mouseout', function() { this.style.background = 'white'; });
      list.appendChild(item);
    });

    document.body.appendChild(list);
    _positionAcDropdownDev(inp, list, 460);
    activeAutocompleteDev = list;
  });

  inp.addEventListener('blur', function() {
    setTimeout(closeAllAutocompleteDev, 150);
  });
}

function closeAllAutocompleteDev() {
  document.querySelectorAll('.autocomplete-list').forEach(function(el) { el.remove(); });
  activeAutocompleteDev = null;
}
window.addEventListener('scroll', closeAllAutocompleteDev, true);
window.addEventListener('resize', closeAllAutocompleteDev);

// ── Render line rows in modal ──
function updateDevTotal() {
  var total = 0;
  devLineas.forEach(function(l) { total += (Number(l.Valor_Total)||0); });
  var el = document.getElementById('dev-total-display');
  if (el) el.textContent = fmtMoney(total);
}

function calcLineTotal(i) {
  var cant = Number(devLineas[i].Cantidad) || 0;
  var vunit = Number(devLineas[i].Valor_Unitario) || 0;
  devLineas[i].Valor_Total = cant * vunit;
  var vtEl = document.querySelector('.dev-vtotal[data-line="' + i + '"]');
  if (vtEl) vtEl.textContent = fmtMoney(devLineas[i].Valor_Total);
  updateDevTotal();
}

function renderDevLines() {
  var tbody = document.getElementById('dev-lines');
  tbody.innerHTML = devLineas.map(function(l, i) {
    return '<tr>' +
      '<td style="color:#a0aec0;font-size:0.74rem">' + (i+1) + '</td>' +
      '<td><input class="ef dev-factura" data-line="' + i + '" type="text" value="' + ((l.Num_Factura||'').replace(/"/g,'&quot;')) + '" placeholder="FV..." style="width:100px"></td>' +
      '<td style="position:relative;min-width:320px"><div style="position:relative"><input class="ef dev-prod-search" data-line="' + i + '" type="text" value="' + ((l.Producto||'').replace(/"/g,'&quot;')) + '" placeholder="Buscar producto..." autocomplete="off" style="width:100%;min-width:300px"></div></td>' +
      '<td><input class="ef dev-pres" data-line="' + i + '" type="text" value="' + ((l.Presentacion||'').replace(/"/g,'&quot;')) + '" placeholder="Pres." style="width:100px"></td>' +
      '<td><input class="ef dev-cant" data-line="' + i + '" type="number" min="0" value="' + (l.Cantidad||'') + '" placeholder="0" style="width:65px;text-align:right"></td>' +
      '<td><input class="ef dev-cant-ent" data-line="' + i + '" type="number" min="0" value="' + (l.Cant_Entregada||'') + '" placeholder="0" style="width:75px;text-align:right"></td>' +
      '<td><input class="ef dev-vunit" data-line="' + i + '" type="number" min="0" value="' + (l.Valor_Unitario||'') + '" placeholder="$0" style="width:90px;text-align:right"></td>' +
      '<td style="text-align:right;font-weight:700;font-size:0.82rem"><span class="dev-vtotal" data-line="' + i + '">' + fmtMoney(l.Valor_Total||0) + '</span></td>' +
      '<td style="text-align:center">' +
        '<button onclick="removeDevLine(' + i + ')" style="background:#e74c3c;color:white;border:none;padding:4px 10px;border-radius:5px;cursor:pointer;font-size:0.78rem;font-weight:700">✕</button>' +
      '</td>' +
    '</tr>';
  }).join('');

  devLineas.forEach(function(l, i) {
    buildProductSearchDev(i);

    var cantInp = document.querySelector('.dev-cant[data-line="' + i + '"]');
    var vunitInp = document.querySelector('.dev-vunit[data-line="' + i + '"]');
    if (cantInp) cantInp.addEventListener('input', function() {
      devLineas[i].Cantidad = Number(this.value) || 0;
      calcLineTotal(i);
    });
    if (vunitInp) vunitInp.addEventListener('input', function() {
      devLineas[i].Valor_Unitario = Number(this.value) || 0;
      calcLineTotal(i);
    });
  });

  updateDevTotal();
}

function addDevLine() {
  devLineas.push({ Num_Factura: '', Producto: '', Presentacion: '', Cantidad: '', Cant_Entregada: '', Valor_Unitario: '', Valor_Total: 0 });
  renderDevLines();
  var lastInput = document.querySelector('.dev-prod-search[data-line="' + (devLineas.length - 1) + '"]');
  if (lastInput) lastInput.focus();
}

function removeDevLine(i) {
  if (devLineas.length <= 1) { showToast('Debe haber al menos una línea', '#e67e22'); return; }
  devLineas.splice(i, 1);
  renderDevLines();
}

function readDevLines() {
  document.querySelectorAll('.dev-factura').forEach(function(inp) {
    var i = Number(inp.dataset.line);
    if (devLineas[i]) devLineas[i].Num_Factura = inp.value.trim();
  });
  document.querySelectorAll('.dev-prod-search').forEach(function(inp) {
    var i = Number(inp.dataset.line);
    if (devLineas[i]) devLineas[i].Producto = inp.value.trim();
  });
  document.querySelectorAll('.dev-pres').forEach(function(inp) {
    var i = Number(inp.dataset.line);
    if (devLineas[i]) devLineas[i].Presentacion = inp.value.trim();
  });
  document.querySelectorAll('.dev-cant').forEach(function(inp) {
    var i = Number(inp.dataset.line);
    if (devLineas[i]) devLineas[i].Cantidad = Number(inp.value) || 0;
  });
  document.querySelectorAll('.dev-cant-ent').forEach(function(inp) {
    var i = Number(inp.dataset.line);
    if (devLineas[i]) devLineas[i].Cant_Entregada = Number(inp.value) || 0;
  });
  document.querySelectorAll('.dev-vunit').forEach(function(inp) {
    var i = Number(inp.dataset.line);
    if (devLineas[i]) {
      devLineas[i].Valor_Unitario = Number(inp.value) || 0;
      devLineas[i].Valor_Total = (devLineas[i].Cantidad || 0) * devLineas[i].Valor_Unitario;
    }
  });
}

// ── Motivo dropdown helpers ──
function toggleMotivoOtro() {
  var sel = document.getElementById('dev-motivo');
  var inp = document.getElementById('dev-motivo-otro');
  if (sel.value === '__otro__') {
    inp.style.display = 'block';
    inp.focus();
  } else {
    inp.style.display = 'none';
    inp.value = '';
  }
}

function getDevMotivo() {
  var sel = document.getElementById('dev-motivo');
  if (sel.value === '__otro__') return document.getElementById('dev-motivo-otro').value.trim();
  return sel.value;
}

function setDevMotivo(motivo) {
  var sel = document.getElementById('dev-motivo');
  var inp = document.getElementById('dev-motivo-otro');
  var found = false;
  for (var i = 0; i < sel.options.length; i++) {
    if (sel.options[i].value === motivo) { found = true; break; }
  }
  if (found) {
    sel.value = motivo;
    inp.style.display = 'none';
    inp.value = '';
  } else {
    sel.value = '__otro__';
    inp.style.display = 'block';
    inp.value = motivo;
  }
}

// ── New Devolucion Modal ──
function openNewDev() {
  editDev = null;
  document.getElementById('dev-modal-title').textContent = '🔄 Registrar Devolución';
  document.getElementById('dev-empresa').value = '';
  document.getElementById('dev-empresa').onchange = onDevEmpresaChange;
  var devFecha = document.getElementById('dev-fecha');
  devFecha.value = today();
  devFecha.min = today();
  if (!AUTH.isAdmin()) {
    devFecha.readOnly = true;
    devFecha.style.background = '#f0f0f0';
  } else {
    devFecha.readOnly = false;
    devFecha.style.background = '';
  }
  var devConsecEl = document.getElementById('dev-consecutivo');
  devConsecEl.value = '';
  devConsecEl.readOnly = true;
  devConsecEl.style.background = '#f7fafc';
  devConsecEl.placeholder = 'Automático';
  document.getElementById('dev-vendedor').value = '';
  document.getElementById('dev-cliente').value = '';
  document.getElementById('dev-nit').value = '';
  document.getElementById('dev-direccion').value = '';
  document.getElementById('dev-municipio').value = '';
  document.getElementById('dev-departamento').value = '';
  document.getElementById('dev-telefono').value = '';
  document.getElementById('dev-motivo').value = '';
  document.getElementById('dev-motivo-otro').value = '';
  document.getElementById('dev-motivo-otro').style.display = 'none';
  document.getElementById('dev-observaciones').value = '';
  var chkHistDev = document.getElementById('dev-chk-historico');
  if (chkHistDev) chkHistDev.checked = false;
  var histWrapDev = document.getElementById('dev-hist-wrap');
  if (histWrapDev) histWrapDev.style.display = 'none';
  var remHistDev = document.getElementById('dev-hist-remision');
  if (remHistDev) remHistDev.value = '';
  document.getElementById('btn-save-dev').disabled = false;
  document.getElementById('btn-save-dev').textContent = '✓ Registrar devolución';
  document.getElementById('dev-edit-single').style.display = 'none';
  document.getElementById('dev-multi-lines').style.display = 'block';

  devLineas = [{ Num_Factura: '', Producto: '', Presentacion: '', Cantidad: '', Cant_Entregada: '', Valor_Unitario: '', Valor_Total: 0 }];
  renderDevLines();
  buildClientSearchDev();
  devSoporte.limpiar();
  devSoporte.modoEdicion(false);
  document.getElementById('dev-overlay').classList.add('show');
}

function closeDevModal() {
  document.getElementById('dev-overlay').classList.remove('show');
  editDev = null;
  closeAllAutocompleteDev();
  closeClientAutocompleteDev();
}

document.getElementById('dev-overlay').addEventListener('click', function(e) { if (isBackdropClick(e)) closeDevModal(); });

// ── Edit Devolucion (single line) ──
function openEditDev(row) {
  var r = null;
  for (var i = 0; i < devoluciones.length; i++) {
    if (devoluciones[i].__row === row) { r = devoluciones[i]; break; }
  }
  if (!r) return;
  editDev = r;
  document.getElementById('dev-modal-title').textContent = '✏️ Editar Devolución';
  document.getElementById('dev-empresa').value = r.Empresa || '';
  document.getElementById('dev-fecha').value = toDateInput(r.Fecha);
  document.getElementById('dev-consecutivo').value = r.Consecutivo || '';
  document.getElementById('dev-vendedor').value = r.Vendedor || '';
  document.getElementById('dev-cliente').value = r.Cliente || '';
  document.getElementById('dev-nit').value = r.NIT || '';
  document.getElementById('dev-direccion').value = r.Direccion || '';
  document.getElementById('dev-municipio').value = r.Municipio || '';
  document.getElementById('dev-departamento').value = r.Departamento || '';
  document.getElementById('dev-telefono').value = r.Telefono || '';
  setDevMotivo(r.Motivo || '');
  document.getElementById('dev-observaciones').value = r.Observaciones || '';
  document.getElementById('btn-save-dev').disabled = false;
  document.getElementById('btn-save-dev').textContent = '✓ Guardar cambios';

  document.getElementById('dev-multi-lines').style.display = 'none';
  document.getElementById('dev-edit-single').style.display = 'block';
  document.getElementById('dev-edit-num-factura').value = r.Num_Factura || '';
  document.getElementById('dev-edit-producto').value = r.Producto || '';
  document.getElementById('dev-edit-presentacion').value = r.Presentacion || '';
  document.getElementById('dev-edit-cantidad').value = r.Cantidad || '';
  document.getElementById('dev-edit-cant-entregada').value = r.Cant_Entregada || '';
  document.getElementById('dev-edit-valor-unit').value = r.Valor_Unitario || '';
  document.getElementById('dev-edit-valor-total').value = r.Valor_Total || '';

  // Auto-calculate on edit
  var calcEdit = function() {
    var c = Number(document.getElementById('dev-edit-cantidad').value) || 0;
    var v = Number(document.getElementById('dev-edit-valor-unit').value) || 0;
    document.getElementById('dev-edit-valor-total').value = c * v;
  };
  document.getElementById('dev-edit-cantidad').oninput = calcEdit;
  document.getElementById('dev-edit-valor-unit').oninput = calcEdit;

  buildClientSearchDev();
  devSoporte.limpiar();
  devSoporte.modoEdicion(true);
  document.getElementById('dev-overlay').classList.add('show');
}

// Carga histórica (solo admin): registro anterior al 2026-07-01 que no debe
// afectar existencias/Kardex (se excluye vía columna Historico). La
// devolución ya ocurrió, así que se captura directamente tramitada.
function toggleCargaHistoricaDev(on) {
  var wrap = document.getElementById('dev-hist-wrap');
  if (wrap) wrap.style.display = on ? '' : 'none';
  var fechaEl = document.getElementById('dev-fecha');
  if (fechaEl) fechaEl.min = on ? '' : today();
  var consecEl = document.getElementById('dev-consecutivo');
  if (consecEl) {
    consecEl.readOnly = !on;
    consecEl.style.background = on ? '' : '#f7fafc';
    consecEl.placeholder = on ? 'N° consecutivo original' : 'Automático';
    if (!on) consecEl.value = nextConsecutivoDev(document.getElementById('dev-empresa').value);
  }
}

// ── Auto-consecutivo por empresa ──
function nextConsecutivoDev(empresa) {
  if (!empresa) return '';
  var maxCons = 0;
  devoluciones.forEach(function(r) {
    if (r.Empresa === empresa) {
      var n = Number(r.Consecutivo) || 0;
      if (n > maxCons) maxCons = n;
    }
  });
  return String(maxCons + 1);
}

function onDevEmpresaChange() {
  if (editDev) return;
  var chkHist = document.getElementById('dev-chk-historico');
  if (chkHist && chkHist.checked) return; // carga histórica: consecutivo manual
  var empresa = document.getElementById('dev-empresa').value;
  document.getElementById('dev-consecutivo').value = nextConsecutivoDev(empresa);
}

// ── Save ──
async function saveDevolucion() {
  var empresa = document.getElementById('dev-empresa').value;
  var fecha = document.getElementById('dev-fecha').value;
  var consecutivo = document.getElementById('dev-consecutivo').value.trim();
  var vendedor = document.getElementById('dev-vendedor').value.trim();
  var cliente = document.getElementById('dev-cliente').value.trim();
  var nit = document.getElementById('dev-nit').value.trim();
  var direccion = document.getElementById('dev-direccion').value.trim();
  var municipio = document.getElementById('dev-municipio').value.trim();
  var departamento = document.getElementById('dev-departamento').value.trim();
  var telefono = document.getElementById('dev-telefono').value.trim();
  var motivo = getDevMotivo();
  var observaciones = document.getElementById('dev-observaciones').value.trim();

  if (!empresa) { showToast('Selecciona la empresa', '#e74c3c'); return; }
  if (!fecha) { showToast('Selecciona la fecha', '#e74c3c'); return; }
  if (!AUTH.isAdmin() && fecha < today()) { showToast('La fecha no puede ser anterior a hoy', '#e74c3c'); return; }
  if (!cliente) { showToast('Ingresa el nombre del cliente', '#e74c3c'); return; }

  var btn = document.getElementById('btn-save-dev');

  if (editDev) {
    var num_factura = document.getElementById('dev-edit-num-factura').value.trim();
    var prod = document.getElementById('dev-edit-producto').value.trim();
    var pres = document.getElementById('dev-edit-presentacion').value.trim();
    var cant = Number(document.getElementById('dev-edit-cantidad').value) || 0;
    var cantEnt = Number(document.getElementById('dev-edit-cant-entregada').value) || 0;
    var vUnit = Number(document.getElementById('dev-edit-valor-unit').value) || 0;
    var vTotal = Number(document.getElementById('dev-edit-valor-total').value) || 0;
    if (!prod) { showToast('Ingresa el producto', '#e74c3c'); return; }

    btn.disabled = true;
    btn.textContent = '⏳ Guardando...';

    try {
      var result = await apiPost({
        action: 'editarDevolucion',
        row: editDev.__row,
        Fecha: fecha, Empresa: empresa, Consecutivo: consecutivo, Vendedor: vendedor,
        Cliente: cliente, NIT: nit, Direccion: direccion, Municipio: municipio,
        Departamento: departamento, Telefono: telefono, Num_Factura: num_factura,
        Producto: prod, Presentacion: pres, Cantidad: cant, Cant_Entregada: cantEnt,
        Valor_Unitario: vUnit, Valor_Total: vTotal,
        Motivo: motivo, Observaciones: observaciones,
      });
      if (!result.ok) throw new Error(result.error || 'Error al guardar');
      closeDevModal();
      showToast('✅ Devolución actualizada en la nube');
      await loadDevoluciones();
    } catch (err) {
      showToast('❌ Error: ' + err.message, '#e74c3c');
      btn.disabled = false;
      btn.textContent = '✓ Guardar cambios';
    }
    return;
  }

  readDevLines();
  var validLines = devLineas.filter(function(l) { return l.Producto; });
  if (!validLines.length) { showToast('Agrega al menos un producto', '#e74c3c'); return; }

  var chkHistDevSave = document.getElementById('dev-chk-historico');
  var esHistoricoDev = !!(chkHistDevSave && chkHistDevSave.checked && AUTH.isAdmin());
  var remHistDevSave = document.getElementById('dev-hist-remision');

  // Los archivos de soporte van a la carpeta <empresa>/<consecutivo>_<cliente>: sin consecutivo no hay dónde ponerlos
  if (devSoporte.archivos().length && !consecutivo) { showToast('Ingresa el consecutivo para poder adjuntar archivos de soporte', '#e74c3c'); return; }

  btn.disabled = true;
  btn.textContent = '⏳ Guardando...';

  try {
    var result = await apiPost({
      action: 'agregarDevolucion',
      Fecha: fecha, Empresa: empresa, Consecutivo: consecutivo, Vendedor: vendedor,
      Cliente: cliente, NIT: nit, Direccion: direccion, Municipio: municipio,
      Departamento: departamento, Telefono: telefono,
      Motivo: motivo, Observaciones: observaciones,
      lineas: validLines,
      Historico: esHistoricoDev,
      Estado: esHistoricoDev ? 'Tramitada' : undefined,
      Remision: esHistoricoDev ? ((remHistDevSave && remHistDevSave.value.trim()) || '') : undefined,
      Fecha_Devolucion: esHistoricoDev ? fecha : undefined
    });
    if (!result.ok) throw new Error(result.error || 'Error al guardar');
    // La devolución ya existe: un fallo al subir el soporte no la deshace, solo se avisa (aspSubirSoporte no lanza)
    var sop = await aspSubirSoporte(devSoporte, DEV_ADJUNTOS_BUCKET, devAdjuntoFolder(empresa, consecutivo, cliente), btn);
    closeDevModal();
    if (sop.falla) showToast('⚠️ Devolución registrada, pero ' + sop.falla, '#e67e22', 9000);
    else showToast('✅ ' + result.added + ' línea(s) registradas en la nube' + sop.extra);
    await loadDevoluciones();
  } catch (err) {
    showToast('❌ Error: ' + err.message, '#e74c3c');
    btn.disabled = false;
    btn.textContent = '✓ Registrar devolución';
  }
}

// ── Delete ──
var deleteDevRow = null;

function openDeleteDev(idx, row) {
  deleteDevRow = row;
  deleteDevGroupIds = null;
  var r = null;
  for (var i = 0; i < devoluciones.length; i++) {
    if (devoluciones[i].__row === row) { r = devoluciones[i]; break; }
  }
  if (!r) r = {};
  if (r.id != null && devoluciones.some(function(e) { return e.Linea_Origen_Id === r.id; })) {
    deleteDevRow = null;
    showToast('Esta línea tiene remisiones adicionales y no se puede eliminar. Anula esas remisiones en Reportes si hay que corregirlas.', '#e67e22');
    return;
  }
  document.getElementById('del-dev-msg').textContent = '¿Eliminar esta línea de producto?';
  document.getElementById('del-dev-detail').innerHTML =
    'Cliente: <strong>' + escHtml(r.Cliente||'—') + '</strong> · Producto: <strong>' + escHtml(r.Producto||'—') + '</strong><br>' +
    'Valor: ' + fmtMoney(r.Valor_Total) + ' · ' + fmtDate(r.Fecha) + '<br><br>' +
    '<span style="color:#e74c3c;font-weight:700">Se eliminará esta línea de la base de datos.</span>';
  document.getElementById('btn-del-dev-confirm').disabled = false;
  document.getElementById('btn-del-dev-confirm').textContent = '🗑️ Sí, eliminar';
  document.getElementById('delete-dev-overlay').classList.add('show');
}

function closeDeleteDev() {
  document.getElementById('delete-dev-overlay').classList.remove('show');
  deleteDevRow = null;
  deleteDevGroupIds = null;
}

document.getElementById('delete-dev-overlay').addEventListener('click', function(e) { if (isBackdropClick(e)) closeDeleteDev(); });

async function confirmDeleteDev() {
  var btn = document.getElementById('btn-del-dev-confirm');
  btn.disabled = true;
  btn.textContent = '⏳ Eliminando...';

  try {
    if (deleteDevGroupIds && deleteDevGroupIds.length) {
      var count = deleteDevGroupIds.length;
      for (var i = 0; i < deleteDevGroupIds.length; i++) {
        var result = await apiPost({ action: 'eliminarDevolucion', row: deleteDevGroupIds[i] });
        if (!result.ok) throw new Error(result.error || 'Error al eliminar');
      }
      closeDeleteDev();
      showToast('🗑️ Devolución eliminada (' + count + ' líneas)');
    } else if (deleteDevRow) {
      var result = await apiPost({ action: 'eliminarDevolucion', row: deleteDevRow });
      if (!result.ok) throw new Error(result.error || 'Error al eliminar');
      closeDeleteDev();
      showToast('🗑️ Línea eliminada');
    }
    await loadDevoluciones();
  } catch (err) {
    showToast('❌ Error: ' + err.message, '#e74c3c');
    btn.disabled = false;
    btn.textContent = '🗑️ Sí, eliminar';
  }
}

// ── Excel import ──
function handleDevExcelUpload(input) {
  var file = input.files[0];
  if (!file) return;
  input.value = '';

  var reader = new FileReader();
  reader.onload = function(e) {
    try {
      var wb = XLSX.read(e.target.result, { type: 'array' });
      var ws = wb.Sheets[wb.SheetNames[0]];
      var parsed = parseDevExcel(ws);
      if (!parsed) { showToast('No se pudo leer el formato de devolución', '#e74c3c'); return; }
      prefillDevForm(parsed);
      showToast('📂 Datos cargados desde Excel — revisa y guarda');
    } catch (err) {
      showToast('❌ Error al leer el archivo: ' + err.message, '#e74c3c');
    }
  };
  reader.readAsArrayBuffer(file);
}

function findCellByLabel(ws, label) {
  var range = XLSX.utils.decode_range(ws['!ref'] || 'A1');
  var labelUp = label.toUpperCase().replace(/[^A-Z0-9]/g, '');
  for (var r = range.s.r; r <= range.e.r; r++) {
    for (var c = range.s.c; c <= range.e.c; c++) {
      var addr = XLSX.utils.encode_cell({ r: r, c: c });
      var cell = ws[addr];
      if (!cell) continue;
      var val = String(cell.v || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
      if (val.indexOf(labelUp) >= 0) return { r: r, c: c };
    }
  }
  return null;
}

function getCellValue(ws, r, c) {
  var addr = XLSX.utils.encode_cell({ r: r, c: c });
  var cell = ws[addr];
  if (!cell) return '';
  if (cell.t === 'n') return cell.v;
  return String(cell.v || '').trim();
}

function getValueNextTo(ws, label, colOffset) {
  var pos = findCellByLabel(ws, label);
  if (!pos) return '';
  return getCellValue(ws, pos.r, pos.c + (colOffset || 1));
}

function parseDevExcel(ws) {
  var empresa = getValueNextTo(ws, 'NOMBRE DE LA EMPRESA') || getValueNextTo(ws, 'NOMBRE EMPRESA');
  var fecha = getValueNextTo(ws, 'FECHA');
  var vendedor = getValueNextTo(ws, 'VENDEDOR');
  var cliente = getValueNextTo(ws, 'CLIENTE');
  var nit = getValueNextTo(ws, 'NIT');
  var direccion = '';
  var dirPos = findCellByLabel(ws, 'DIRECCION');
  if (dirPos) {
    var clientePos = findCellByLabel(ws, 'CLIENTE');
    if (clientePos && dirPos.r > clientePos.r) {
      direccion = getCellValue(ws, dirPos.r, dirPos.c + 1);
    } else if (dirPos) {
      var dirs = [];
      var range = XLSX.utils.decode_range(ws['!ref']);
      for (var r = range.s.r; r <= range.e.r; r++) {
        for (var c = range.s.c; c <= range.e.c; c++) {
          var v = String(getCellValue(ws, r, c)).toUpperCase().replace(/[^A-Z]/g, '');
          if (v === 'DIRECCION' && r > (clientePos ? clientePos.r : 0)) {
            direccion = getCellValue(ws, r, c + 1);
            break;
          }
        }
        if (direccion) break;
      }
      if (!direccion) direccion = getCellValue(ws, dirPos.r, dirPos.c + 1);
    }
  }
  var municipio = getValueNextTo(ws, 'MUNICIPIO');
  var departamento = getValueNextTo(ws, 'DEPARTAMENTO');
  var telefono = getValueNextTo(ws, 'TELEFONO');
  var numFactura = getValueNextTo(ws, 'FACTURA');
  var consecutivo = '';
  var consPos = findCellByLabel(ws, 'CONSECUTIVO');
  if (consPos) consecutivo = getCellValue(ws, consPos.r, consPos.c + 1);

  var observaciones = getValueNextTo(ws, 'OBSERVACIONES');
  if (!observaciones) {
    var obsPos = findCellByLabel(ws, 'OBSERVACIONES');
    if (obsPos) {
      var parts = [];
      for (var oRow = obsPos.r + 1; oRow <= obsPos.r + 3; oRow++) {
        var v = getCellValue(ws, oRow, obsPos.c + 1);
        if (v) parts.push(v);
        else break;
      }
      observaciones = parts.join('. ');
    }
  }

  var motivo = getValueNextTo(ws, 'MOTIVO');
  if (!motivo) {
    var motPos = findCellByLabel(ws, 'MOTIVO');
    if (motPos) {
      var parts = [];
      for (var mRow = motPos.r + 1; mRow <= motPos.r + 2; mRow++) {
        var v = getCellValue(ws, mRow, motPos.c + 1);
        if (v) parts.push(v);
        else break;
      }
      motivo = parts.join('. ');
    }
  }

  var prodPos = findCellByLabel(ws, 'PRODUCTOS');
  if (!prodPos) prodPos = findCellByLabel(ws, 'PRODUCTO');
  var lineas = [];
  if (prodPos) {
    var startRow = prodPos.r + 1;
    var range = XLSX.utils.decode_range(ws['!ref']);
    var colProd = prodPos.c;
    for (var r = startRow; r <= range.e.r; r++) {
      var prod = String(getCellValue(ws, r, colProd)).trim();
      if (!prod) continue;
      var prodUp = prod.toUpperCase().replace(/[^A-Z]/g, '');
      if (prodUp === 'OBSERVACIONES' || prodUp === 'MOTIVO' || prodUp === 'FACTURA') break;
      lineas.push({
        Producto: prod,
        Presentacion: String(getCellValue(ws, r, colProd + 1)).trim(),
        Cantidad: Number(getCellValue(ws, r, colProd + 2)) || 0,
        Cant_Entregada: Number(getCellValue(ws, r, colProd + 3)) || 0,
        Valor_Unitario: Number(getCellValue(ws, r, colProd + 4)) || 0,
        Valor_Total: Number(getCellValue(ws, r, colProd + 5)) || 0,
      });
    }
  }

  if (!cliente && !lineas.length) return null;

  if (fecha) {
    if (typeof fecha === 'number') {
      var d = XLSX.SSF.parse_date_code(fecha);
      if (d) fecha = d.y + '-' + String(d.m).padStart(2,'0') + '-' + String(d.d).padStart(2,'0');
    } else {
      var dp = new Date(fecha);
      if (!isNaN(dp)) fecha = dp.getFullYear() + '-' + String(dp.getMonth()+1).padStart(2,'0') + '-' + String(dp.getDate()).padStart(2,'0');
    }
  }

  return {
    empresa: empresa, fecha: fecha, vendedor: vendedor, cliente: cliente,
    nit: String(nit), direccion: direccion, municipio: municipio,
    departamento: departamento, telefono: String(telefono),
    numFactura: String(numFactura), consecutivo: String(consecutivo),
    observaciones: observaciones, motivo: motivo, lineas: lineas,
  };
}

function prefillDevForm(data) {
  openNewDev();

  var empSelect = document.getElementById('dev-empresa');
  var empVal = (data.empresa || '').toUpperCase();
  var matched = false;
  for (var i = 0; i < empSelect.options.length; i++) {
    if (empVal.indexOf(empSelect.options[i].value.split(' ')[0].toUpperCase()) >= 0 && empSelect.options[i].value) {
      empSelect.value = empSelect.options[i].value;
      matched = true;
      break;
    }
  }
  if (!matched) {
    for (var i = 0; i < EMPRESAS_HOLDING.length; i++) {
      if (empVal.indexOf(EMPRESAS_HOLDING[i].sigla) >= 0) {
        empSelect.value = EMPRESAS_HOLDING[i].value;
        break;
      }
    }
  }

  if (data.fecha) document.getElementById('dev-fecha').value = data.fecha;
  document.getElementById('dev-consecutivo').value = data.consecutivo || '';
  document.getElementById('dev-vendedor').value = data.vendedor || '';
  document.getElementById('dev-cliente').value = data.cliente || '';
  document.getElementById('dev-nit').value = data.nit || '';
  document.getElementById('dev-direccion').value = data.direccion || '';
  document.getElementById('dev-municipio').value = data.municipio || '';
  document.getElementById('dev-departamento').value = data.departamento || '';
  document.getElementById('dev-telefono').value = data.telefono || '';
  document.getElementById('dev-observaciones').value = data.observaciones || '';

  if (data.motivo) setDevMotivo(data.motivo);

  if (data.lineas && data.lineas.length) {
    devLineas = data.lineas.map(function(l) {
      var cant = Number(l.Cantidad) || 0;
      var vUnit = Number(l.Valor_Unitario) || 0;
      return {
        Num_Factura: l.Num_Factura || data.numFactura || '',
        Producto: l.Producto || '',
        Presentacion: l.Presentacion || '',
        Cantidad: cant,
        Cant_Entregada: Number(l.Cant_Entregada) || 0,
        Valor_Unitario: vUnit,
        Valor_Total: Number(l.Valor_Total) || (cant * vUnit),
      };
    });
    renderDevLines();
  }
}

// ── Tramitar Devolución ──
function openTramitarDev(key) {
  var lines = devLineasBase(key);
  if (!lines.length) return;
  tramitarDevKey = key;
  tramitarDevLines = lines.map(function(l) {
    return { id: l.__row || l.id, Consecutivo: l.Consecutivo || '', Producto: l.Producto, Presentacion: l.Presentacion, Cantidad: l.Cantidad, Cant_Entregada: l.Cant_Entregada || 0 };
  });
  tramitarNewLines = [];

  var r = lines[0];
  var consecSetT = {}; lines.forEach(function(l) { if (l.Consecutivo != null && l.Consecutivo !== '') consecSetT[l.Consecutivo] = 1; });
  var consecListT = Object.keys(consecSetT).sort(function(a, b) { return (Number(a)||0) - (Number(b)||0); });
  document.getElementById('tramitar-dev-meta').innerHTML =
    '<span>📋 Consec: ' + escHtml(consecListT.length ? consecListT.join(', ') : '—') + '</span>' +
    '<span>👤 ' + escHtml(r.Cliente || '—') + '</span>' +
    '<span>' + escHtml(getSiglaDev(r.Empresa)) + '</span>';

  // ¿La devolución ya está tramitada y solo le falta un lado de la remisión?
  var _hasInDev = !!(r.Remision_Ingreso || r.Remision);
  var _hasOutDev = !!r.Remision_Salida;
  var _todasTramitadas = lines.every(function(l) { return l.Estado === 'Tramitada'; });
  tramitarModoCompletar = _todasTramitadas && (!_hasInDev || !_hasOutDev);
  // Fecha del lado que ya se tramitó (para prellenar el lado que falta con la misma fecha)
  var _fechaOtroLado = r.Fecha_Salida || r.Fecha_Ingreso || r.Fecha_Devolucion || r.Fecha || '';

  var _titEl = document.getElementById('tramitar-dev-title');
  if (_titEl) _titEl.textContent = tramitarModoCompletar
    ? '📝 Completar remisión de la devolución'
    : '📝 Tramitar Devolución';

  document.getElementById('tramitar-remision-ingreso').value = r.Remision_Ingreso || r.Remision || '';
  document.getElementById('tramitar-bodega-ingreso').value = r.Bodega_Ingreso || 'Productos Buenos';
  document.getElementById('tramitar-fecha-ingreso').value = r.Fecha_Ingreso ? toDateInput(r.Fecha_Ingreso)
    : (r.Fecha_Devolucion ? toDateInput(r.Fecha_Devolucion)
    : ((tramitarModoCompletar && _fechaOtroLado) ? toDateInput(_fechaOtroLado) : today()));
  document.getElementById('tramitar-remision-salida').value = r.Remision_Salida || '';
  document.getElementById('tramitar-bodega-salida').value = r.Bodega_Salida || 'Productos Buenos';
  document.getElementById('tramitar-fecha-salida').value = r.Fecha_Salida ? toDateInput(r.Fecha_Salida)
    : ((tramitarModoCompletar && _fechaOtroLado) ? toDateInput(_fechaOtroLado) : today());
  var _elTRI = document.getElementById('tramitar-remision-ingreso');
  _elTRI.readOnly = true; _elTRI.style.background = '#f0f4f8'; _elTRI.placeholder = '(Auto al guardar)';
  var _chkTRI = document.getElementById('tramitar-remision-ingreso-auto'); if (_chkTRI) _chkTRI.checked = true;
  var _elTRS = document.getElementById('tramitar-remision-salida');
  _elTRS.readOnly = true; _elTRS.style.background = '#f0f4f8'; _elTRS.placeholder = '(Auto al guardar)';
  var _chkTRS = document.getElementById('tramitar-remision-salida-auto'); if (_chkTRS) _chkTRS.checked = true;

  var _chkIngEn = document.getElementById('tramitar-ingreso-enabled');
  var _chkSalEn = document.getElementById('tramitar-salida-enabled');
  var _notaIng = document.getElementById('tramitar-ingreso-hecha');
  var _notaSal = document.getElementById('tramitar-salida-hecha');
  // Reset a estado editable (el modal se reutiliza entre aperturas)
  if (_chkIngEn) _chkIngEn.disabled = false;
  if (_chkSalEn) _chkSalEn.disabled = false;
  if (_notaIng) _notaIng.style.display = 'none';
  if (_notaSal) _notaSal.style.display = 'none';

  function _bloquearLadoTramitado(tipo, chk, nota, rem, bodega, fecha) {
    if (chk) { chk.checked = false; chk.disabled = true; }
    toggleTramitarSeccion(tipo, false);
    var _sec = document.getElementById('tramitar-seccion-' + tipo);
    if (_sec) _sec.style.opacity = '1';
    if (nota) {
      nota.style.display = 'block';
      nota.innerHTML = '✓ Ya tramitada · Remisión <strong>' + escHtml(rem || '—') + '</strong>' +
        (bodega ? ' · ' + escHtml(bodega) : '') + (fecha ? ' · ' + fmtDate(fecha) : '');
    }
  }

  if (tramitarModoCompletar) {
    if (_hasInDev) _bloquearLadoTramitado('ingreso', _chkIngEn, _notaIng, (r.Remision_Ingreso || r.Remision), r.Bodega_Ingreso, (r.Fecha_Ingreso || r.Fecha_Devolucion));
    else if (_chkIngEn) { _chkIngEn.checked = true; toggleTramitarSeccion('ingreso', true); }
    if (_hasOutDev) _bloquearLadoTramitado('salida', _chkSalEn, _notaSal, r.Remision_Salida, r.Bodega_Salida, r.Fecha_Salida);
    else if (_chkSalEn) { _chkSalEn.checked = true; toggleTramitarSeccion('salida', true); }
  } else {
    if (_chkIngEn) { _chkIngEn.checked = true; toggleTramitarSeccion('ingreso', true); }
    if (_chkSalEn) { _chkSalEn.checked = true; toggleTramitarSeccion('salida', true); }
  }

  var _prodHdr = document.getElementById('tramitar-prod-header');
  if (_prodHdr) _prodHdr.textContent = tramitarModoCompletar
    ? '📦 Productos — ajuste la cantidad devuelta si recibió menos de lo solicitado'
    : '📦 Productos — ingrese cantidades devueltas';
  var _btnAddLine = document.getElementById('btn-tramitar-add-line');
  if (_btnAddLine) _btnAddLine.style.display = tramitarModoCompletar ? 'none' : '';

  renderTramitarTable();

  document.getElementById('btn-tramitar-dev').disabled = false;
  document.getElementById('btn-tramitar-dev').textContent = tramitarModoCompletar
    ? '✓ Guardar remisión'
    : '✓ Tramitar y enviar';
  document.getElementById('tramitar-dev-overlay').classList.add('show');
}

function renderTramitarTable() {
  var tbody = document.getElementById('tramitar-lines');
  var html = '';

  tramitarDevLines.forEach(function(l, i) {
    html += '<tr>' +
      '<td style="color:#a0aec0;font-size:0.74rem">' + (i+1) + '</td>' +
      '<td style="text-align:center;font-weight:600;font-size:0.78rem">' + escHtml(l.Consecutivo || '—') + '</td>' +
      '<td style="font-weight:600">' + escHtml(l.Producto || '—') + '</td>' +
      '<td>' + escHtml(l.Presentacion || '—') + '</td>' +
      '<td style="text-align:right">' + (l.Cantidad || 0) + '</td>' +
      '<td><input class="ef tramitar-cant" data-line="' + i + '" type="number" min="0" max="' + (l.Cantidad||9999) + '" value="' + (l.Cant_Entregada || '') + '" placeholder="0" style="width:100px;text-align:right"></td>' +
      '<td></td>' +
    '</tr>';
  });

  if (tramitarNewLines.length) {
    html += '<tr><td colspan="7" style="padding:8px 0 4px;border-top:2px dashed #c6f6d5"><span style="font-size:0.76rem;font-weight:700;color:#27ae60">Líneas adicionales</span></td></tr>';
    tramitarNewLines.forEach(function(l, i) {
      var idx = tramitarDevLines.length + i;
      html += '<tr style="background:#f0faf4">' +
        '<td style="color:#27ae60;font-size:0.74rem;font-weight:700">' + (idx+1) + '</td>' +
        '<td style="text-align:center;font-size:0.76rem;color:#27ae60;font-weight:600">Nuevo</td>' +
        '<td style="position:relative;min-width:200px"><div style="position:relative"><input class="ef tramitar-new-prod" data-newline="' + i + '" type="text" value="' + ((l.Producto||'').replace(/"/g,'&quot;')) + '" placeholder="Buscar producto..." autocomplete="off" style="width:100%;min-width:200px"></div></td>' +
        '<td><input class="ef tramitar-new-pres" data-newline="' + i + '" type="text" value="' + ((l.Presentacion||'').replace(/"/g,'&quot;')) + '" placeholder="Pres." style="width:100px"></td>' +
        '<td><input class="ef tramitar-new-cant" data-newline="' + i + '" type="number" min="0" value="' + (l.Cantidad||'') + '" placeholder="0" style="width:75px;text-align:right"></td>' +
        '<td><input class="ef tramitar-new-cantdev" data-newline="' + i + '" type="number" min="0" value="' + (l.Cant_Entregada||'') + '" placeholder="0" style="width:100px;text-align:right"></td>' +
        '<td style="text-align:center"><button onclick="removeTramitarNewLine(' + i + ')" style="background:#e74c3c;color:white;border:none;padding:4px 10px;border-radius:5px;cursor:pointer;font-size:0.78rem;font-weight:700">✕</button></td>' +
      '</tr>';
    });
  }

  tbody.innerHTML = html;

  // La cantidad devuelta nunca puede superar la solicitada (Cantidad).
  tramitarDevLines.forEach(function(l, i) {
    var cInp = document.querySelector('.tramitar-cant[data-line="' + i + '"]');
    if (!cInp) return;
    cInp.addEventListener('input', function() {
      var maxC = Number(l.Cantidad) || 0;
      var v = Number(this.value) || 0;
      if (v < 0) { v = 0; this.value = '0'; }
      if (maxC && v > maxC) { v = maxC; this.value = String(maxC); }
      tramitarDevLines[i].Cant_Entregada = v;
    });
  });

  tramitarNewLines.forEach(function(l, i) {
    buildTramitarProductSearch(i);
  });
}

function addTramitarNewLine() {
  readTramitarNewLines();
  tramitarNewLines.push({ Producto: '', Presentacion: '', Cantidad: '', Cant_Entregada: '' });
  renderTramitarTable();
  var lastInput = document.querySelector('.tramitar-new-prod[data-newline="' + (tramitarNewLines.length - 1) + '"]');
  if (lastInput) lastInput.focus();
}

function removeTramitarNewLine(i) {
  readTramitarNewLines();
  tramitarNewLines.splice(i, 1);
  renderTramitarTable();
}

function readTramitarNewLines() {
  document.querySelectorAll('.tramitar-new-prod').forEach(function(inp) {
    var i = Number(inp.dataset.newline);
    if (tramitarNewLines[i]) tramitarNewLines[i].Producto = inp.value.trim();
  });
  document.querySelectorAll('.tramitar-new-pres').forEach(function(inp) {
    var i = Number(inp.dataset.newline);
    if (tramitarNewLines[i]) tramitarNewLines[i].Presentacion = inp.value.trim();
  });
  document.querySelectorAll('.tramitar-new-cant').forEach(function(inp) {
    var i = Number(inp.dataset.newline);
    if (tramitarNewLines[i]) tramitarNewLines[i].Cantidad = Number(inp.value) || 0;
  });
  document.querySelectorAll('.tramitar-new-cantdev').forEach(function(inp) {
    var i = Number(inp.dataset.newline);
    if (tramitarNewLines[i]) tramitarNewLines[i].Cant_Entregada = Number(inp.value) || 0;
  });
}

function buildTramitarProductSearch(lineIdx) {
  var inp = document.querySelector('.tramitar-new-prod[data-newline="' + lineIdx + '"]');
  if (!inp) return;

  inp.addEventListener('input', function() {
    var q = this.value.toLowerCase().trim();
    var empSel = '';
    if (tramitarDevKey) {
      var devLinesRef = devLineasBase(tramitarDevKey);
      if (devLinesRef.length) empSel = devLinesRef[0].Empresa || '';
    }
    closeAllAutocompleteDev();
    if (q.length < 1) return;

    var matches = catalogoProductosDev.filter(function(p) {
      var matchName = (p.producto||'').toLowerCase().indexOf(q) >= 0;
      var matchEmp = !empSel || !p.empresa || p.empresa === empSel;
      return matchName && matchEmp;
    });

    var seen = {};
    matches = matches.filter(function(p) {
      var key = p.producto + '||' + p.presentacion;
      if (seen[key]) return false;
      seen[key] = true;
      return true;
    });

    if (!matches.length) return;

    var list = document.createElement('div');
    list.className = 'autocomplete-list';
    list.style.cssText = 'position:fixed;z-index:2000;background:white;border:1px solid #cbd5e0;border-radius:6px;box-shadow:0 4px 16px rgba(0,0,0,0.12);overflow-y:auto';

    matches.slice(0, 15).forEach(function(p) {
      var item = document.createElement('div');
      item.style.cssText = 'padding:8px 12px;cursor:pointer;font-size:0.84rem;border-bottom:1px solid #f0f4f8;display:flex;justify-content:space-between;align-items:center;gap:16px';
      item.innerHTML = '<span style="font-weight:600;white-space:nowrap;overflow:hidden;text-overflow:ellipsis">' + escHtml(p.producto||'') + '</span><span style="color:#718096;font-size:0.76rem;white-space:nowrap;flex-shrink:0">' + escHtml(p.presentacion||'') + '</span>';
      item.addEventListener('mousedown', function(ev) {
        ev.preventDefault();
        inp.value = p.producto;
        tramitarNewLines[lineIdx].Producto = p.producto;
        tramitarNewLines[lineIdx].Presentacion = p.presentacion || '';
        var presInp = document.querySelector('.tramitar-new-pres[data-newline="' + lineIdx + '"]');
        if (presInp) presInp.value = p.presentacion || '';
        closeAllAutocompleteDev();
      });
      item.addEventListener('mouseover', function() { this.style.background = '#f0f8ff'; });
      item.addEventListener('mouseout', function() { this.style.background = 'white'; });
      list.appendChild(item);
    });

    document.body.appendChild(list);
    _positionAcDropdownDev(inp, list, 300);
    activeAutocompleteDev = list;
  });

  inp.addEventListener('blur', function() {
    setTimeout(closeAllAutocompleteDev, 150);
  });
}

function toggleTramitarSeccion(tipo, enabled) {
  var fields = document.getElementById('tramitar-' + tipo + '-fields');
  var seccion = document.getElementById('tramitar-seccion-' + tipo);
  if (fields) fields.style.display = enabled ? 'grid' : 'none';
  if (seccion) seccion.style.opacity = enabled ? '1' : '0.5';
}

function toggleBulkTramitarSeccion(tipo, enabled) {
  var fields = document.getElementById('bulk-tramitar-' + tipo + '-fields');
  var seccion = document.getElementById('bulk-tramitar-seccion-' + tipo);
  if (fields) fields.style.display = enabled ? 'grid' : 'none';
  if (seccion) seccion.style.opacity = enabled ? '1' : '0.5';
}

function closeTramitarDev() {
  document.getElementById('tramitar-dev-overlay').classList.remove('show');
  tramitarDevKey = null;
  tramitarDevLines = [];
  tramitarNewLines = [];
  tramitarModoCompletar = false;
  closeAllAutocompleteDev();
}

document.getElementById('tramitar-dev-overlay').addEventListener('click', function(e) { if (isBackdropClick(e)) closeTramitarDev(); });

var _pendingContabDev = null;
async function tramitarYEnviarDev() {
  var devLines = devLineasBase(tramitarDevKey);
  var empresaDev = devLines.length ? (devLines[0].Empresa || '') : '';

  // Solo se emite remisión nueva (y por tanto envío a contabilidad) si se
  // tramita un lado que aún no tiene remisión. Si no, solo se guarda.
  // (Misma condición que pedidos.js con guardarYEnviar.)
  var _ingEn = document.getElementById('tramitar-ingreso-enabled').checked;
  var _salEn = document.getElementById('tramitar-salida-enabled').checked;
  var _rowRemIng = devLines.length ? String(devLines[0].Remision_Ingreso || devLines[0].Remision || '').trim() : '';
  var _rowRemSal = devLines.length ? String(devLines[0].Remision_Salida || '').trim() : '';
  var _emiteRemDev = (_ingEn && !_rowRemIng) || (_salEn && !_rowRemSal);

  _pendingContabDev = null;
  if (_emiteRemDev && typeof NOTIF !== 'undefined' && NOTIF.confirmarEnvioContabilidad) {
    var r = await NOTIF.confirmarEnvioContabilidad(empresaDev, 'devoluciones');
    if (!r.confirmed) return;
    _pendingContabDev = r;
  }
  await saveTramitarDev();
}

async function saveTramitarDev() {
  var ingresoEnabled = document.getElementById('tramitar-ingreso-enabled').checked;
  var salidaEnabled = document.getElementById('tramitar-salida-enabled').checked;
  var remIngreso = ingresoEnabled ? document.getElementById('tramitar-remision-ingreso').value.trim() : '';
  var bodegaIngreso = ingresoEnabled ? document.getElementById('tramitar-bodega-ingreso').value : '';
  var fechaIngreso = ingresoEnabled ? document.getElementById('tramitar-fecha-ingreso').value : '';
  var remSalida = salidaEnabled ? document.getElementById('tramitar-remision-salida').value.trim() : '';
  var bodegaSalida = salidaEnabled ? document.getElementById('tramitar-bodega-salida').value : '';
  var fechaSalida = salidaEnabled ? document.getElementById('tramitar-fecha-salida').value : '';
  if (ingresoEnabled && !fechaIngreso) { showToast('Selecciona la fecha de ingreso', '#e74c3c'); return; }
  if (salidaEnabled && !fechaSalida) { showToast('Selecciona la fecha de salida', '#e74c3c'); return; }

  var _cantExcede = null;
  document.querySelectorAll('.tramitar-cant').forEach(function(inp) {
    var i = Number(inp.dataset.line);
    if (!tramitarDevLines[i]) return;
    var v = Number(inp.value) || 0;
    if (v < 0) v = 0;
    var maxC = Number(tramitarDevLines[i].Cantidad) || 0;
    if (maxC && v > maxC) _cantExcede = tramitarDevLines[i].Producto || ('línea ' + (i + 1));
    tramitarDevLines[i].Cant_Entregada = v;
  });
  if (_cantExcede) {
    showToast('La cantidad devuelta no puede superar la solicitada (' + _cantExcede + ')', '#e74c3c');
    return;
  }

  readTramitarNewLines();
  var validNewLines = tramitarNewLines.filter(function(l) { return l.Producto; });

  var devLines = devLineasBase(tramitarDevKey);
  var empresaDev = devLines.length ? (devLines[0].Empresa || '') : '';

  var btn = document.getElementById('btn-tramitar-dev');
  btn.disabled = true;
  btn.textContent = '⏳ Guardando...';

  try {
    var payload = {
      action: 'tramitarDevolucion',
      Empresa: empresaDev,
      generar_remision_ingreso: ingresoEnabled,
      Remision_Ingreso: remIngreso,
      Bodega_Ingreso: bodegaIngreso,
      Fecha_Ingreso: fechaIngreso,
      generar_remision_salida: salidaEnabled,
      Remision_Salida: remSalida,
      Bodega_Salida: bodegaSalida,
      Fecha_Salida: fechaSalida,
      lineas: tramitarDevLines.map(function(l) { return { id: l.id, Cant_Entregada: l.Cant_Entregada }; })
    };
    if (validNewLines.length) {
      payload.nuevas_lineas = validNewLines.map(function(l) {
        return { Producto: l.Producto, Presentacion: l.Presentacion || '', Cantidad: Number(l.Cantidad) || 0, Cant_Entregada: Number(l.Cant_Entregada) || 0 };
      });
    }
    var result = await apiPost(payload);
    if (!result.ok) throw new Error(result.error || 'Error al tramitar');
    var _finalRemIng = result.remision_ingreso || remIngreso;
    var _finalRemSal = result.remision_salida || remSalida;
    if (_pendingContabDev && (_finalRemIng || _finalRemSal) && typeof NOTIF !== 'undefined') {
      try {
        var head = devLines.length ? devLines[0] : {};
        var _allLines = tramitarDevLines.concat(validNewLines.map(function(l) {
          return { Producto: l.Producto, Presentacion: l.Presentacion, Cantidad: l.Cantidad, Cant_Entregada: l.Cant_Entregada };
        }));
        var _entregas = _allLines.map(function(l) {
          return { producto: l.Producto||'', presentacion: l.Presentacion||'', cantidad: Number(l.Cant_Entregada)||0, valor_unitario: 0, valor_total: 0, bonificado: 'No' };
        }).filter(function(p) { return p.cantidad > 0; });
        var _left = [['Cliente', head.Cliente||''], ['NIT', head.NIT||''], ['Vendedor', head.Vendedor||''], ['Telefono', head.Telefono||'']];
        var _right = [['Direccion', head.Direccion||''], ['Municipio', head.Municipio||''], ['Departamento', head.Departamento||''], ['Bodega', '']];
        var jsPDFDoc = null;
        if (ingresoEnabled && _finalRemIng) {
          _right[3] = ['Bodega', bodegaIngreso||''];
          var rI = generarRemisionPDF({ empresa: empresaDev, consecutivo: head.Consecutivo||'', doc_title:'REMISION DE INGRESO', ref_label:'Devolucion', date_label:'Fecha remision', fecha_entrega: fechaIngreso, remision: _finalRemIng, left_fields: _left, right_fields: _right, observaciones: head.Observaciones||'', entregas: _entregas, qty_header:'Cant. Devuelta', file_prefix:'Remision_Ingreso_Devolucion', return_doc: true, copies:['COPIA - CONTABILIDAD'] });
          if (rI) jsPDFDoc = rI.doc;
        }
        if (salidaEnabled && _finalRemSal) {
          _right[3] = ['Bodega', bodegaSalida||''];
          var opts = { empresa: empresaDev, consecutivo: head.Consecutivo||'', doc_title:'REMISION DE SALIDA', ref_label:'Devolucion', date_label:'Fecha remision', fecha_entrega: fechaSalida, remision: _finalRemSal, left_fields: _left, right_fields: _right, observaciones: head.Observaciones||'', entregas: _entregas, qty_header:'Cant. Devuelta', file_prefix:'Remision_Salida_Devolucion', return_doc: true, copies:['COPIA - CONTABILIDAD'] };
          if (jsPDFDoc) opts._doc = jsPDFDoc;
          var rS = generarRemisionPDF(opts);
          if (rS) jsPDFDoc = rS.doc;
        }
        if (jsPDFDoc) {
          // + la solicitud (con las líneas agregadas en este trámite, que quedan como parte de la devolución)
          _devAgregarSolicitudPDF(jsPDFDoc, head, devLines.concat(validNewLines.map(function(l) {
            return { Producto: l.Producto, Presentacion: l.Presentacion || '', Cantidad: Number(l.Cantidad) || 0, Valor_Unitario: 0, Valor_Total: 0 };
          })));
          var refP = [(head.Consecutivo||'')];
          if (_finalRemIng) refP.push('RE ' + _finalRemIng);
          if (_finalRemSal) refP.push('RS ' + _finalRemSal);
          await NOTIF.enviarPDFContabilidad(jsPDFDoc, {
            modulo: 'devoluciones', referencia: refP.join(' · '),
            titulo: 'Remisión devolución — ' + (head.Cliente||''),
            docLabel: 'Remisión', accionManual: 'Enviar', empresa: empresaDev,
            contabIds: _pendingContabDev.contabIds, contabNames: _pendingContabDev.contabNames
          });
        } else {
          throw new Error('no se pudo armar el PDF de la remisión');
        }
      } catch (e) { NOTIF.falloEnvio(e, 'Enviar'); }
    }
    _pendingContabDev = null;
    closeTramitarDev();
    var toastDev = ['✅ Devolución tramitada'];
    if (result.nuevas_added) toastDev.push(result.nuevas_added + ' línea(s) agregada(s)');
    if (result.remision_ingreso) toastDev.push('RE: ' + result.remision_ingreso);
    if (result.remision_salida) toastDev.push('RS: ' + result.remision_salida);
    showToast(toastDev.join(' · '));
    await loadDevoluciones();
  } catch (err) {
    showToast('❌ Error: ' + err.message, '#e74c3c');
    btn.disabled = false;
    btn.textContent = '✓ Tramitar y enviar';
    _pendingContabDev = null;
  }
}

// ══════════════════════════════════════════
// ── REABRIR: remisión de ingreso / salida ADICIONAL ──
// ══════════════════════════════════════════
// La devolución sigue Tramitada y sus remisiones/stock no se tocan: cada remisión
// adicional se guarda como filas NUEVAS (Tipo_Adicional + Linea_Origen_Id) con su
// propia cantidad. El tope por línea (vigente + nuevo ≤ Cant. Solicitada, sin
// contar remisiones anuladas) lo hace cumplir la acción del servidor.
async function openReabrirDev(key) {
  if (!AUTH.canReabrirDevolucion()) { showToast('No tienes permiso para reabrir devoluciones.', '#e74c3c'); return; }
  var lines = devLineasBase(key);
  if (!lines.length) return;
  var head = lines[0];
  if (!lines.every(function(l) { return l.Estado === 'Tramitada'; })) {
    showToast('Primero hay que tramitar la devolución.', '#e67e22'); return;
  }
  if (lines.some(function(l) { return l.Historico; })) {
    showToast('Las cargas históricas no admiten remisiones adicionales.', '#e67e22'); return;
  }
  if (lines.some(function(l) { return l.Muestra_Id != null; })) {
    showToast('Las devoluciones de muestras no admiten remisiones adicionales.', '#e67e22'); return;
  }
  await devCargarAnuladas();   // el saldo de cada línea descuenta las remisiones anuladas
  reabrirDevKey = key;
  var extras = devLineasAdicionales(key);
  reabrirDevLines = lines.map(function(l) {
    var ext = extras.filter(function(e) { return e.Linea_Origen_Id === l.id; });
    return {
      id: l.id, Consecutivo: l.Consecutivo || '', Producto: l.Producto || '', Presentacion: l.Presentacion || '',
      Cantidad: Number(l.Cantidad) || 0,
      vigIng: devCantVigente(l, ext, 'Ingreso', devRemAnuladas),
      vigSal: devCantVigente(l, ext, 'Salida', devRemAnuladas),
      cant_ingreso: 0, cant_salida: 0
    };
  });

  var consecSet = {};
  lines.forEach(function(l) { if (l.Consecutivo != null && l.Consecutivo !== '') consecSet[l.Consecutivo] = 1; });
  var consecList = Object.keys(consecSet).sort(function(a, b) { return (Number(a)||0) - (Number(b)||0); });
  document.getElementById('reabrir-dev-meta').innerHTML =
    '<span>📋 Consec: ' + escHtml(consecList.length ? consecList.join(', ') : '—') + '</span>' +
    '<span>👤 ' + escHtml(head.Cliente || '—') + '</span>' +
    '<span>' + escHtml(getSiglaDev(head.Empresa)) + '</span>';

  document.getElementById('reabrir-ingreso-enabled').checked = true;
  document.getElementById('reabrir-salida-enabled').checked = false;
  document.getElementById('reabrir-bodega-ingreso').value = 'Productos Buenos';
  document.getElementById('reabrir-bodega-salida').value = 'Productos Buenos';
  document.getElementById('reabrir-fecha-ingreso').value = today();
  document.getElementById('reabrir-fecha-salida').value = today();
  document.getElementById('reabrir-nota').value = '';
  toggleReabrirSeccion('ingreso', true);
  toggleReabrirSeccion('salida', false);
  renderReabrirTable();

  var btn = document.getElementById('btn-reabrir-dev');
  btn.disabled = false;
  btn.textContent = '✓ Emitir remisión adicional';
  document.getElementById('reabrir-dev-overlay').classList.add('show');
}

function closeReabrirDev() {
  document.getElementById('reabrir-dev-overlay').classList.remove('show');
  reabrirDevKey = null;
  reabrirDevLines = [];
}

document.getElementById('reabrir-dev-overlay').addEventListener('click', function(e) { if (isBackdropClick(e)) closeReabrirDev(); });

function toggleReabrirSeccion(tipo, enabled) {
  var fields = document.getElementById('reabrir-' + tipo + '-fields');
  var seccion = document.getElementById('reabrir-seccion-' + tipo);
  if (fields) fields.style.display = enabled ? 'grid' : 'none';
  if (seccion) seccion.style.opacity = enabled ? '1' : '0.5';
  document.querySelectorAll('.reabrir-cant-' + tipo).forEach(function(inp) { inp.disabled = !enabled; });
  var th = document.getElementById('reabrir-th-' + tipo);
  if (th) th.style.opacity = enabled ? '1' : '0.4';
}

function renderReabrirTable() {
  var ingOn = document.getElementById('reabrir-ingreso-enabled').checked;
  var salOn = document.getElementById('reabrir-salida-enabled').checked;
  var tbody = document.getElementById('reabrir-lines');
  tbody.innerHTML = reabrirDevLines.map(function(l, i) {
    var maxIng = Math.max(0, l.Cantidad - l.vigIng);
    var maxSal = Math.max(0, l.Cantidad - l.vigSal);
    return '<tr>' +
      '<td style="color:#a0aec0;font-size:0.74rem">' + (i+1) + '</td>' +
      '<td style="text-align:center;font-weight:600;font-size:0.78rem">' + escHtml(l.Consecutivo || '—') + '</td>' +
      '<td style="font-weight:600">' + escHtml(l.Producto || '—') + '</td>' +
      '<td>' + escHtml(l.Presentacion || '—') + '</td>' +
      '<td style="text-align:right">' + l.Cantidad + '</td>' +
      '<td style="text-align:right;color:#e65100;font-weight:600">' + l.vigIng + '</td>' +
      '<td style="text-align:right;color:#2e7d32;font-weight:600">' + l.vigSal + '</td>' +
      '<td><input class="ef reabrir-cant-ingreso" data-line="' + i + '" data-max="' + maxIng + '" type="number" min="0" max="' + maxIng + '" value="' + (l.cant_ingreso || '') + '" placeholder="máx. ' + maxIng + '"' + (ingOn ? '' : ' disabled') + ' style="width:100px;text-align:right"></td>' +
      '<td><input class="ef reabrir-cant-salida" data-line="' + i + '" data-max="' + maxSal + '" type="number" min="0" max="' + maxSal + '" value="' + (l.cant_salida || '') + '" placeholder="máx. ' + maxSal + '"' + (salOn ? '' : ' disabled') + ' style="width:100px;text-align:right"></td>' +
    '</tr>';
  }).join('');

  // Nunca se puede superar lo que aún falta por devolver/reponer de la línea.
  ['ingreso', 'salida'].forEach(function(tipo) {
    document.querySelectorAll('.reabrir-cant-' + tipo).forEach(function(inp) {
      inp.addEventListener('input', function() {
        var i = Number(this.dataset.line);
        var maxV = Number(this.dataset.max) || 0;
        var v = Number(this.value) || 0;
        if (v < 0) { v = 0; this.value = '0'; }
        if (v > maxV) { v = maxV; this.value = String(maxV); }
        reabrirDevLines[i]['cant_' + tipo] = v;
      });
    });
  });
}

async function guardarReabrirDev() {
  var ingOn = document.getElementById('reabrir-ingreso-enabled').checked;
  var salOn = document.getElementById('reabrir-salida-enabled').checked;
  if (!ingOn && !salOn) { showToast('Marca al menos una remisión (ingreso o salida)', '#e74c3c'); return; }
  var fechaIng = document.getElementById('reabrir-fecha-ingreso').value;
  var fechaSal = document.getElementById('reabrir-fecha-salida').value;
  if (ingOn && !fechaIng) { showToast('Selecciona la fecha de ingreso', '#e74c3c'); return; }
  if (salOn && !fechaSal) { showToast('Selecciona la fecha de salida', '#e74c3c'); return; }

  document.querySelectorAll('.reabrir-cant-ingreso').forEach(function(inp) { reabrirDevLines[Number(inp.dataset.line)].cant_ingreso = Number(inp.value) || 0; });
  document.querySelectorAll('.reabrir-cant-salida').forEach(function(inp) { reabrirDevLines[Number(inp.dataset.line)].cant_salida = Number(inp.value) || 0; });
  if (ingOn && !reabrirDevLines.some(function(l) { return l.cant_ingreso > 0; })) {
    showToast('Indica la cantidad de ingreso en al menos una línea (o desmarca el ingreso)', '#e74c3c'); return;
  }
  if (salOn && !reabrirDevLines.some(function(l) { return l.cant_salida > 0; })) {
    showToast('Indica la cantidad de salida en al menos una línea (o desmarca la salida)', '#e74c3c'); return;
  }

  var devLines = devLineasBase(reabrirDevKey);
  var head = devLines.length ? devLines[0] : {};
  var empresaDev = head.Empresa || '';

  // Siempre se emite al menos una remisión nueva → se pregunta el envío a
  // contabilidad (mismo flujo que al tramitar).
  _pendingContabDev = null;
  if (typeof NOTIF !== 'undefined' && NOTIF.confirmarEnvioContabilidad) {
    var conf = await NOTIF.confirmarEnvioContabilidad(empresaDev, 'devoluciones');
    if (!conf.confirmed) return;
    _pendingContabDev = conf;
  }

  var btn = document.getElementById('btn-reabrir-dev');
  btn.disabled = true;
  btn.textContent = '⏳ Guardando...';

  try {
    var bodegaIng = document.getElementById('reabrir-bodega-ingreso').value;
    var bodegaSal = document.getElementById('reabrir-bodega-salida').value;
    var result = await apiPost({
      action: 'agregarRemisionAdicionalDevolucion',
      ingreso: ingOn ? { Bodega: bodegaIng, Fecha: fechaIng } : null,
      salida: salOn ? { Bodega: bodegaSal, Fecha: fechaSal } : null,
      Observaciones: document.getElementById('reabrir-nota').value.trim(),
      lineas: reabrirDevLines.map(function(l) { return { id: l.id, cant_ingreso: l.cant_ingreso, cant_salida: l.cant_salida }; })
    });
    if (!result.ok) throw new Error(result.error || 'Error al emitir la remisión adicional');
    var remIng = result.remision_ingreso || '';
    var remSal = result.remision_salida || '';

    if (_pendingContabDev && (remIng || remSal) && typeof NOTIF !== 'undefined') {
      try {
        var left = [['Cliente', head.Cliente||''], ['NIT', head.NIT||''], ['Vendedor', head.Vendedor||''], ['Telefono', head.Telefono||'']];
        var right = [['Direccion', head.Direccion||''], ['Municipio', head.Municipio||''], ['Departamento', head.Departamento||''], ['Bodega', '']];
        function _entregasAd(campo) {
          return reabrirDevLines.map(function(l) {
            return { producto: l.Producto||'', presentacion: l.Presentacion||'', cantidad: Number(l[campo])||0, valor_unitario: 0, valor_total: 0, bonificado: 'No' };
          }).filter(function(p) { return p.cantidad > 0; });
        }
        var jsPDFDoc = null;
        if (remIng) {
          right[3] = ['Bodega', bodegaIng||''];
          var rI = generarRemisionPDF({ empresa: empresaDev, consecutivo: head.Consecutivo||'', doc_title:'REMISION DE INGRESO', ref_label:'Devolucion', date_label:'Fecha remision', fecha_entrega: fechaIng, remision: remIng, left_fields: left, right_fields: right, observaciones: document.getElementById('reabrir-nota').value.trim(), entregas: _entregasAd('cant_ingreso'), qty_header:'Cant. Devuelta', file_prefix:'Remision_Ingreso_Devolucion', return_doc: true, copies:['COPIA - CONTABILIDAD'] });
          if (rI) jsPDFDoc = rI.doc;
        }
        if (remSal) {
          right[3] = ['Bodega', bodegaSal||''];
          var optsS = { empresa: empresaDev, consecutivo: head.Consecutivo||'', doc_title:'REMISION DE SALIDA', ref_label:'Devolucion', date_label:'Fecha remision', fecha_entrega: fechaSal, remision: remSal, left_fields: left, right_fields: right, observaciones: document.getElementById('reabrir-nota').value.trim(), entregas: _entregasAd('cant_salida'), qty_header:'Cant. Repuesta', file_prefix:'Remision_Salida_Devolucion', return_doc: true, copies:['COPIA - CONTABILIDAD'] };
          if (jsPDFDoc) optsS._doc = jsPDFDoc;
          var rS = generarRemisionPDF(optsS);
          if (rS) jsPDFDoc = rS.doc;
        }
        if (jsPDFDoc) {
          _devAgregarSolicitudPDF(jsPDFDoc, head, devLines);
          var refP = [(head.Consecutivo||'')];
          if (remIng) refP.push('RE ' + remIng);
          if (remSal) refP.push('RS ' + remSal);
          await NOTIF.enviarPDFContabilidad(jsPDFDoc, {
            modulo: 'devoluciones', referencia: refP.join(' · '),
            titulo: 'Remisión adicional devolución — ' + (head.Cliente||''),
            docLabel: 'Remisión', accionManual: 'Enviar', empresa: empresaDev,
            contabIds: _pendingContabDev.contabIds, contabNames: _pendingContabDev.contabNames
          });
        } else {
          throw new Error('no se pudo armar el PDF de la remisión');
        }
      } catch (e) { NOTIF.falloEnvio(e, 'Enviar'); }
    }
    _pendingContabDev = null;
    closeReabrirDev();
    var toastR = ['✅ Remisión adicional emitida'];
    if (remIng) toastR.push('RE: ' + remIng);
    if (remSal) toastR.push('RS: ' + remSal);
    showToast(toastR.join(' · '));
    await loadDevoluciones();
  } catch (err) {
    showToast('❌ Error: ' + err.message, '#e74c3c');
    btn.disabled = false;
    btn.textContent = '✓ Emitir remisión adicional';
    _pendingContabDev = null;
  }
}

// ── Tab switching ──
// Cambios se carga una sola vez, la primera vez que alguna pestaña lo necesita
// (Cambios, Detalle por Producto o Despachos). Devuelve la promesa de esa carga.
function ensureCambiosLoaded() {
  if (!window._cambiosLoaded && typeof loadCambios === 'function') {
    window._cambiosLoaded = true;
    window._cambiosPromise = loadCambios();
  }
  return window._cambiosPromise || Promise.resolve();
}

function switchTab(tab) {
  var tabs = [
    { id: 'tab-devoluciones', btn: 'tab-btn-dev', color: '#e67e22', key: 'devoluciones' },
    { id: 'tab-cambios', btn: 'tab-btn-cam', color: '#8e44ad', key: 'cambios' },
    { id: 'tab-porproducto', btn: 'tab-btn-prod', color: '#1a5276', key: 'porproducto' },
    { id: 'tab-despachos', btn: 'tab-btn-desp', color: '#16a085', key: 'despachos' }
  ];
  tabs.forEach(function(t) {
    var panel = document.getElementById(t.id);
    var btn = document.getElementById(t.btn);
    if (t.key === tab) {
      panel.style.display = 'block';
      btn.style.borderBottomColor = t.color;
      btn.style.color = t.color;
    } else {
      panel.style.display = 'none';
      btn.style.borderBottomColor = 'transparent';
      btn.style.color = '#718096';
    }
  });
  if (tab === 'cambios') ensureCambiosLoaded();
  if (tab === 'porproducto') {
    if (!window._cambiosLoaded) ensureCambiosLoaded().then(function() { calcularPorProducto(); });
    else calcularPorProducto();
  }
  if (tab === 'despachos') abrirDespachosDC();
}

// ══════════════════════════════════════════
// ── DETALLE POR PRODUCTO ──
// ══════════════════════════════════════════

var prodData = [];
var prodFiltered = [];
var prodFiltersAttached = false;
var prodSortCol = 'totalUds';
var prodSortDir = 'desc';

var PROD_SORT_COLS = {
  producto:  { fn: function(r) { return r.producto.toLowerCase(); }, type: 'string' },
  devCount:  { fn: function(r) { return r.devCount; }, type: 'number' },
  devCant:   { fn: function(r) { return r.devCant; }, type: 'number' },
  camCount:  { fn: function(r) { return r.camCount; }, type: 'number' },
  camCant:   { fn: function(r) { return r.camCant; }, type: 'number' },
  devValor:  { fn: function(r) { return r.devValor; }, type: 'number' },
  clientes:  { fn: function(r) { return Object.keys(r.clientes).length; }, type: 'number' },
  totalUds:  { fn: function(r) { return r.devCant + r.camCant; }, type: 'number' },
};

function toggleProdSort(col) {
  if (prodSortCol === col) {
    prodSortDir = prodSortDir === 'asc' ? 'desc' : 'asc';
  } else {
    prodSortCol = col;
    prodSortDir = col === 'producto' ? 'asc' : 'desc';
  }
  renderPorProducto();
}

function calcularPorProducto() {
  var map = {};

  devoluciones.forEach(function(r) {
    var prod = r.Producto || '';
    if (!prod) return;
    // Remisión de SALIDA adicional = reposición, no una devolución del cliente.
    if (r.Tipo_Adicional === 'Salida') return;
    var emp = r.Empresa || '';
    var fEmp = document.getElementById('fp-empresa').value;
    if (fEmp && emp !== fEmp) return;
    if (!map[prod]) map[prod] = { producto: prod, devCant: 0, devValor: 0, devCount: 0, camCant: 0, camCount: 0, empresas: {}, clientes: {}, motivos: {}, _devLines: [], _camLines: [] };
    var cant = Number(r.Cantidad) || 0;
    var cantEnt = Number(r.Cant_Entregada) || 0;
    var valor = Number(r.Valor_Total) || 0;
    map[prod].devCant += cantEnt || cant;
    map[prod].devValor += valor;
    // Un ingreso adicional suma unidades devueltas pero no es otra devolución.
    if (!r.Tipo_Adicional) map[prod].devCount++;
    if (emp) map[prod].empresas[getSiglaDev(emp)] = true;
    if (r.Cliente) map[prod].clientes[r.Cliente] = true;
    if (r.Motivo) map[prod].motivos[r.Motivo] = (map[prod].motivos[r.Motivo] || 0) + 1;
    map[prod]._devLines.push(r);
  });

  if (typeof cambios !== 'undefined') {
    cambios.forEach(function(r) {
      var tipo = (r.Tipo_Linea || '').toUpperCase();
      if (tipo !== 'CAMBIAR') return;
      var prod = r.Producto || '';
      if (!prod) return;
      var emp = r.Empresa || '';
      var fEmp = document.getElementById('fp-empresa').value;
      if (fEmp && emp !== fEmp) return;
      if (!map[prod]) map[prod] = { producto: prod, devCant: 0, devValor: 0, devCount: 0, camCant: 0, camCount: 0, empresas: {}, clientes: {}, motivos: {}, _devLines: [], _camLines: [] };
      var cant = Number(r.Cantidad) || 0;
      map[prod].camCant += cant;
      map[prod].camCount++;
      if (emp) map[prod].empresas[getSiglaCam ? getSiglaCam(emp) : getSiglaDev(emp)] = true;
      if (r.Cliente) map[prod].clientes[r.Cliente] = true;
      map[prod]._camLines.push(r);
    });
  }

  prodData = Object.keys(map).sort().map(function(k) { return map[k]; });

  if (!prodFiltersAttached) {
    document.getElementById('fp-empresa').addEventListener('change', function() { calcularPorProducto(); });
    document.getElementById('fp-buscar').addEventListener('input', debounce(renderPorProducto, 300));
    document.getElementById('fp-tipo').addEventListener('change', renderPorProducto);
    prodFiltersAttached = true;
  }

  renderPorProducto();
}

function clearProdFilters() {
  document.getElementById('fp-empresa').value = '';
  document.getElementById('fp-buscar').value = '';
  document.getElementById('fp-tipo').value = '';
  calcularPorProducto();
}

function refreshProdTab() {
  loadDevoluciones().then(function() {
    if (typeof loadCambios === 'function') loadCambios().then(function() { calcularPorProducto(); });
    else calcularPorProducto();
  });
}

function renderPorProducto() {
  var buscar = (document.getElementById('fp-buscar').value || '').toLowerCase().trim();
  var tipo = document.getElementById('fp-tipo').value;

  prodFiltered = prodData.filter(function(row) {
    if (buscar && row.producto.toLowerCase().indexOf(buscar) < 0) return false;
    if (tipo === 'devoluciones' && row.devCount === 0) return false;
    if (tipo === 'cambios' && row.camCount === 0) return false;
    return true;
  });

  var sortDef = PROD_SORT_COLS[prodSortCol];
  if (sortDef) {
    prodFiltered.sort(function(a, b) {
      var va = sortDef.fn(a), vb = sortDef.fn(b);
      var cmp = sortDef.type === 'string' ? va.localeCompare(vb, 'es') : va - vb;
      return prodSortDir === 'asc' ? cmp : -cmp;
    });
  }

  var totalDev = 0, totalCam = 0, totalValor = 0;
  prodFiltered.forEach(function(row) {
    totalDev += row.devCant;
    totalCam += row.camCant;
    totalValor += row.devValor;
  });

  document.getElementById('sp-productos').textContent = prodFiltered.length;
  document.getElementById('sp-total-dev').textContent = totalDev.toLocaleString('es-CO');
  document.getElementById('sp-total-cam').textContent = totalCam.toLocaleString('es-CO');
  document.getElementById('sp-valor').textContent = fmtMoney(totalValor);
  document.getElementById('row-ct-prod').textContent = '(' + prodFiltered.length + ' productos)';

  renderProdTable();
}

function renderProdTable() {
  var cols = [
    { label: '#', id: null },
    { label: 'Producto', id: 'producto' },
    { label: 'Dev.', id: 'devCount' },
    { label: 'Uds. Devueltas', id: 'devCant' },
    { label: 'Cambios', id: 'camCount' },
    { label: 'Uds. Cambios', id: 'camCant' },
    { label: 'Valor Dev.', id: 'devValor' },
    { label: 'Empresas', id: null },
    { label: 'Clientes', id: 'clientes' },
    { label: 'Motivo Principal', id: null },
    { label: '', id: null }
  ];
  document.getElementById('t-head-prod').innerHTML = cols.map(function(col) {
    if (!col.id) return '<th>' + col.label + '</th>';
    var active = prodSortCol === col.id;
    var dirCls = active ? (prodSortDir === 'asc' ? 'sort-asc' : 'sort-desc') : '';
    return '<th class="sortable ' + dirCls + '" onclick="toggleProdSort(\'' + col.id + '\')">' + col.label + '<span class="sort-icon"></span></th>';
  }).join('');

  var tbody = document.getElementById('t-body-prod');
  if (!prodFiltered.length) {
    tbody.innerHTML = '<tr><td colspan="' + cols.length + '"><div class="empty" style="text-align:center;padding:32px;color:#718096">No hay datos con los filtros seleccionados.</div></td></tr>';
    document.getElementById('t-foot-prod').innerHTML = '';
    return;
  }

  tbody.innerHTML = prodFiltered.map(function(row, i) {
    var empresasList = Object.keys(row.empresas).sort().join(', ') || '—';
    var clienteCount = Object.keys(row.clientes).length;
    var motivoPrincipal = '—';
    var maxMot = 0;
    Object.keys(row.motivos).forEach(function(m) {
      if (row.motivos[m] > maxMot) { maxMot = row.motivos[m]; motivoPrincipal = m; }
    });
    var totalUds = row.devCant + row.camCant;

    return '<tr>' +
      '<td style="color:#718096;font-size:0.78rem">' + (i + 1) + '</td>' +
      '<td style="font-weight:600;font-size:0.84rem;max-width:260px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap" title="' + escHtml(row.producto) + '">' + escHtml(row.producto) + '</td>' +
      '<td style="text-align:center"><span style="background:#fef5e7;color:#e67e22;padding:2px 8px;border-radius:10px;font-weight:700;font-size:0.78rem">' + row.devCount + '</span></td>' +
      '<td style="text-align:right;font-weight:700;color:' + (row.devCant > 0 ? '#e67e22' : '#cbd5e0') + '">' + row.devCant.toLocaleString('es-CO') + '</td>' +
      '<td style="text-align:center"><span style="background:#f3e8ff;color:#8e44ad;padding:2px 8px;border-radius:10px;font-weight:700;font-size:0.78rem">' + row.camCount + '</span></td>' +
      '<td style="text-align:right;font-weight:700;color:' + (row.camCant > 0 ? '#8e44ad' : '#cbd5e0') + '">' + row.camCant.toLocaleString('es-CO') + '</td>' +
      '<td style="text-align:right;font-weight:700;font-size:0.82rem">' + fmtMoney(row.devValor) + '</td>' +
      '<td style="font-size:0.76rem;max-width:120px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap" title="' + escHtml(empresasList) + '">' + escHtml(empresasList) + '</td>' +
      '<td style="text-align:center;font-weight:600">' + clienteCount + '</td>' +
      '<td style="font-size:0.76rem;max-width:140px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap" title="' + escHtml(motivoPrincipal) + '">' + escHtml(motivoPrincipal) + '</td>' +
      '<td><button class="btn-edit" onclick="openProdDetail(\'' + escHtml(row.producto).replace(/&#39;/g, "\\'") + '\')" title="Ver detalle" style="background:#1a5276;font-size:0.72rem;padding:4px 8px;border-radius:5px;color:white;border:none;cursor:pointer;font-weight:700">📋 Ver</button></td>' +
    '</tr>';
  }).join('');

  var tDev = 0, tCam = 0, tValor = 0;
  prodFiltered.forEach(function(r) { tDev += r.devCant; tCam += r.camCant; tValor += r.devValor; });
  document.getElementById('t-foot-prod').innerHTML =
    '<td></td><td style="font-size:0.84rem;color:#2d3748">TOTALES</td>' +
    '<td style="text-align:center">' + prodFiltered.reduce(function(s, r) { return s + r.devCount; }, 0) + '</td>' +
    '<td style="text-align:right;color:#e67e22">' + tDev.toLocaleString('es-CO') + '</td>' +
    '<td style="text-align:center">' + prodFiltered.reduce(function(s, r) { return s + r.camCount; }, 0) + '</td>' +
    '<td style="text-align:right;color:#8e44ad">' + tCam.toLocaleString('es-CO') + '</td>' +
    '<td style="text-align:right">' + fmtMoney(tValor) + '</td>' +
    '<td></td><td></td><td></td><td></td>';
}

function openProdDetail(producto) {
  var row = null;
  for (var i = 0; i < prodData.length; i++) {
    if (prodData[i].producto === producto) { row = prodData[i]; break; }
  }
  if (!row) return;

  document.getElementById('prod-detail-title').textContent = '📦 ' + row.producto;
  document.getElementById('prod-detail-sub').textContent =
    row.devCount + ' devolución(es) · ' + row.camCount + ' cambio(s) · ' + (row.devCant + row.camCant) + ' unidades totales';

  var html = '';

  if (row._devLines.length) {
    html += '<div style="margin-bottom:20px">' +
      '<div style="font-weight:700;font-size:0.88rem;color:#e67e22;margin-bottom:10px;display:flex;align-items:center;gap:8px">' +
        '<span style="background:#e67e22;color:white;padding:2px 10px;border-radius:10px;font-size:0.76rem">' + row.devCount + '</span> Devoluciones — ' + row.devCant.toLocaleString('es-CO') + ' uds — ' + fmtMoney(row.devValor) +
      '</div>' +
      '<div style="overflow-x:auto"><table style="font-size:0.82rem;width:100%"><thead><tr style="background:#fef5e7">' +
        '<th>Fecha</th><th>Empresa</th><th>Consec.</th><th>Cliente</th><th>Motivo</th><th style="text-align:right">Cantidad</th><th style="text-align:right">Devuelta</th><th style="text-align:right">Valor</th><th>Estado</th>' +
      '</tr></thead><tbody>';
    row._devLines.forEach(function(d) {
      var estado = d.Estado === 'Tramitada'
        ? '<span style="background:#d4edda;color:#155724;padding:2px 8px;border-radius:8px;font-size:0.72rem;font-weight:700">Tramitada</span>'
        : '<span style="background:#fff3cd;color:#856404;padding:2px 8px;border-radius:8px;font-size:0.72rem;font-weight:700">Pendiente</span>';
      html += '<tr>' +
        '<td style="white-space:nowrap">' + fmtDate(d.Fecha) + '</td>' +
        '<td><span class="sigla-badge ' + getSiglaClassDev(d.Empresa) + '">' + escHtml(getSiglaDev(d.Empresa)) + '</span></td>' +
        '<td style="text-align:center;font-weight:600">' + escHtml(d.Consecutivo || '—') + '</td>' +
        '<td style="font-weight:600">' + escHtml(d.Cliente || '—') + '</td>' +
        '<td style="font-size:0.76rem;max-width:130px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap" title="' + escHtml(d.Motivo || '') + '">' + escHtml(d.Motivo || '—') + '</td>' +
        '<td style="text-align:right">' + (Number(d.Cantidad) || 0) + '</td>' +
        '<td style="text-align:right;font-weight:700;color:#e67e22">' + (Number(d.Cant_Entregada) || 0) + '</td>' +
        '<td style="text-align:right;font-weight:700">' + fmtMoney(d.Valor_Total) + '</td>' +
        '<td>' + estado + '</td>' +
      '</tr>';
    });
    html += '</tbody></table></div></div>';
  }

  if (row._camLines.length) {
    html += '<div>' +
      '<div style="font-weight:700;font-size:0.88rem;color:#8e44ad;margin-bottom:10px;display:flex;align-items:center;gap:8px">' +
        '<span style="background:#8e44ad;color:white;padding:2px 10px;border-radius:10px;font-size:0.76rem">' + row.camCount + '</span> Cambios — ' + row.camCant.toLocaleString('es-CO') + ' uds' +
      '</div>' +
      '<div style="overflow-x:auto"><table style="font-size:0.82rem;width:100%"><thead><tr style="background:#f3e8ff">' +
        '<th>Fecha</th><th>Empresa</th><th>Consec.</th><th>Cliente</th><th style="text-align:right">Cantidad</th><th>Razón</th><th>Estado</th>' +
      '</tr></thead><tbody>';
    row._camLines.forEach(function(c) {
      var estado = (c.Estado || 'Pendiente');
      var estadoBadge = estado === 'Cerrado'
        ? '<span style="background:#d4edda;color:#155724;padding:2px 8px;border-radius:8px;font-size:0.72rem;font-weight:700">Cerrado</span>'
        : estado === 'Completado'
          ? '<span style="background:#cce5ff;color:#004085;padding:2px 8px;border-radius:8px;font-size:0.72rem;font-weight:700">Completado</span>'
          : '<span style="background:#fff3cd;color:#856404;padding:2px 8px;border-radius:8px;font-size:0.72rem;font-weight:700">' + escHtml(estado) + '</span>';
      html += '<tr>' +
        '<td style="white-space:nowrap">' + fmtDate(c.Fecha_Solicitud || c.Fecha) + '</td>' +
        '<td><span class="sigla-badge ' + getSiglaClassDev(c.Empresa) + '">' + escHtml(getSiglaDev(c.Empresa)) + '</span></td>' +
        '<td style="text-align:center;font-weight:600">' + escHtml(c.Consecutivo || '—') + '</td>' +
        '<td style="font-weight:600">' + escHtml(c.Cliente || '—') + '</td>' +
        '<td style="text-align:right;font-weight:700;color:#8e44ad">' + (Number(c.Cantidad) || 0) + '</td>' +
        '<td style="font-size:0.76rem;max-width:150px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap" title="' + escHtml(c.Razon || '') + '">' + escHtml(c.Razon || '—') + '</td>' +
        '<td>' + estadoBadge + '</td>' +
      '</tr>';
    });
    html += '</tbody></table></div></div>';
  }

  document.getElementById('prod-detail-body').innerHTML = html;
  document.getElementById('prod-detail-overlay').classList.add('show');
}

function closeProdDetail() {
  document.getElementById('prod-detail-overlay').classList.remove('show');
}

document.getElementById('prod-detail-overlay').addEventListener('click', function(e) { if (isBackdropClick(e)) closeProdDetail(); });

function exportProdExcel() {
  if (!prodFiltered.length) { showToast('No hay datos para exportar.', '#e74c3c'); return; }

  var data = prodFiltered.map(function(row, i) {
    var motivoPrincipal = '—';
    var maxMot = 0;
    Object.keys(row.motivos).forEach(function(m) {
      if (row.motivos[m] > maxMot) { maxMot = row.motivos[m]; motivoPrincipal = m; }
    });
    return {
      '#': i + 1,
      'Producto': row.producto,
      'N° Devoluciones': row.devCount,
      'Uds. Devueltas': row.devCant,
      'N° Cambios': row.camCount,
      'Uds. Cambios': row.camCant,
      'Valor Devoluciones': row.devValor,
      'Empresas': Object.keys(row.empresas).sort().join(', '),
      'N° Clientes': Object.keys(row.clientes).length,
      'Motivo Principal': motivoPrincipal
    };
  });

  var ws = XLSX.utils.json_to_sheet(data);
  ws['!cols'] = [
    { wch: 5 }, { wch: 35 }, { wch: 14 }, { wch: 14 }, { wch: 12 },
    { wch: 12 }, { wch: 18 }, { wch: 25 }, { wch: 12 }, { wch: 30 }
  ];
  var wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, 'Detalle por Producto');
  XLSX.writeFile(wb, 'Devoluciones_por_Producto_' + today() + '.xlsx');
  showToast('Excel exportado: ' + prodFiltered.length + ' productos');
}

// ── Bulk Tramitar (2-step wizard) ──
var bulkTramitarData = { keys: [], groups: [], allLines: [] };

function openBulkTramitarDev() {
  var keys = Object.keys(selectedDevKeys).filter(function(k) { return selectedDevKeys[k]; });
  if (!keys.length) { showToast('Selecciona al menos una devolución pendiente', '#e74c3c'); return; }

  var allLines = [];
  var groupMap = {};
  var groupOrder = [];

  keys.forEach(function(key) {
    var lines = devoluciones.filter(function(r) {
      return devGroupKey(r) === key;
    });
    if (!lines.length) return;
    var r = lines[0];
    var gKey = (r.Empresa || '') + '||' + (r.Fecha || '') + '||' + (r.Cliente || '');
    if (!groupMap[gKey]) {
      groupMap[gKey] = {
        empresa: r.Empresa, empresaSigla: getSiglaDev(r.Empresa), empresaClass: getSiglaClassDev(r.Empresa),
        fecha: r.Fecha, cliente: r.Cliente || '—',
        consecutivos: [], nProds: 0, totalCant: 0, totalValor: 0, devKeys: []
      };
      groupOrder.push(gKey);
    }
    var g = groupMap[gKey];
    g.nProds += lines.length;
    g.devKeys.push(key);
    lines.forEach(function(l) {
      if (l.Consecutivo != null && l.Consecutivo !== '' && g.consecutivos.indexOf(l.Consecutivo) < 0) {
        g.consecutivos.push(l.Consecutivo);
      }
      g.totalCant += Number(l.Cantidad) || 0;
      g.totalValor += Number(l.Valor_Total) || 0;
      allLines.push({
        id: l.__row || l.id, Producto: l.Producto, Presentacion: l.Presentacion,
        Cantidad: l.Cantidad, Cant_Entregada: l.Cant_Entregada || 0,
        Consecutivo: l.Consecutivo || '—', Cliente: r.Cliente || '—'
      });
    });
  });

  var groups = groupOrder.map(function(k) { return groupMap[k]; });
  bulkTramitarData = { keys: keys, groups: groups, allLines: allLines };

  document.getElementById('bulk-tramitar-meta').innerHTML =
    '<span>' + keys.length + ' devolución(es)</span>' +
    '<span>' + groups.length + ' grupo(s) por empresa/fecha/cliente</span>' +
    '<span>' + allLines.length + ' línea(s) de producto</span>';

  var groupsHtml = groups.map(function(g, gi) {
    return '<div style="background:#f7fafc;border:1px solid #e2e8f0;border-radius:8px;padding:14px 16px;margin-bottom:10px">' +
      '<div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:8px">' +
        '<div style="display:flex;align-items:center;gap:10px">' +
          '<span class="sigla-badge ' + g.empresaClass + '">' + escHtml(g.empresaSigla) + '</span>' +
          '<span style="font-weight:700;font-size:0.9rem;color:#2d3748">' + escHtml(g.cliente) + '</span>' +
          '<span style="font-size:0.78rem;color:#718096">📅 ' + fmtDate(g.fecha) + '</span>' +
        '</div>' +
        '<div style="display:flex;gap:8px;align-items:center">' +
          '<span style="background:#edf2f7;padding:3px 10px;border-radius:10px;font-size:0.76rem;font-weight:600;color:#4a5568">' + g.nProds + ' producto(s)</span>' +
          '<span style="font-weight:700;font-size:0.86rem;color:#2d3748">' + fmtMoney(g.totalValor) + '</span>' +
        '</div>' +
      '</div>' +
      '<div style="display:flex;gap:6px;flex-wrap:wrap;align-items:center">' +
        '<span style="font-size:0.76rem;color:#718096;font-weight:600">Consecutivos:</span>' +
        g.consecutivos.map(function(c) {
          return '<span style="background:#e2e8f0;padding:2px 8px;border-radius:6px;font-size:0.78rem;font-weight:600;color:#2d3748">' + escHtml(c) + '</span>';
        }).join('') +
        '<span style="font-size:0.76rem;color:#718096;margin-left:8px">Cant. total: <strong>' + g.totalCant + '</strong></span>' +
      '</div>' +
    '</div>';
  }).join('');
  document.getElementById('bulk-tramitar-groups').innerHTML = groupsHtml;

  document.getElementById('bulk-step-1').style.display = 'block';
  document.getElementById('bulk-step-2').style.display = 'none';
  document.getElementById('btn-bulk-next').style.display = 'inline-block';
  document.getElementById('btn-bulk-back').style.display = 'none';
  document.getElementById('btn-bulk-tramitar-dev').style.display = 'none';
  document.getElementById('bulk-tramitar-title').textContent = '📝 Vista General — Devoluciones Seleccionadas';
  document.getElementById('bulk-tramitar-footer-msg').textContent = 'Revisa las devoluciones y continúa al detalle';

  document.getElementById('bulk-tramitar-dev-overlay').classList.add('show');
}

function bulkTramitarNext() {
  document.getElementById('bulk-step-1').style.display = 'none';
  document.getElementById('bulk-step-2').style.display = 'block';
  document.getElementById('btn-bulk-next').style.display = 'none';
  document.getElementById('btn-bulk-back').style.display = 'inline-block';
  document.getElementById('btn-bulk-tramitar-dev').style.display = 'inline-block';
  document.getElementById('bulk-tramitar-title').textContent = '📝 Detalle de Productos y Trámite';
  document.getElementById('bulk-tramitar-footer-msg').innerHTML = 'Se actualizará el estado a <strong>Tramitada</strong> en todas las seleccionadas';

  var linesHtml = bulkTramitarData.allLines.map(function(l, i) {
    return '<tr>' +
      '<td style="color:#a0aec0;font-size:0.74rem">' + (i + 1) + '</td>' +
      '<td style="font-weight:600;font-size:0.78rem;text-align:center">' + escHtml(l.Consecutivo) + '</td>' +
      '<td style="font-size:0.78rem;max-width:120px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap" title="' + escHtml(l.Cliente || '') + '">' + escHtml(l.Cliente) + '</td>' +
      '<td style="font-weight:600">' + escHtml(l.Producto || '—') + '</td>' +
      '<td style="font-size:0.78rem">' + escHtml(l.Presentacion || '—') + '</td>' +
      '<td style="text-align:right">' + (l.Cantidad || 0) + '</td>' +
      '<td><input class="ef bulk-cant-dev" data-idx="' + i + '" type="number" min="0" max="' + (l.Cantidad || 9999) + '" value="' + (Number(l.Cant_Entregada) || Number(l.Cantidad) || 0) + '" style="width:100px;text-align:right"></td>' +
    '</tr>';
  }).join('');
  document.getElementById('bulk-tramitar-lines').innerHTML = linesHtml;

  document.getElementById('bulk-tramitar-remision-ingreso').value = '';
  var _elBRI = document.getElementById('bulk-tramitar-remision-ingreso');
  _elBRI.readOnly = true; _elBRI.style.background = '#f0f4f8'; _elBRI.placeholder = '(Auto al guardar)';
  var _chkBRI = document.getElementById('bulk-tramitar-remision-ingreso-auto'); if (_chkBRI) _chkBRI.checked = true;
  document.getElementById('bulk-tramitar-bodega-ingreso').value = 'Productos Buenos';
  document.getElementById('bulk-tramitar-fecha-ingreso').value = today();
  document.getElementById('bulk-tramitar-remision-salida').value = '';
  var _elBRS = document.getElementById('bulk-tramitar-remision-salida');
  _elBRS.readOnly = true; _elBRS.style.background = '#f0f4f8'; _elBRS.placeholder = '(Auto al guardar)';
  var _chkBRS = document.getElementById('bulk-tramitar-remision-salida-auto'); if (_chkBRS) _chkBRS.checked = true;
  document.getElementById('bulk-tramitar-bodega-salida').value = 'Productos Buenos';
  document.getElementById('bulk-tramitar-fecha-salida').value = today();

  var _chkBIngEn = document.getElementById('bulk-tramitar-ingreso-enabled');
  var _chkBSalEn = document.getElementById('bulk-tramitar-salida-enabled');
  if (_chkBIngEn) { _chkBIngEn.checked = true; toggleBulkTramitarSeccion('ingreso', true); }
  if (_chkBSalEn) { _chkBSalEn.checked = true; toggleBulkTramitarSeccion('salida', true); }

  document.getElementById('btn-bulk-tramitar-dev').disabled = false;
  document.getElementById('btn-bulk-tramitar-dev').textContent = '✓ Tramitar ' + bulkTramitarData.keys.length + ' devolución(es) y enviar';
}

function bulkTramitarBack() {
  document.getElementById('bulk-step-1').style.display = 'block';
  document.getElementById('bulk-step-2').style.display = 'none';
  document.getElementById('btn-bulk-next').style.display = 'inline-block';
  document.getElementById('btn-bulk-back').style.display = 'none';
  document.getElementById('btn-bulk-tramitar-dev').style.display = 'none';
  document.getElementById('bulk-tramitar-title').textContent = '📝 Vista General — Devoluciones Seleccionadas';
  document.getElementById('bulk-tramitar-footer-msg').textContent = 'Revisa las devoluciones y continúa al detalle';
}

function closeBulkTramitarDev() {
  document.getElementById('bulk-tramitar-dev-overlay').classList.remove('show');
}

document.getElementById('bulk-tramitar-dev-overlay').addEventListener('click', function(e) { if (isBackdropClick(e)) closeBulkTramitarDev(); });

// PDF de las remisiones de UNA devolución (ingreso y/o salida) a la contabilidad de su empresa.
// Mismo formato que el envío de «Tramitar y enviar»; lo usa el trámite masivo.
// o: { empresa, head, lineas:[{Producto,Presentacion,Cant_Entregada}], ingreso:{rem,bodega,fecha}|null, salida:{rem,bodega,fecha}|null,
//      solicitud: líneas originales de la devolución (devLineasBase) → se agrega la solicitud al final }
async function _devEnviarContabilidad(o) {
  var head = o.head || {};
  var entregas = o.lineas.map(function(l) {
    return { producto: l.Producto || '', presentacion: l.Presentacion || '', cantidad: Number(l.Cant_Entregada) || 0, valor_unitario: 0, valor_total: 0, bonificado: 'No' };
  }).filter(function(p) { return p.cantidad > 0; });
  var left = [['Cliente', head.Cliente || ''], ['NIT', head.NIT || ''], ['Vendedor', head.Vendedor || ''], ['Telefono', head.Telefono || '']];
  var right = [['Direccion', head.Direccion || ''], ['Municipio', head.Municipio || ''], ['Departamento', head.Departamento || ''], ['Bodega', '']];
  var doc = null;
  if (o.ingreso && o.ingreso.rem) {
    right[3] = ['Bodega', o.ingreso.bodega || ''];
    var rI = generarRemisionPDF({ empresa: o.empresa, consecutivo: head.Consecutivo || '', doc_title: 'REMISION DE INGRESO', ref_label: 'Devolucion', date_label: 'Fecha remision', fecha_entrega: o.ingreso.fecha, remision: o.ingreso.rem, left_fields: left, right_fields: right, observaciones: head.Observaciones || '', entregas: entregas, qty_header: 'Cant. Devuelta', file_prefix: 'Remision_Ingreso_Devolucion', return_doc: true, copies: ['COPIA - CONTABILIDAD'] });
    if (rI && rI.doc) doc = rI.doc;
  }
  if (o.salida && o.salida.rem) {
    right[3] = ['Bodega', o.salida.bodega || ''];
    var optsS = { empresa: o.empresa, consecutivo: head.Consecutivo || '', doc_title: 'REMISION DE SALIDA', ref_label: 'Devolucion', date_label: 'Fecha remision', fecha_entrega: o.salida.fecha, remision: o.salida.rem, left_fields: left, right_fields: right, observaciones: head.Observaciones || '', entregas: entregas, qty_header: 'Cant. Devuelta', file_prefix: 'Remision_Salida_Devolucion', return_doc: true, copies: ['COPIA - CONTABILIDAD'] };
    if (doc) optsS._doc = doc;
    var rS = generarRemisionPDF(optsS);
    if (rS && rS.doc) doc = rS.doc;
  }
  if (!doc) throw new Error('no se pudo armar el PDF de la remisión');
  if (o.solicitud) _devAgregarSolicitudPDF(doc, null, o.solicitud);
  var refP = [(head.Consecutivo || '')];
  if (o.ingreso && o.ingreso.rem) refP.push('RE ' + o.ingreso.rem);
  if (o.salida && o.salida.rem) refP.push('RS ' + o.salida.rem);
  await NOTIF.enviarPDFContabilidad(doc, {
    modulo: 'devoluciones', referencia: refP.join(' · '),
    titulo: 'Remisión devolución — ' + (head.Cliente || ''),
    docLabel: 'Remisión', accionManual: 'Enviar', empresa: o.empresa,
    remisiones: [o.ingreso && o.ingreso.rem, o.salida && o.salida.rem]
  });
}

async function saveBulkTramitarDev() {
  var ingresoEnabled = document.getElementById('bulk-tramitar-ingreso-enabled').checked;
  var salidaEnabled = document.getElementById('bulk-tramitar-salida-enabled').checked;
  var remIngreso = ingresoEnabled ? document.getElementById('bulk-tramitar-remision-ingreso').value.trim() : '';
  var bodegaIngreso = ingresoEnabled ? document.getElementById('bulk-tramitar-bodega-ingreso').value : '';
  var fechaIngreso = ingresoEnabled ? document.getElementById('bulk-tramitar-fecha-ingreso').value : '';
  var remSalida = salidaEnabled ? document.getElementById('bulk-tramitar-remision-salida').value.trim() : '';
  var bodegaSalida = salidaEnabled ? document.getElementById('bulk-tramitar-bodega-salida').value : '';
  var fechaSalida = salidaEnabled ? document.getElementById('bulk-tramitar-fecha-salida').value : '';

  if (ingresoEnabled && !fechaIngreso) { showToast('Selecciona la fecha de ingreso', '#e74c3c'); return; }
  if (salidaEnabled && !fechaSalida) { showToast('Selecciona la fecha de salida', '#e74c3c'); return; }

  document.querySelectorAll('.bulk-cant-dev').forEach(function(inp) {
    var idx = Number(inp.dataset.idx);
    if (bulkTramitarData.allLines[idx]) bulkTramitarData.allLines[idx].Cant_Entregada = Number(inp.value) || 0;
  });

  var keys = bulkTramitarData.keys;
  if (!keys.length) return;

  // Igual que «Tramitar y enviar» de una sola devolución: cada remisión nueva sale a la contabilidad de
  // su empresa. Antes el trámite masivo generaba las remisiones y no avisaba a nadie. Se confirma una
  // sola vez para todas (con las empresas que intervienen); cada PDF va a la contabilidad de SU empresa.
  var _hayContabBulk = false;
  if ((ingresoEnabled || salidaEnabled) && typeof NOTIF !== 'undefined' && NOTIF.confirmarEnvioContabilidad) {
    var _empBulk = [];
    keys.forEach(function(k) {
      var f = devoluciones.filter(function(r) { return devGroupKey(r) === k; })[0];
      var e = f ? (f.Empresa || '') : '';
      if (e && _empBulk.indexOf(e) < 0) _empBulk.push(e);
    });
    if (_empBulk.length) {
      var _confBulk = await NOTIF.confirmarEnvioContabilidad(_empBulk, 'devoluciones');
      if (!_confBulk.confirmed) return;
      _hayContabBulk = true;
    }
  }

  var btn = document.getElementById('btn-bulk-tramitar-dev');
  btn.disabled = true;
  btn.textContent = '⏳ Tramitando...';

  var totalUpdated = 0;
  var errors = [];
  var enviosFallidos = [];

  for (var ki = 0; ki < keys.length; ki++) {
    var key = keys[ki];
    var lines = devoluciones.filter(function(r) {
      return devGroupKey(r) === key;
    });
    if (!lines.length) continue;

    var lineas = lines.map(function(l) {
      var lineId = l.__row || l.id;
      var match = bulkTramitarData.allLines.filter(function(al) { return al.id === lineId; })[0];
      var cantDev = match ? (Number(match.Cant_Entregada) || 0) : (Number(l.Cant_Entregada) || Number(l.Cantidad) || 0);
      return { id: lineId, Cant_Entregada: cantDev };
    });

    try {
      var result = await apiPost({
        action: 'tramitarDevolucion',
        Empresa: lines[0].Empresa || '',
        generar_remision_ingreso: ingresoEnabled,
        Remision_Ingreso: remIngreso,
        Bodega_Ingreso: bodegaIngreso,
        Fecha_Ingreso: fechaIngreso,
        generar_remision_salida: salidaEnabled,
        Remision_Salida: remSalida,
        Bodega_Salida: bodegaSalida,
        Fecha_Salida: fechaSalida,
        lineas: lineas
      });
      if (!result.ok) {
        errors.push((lines[0].Consecutivo || key) + ': ' + (result.error || 'Error'));
      } else {
        totalUpdated += result.updated || lineas.length;
        // La devolución ya quedó tramitada: un fallo al avisar NO la marca como error, se reporta aparte.
        var _remIngB = result.remision_ingreso || remIngreso;
        var _remSalB = result.remision_salida || remSalida;
        if (_hayContabBulk && (_remIngB || _remSalB) && typeof NOTIF !== 'undefined') {
          try {
            await _devEnviarContabilidad({
              empresa: lines[0].Empresa || '', head: lines[0],
              lineas: lines.map(function(l, i) { return { Producto: l.Producto, Presentacion: l.Presentacion, Cant_Entregada: lineas[i].Cant_Entregada }; }),
              ingreso: (ingresoEnabled && _remIngB) ? { rem: _remIngB, bodega: bodegaIngreso, fecha: fechaIngreso } : null,
              salida: (salidaEnabled && _remSalB) ? { rem: _remSalB, bodega: bodegaSalida, fecha: fechaSalida } : null,
              solicitud: devLineasBase(key)
            });
          } catch (eEnv) {
            console.error('Auto-send contabilidad error', eEnv);
            enviosFallidos.push((lines[0].Consecutivo || key) + ' (' + (eEnv && eEnv.message ? eEnv.message : eEnv) + ')');
          }
        }
      }
    } catch (err) {
      errors.push((lines[0].Consecutivo || key) + ': ' + err.message);
    }
  }

  closeBulkTramitarDev();
  selectedDevKeys = {};

  if (enviosFallidos.length && typeof NOTIF !== 'undefined') {
    NOTIF.falloEnvio(new Error('devoluciones sin aviso: ' + enviosFallidos.join('; ')), 'Enviar');
  }
  if (errors.length) {
    showToast('⚠️ Tramitadas con errores: ' + errors.join('; '), '#e67e22');
  } else {
    showToast('✅ ' + keys.length + ' devolución(es) tramitada(s) — ' + totalUpdated + ' línea(s) actualizadas');
  }

  await loadDevoluciones();
}

// ── Pagination ──
function devGoToPage(p) {
  devCurrentPage = p;
  renderDevTable();
  var card = document.querySelector('#panel-dev-ordenes .card');
  if (card) card.scrollIntoView({ behavior: 'smooth', block: 'start' });
}

function devChangePageSize(val) {
  devPageSize = Number(val) || 25;
  devCurrentPage = 1;
  renderDevTable();
}

function renderDevPagination(totalRows) {
  var el = document.getElementById('dev-pagination');
  if (!el) return;
  var totalPages = Math.ceil(totalRows / devPageSize);
  if (totalPages <= 1) { el.innerHTML = ''; return; }

  var start = (devCurrentPage - 1) * devPageSize + 1;
  var end = Math.min(devCurrentPage * devPageSize, totalRows);
  var html = '<span class="pg-info">' + start + '–' + end + ' de ' + totalRows + '</span>';

  html += '<button ' + (devCurrentPage <= 1 ? 'disabled' : 'onclick="devGoToPage(1)"') + ' title="Primera">«</button>';
  html += '<button ' + (devCurrentPage <= 1 ? 'disabled' : 'onclick="devGoToPage(' + (devCurrentPage - 1) + ')"') + ' title="Anterior">‹</button>';

  var range = [];
  if (totalPages <= 7) {
    for (var i = 1; i <= totalPages; i++) range.push(i);
  } else {
    range.push(1);
    if (devCurrentPage > 3) range.push('...');
    for (var i = Math.max(2, devCurrentPage - 1); i <= Math.min(totalPages - 1, devCurrentPage + 1); i++) range.push(i);
    if (devCurrentPage < totalPages - 2) range.push('...');
    range.push(totalPages);
  }
  range.forEach(function(p) {
    if (p === '...') { html += '<span class="pg-ellipsis">…</span>'; return; }
    html += '<button class="' + (p === devCurrentPage ? 'pg-active' : '') + '" onclick="devGoToPage(' + p + ')">' + p + '</button>';
  });

  html += '<button ' + (devCurrentPage >= totalPages ? 'disabled' : 'onclick="devGoToPage(' + (devCurrentPage + 1) + ')"') + ' title="Siguiente">›</button>';
  html += '<button ' + (devCurrentPage >= totalPages ? 'disabled' : 'onclick="devGoToPage(' + totalPages + ')"') + ' title="Última">»</button>';

  html += '<select onchange="devChangePageSize(this.value)">';
  [25, 50, 100].forEach(function(n) {
    html += '<option value="' + n + '"' + (devPageSize === n ? ' selected' : '') + '>' + n + ' / pág</option>';
  });
  html += '</select>';

  el.innerHTML = html;
}

// ── Sub-tab switching ──
// 'pendientes' y 'tramitadas' comparten panel-dev-ordenes (cambian el ámbito);
// 'tramitadas' es solo lectura. 'detalle' es su propio panel.
function switchDevSubTab(tab) {
  var ordenes = document.getElementById('panel-dev-ordenes');
  var detalle = document.getElementById('panel-dev-detalle');
  var tabPen = document.getElementById('dev-subtab-pendientes');
  var tabTra = document.getElementById('dev-subtab-tramitadas');
  var tabDet = document.getElementById('dev-subtab-detalle');
  var esLista = (tab === 'pendientes' || tab === 'tramitadas');

  if (esLista && devScope !== tab) { devScope = tab; devCurrentPage = 1; }
  selectedDevKeys = {};
  var bulkBar = document.getElementById('bulk-bar-dev');
  if (bulkBar) bulkBar.style.display = 'none';

  if (ordenes) {
    ordenes.style.display = esLista ? 'block' : 'none';
    ordenes.classList.toggle('solo-lectura', devScope === 'tramitadas');
  }
  if (detalle) detalle.style.display = tab === 'detalle' ? 'block' : 'none';

  if (tabPen) tabPen.style.background = tab === 'pendientes' ? '#e67e22' : '#718096';
  if (tabTra) tabTra.style.background = tab === 'tramitadas' ? '#e67e22' : '#718096';
  if (tabDet) tabDet.style.background = tab === 'detalle' ? '#e67e22' : '#718096';

  if (esLista) renderDevTable();
  if (tab === 'detalle') renderDevDetalle();
}

// ── Vista Detallada (flat per-line) ──
var DEV_DET_COLS = [
  { id: 'empresa', label: 'Empresa' },
  { id: 'cliente', label: 'Cliente' },
  { id: 'consecutivo', label: 'Consecutivo' },
  { id: 'fecha', label: 'Fecha' },
  { id: 'factura', label: 'Factura' },
  { id: 'producto', label: 'Producto' },
  { id: 'presentacion', label: 'Presentación' },
  { id: 'cantidad', label: 'Cantidad' },
  { id: 'cant_devuelta', label: 'Cant. Devuelta' },
  { id: 'valor_total', label: 'V. Total' },
  { id: 'motivo', label: 'Motivo' },
  { id: 'estado', label: 'Estado' },
];

function toggleDevDetSort(col, e) {
  var shift = e && e.shiftKey;
  var idx = devDetSort.findIndex(function(l) { return l.col === col; });
  if (shift) {
    if (idx >= 0) devDetSort.splice(idx, 1);
    else devDetSort.push({ col: col, dir: 'asc' });
  } else if (idx >= 0) {
    if (devDetSort[idx].dir === 'asc') devDetSort[idx].dir = 'desc';
    else devDetSort.splice(idx, 1);
  } else {
    devDetSort = [{ col: col, dir: 'asc' }];
  }
  renderDevDetalle();
}

function renderDevDetalle() {
  var fe = document.getElementById('f-empresa').value;
  var fc = document.getElementById('f-cliente').value;
  var fm = document.getElementById('f-motivo').value;
  var fp = document.getElementById('f-prod').value;
  var ft = document.getElementById('f-txt').value.toLowerCase();

  var rows = devoluciones.filter(function(r) {
    if (fe && r.Empresa !== fe) return false;
    if (fc && r.Cliente !== fc) return false;
    if (fm && r.Motivo !== fm) return false;
    if (fp && r.Producto !== fp) return false;
    if (ft) {
      var hay = [r.Cliente, r.Vendedor, r.Producto, r.Presentacion, r.Num_Factura, r.Motivo, r.Observaciones, r.Consecutivo, r.NIT, r.Remision, r.Estado].join(' ').toLowerCase();
      if (hay.indexOf(ft) < 0) return false;
    }
    return true;
  });

  if (devDetSort.length) {
    rows = [].concat(rows).sort(function(a, b) {
      for (var s = 0; s < devDetSort.length; s++) {
        var col = devDetSort[s].col, dir = devDetSort[s].dir;
        var va, vb;
        if (col === 'empresa') { va = getSiglaDev(a.Empresa); vb = getSiglaDev(b.Empresa); }
        else if (col === 'cliente') { va = (a.Cliente||'').toLowerCase(); vb = (b.Cliente||'').toLowerCase(); }
        else if (col === 'consecutivo') { va = Number(a.Consecutivo)||0; vb = Number(b.Consecutivo)||0; }
        else if (col === 'fecha') { va = +(new Date(a.Fecha||0)); vb = +(new Date(b.Fecha||0)); }
        else if (col === 'factura') { va = (a.Num_Factura||'').toLowerCase(); vb = (b.Num_Factura||'').toLowerCase(); }
        else if (col === 'producto') { va = (a.Producto||'').toLowerCase(); vb = (b.Producto||'').toLowerCase(); }
        else if (col === 'presentacion') { va = (a.Presentacion||'').toLowerCase(); vb = (b.Presentacion||'').toLowerCase(); }
        else if (col === 'cantidad') { va = Number(a.Cantidad)||0; vb = Number(b.Cantidad)||0; }
        else if (col === 'cant_devuelta') { va = Number(a.Cant_Entregada)||0; vb = Number(b.Cant_Entregada)||0; }
        else if (col === 'valor_total') { va = Number(a.Valor_Total)||0; vb = Number(b.Valor_Total)||0; }
        else if (col === 'motivo') { va = (a.Motivo||'').toLowerCase(); vb = (b.Motivo||'').toLowerCase(); }
        else if (col === 'estado') { va = (a.Estado||'Pendiente'); vb = (b.Estado||'Pendiente'); }
        else { va = ''; vb = ''; }
        var cmp = typeof va === 'string' ? va.localeCompare(vb, 'es') : va - vb;
        if (cmp !== 0) return dir === 'asc' ? cmp : -cmp;
      }
      return 0;
    });
  }

  document.getElementById('dev-det-count').textContent = '(' + rows.length + ' líneas)';

  var headEl = document.getElementById('dev-det-head');
  headEl.innerHTML = DEV_DET_COLS.map(function(c) {
    var idx = devDetSort.findIndex(function(l) { return l.col === c.id; });
    var cls = idx >= 0 ? (devDetSort[idx].dir === 'asc' ? 'sort-asc' : 'sort-desc') : '';
    var badge = idx >= 0 && devDetSort.length > 1 ? '<span style="font-size:0.6rem;vertical-align:super;color:#e67e22">' + (idx+1) + '</span>' : '';
    return '<th class="sortable ' + cls + '" onclick="toggleDevDetSort(\'' + c.id + '\',event)">' + c.label + badge + '<span class="sort-icon"></span></th>';
  }).join('');

  var tbody = document.getElementById('dev-det-body');
  if (!rows.length) {
    tbody.innerHTML = '<tr><td colspan="' + DEV_DET_COLS.length + '"><div class="empty">No hay líneas con los filtros seleccionados.</div></td></tr>';
    return;
  }

  tbody.innerHTML = rows.map(function(r) {
    var estado = (r.Estado || 'Pendiente').trim();
    var estadoBadge = estado === 'Tramitada'
      ? '<span style="background:#d4edda;color:#155724;padding:3px 10px;border-radius:10px;font-size:0.74rem;font-weight:700">Tramitada</span>'
      : '<span style="background:#fff3cd;color:#856404;padding:3px 10px;border-radius:10px;font-size:0.74rem;font-weight:700">Pendiente</span>';
    var adicionalTag = r.Tipo_Adicional
      ? ' <span style="background:#e9d8fd;color:#553c9a;padding:1px 7px;border-radius:8px;font-size:0.68rem;font-weight:700" title="Remisión adicional emitida con «Reabrir»">↩ ' + (r.Tipo_Adicional === 'Ingreso' ? 'RE' : 'RS') + ' adicional</span>'
      : '';
    return '<tr>' +
      '<td><span class="sigla-badge ' + getSiglaClassDev(r.Empresa) + '">' + escHtml(getSiglaDev(r.Empresa)) + '</span></td>' +
      '<td style="max-width:180px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap" title="' + escHtml(r.Cliente||'') + '">' + escHtml(r.Cliente||'—') + '</td>' +
      '<td style="text-align:center;font-weight:700">' + escHtml(r.Consecutivo||'') + '</td>' +
      '<td style="white-space:nowrap;font-size:0.78rem">' + fmtDate(r.Fecha) + '</td>' +
      '<td style="font-size:0.78rem">' + escHtml(r.Num_Factura||'—') + '</td>' +
      '<td style="font-weight:600">' + escHtml(r.Producto||'—') + adicionalTag + '</td>' +
      '<td>' + escHtml(r.Presentacion||'—') + '</td>' +
      '<td class="money">' + (Number(r.Cantidad)||0).toLocaleString('es-CO') + '</td>' +
      '<td class="money" style="color:#e67e22;font-weight:600">' + (Number(r.Cant_Entregada)||0).toLocaleString('es-CO') + '</td>' +
      '<td class="money" style="font-weight:700">' + fmtMoney(r.Valor_Total) + '</td>' +
      '<td style="font-size:0.76rem;max-width:120px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap" title="' + escHtml(r.Motivo||'') + '">' + escHtml(r.Motivo||'—') + '</td>' +
      '<td style="text-align:center">' + estadoBadge + '</td>' +
    '</tr>';
  }).join('');
}

function exportDevDetalleCSV() {
  var rows = filteredDev();
  if (!rows.length) { showToast('No hay datos para exportar', '#e74c3c'); return; }

  var lines = ['Empresa,Cliente,Consecutivo,Fecha,Factura,Producto,Presentacion,Cantidad,Cant_Devuelta,Valor_Total,Motivo,Estado'];
  rows.forEach(function(r) {
    lines.push([
      getSiglaDev(r.Empresa),
      '"' + (r.Cliente||'').replace(/"/g,'""') + '"',
      r.Consecutivo||'',
      r.Fecha||'',
      '"' + (r.Num_Factura||'').replace(/"/g,'""') + '"',
      '"' + (r.Producto||'').replace(/"/g,'""') + '"',
      '"' + (r.Presentacion||'').replace(/"/g,'""') + '"',
      Number(r.Cantidad)||0,
      Number(r.Cant_Entregada)||0,
      Number(r.Valor_Total)||0,
      '"' + (r.Motivo||'').replace(/"/g,'""') + '"',
      r.Estado||'Pendiente',
    ].join(','));
  });

  var blob = new Blob([lines.join('\n')], { type: 'text/csv;charset=utf-8;' });
  var link = document.createElement('a');
  link.href = URL.createObjectURL(blob);
  link.download = 'Devoluciones_Detalle_' + today() + '.csv';
  link.click();
  showToast('CSV exportado: ' + rows.length + ' líneas');
}

// ── Auto-load ──
loadDevoluciones();
loadCatalogoDev();
loadClientesDev();
