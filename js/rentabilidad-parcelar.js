// ══════════════════════════════════════════════════════════════
// Dashboard → «Rentabilidad Parcelar» (pedido 2026-12-11)
// ──────────────────────────────────────────────────────────────
// Cruza la LISTA DE COSTOS de PARCELAR («INFORME DE COSTO PARCELAR», hoja LIQUIDACION: costo y precio de lista mayorista por producto y
// presentación) con las ventas del informe de contabilidad que ya usa «Indicadores PARCELAR» (VentasParcelar / js/ventas-parcelar.js).
//   · El costo es un dato sensible y el JS es público: la lista vive en Supabase (CostosParcelar / CostosParcelarCargas;
//     supabase/migrations/create_costos_parcelar.sql), NUNCA en este archivo. Los nombres de producto de ALIAS_PRODUCTO no son sensibles.
//   · Ver: el administrador o el permiso «dashboard_ventas_parcelar» (el mismo de Indicadores PARCELAR). Cargar el Excel: solo el administrador.
//   · Una sola lista vigente (cada carga la reemplaza completa), aplicada a cualquier año que se mire: no hay vigencias por fecha.
//   · EMPAREJAR el costo con una venta (`emparejar`): nombre del producto + presentación.
//       1) Nombre: se quita el código del informe («E5 ENGORDE K X LITRO» → «ENGORDE K X LITRO»), se comparan sin tildes, espacios ni signos
//          («NEMATO CROP» = «NEMATOCROP»), con unas pocas equivalencias de nombre (ALIAS_PRODUCTO) y se acepta que el nombre de la venta
//          lleve la presentación detrás («ENGORDE K» + «X LITRO»). Gana el nombre más largo de la lista.
//       2) Presentación: litros (o kilos) por unidad. Se toma la columna Presentación del informe y, si no hay, se lee del nombre
//          (VentasParcelar.medidaNombre: 500 CC = 500 ML = 0,5 · GALON = 4 · LITRO = 1). En la lista, «250 CC» = 0,25, «LITRO/KILO» = 1, «4 LITROS» = 4.
//       3) NO se estima: sin producto o sin esa presentación en la lista, la venta queda «Sin costo» y no entra al margen.
//   · Venta = facturas − devoluciones SIN las líneas bonificadas (valor unitario < $10); costo = unidades netas × costo de lista;
//     margen = venta con costo − costo. Lo bonificado (unidades y su costo) va aparte y NO resta del margen (igual que Rentabilidad IASO).
// Carga DESPUÉS de ventas-parcelar.js y ANTES de dashboard.js; usa sus globales (kpiCard, dMoneyM, dActiveTab…) solo dentro de funciones.
// ══════════════════════════════════════════════════════════════

var RentabilidadParcelar = (function() {
  'use strict';
  var VP = typeof VentasParcelar !== 'undefined' ? VentasParcelar : require('./ventas-parcelar.js');
  var txt = VP.txt, may = VP.may, sinTildes = VP.sinTildes, leerNum = VP.leerNum, leerFecha = VP.leerFecha;
  var EPS = 1e-9;
  function r6(v) { return Math.round(v * 1e6) / 1e6; }
  function claveProd(s) { return sinTildes(may(s)).replace(/[^A-Z0-9]/g, ''); }

  // Equivalencias de NOMBRE entre el informe de ventas y la lista de costos (se aplican a las dos claves, sin espacios ni signos):
  // «PESASSO OIL» (la lista) = «PEGASSO OIL»; «FERTI-HUMI 16» = «HUMI 16»; «AFINADOR CALCIO BORO» = «AFINADOR CaB»; «MICROZUL FZ&V LOMBRI-CROP» = «MICROZUL FZ&V».
  var ALIAS_PRODUCTO = [['PESASSO', 'PEGASSO'], ['FERTIHUMI', 'HUMI'], ['AFINADORCALCIOBORO', 'AFINADORCAB'], ['LOMBRICROP', '']];
  function canon(k) {
    ALIAS_PRODUCTO.forEach(function(a) { var i = k.indexOf(a[0]); if (i >= 0) k = k.slice(0, i) + a[1] + k.slice(i + a[0].length); });
    return k;
  }
  // Tras el nombre del producto, la venta trae la presentación («X LITRO», «X 250 CC», «CAN X 10 LTS», «LITRO»…).
  var RE_COLA = /^(X|LITRO|LTS?|GALON|KILO|KG|CAN|CANECA|BIDON|CC|ML)/;

  // ── Presentación de la lista: «250 CC» · «500 ML» · «LITRO/KILO» · «4 LITROS» · «20 L» · «500 GR» → litros o kilos por unidad | null ──
  function volumenPres(label) {
    var s = sinTildes(may(label));
    if (/^(LITROS?|KILOS?|LTS?|KGS?|KLS?)(\s*\/\s*(LITROS?|KILOS?|LTS?|KGS?|KLS?))?$/.test(s)) return 1;
    var m = /^(\d+(?:[.,]\d+)?)\s*(CC|ML|CM3|LITROS?|LTS?|L|KILOS?|KGS?|KLS?|GRAMOS?|GRS?|G)$/.exec(s);
    if (!m) return null;
    var n = Number(m[1].replace(',', '.'));
    if (!(n > 0)) return null;
    return r6(/^(CC|ML|CM3|GRAMOS?|GRS?|G)$/.test(m[2]) ? n / 1000 : n);
  }
  // Texto de una presentación para mostrar: 0,25 → «250 ml» · 1 → «1 L» · 20 → «20 L».
  function presTxt(v) {
    if (!(v > 0)) return '—';
    return v < 1 ? Math.round(v * 1000) + ' ml' : (Number.isInteger(v) ? v : String(v).replace('.', ',')) + ' L';
  }

  // ── Lectura de la lista de costos (hoja LIQUIDACION o COSTO) ──
  // Encabezado: fila con «Producto» (y «Línea») y, a la derecha, las presentaciones. LIQUIDACION trae por presentación tres columnas
  // («250 CC COSTO», «250 CC VENTA», «% UTILIDAD»); COSTO solo el costo («250 CC»).
  function parseEncabezado(fila) {
    var colProd = -1, colLinea = -1;
    (fila || []).forEach(function(c, i) {
      var k = VP.claveCol(c);
      if (k === 'producto' && colProd < 0) colProd = i;
      else if ((k === 'linea' || k === 'clasificacion') && colLinea < 0) colLinea = i;
    });
    if (colProd < 0) return null;
    var grupos = [], porVol = {}, ultVenta = null, ignoradas = [];
    function grupo(vol, label) {
      var k = String(vol);
      if (!porVol[k]) { porVol[k] = { vol: vol, txt: label, costo: null, venta: null, util: null }; grupos.push(porVol[k]); }
      return porVol[k];
    }
    for (var c = colProd + 1; c < fila.length; c++) {
      var h = txt(fila[c]);
      if (!h) continue;
      var H = sinTildes(h.toUpperCase());
      if (/^%?\s*UTILIDAD/.test(H)) { if (ultVenta && ultVenta.util == null) ultVenta.util = c; continue; }   // «% UTILIDAD» va después de la venta
      var m = /^(.*?)\s*(COSTO|VENTA)S?$/.exec(H);
      if (m && m[1]) {
        var v = volumenPres(m[1]);
        if (v == null) { ignoradas.push(h); continue; }
        var g = grupo(v, m[1]);
        if (m[2] === 'COSTO') g.costo = c; else { g.venta = c; ultVenta = g; }
        continue;
      }
      var v2 = volumenPres(H);
      if (v2 == null) { ignoradas.push(h); continue; }
      grupo(v2, H).costo = c;
    }
    return { colProd: colProd, colLinea: colLinea, grupos: grupos.filter(function(g) { return g.costo != null; }), ignoradas: ignoradas };
  }

  // Fecha de la lista: la primera fecha que haya sobre el encabezado (Date, serie de Excel o texto).
  function fechaCelda(v) {
    if (v instanceof Date) return leerFecha(v);
    if (typeof v === 'number') return v >= 36526 && v < 73051 && Math.floor(v) === v ? leerFecha(v) : null;   // serie de Excel entre los años 2000 y 2099
    return typeof v === 'string' ? leerFecha(v) : null;
  }

  // aoa = filas de la hoja. Devuelve { hoja, formato, encabezado, filas, errores, avisos, fechaLista, productos, presentaciones, ignoradas }.
  function leerHojaCostos(aoa, nombreHoja) {
    var out = { hoja: nombreHoja, formato: '', encabezado: null, filas: [], errores: [], avisos: [], fechaLista: null, productos: 0, presentaciones: [], ignoradas: [] };
    var enc = null, filaEnc = -1;
    for (var i = 0; i < Math.min(aoa.length, 25) && !enc; i++) {
      var p = parseEncabezado(aoa[i]);
      if (p && p.grupos.length) { enc = p; filaEnc = i; }
    }
    if (!enc) return out;
    out.encabezado = filaEnc + 1;
    out.ignoradas = enc.ignoradas;
    out.formato = enc.grupos.some(function(g) { return g.venta != null; }) ? 'liquidacion' : 'costo';
    out.presentaciones = enc.grupos.slice().sort(function(a, b) { return a.vol - b.vol; }).map(function(g) { return g.txt; });
    for (var j = 0; j < filaEnc && !out.fechaLista; j++) {
      (aoa[j] || []).forEach(function(v) { if (!out.fechaLista) out.fechaLista = fechaCelda(v); });
    }
    var ultLinea = '', vistos = {}, productos = {};
    for (var r = filaEnc + 1; r < aoa.length; r++) {
      var row = aoa[r];
      if (!row) continue;
      var prod = txt(row[enc.colProd]);
      var lin = enc.colLinea >= 0 ? txt(row[enc.colLinea]) : '';
      if (lin) ultLinea = lin;
      if (!prod) continue;
      var errAntes = out.errores.length, filasAntes = out.filas.length;
      enc.grupos.forEach(function(g) {
        var raw = row[g.costo];
        if (raw == null || String(raw).trim() === '') return;
        var costo = leerNum(raw);
        if (costo == null) { out.errores.push({ fila: r + 1, msg: prod + ' · ' + g.txt + ': el costo «' + txt(raw) + '» no es un número' }); return; }
        if (!(costo > 0)) { out.errores.push({ fila: r + 1, msg: prod + ' · ' + g.txt + ': el costo debe ser mayor que cero' }); return; }
        var venta = g.venta != null ? leerNum(row[g.venta]) : null;
        if (!(venta > 0)) venta = null;
        var util = g.util != null ? leerNum(row[g.util]) : null;
        if (util != null && !(util > -5 && util < 1)) util = null;
        if (util == null && venta) util = r6(1 - costo / venta);   // la hoja no trae el % (o no es un número): se calcula con costo y precio
        var k = claveProd(prod) + '|' + g.vol;
        if (vistos[k]) { out.errores.push({ fila: r + 1, msg: prod + ' · ' + g.txt + ' está repetido (también en la fila ' + vistos[k] + ')' }); return; }
        vistos[k] = r + 1;
        productos[claveProd(prod)] = 1;
        out.filas.push({ Linea: ultLinea, Producto: prod, Presentacion: g.vol, Presentacion_Txt: g.txt, Costo: costo, Precio_Lista: venta, Pct_Utilidad: util });
      });
      if (out.filas.length === filasAntes && out.errores.length === errAntes) out.avisos.push('«' + prod + '» no trae ningún costo');
    }
    out.productos = Object.keys(productos).length;
    return out;
  }

  // wb = libro de SheetJS. Elige la hoja con costo Y venta (LIQUIDACION); si no, la que más costos traiga (COSTO).
  function leerLibroCostos(wb, XLSX) {
    var mejor = null;
    (wb.SheetNames || []).forEach(function(n) {
      var ws = wb.Sheets[n];
      if (!ws || !ws['!ref']) return;
      var rg = XLSX.utils.decode_range(ws['!ref']);
      var aoa = XLSX.utils.sheet_to_json(ws, { header: 1, raw: true, defval: null, blankrows: true,
        range: { s: { r: 0, c: 0 }, e: { r: Math.min(rg.e.r, 499), c: Math.min(rg.e.c, 59) } } });
      var L = leerHojaCostos(aoa, n);
      if (!L.encabezado || !L.filas.length) return;
      var punto = (L.formato === 'liquidacion' ? 1e6 : 0) + L.filas.length;
      if (!mejor || punto > mejor.punto) mejor = { punto: punto, lectura: L };
    });
    return mejor ? mejor.lectura : null;
  }

  // ── Emparejar ──
  // rows: filas de CostosParcelar (Linea, Producto, Presentacion, Presentacion_Txt, Costo, Precio_Lista, Pct_Utilidad, id).
  function indexarCostos(rows) {
    var items = (rows || []).map(function(r) {
      var raw = claveProd(r.Producto);
      return { id: r.id == null ? 0 : Number(r.id), linea: txt(r.Linea), producto: txt(r.Producto), claveRaw: raw, clave: canon(raw),
        pres: Number(r.Presentacion), txt: txt(r.Presentacion_Txt) || presTxt(Number(r.Presentacion)), costo: Number(r.Costo),
        precio: r.Precio_Lista == null || r.Precio_Lista === '' ? null : Number(r.Precio_Lista),
        util: r.Pct_Utilidad == null || r.Pct_Utilidad === '' ? null : Number(r.Pct_Utilidad) };
    }).sort(function(a, b) { return a.id - b.id; });
    var porClave = {};
    items.forEach(function(it) { (porClave[it.clave] || (porClave[it.clave] = [])).push(it); });
    var claves = Object.keys(porClave).sort(function(a, b) { return b.length - a.length || (a < b ? -1 : 1); });   // el nombre más largo gana
    return { items: items, porClave: porClave, claves: claves };
  }

  // Clave de un producto de la VENTA: sin el código del informe («E5 », «GR02 », «IAS1 »), sin tildes ni signos y con las equivalencias.
  function claveVenta(producto) {
    var base = may(producto).replace(/^[A-Z]{1,3}\d{1,3}\s+/, '');
    var raw = claveProd(base);
    return { raw: raw, clave: canon(raw) };
  }

  // pres: presentaciones candidatas de la venta (litros o kilos por unidad), la más confiable primero.
  // → { estado: 'ok' | 'sin_producto' | 'sin_pres', item, regla: 'nombre' | 'equivalencia', listaProducto, disponibles }
  function emparejar(producto, pres, idx) {
    var kv = claveVenta(producto);
    if (!kv.clave || !idx || !idx.claves.length) return { estado: 'sin_producto' };
    var K = null;
    for (var i = 0; i < idx.claves.length; i++) {
      var k = idx.claves[i];
      if (kv.clave === k || (kv.clave.indexOf(k) === 0 && RE_COLA.test(kv.clave.slice(k.length)))) { K = k; break; }
    }
    if (K == null) return { estado: 'sin_producto' };
    var items = idx.porClave[K];
    var viaAlias = kv.raw !== kv.clave || items.some(function(it) { return it.claveRaw !== it.clave; });
    var out = { regla: viaAlias ? 'equivalencia' : 'nombre', listaProducto: items[0].producto,
      disponibles: items.slice().sort(function(a, b) { return a.pres - b.pres; }).map(function(it) { return it.txt; }) };
    var cands = [];
    (pres || []).forEach(function(p) { if (p > 0 && cands.indexOf(r6(p)) < 0) cands.push(r6(p)); });
    for (var c = 0; c < cands.length; c++) {
      var hit = items.filter(function(it) { return Math.abs(it.pres - cands[c]) < EPS; })[0];
      if (hit) { out.estado = 'ok'; out.item = hit; return out; }
    }
    out.estado = 'sin_pres';
    return out;
  }

  // ── Cálculo ──
  function principal(mapa) {
    var mejor = '', mv = -Infinity;
    Object.keys(mapa).forEach(function(k) { if (mapa[k] > mv) { mv = mapa[k]; mejor = k; } });
    return mejor;
  }
  function norm(s) { return sinTildes(String(s == null ? '' : s)).toLowerCase(); }

  // prep = VentasParcelar.preparar(filas) · idx = indexarCostos(filas de costos) · f = { desde:'YYYY-MM', hasta:'YYYY-MM', unidad, clasif } ('' = todos)
  function calcular(prep, idx, f) {
    f = f || {};
    var lineas = (prep || []).filter(function(x) {
      return (!f.desde || x.mes >= f.desde) && (!f.hasta || x.mes <= f.hasta) &&
        (!f.unidad || x.unidad === f.unidad) && (!f.clasif || x.clasif === f.clasif);
    });
    var m = {}, grupos = [];
    lineas.forEach(function(x) {
      var g = m[x.prodKey];
      if (!g) { g = m[x.prodKey] = { nombre: x.producto, venta: 0, und: 0, bonifUnd: 0, bonifVal: 0, lineas: 0, clasifs: {}, unidades: {}, pres: {} }; grupos.push(g); }
      g.lineas++;
      if (x.bonif) { g.bonifUnd += x.cant; g.bonifVal += x.valor; } else { g.venta += x.valor; g.und += x.cant; }
      g.clasifs[x.clasif] = (g.clasifs[x.clasif] || 0) + 1;
      g.unidades[x.unidad] = (g.unidades[x.unidad] || 0) + 1;
      if (x.pres > 0) g.pres[r6(x.pres)] = (g.pres[r6(x.pres)] || 0) + 1;
    });

    var T = { venta: 0, ventaConCosto: 0, ventaSinCosto: 0, costo: 0, productos: 0, conCosto: 0, sinCosto: 0, unidades: 0,
      bonifUnd: 0, bonifCosto: 0, bonifUndSinCosto: 0, bonifVal: 0 };
    var estados = { ok: 0, sin_producto: 0, sin_pres: 0 };
    var filas = grupos.map(function(g) {
      var med = VP.medidaNombre(g.nombre);
      var cands = [];
      if (Object.keys(g.pres).length) cands.push(Number(principal(g.pres)));   // la presentación que trae el informe
      if (med) cands.push(r6(med.v));                                         // y la leída del nombre (500 CC = 500 ML = 0,5)
      var e = emparejar(g.nombre, cands, idx);
      var item = e.item || null;
      var presUsada = item ? item.pres : (cands.length ? cands[0] : 0);
      var precioProm = g.und > 0 ? g.venta / g.und : null;
      var costoUnit = item ? item.costo : null;
      var costoTotal = item ? g.und * item.costo : null;
      var margen = item ? g.venta - costoTotal : null;
      var r = {
        nombre: g.nombre, clasif: principal(g.clasifs), unidad: principal(g.unidades), pres: presUsada,
        unidades: r6(g.und), venta: g.venta, precioProm: precioProm,
        estado: e.estado, regla: e.regla || '', lista: item ? item.producto + ' · ' + item.txt : (e.listaProducto || ''), disponibles: e.disponibles || [],
        item: item, costoUnit: costoUnit, costoTotal: costoTotal, margen: margen,
        margenPct: item && g.venta > 0 ? margen / g.venta : null,
        precioLista: item ? item.precio : null,
        difLista: item && item.precio && precioProm != null ? precioProm / item.precio - 1 : null,
        utilLista: item ? item.util : null,
        bonifUnd: r6(g.bonifUnd), bonifCosto: item ? g.bonifUnd * item.costo : null, lineas: g.lineas
      };
      T.venta += g.venta; T.unidades += g.und; T.productos++; T.bonifUnd += g.bonifUnd; T.bonifVal += g.bonifVal;
      estados[e.estado]++;
      if (item) {
        T.conCosto++; T.ventaConCosto += g.venta; T.costo += costoTotal; T.bonifCosto += r.bonifCosto;
      } else {
        T.sinCosto++; T.ventaSinCosto += g.venta; T.bonifUndSinCosto += g.bonifUnd;
      }
      return r;
    }).sort(function(a, b) { return b.venta - a.venta || norm(a.nombre).localeCompare(norm(b.nombre), 'es'); });

    T.unidades = r6(T.unidades); T.bonifUnd = r6(T.bonifUnd); T.bonifUndSinCosto = r6(T.bonifUndSinCosto);
    T.margen = T.ventaConCosto - T.costo;
    T.margenPct = T.ventaConCosto > 0 ? T.margen / T.ventaConCosto : null;
    T.cobertura = T.venta > 0 ? T.ventaConCosto / T.venta : null;
    T.costoPct = T.ventaConCosto > 0 ? T.costo / T.ventaConCosto : null;

    // Por línea (clasificación de cada producto: la de más líneas, la misma de la tabla de productos, así las líneas suman el total).
    var ml = {}, porLinea = [];
    filas.forEach(function(r) {
      var k = r.clasif || VP.SIN_DATO, a = ml[k];
      if (!a) { a = ml[k] = { clave: k, nombre: k, productos: 0, conCosto: 0, sinCosto: 0, unidades: 0, venta: 0, ventaConCosto: 0, costo: 0 }; porLinea.push(a); }
      a.productos++; a.unidades += r.unidades; a.venta += r.venta;
      if (r.item) { a.conCosto++; a.ventaConCosto += r.venta; a.costo += r.costoTotal; } else { a.sinCosto++; }
    });
    function cierra(a, tot) {
      a.unidades = r6(a.unidades);
      a.margen = a.ventaConCosto - a.costo;
      a.margenPct = a.ventaConCosto > 0 ? a.margen / a.ventaConCosto : null;
      a.cobertura = a.venta > 0 ? a.ventaConCosto / a.venta : null;
      a.pctVenta = tot.venta ? a.venta / tot.venta : null;
      a.pctMargen = tot.margen > 0 ? a.margen / tot.margen : null;
      return a;
    }
    porLinea.forEach(function(a) { cierra(a, T); });
    porLinea.sort(function(a, b) { return b.venta - a.venta || norm(a.nombre).localeCompare(norm(b.nombre), 'es'); });
    var totalLinea = cierra({ clave: '', nombre: 'TOTAL', productos: T.productos, conCosto: T.conCosto, sinCosto: T.sinCosto, unidades: T.unidades,
      venta: T.venta, ventaConCosto: T.ventaConCosto, costo: T.costo }, T);

    return { filtros: { desde: f.desde || '', hasta: f.hasta || '', unidad: f.unidad || '', clasif: f.clasif || '' },
      lineas: lineas.length, filas: filas, total: T, estados: estados, porLinea: porLinea, totalLinea: totalLinea };
  }

  // Para la vista «Lista de costos»: cada costo de la lista con lo que se vendió emparejado con él en el período.
  function resumenLista(idx, filas) {
    var porItem = new Map();
    (filas || []).forEach(function(r) {
      if (!r.item) return;
      var a = porItem.get(r.item);
      if (!a) { a = { skus: 0, unidades: 0, venta: 0, costo: 0 }; porItem.set(r.item, a); }
      a.skus++; a.unidades += r.unidades; a.venta += r.venta; a.costo += r.costoTotal;
    });
    return (idx ? idx.items : []).map(function(it) {
      var a = porItem.get(it);
      return { item: it, skus: a ? a.skus : 0, unidades: a ? r6(a.unidades) : 0, venta: a ? a.venta : 0, costo: a ? a.costo : 0,
        margenPct: a && a.venta > 0 ? (a.venta - a.costo) / a.venta : null };
    });
  }

  return {
    ALIAS_PRODUCTO: ALIAS_PRODUCTO, claveProd: claveProd, canon: canon, volumenPres: volumenPres, presTxt: presTxt,
    parseEncabezado: parseEncabezado, leerHojaCostos: leerHojaCostos, leerLibroCostos: leerLibroCostos,
    indexarCostos: indexarCostos, claveVenta: claveVenta, emparejar: emparejar, calcular: calcular, resumenLista: resumenLista
  };
})();

if (typeof module !== 'undefined' && module.exports) module.exports = RentabilidadParcelar;

// ══════════════════════════════════════════════════════════════
// Pantalla (usa las funciones dVp* de ventas-parcelar.js para cargar las ventas y dar formato)
// ══════════════════════════════════════════════════════════════
var dRpCostos = null;          // { carga, filas, idx } | null (sin cargar)
var dRpPromesa = null;
var dRpGen = 0;                // sube al invalidar: una carga vieja no pisa la caché
var dRpBuildTok = 0;           // el último repintado gana
var dRpUltimo = null;          // { res, anio, opciones, f, costos, ventas } — lo último mostrado (lo que exporta el botón)
// unidad: por defecto PARCELAR (los costos son de sus productos propios); '' = todas las unidades de negocio.
var dRpVista = { anio: 0, desde: '', hasta: '', unidad: 'PARCELAR', clasif: '', sub: 'rent', ord: 'venta', dir: -1 };
var dRpPrevia = null;          // lectura del Excel de costos que se está por cargar
var dRpCargando = false;

function dRpEl(id) { return document.getElementById(id); }
// Ver: el mismo permiso de Indicadores PARCELAR (administrador o «dashboard_ventas_parcelar»). Cargar el Excel: solo el administrador.
function dRpPermiso() { return typeof dVpPermiso === 'function' && dVpPermiso(); }
function dRpPuedeCargar() { return typeof dVpPuedeCargar === 'function' && dVpPuedeCargar(); }

function dRpAplicarPermiso() {
  var btn = dRpEl('tab-rentparcelar');
  if (btn) btn.style.display = dRpPermiso() ? '' : 'none';
  var bc = dRpEl('rp-btn-cargar');
  if (bc) bc.style.display = dRpPuedeCargar() ? '' : 'none';
}

function dRpInvalidar() { dRpCostos = null; dRpPromesa = null; dRpGen++; }

function dRpErrTxt(r) {
  var e = (r && r.error) || 'Error desconocido';
  if ((r && (r.code === '42P01' || r.code === 'PGRST205')) || /does not exist|could not find the table/i.test(e)) return 'Falta aplicar la migración create_costos_parcelar.sql en la base de datos';
  return e;
}

function dRpCargarCostos() {
  if (dRpCostos) return Promise.resolve(dRpCostos);
  if (dRpPromesa) return dRpPromesa;
  var gen = dRpGen;
  var p = apiGet('getCostosParcelar').then(function(r) {
    if (!r.ok) throw new Error(dRpErrTxt(r));
    var d = { carga: r.carga || null, filas: r.filas || [], idx: RentabilidadParcelar.indexarCostos(r.filas || []) };
    if (gen === dRpGen) dRpCostos = d;
    return d;
  });
  dRpPromesa = p;
  var limpiar = function() { if (dRpPromesa === p) dRpPromesa = null; };
  p.then(limpiar, limpiar);
  return p;
}

// ── Construcción ──
async function buildRentabilidadParcelarDash() {
  var tok = ++dRpBuildTok;
  var msgEl = dRpEl('rp-msg'), contEl = dRpEl('rp-contenido');
  if (!msgEl || !contEl) return;
  dRpAplicarPermiso();
  function mensaje(t, vaciar) {
    msgEl.innerHTML = t;
    msgEl.style.display = '';
    contEl.style.display = 'none';
    if (vaciar) { dRpUltimo = null; dRpEl('rp-chip').innerHTML = ''; dRpEl('rp-filtros').innerHTML = ''; dRpEl('rp-subtabs').style.display = 'none'; }
  }
  if (!dRpCostos) mensaje('Cargando la rentabilidad de PARCELAR…');
  var cargas, costos;
  try {
    cargas = (await dVpCargarCargas()).cargas;
    if (tok !== dRpBuildTok) return;
    if (!cargas.length) { mensaje('Aún no hay ventas de PARCELAR cargadas. Se cargan en la pestaña <b>«📈 Indicadores PARCELAR»</b> con el informe de ventas de contabilidad.', true); return; }
    if (!dRpVista.anio || !cargas.some(function(c) { return c.Anio === dRpVista.anio; })) {
      dRpVista.anio = cargas[0].Anio;
      dRpVista.desde = ''; dRpVista.hasta = '';
    }
    costos = await dRpCargarCostos();
    if (tok !== dRpBuildTok) return;
    if (!costos.carga) {
      mensaje('Aún no hay una lista de costos cargada.' + (dRpPuedeCargar()
        ? ' Usa <b>«📤 Cargar costos»</b> con el Excel «INFORME DE COSTO PARCELAR».'
        : ' Pídele al administrador que cargue la lista de costos.'), true);
      return;
    }
    if (!dVpFilas[dRpVista.anio]) mensaje('Cargando las ventas de ' + dRpVista.anio + '…');
    await dVpCargarAnio(dRpVista.anio);
  } catch (e) {
    if (tok !== dRpBuildTok) return;
    mensaje('⚠️ No se pudo cargar la rentabilidad de PARCELAR: ' + escHtml(e.message), true);
    return;
  }
  if (tok !== dRpBuildTok || dActiveTab !== 'rentparcelar') return;
  msgEl.style.display = 'none';
  contEl.style.display = '';
  dRpEl('rp-subtabs').style.display = '';
  dRpCalcularYPintar();
}

function dRpCalcularYPintar() {
  var datos = dVpFilas[dRpVista.anio], costos = dRpCostos, v = dRpVista;
  if (!datos || !costos || !dVp) return;
  var op = datos.opciones;
  // Un filtro que ya no existe en los datos (otro año, otra carga) se suelta.
  if (v.desde && op.meses.indexOf(v.desde) < 0) v.desde = '';
  if (v.hasta && op.meses.indexOf(v.hasta) < 0) v.hasta = '';
  if (v.desde && v.hasta && v.desde > v.hasta) v.hasta = v.desde;
  if (v.unidad && op.unidades.indexOf(v.unidad) < 0) v.unidad = '';
  if (v.clasif && op.clasifs.indexOf(v.clasif) < 0) v.clasif = '';
  var f = { desde: v.desde, hasta: v.hasta, unidad: v.unidad, clasif: v.clasif };
  var res = RentabilidadParcelar.calcular(datos.prep, costos.idx, f);
  dRpUltimo = { res: res, anio: v.anio, opciones: op, f: f, costos: costos,
    ventas: dVp.cargas.filter(function(c) { return c.Anio === v.anio; })[0] || null };
  dRpPintarChip();
  dRpPintarFiltros();
  dRpPintarKpis();
  dRpPintarLineas();
  dRpPintarProductos();
  dRpPintarLista();
  dRpPintarNota();
  dRpAplicarSub();
}

function dRpRangoTxt() {
  var u = dRpUltimo, op = u.opciones;
  return dVpRangoTxt({ desde: u.f.desde || op.meses[0] || '', hasta: u.f.hasta || op.meses[op.meses.length - 1] || '' });
}

function dRpPintarChip() {
  var u = dRpUltimo, el = dRpEl('rp-chip');
  if (!el || !u) return;
  var c = u.costos.carga, v = u.ventas, f = u.f;
  var filtros = [];
  if (f.unidad) filtros.push('unidad ' + f.unidad);
  if (f.clasif) filtros.push(f.clasif);
  var h = '<span class="dash-range-chip">📅 ' + escHtml(dRpRangoTxt()) + ' · <span class="emp">PARCELAR</span> · por fecha del documento' +
    (filtros.length ? ' · ' + escHtml(filtros.join(' · ')) : (f.unidad === '' ? ' · todas las unidades de negocio' : '')) + '</span>';
  if (v) h += '<div class="vp-carga"><b>Ventas ' + u.anio + ':</b> cargadas ' + (v.creado_en ? 'el ' + escHtml(dVpFechaHora(v.creado_en)) : '') +
    (v.creado_por_nombre ? ' por ' + escHtml(v.creado_por_nombre) : '') + (v.Archivo ? ' · archivo «' + escHtml(v.Archivo) + '»' : '') + ' · ' + dVpNum(v.Filas, 0) + ' líneas</div>';
  h += '<div class="vp-carga"><b>Lista de costos:</b> ' + (c.Fecha_Lista ? 'del ' + escHtml(fmtDate(c.Fecha_Lista)) + ' · ' : '') + 'cargada ' +
    (c.creado_en ? 'el ' + escHtml(dVpFechaHora(c.creado_en)) : '') + (c.creado_por_nombre ? ' por ' + escHtml(c.creado_por_nombre) : '') +
    (c.Archivo ? ' · archivo «' + escHtml(c.Archivo) + '»' : '') + ' · ' + dVpNum(c.Filas, 0) + ' costos de ' + dVpNum(c.Productos, 0) + ' productos</div>';
  if (c.Fecha_Lista && String(c.Fecha_Lista).slice(0, 4) !== String(u.anio)) {
    h += '<div class="vp-carga vp-aviso-cmp">⚠️ La lista de costos es de ' + escHtml(String(c.Fecha_Lista).slice(0, 4)) + ' y se está aplicando a las ventas de ' + u.anio + ': los costos de ese año pueden ser otros.</div>';
  }
  el.innerHTML = h;
}

function dRpPintarFiltros() {
  var u = dRpUltimo, el = dRpEl('rp-filtros');
  if (!el || !u || !dVp) return;
  var op = u.opciones, v = dRpVista;
  var anios = dVp.cargas.map(function(c) { return c.Anio; });
  var mesOpt = function(sel, ph) {
    return '<option value="">' + ph + '</option>' + op.meses.map(function(m) {
      return '<option value="' + m + '"' + (m === sel ? ' selected' : '') + '>' + escHtml(VentasParcelar.mesTxt(m)) + '</option>';
    }).join('');
  };
  var hayFiltro = v.desde || v.hasta || v.unidad !== 'PARCELAR' || v.clasif;
  el.innerHTML =
    (anios.length > 1
      ? '<div class="fg"><label>Año</label><select onchange="dRpCambiarAnio(this.value)">' +
        anios.map(function(a) { return '<option value="' + a + '"' + (a === v.anio ? ' selected' : '') + '>' + a + '</option>'; }).join('') + '</select></div>'
      : '') +
    '<div class="fg"><label>Desde</label><select onchange="dRpFiltro(\'desde\', this.value)">' + mesOpt(v.desde, 'Primer mes') + '</select></div>' +
    '<div class="fg"><label>Hasta</label><select onchange="dRpFiltro(\'hasta\', this.value)">' + mesOpt(v.hasta, 'Último mes') + '</select></div>' +
    '<div class="fg"><label>Unidad de negocio</label><select onchange="dRpFiltro(\'unidad\', this.value)">' + dVpOpts(op.unidades, v.unidad, 'Todas') + '</select></div>' +
    '<div class="fg"><label>Clasificación</label><select onchange="dRpFiltro(\'clasif\', this.value)">' + dVpOpts(op.clasifs, v.clasif, 'Todas') + '</select></div>' +
    '<button type="button" class="vp-limpiar" onclick="dRpLimpiar()"' + (hayFiltro ? '' : ' disabled') + '>✕ Limpiar</button>';
}

function dRpFiltro(campo, valor) {
  dRpVista[campo] = valor || '';
  if (campo === 'desde' && dRpVista.desde && dRpVista.hasta && dRpVista.desde > dRpVista.hasta) dRpVista.hasta = dRpVista.desde;
  if (campo === 'hasta' && dRpVista.desde && dRpVista.hasta && dRpVista.hasta < dRpVista.desde) dRpVista.desde = dRpVista.hasta;
  dRpCalcularYPintar();
}
function dRpLimpiar() {
  dRpVista.desde = ''; dRpVista.hasta = ''; dRpVista.clasif = ''; dRpVista.unidad = 'PARCELAR';
  dRpCalcularYPintar();
}
function dRpCambiarAnio(a) {
  dRpVista.anio = Number(a) || 0;
  dRpVista.desde = ''; dRpVista.hasta = '';
  buildRentabilidadParcelarDash();
}
function dRpSubTab(s) { dRpVista.sub = s === 'lista' ? 'lista' : 'rent'; dRpAplicarSub(); }
function dRpAplicarSub() {
  var lista = dRpVista.sub === 'lista';
  dRpEl('rp-vista-rent').style.display = lista ? 'none' : '';
  dRpEl('rp-vista-lista').style.display = lista ? '' : 'none';
  dRpEl('rp-sub-rent').classList.toggle('activa', !lista);
  dRpEl('rp-sub-lista').classList.toggle('activa', lista);
}

// ── Piezas de formato ──
function dRpMargenHtml(v) {
  if (v == null || !isFinite(v)) return '<span class="vp-cero">—</span>';
  return '<span class="' + (v < 0 ? 'rent-neg' : '') + '">' + dVpMoney(v) + '</span>';
}
function dRpPctHtml(v) {
  if (v == null || !isFinite(v)) return '<span class="vp-cero">—</span>';
  return '<span class="' + (v < 0 ? 'rent-neg' : '') + '">' + dVpPct(v) + '</span>';
}
function dRpDifHtml(v) {
  if (v == null || !isFinite(v)) return '';
  var t = (v > 0 ? '+' : '') + (v * 100).toLocaleString('es-CO', { minimumFractionDigits: 1, maximumFractionDigits: 1 }) + ' %';
  return '<span class="' + (v < -0.0005 ? 'rent-neg' : (v > 0.0005 ? 'rp-pos' : '')) + '">' + t + '</span>';
}

// ── Tarjetas ──
// dMoneyM (dashboard.js) pone el signo después del $ («$-346 M»); aquí va antes.
function dRpMoneyM(v) { return (Number(v) < 0 ? '-' : '') + dMoneyM(Math.abs(Number(v) || 0)); }
function dRpPintarKpis() {
  var el = dRpEl('rp-kpis'), u = dRpUltimo;
  if (!el || !u) return;
  var t = u.res.total;
  var margenCls = t.margen < 0 ? 'red' : 'green';
  el.innerHTML =
    kpiCard('', dMoneyM(t.venta), 'Venta neta', dVpMoney(t.venta) + ' · facturas − devoluciones, sin bonificadas · ' + dVpNum(t.productos, 0) + ' producto(s)') +
    kpiCard('orange', dMoneyM(t.costo), 'Costo de lo vendido', t.costoPct == null ? 'solo lo que tiene costo en la lista' : dVpPct(t.costoPct) + ' de la venta con costo') +
    kpiCard(margenCls, dRpMoneyM(t.margen), 'Margen bruto', dVpMoney(t.margen) + ' · venta con costo − costo') +
    kpiCard(margenCls, t.margenPct == null ? '—' : dVpPct(t.margenPct), 'Margen %', 'sobre la venta de los productos con costo') +
    kpiCard('purple', t.cobertura == null ? '—' : dVpPct(t.cobertura), 'Venta con costo',
      dVpNum(t.conCosto, 0) + ' producto(s) con costo · ' + dVpNum(t.sinCosto, 0) + ' sin costo' + (t.sinCosto ? ' (' + dMoneyM(t.ventaSinCosto) + ')' : '')) +
    kpiCard('teal', dMoneyM(t.bonifCosto), 'Costo de lo bonificado',
      dVpNum(t.bonifUnd, 0) + ' ud bonificadas' + (t.bonifUndSinCosto ? ' (' + dVpNum(t.bonifUndSinCosto, 0) + ' sin costo)' : '') + ' · no resta del margen');
}

// ── Por línea ──
function dRpPintarLineas() {
  var el = dRpEl('rp-linea'), u = dRpUltimo;
  if (!el || !u) return;
  var R = u.res, T = R.totalLinea;
  dRpEl('rp-linea-sub').textContent = R.porLinea.length + ' línea(s) · clasificación del informe de ventas';
  var cols = [
    { t: 'Línea', f: function(r) { return '<span class="vp-nombre vp-ancho" title="' + escHtml(r.nombre) + '">' + escHtml(r.nombre) + '</span>'; }, p: function() { return 'TOTAL'; } },
    { t: 'Productos', cls: 'num', f: function(r) { return dVpNum(r.productos, 0) + (r.sinCosto ? '<span class="rp-sub-fila">' + dVpNum(r.sinCosto, 0) + ' sin costo</span>' : ''); }, p: function(r) { return dVpNum(r.productos, 0); } },
    { t: 'Venta neta', cls: 'num', f: function(r) { return dVpMoney(r.venta); }, p: function(r) { return dVpMoney(r.venta); } },
    { t: '% de la venta', cls: 'num', f: function(r) { return dVpPct(r.pctVenta); }, p: function() { return '100,0 %'; } },
    { t: 'Costo', cls: 'num', f: function(r) { return r.conCosto ? dVpMoney(r.costo) : '<span class="vp-cero">—</span>'; }, p: function(r) { return dVpMoney(r.costo); } },
    { t: 'Margen $', cls: 'num', f: function(r) { return r.conCosto ? dRpMargenHtml(r.margen) : '<span class="vp-cero">—</span>'; }, p: function(r) { return dRpMargenHtml(r.margen); } },
    { t: 'Margen %', cls: 'num', f: function(r) { return dRpPctHtml(r.margenPct); }, p: function(r) { return dRpPctHtml(r.margenPct); } },
    { t: '% del margen', cls: 'num', f: function(r) { return r.pctMargen == null ? '<span class="vp-cero">—</span>' : dVpPct(r.pctMargen); }, p: function(r) { return r.pctMargen == null ? '—' : '100,0 %'; } },
    { t: 'Cobertura', cls: 'num', f: function(r) { return dVpPct(r.cobertura); }, p: function(r) { return dVpPct(r.cobertura); } }
  ];
  el.innerHTML = dVpTabla(cols, R.porLinea, R.porLinea.length ? T : null, { cls: 'rp-table' });
}

// ── Por producto y presentación ──
var DRP_ESTADO_RANGO = { ok: 0, sin_pres: 1, sin_producto: 2 };
function dRpTag(r) {
  var t, cls, tip;
  if (r.estado === 'ok') {
    t = 'Con costo'; cls = 'rent-tag-auto';
    tip = 'Emparejado con «' + r.lista + '»' + (r.regla === 'equivalencia' ? ' (equivalencia de nombre)' : ' (por nombre)') + '.';
  } else if (r.estado === 'sin_pres') {
    t = 'Falta presentación'; cls = 'rent-tag-otra';
    tip = 'El producto está en la lista («' + r.lista + '») pero no en ' + RentabilidadParcelar.presTxt(r.pres) + '. La lista lo trae en: ' + r.disponibles.join(', ') + '.';
  } else {
    t = 'Sin costo'; cls = 'rent-tag-sin';
    tip = 'El producto no está en la lista de costos.';
  }
  return '<span class="rent-tag ' + cls + ' rp-tag-click" title="' + escHtml(tip) + '">' + t + '</span>';
}

function dRpFilasFiltradas() {
  var u = dRpUltimo;
  if (!u) return [];
  var q = VentasParcelar.sinTildes(((dRpEl('rp-prod-q') || {}).value || '')).toLowerCase().split(/\s+/).filter(Boolean);
  var est = (dRpEl('rp-prod-estado') || {}).value || '';
  return u.res.filas.filter(function(r) {
    if (est === 'ok' && r.estado !== 'ok') return false;
    if (est === 'sin' && r.estado === 'ok') return false;
    if ((est === 'sin_producto' || est === 'sin_pres') && r.estado !== est) return false;
    if (est === 'neg' && !(r.margen != null && r.margen < 0)) return false;
    if (!q.length) return true;
    var hay = VentasParcelar.sinTildes(r.nombre + ' ' + r.clasif + ' ' + r.lista).toLowerCase();
    return q.every(function(w) { return hay.indexOf(w) >= 0; });
  });
}

function dRpOrdenar(lista, k, dir) {
  var val = function(r) { return k === 'estado' ? DRP_ESTADO_RANGO[r.estado] : (k === 'nombre' ? VentasParcelar.sinTildes(r.nombre).toLowerCase() : r[k]); };
  return lista.slice().sort(function(a, b) {
    var x = val(a), y = val(b);
    var nx = x == null || (typeof x === 'number' && !isFinite(x)), ny = y == null || (typeof y === 'number' && !isFinite(y));
    if (nx || ny) return nx && ny ? 0 : (nx ? 1 : -1);    // sin dato siempre al final
    if (typeof x === 'string') return dir * x.localeCompare(y, 'es');
    return dir * (x - y) || VentasParcelar.sinTildes(a.nombre).localeCompare(VentasParcelar.sinTildes(b.nombre), 'es');
  });
}
function dRpOrden(k) {
  if (dRpVista.ord === k) dRpVista.dir = -dRpVista.dir;
  else { dRpVista.ord = k; dRpVista.dir = (k === 'nombre' || k === 'estado' || k === 'pres') ? 1 : -1; }
  dRpPintarProductos();
}

function dRpPintarProductos() {
  var el = dRpEl('rp-prod'), u = dRpUltimo;
  if (!el || !u) return;
  var todas = u.res.filas, filas = dRpOrdenar(dRpFilasFiltradas(), dRpVista.ord, dRpVista.dir);
  dRpEl('rp-prod-sub').textContent = filas.length === todas.length ? todas.length + ' producto(s)' : filas.length + ' de ' + todas.length + ' producto(s)';
  var cols = [
    { t: 'Producto', k: 'nombre', cls: 'rp-nom', f: function(r) { return '<b>' + escHtml(r.nombre) + '</b><span class="rp-nom-sub">' + escHtml(r.clasif) + (r.bonifUnd ? ' · ' + dVpNum(r.bonifUnd, 0) + ' bonificadas' : '') + '</span>'; },
      p: function() { return 'TOTAL'; } },
    { t: 'Present.', k: 'pres', f: function(r) { return RentabilidadParcelar.presTxt(r.pres); }, p: function() { return ''; } },
    { t: 'Unidades', k: 'unidades', cls: 'num', f: function(r) { return dVpNum(r.unidades, 0); }, p: function(p) { return dVpNum(p.unidades, 0); } },
    { t: 'Venta neta', k: 'venta', cls: 'num', f: function(r) { return dVpMoney(r.venta); }, p: function(p) { return dVpMoney(p.venta); } },
    { t: 'Precio prom.', k: 'precioProm', cls: 'num',
      f: function(r) { return r.precioProm == null ? '<span class="vp-cero">—</span>' : dVpMoney(r.precioProm) +
        (r.precioLista ? '<span class="rp-sub-fila">lista ' + dVpMoney(r.precioLista) + ' · ' + dRpDifHtml(r.difLista) + '</span>' : ''); },
      p: function() { return ''; } },
    { t: 'Costo unit.', k: 'costoUnit', cls: 'num', f: function(r) { return r.costoUnit == null ? '<span class="vp-cero">—</span>' : dVpMoney(r.costoUnit); }, p: function() { return ''; } },
    { t: 'Costo total', k: 'costoTotal', cls: 'num', f: function(r) { return r.costoTotal == null ? '<span class="vp-cero">—</span>' : dVpMoney(r.costoTotal); }, p: function(p) { return dVpMoney(p.costo); } },
    { t: 'Margen $', k: 'margen', cls: 'num', f: function(r) { return dRpMargenHtml(r.margen); }, p: function(p) { return dRpMargenHtml(p.margen); } },
    { t: 'Margen %', k: 'margenPct', cls: 'num',
      f: function(r) { return dRpPctHtml(r.margenPct) + (r.utilLista != null && r.item ? '<span class="rp-sub-fila">lista ' + dVpPct(r.utilLista) + '</span>' : ''); },
      p: function(p) { return dRpPctHtml(p.margenPct); } },
    { t: 'Costo', k: 'estado', f: function(r) { return dRpTag(r); }, p: function() { return ''; } }
  ];
  // Pie: suma de lo que se está viendo (el margen solo de lo que tiene costo).
  var pie = { unidades: 0, venta: 0, costo: 0, margen: 0, margenPct: null };
  var vcc = 0;
  filas.forEach(function(r) { pie.unidades += r.unidades; pie.venta += r.venta; if (r.item) { vcc += r.venta; pie.costo += r.costoTotal; } });
  pie.margen = vcc - pie.costo;
  pie.margenPct = vcc > 0 ? pie.margen / vcc : null;
  el.innerHTML = dVpTabla(cols, filas, filas.length ? pie : null, { cls: 'rp-table', orden: { k: dRpVista.ord, dir: dRpVista.dir }, onSort: 'dRpOrden' });
}

// ── Lista de costos ──
function dRpPintarLista() {
  var el = dRpEl('rp-lista'), u = dRpUltimo;
  if (!el || !u) return;
  var c = u.costos.carga;
  var q = VentasParcelar.sinTildes(((dRpEl('rp-lista-q') || {}).value || '')).toLowerCase().split(/\s+/).filter(Boolean);
  var todas = RentabilidadParcelar.resumenLista(u.costos.idx, u.res.filas);
  var filas = todas.filter(function(x) {
    if (!q.length) return true;
    var hay = VentasParcelar.sinTildes(x.item.producto + ' ' + x.item.linea + ' ' + x.item.txt).toLowerCase();
    return q.every(function(w) { return hay.indexOf(w) >= 0; });
  });
  var productos = {};
  todas.forEach(function(x) { productos[x.item.claveRaw] = 1; });
  dRpEl('rp-lista-sub').textContent = (filas.length === todas.length ? todas.length : filas.length + ' de ' + todas.length) + ' costo(s) · ' + Object.keys(productos).length + ' producto(s)' +
    (c.Fecha_Lista ? ' · lista del ' + fmtDate(c.Fecha_Lista) : '') + ' · lo vendido sigue los filtros de arriba';
  var vacio = '<span class="vp-cero">—</span>';
  var cols = [
    { t: 'Línea', f: function(x) { return escHtml(x.item.linea); } },
    { t: 'Producto', f: function(x) { return '<b>' + escHtml(x.item.producto) + '</b>'; } },
    { t: 'Presentación', f: function(x) { return escHtml(x.item.txt) + '<span class="rp-sub-fila">' + RentabilidadParcelar.presTxt(x.item.pres) + '</span>'; } },
    { t: 'Costo', cls: 'num', f: function(x) { return dVpMoney(x.item.costo); } },
    { t: 'Precio lista', cls: 'num', f: function(x) { return x.item.precio == null ? vacio : dVpMoney(x.item.precio); } },
    { t: '% utilidad lista', cls: 'num', f: function(x) { return x.item.util == null ? vacio : dVpPct(x.item.util); } },
    { t: 'Vendido (ud)', cls: 'num', f: function(x) { return x.skus ? dVpNum(x.unidades, 0) : vacio; } },
    { t: 'Venta neta', cls: 'num', f: function(x) { return x.skus ? dVpMoney(x.venta) : vacio; } },
    { t: 'Margen % real', cls: 'num', f: function(x) { return x.skus ? dRpPctHtml(x.margenPct) : vacio; } }
  ];
  el.innerHTML = dVpTabla(cols, filas, null, { cls: 'rp-table' });
}

// ── Nota ──
function dRpPintarNota() {
  var el = dRpEl('rp-nota'), u = dRpUltimo;
  if (!el || !u) return;
  var t = u.res.total, E = u.res.estados;
  var h = '<p><b>Cómo se calcula.</b> Venta neta = facturas (FV) − devoluciones (DMC), sin las líneas bonificadas (valor unitario menor a $' + VentasParcelar.VALOR_UNIT_BONIF +
    ') ni las notas crédito. Costo = unidades netas × costo de la lista de costos; margen bruto = venta con costo − costo. Lo bonificado se muestra aparte y no resta del margen.</p>' +
    '<p><b>Cómo se empareja el costo.</b> Por nombre del producto (sin el código del informe, sin tildes ni espacios: «NEMATO CROP» = «NEMATOCROP») y por presentación en litros o kilos ' +
    '(500 CC = 500 ML = 0,5 L; galón = 4 L), con la presentación del informe y, si no la trae, la del nombre. Si el producto o esa presentación no están en la lista, la venta queda «Sin costo» y no entra al margen: no se estima.</p>';
  if (t.sinCosto) {
    h += '<p><b>' + dVpNum(t.sinCosto, 0) + ' producto(s) sin costo</b> (' + dVpMoney(t.ventaSinCosto) + ' de venta): ' + dVpNum(E.sin_producto, 0) + ' no están en la lista y ' + dVpNum(E.sin_pres, 0) +
      ' están pero sin esa presentación. Filtra la tabla con «Sin costo» para verlos; se resuelven agregándolos a la lista de costos.</p>';
  }
  el.innerHTML = h;
}

// ── Excel ──
function dRpExportar() {
  if (typeof XLSX === 'undefined') { showToast('La librería de Excel aún no carga; intenta de nuevo en unos segundos', '#e74c3c'); return; }
  var u = dRpUltimo;
  if (!u || !u.res.filas.length) { showToast('No hay datos para exportar', '#e74c3c'); return; }
  var R = u.res, t = R.total, f = u.f, c = u.costos.carga;
  function r0(v) { return v == null || !isFinite(v) ? '' : Math.round(v); }
  function r2(v) { return v == null || !isFinite(v) ? '' : Math.round(v * 100) / 100; }
  function p4(v) { return v == null || !isFinite(v) ? '' : Math.round(v * 10000) / 10000; }
  var estadoTxt = { ok: 'Con costo', sin_producto: 'Sin costo: el producto no está en la lista', sin_pres: 'Sin costo: la lista no trae esa presentación' };
  var resumen = [
    ['Rentabilidad · PARCELAR'],
    ['Período (fecha del documento)', dRpRangoTxt()], ['Unidad de negocio', f.unidad || 'Todas'], ['Clasificación', f.clasif || 'Todas'],
    ['Ventas cargadas', u.ventas ? (dVpFechaHora(u.ventas.creado_en) + (u.ventas.creado_por_nombre ? ' por ' + u.ventas.creado_por_nombre : '') + (u.ventas.Archivo ? ' · ' + u.ventas.Archivo : '')) : ''],
    ['Lista de costos', (c.Fecha_Lista ? 'del ' + fmtDate(c.Fecha_Lista) + ' · ' : '') + 'cargada ' + dVpFechaHora(c.creado_en) + (c.creado_por_nombre ? ' por ' + c.creado_por_nombre : '') + (c.Archivo ? ' · ' + c.Archivo : '')],
    ['Generado', new Date().toLocaleString('es-CO')],
    [],
    ['Venta neta', r0(t.venta)], ['Venta con costo', r0(t.ventaConCosto)], ['Venta sin costo', r0(t.ventaSinCosto)], ['Cobertura (venta con costo / venta neta)', p4(t.cobertura)],
    ['Costo de lo vendido', r0(t.costo)], ['Margen bruto $', r0(t.margen)], ['Margen % (sobre la venta con costo)', p4(t.margenPct)],
    ['Productos con costo', t.conCosto], ['Productos sin costo', t.sinCosto],
    ['Unidades bonificadas', r2(t.bonifUnd)], ['Costo de lo bonificado', r0(t.bonifCosto)], ['Unidades bonificadas sin costo', r2(t.bonifUndSinCosto)]
  ];
  var wsR = XLSX.utils.aoa_to_sheet(resumen);
  wsR['!cols'] = [{ wch: 40 }, { wch: 70 }];
  var productos = R.filas.map(function(r) {
    return { 'Producto': r.nombre, 'Clasificación': r.clasif, 'Unidad de negocio': r.unidad, 'Presentación (L o kg)': r.pres || '', 'Unidades netas': r2(r.unidades),
      'Venta neta': r0(r.venta), 'Precio promedio': r0(r.precioProm), 'Precio lista (mayorista)': r0(r.precioLista), 'Dif. vs lista': p4(r.difLista),
      'Costo unitario': r0(r.costoUnit), 'Costo total': r0(r.costoTotal), 'Margen $': r0(r.margen), 'Margen %': p4(r.margenPct), '% utilidad de la lista': p4(r.utilLista),
      'Estado del costo': estadoTxt[r.estado], 'Emparejado con': r.item ? r.lista : '', 'Regla': r.regla === 'equivalencia' ? 'Equivalencia de nombre' : (r.regla ? 'Nombre' : ''),
      'Unidades bonificadas': r2(r.bonifUnd), 'Costo de lo bonificado': r0(r.bonifCosto) };
  });
  var lineas = R.porLinea.concat([R.totalLinea]).map(function(l) {
    return { 'Línea': l.nombre, 'Productos': l.productos, 'Productos sin costo': l.sinCosto, 'Unidades netas': r2(l.unidades), 'Venta neta': r0(l.venta), '% de la venta': p4(l.pctVenta),
      'Venta con costo': r0(l.ventaConCosto), 'Costo': r0(l.costo), 'Margen $': r0(l.margen), 'Margen %': p4(l.margenPct), '% del margen': p4(l.pctMargen), 'Cobertura': p4(l.cobertura) };
  });
  var sinCosto = R.filas.filter(function(r) { return r.estado !== 'ok'; }).map(function(r) {
    return { 'Producto': r.nombre, 'Clasificación': r.clasif, 'Unidad de negocio': r.unidad, 'Presentación (L o kg)': r.pres || '', 'Unidades netas': r2(r.unidades), 'Venta neta': r0(r.venta),
      'Unidades bonificadas': r2(r.bonifUnd), 'Motivo': estadoTxt[r.estado], 'La lista trae': r.disponibles.length ? r.lista + ': ' + r.disponibles.join(', ') : '' };
  });
  var lista = RentabilidadParcelar.resumenLista(u.costos.idx, R.filas).map(function(x) {
    return { 'Línea': x.item.linea, 'Producto': x.item.producto, 'Presentación': x.item.txt, 'Litros o kg por unidad': x.item.pres, 'Costo': r2(x.item.costo),
      'Precio lista (mayorista)': r2(x.item.precio), '% utilidad de la lista': p4(x.item.util), 'Productos vendidos con este costo': x.skus, 'Unidades vendidas': r2(x.unidades),
      'Venta neta': r0(x.venta), 'Margen % real': p4(x.margenPct) };
  });
  var criterios = [
    ['Criterios de la rentabilidad de PARCELAR'],
    ['Venta neta = facturas (FV) − devoluciones (DMC), sin líneas bonificadas (valor unitario menor a $' + VentasParcelar.VALOR_UNIT_BONIF + ') y sin notas crédito.'],
    ['Costo = unidades netas × costo de la lista de costos (hoja LIQUIDACION del Excel de costos). Margen bruto = venta con costo − costo. Margen % sobre la venta con costo.'],
    ['Lo bonificado (unidades y costo) va aparte y NO resta del margen.'],
    ['Emparejar: por nombre (sin el código del informe, sin tildes, espacios ni signos) y por presentación en litros o kilos (500 CC = 500 ML = 0,5; GALON = 4; LITRO = 1).'],
    ['Equivalencias de nombre usadas: ' + RentabilidadParcelar.ALIAS_PRODUCTO.map(function(a) { return a[0] + ' = ' + (a[1] || '(se ignora)'); }).join(' · ')],
    ['La presentación sale de la columna Presentación del informe de ventas y, si no la trae, del nombre del producto.'],
    ['Sin el producto o sin esa presentación en la lista la venta queda «Sin costo»: no se estima ni se entra al margen.'],
    ['La lista de costos es una sola y se aplica a cualquier año: no tiene vigencias por fecha.']
  ];
  var wsC = XLSX.utils.aoa_to_sheet(criterios);
  wsC['!cols'] = [{ wch: 140 }];
  var wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, wsR, 'Resumen');
  XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(productos), 'Rentabilidad');
  XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(lineas), 'Por línea');
  if (sinCosto.length) XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(sinCosto), 'Sin costo');
  XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(lista), 'Lista de costos');
  XLSX.utils.book_append_sheet(wb, wsC, 'Criterios');
  XLSX.writeFile(wb, 'rentabilidad_PARCELAR_' + u.anio + '_' + today() + '.xlsx');
}

// ── Cargar el Excel de costos (solo administrador) ──
function dRpAbrirCarga() {
  if (!dRpPuedeCargar()) { showToast('Solo un administrador puede cargar la lista de costos', '#e74c3c'); return; }
  dRpPrevia = null;
  var inp = dRpEl('rp-archivo');
  if (inp) inp.value = '';
  dRpEl('rp-previa').innerHTML = '';
  dRpBotonCarga();
  dRpEl('rp-overlay').classList.add('show');
}
function dRpCerrarCarga() {
  if (dRpCargando) return;
  dRpEl('rp-overlay').classList.remove('show');
  dRpPrevia = null;
}
function dRpBotonCarga() {
  var b = dRpEl('rp-btn-confirmar');
  if (!b) return;
  var listo = !!(dRpPrevia && dRpPrevia.lectura && !dRpPrevia.bloqueo && dRpPrevia.lectura.filas.length);
  b.disabled = !listo || dRpCargando;
  b.textContent = dRpCargando ? 'Cargando…' : (dRpCostos && dRpCostos.carga ? 'Reemplazar la lista de costos' : 'Cargar');
}

function dRpArchivoElegido(input) {
  var file = input && input.files && input.files[0];
  var prev = dRpEl('rp-previa');
  dRpPrevia = null;
  dRpBotonCarga();
  if (!file) { prev.innerHTML = ''; return; }
  if (typeof XLSX === 'undefined') { prev.innerHTML = '<div class="vp-err">La librería de Excel aún no carga; vuelve a elegir el archivo en unos segundos.</div>'; return; }
  if (!/\.(xlsx|xlsm|xls)$/i.test(file.name)) { prev.innerHTML = '<div class="vp-err">Elige un archivo de Excel (.xlsx o .xls).</div>'; return; }
  prev.innerHTML = '<div class="vp-info">Leyendo «' + escHtml(file.name) + '»…</div>';
  var reader = new FileReader();
  reader.onerror = function() { prev.innerHTML = '<div class="vp-err">No se pudo leer el archivo.</div>'; };
  reader.onload = function(ev) {
    var lectura;
    try {
      var wb = XLSX.read(new Uint8Array(ev.target.result), { type: 'array' });
      lectura = RentabilidadParcelar.leerLibroCostos(wb, XLSX);
    } catch (e) {
      prev.innerHTML = '<div class="vp-err">No se pudo leer el Excel: ' + escHtml(e.message) + '</div>';
      return;
    }
    if (!lectura) {
      prev.innerHTML = '<div class="vp-err">No encontré una hoja con las columnas <b>Producto</b> y, por presentación, su costo (p. ej. <i>250 CC COSTO</i>, <i>LITRO/KILO</i>, <i>4 LITROS</i>). Revisa que sea el «INFORME DE COSTO PARCELAR».</div>';
      return;
    }
    dRpPrevia = { archivo: file.name, lectura: lectura, cobertura: null };
    dRpPintarPrevia();
    dRpCoberturaPrevia(dRpPrevia);
  };
  reader.readAsArrayBuffer(file);
}

// Con las ventas del año que se está viendo: ¿cuánto quedaría con costo con esta lista? Sirve para ver un desajuste de nombres ANTES de reemplazar.
function dRpCoberturaPrevia(P) {
  var anio = dRpVista.anio || (dVp && dVp.cargas && dVp.cargas[0] && dVp.cargas[0].Anio);
  if (!anio || !P.lectura.filas.length || P.bloqueo) return;
  var carga = function() { return dVpFilas[anio] ? Promise.resolve(dVpFilas[anio]) : dVpCargarAnio(anio); };
  carga().then(function(datos) {
    if (dRpPrevia !== P) return;
    var idx = RentabilidadParcelar.indexarCostos(P.lectura.filas);
    var R = RentabilidadParcelar.calcular(datos.prep, idx, { unidad: 'PARCELAR' });
    P.cobertura = { anio: anio, total: R.total, estados: R.estados };
    dRpPintarPrevia();
  }).catch(function() {});
}

function dRpPintarPrevia() {
  var el = dRpEl('rp-previa'), P = dRpPrevia;
  if (!el || !P) return;
  var L = P.lectura;
  var h = '<div class="vp-info">📄 <b>' + escHtml(P.archivo) + '</b> · hoja «' + escHtml(L.hoja) + '» (encabezado en la fila ' + L.encabezado + ') · ' +
    (L.formato === 'liquidacion' ? 'costo, venta y % de utilidad por presentación' : 'solo costos por presentación') + '</div>';
  P.bloqueo = '';
  if (L.errores.length) {
    P.bloqueo = 'errores';
    h += '<div class="vp-err"><b>' + L.errores.length + ' dato(s) inválido(s)</b>: corrígelos en el Excel y vuelve a elegirlo. ' +
      L.errores.slice(0, 10).map(function(e) { return '<div>Fila ' + e.fila + ': ' + escHtml(e.msg) + '</div>'; }).join('') +
      (L.errores.length > 10 ? '<div>… y ' + (L.errores.length - 10) + ' más</div>' : '') + '</div>';
  }
  if (!L.filas.length) {
    P.bloqueo = P.bloqueo || 'vacio';
    h += '<div class="vp-err">La hoja no trae costos.</div>';
  }
  h += '<div class="vp-ok">✓ ' + dVpNum(L.filas.length, 0) + ' costos de ' + dVpNum(L.productos, 0) + ' productos · presentaciones: ' + escHtml(L.presentaciones.join(', ')) +
    (L.fechaLista ? ' · lista del ' + escHtml(fmtDate(L.fechaLista)) : '') + '</div>';
  if (!L.fechaLista) h += '<div class="vp-warn">El archivo no trae la fecha de la lista (queda sin fecha).</div>';
  if (L.formato === 'costo') h += '<div class="vp-warn">Esta hoja solo trae costos: no habrá precio de lista ni % de utilidad para comparar. Para eso usa la hoja LIQUIDACION.</div>';
  if (L.ignoradas.length) h += '<div class="vp-warn">Columnas que no reconocí como presentación (se ignoran): ' + escHtml(L.ignoradas.join(', ')) + '</div>';
  if (L.avisos.length) h += '<div class="vp-warn">' + L.avisos.slice(0, 6).map(function(a) { return '<div>⚠ ' + escHtml(a) + '</div>'; }).join('') + (L.avisos.length > 6 ? '<div>… y ' + (L.avisos.length - 6) + ' más</div>' : '') + '</div>';
  if (P.cobertura) {
    var C = P.cobertura, t = C.total;
    h += '<div class="vp-info">Con esta lista, en las ventas de ' + C.anio + ' (unidad PARCELAR): <b>' + dVpNum(t.conCosto, 0) + ' de ' + dVpNum(t.productos, 0) + ' productos</b> quedan con costo, ' +
      '<b>' + (t.cobertura == null ? '—' : dVpPct(t.cobertura)) + '</b> de la venta' + (t.margenPct == null ? '' : ' · margen bruto ' + dVpPct(t.margenPct)) + '.</div>';
  }
  // Los productos leídos, para revisar antes de cargar
  var porProd = {}, orden = [];
  L.filas.forEach(function(r) {
    var k = RentabilidadParcelar.claveProd(r.Producto);
    if (!porProd[k]) { porProd[k] = { linea: r.Linea, producto: r.Producto, pres: [] }; orden.push(k); }
    porProd[k].pres.push(r.Presentacion_Txt);
  });
  h += '<div style="max-height:230px;overflow:auto;border:1px solid #edf2f7;border-radius:6px"><table class="mini-table vp-table"><thead><tr><th>Línea</th><th>Producto</th><th>Presentaciones con costo</th></tr></thead><tbody>' +
    orden.map(function(k) { var p = porProd[k]; return '<tr><td>' + escHtml(p.linea) + '</td><td><b>' + escHtml(p.producto) + '</b></td><td>' + escHtml(p.pres.join(' · ')) + '</td></tr>'; }).join('') + '</tbody></table></div>';
  var actual = dRpCostos && dRpCostos.carga;
  h += actual
    ? '<div class="vp-warn" style="margin-top:10px">Esto <b>reemplaza toda la lista de costos</b> cargada ' + (actual.creado_en ? 'el ' + escHtml(dVpFechaHora(actual.creado_en)) : '') +
      (actual.creado_por_nombre ? ' por ' + escHtml(actual.creado_por_nombre) : '') + ' (' + dVpNum(actual.Filas, 0) + ' costos' + (actual.Fecha_Lista ? ', lista del ' + escHtml(fmtDate(actual.Fecha_Lista)) : '') + ').</div>'
    : '<div class="vp-info" style="margin-top:10px">Aún no hay una lista de costos cargada.</div>';
  el.innerHTML = h;
  dRpBotonCarga();
}

async function dRpConfirmarCarga() {
  var P = dRpPrevia;
  if (!P || P.bloqueo || !P.lectura.filas.length || dRpCargando) return;
  if (!dRpPuedeCargar()) { showToast('Solo un administrador puede cargar la lista de costos', '#e74c3c'); return; }
  var L = P.lectura;
  dRpCargando = true;
  dRpBotonCarga();
  var r;
  try {
    r = await apiPost({ action: 'cargarCostosParcelar', carga: { Archivo: P.archivo, Hoja: L.hoja, Fecha_Lista: L.fechaLista || '' }, filas: L.filas });
  } catch (e) {
    r = { ok: false, error: e.message };
  }
  dRpCargando = false;
  dRpBotonCarga();
  if (!r || !r.ok) {
    showToast('⚠️ No se cargó: ' + ((r && r.error) || 'error desconocido') + '. La lista anterior sigue igual.', '#e74c3c', 8000);
    return;
  }
  var res = r.resultado || {};
  dRpEl('rp-overlay').classList.remove('show');
  dRpPrevia = null;
  showToast('✅ Lista de costos cargada: ' + dVpNum(res.filas, 0) + ' costos de ' + dVpNum(res.productos, 0) + ' productos', '#27ae60', 6000);
  dRpInvalidar();
  if (dActiveTab === 'rentparcelar') buildRentabilidadParcelarDash();
}
