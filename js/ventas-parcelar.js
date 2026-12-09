// ══════════════════════════════════════════════════════════════
// Dashboard → «Indicadores PARCELAR» (pedido 2026-12-07)
// ──────────────────────────────────────────────────────────────
// Indicadores de ventas de PARCELAR con el «INFORME DE VENTAS» que exporta contabilidad (hoja tipo
// «VENTA 2026»: Vendedor, Cliente, Zona, Unidad de negocio, Clasificación, Documento, Fecha, Descripción,
// Cantidad, Presentación, Litros, ITotal, con subtotales «Total …» por cliente y vendedor).
//   · Los datos viven en Supabase (VentasParcelar / VentasParcelarCargas; supabase/migrations/create_ventas_parcelar.sql),
//     NUNCA en este archivo: el JS es público.
//   · Ver: el administrador o el permiso «dashboard_ventas_parcelar». Cargar el Excel: solo el administrador.
//   · Cifra principal = VENTA NETA = facturas (FV) − devoluciones (DMC) − notas crédito (NC…): la suma de ITotal,
//     igual al «Total general» del Excel. Facturado, devoluciones y notas crédito se muestran aparte.
//   · Bonificada = línea de factura o devolución con valor unitario menor a $10 (el sistema las factura a $1 o $0):
//     sus unidades y litros van aparte de lo vendido.
//   · Período por FECHA DEL DOCUMENTO, con su propio filtro de meses (los «Desde / Hasta» del Dashboard no aplican).
// Carga ANTES de dashboard.js; usa sus globales (kpiCard, dMixedChart, dMoneyM, dActiveTab…) solo dentro de funciones.
// ══════════════════════════════════════════════════════════════

var VentasParcelar = (function() {
  'use strict';

  var VALOR_UNIT_BONIF = 10;     // valor unitario menor a esto = bonificada
  var SIN_DATO = 'Sin dato';
  // Grafías distintas de una misma clasificación en el informe (se unen al cargar y al calcular).
  var ALIAS_CLASIF = { 'FERTILIZACION FOLIAR': 'FERTILIZANTE FOLIAR' };
  var MESES = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];
  var MESES_C = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic'];

  function txt(s) { return String(s == null ? '' : s).replace(/\s+/g, ' ').trim(); }
  function may(s) { return txt(s).toUpperCase(); }
  function sinTildes(s) { return String(s).normalize('NFD').replace(/[̀-ͯ]/g, ''); }
  function claveCol(s) { return sinTildes(String(s == null ? '' : s)).toLowerCase().replace(/[^a-z0-9]/g, ''); }
  function clasifCanon(s) { var c = may(s); return ALIAS_CLASIF[sinTildes(c)] || c; }

  function mesTxt(m) { var p = String(m).split('-'); return (MESES[Number(p[1]) - 1] || p[1]) + ' ' + p[0]; }
  function mesCorto(m) { var p = String(m).split('-'); return (MESES_C[Number(p[1]) - 1] || p[1]); }
  function ultimoDia(m) {
    var p = String(m).split('-'), y = Number(p[0]), mo = Number(p[1]);
    var d = new Date(Date.UTC(y, mo, 0)).getUTCDate();
    return m + '-' + String(d).padStart(2, '0');
  }

  // Prefijo del documento: «FV 3372» → FV · «DMC 366» → DMC · «NCCL 30» → NCCL
  function tipoDoc(doc) { var m = /^[A-Za-z]+/.exec(txt(doc)); return m ? m[0].toUpperCase() : ''; }
  // fv = factura · dev = devolución · nc = nota crédito · otro = cualquier otro documento (suma a la venta neta)
  function claseDoc(tipo) {
    var t = String(tipo || '').toUpperCase();
    if (t === 'FV' || t === 'FE' || t === 'FAC') return 'fv';
    if (t.indexOf('DMC') === 0 || t === 'DV' || t.indexOf('DEV') === 0) return 'dev';
    if (t.indexOf('NC') === 0) return 'nc';
    return 'otro';
  }

  // ── Lectura del Excel ──
  var ALIAS = {
    vendedor: ['vendedor'],
    cliente: ['cliente'],
    zona: ['zona'],
    unidad: ['unidadnegocio', 'unidaddenegocio', 'unidadnegocios', 'unidad'],
    clasif: ['clasificacion', 'calsificiacion', 'calsificacion', 'clasificiacion', 'clasificacionproducto', 'linea'],
    documento: ['documento', 'doc'],
    fecha: ['fecha1', 'fecha', 'fechadocumento'],
    producto: ['descripcion', 'producto', 'descripcionproducto'],
    cantidad: ['cantidad'],
    presentacion: ['presentacion', 'presntacion'],
    litros: ['litros'],
    valor: ['itotal', 'total', 'valortotal', 'valor']
  };
  var OBLIGATORIAS = ['vendedor', 'cliente', 'documento', 'fecha', 'cantidad', 'valor'];
  var NOMBRE_COL = {
    vendedor: 'Vendedor', cliente: 'Cliente', zona: 'Zona', unidad: 'Unidad de negocio', clasif: 'Clasificación',
    documento: 'Documento', fecha: 'Fecha', producto: 'Descripción', cantidad: 'Cantidad', presentacion: 'Presentación',
    litros: 'Litros', valor: 'ITotal'
  };

  function mapearColumnas(fila) {
    var m = {};
    (fila || []).forEach(function(c, idx) {
      var k = claveCol(c);
      if (!k) return;
      Object.keys(ALIAS).forEach(function(campo) {
        if (m[campo] == null && ALIAS[campo].indexOf(k) >= 0) m[campo] = idx;
      });
    });
    return m;
  }

  function buscarEncabezado(aoa) {
    for (var i = 0; i < Math.min(aoa.length, 25); i++) {
      var m = mapearColumnas(aoa[i]);
      if (OBLIGATORIAS.every(function(c) { return m[c] != null; })) return { fila: i, mapa: m };
    }
    return null;
  }

  function iso(y, m, d) {
    if (!(y >= 1900 && y <= 2200 && m >= 1 && m <= 12 && d >= 1 && d <= 31)) return null;
    var dt = new Date(Date.UTC(y, m - 1, d));
    if (dt.getUTCMonth() !== m - 1) return null;
    return y + '-' + String(m).padStart(2, '0') + '-' + String(d).padStart(2, '0');
  }
  // Fecha de Excel: número de serie (1900), Date o texto (aaaa-mm-dd / dd/mm/aaaa) → 'YYYY-MM-DD' | null
  function leerFecha(v) {
    if (v == null || v === '') return null;
    if (typeof v === 'number' && isFinite(v)) {
      var dt = new Date(Date.UTC(1899, 11, 30) + Math.floor(v) * 86400000);
      return iso(dt.getUTCFullYear(), dt.getUTCMonth() + 1, dt.getUTCDate());
    }
    if (v instanceof Date && !isNaN(v)) return iso(v.getFullYear(), v.getMonth() + 1, v.getDate());
    var s = txt(v), m;
    if ((m = /^(\d{4})-(\d{1,2})-(\d{1,2})/.exec(s))) return iso(+m[1], +m[2], +m[3]);
    if ((m = /^(\d{1,2})\/(\d{1,2})\/(\d{4})/.exec(s))) return iso(+m[3], +m[2], +m[1]);
    return null;
  }
  // Número: 1234.5 · "1.234.567" · "1.234,50" · "-30" → number | null
  function leerNum(v) {
    if (v == null || v === '') return null;
    if (typeof v === 'number') return isFinite(v) ? v : null;
    var s = String(v).replace(/[\s$]/g, '');
    if (!s) return null;
    if (/^-?\d{1,3}(\.\d{3})+(,\d+)?$/.test(s)) s = s.replace(/\./g, '').replace(',', '.');
    else if (/^-?\d+,\d+$/.test(s)) s = s.replace(',', '.');
    else s = s.replace(/,/g, '');
    var n = Number(s);
    return isFinite(n) ? n : null;
  }

  // aoa = filas de la hoja (arreglo de arreglos, desde la fila 1 de Excel). Devuelve el resultado de la lectura.
  function leerHoja(aoa, nombreHoja) {
    var enc = buscarEncabezado(aoa);
    var out = {
      hoja: nombreHoja, encabezado: null, filas: [], errores: [], subtotales: 0, totalGeneral: null,
      faltantes: [], anio: null, anios: [], meses: [], tipos: {}, suma: 0
    };
    if (!enc) return out;
    var m = enc.mapa;
    out.encabezado = enc.fila + 1;
    out.faltantes = Object.keys(ALIAS).filter(function(c) { return m[c] == null && OBLIGATORIAS.indexOf(c) < 0; })
      .map(function(c) { return NOMBRE_COL[c]; });
    function celda(row, campo) { return m[campo] == null ? null : row[m[campo]]; }
    var ultVend = '', ultCli = '';
    for (var i = enc.fila + 1; i < aoa.length; i++) {
      var row = aoa[i];
      if (!row || !row.some(function(c) { return c != null && String(c).trim() !== ''; })) continue;
      var vend = txt(celda(row, 'vendedor')), cli = txt(celda(row, 'cliente'));
      if (/^total\b/i.test(vend) || /^total\b/i.test(cli)) {
        if (/^total general$/i.test(cli) || /^total general$/i.test(vend)) out.totalGeneral = leerNum(celda(row, 'valor'));
        out.subtotales++;
        continue;
      }
      if (!vend) vend = ultVend; else ultVend = vend;
      if (!cli) cli = ultCli; else ultCli = cli;
      var doc = txt(celda(row, 'documento')), fecha = leerFecha(celda(row, 'fecha'));
      var cant = leerNum(celda(row, 'cantidad')), valor = leerNum(celda(row, 'valor'));
      var errs = [];
      if (!doc) errs.push('sin documento');
      if (!fecha) errs.push('fecha vacía o inválida');
      if (cant == null) errs.push('cantidad no numérica');
      if (valor == null) errs.push('valor (ITotal) no numérico');
      if (errs.length) { out.errores.push({ fila: i + 1, msg: errs.join(', ') }); continue; }
      var pres = leerNum(celda(row, 'presentacion'));
      var lit = leerNum(celda(row, 'litros'));
      if (lit == null && pres != null) lit = pres * cant;
      var tipo = tipoDoc(doc);
      out.filas.push({
        Fecha: fecha, Vendedor: may(vend), Cliente: cli, Zona: may(celda(row, 'zona')),
        Unidad_Negocio: may(celda(row, 'unidad')), Clasificacion: clasifCanon(celda(row, 'clasif')),
        Documento: may(doc), Tipo_Documento: tipo, Producto: txt(celda(row, 'producto')),
        Cantidad: cant, Presentacion: pres, Litros: lit, Valor: valor
      });
      out.suma += valor;
      var t = out.tipos[tipo || '?'] || (out.tipos[tipo || '?'] = { filas: 0, valor: 0 });
      t.filas++; t.valor += valor;
    }
    var porAnio = {}, porMes = {};
    out.filas.forEach(function(f) {
      var y = f.Fecha.slice(0, 4), mes = f.Fecha.slice(0, 7);
      porAnio[y] = (porAnio[y] || 0) + 1;
      var pm = porMes[mes] || (porMes[mes] = { mes: mes, filas: 0, valor: 0 });
      pm.filas++; pm.valor += f.Valor;
    });
    out.anios = Object.keys(porAnio).sort();
    out.anio = out.anios.length === 1 ? Number(out.anios[0]) : null;
    out.meses = Object.keys(porMes).sort().map(function(k) { return porMes[k]; });
    return out;
  }

  // Rango real de la hoja (algunos informes declaran A1:L1048576 y convertir eso sería lentísimo).
  function rangoUsado(ws, XLSX) {
    var maxR = -1, maxC = -1;
    Object.keys(ws).forEach(function(k) {
      if (k.charAt(0) === '!') return;
      var c = ws[k];
      if (!c || c.v == null || c.v === '') return;
      var a = XLSX.utils.decode_cell(k);
      if (a.r > maxR) maxR = a.r;
      if (a.c > maxC) maxC = a.c;
    });
    return maxR < 0 ? null : { s: { r: 0, c: 0 }, e: { r: maxR, c: maxC } };
  }

  // wb = libro de SheetJS (XLSX.read(..., { type: 'array' })). Elige la hoja que reconoce más columnas.
  function leerLibro(wb, XLSX) {
    var mejor = null, puntos = -1;
    (wb.SheetNames || []).forEach(function(n) {
      var ws = wb.Sheets[n];
      var rango = ws ? rangoUsado(ws, XLSX) : null;
      if (!rango) return;
      var cab = XLSX.utils.sheet_to_json(ws, { header: 1, raw: true, defval: null, range: { s: rango.s, e: { r: Math.min(rango.e.r, 24), c: rango.e.c } } });
      var enc = buscarEncabezado(cab);
      if (!enc) return;
      var p = Object.keys(enc.mapa).length;
      if (p > puntos) { puntos = p; mejor = { nombre: n, ws: ws, rango: rango }; }
    });
    if (!mejor) return null;
    var aoa = XLSX.utils.sheet_to_json(mejor.ws, { header: 1, raw: true, defval: null, blankrows: true, range: mejor.rango });
    return leerHoja(aoa, mejor.nombre);
  }

  // Corte por defecto: el último mes del archivo, salvo que sea el mes en curso (está incompleto).
  function corteSugerido(meses, hoyISO) {
    if (!meses.length) return '';
    var ult = meses[meses.length - 1].mes || meses[meses.length - 1];
    var hoyMes = String(hoyISO || '').slice(0, 7);
    if (ult >= hoyMes && meses.length > 1) {
      for (var i = meses.length - 2; i >= 0; i--) {
        var m = meses[i].mes || meses[i];
        if (m < hoyMes) return m;
      }
    }
    return ult;
  }
  function aplicarCorte(filas, mesHasta) {
    if (!mesHasta) return { incluidas: filas.slice(), omitidas: [] };
    var lim = ultimoDia(mesHasta);
    var inc = [], om = [];
    filas.forEach(function(f) { (f.Fecha <= lim ? inc : om).push(f); });
    return { incluidas: inc, omitidas: om };
  }

  // ── Cálculo ──
  function dim(s) { var v = may(s); return v || SIN_DATO; }

  // Filas de la base → filas listas para sumar (una vez por año).
  function preparar(filas) {
    return (filas || []).map(function(r) {
      var tipo = may(r.Tipo_Documento) || tipoDoc(r.Documento);
      var clase = claseDoc(tipo);
      var cant = Number(r.Cantidad) || 0, valor = Number(r.Valor) || 0;
      var cliente = txt(r.Cliente) || SIN_DATO, producto = txt(r.Producto) || SIN_DATO;
      var fecha = String(r.Fecha || '').slice(0, 10);
      return {
        fecha: fecha, mes: fecha.slice(0, 7),
        vendedor: dim(r.Vendedor), zona: dim(r.Zona), unidad: dim(r.Unidad_Negocio),
        clasif: (function() { var c = clasifCanon(r.Clasificacion); return c || SIN_DATO; })(),
        cliente: cliente, cliKey: may(cliente), producto: producto, prodKey: may(producto),
        doc: may(r.Documento), tipo: tipo, clase: clase, cant: cant, valor: valor,
        litros: r.Litros == null || r.Litros === '' ? 0 : (Number(r.Litros) || 0),
        bonif: (clase === 'fv' || clase === 'dev') && cant !== 0 && Math.abs(valor) < VALOR_UNIT_BONIF * Math.abs(cant)
      };
    }).filter(function(x) { return /^\d{4}-\d{2}-\d{2}$/.test(x.fecha); });
  }

  function ordenar(a) { return a.sort(function(x, y) { return sinTildes(x).localeCompare(sinTildes(y), 'es'); }); }
  function opciones(prep) {
    var s = { meses: {}, vendedores: {}, zonas: {}, unidades: {}, clasifs: {} };
    prep.forEach(function(x) {
      s.meses[x.mes] = 1; s.vendedores[x.vendedor] = 1; s.zonas[x.zona] = 1; s.unidades[x.unidad] = 1; s.clasifs[x.clasif] = 1;
    });
    return {
      meses: Object.keys(s.meses).sort(),
      vendedores: ordenar(Object.keys(s.vendedores)), zonas: ordenar(Object.keys(s.zonas)),
      unidades: ordenar(Object.keys(s.unidades)), clasifs: ordenar(Object.keys(s.clasifs))
    };
  }

  function nuevo() {
    return { facturado: 0, devol: 0, nc: 0, otros: 0, neto: 0, docsFV: {}, docsDev: {}, docsNC: {}, clientes: {}, productos: {},
      unidades: 0, bonif: 0, litros: 0, litrosBonif: 0, lineas: 0, undFV: 0, valFV: 0, ultFecha: '', meses: {} };
  }
  function sumar(a, x) {
    a.lineas++;
    a.neto += x.valor;
    if (x.clase === 'fv') {
      a.facturado += x.valor;
      a.docsFV[x.doc] = 1; a.clientes[x.cliKey] = 1; a.productos[x.prodKey] = 1; a.meses[x.mes] = 1;
      if (x.fecha > a.ultFecha) a.ultFecha = x.fecha;
      if (!x.bonif) { a.undFV += x.cant; a.valFV += x.valor; }
    } else if (x.clase === 'dev') {
      a.devol -= x.valor; a.docsDev[x.doc] = 1;
    } else if (x.clase === 'nc') {
      a.nc -= x.valor; a.docsNC[x.doc] = 1;
    } else {
      a.otros += x.valor;
    }
    if (x.bonif) { a.bonif += x.cant; a.litrosBonif += x.litros; }
    else { a.unidades += x.cant; a.litros += x.litros; }
  }
  function r6(v) { return Math.round(v * 1e6) / 1e6; }   // evita 0,30000000000000004 en litros
  function cerrar(a, totalNeto) {
    var nF = Object.keys(a.docsFV).length, nCli = Object.keys(a.clientes).length;
    return {
      facturado: a.facturado, devol: a.devol, nc: a.nc, otros: a.otros, neto: a.neto,
      nFacturas: nF, nDev: Object.keys(a.docsDev).length, nNC: Object.keys(a.docsNC).length,
      clientes: nCli, productos: Object.keys(a.productos).length,
      unidades: r6(a.unidades), bonif: r6(a.bonif), litros: r6(a.litros), litrosBonif: r6(a.litrosBonif), lineas: a.lineas,
      ticket: nF ? a.facturado / nF : null,
      pctDevol: a.facturado > 0 ? (a.devol + a.nc) / a.facturado : null,
      pct: totalNeto ? a.neto / totalNeto : null,
      netoPorCliente: nCli ? a.neto / nCli : null,
      precioProm: a.undFV > 0 ? a.valFV / a.undFV : null,
      ultFecha: a.ultFecha, nMeses: Object.keys(a.meses).length
    };
  }

  function principal(mapa) {
    var mejor = '', mv = -Infinity;
    Object.keys(mapa).forEach(function(k) { if (mapa[k] > mv) { mv = mapa[k]; mejor = k; } });
    return mejor;
  }

  // Agrupa por x[campo]; extra(g, x) acumula datos propios del grupo en g.ext.
  function agrupar(lineas, campo, nombreCampo, extra) {
    var m = {}, lista = [];
    lineas.forEach(function(x) {
      var k = x[campo];
      var g = m[k];
      if (!g) { g = m[k] = { clave: k, nombre: x[nombreCampo || campo], acc: nuevo(), ext: {} }; lista.push(g); }
      sumar(g.acc, x);
      if (extra) extra(g, x);
    });
    return lista;
  }
  function porNetoDesc(a, b) { return b.neto - a.neto || sinTildes(a.nombre).localeCompare(sinTildes(b.nombre), 'es'); }

  // f = { desde:'YYYY-MM', hasta:'YYYY-MM', vendedor, zona, unidad, clasif } ('' = todos)
  function calcular(prep, f) {
    f = f || {};
    var lineas = prep.filter(function(x) {
      return (!f.desde || x.mes >= f.desde) && (!f.hasta || x.mes <= f.hasta) &&
        (!f.vendedor || x.vendedor === f.vendedor) && (!f.zona || x.zona === f.zona) &&
        (!f.unidad || x.unidad === f.unidad) && (!f.clasif || x.clasif === f.clasif);
    });
    var accT = nuevo();
    lineas.forEach(function(x) { sumar(accT, x); });
    var total = cerrar(accT, accT.neto);
    var T = accT.neto;

    // Meses del rango (con los vacíos)
    var meses = [];
    var mDesde = f.desde || (lineas.length ? lineas.reduce(function(a, x) { return x.mes < a ? x.mes : a; }, '9999-99') : '');
    var mHasta = f.hasta || (lineas.length ? lineas.reduce(function(a, x) { return x.mes > a ? x.mes : a; }, '') : '');
    if (mDesde && mHasta && mDesde <= mHasta) {
      var y = Number(mDesde.slice(0, 4)), mo = Number(mDesde.slice(5, 7));
      for (var guard = 0; guard < 240; guard++) {
        var k = y + '-' + String(mo).padStart(2, '0');
        if (k > mHasta) break;
        meses.push(k);
        mo++; if (mo > 12) { mo = 1; y++; }
      }
    }
    var gm = {};
    agrupar(lineas, 'mes').forEach(function(g) { gm[g.clave] = g; });
    var porMes = meses.map(function(m) { var c = cerrar(gm[m] ? gm[m].acc : nuevo(), T); c.mes = m; c.nombre = mesTxt(m); return c; });
    porMes.forEach(function(c, i) {
      var prev = i > 0 ? porMes[i - 1] : null;
      c.varPct = prev && prev.neto ? (c.neto - prev.neto) / Math.abs(prev.neto) : null;
    });

    function cerrarGrupos(grupos, post) {
      return grupos.map(function(g) {
        var c = cerrar(g.acc, T);
        c.clave = g.clave; c.nombre = g.nombre;
        if (post) post(c, g);
        return c;
      }).sort(porNetoDesc);
    }
    function porMesDe(g, x) { var pm = g.ext.pm || (g.ext.pm = {}); pm[x.mes] = (pm[x.mes] || 0) + x.valor; }

    var porVendedor = cerrarGrupos(agrupar(lineas, 'vendedor', null, porMesDe), function(c, g) { c.porMes = g.ext.pm || {}; });
    var porZona = cerrarGrupos(agrupar(lineas, 'zona'));
    var porUnidad = cerrarGrupos(agrupar(lineas, 'unidad'));
    var porClasif = cerrarGrupos(agrupar(lineas, 'clasif'));
    var porCliente = cerrarGrupos(agrupar(lineas, 'cliKey', 'cliente', function(g, x) {
      var v = g.ext.v || (g.ext.v = {}), z = g.ext.z || (g.ext.z = {});
      v[x.vendedor] = (v[x.vendedor] || 0) + Math.abs(x.valor);
      z[x.zona] = (z[x.zona] || 0) + Math.abs(x.valor);
    }), function(c, g) { c.vendedor = principal(g.ext.v || {}); c.zona = principal(g.ext.z || {}); });
    var porProducto = cerrarGrupos(agrupar(lineas, 'prodKey', 'producto', function(g, x) {
      var u = g.ext.u || (g.ext.u = {}), cl = g.ext.c || (g.ext.c = {});
      u[x.unidad] = (u[x.unidad] || 0) + 1;
      cl[x.clasif] = (cl[x.clasif] || 0) + 1;
    }), function(c, g) { c.unidad = principal(g.ext.u || {}); c.clasif = principal(g.ext.c || {}); });

    return {
      filtros: { desde: mDesde, hasta: mHasta, vendedor: f.vendedor || '', zona: f.zona || '', unidad: f.unidad || '', clasif: f.clasif || '' },
      meses: meses, lineas: lineas, total: total,
      porMes: porMes, porVendedor: porVendedor, porZona: porZona, porUnidad: porUnidad, porClasif: porClasif,
      porCliente: porCliente, porProducto: porProducto
    };
  }

  return {
    VALOR_UNIT_BONIF: VALOR_UNIT_BONIF, SIN_DATO: SIN_DATO, ALIAS_CLASIF: ALIAS_CLASIF,
    txt: txt, may: may, claveCol: claveCol, sinTildes: sinTildes, mesTxt: mesTxt, mesCorto: mesCorto, ultimoDia: ultimoDia,
    tipoDoc: tipoDoc, claseDoc: claseDoc, leerFecha: leerFecha, leerNum: leerNum, mapearColumnas: mapearColumnas,
    leerHoja: leerHoja, leerLibro: leerLibro, corteSugerido: corteSugerido, aplicarCorte: aplicarCorte,
    preparar: preparar, opciones: opciones, calcular: calcular
  };
})();

if (typeof module !== 'undefined' && module.exports) module.exports = VentasParcelar;

// ══════════════════════════════════════════════════════════════
// Pantalla
// ══════════════════════════════════════════════════════════════
var DVP_COLS = 'id,Fecha,Vendedor,Cliente,Zona,Unidad_Negocio,Clasificacion,Documento,Tipo_Documento,Producto,Cantidad,Presentacion,Litros,Valor';
var DVP_COLS_CARGAS = 'id,Anio,Vigente,Archivo,Hoja,Fecha_Desde,Fecha_Hasta,Corte_Hasta,Filas,Filas_Omitidas,Valor_Neto,Valor_Facturado,Total_Archivo,creado_por_nombre,creado_en';
// Colores de las unidades de negocio: orden fijo (paleta categórica validada); una unidad nueva toma el siguiente.
var DVP_COLORES = ['#257de0', '#f47230', '#00b894', '#f2a600', '#ee7fac', '#008a17', '#6a4ce2', '#ec4647'];
var DVP_UNIDADES_ORDEN = ['PARCELAR', 'CARVAL', 'OPORTUNIDAD', 'GERMISEMILLAS'];
var DVP_COLOR_BARRA = '#257de0';

var dVp = null;               // { cargas: [vigentes, año más reciente primero] } | null (sin cargar)
var dVpFilas = {};            // año → { filas, prep, opciones }
var dVpPromesa = null;
var dVpGen = 0;               // sube al invalidar: una carga vieja no pisa la caché
var dVpBuildTok = 0;          // el último repintado gana
var dVpUltimo = null;         // { res, carga, anio, opciones } — lo último mostrado (lo que exporta el botón)
var dVpVista = { anio: 0, desde: '', hasta: '', vendedor: '', zona: '', unidad: '', clasif: '',
  ordCli: 'neto', dirCli: -1, ordProd: 'neto', dirProd: -1 };
var dVpPrevia = null;         // lectura del Excel que se está por cargar
var dVpCargando = false;

// Ver: el administrador (hasModule devuelve true para admin) o el permiso «dashboard_ventas_parcelar».
function dVpPermiso() { return !!(typeof AUTH !== 'undefined' && AUTH.hasModule && AUTH.hasModule('dashboard_ventas_parcelar')); }
// Cargar el Excel: solo el administrador (la función de la base también lo exige).
function dVpPuedeCargar() { return !!(typeof AUTH !== 'undefined' && AUTH.isAdmin && AUTH.isAdmin()); }

function dVpAplicarPermiso() {
  var btn = document.getElementById('tab-parcelar');
  if (btn) btn.style.display = dVpPermiso() ? '' : 'none';
  var bc = document.getElementById('vp-btn-cargar');
  if (bc) bc.style.display = dVpPuedeCargar() ? '' : 'none';
}

function dVpInvalidar() { dVp = null; dVpFilas = {}; dVpPromesa = null; dVpGen++; }

function dVpErrTxt(r) {
  var e = (r && r.error) || 'Error desconocido';
  if ((r && (r.code === '42P01' || r.code === 'PGRST205')) || /does not exist|could not find the table/i.test(e)) return 'Falta aplicar la migración create_ventas_parcelar.sql en la base de datos';
  return e;
}

function dVpCargarCargas() {
  if (dVp) return Promise.resolve(dVp);
  if (dVpPromesa) return dVpPromesa;
  var gen = dVpGen;
  var p = apiGet('getVentasParcelarCargas', { columns: DVP_COLS_CARGAS }).then(function(r) {
    if (!r.ok) throw new Error(dVpErrTxt(r));
    var d = { cargas: (r.cargas || []).slice().sort(function(a, b) { return b.Anio - a.Anio; }) };
    if (gen === dVpGen) dVp = d;
    return d;
  });
  dVpPromesa = p;
  var limpiar = function() { if (dVpPromesa === p) dVpPromesa = null; };
  p.then(limpiar, limpiar);
  return p;
}

function dVpCargarAnio(anio) {
  if (dVpFilas[anio]) return Promise.resolve(dVpFilas[anio]);
  var gen = dVpGen;
  return apiGet('getVentasParcelar', { columns: DVP_COLS, anio: anio }).then(function(r) {
    if (!r.ok) throw new Error(dVpErrTxt(r));
    var prep = VentasParcelar.preparar(r.filas || []);
    var d = { filas: r.filas || [], prep: prep, opciones: VentasParcelar.opciones(prep) };
    if (gen === dVpGen) dVpFilas[anio] = d;
    return d;
  });
}

// ── Formatos ──
function dVpMoney(v) {
  if (v == null || !isFinite(v)) return '—';
  return (v < 0 ? '-$' : '$') + Math.round(Math.abs(v)).toLocaleString('es-CO');
}
function dVpNum(v, dec) {
  if (v == null || !isFinite(v)) return '—';
  return Number(v).toLocaleString('es-CO', { maximumFractionDigits: dec == null ? 2 : dec });
}
function dVpPct(v) {
  if (v == null || !isFinite(v)) return '—';
  return (v * 100).toLocaleString('es-CO', { minimumFractionDigits: 1, maximumFractionDigits: 1 }) + ' %';
}
function dVpFechaHora(v) {
  if (!v) return '';
  var d = new Date(v);
  return isNaN(d) ? String(v) : d.toLocaleString('es-CO', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' });
}
function dVpColorUnidad(nombre, todas) {
  var i = DVP_UNIDADES_ORDEN.indexOf(nombre);
  if (i < 0) {
    var extra = (todas || []).filter(function(u) { return DVP_UNIDADES_ORDEN.indexOf(u) < 0 && u !== VentasParcelar.SIN_DATO; });
    var j = extra.indexOf(nombre);
    i = j < 0 ? -1 : DVP_UNIDADES_ORDEN.length + j;
  }
  return i >= 0 && i < DVP_COLORES.length ? DVP_COLORES[i] : '#a0aec0';   // más de 8 o «Sin dato»: gris
}

// ── Construcción ──
async function buildVentasParcelarDash() {
  var tok = ++dVpBuildTok;
  var msgEl = document.getElementById('vp-msg');
  var contEl = document.getElementById('vp-contenido');
  if (!msgEl || !contEl) return;
  dVpAplicarPermiso();
  function mensaje(t) {
    msgEl.innerHTML = t;
    msgEl.style.display = '';
    contEl.style.display = 'none';
  }
  if (!dVp) mensaje('Cargando las ventas de PARCELAR…');
  var datos, cargas;
  try {
    cargas = (await dVpCargarCargas()).cargas;
    if (tok !== dVpBuildTok) return;
    if (!cargas.length) {
      dVpUltimo = null;
      document.getElementById('vp-chip').innerHTML = '';
      document.getElementById('vp-filtros').innerHTML = '';
      mensaje('Aún no hay ventas de PARCELAR cargadas.' + (dVpPuedeCargar()
        ? ' Usa <b>«📤 Cargar Excel»</b> con el informe de ventas que exporta contabilidad.'
        : ' Pídele al administrador que cargue el informe de ventas.'));
      return;
    }
    if (!dVpVista.anio || !cargas.some(function(c) { return c.Anio === dVpVista.anio; })) {
      dVpVista.anio = cargas[0].Anio;
      dVpVista.desde = ''; dVpVista.hasta = '';
    }
    if (!dVpFilas[dVpVista.anio]) mensaje('Cargando las ventas de ' + dVpVista.anio + '…');
    datos = await dVpCargarAnio(dVpVista.anio);
  } catch (e) {
    if (tok !== dVpBuildTok) return;
    dVpUltimo = null;
    mensaje('⚠️ No se pudieron cargar las ventas de PARCELAR: ' + escHtml(e.message));
    return;
  }
  if (tok !== dVpBuildTok || dActiveTab !== 'parcelar') return;
  msgEl.style.display = 'none';
  contEl.style.display = '';
  dVpCalcularYPintar();
}

function dVpCalcularYPintar() {
  var datos = dVpFilas[dVpVista.anio];
  if (!datos || !dVp) return;
  var carga = dVp.cargas.filter(function(c) { return c.Anio === dVpVista.anio; })[0] || null;
  var op = datos.opciones;
  // Un filtro que ya no existe en los datos (otra carga, otro año) se suelta.
  if (dVpVista.desde && op.meses.indexOf(dVpVista.desde) < 0) dVpVista.desde = '';
  if (dVpVista.hasta && op.meses.indexOf(dVpVista.hasta) < 0) dVpVista.hasta = '';
  if (dVpVista.desde && dVpVista.hasta && dVpVista.desde > dVpVista.hasta) dVpVista.hasta = dVpVista.desde;
  [['vendedor', 'vendedores'], ['zona', 'zonas'], ['unidad', 'unidades'], ['clasif', 'clasifs']].forEach(function(p) {
    if (dVpVista[p[0]] && op[p[1]].indexOf(dVpVista[p[0]]) < 0) dVpVista[p[0]] = '';
  });
  var res = VentasParcelar.calcular(datos.prep, {
    desde: dVpVista.desde || op.meses[0] || '', hasta: dVpVista.hasta || op.meses[op.meses.length - 1] || '',
    vendedor: dVpVista.vendedor, zona: dVpVista.zona, unidad: dVpVista.unidad, clasif: dVpVista.clasif
  });
  dVpUltimo = { res: res, carga: carga, anio: dVpVista.anio, opciones: op };
  dVpPintarChip();
  dVpPintarFiltros();
  dVpPintarKpis();
  dVpPintarMes();
  dVpPintarDim('vendedor');
  dVpPintarDim('zona');
  dVpPintarDim('unidad');
  dVpPintarDim('clasif');
  dVpPintarVendMes();
  dVpPintarClientes();
  dVpPintarProductos();
  dVpPintarNota();
}

function dVpRangoTxt(f) {
  if (!f.desde) return 'Sin datos';
  if (f.desde === f.hasta) return VentasParcelar.mesTxt(f.desde);
  var a = VentasParcelar.mesTxt(f.desde).split(' '), b = VentasParcelar.mesTxt(f.hasta).split(' ');
  return a[1] === b[1] ? a[0] + ' – ' + b[0] + ' ' + b[1] : a.join(' ') + ' – ' + b.join(' ');
}

function dVpPintarChip() {
  var u = dVpUltimo, el = document.getElementById('vp-chip');
  if (!el || !u) return;
  var f = u.res.filtros, c = u.carga;
  var filtros = [];
  if (f.vendedor) filtros.push('vendedor ' + f.vendedor);
  if (f.zona) filtros.push('zona ' + f.zona);
  if (f.unidad) filtros.push('unidad ' + f.unidad);
  if (f.clasif) filtros.push(f.clasif);
  var h = '<span class="dash-range-chip">📅 ' + escHtml(dVpRangoTxt(f)) + ' · <span class="emp">PARCELAR</span> · por fecha del documento' +
    (filtros.length ? ' · ' + escHtml(filtros.join(' · ')) : '') + '</span>';
  if (c) {
    h += '<div class="vp-carga">Datos cargados ' + (c.creado_en ? 'el ' + escHtml(dVpFechaHora(c.creado_en)) : '') +
      (c.creado_por_nombre ? ' por ' + escHtml(c.creado_por_nombre) : '') +
      (c.Archivo ? ' · archivo «' + escHtml(c.Archivo) + '»' : '') +
      ' · ' + dVpNum(c.Filas, 0) + ' líneas' +
      (c.Fecha_Desde ? ' del ' + escHtml(fmtDate(c.Fecha_Desde)) + ' al ' + escHtml(fmtDate(c.Fecha_Hasta)) : '') +
      (c.Filas_Omitidas ? ' · ' + dVpNum(c.Filas_Omitidas, 0) + ' línea(s) posteriores al ' + escHtml(fmtDate(c.Corte_Hasta)) + ' no se cargaron' : '') +
      '</div>';
  }
  el.innerHTML = h;
}

function dVpOpts(lista, sel, todos, fmt) {
  return '<option value="">' + escHtml(todos) + '</option>' + lista.map(function(v) {
    return '<option value="' + escHtml(v) + '"' + (v === sel ? ' selected' : '') + '>' + escHtml(fmt ? fmt(v) : v) + '</option>';
  }).join('');
}

function dVpPintarFiltros() {
  var u = dVpUltimo, el = document.getElementById('vp-filtros');
  if (!el || !u || !dVp) return;
  var op = u.opciones, v = dVpVista;
  var anios = dVp.cargas.map(function(c) { return c.Anio; });
  var mesOpt = function(sel, ph) {
    return '<option value="">' + ph + '</option>' + op.meses.map(function(m) {
      return '<option value="' + m + '"' + (m === sel ? ' selected' : '') + '>' + escHtml(VentasParcelar.mesTxt(m)) + '</option>';
    }).join('');
  };
  var hayFiltro = v.desde || v.hasta || v.vendedor || v.zona || v.unidad || v.clasif;
  el.innerHTML =
    (anios.length > 1
      ? '<div class="fg"><label>Año</label><select onchange="dVpCambiarAnio(this.value)">' +
        anios.map(function(a) { return '<option value="' + a + '"' + (a === v.anio ? ' selected' : '') + '>' + a + '</option>'; }).join('') + '</select></div>'
      : '') +
    '<div class="fg"><label>Desde</label><select onchange="dVpFiltro(\'desde\', this.value)">' + mesOpt(v.desde, 'Primer mes') + '</select></div>' +
    '<div class="fg"><label>Hasta</label><select onchange="dVpFiltro(\'hasta\', this.value)">' + mesOpt(v.hasta, 'Último mes') + '</select></div>' +
    '<div class="fg"><label>Vendedor</label><select onchange="dVpFiltro(\'vendedor\', this.value)">' + dVpOpts(op.vendedores, v.vendedor, 'Todos') + '</select></div>' +
    '<div class="fg"><label>Zona</label><select onchange="dVpFiltro(\'zona\', this.value)">' + dVpOpts(op.zonas, v.zona, 'Todas') + '</select></div>' +
    '<div class="fg"><label>Unidad de negocio</label><select onchange="dVpFiltro(\'unidad\', this.value)">' + dVpOpts(op.unidades, v.unidad, 'Todas') + '</select></div>' +
    '<div class="fg"><label>Clasificación</label><select onchange="dVpFiltro(\'clasif\', this.value)">' + dVpOpts(op.clasifs, v.clasif, 'Todas') + '</select></div>' +
    '<button type="button" class="vp-limpiar" onclick="dVpLimpiar()"' + (hayFiltro ? '' : ' disabled') + '>✕ Limpiar</button>';
}

function dVpFiltro(campo, valor) {
  dVpVista[campo] = valor || '';
  if (campo === 'desde' && dVpVista.desde && dVpVista.hasta && dVpVista.desde > dVpVista.hasta) dVpVista.hasta = dVpVista.desde;
  if (campo === 'hasta' && dVpVista.desde && dVpVista.hasta && dVpVista.hasta < dVpVista.desde) dVpVista.desde = dVpVista.hasta;
  dVpCalcularYPintar();
}
function dVpLimpiar() {
  ['desde', 'hasta', 'vendedor', 'zona', 'unidad', 'clasif'].forEach(function(k) { dVpVista[k] = ''; });
  dVpCalcularYPintar();
}
function dVpCambiarAnio(a) {
  dVpVista.anio = Number(a) || 0;
  ['desde', 'hasta', 'vendedor', 'zona', 'unidad', 'clasif'].forEach(function(k) { dVpVista[k] = ''; });
  buildVentasParcelarDash();
}
// Clic en una fila de vendedor / zona / unidad / clasificación: filtra por ella (otro clic la suelta).
function dVpFiltrarPor(campo, valor) {
  dVpVista[campo] = dVpVista[campo] === valor ? '' : valor;
  dVpCalcularYPintar();
}

function dVpPintarKpis() {
  var el = document.getElementById('vp-kpis');
  if (!el || !dVpUltimo) return;
  var t = dVpUltimo.res.total;
  var devNc = t.devol + t.nc;
  el.innerHTML =
    kpiCard('', dMoneyM(t.neto), 'Venta neta', dVpMoney(t.neto) + ' · facturas − devoluciones − notas crédito') +
    kpiCard('green', dMoneyM(t.facturado), 'Facturado', dVpNum(t.nFacturas, 0) + ' factura(s) · ticket promedio ' + (t.ticket == null ? '—' : dMoneyM(t.ticket))) +
    kpiCard('red', dMoneyM(devNc), 'Devoluciones y notas crédito',
      'Devoluciones ' + dMoneyM(t.devol) + ' (' + t.nDev + ') · notas crédito ' + dMoneyM(t.nc) + ' (' + t.nNC + ')' +
      (t.pctDevol == null ? '' : ' · ' + dVpPct(t.pctDevol) + ' de lo facturado')) +
    kpiCard('purple', dVpNum(t.clientes, 0), 'Clientes con compra', 'venta neta promedio por cliente ' + (t.netoPorCliente == null ? '—' : dMoneyM(t.netoPorCliente))) +
    kpiCard('teal', dVpNum(t.unidades, 0), 'Unidades vendidas (netas)', '+ ' + dVpNum(t.bonif, 0) + ' bonificadas · ' + dVpNum(t.productos, 0) + ' producto(s)') +
    kpiCard('orange', dVpNum(t.litros, 0), 'Litros vendidos (netos)', '+ ' + dVpNum(t.litrosBonif, 0) + ' L bonificados · solo productos con presentación en litros');
}

function dVpPintarMes() {
  var u = dVpUltimo;
  if (!u) return;
  var pm = u.res.porMes, t = u.res.total;
  var sub = document.getElementById('vp-mes-sub');
  if (sub) sub.textContent = pm.length + ' mes(es) · barras = venta neta · línea = facturado';
  if (typeof dMixedChart === 'function') {
    dMixedChart('cv-vp-mes', pm.map(function(m) { return VentasParcelar.mesCorto(m.mes) + ' ' + m.mes.slice(2, 4); }), [
      { label: 'Venta neta', data: pm.map(function(m) { return Math.round(m.neto); }), color: DVP_COLORES[0], tipo: 'bar' },
      { label: 'Facturado', data: pm.map(function(m) { return Math.round(m.facturado); }), color: DVP_COLORES[1], tipo: 'line', fill: false }
    ], { yMoney: true });
  }
  var cols = [
    { t: 'Mes', f: function(r) { return escHtml(r.nombre); }, p: function() { return 'TOTAL'; } },
    { t: 'Facturas', cls: 'num', f: function(r) { return dVpNum(r.nFacturas, 0); }, p: function(x) { return dVpNum(x.nFacturas, 0); } },
    { t: 'Clientes', cls: 'num', f: function(r) { return dVpNum(r.clientes, 0); }, p: function(x) { return dVpNum(x.clientes, 0); } },
    { t: 'Facturado', cls: 'num', f: function(r) { return dVpMoney(r.facturado); }, p: function(x) { return dVpMoney(x.facturado); } },
    { t: 'Devoluciones', cls: 'num', f: function(r) { return r.devol ? dVpMoney(-r.devol) : '—'; }, p: function(x) { return dVpMoney(-x.devol); } },
    { t: 'Notas crédito', cls: 'num', f: function(r) { return r.nc ? dVpMoney(-r.nc) : '—'; }, p: function(x) { return dVpMoney(-x.nc); } },
    { t: 'Venta neta', cls: 'num', f: function(r) { return '<b>' + dVpMoney(r.neto) + '</b>'; }, p: function(x) { return dVpMoney(x.neto); } },
    { t: 'Vs. mes anterior', cls: 'num', f: function(r) {
      if (r.varPct == null) return '—';
      return '<span class="' + (r.varPct < 0 ? 'vp-baja' : 'vp-sube') + '">' + (r.varPct < 0 ? '▼ ' : '▲ ') + dVpPct(Math.abs(r.varPct)) + '</span>';
    } },
    { t: 'Unidades', cls: 'num', f: function(r) { return dVpNum(r.unidades, 0); }, p: function(x) { return dVpNum(x.unidades, 0); } },
    { t: 'Litros', cls: 'num', f: function(r) { return dVpNum(r.litros, 0); }, p: function(x) { return dVpNum(x.litros, 0); } }
  ];
  document.getElementById('vp-mes-tabla').innerHTML = dVpTabla(cols, pm, t);
}

// cols: [{ t, cls, f(fila) → html, p(total) → html, k (clave de orden) }]
function dVpTabla(cols, filas, pie, opts) {
  opts = opts || {};
  var thead = '<thead><tr>' + cols.map(function(c) {
    var cls = (c.cls || '') + (c.k && opts.orden ? ' vp-th' : '');
    var flecha = c.k && opts.orden && opts.orden.k === c.k ? (opts.orden.dir < 0 ? ' ▼' : ' ▲') : '';
    var on = c.k && opts.onSort ? ' onclick="' + opts.onSort + '(\'' + c.k + '\')" title="Ordenar"' : '';
    return '<th class="' + cls + '"' + on + '>' + c.t + flecha + '</th>';
  }).join('') + '</tr></thead>';
  if (!filas.length) {
    return '<table class="mini-table vp-table">' + thead + '<tbody><tr><td colspan="' + cols.length + '" class="vp-vacio">Sin datos con estos filtros</td></tr></tbody></table>';
  }
  var cuerpo = filas.map(function(r) {
    var attrs = opts.filaAttrs ? opts.filaAttrs(r) : '';
    return '<tr' + attrs + '>' + cols.map(function(c) { return '<td class="' + (c.cls || '') + '">' + c.f(r) + '</td>'; }).join('') + '</tr>';
  }).join('');
  var pieH = pie ? '<tr class="vp-total">' + cols.map(function(c) { return '<td class="' + (c.cls || '') + '">' + (c.p ? c.p(pie) : '') + '</td>'; }).join('') + '</tr>' : '';
  return '<table class="mini-table vp-table">' + thead + '<tbody>' + cuerpo + pieH + '</tbody></table>';
}

var DVP_DIMS = {
  vendedor: { lista: 'porVendedor', id: 'vp-vend', titulo: 'Vendedor' },
  zona: { lista: 'porZona', id: 'vp-zona', titulo: 'Zona' },
  unidad: { lista: 'porUnidad', id: 'vp-unidad', titulo: 'Unidad de negocio' },
  clasif: { lista: 'porClasif', id: 'vp-clasif', titulo: 'Clasificación' }
};

function dVpPintarDim(campo) {
  var u = dVpUltimo, D = DVP_DIMS[campo];
  var el = document.getElementById(D.id);
  if (!el || !u) return;
  var filas = u.res[D.lista], t = u.res.total;
  var mx = Math.max.apply(null, filas.map(function(r) { return Math.max(0, r.neto); }).concat([1]));
  var sub = document.getElementById(D.id + '-sub');
  if (sub) sub.textContent = filas.length + ' · clic en una fila para filtrar';
  var esUnidad = campo === 'unidad';
  var todasUnidades = u.opciones.unidades;
  var cols = [
    { t: D.titulo, f: function(r) {
      var punto = esUnidad ? '<span class="vp-dot" style="background:' + dVpColorUnidad(r.nombre, todasUnidades) + '"></span>' : '';
      return punto + '<span class="vp-nombre" title="' + escHtml(r.nombre) + '">' + escHtml(r.nombre) + '</span>';
    }, p: function() { return 'TOTAL'; } },
    { t: 'Venta neta', cls: 'num vp-col-neto', f: function(r) {
      var w = Math.max(0, r.neto) / mx * 100;
      return '<b>' + dVpMoney(r.neto) + '</b><div class="vp-bar"><span style="width:' + w.toFixed(1) + '%;background:' +
        (esUnidad ? dVpColorUnidad(r.nombre, todasUnidades) : DVP_COLOR_BARRA) + '"></span></div>';
    }, p: function(x) { return dVpMoney(x.neto); } },
    { t: '%', cls: 'num', f: function(r) { return dVpPct(r.pct); }, p: function() { return '100,0 %'; } },
    { t: 'Clientes', cls: 'num', f: function(r) { return dVpNum(r.clientes, 0); }, p: function(x) { return dVpNum(x.clientes, 0); } },
    { t: 'Facturas', cls: 'num', f: function(r) { return dVpNum(r.nFacturas, 0); }, p: function(x) { return dVpNum(x.nFacturas, 0); } },
    { t: 'Devol. + NC', cls: 'num', f: function(r) {
      var d = r.devol + r.nc;
      return d ? dVpMoney(-d) + (r.pctDevol == null ? '' : '<div class="vp-sub" title="Devoluciones y notas crédito sobre lo facturado">' + dVpPct(r.pctDevol) + ' de lo fact.</div>') : '—';
    }, p: function(x) { return dVpMoney(-(x.devol + x.nc)); } }
  ];
  var activo = dVpVista[campo];
  var html = '';
  if (esUnidad && filas.length) {
    var pos = filas.filter(function(r) { return r.neto > 0; });
    var suma = pos.reduce(function(a, r) { return a + r.neto; }, 0) || 1;
    html += '<div class="vp-seg"><div class="seg-bar">' + pos.map(function(r) {
      var w = r.neto / suma * 100;
      return '<div class="seg" title="' + escHtml(r.nombre + ': ' + dVpMoney(r.neto) + ' (' + dVpPct(r.pct) + ')') + '" style="width:' + w.toFixed(2) +
        '%;background:' + dVpColorUnidad(r.nombre, todasUnidades) + '">' + (w >= 9 ? Math.round(w) + '%' : '') + '</div>';
    }).join('') + '</div></div>';
  }
  html += dVpTabla(cols, filas, filas.length > 1 ? t : null, {
    filaAttrs: function(r) {
      return ' class="vp-fila-filtro' + (activo === r.clave ? ' activa' : '') + '" data-campo="' + campo + '" data-valor="' + escHtml(r.clave) + '" onclick="dVpFiltrarPor(this.dataset.campo, this.dataset.valor)" title="' +
        (activo === r.clave ? 'Quitar el filtro' : 'Ver solo ' + escHtml(r.nombre)) + '"';
    }
  });
  el.innerHTML = html;
}

function dVpPintarVendMes() {
  var u = dVpUltimo, el = document.getElementById('vp-vendmes');
  if (!el || !u) return;
  var meses = u.res.meses, vs = u.res.porVendedor, t = u.res.total;
  if (!vs.length) { el.innerHTML = '<div class="vp-vacio">Sin datos con estos filtros</div>'; return; }
  var totMes = {};
  u.res.porMes.forEach(function(m) { totMes[m.mes] = m.neto; });
  var celda = function(v) { return v ? '<span title="' + dVpMoney(v) + '">' + dMoneyM(v) + '</span>' : '<span class="vp-cero">—</span>'; };
  var h = '<table class="mini-table vp-table vp-matriz"><thead><tr><th>Vendedor</th>' +
    meses.map(function(m) { return '<th class="num">' + VentasParcelar.mesCorto(m) + '</th>'; }).join('') + '<th class="num">Total</th></tr></thead><tbody>';
  vs.forEach(function(v) {
    h += '<tr><td><span class="vp-nombre" title="' + escHtml(v.nombre) + '">' + escHtml(v.nombre) + '</span></td>' +
      meses.map(function(m) { return '<td class="num">' + celda(v.porMes[m] || 0) + '</td>'; }).join('') +
      '<td class="num"><b>' + celda(v.neto) + '</b></td></tr>';
  });
  h += '<tr class="vp-total"><td>TOTAL</td>' + meses.map(function(m) { return '<td class="num">' + celda(totMes[m] || 0) + '</td>'; }).join('') +
    '<td class="num">' + celda(t.neto) + '</td></tr></tbody></table>';
  el.innerHTML = h;
}

function dVpOrdenarLista(lista, k, dir) {
  return lista.slice().sort(function(a, b) {
    var x = a[k], y = b[k];
    if (typeof x === 'string' || typeof y === 'string') return dir * VentasParcelar.sinTildes(String(x || '')).localeCompare(VentasParcelar.sinTildes(String(y || '')), 'es');
    x = x == null ? -Infinity : x; y = y == null ? -Infinity : y;
    return dir * (x - y);
  });
}
function dVpBuscar(lista, q, campos) {
  var w = VentasParcelar.sinTildes(String(q || '')).toLowerCase().split(/\s+/).filter(Boolean);
  if (!w.length) return lista;
  return lista.filter(function(r) {
    var s = VentasParcelar.sinTildes(campos.map(function(c) { return r[c] || ''; }).join(' ')).toLowerCase();
    return w.every(function(p) { return s.indexOf(p) >= 0; });
  });
}

function dVpOrdenCli(k) {
  if (dVpVista.ordCli === k) dVpVista.dirCli = -dVpVista.dirCli;
  else { dVpVista.ordCli = k; dVpVista.dirCli = (k === 'nombre' || k === 'vendedor' || k === 'zona') ? 1 : -1; }
  dVpPintarClientes();
}
function dVpOrdenProd(k) {
  if (dVpVista.ordProd === k) dVpVista.dirProd = -dVpVista.dirProd;
  else { dVpVista.ordProd = k; dVpVista.dirProd = (k === 'nombre' || k === 'unidad' || k === 'clasif') ? 1 : -1; }
  dVpPintarProductos();
}

function dVpPintarClientes() {
  var u = dVpUltimo, el = document.getElementById('vp-cli');
  if (!el || !u) return;
  var q = (document.getElementById('vp-cli-q') || {}).value || '';
  var lista = dVpOrdenarLista(dVpBuscar(u.res.porCliente, q, ['nombre', 'vendedor', 'zona']), dVpVista.ordCli, dVpVista.dirCli);
  var sub = document.getElementById('vp-cli-sub');
  if (sub) sub.textContent = (q ? lista.length + ' de ' : '') + u.res.porCliente.length + ' cliente(s)';
  var cols = [
    { t: 'Cliente', k: 'nombre', f: function(r) { return '<span class="vp-nombre vp-ancho" title="' + escHtml(r.nombre) + '">' + escHtml(r.nombre) + '</span>'; } },
    { t: 'Vendedor', k: 'vendedor', f: function(r) { return '<span class="vp-nombre" title="' + escHtml(r.vendedor) + '">' + escHtml(r.vendedor) + '</span>'; } },
    { t: 'Zona', k: 'zona', f: function(r) { return escHtml(r.zona); } },
    { t: 'Facturas', k: 'nFacturas', cls: 'num', f: function(r) { return dVpNum(r.nFacturas, 0); } },
    { t: 'Facturado', k: 'facturado', cls: 'num', f: function(r) { return dVpMoney(r.facturado); } },
    { t: 'Devol. + NC', k: 'pctDevol', cls: 'num', f: function(r) { var d = r.devol + r.nc; return d ? dVpMoney(-d) : '—'; } },
    { t: 'Venta neta', k: 'neto', cls: 'num', f: function(r) { return '<b>' + dVpMoney(r.neto) + '</b>'; } },
    { t: '%', k: 'pct', cls: 'num', f: function(r) { return dVpPct(r.pct); } },
    { t: 'Última compra', k: 'ultFecha', cls: 'num', f: function(r) { return r.ultFecha ? escHtml(fmtDate(r.ultFecha)) : '—'; } },
    { t: 'Meses con compra', k: 'nMeses', cls: 'num', f: function(r) { return dVpNum(r.nMeses, 0); } }
  ];
  el.innerHTML = dVpTabla(cols, lista, null, { orden: { k: dVpVista.ordCli, dir: dVpVista.dirCli }, onSort: 'dVpOrdenCli' });
}

function dVpPintarProductos() {
  var u = dVpUltimo, el = document.getElementById('vp-prod');
  if (!el || !u) return;
  var q = (document.getElementById('vp-prod-q') || {}).value || '';
  var lista = dVpOrdenarLista(dVpBuscar(u.res.porProducto, q, ['nombre', 'unidad', 'clasif']), dVpVista.ordProd, dVpVista.dirProd);
  var sub = document.getElementById('vp-prod-sub');
  if (sub) sub.textContent = (q ? lista.length + ' de ' : '') + u.res.porProducto.length + ' producto(s)';
  var cols = [
    { t: 'Producto', k: 'nombre', f: function(r) { return '<span class="vp-nombre vp-ancho" title="' + escHtml(r.nombre) + '">' + escHtml(r.nombre) + '</span>'; } },
    { t: 'Unidad', k: 'unidad', f: function(r) { return escHtml(r.unidad); } },
    { t: 'Clasificación', k: 'clasif', f: function(r) { return escHtml(r.clasif); } },
    { t: 'Und. vendidas', k: 'unidades', cls: 'num', f: function(r) { return dVpNum(r.unidades, 0); } },
    { t: 'Und. bonificadas', k: 'bonif', cls: 'num', f: function(r) { return r.bonif ? dVpNum(r.bonif, 0) : '—'; } },
    { t: 'Litros', k: 'litros', cls: 'num', f: function(r) { return r.litros ? dVpNum(r.litros, 2) : '—'; } },
    { t: 'Venta neta', k: 'neto', cls: 'num', f: function(r) { return '<b>' + dVpMoney(r.neto) + '</b>'; } },
    { t: '%', k: 'pct', cls: 'num', f: function(r) { return dVpPct(r.pct); } },
    { t: 'Precio prom.', k: 'precioProm', cls: 'num', f: function(r) { return r.precioProm == null ? '—' : dVpMoney(r.precioProm); } },
    { t: 'Clientes', k: 'clientes', cls: 'num', f: function(r) { return dVpNum(r.clientes, 0); } }
  ];
  el.innerHTML = dVpTabla(cols, lista, null, { orden: { k: dVpVista.ordProd, dir: dVpVista.dirProd }, onSort: 'dVpOrdenProd' });
}

function dVpPintarNota() {
  var el = document.getElementById('vp-nota');
  if (!el || !dVpUltimo) return;
  var t = dVpUltimo.res.total;
  el.innerHTML =
    '<p><b>Cómo se calcula.</b> Fuente: el informe de ventas que exporta contabilidad, cargado por el administrador (cada carga reemplaza el año completo). ' +
    'Se toma cada línea del informe; las filas «Total …» (subtotales por cliente y vendedor) se omiten.</p>' +
    '<p><b>Venta neta</b> = facturas (FV) − devoluciones (DMC) − notas crédito (NCCL): la suma de la columna ITotal, igual al «Total general» del Excel. ' +
    'Los porcentajes de participación son sobre la venta neta del período filtrado.</p>' +
    '<p><b>Bonificadas</b>: líneas con valor unitario menor a $' + VentasParcelar.VALOR_UNIT_BONIF + ' (el sistema las factura a $1 o $0). Sus unidades y litros van aparte de lo vendido; su valor casi nulo sí está en la venta neta. ' +
    '<b>Unidades y litros</b> son netos de devoluciones; los litros salen de la columna LITROS (presentación × cantidad), vacía en lo que no se vende por litro.</p>' +
    '<p><b>Clientes con compra</b>: con al menos una factura en el período. <b>Ticket promedio</b> = facturado ÷ número de facturas. <b>Precio prom.</b> = valor facturado ÷ unidades facturadas, sin bonificadas.' +
    (t.otros ? ' Otros documentos (ni FV, ni DMC, ni NC): ' + dVpMoney(t.otros) + ', incluidos en la venta neta.' : '') + '</p>' +
    '<p>«Fertilización foliar» se unió con «Fertilizante foliar» (son la misma clasificación escrita de dos formas en el informe).</p>';
}

// ── Exportar ──
function dVpExportar() {
  if (typeof XLSX === 'undefined') { showToast('La librería de Excel aún no carga; intenta de nuevo en unos segundos', '#e74c3c'); return; }
  if (!dVpUltimo || !dVpUltimo.res.lineas.length) { showToast('No hay datos para exportar', '#e74c3c'); return; }
  var u = dVpUltimo, R = u.res, t = R.total, f = R.filtros;
  function p4(v) { return v == null ? '' : Math.round(v * 10000) / 10000; }
  function r0(v) { return v == null ? '' : Math.round(v); }
  function r2(v) { return v == null ? '' : Math.round(v * 100) / 100; }
  function fila(nombreCol, r) {
    var o = {};
    o[nombreCol] = r.nombre;
    o['Venta neta'] = r0(r.neto); o['% de la venta neta'] = p4(r.pct);
    o['Facturado'] = r0(r.facturado); o['Devoluciones'] = r0(-r.devol); o['Notas crédito'] = r0(-r.nc);
    o['Facturas'] = r.nFacturas; o['Clientes'] = r.clientes;
    o['Unidades vendidas'] = r2(r.unidades); o['Unidades bonificadas'] = r2(r.bonif); o['Litros vendidos'] = r2(r.litros);
    return o;
  }
  function conTotal(nombreCol, lista) {
    var a = lista.map(function(r) { return fila(nombreCol, r); });
    var tt = fila(nombreCol, Object.assign({}, t, { nombre: 'TOTAL', pct: 1 }));
    a.push(tt);
    return a;
  }
  var resumen = [
    ['Indicadores de ventas · PARCELAR'],
    ['Período (fecha del documento)', dVpRangoTxt(f)],
    ['Vendedor', f.vendedor || 'Todos'], ['Zona', f.zona || 'Todas'], ['Unidad de negocio', f.unidad || 'Todas'], ['Clasificación', f.clasif || 'Todas'],
    ['Datos cargados', u.carga ? (dVpFechaHora(u.carga.creado_en) + (u.carga.creado_por_nombre ? ' por ' + u.carga.creado_por_nombre : '') + (u.carga.Archivo ? ' · ' + u.carga.Archivo : '')) : ''],
    ['Generado', new Date().toLocaleString('es-CO')],
    [],
    ['Venta neta', r0(t.neto)], ['Facturado', r0(t.facturado)], ['Devoluciones', r0(-t.devol)], ['Notas crédito', r0(-t.nc)],
    ['Devoluciones + NC / facturado', p4(t.pctDevol)], ['Facturas', t.nFacturas], ['Ticket promedio', r0(t.ticket)],
    ['Clientes con compra', t.clientes], ['Venta neta por cliente', r0(t.netoPorCliente)],
    ['Unidades vendidas (netas)', r2(t.unidades)], ['Unidades bonificadas', r2(t.bonif)], ['Litros vendidos (netos)', r2(t.litros)], ['Litros bonificados', r2(t.litrosBonif)],
    [],
    ['Venta neta = facturas (FV) − devoluciones (DMC) − notas crédito (NCCL) = suma de ITotal del informe. Bonificada = valor unitario menor a $' + VentasParcelar.VALOR_UNIT_BONIF + '; sus unidades y litros van aparte.']
  ];
  var wsR = XLSX.utils.aoa_to_sheet(resumen);
  wsR['!cols'] = [{ wch: 34 }, { wch: 60 }];
  var porMes = R.porMes.map(function(m) {
    return { 'Mes': m.nombre, 'Facturas': m.nFacturas, 'Clientes': m.clientes, 'Facturado': r0(m.facturado), 'Devoluciones': r0(-m.devol),
      'Notas crédito': r0(-m.nc), 'Venta neta': r0(m.neto), 'Variación vs. mes anterior': p4(m.varPct),
      'Unidades vendidas': r2(m.unidades), 'Unidades bonificadas': r2(m.bonif), 'Litros vendidos': r2(m.litros) };
  });
  porMes.push({ 'Mes': 'TOTAL', 'Facturas': t.nFacturas, 'Clientes': t.clientes, 'Facturado': r0(t.facturado), 'Devoluciones': r0(-t.devol),
    'Notas crédito': r0(-t.nc), 'Venta neta': r0(t.neto), 'Unidades vendidas': r2(t.unidades), 'Unidades bonificadas': r2(t.bonif), 'Litros vendidos': r2(t.litros) });
  var vendMes = R.porVendedor.map(function(v) {
    var o = { 'Vendedor': v.nombre };
    R.meses.forEach(function(m) { o[VentasParcelar.mesTxt(m)] = r0(v.porMes[m] || 0); });
    o['Total'] = r0(v.neto);
    return o;
  });
  var totV = { 'Vendedor': 'TOTAL' };
  R.porMes.forEach(function(m) { totV[VentasParcelar.mesTxt(m.mes)] = r0(m.neto); });
  totV['Total'] = r0(t.neto);
  vendMes.push(totV);
  var clientes = R.porCliente.map(function(r) {
    return { 'Cliente': r.nombre, 'Vendedor': r.vendedor, 'Zona': r.zona, 'Facturas': r.nFacturas, 'Facturado': r0(r.facturado),
      'Devoluciones': r0(-r.devol), 'Notas crédito': r0(-r.nc), 'Venta neta': r0(r.neto), '% de la venta neta': p4(r.pct),
      'Última compra': r.ultFecha, 'Meses con compra': r.nMeses, 'Unidades vendidas': r2(r.unidades), 'Litros vendidos': r2(r.litros) };
  });
  var productos = R.porProducto.map(function(r) {
    return { 'Producto': r.nombre, 'Unidad de negocio': r.unidad, 'Clasificación': r.clasif, 'Unidades vendidas': r2(r.unidades),
      'Unidades bonificadas': r2(r.bonif), 'Litros vendidos': r2(r.litros), 'Facturado': r0(r.facturado), 'Devoluciones': r0(-r.devol),
      'Notas crédito': r0(-r.nc), 'Venta neta': r0(r.neto), '% de la venta neta': p4(r.pct), 'Precio promedio': r0(r.precioProm), 'Clientes': r.clientes };
  });
  var detalle = R.lineas.map(function(x) {
    return { 'Fecha': x.fecha, 'Documento': x.doc, 'Tipo': x.tipo, 'Vendedor': x.vendedor, 'Cliente': x.cliente, 'Zona': x.zona,
      'Unidad de negocio': x.unidad, 'Clasificación': x.clasif, 'Producto': x.producto, 'Cantidad': x.cant, 'Litros': x.litros || '',
      'Valor': x.valor, 'Bonificada': x.bonif ? 'Sí' : '' };
  });
  var wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, wsR, 'Resumen');
  XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(porMes), 'Por mes');
  XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(conTotal('Vendedor', R.porVendedor)), 'Por vendedor');
  XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(vendMes), 'Vendedor por mes');
  XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(conTotal('Zona', R.porZona)), 'Por zona');
  XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(conTotal('Unidad de negocio', R.porUnidad)), 'Por unidad de negocio');
  XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(conTotal('Clasificación', R.porClasif)), 'Por clasificación');
  XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(clientes), 'Clientes');
  XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(productos), 'Productos');
  XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(detalle), 'Detalle');
  XLSX.writeFile(wb, 'indicadores_PARCELAR_' + u.anio + '_' + today() + '.xlsx');
}

// ── Cargar el Excel (solo administrador) ──
function dVpAbrirCarga() {
  if (!dVpPuedeCargar()) { showToast('Solo un administrador puede cargar el informe de ventas', '#e74c3c'); return; }
  dVpPrevia = null;
  var inp = document.getElementById('vp-archivo');
  if (inp) inp.value = '';
  document.getElementById('vp-previa').innerHTML = '';
  dVpBotonCarga();
  document.getElementById('vp-overlay').classList.add('show');
}
function dVpCerrarCarga() {
  if (dVpCargando) return;
  document.getElementById('vp-overlay').classList.remove('show');
  dVpPrevia = null;
}
function dVpBotonCarga() {
  var b = document.getElementById('vp-btn-confirmar');
  if (!b) return;
  var listo = !!(dVpPrevia && dVpPrevia.lectura && !dVpPrevia.bloqueo && dVpPrevia.incluidas && dVpPrevia.incluidas.length);
  b.disabled = !listo || dVpCargando;
  b.textContent = dVpCargando ? 'Cargando…' : (dVpPrevia && dVpPrevia.lectura && dVpPrevia.lectura.anio ? 'Reemplazar las ventas de ' + dVpPrevia.lectura.anio : 'Cargar');
}

function dVpArchivoElegido(input) {
  var file = input && input.files && input.files[0];
  var prev = document.getElementById('vp-previa');
  dVpPrevia = null;
  dVpBotonCarga();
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
      lectura = VentasParcelar.leerLibro(wb, XLSX);
    } catch (e) {
      prev.innerHTML = '<div class="vp-err">No se pudo leer el Excel: ' + escHtml(e.message) + '</div>';
      return;
    }
    if (!lectura) {
      prev.innerHTML = '<div class="vp-err">No encontré una hoja con las columnas <b>Vendedor, Cliente, Documento, Fecha, Cantidad e ITotal</b>. Revisa que sea el informe de ventas que exporta contabilidad.</div>';
      return;
    }
    var corte = VentasParcelar.corteSugerido(lectura.meses, today());
    dVpPrevia = { archivo: file.name, lectura: lectura, corte: corte };
    dVpPintarPrevia();
  };
  reader.readAsArrayBuffer(file);
}

function dVpCorteCambio(v) {
  if (!dVpPrevia) return;
  dVpPrevia.corte = v;
  dVpPintarPrevia();
}

function dVpPintarPrevia() {
  var el = document.getElementById('vp-previa'), P = dVpPrevia;
  if (!el || !P) return;
  var L = P.lectura;
  var h = '<div class="vp-info">📄 <b>' + escHtml(P.archivo) + '</b> · hoja «' + escHtml(L.hoja) + '» (encabezado en la fila ' + L.encabezado + ')</div>';
  P.bloqueo = '';
  if (L.errores.length) {
    P.bloqueo = 'errores';
    h += '<div class="vp-err"><b>' + L.errores.length + ' línea(s) con datos inválidos</b>: corrígelas en el Excel y vuelve a elegirlo. ' +
      L.errores.slice(0, 10).map(function(e) { return '<div>Fila ' + e.fila + ': ' + escHtml(e.msg) + '</div>'; }).join('') +
      (L.errores.length > 10 ? '<div>… y ' + (L.errores.length - 10) + ' más</div>' : '') + '</div>';
  }
  if (!L.filas.length) {
    P.bloqueo = P.bloqueo || 'vacio';
    h += '<div class="vp-err">La hoja no trae líneas de venta.</div>';
  } else if (L.anios.length > 1) {
    P.bloqueo = P.bloqueo || 'anios';
    h += '<div class="vp-err">El archivo trae fechas de varios años (' + escHtml(L.anios.join(', ')) + '): carga un archivo por año.</div>';
  }
  if (P.bloqueo) {
    P.incluidas = [];
    el.innerHTML = h;
    dVpBotonCarga();
    return;
  }
  var cortado = VentasParcelar.aplicarCorte(L.filas, P.corte);
  P.incluidas = cortado.incluidas;
  P.omitidas = cortado.omitidas;
  var sumaInc = cortado.incluidas.reduce(function(a, f) { return a + f.Valor; }, 0);

  h += '<div class="vp-ok">✓ ' + dVpNum(L.filas.length, 0) + ' líneas de venta de ' + L.anio + ' · ' + dVpNum(L.subtotales, 0) + ' fila(s) «Total …» omitidas</div>';
  h += '<div class="vp-info">Documentos: ' + Object.keys(L.tipos).sort().map(function(k) {
    return '<b>' + escHtml(k) + '</b> ' + dVpNum(L.tipos[k].filas, 0) + ' línea(s) (' + dVpMoney(L.tipos[k].valor) + ')';
  }).join(' · ') + '</div>';
  if (L.totalGeneral != null) {
    var dif = Math.round((L.suma - L.totalGeneral) * 100) / 100;
    h += Math.abs(dif) < 1
      ? '<div class="vp-ok">✓ La suma de las líneas cuadra con el «Total general» del archivo (' + dVpMoney(L.totalGeneral) + ')</div>'
      : '<div class="vp-warn">⚠ La suma de las líneas (' + dVpMoney(L.suma) + ') no cuadra con el «Total general» del archivo (' + dVpMoney(L.totalGeneral) + '): diferencia ' + dVpMoney(dif) + '. Revisa el Excel antes de cargarlo.</div>';
  } else {
    h += '<div class="vp-warn">El archivo no trae fila «Total general»: no se pudo comprobar la suma.</div>';
  }
  if (L.faltantes.length) {
    h += '<div class="vp-warn">⚠ Columnas que no trae el archivo: ' + escHtml(L.faltantes.join(', ')) + '. Esos indicadores saldrán como «Sin dato».</div>';
  }
  h += '<table class="mini-table vp-table vp-previa-meses"><thead><tr><th>Mes</th><th class="num">Líneas</th><th class="num">Venta neta</th><th>¿Se carga?</th></tr></thead><tbody>' +
    L.meses.map(function(m) {
      var si = !P.corte || m.mes <= P.corte;
      return '<tr' + (si ? '' : ' class="vp-omitido"') + '><td>' + escHtml(VentasParcelar.mesTxt(m.mes)) + '</td><td class="num">' + dVpNum(m.filas, 0) +
        '</td><td class="num">' + dVpMoney(m.valor) + '</td><td>' + (si ? '✓ Sí' : '✕ No (posterior al corte)') + '</td></tr>';
    }).join('') + '</tbody></table>';
  var hoyMes = today().slice(0, 7);
  h += '<div class="vp-corte"><label for="vp-corte-sel">Cargar hasta (incluido)</label> <select id="vp-corte-sel" onchange="dVpCorteCambio(this.value)">' +
    L.meses.map(function(m) { return '<option value="' + m.mes + '"' + (m.mes === P.corte ? ' selected' : '') + '>' + escHtml(VentasParcelar.mesTxt(m.mes)) + '</option>'; }).join('') +
    '</select>' + (L.meses.length && L.meses[L.meses.length - 1].mes >= hoyMes ? ' <span class="vp-sub">' + escHtml(VentasParcelar.mesTxt(L.meses[L.meses.length - 1].mes)) + ' está en curso: por defecto no se carga.</span>' : '') + '</div>';
  h += '<div class="vp-info">Se cargarán <b>' + dVpNum(P.incluidas.length, 0) + ' líneas</b> (venta neta <b>' + dVpMoney(sumaInc) + '</b>)' +
    (P.omitidas.length ? ' · se omiten ' + dVpNum(P.omitidas.length, 0) + ' línea(s) posteriores al ' + escHtml(fmtDate(VentasParcelar.ultimoDia(P.corte))) : '') + '.</div>';
  var actual = dVp && dVp.cargas.filter(function(c) { return c.Anio === L.anio; })[0];
  h += actual
    ? '<div class="vp-warn">Esto <b>reemplaza</b> las ventas de ' + L.anio + ' cargadas ' + (actual.creado_en ? 'el ' + escHtml(dVpFechaHora(actual.creado_en)) : '') +
      (actual.creado_por_nombre ? ' por ' + escHtml(actual.creado_por_nombre) : '') + ' (' + dVpNum(actual.Filas, 0) + ' líneas, venta neta ' + dVpMoney(Number(actual.Valor_Neto)) + ').</div>'
    : '<div class="vp-info">Aún no hay ventas de ' + L.anio + ' cargadas.</div>';
  el.innerHTML = h;
  dVpBotonCarga();
}

async function dVpConfirmarCarga() {
  var P = dVpPrevia;
  if (!P || P.bloqueo || !P.incluidas || !P.incluidas.length || dVpCargando) return;
  if (!dVpPuedeCargar()) { showToast('Solo un administrador puede cargar el informe de ventas', '#e74c3c'); return; }
  var L = P.lectura;
  dVpCargando = true;
  dVpBotonCarga();
  var r;
  try {
    r = await apiPost({
      action: 'cargarVentasParcelar',
      carga: { Anio: L.anio, Archivo: P.archivo, Hoja: L.hoja, Corte_Hasta: P.corte ? VentasParcelar.ultimoDia(P.corte) : '', Filas_Omitidas: (P.omitidas || []).length, Total_Archivo: L.totalGeneral },
      filas: P.incluidas
    });
  } catch (e) {
    r = { ok: false, error: e.message };
  }
  dVpCargando = false;
  dVpBotonCarga();
  if (!r || !r.ok) {
    showToast('⚠️ No se cargó: ' + ((r && r.error) || 'error desconocido') + '. Las ventas anteriores siguen igual.', '#e74c3c', 8000);
    return;
  }
  var res = r.resultado || {};
  document.getElementById('vp-overlay').classList.remove('show');
  dVpPrevia = null;
  showToast('✅ Ventas de ' + L.anio + ' cargadas: ' + dVpNum(res.filas, 0) + ' líneas · venta neta ' + dVpMoney(Number(res.valor_neto)), '#27ae60', 6000);
  dVpInvalidar();
  dVpVista.anio = L.anio;
  ['desde', 'hasta', 'vendedor', 'zona', 'unidad', 'clasif'].forEach(function(k) { dVpVista[k] = ''; });
  if (dActiveTab === 'parcelar') buildVentasParcelarDash();
}
