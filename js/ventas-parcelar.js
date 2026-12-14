// ══════════════════════════════════════════════════════════════
// Dashboard → «Indicadores PARCELAR» (pedido 2026-12-07)
// ──────────────────────────────────────────────────────────────
// Indicadores de ventas de PARCELAR con el «INFORME DE VENTAS» que exporta contabilidad (hoja tipo
// «VENTA 2026»: Vendedor, Cliente, Zona, Unidad de negocio, Clasificación, Documento, Fecha, Descripción,
// Cantidad, Presentación, Litros, ITotal, con subtotales «Total …» por cliente y vendedor).
//   · Los datos viven en Supabase (VentasParcelar / VentasParcelarCargas; supabase/migrations/create_ventas_parcelar.sql),
//     NUNCA en este archivo: el JS es público.
//   · Ver: el administrador o el permiso «dashboard_ventas_parcelar». Cargar el Excel: solo el administrador.
//   · Cifra principal = VENTA NETA = facturas (FV) − devoluciones (DMC). Las NOTAS CRÉDITO (NC…) NO entran en ningún indicador
//     (decisión del usuario, 2026-12-10): se cargan y quedan en la base, pero `preparar` las descarta. Por eso la venta neta ya
//     no coincide con el «Total general» del Excel (que sí las resta). Facturado y devoluciones se muestran aparte.
//   · Bonificada = línea de factura o devolución con valor unitario menor a $10 (el sistema las factura a $1 o $0):
//     sus unidades y litros van aparte de lo vendido.
//   · Período por FECHA DEL DOCUMENTO, con su propio filtro de meses (los «Desde / Hasta» del Dashboard no aplican).
//   · «Comparar con» (pedido 2026-12-10): el año elegido contra un año ANTERIOR cargado, en los MISMOS meses y con los mismos filtros
//     (VentasParcelar.comparar). Tarjetas, mes a mes, vendedor/zona/unidad/clasificación, clientes y productos (nuevo / dejó de comprar) y el Excel.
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

  // Presentación leída del NOMBRE del producto (pedido 2026-12-10): el informe solo trae litros, y no en todos los productos.
  // Devuelve { u: 'L' | 'KG', v: cantidad por unidad vendida } o null. Toma la ÚLTIMA medida del nombre (la presentación va al final:
  // «CONTRA 200 SC X 200 CC» → 0,2 L). Litros: «X LITRO», «X LT», «X 20 LITROS», «X 20 L», «X 500 ML», «X 250 CC», «X GALON» = 4 L
  // (como trae el informe). Kilos: «X KILO», «X 25 KG», «X 25 KILOS», «X 25 KLS», «X 500 GR», «X 50 G», «X K» al final, «LIBRA» = 0,5 kg.
  // Sin número, «L», «ML», «CC», «GR» y «G» no cuentan (p. ej. «ESAM*L»).
  var RE_MEDIDA = /(?:^|[^A-Z0-9])(?:(\d+(?:[.,]\d+)?)\s*)?(LITROS|LITRO|LTS|LT|L|ML|CC|GALONES|GALON|KILOS|KILO|KLS|KL|KG|K|GRAMOS|GRAMO|GRS|GR|G|LIBRAS|LIBRA)(?![A-Z0-9])/g;
  var _medidaCache = {};
  function medidaNombre(nombre) {
    var k = may(nombre);
    if (Object.prototype.hasOwnProperty.call(_medidaCache, k)) return _medidaCache[k];
    var s = sinTildes(k)
      .replace(/([A-Z])X(?=\d|LITRO|LT\b|KILO|KG\b)/g, '$1 X ')     // «MOLUSKILLX250CC» → «MOLUSKILL X 250CC»
      .replace(/(^|[^A-Z0-9])X(?=[A-Z0-9])/g, '$1X ')               // «X50GR», «XLT» → «X 50GR», «X LT»
      .replace(/(\d)([A-Z])/g, '$1 $2');                           // «50GR» → «50 GR»
    var m, ult = null;
    RE_MEDIDA.lastIndex = 0;
    while ((m = RE_MEDIDA.exec(s))) {
      var n = m[1] == null ? null : Number(m[1].replace(',', '.')), u = m[2];
      var r = null;
      if (/^(LITROS|LITRO|LTS|LT)$/.test(u)) r = { u: 'L', v: n == null ? 1 : n };
      else if (u === 'L') r = n == null ? null : { u: 'L', v: n };
      else if (u === 'ML' || u === 'CC') r = n == null ? null : { u: 'L', v: n / 1000 };
      else if (u === 'GALON' || u === 'GALONES') r = { u: 'L', v: 4 };
      else if (/^(KILOS|KILO|KLS|KL|KG)$/.test(u)) r = { u: 'KG', v: n == null ? 1 : n };
      else if (u === 'K') r = n == null && /(^|[^A-Z0-9])X\s*$/.test(s.slice(0, m.index + m[0].length - 1)) ? { u: 'KG', v: 1 } : (n != null ? { u: 'KG', v: n } : null);
      else if (/^(GRAMOS|GRAMO|GRS|GR|G)$/.test(u)) r = n == null ? null : { u: 'KG', v: n / 1000 };
      else if (u === 'LIBRA' || u === 'LIBRAS') r = { u: 'KG', v: 0.5 };
      if (r && r.v > 0) ult = r;
    }
    _medidaCache[k] = ult;
    return ult;
  }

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
        // Presentación (litros por unidad) tal como la trae el informe; 0 si no la trae. La usa «Rentabilidad Parcelar» para emparejar el costo.
        pres: r.Presentacion == null || r.Presentacion === '' ? 0 : (Number(r.Presentacion) || 0),
        bonif: (clase === 'fv' || clase === 'dev') && cant !== 0 && Math.abs(valor) < VALOR_UNIT_BONIF * Math.abs(cant)
      };
    }).map(function(x) {
      // Litros y kilos para el resumen por línea: los litros del informe y, si no trae, la presentación del nombre.
      var med = medidaNombre(x.producto);
      x.med = x.litros ? 'L' : (med ? med.u : '');
      x.litrosT = x.litros ? x.litros : (med && med.u === 'L' ? x.cant * med.v : 0);
      x.kilos = !x.litros && med && med.u === 'KG' ? x.cant * med.v : 0;
      return x;
    // Las notas crédito no entran en los indicadores (2026-12-10): en el informe no traen cantidad ni litros, solo valor.
    }).filter(function(x) { return /^\d{4}-\d{2}-\d{2}$/.test(x.fecha) && x.clase !== 'nc'; });
  }

  function ordenar(a) { return a.sort(function(x, y) { return sinTildes(x).localeCompare(sinTildes(y), 'es'); }); }
  function opciones(prep) {
    var s = { meses: {}, vendedores: {}, zonas: {}, unidades: {}, clasifs: {} }, clientes = {}, productos = {};
    var tiene = Object.prototype.hasOwnProperty;
    prep.forEach(function(x) {
      s.meses[x.mes] = 1; s.vendedores[x.vendedor] = 1; s.zonas[x.zona] = 1; s.unidades[x.unidad] = 1; s.clasifs[x.clasif] = 1;
      if (!tiene.call(clientes, x.cliKey)) clientes[x.cliKey] = x.cliente;      // clave → nombre
      if (!tiene.call(productos, x.prodKey)) productos[x.prodKey] = x.producto;
    });
    return {
      clientes: clientes, productos: productos,
      meses: Object.keys(s.meses).sort(),
      vendedores: ordenar(Object.keys(s.vendedores)), zonas: ordenar(Object.keys(s.zonas)),
      unidades: ordenar(Object.keys(s.unidades)), clasifs: ordenar(Object.keys(s.clasifs))
    };
  }

  function nuevo() {
    return { facturado: 0, devol: 0, nc: 0, otros: 0, neto: 0, docsFV: {}, docsDev: {}, docsNC: {}, clientes: {}, productos: {},
      unidades: 0, bonif: 0, litros: 0, litrosBonif: 0, lineas: 0, undFV: 0, valFV: 0, ultFecha: '', meses: {},
      litrosT: 0, kilos: 0, netoSinMed: 0 };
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
    else { a.unidades += x.cant; a.litros += x.litros; a.litrosT += x.litrosT || 0; a.kilos += x.kilos || 0; }
    if (!x.med) a.netoSinMed += x.valor;
  }
  function r6(v) { return Math.round(v * 1e6) / 1e6; }   // evita 0,30000000000000004 en litros
  function cerrar(a, totalNeto) {
    var nF = Object.keys(a.docsFV).length, nCli = Object.keys(a.clientes).length;
    return {
      facturado: a.facturado, devol: a.devol, nc: a.nc, otros: a.otros, neto: a.neto,
      nFacturas: nF, nDev: Object.keys(a.docsDev).length, nNC: Object.keys(a.docsNC).length,
      clientes: nCli, productos: Object.keys(a.productos).length,
      unidades: r6(a.unidades), bonif: r6(a.bonif), litros: r6(a.litros), litrosBonif: r6(a.litrosBonif), lineas: a.lineas,
      litrosT: r6(a.litrosT), kilos: r6(a.kilos), netoSinMed: a.netoSinMed,
      ticket: nF ? a.facturado / nF : null,
      pctDevol: a.facturado > 0 ? a.devol / a.facturado : null,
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

  // Filtro de varias opciones (zona): acepta un texto o una lista y devuelve siempre una lista nueva, sin vacíos ni repetidos. [] = todas.
  function listaFiltro(v) {
    var a = Array.isArray(v) ? v : (v ? [v] : []), vistos = {};
    return a.filter(function(z) {
      if (z == null || z === '' || vistos[z]) return false;
      vistos[z] = 1; return true;
    });
  }

  // f = { desde:'YYYY-MM', hasta:'YYYY-MM', meses, vendedor, zona, unidad, clasif, cliente, producto } ('' = todos; zona y meses también pueden
  // ser listas, [] = todos; meses = los 'YYYY-MM' elegidos con clic dentro del rango; cliente y producto son la clave: el nombre en
  // mayúsculas y sin espacios de más)
  function calcular(prep, f) {
    f = f || {};
    var zonas = listaFiltro(f.zona), sel = listaFiltro(f.meses).sort();
    var base = prep.filter(function(x) {
      return (!f.desde || x.mes >= f.desde) && (!f.hasta || x.mes <= f.hasta) &&
        (!f.vendedor || x.vendedor === f.vendedor) &&
        (!f.unidad || x.unidad === f.unidad) && (!f.clasif || x.clasif === f.clasif) &&
        (!f.cliente || x.cliKey === f.cliente) && (!f.producto || x.prodKey === f.producto);
    });
    // Zona y mes admiten varias opciones y sus tablas siguen mostrando TODAS (si no, no se podrían sumar más): «sin zona» alimenta
    // «Por zona» y «sin mes», el «mes a mes». Cada una sí lleva el filtro de la otra.
    var deZona = function(x) { return zonas.indexOf(x.zona) >= 0; };
    var deMes = function(x) { return sel.indexOf(x.mes) >= 0; };
    var lineasSinZona = sel.length ? base.filter(deMes) : base;
    var lineasSinMes = zonas.length ? base.filter(deZona) : base;
    var lineas = sel.length ? lineasSinMes.filter(deMes) : lineasSinMes;
    var accT = nuevo();
    lineas.forEach(function(x) { sumar(accT, x); });
    var total = cerrar(accT, accT.neto);
    var T = accT.neto;

    // Meses del rango (con los vacíos)
    var mesesRango = [];
    var mDesde = f.desde || (lineasSinMes.length ? lineasSinMes.reduce(function(a, x) { return x.mes < a ? x.mes : a; }, '9999-99') : '');
    var mHasta = f.hasta || (lineasSinMes.length ? lineasSinMes.reduce(function(a, x) { return x.mes > a ? x.mes : a; }, '') : '');
    if (mDesde && mHasta && mDesde <= mHasta) {
      var y = Number(mDesde.slice(0, 4)), mo = Number(mDesde.slice(5, 7));
      for (var guard = 0; guard < 240; guard++) {
        var k = y + '-' + String(mo).padStart(2, '0');
        if (k > mHasta) break;
        mesesRango.push(k);
        mo++; if (mo > 12) { mo = 1; y++; }
      }
    }
    var enSel = function(m) { return !sel.length || sel.indexOf(m) >= 0; };
    var meses = mesesRango.filter(enSel);
    // Mes a mes de TODO el rango (para el gráfico y la tabla de pantalla) y el total de ese universo. porMes = solo los elegidos.
    var totalMeses = total;
    if (sel.length) {
      var accM = nuevo();
      lineasSinMes.forEach(function(x) { sumar(accM, x); });
      totalMeses = cerrar(accM, accM.neto);
    }
    var gm = {};
    agrupar(lineasSinMes, 'mes').forEach(function(g) { gm[g.clave] = g; });
    var porMesTodas = mesesRango.map(function(m) {
      var c = cerrar(gm[m] ? gm[m].acc : nuevo(), totalMeses.neto); c.mes = c.clave = m; c.nombre = mesTxt(m); return c;
    });
    porMesTodas.forEach(function(c, i) {
      var prev = i > 0 ? porMesTodas[i - 1] : null;
      c.varPct = prev && prev.neto ? (c.neto - prev.neto) / Math.abs(prev.neto) : null;
    });
    var porMes = porMesTodas.filter(function(c) { return enSel(c.mes); });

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
    // Todas las zonas (sin el filtro de zona) y el total de ese universo, para la tabla de pantalla; sin zonas elegidas es lo mismo que porZona.
    var totalZonas = total, porZonaTodas = porZona;
    if (zonas.length) {
      var accZ = nuevo();
      lineasSinZona.forEach(function(x) { sumar(accZ, x); });
      totalZonas = cerrar(accZ, accZ.neto);
      porZonaTodas = agrupar(lineasSinZona, 'zona').map(function(g) {
        var c = cerrar(g.acc, accZ.neto); c.clave = g.clave; c.nombre = g.nombre; return c;
      }).sort(porNetoDesc);
    }
    // «Vendedor por mes» de pantalla: todas las columnas del rango (las elegidas se resaltan); el total de cada vendedor es lo elegido.
    var matriz = porVendedor;
    if (sel.length) {
      var netoSel = {};
      porVendedor.forEach(function(v) { netoSel[v.clave] = v.neto; });
      matriz = agrupar(lineasSinMes, 'vendedor', null, porMesDe).map(function(g) {
        return { clave: g.clave, nombre: g.nombre, porMes: g.ext.pm || {}, neto: netoSel[g.clave] || 0 };
      }).sort(porNetoDesc);
    }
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
      filtros: { desde: mDesde, hasta: mHasta, meses: sel, vendedor: f.vendedor || '', zona: zonas, unidad: f.unidad || '', clasif: f.clasif || '',
        cliente: f.cliente || '', producto: f.producto || '' },
      meses: meses, mesesRango: mesesRango, lineas: lineas, total: total, totalZonas: totalZonas, totalMeses: totalMeses,
      porMes: porMes, porMesTodas: porMesTodas, matriz: matriz, porVendedor: porVendedor, porZona: porZona, porZonaTodas: porZonaTodas, porUnidad: porUnidad, porClasif: porClasif,
      porCliente: porCliente, porProducto: porProducto
    };
  }

  // ── Comparación entre dos años (pedido 2026-12-10) ──
  // Mismos meses (por número) y mismos filtros en los dos años. «act» = el año elegido; «ant» = el año anterior con el que se compara.

  // Variación de act contra ant. Sin base positiva (cero o negativa) no hay porcentaje: null.
  function variacion(act, ant) {
    act = Number(act) || 0; ant = Number(ant) || 0;
    return ant > 0 ? (act - ant) / ant : null;
  }
  // 'YYYY-MM' llevado a otro año: ('2026-03', 2025) → '2025-03'.
  function mesEnAnio(m, y) { return m ? String(y) + String(m).slice(4) : ''; }
  function mesNombre(mm) { var n = MESES[Number(mm) - 1] || String(mm); return n.charAt(0).toUpperCase() + n.slice(1); }

  // Rango por defecto: los meses (por número) que tienen ventas en los dos años, en el año de «act».
  // Si no se cruzan, null (se usa el rango del año elegido).
  function rangoComun(mesesAct, mesesAnt) {
    if (!mesesAct || !mesesAct.length || !mesesAnt || !mesesAnt.length) return null;
    var y = mesesAct[0].slice(0, 4);
    var desde = [mesesAct[0].slice(5), mesesAnt[0].slice(5)].sort()[1];
    var hasta = [mesesAct[mesesAct.length - 1].slice(5), mesesAnt[mesesAnt.length - 1].slice(5)].sort()[0];
    return desde <= hasta ? { desde: y + '-' + desde, hasta: y + '-' + hasta } : null;
  }

  // Opciones de los filtros con los dos años: un vendedor, zona… que solo está en uno de ellos también se puede elegir.
  function unirOpciones(opAct, opAnt) {
    function u(a, b) { var s = {}; (a || []).concat(b || []).forEach(function(v) { s[v] = 1; }); return ordenar(Object.keys(s)); }
    return {
      meses: opAct.meses.slice(),
      vendedores: u(opAct.vendedores, opAnt.vendedores), zonas: u(opAct.zonas, opAnt.zonas),
      unidades: u(opAct.unidades, opAnt.unidades), clasifs: u(opAct.clasifs, opAnt.clasifs),
      // Si el nombre cambia de mayúsculas entre los dos años, manda el del año elegido.
      clientes: Object.assign({}, opAnt.clientes, opAct.clientes), productos: Object.assign({}, opAnt.productos, opAct.productos)
    };
  }

  // Cruza dos listas agrupadas (de calcular) por su clave. estado: 'ambos' (con facturas en los dos años), 'nuevo' (solo en act),
  // 'perdido' (solo en ant) o 'ninguno' (sin facturas en ninguno: solo devoluciones).
  function cruzar(listaAct, listaAnt, post) {
    var m = {}, out = [];
    function fila(c) {
      var r = m[c.clave];
      if (!r) { r = m[c.clave] = { clave: c.clave, nombre: c.nombre, act: null, ant: null }; out.push(r); }
      return r;
    }
    (listaAct || []).forEach(function(c) { fila(c).act = c; });
    (listaAnt || []).forEach(function(c) { fila(c).ant = c; });
    out.forEach(function(r) {
      var a = r.act, b = r.ant;
      r.neto = a ? a.neto : 0; r.netoAnt = b ? b.neto : 0;
      r.dif = r.neto - r.netoAnt; r.var = variacion(r.neto, r.netoAnt);
      var ca = !!(a && a.nFacturas > 0), cb = !!(b && b.nFacturas > 0);
      r.estado = ca && cb ? 'ambos' : ca ? 'nuevo' : cb ? 'perdido' : 'ninguno';
      r.tendencia = r.estado !== 'ambos' ? '' : r.dif > 0 ? 'crece' : r.dif < 0 ? 'cae' : 'igual';
      if (post) post(r, a, b);
    });
    return out.sort(function(x, y) {
      return y.neto - x.neto || y.netoAnt - x.netoAnt || sinTildes(x.nombre).localeCompare(sinTildes(y.nombre), 'es');
    });
  }

  // Conteos y sumas por estado de una lista cruzada (clientes o productos).
  function resumenCruce(lista) {
    var r = {};
    ['ambos', 'crece', 'cae', 'nuevo', 'perdido', 'ninguno'].forEach(function(k) { r[k] = { n: 0, neto: 0, netoAnt: 0 }; });
    lista.forEach(function(x) {
      [x.estado, x.tendencia].forEach(function(k) {
        if (!r[k]) return;
        r[k].n++; r[k].neto += x.neto; r[k].netoAnt += x.netoAnt;
      });
    });
    return r;
  }

  // prepAct / prepAnt: filas preparadas de cada año. f: { desde, hasta, meses (en el año de act), vendedor, zona, unidad, clasif, cliente, producto }.
  // mesesAnt (opcional): meses con ventas del año anterior, para avisar los meses del rango que allá no tienen datos.
  function comparar(prepAct, prepAnt, f, anioAnt, mesesAnt) {
    f = f || {};
    var act = calcular(prepAct, f);
    var fAnt = Object.assign({}, f, { desde: mesEnAnio(act.filtros.desde, anioAnt), hasta: mesEnAnio(act.filtros.hasta, anioAnt),
      meses: listaFiltro(f.meses).map(function(m) { return mesEnAnio(m, anioAnt); }) });
    var ant = calcular(prepAnt, fAnt);

    function cruzarMeses(listaAct, listaAnt) {
      var pmAnt = {};
      listaAnt.forEach(function(c) { pmAnt[c.mes.slice(5)] = c; });
      var acum = 0, acumAnt = 0;
      return listaAct.map(function(c) {
        var mm = c.mes.slice(5), b = pmAnt[mm] || cerrar(nuevo(), 0);
        acum += c.neto; acumAnt += b.neto;
        return {
          mm: mm, mes: c.mes, clave: c.mes, mesAnt: mesEnAnio(c.mes, anioAnt), nombre: mesNombre(mm), act: c, ant: b,
          neto: c.neto, netoAnt: b.neto, dif: c.neto - b.neto, var: variacion(c.neto, b.neto),
          acum: acum, acumAnt: acumAnt, varAcum: variacion(acum, acumAnt)
        };
      });
    }
    var porMes = cruzarMeses(act.porMes, ant.porMes);
    var porMesTodas = cruzarMeses(act.porMesTodas, ant.porMesTodas);

    var conMesAnt = {};
    (mesesAnt || []).forEach(function(m) { conMesAnt[m] = 1; });
    var faltanAnt = mesesAnt ? act.meses.filter(function(m) { return !conMesAnt[mesEnAnio(m, anioAnt)]; }) : [];

    var porCliente = cruzar(act.porCliente, ant.porCliente, function(r, a, b) {
      r.vendedor = (a || b).vendedor; r.zona = (a || b).zona;
      r.ultFecha = [a ? a.ultFecha : '', b ? b.ultFecha : ''].sort()[1];
    });
    var porProducto = cruzar(act.porProducto, ant.porProducto, function(r, a, b) {
      r.unidad = (a || b).unidad; r.clasif = (a || b).clasif;
      r.unidades = a ? a.unidades : 0; r.undAnt = b ? b.unidades : 0;
      r.varUnd = variacion(r.unidades, r.undAnt);
    });

    return {
      anioAct: Number(String(act.filtros.desde || '').slice(0, 4)) || null, anioAnt: Number(anioAnt),
      act: act, ant: ant, filtros: act.filtros, filtrosAnt: ant.filtros, faltanAnt: faltanAnt,
      porMes: porMes, porMesTodas: porMesTodas,
      porVendedor: cruzar(act.porVendedor, ant.porVendedor),
      porZona: cruzar(act.porZona, ant.porZona),
      porZonaTodas: cruzar(act.porZonaTodas, ant.porZonaTodas),
      porUnidad: cruzar(act.porUnidad, ant.porUnidad),
      porClasif: cruzar(act.porClasif, ant.porClasif),
      porCliente: porCliente, porProducto: porProducto,
      resumenCli: resumenCruce(porCliente), resumenProd: resumenCruce(porProducto)
    };
  }

  // Resumen «por línea» (clasificación) de las filas de la tabla de productos, con los filtros de la tabla ya aplicados
  // (pedido 2026-12-10). Sirve con las filas de calcular().porProducto y con las de comparar().porProducto (r.act / r.ant).
  // Cada grupo: { clave, nombre, productos, act: { neto, litros, kilos, sinMed, productos, pct }, ant (o null), varNeto, varLitros, varKilos }.
  // pct = participación en la venta neta de las filas recibidas (los grupos suman 100 %).
  function resumenLinea(filas) {
    var cmp = (filas || []).some(function(r) { return Object.prototype.hasOwnProperty.call(r, 'act'); });
    function vacio() { return { neto: 0, litros: 0, kilos: 0, sinMed: 0, productos: 0, pct: null }; }
    function suma(o, c) { if (!c) return; o.neto += c.neto; o.litros += c.litrosT || 0; o.kilos += c.kilos || 0; o.sinMed += c.netoSinMed || 0; o.productos++; }
    var m = {}, out = [], tot = { act: vacio(), ant: cmp ? vacio() : null, productos: 0 };
    (filas || []).forEach(function(r) {
      var k = r.clasif || SIN_DATO, g = m[k];
      if (!g) { g = m[k] = { clave: k, nombre: k, productos: 0, act: vacio(), ant: cmp ? vacio() : null }; out.push(g); }
      var a = cmp ? r.act : r, b = cmp ? r.ant : null;
      g.productos++; tot.productos++;
      suma(g.act, a); suma(tot.act, a);
      if (cmp) { suma(g.ant, b); suma(tot.ant, b); }
    });
    function cierra(g) {
      [['act', tot.act], ['ant', tot.ant]].forEach(function(p) {
        var o = g[p[0]];
        if (!o || !p[1]) return;
        o.litros = r6(o.litros); o.kilos = r6(o.kilos);
        o.pct = p[1].neto ? o.neto / p[1].neto : null;
      });
      g.varNeto = g.ant ? variacion(g.act.neto, g.ant.neto) : null;
      g.varLitros = g.ant ? variacion(g.act.litros, g.ant.litros) : null;
      g.varKilos = g.ant ? variacion(g.act.kilos, g.ant.kilos) : null;
      return g;
    }
    out.forEach(cierra);
    out.sort(function(x, y) {
      return y.act.neto - x.act.neto || (y.ant ? y.ant.neto : 0) - (x.ant ? x.ant.neto : 0) || sinTildes(x.nombre).localeCompare(sinTildes(y.nombre), 'es');
    });
    return { comparando: cmp, grupos: out, total: cierra({ clave: '', nombre: 'TOTAL', productos: tot.productos, act: tot.act, ant: tot.ant }) };
  }

  return {
    VALOR_UNIT_BONIF: VALOR_UNIT_BONIF, SIN_DATO: SIN_DATO, ALIAS_CLASIF: ALIAS_CLASIF,
    txt: txt, may: may, claveCol: claveCol, sinTildes: sinTildes, mesTxt: mesTxt, mesCorto: mesCorto, ultimoDia: ultimoDia,
    tipoDoc: tipoDoc, claseDoc: claseDoc, leerFecha: leerFecha, leerNum: leerNum, mapearColumnas: mapearColumnas,
    leerHoja: leerHoja, leerLibro: leerLibro, corteSugerido: corteSugerido, aplicarCorte: aplicarCorte,
    preparar: preparar, opciones: opciones, calcular: calcular, listaFiltro: listaFiltro,
    variacion: variacion, mesEnAnio: mesEnAnio, mesNombre: mesNombre, rangoComun: rangoComun, unirOpciones: unirOpciones,
    cruzar: cruzar, resumenCruce: resumenCruce, comparar: comparar, medidaNombre: medidaNombre, resumenLinea: resumenLinea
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
var dVpUltimo = null;         // { res, carga, anio, opciones, cmp, cargaAnt } — lo último mostrado (lo que exporta el botón)
// comparar: año anterior con el que se compara (0 = sin comparar). cliEst / prodEst: filtro por estado en la comparación.
// zona es una LISTA (varias zonas a la vez, [] = todas); vendedor, unidad, clasif, cliente y producto son un texto ('' = todos).
// cliente y producto (la clave del nombre) solo se eligen con un clic en su tabla: no tienen lista desplegable.
var dVpVista = { anio: 0, comparar: 0, desde: '', hasta: '', meses: [], vendedor: '', zona: [], unidad: '', clasif: '', cliente: '', producto: '',
  ordCli: 'neto', dirCli: -1, ordProd: 'neto', dirProd: -1, cliEst: '', prodEst: '',
  prodCol: {} };   // filtros por columna de la tabla de productos (tipo Excel): campo → [valores marcados]
var DVP_COLOR_ANT = '#a0aec0';   // el año con el que se compara (gris)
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
    // Solo se compara contra un año ANTERIOR que esté cargado.
    if (dVpVista.comparar && !(dVpVista.comparar < dVpVista.anio && cargas.some(function(c) { return c.Anio === dVpVista.comparar; }))) dVpVista.comparar = 0;
    var cmp = dVpVista.comparar;
    if (!dVpFilas[dVpVista.anio] || (cmp && !dVpFilas[cmp])) mensaje('Cargando las ventas de ' + dVpVista.anio + (cmp ? ' y ' + cmp : '') + '…');
    datos = await dVpCargarAnio(dVpVista.anio);
    if (cmp) await dVpCargarAnio(cmp);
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
  var cargaDe = function(a) { return dVp.cargas.filter(function(c) { return c.Anio === a; })[0] || null; };
  var carga = cargaDe(dVpVista.anio);
  var datosAnt = dVpVista.comparar ? dVpFilas[dVpVista.comparar] : null;
  // Comparando: los filtros ofrecen lo de los dos años (un vendedor que solo vendió en uno también se puede elegir).
  var op = datosAnt ? VentasParcelar.unirOpciones(datos.opciones, datosAnt.opciones) : datos.opciones;
  // Un filtro que ya no existe en los datos (otra carga, otro año) se suelta.
  if (dVpVista.desde && op.meses.indexOf(dVpVista.desde) < 0) dVpVista.desde = '';
  if (dVpVista.hasta && op.meses.indexOf(dVpVista.hasta) < 0) dVpVista.hasta = '';
  if (dVpVista.desde && dVpVista.hasta && dVpVista.desde > dVpVista.hasta) dVpVista.hasta = dVpVista.desde;
  [['vendedor', 'vendedores'], ['unidad', 'unidades'], ['clasif', 'clasifs']].forEach(function(p) {
    if (dVpVista[p[0]] && op[p[1]].indexOf(dVpVista[p[0]]) < 0) dVpVista[p[0]] = '';
  });
  [['cliente', 'clientes'], ['producto', 'productos']].forEach(function(p) {
    if (dVpVista[p[0]] && !Object.prototype.hasOwnProperty.call(op[p[1]], dVpVista[p[0]])) dVpVista[p[0]] = '';
  });
  // De las zonas elegidas se sueltan las que ya no existen en los datos (otra carga, otro año).
  dVpVista.zona = VentasParcelar.listaFiltro(dVpVista.zona).filter(function(z) { return op.zonas.indexOf(z) >= 0; });
  // Rango sin «Desde / Hasta» elegidos: todo el año; comparando, solo los meses que tienen ventas en los dos años.
  var comun = datosAnt ? VentasParcelar.rangoComun(op.meses, datosAnt.opciones.meses) : null;
  var desde = dVpVista.desde || (comun && (!dVpVista.hasta || comun.desde <= dVpVista.hasta) ? comun.desde : op.meses[0]) || '';
  var hasta = dVpVista.hasta || (comun && comun.hasta >= desde ? comun.hasta : op.meses[op.meses.length - 1]) || '';
  // De los meses elegidos con clic se sueltan los que quedan fuera del rango.
  dVpVista.meses = VentasParcelar.listaFiltro(dVpVista.meses).filter(function(m) { return m >= desde && m <= hasta; });
  var f = { desde: desde, hasta: hasta, meses: dVpVista.meses, vendedor: dVpVista.vendedor, zona: dVpVista.zona, unidad: dVpVista.unidad, clasif: dVpVista.clasif,
    cliente: dVpVista.cliente, producto: dVpVista.producto };
  var cmp = datosAnt ? VentasParcelar.comparar(datos.prep, datosAnt.prep, f, dVpVista.comparar, datosAnt.opciones.meses) : null;
  var res = cmp ? cmp.act : VentasParcelar.calcular(datos.prep, f);
  dVpUltimo = { res: res, carga: carga, anio: dVpVista.anio, opciones: op,
    cmp: cmp, anioAnt: cmp ? dVpVista.comparar : 0, cargaAnt: cmp ? cargaDe(dVpVista.comparar) : null };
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

// «marzo, agosto 2026» (todos los meses elegidos son del mismo año).
function dVpMesesTxt(meses) {
  var p = meses.map(function(m) { return VentasParcelar.mesTxt(m).split(' '); });
  return p.map(function(x) { return x[0]; }).join(', ') + ' ' + p[p.length - 1][1];
}
function dVpRangoTxt(f) {
  if (!f.desde) return 'Sin datos';
  if (f.meses && f.meses.length) return dVpMesesTxt(f.meses);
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
  if (f.zona.length) filtros.push((f.zona.length === 1 ? 'zona ' : 'zonas ') + dVpZonaTxt(f.zona, ''));
  if (f.unidad) filtros.push('unidad ' + f.unidad);
  if (f.clasif) filtros.push(f.clasif);
  if (f.cliente) filtros.push('cliente ' + dVpNombreFiltro('cliente', f.cliente));
  if (f.producto) filtros.push('producto ' + dVpNombreFiltro('producto', f.producto));
  var rango = dVpRangoTxt(f) + (u.cmp ? ' vs. ' + dVpRangoTxt(u.cmp.filtrosAnt) : '');
  // El texto va en UN solo <span>: la ficha es flex y, con filtros largos (nombres de cliente o producto), partiría el texto en columnas.
  var h = '<span class="dash-range-chip"><span>📅 ' + escHtml(rango) + ' · <span class="emp">PARCELAR</span> · por fecha del documento' +
    (filtros.length ? ' · ' + escHtml(filtros.join(' · ')) : '') + '</span></span>';
  function infoCarga(c, pref) {
    return '<div class="vp-carga">' + pref + 'Datos cargados ' + (c.creado_en ? 'el ' + escHtml(dVpFechaHora(c.creado_en)) : '') +
      (c.creado_por_nombre ? ' por ' + escHtml(c.creado_por_nombre) : '') +
      (c.Archivo ? ' · archivo «' + escHtml(c.Archivo) + '»' : '') +
      ' · ' + dVpNum(c.Filas, 0) + ' líneas' +
      (c.Fecha_Desde ? ' del ' + escHtml(fmtDate(c.Fecha_Desde)) + ' al ' + escHtml(fmtDate(c.Fecha_Hasta)) : '') +
      (c.Filas_Omitidas ? ' · ' + dVpNum(c.Filas_Omitidas, 0) + ' línea(s) posteriores al ' + escHtml(fmtDate(c.Corte_Hasta)) + ' no se cargaron' : '') +
      '</div>';
  }
  if (c) h += infoCarga(c, u.cmp ? '<b>' + u.anio + ':</b> ' : '');
  if (u.cmp && u.cargaAnt) h += infoCarga(u.cargaAnt, '<b>' + u.anioAnt + ':</b> ');
  if (u.cmp && u.cmp.faltanAnt.length) {
    h += '<div class="vp-carga vp-aviso-cmp">⚠️ ' + u.anioAnt + ' no tiene ventas cargadas en ' +
      escHtml(u.cmp.faltanAnt.map(function(m) { return VentasParcelar.mesNombre(m.slice(5)).toLowerCase(); }).join(', ')) +
      ': ' + (u.cmp.faltanAnt.length === 1 ? 'ese mes se compara' : 'esos meses se comparan') + ' contra cero.</div>';
  }
  el.innerHTML = h;
}

// Nombre para mostrar del cliente o producto filtrado (el filtro guarda la clave).
function dVpNombreFiltro(campo, clave) {
  var op = dVpUltimo && dVpUltimo.opciones;
  var mapa = op ? op[campo === 'cliente' ? 'clientes' : 'productos'] : null;
  return (mapa && mapa[clave]) || clave;
}

// Zonas elegidas como texto, en orden alfabético («Gualiva, Llanos»); vacio = lo que se muestra si no hay ninguna.
function dVpZonaTxt(lista, vacio) {
  var z = VentasParcelar.listaFiltro(lista);
  if (!z.length) return vacio;
  return z.sort(function(a, b) { return VentasParcelar.sinTildes(a).localeCompare(VentasParcelar.sinTildes(b), 'es'); }).join(', ');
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
  var zsel = VentasParcelar.listaFiltro(v.zona);
  var hayFiltro = v.desde || v.hasta || v.meses.length || v.vendedor || zsel.length || v.unidad || v.clasif || v.cliente || v.producto;
  // Cliente y producto no tienen lista: se muestran como fichas que se quitan con un clic.
  var fichas = [['cliente', 'Cliente'], ['producto', 'Producto']].filter(function(p) { return !!v[p[0]]; }).map(function(p) {
    return '<button type="button" class="vp-chipcmp activa" data-campo="' + p[0] + '" onclick="dVpQuitarFiltro(this.dataset.campo, this)" title="Quitar este filtro">' +
      p[1] + ': <b>' + escHtml(dVpNombreFiltro(p[0], v[p[0]])) + '</b> ✕</button>';
  }).join('') +
  // Una ficha por cada mes elegido con clic (la ficha lo quita de la selección).
  v.meses.slice().sort().map(function(m) {
    return '<button type="button" class="vp-chipcmp activa" data-valor="' + m + '" onclick="dVpFiltrarPor(\'meses\', this.dataset.valor, this)" title="Quitar este mes">' +
      'Mes: <b>' + escHtml(VentasParcelar.mesTxt(m)) + '</b> ✕</button>';
  }).join('');
  // Con varias zonas elegidas (desde la tabla «Por zona») la lista muestra «Varias zonas (n)»; elegir una de la lista deja solo esa.
  var zonaOpts = (zsel.length > 1 ? '<option value="__varias" selected hidden>Varias zonas (' + zsel.length + ')</option>' : '') +
    dVpOpts(op.zonas, zsel.length === 1 ? zsel[0] : '', 'Todas');
  // «Comparar con»: solo años ANTERIORES al elegido que estén cargados.
  var previos = anios.filter(function(a) { return a < v.anio; });
  var selCmp = anios.length > 1
    ? '<div class="fg"><label>Comparar con</label><select id="vp-comparar" onchange="dVpCambiarComparar(this.value)"' +
      (previos.length ? '' : ' disabled title="No hay ventas cargadas de un año anterior a ' + v.anio + '"') + '>' +
      '<option value="">' + (previos.length ? 'Sin comparar' : '— (no hay año anterior)') + '</option>' +
      previos.map(function(a) { return '<option value="' + a + '"' + (a === v.comparar ? ' selected' : '') + '>' + a + ' (mismos meses)</option>'; }).join('') +
      '</select></div>'
    : '';
  el.innerHTML =
    (anios.length > 1
      ? '<div class="fg"><label>Año</label><select onchange="dVpCambiarAnio(this.value)">' +
        anios.map(function(a) { return '<option value="' + a + '"' + (a === v.anio ? ' selected' : '') + '>' + a + '</option>'; }).join('') + '</select></div>'
      : '') + selCmp +
    '<div class="fg"><label>Desde</label><select onchange="dVpFiltro(\'desde\', this.value)">' + mesOpt(v.desde, u.cmp ? 'Primer mes común' : 'Primer mes') + '</select></div>' +
    '<div class="fg"><label>Hasta</label><select onchange="dVpFiltro(\'hasta\', this.value)">' + mesOpt(v.hasta, u.cmp ? 'Último mes común' : 'Último mes') + '</select></div>' +
    '<div class="fg"><label>Vendedor</label><select onchange="dVpFiltro(\'vendedor\', this.value)">' + dVpOpts(op.vendedores, v.vendedor, 'Todos') + '</select></div>' +
    '<div class="fg"><label>Zona</label><select onchange="dVpFiltro(\'zona\', this.value)">' + zonaOpts + '</select></div>' +
    '<div class="fg"><label>Unidad de negocio</label><select onchange="dVpFiltro(\'unidad\', this.value)">' + dVpOpts(op.unidades, v.unidad, 'Todas') + '</select></div>' +
    '<div class="fg"><label>Clasificación</label><select onchange="dVpFiltro(\'clasif\', this.value)">' + dVpOpts(op.clasifs, v.clasif, 'Todas') + '</select></div>' +
    '<button type="button" class="vp-limpiar" onclick="dVpLimpiar()"' + (hayFiltro ? '' : ' disabled') + '>✕ Limpiar</button>' +
    (fichas ? '<div class="vp-activos">' + fichas + '</div>' : '');
}

function dVpFiltro(campo, valor) {
  if (campo === 'zona') dVpVista.zona = valor && valor !== '__varias' ? [valor] : [];
  else dVpVista[campo] = valor || '';
  if (campo === 'desde' && dVpVista.desde && dVpVista.hasta && dVpVista.desde > dVpVista.hasta) dVpVista.hasta = dVpVista.desde;
  if (campo === 'hasta' && dVpVista.desde && dVpVista.hasta && dVpVista.hasta < dVpVista.desde) dVpVista.desde = dVpVista.hasta;
  dVpCalcularYPintar();
}
function dVpLimpiar() {
  ['desde', 'hasta', 'vendedor', 'unidad', 'clasif', 'cliente', 'producto'].forEach(function(k) { dVpVista[k] = ''; });
  dVpVista.zona = []; dVpVista.meses = [];
  dVpVista.prodCol = {}; dVpColFilCerrar();
  dVpCalcularYPintar();
}
function dVpCambiarAnio(a) {
  dVpVista.anio = Number(a) || 0;
  ['desde', 'hasta', 'vendedor', 'unidad', 'clasif', 'cliente', 'producto'].forEach(function(k) { dVpVista[k] = ''; });
  dVpVista.zona = []; dVpVista.meses = [];
  if (dVpVista.comparar >= dVpVista.anio) dVpVista.comparar = 0;   // solo contra un año anterior
  dVpVista.prodCol = {}; dVpColFilCerrar();
  buildVentasParcelarDash();
}
// Activa o quita la comparación. Los filtros se conservan (el rango sin elegir pasa a los meses comunes).
function dVpCambiarComparar(a) {
  dVpVista.comparar = Number(a) || 0;
  dVpVista.cliEst = ''; dVpVista.prodEst = ''; dVpVista.prodCol = {}; dVpColFilCerrar();
  buildVentasParcelarDash();
}
// Un clic cambia un filtro y repinta todo. Lo de arriba se encoge o crece, así que la tarjeta donde se hizo clic se deja en el mismo
// sitio de la pantalla (si no, la página «salta»).
function dVpSinSaltar(el, pintar) {
  var card = el && el.closest ? el.closest('.dash-card') : null;
  var antes = card ? card.getBoundingClientRect().top : 0;
  pintar();
  if (card) window.scrollBy({ top: card.getBoundingClientRect().top - antes, behavior: 'instant' });
}
// Clic en una fila de vendedor / zona / unidad / clasificación / cliente / producto: filtra TODA la pestaña por ella (otro clic la suelta).
// En ZONA y en MESES cada clic suma o quita de la selección (se pueden elegir varios a la vez; pedidos 2026-12-11 y 2026-12-14).
function dVpFiltrarPor(campo, valor, el) {
  if (campo === 'zona' || campo === 'meses') {
    var z = VentasParcelar.listaFiltro(dVpVista[campo]), i = z.indexOf(valor);
    if (i >= 0) z.splice(i, 1); else z.push(valor);
    dVpVista[campo] = z;
  } else {
    dVpVista[campo] = dVpVista[campo] === valor ? '' : valor;
  }
  dVpSinSaltar(el, dVpCalcularYPintar);
}
function dVpQuitarZonas(el) {
  dVpVista.zona = [];
  dVpSinSaltar(el, dVpCalcularYPintar);
}
function dVpQuitarMeses(el) {
  dVpVista.meses = [];
  dVpSinSaltar(el, dVpCalcularYPintar);
}
// Clic en un mes del gráfico: lo suma o quita. Se aplaza porque repintar destruye el gráfico que está atendiendo el clic.
function dVpClicMes(meses) {
  return function(i) {
    var m = meses[i];
    if (m) setTimeout(function() { dVpFiltrarPor('meses', m, document.getElementById('cv-vp-mes')); }, 0);
  };
}
// Subtítulo de «Ventas por mes»: la pista y, si hay meses elegidos, cuántos y el botón para quitarlos.
function dVpSubMeses(texto, nSel) {
  return escHtml(texto) + ' · clic en los meses que quieras ver' + (nSel
    ? ' · <b>' + nSel + ' elegido' + (nSel === 1 ? '' : 's') + '</b> <button type="button" class="vp-sel-quitar" onclick="dVpQuitarMeses(this)">✕ Quitar selección</button>'
    : '');
}
function dVpQuitarFiltro(campo, el) {
  dVpVista[campo] = '';
  dVpSinSaltar(el, dVpCalcularYPintar);
}
// Subtítulo de una tarjeta que filtra con clic: el texto, la pista y, si hay filtro, el botón para quitarlo.
function dVpSubFiltro(texto, pista, campo) {
  return escHtml(texto) + ' · ' + pista + (dVpVista[campo]
    ? ' <button type="button" class="vp-sel-quitar" data-campo="' + campo + '" onclick="dVpQuitarFiltro(this.dataset.campo, this)">✕ Quitar filtro</button>'
    : '');
}

// ── Comparación: formatos ──
// Variación en %, con flecha y color. malo = true cuando subir es malo (devoluciones).
function dVpVarHtml(v, malo) {
  if (v == null || !isFinite(v)) return '<span class="vp-cero">—</span>';
  if (Math.abs(v) < 0.0005) return '<span class="vp-cero">= 0,0 %</span>';
  var bien = (v > 0) !== !!malo;
  return '<span class="' + (bien ? 'vp-sube' : 'vp-baja') + '">' + (v > 0 ? '▲ ' : '▼ ') + dVpPct(Math.abs(v)) + '</span>';
}
// Diferencia en pesos con signo y color (fmt: dVpMoney o dMoneyM).
function dVpDifHtml(d, fmt, malo) {
  if (!d || Math.abs(d) < 0.5) return '<span class="vp-cero">$0</span>';
  var bien = (d > 0) !== !!malo;
  return '<span class="' + (bien ? 'vp-sube' : 'vp-baja') + '">' + (d > 0 ? '+' : '−') + fmt(Math.abs(d)) + '</span>';
}
// Línea de la tarjeta: «▼ 21,3 % vs. 2025: $1.711 M».
function dVpKpiCmp(act, ant, anioAnt, fmt, malo) {
  var v = VentasParcelar.variacion(act, ant);
  return '<div class="kpi-delta vp-kpi-cmp">' + dVpVarHtml(v, malo) + ' <span class="vp-cmp-ant">vs. ' + anioAnt + ': ' + fmt(ant) + '</span></div>';
}
var DVP_EST_TXT = { ambos: 'Compró los dos años', nuevo: 'Nuevo', perdido: 'Dejó de comprar', ninguno: 'Sin facturas' };
var DVP_EST_TXT_PROD = { ambos: 'Vendido los dos años', nuevo: 'Nuevo', perdido: 'Sin ventas', ninguno: 'Sin facturas' };
function dVpEstHtml(r, anioAct, txt) {
  var t = (txt || DVP_EST_TXT)[r.estado] || '';
  if (r.estado === 'perdido') t += ' en ' + anioAct;
  if (r.estado === 'nuevo') t += ' en ' + anioAct;
  return '<span class="vp-est vp-est-' + r.estado + '">' + escHtml(t) + '</span>';
}

function dVpPintarKpis() {
  var el = document.getElementById('vp-kpis');
  if (!el || !dVpUltimo) return;
  if (dVpUltimo.cmp) { dVpPintarKpisCmp(el); return; }
  var t = dVpUltimo.res.total;
  el.innerHTML =
    kpiCard('', dMoneyM(t.neto), 'Venta neta', dVpMoney(t.neto) + ' · facturas − devoluciones (sin notas crédito)') +
    kpiCard('green', dMoneyM(t.facturado), 'Facturado', dVpNum(t.nFacturas, 0) + ' factura(s) · ticket promedio ' + (t.ticket == null ? '—' : dMoneyM(t.ticket))) +
    kpiCard('red', dMoneyM(t.devol), 'Devoluciones',
      dVpNum(t.nDev, 0) + ' devolución(es)' + (t.pctDevol == null ? '' : ' · ' + dVpPct(t.pctDevol) + ' de lo facturado')) +
    kpiCard('purple', dVpNum(t.clientes, 0), 'Clientes con compra', 'venta neta promedio por cliente ' + (t.netoPorCliente == null ? '—' : dMoneyM(t.netoPorCliente))) +
    kpiCard('teal', dVpNum(t.unidades, 0), 'Unidades vendidas (netas)', '+ ' + dVpNum(t.bonif, 0) + ' bonificadas · ' + dVpNum(t.productos, 0) + ' producto(s)') +
    kpiCard('orange', dVpNum(t.litros, 0), 'Litros vendidos (netos)', '+ ' + dVpNum(t.litrosBonif, 0) + ' L bonificados · solo productos con presentación en litros');
}

// Tarjetas comparando: el valor del año elegido y, debajo, la variación contra el año anterior (mismos meses y filtros).
function dVpPintarKpisCmp(el) {
  var u = dVpUltimo, t = u.cmp.act.total, a = u.cmp.ant.total, y = u.anioAnt;
  function card(cls, val, lbl, sub, cmp) {
    return '<div class="kpi ' + cls + '"><div class="kpi-val">' + val + '</div><div class="kpi-lbl">' + lbl + '</div>' +
      (sub ? '<div class="kpi-sub">' + sub + '</div>' : '') + cmp + '</div>';
  }
  var n0 = function(v) { return dVpNum(v, 0); };
  var opc = function(v, fmt) { return v == null ? '—' : fmt(v); };
  el.innerHTML =
    card('', dMoneyM(t.neto), 'Venta neta ' + u.anio, dVpMoney(t.neto) + ' · facturas − devoluciones (sin notas crédito)',
      dVpKpiCmp(t.neto, a.neto, y, dMoneyM)) +
    card('green', dMoneyM(t.facturado), 'Facturado ' + u.anio,
      n0(t.nFacturas) + ' factura(s) (' + n0(a.nFacturas) + ' en ' + y + ') · ticket ' + opc(t.ticket, dMoneyM) + ' (' + opc(a.ticket, dMoneyM) + ' en ' + y + ')',
      dVpKpiCmp(t.facturado, a.facturado, y, dMoneyM)) +
    card('red', dMoneyM(t.devol), 'Devoluciones ' + u.anio,
      n0(t.nDev) + ' devolución(es) (' + n0(a.nDev) + ' en ' + y + ') · ' + opc(t.pctDevol, dVpPct) + ' de lo facturado (' + opc(a.pctDevol, dVpPct) + ' en ' + y + ')',
      dVpKpiCmp(t.devol, a.devol, y, dMoneyM, true)) +
    card('purple', n0(t.clientes), 'Clientes con compra ' + u.anio,
      'venta neta por cliente ' + opc(t.netoPorCliente, dMoneyM) + ' (' + opc(a.netoPorCliente, dMoneyM) + ' en ' + y + ')',
      dVpKpiCmp(t.clientes, a.clientes, y, n0)) +
    card('teal', n0(t.unidades), 'Unidades vendidas (netas) ' + u.anio,
      '+ ' + n0(t.bonif) + ' bonificadas (' + n0(a.bonif) + ' en ' + y + ') · ' + n0(t.productos) + ' producto(s) (' + n0(a.productos) + ' en ' + y + ')',
      dVpKpiCmp(t.unidades, a.unidades, y, n0)) +
    card('orange', n0(t.litros), 'Litros vendidos (netos) ' + u.anio,
      '+ ' + n0(t.litrosBonif) + ' L bonificados (' + n0(a.litrosBonif) + ' en ' + y + ')',
      dVpKpiCmp(t.litros, a.litros, y, n0));
}

function dVpPintarMes() {
  var u = dVpUltimo;
  if (!u) return;
  if (u.cmp) { dVpPintarMesCmp(); return; }
  // Siempre todos los meses del rango, con los elegidos resaltados (así se pueden sumar más).
  var pm = u.res.porMesTodas, t = u.res.totalMeses, sel = dVpVista.meses;
  var elegido = function(r) { return sel.indexOf(r.mes) >= 0; };
  var cv = document.getElementById('cv-vp-mes');
  if (cv) cv.setAttribute('aria-label', 'Venta neta y facturado por mes');
  var sub = document.getElementById('vp-mes-sub');
  if (sub) sub.innerHTML = dVpSubMeses(pm.length + ' mes(es) · barras = venta neta · línea = facturado', sel.length);
  if (typeof dMixedChart === 'function') {
    dMixedChart('cv-vp-mes', pm.map(function(m) { return VentasParcelar.mesCorto(m.mes) + ' ' + m.mes.slice(2, 4); }), [
      { label: 'Venta neta', data: pm.map(function(m) { return Math.round(m.neto); }), color: DVP_COLORES[0], tipo: 'bar', activos: sel.length ? pm.map(elegido) : null },
      { label: 'Facturado', data: pm.map(function(m) { return Math.round(m.facturado); }), color: DVP_COLORES[1], tipo: 'line', fill: false }
    ], { yMoney: true, onClick: dVpClicMes(pm.map(function(m) { return m.mes; })) });
  }
  var cols = [
    { t: 'Mes', cls: 'vp-celda-chk', f: function(r) { return dVpCasilla('el mes ' + r.nombre, elegido(r)) + escHtml(r.nombre); },
      p: function(x) { return x.etiqueta ? escHtml(x.etiqueta) : 'TOTAL'; } },
    { t: 'Facturas', cls: 'num', f: function(r) { return dVpNum(r.nFacturas, 0); }, p: function(x) { return dVpNum(x.nFacturas, 0); } },
    { t: 'Clientes', cls: 'num', f: function(r) { return dVpNum(r.clientes, 0); }, p: function(x) { return dVpNum(x.clientes, 0); } },
    { t: 'Facturado', cls: 'num', f: function(r) { return dVpMoney(r.facturado); }, p: function(x) { return dVpMoney(x.facturado); } },
    { t: 'Devoluciones', cls: 'num', f: function(r) { return r.devol ? dVpMoney(-r.devol) : '—'; }, p: function(x) { return dVpMoney(-x.devol); } },
    { t: 'Venta neta', cls: 'num', f: function(r) { return '<b>' + dVpMoney(r.neto) + '</b>'; }, p: function(x) { return dVpMoney(x.neto); } },
    { t: 'Vs. mes anterior', cls: 'num', f: function(r) {
      if (r.varPct == null) return '—';
      return '<span class="' + (r.varPct < 0 ? 'vp-baja' : 'vp-sube') + '">' + (r.varPct < 0 ? '▼ ' : '▲ ') + dVpPct(Math.abs(r.varPct)) + '</span>';
    } },
    { t: 'Unidades', cls: 'num', f: function(r) { return dVpNum(r.unidades, 0); }, p: function(x) { return dVpNum(x.unidades, 0); } },
    { t: 'Litros', cls: 'num', f: function(r) { return dVpNum(r.litros, 0); }, p: function(x) { return dVpNum(x.litros, 0); } }
  ];
  var pieSel = sel.length && pm.length > 1 ? Object.assign({}, u.res.total, { etiqueta: 'SELECCIÓN (' + sel.length + ')' }) : null;
  document.getElementById('vp-mes-tabla').innerHTML = dVpTabla(cols, pm, t, {
    pie2: pieSel,
    filaAttrs: function(r) { return dVpFilaFiltroAttrs('meses', r, elegido(r), true, sel.length); }
  });
}

// Mes a mes comparando: barras de la venta neta de cada año y tabla con la variación del mes y la acumulada.
function dVpPintarMesCmp() {
  var u = dVpUltimo, c = u.cmp, pm = c.porMesTodas, y = u.anioAnt, ya = u.anio;
  var t = c.act.totalMeses, a = c.ant.totalMeses, sel = dVpVista.meses;
  var elegido = function(r) { return sel.indexOf(r.mes) >= 0; };
  var activos = sel.length ? pm.map(elegido) : null;
  var sub = document.getElementById('vp-mes-sub');
  if (sub) sub.innerHTML = dVpSubMeses(pm.length + ' mes(es) · barras = venta neta de ' + ya + ' y de ' + y + ' (mismos meses)', sel.length);
  var cv = document.getElementById('cv-vp-mes');
  if (cv) cv.setAttribute('aria-label', 'Venta neta por mes, ' + ya + ' contra ' + y);
  if (typeof dMixedChart === 'function') {
    dMixedChart('cv-vp-mes', pm.map(function(m) { return VentasParcelar.mesCorto(m.mes); }), [
      { label: 'Venta neta ' + y, data: pm.map(function(m) { return Math.round(m.netoAnt); }), color: DVP_COLOR_ANT, tipo: 'bar', activos: activos },
      { label: 'Venta neta ' + ya, data: pm.map(function(m) { return Math.round(m.neto); }), color: DVP_COLORES[0], tipo: 'bar', activos: activos }
    ], { yMoney: true, onClick: dVpClicMes(pm.map(function(m) { return m.mes; })) });
  }
  var ultimo = pm.length ? pm[pm.length - 1] : null;
  var tot = { netoAnt: a.neto, neto: t.neto, dif: t.neto - a.neto, var: VentasParcelar.variacion(t.neto, a.neto),
    facturadoAnt: a.facturado, facturado: t.facturado, clientesAnt: a.clientes, clientes: t.clientes,
    acumAnt: ultimo ? ultimo.acumAnt : null, acum: ultimo ? ultimo.acum : null, varAcum: ultimo ? ultimo.varAcum : null };
  // Con meses elegidos, segunda fila de pie con lo de la selección (sin acumulado, que es el del rango).
  var ts = c.act.total, as = c.ant.total;
  var pieSel = sel.length && pm.length > 1 ? { etiqueta: 'SELECCIÓN (' + sel.length + ')', netoAnt: as.neto, neto: ts.neto, dif: ts.neto - as.neto,
    var: VentasParcelar.variacion(ts.neto, as.neto), facturadoAnt: as.facturado, facturado: ts.facturado, clientesAnt: as.clientes, clientes: ts.clientes } : null;
  var cols = [
    { t: 'Mes', cls: 'vp-celda-chk', f: function(r) { return dVpCasilla('el mes ' + r.nombre, elegido(r)) + escHtml(r.nombre); },
      p: function(x) { return x.etiqueta ? escHtml(x.etiqueta) : 'TOTAL'; } },
    { t: 'Facturado ' + y, cls: 'num', f: function(r) { return dVpMoney(r.ant.facturado); }, p: function(x) { return dVpMoney(x.facturadoAnt); } },
    { t: 'Facturado ' + ya, cls: 'num', f: function(r) { return dVpMoney(r.act.facturado); }, p: function(x) { return dVpMoney(x.facturado); } },
    { t: 'Venta neta ' + y, cls: 'num', f: function(r) { return dVpMoney(r.netoAnt); }, p: function(x) { return dVpMoney(x.netoAnt); } },
    { t: 'Venta neta ' + ya, cls: 'num', f: function(r) { return '<b>' + dVpMoney(r.neto) + '</b>'; }, p: function(x) { return dVpMoney(x.neto); } },
    { t: 'Diferencia', cls: 'num', f: function(r) { return dVpDifHtml(r.dif, dVpMoney); }, p: function(x) { return dVpDifHtml(x.dif, dVpMoney); } },
    { t: 'Var. %', cls: 'num', f: function(r) { return dVpVarHtml(r.var); }, p: function(x) { return dVpVarHtml(x.var); } },
    { t: 'Acumulado ' + y, cls: 'num', f: function(r) { return dVpMoney(r.acumAnt); }, p: function(x) { return x.acumAnt != null ? dVpMoney(x.acumAnt) : ''; } },
    { t: 'Acumulado ' + ya, cls: 'num', f: function(r) { return dVpMoney(r.acum); }, p: function(x) { return x.acum != null ? dVpMoney(x.acum) : ''; } },
    { t: 'Var. acum.', cls: 'num', f: function(r) { return dVpVarHtml(r.varAcum); }, p: function(x) { return x.acum != null ? dVpVarHtml(x.varAcum) : ''; } },
    { t: 'Clientes ' + y, cls: 'num', f: function(r) { return dVpNum(r.ant.clientes, 0); }, p: function(x) { return dVpNum(x.clientesAnt, 0); } },
    { t: 'Clientes ' + ya, cls: 'num', f: function(r) { return dVpNum(r.act.clientes, 0); }, p: function(x) { return dVpNum(x.clientes, 0); } }
  ];
  document.getElementById('vp-mes-tabla').innerHTML = dVpTabla(cols, pm, tot, { cls: 'vp-cmp-tabla', pie2: pieSel,
    filaAttrs: function(r) { return dVpFilaFiltroAttrs('meses', r, elegido(r), true, sel.length); } });
}

// cols: [{ t, cls, f(fila) → html, p(total) → html, k (clave de orden) }]
function dVpTabla(cols, filas, pie, opts) {
  opts = opts || {};
  var thead = '<thead><tr>' + cols.map(function(c) {
    var cls = (c.cls || '') + (c.k && opts.orden ? ' vp-th' : '');
    var flecha = c.k && opts.orden && opts.orden.k === c.k ? (opts.orden.dir < 0 ? ' ▼' : ' ▲') : '';
    var on = c.k && opts.onSort ? ' onclick="' + opts.onSort + '(\'' + c.k + '\')" title="Ordenar"' : '';
    var fil = '';
    if (c.fil && opts.colFil) {
      var act = !!(dVpVista[DVP_COLFIL[opts.colFil].estado] || {})[c.fil];
      fil = ' <button type="button" class="vp-colfil-btn' + (act ? ' activo' : '') + '" data-tabla="' + opts.colFil + '" data-campo="' + c.fil + '"' +
        ' onclick="event.stopPropagation(); dVpColFilAbrir(\'' + opts.colFil + '\', \'' + c.fil + '\', this)"' +
        ' title="' + (act ? 'Filtro activo: cambiar o quitar' : 'Filtrar esta columna') + '" aria-label="Filtrar ' + escHtml(String(c.t).replace(/<[^>]*>/g, '')) + '"' +
        ' aria-haspopup="dialog">' + (act ? '⏷' : '▾') + '</button>';
    }
    return '<th class="' + cls + '"' + on + '>' + c.t + flecha + fil + '</th>';
  }).join('') + '</tr></thead>';
  var clsT = 'mini-table vp-table' + (opts.cls ? ' ' + opts.cls : '');
  if (!filas.length) {
    return '<table class="' + clsT + '">' + thead + '<tbody><tr><td colspan="' + cols.length + '" class="vp-vacio">Sin datos con estos filtros</td></tr></tbody></table>';
  }
  var cuerpo = filas.map(function(r) {
    var attrs = opts.filaAttrs ? opts.filaAttrs(r) : '';
    return '<tr' + attrs + '>' + cols.map(function(c) { return '<td class="' + (c.cls || '') + '">' + c.f(r) + '</td>'; }).join('') + '</tr>';
  }).join('');
  var filaPie = function(p, extra) {
    return '<tr class="vp-total' + (extra || '') + '">' + cols.map(function(c) { return '<td class="' + (c.cls || '') + '">' + (c.p ? c.p(p) : '') + '</td>'; }).join('') + '</tr>';
  };
  // opts.pie2: segunda fila de pie (p. ej. «SELECCIÓN» de las zonas elegidas); solo si hay una primera.
  var pieH = pie ? filaPie(pie) + (opts.pie2 ? filaPie(opts.pie2, ' vp-total-sel') : '') : '';
  return '<table class="' + clsT + '">' + thead + '<tbody>' + cuerpo + pieH + '</tbody></table>';
}

var DVP_DIMS = {
  vendedor: { lista: 'porVendedor', id: 'vp-vend', titulo: 'Vendedor' },
  // Zona: se pueden elegir VARIAS (multi). Su tabla sigue mostrando TODAS las zonas (porZonaTodas: sin el filtro de zona) con las elegidas
  // marcadas; así se pueden sumar más. El pie trae el total de todas las zonas y, si hay selección, una fila «SELECCIÓN (n)».
  zona: { lista: 'porZonaTodas', id: 'vp-zona', titulo: 'Zona', multi: true },
  unidad: { lista: 'porUnidad', id: 'vp-unidad', titulo: 'Unidad de negocio' },
  clasif: { lista: 'porClasif', id: 'vp-clasif', titulo: 'Clasificación' }
};

// Subtítulo de la tarjeta «Por zona»: cuántas zonas hay y, si hay selección, cuántas y el botón para quitarla.
function dVpSubZonas(n, nSel) {
  return n + ' · clic en las zonas que quieras ver' + (nSel
    ? ' · <b>' + nSel + ' elegida' + (nSel === 1 ? '' : 's') + '</b> <button type="button" class="vp-sel-quitar" onclick="dVpQuitarZonas(this)">✕ Quitar selección</button>'
    : '');
}
// Atributos de una fila que filtra al hacer clic. multi: la fila suma o quita su zona de la selección (nSel = cuántas hay elegidas).
function dVpFilaFiltroAttrs(campo, r, activa, multi, nSel) {
  var tit = multi
    ? (activa ? 'Quitar «' + r.nombre + '» de la selección'
      : nSel ? 'Sumar «' + r.nombre + '» a la selección' : 'Ver solo ' + r.nombre + (campo === 'meses' ? ' (clic en otros meses para sumarlos)' : ' (clic en otras zonas para sumarlas)'))
    : (activa ? 'Quitar el filtro' : 'Ver solo ' + r.nombre);
  return ' class="vp-fila-filtro' + (activa ? ' activa' : '') + '" data-campo="' + campo + '" data-valor="' + escHtml(r.clave) +
    '" onclick="dVpFiltrarPor(this.dataset.campo, this.dataset.valor, this)" title="' + escHtml(tit) + '"';
}
// Casilla de una zona o de un mes (solo visual: el clic lo recoge la fila).
function dVpCasilla(que, activa) {
  return '<input type="checkbox" class="vp-chk" aria-label="Elegir ' + escHtml(que) + '"' + (activa ? ' checked' : '') + '> ';
}
function dVpCasillaZona(r, activa) { return dVpCasilla('la zona ' + r.nombre, activa); }

function dVpPintarDim(campo) {
  var u = dVpUltimo, D = DVP_DIMS[campo];
  var el = document.getElementById(D.id);
  if (!el || !u) return;
  if (u.cmp) { dVpPintarDimCmp(campo, el); return; }
  var filas = u.res[D.lista], t = u.res.total;
  var multi = !!D.multi, zsel = multi ? VentasParcelar.listaFiltro(dVpVista[campo]) : [];
  var tUni = multi ? u.res.totalZonas : t;   // total de lo que muestra la tabla (todas las zonas)
  var esActiva = function(r) { return multi ? zsel.indexOf(r.clave) >= 0 : dVpVista[campo] === r.clave; };
  var mx = Math.max.apply(null, filas.map(function(r) { return Math.max(0, r.neto); }).concat([1]));
  var sub = document.getElementById(D.id + '-sub');
  if (sub) {
    if (multi) sub.innerHTML = dVpSubZonas(filas.length, zsel.length);
    else sub.textContent = filas.length + ' · clic en una fila para filtrar';
  }
  var esUnidad = campo === 'unidad';
  var todasUnidades = u.opciones.unidades;
  var cols = [
    { t: D.titulo, cls: multi ? 'vp-celda-chk' : '', f: function(r) {
      var punto = esUnidad ? '<span class="vp-dot" style="background:' + dVpColorUnidad(r.nombre, todasUnidades) + '"></span>' : '';
      return (multi ? dVpCasillaZona(r, esActiva(r)) : '') + punto + '<span class="vp-nombre" title="' + escHtml(r.nombre) + '">' + escHtml(r.nombre) + '</span>';
    }, p: function(x) { return x.etiqueta ? escHtml(x.etiqueta) : 'TOTAL'; } },
    { t: 'Venta neta', cls: 'num vp-col-neto', f: function(r) {
      var w = Math.max(0, r.neto) / mx * 100;
      return '<b>' + dVpMoney(r.neto) + '</b><div class="vp-bar"><span style="width:' + w.toFixed(1) + '%;background:' +
        (esUnidad ? dVpColorUnidad(r.nombre, todasUnidades) : DVP_COLOR_BARRA) + '"></span></div>';
    }, p: function(x) { return dVpMoney(x.neto); } },
    { t: '%', cls: 'num', f: function(r) { return dVpPct(r.pct); }, p: function(x) { return x.pctPie !== undefined ? dVpPct(x.pctPie) : '100,0 %'; } },
    { t: 'Clientes', cls: 'num', f: function(r) { return dVpNum(r.clientes, 0); }, p: function(x) { return dVpNum(x.clientes, 0); } },
    { t: 'Facturas', cls: 'num', f: function(r) { return dVpNum(r.nFacturas, 0); }, p: function(x) { return dVpNum(x.nFacturas, 0); } },
    { t: 'Devoluciones', cls: 'num', f: function(r) {
      return r.devol ? dVpMoney(-r.devol) + (r.pctDevol == null ? '' : '<div class="vp-sub" title="Devoluciones sobre lo facturado">' + dVpPct(r.pctDevol) + ' de lo fact.</div>') : '—';
    }, p: function(x) { return dVpMoney(-x.devol); } }
  ];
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
  // Con zonas elegidas, segunda fila de pie con lo de la selección (su % es sobre el total de todas las zonas).
  var pieSel = multi && zsel.length && filas.length > 1
    ? Object.assign({}, t, { etiqueta: 'SELECCIÓN (' + zsel.length + ')', pctPie: tUni.neto ? t.neto / tUni.neto : null }) : null;
  html += dVpTabla(cols, filas, filas.length > 1 ? tUni : null, {
    pie2: pieSel,
    filaAttrs: function(r) { return dVpFilaFiltroAttrs(campo, r, esActiva(r), multi, zsel.length); }
  });
  el.innerHTML = html;
}

// Vendedor / zona / unidad / clasificación comparando: venta neta de cada año, diferencia y variación. Clic en una fila filtra (los dos años).
function dVpPintarDimCmp(campo, el) {
  var u = dVpUltimo, D = DVP_DIMS[campo], c = u.cmp, y = u.anioAnt, ya = u.anio;
  var filas = c[D.lista];
  var t = c.act.total, a = c.ant.total;   // lo elegido (con los filtros)
  var multi = !!D.multi, zsel = multi ? VentasParcelar.listaFiltro(dVpVista[campo]) : [];
  var tUni = multi ? c.act.totalZonas : t, aUni = multi ? c.ant.totalZonas : a;   // total de lo que muestra la tabla (todas las zonas)
  var esActiva = function(r) { return multi ? zsel.indexOf(r.clave) >= 0 : dVpVista[campo] === r.clave; };
  var mx = Math.max.apply(null, filas.map(function(r) { return Math.max(0, r.neto, r.netoAnt); }).concat([1]));
  var sub = document.getElementById(D.id + '-sub');
  if (sub) {
    if (multi) sub.innerHTML = dVpSubZonas(filas.length, zsel.length);
    else sub.textContent = filas.length + ' · clic en una fila para filtrar';
  }
  var esUnidad = campo === 'unidad';
  var todasUnidades = u.opciones.unidades;
  var color = function(r) { return esUnidad ? dVpColorUnidad(r.nombre, todasUnidades) : DVP_COLOR_BARRA; };
  var barra = function(v, col) {
    return '<div class="vp-bar"><span style="width:' + (Math.max(0, v) / mx * 100).toFixed(1) + '%;background:' + col + '"></span></div>';
  };
  var cols = [
    { t: D.titulo, cls: multi ? 'vp-celda-chk' : '', f: function(r) {
      var punto = esUnidad ? '<span class="vp-dot" style="background:' + color(r) + '"></span>' : '';
      var est = r.estado === 'ambos' ? '' : '<div class="vp-sub">' + dVpEstHtml(r, ya, { nuevo: 'Nuevo', perdido: 'Sin ventas', ninguno: 'Sin facturas' }) + '</div>';
      return (multi ? dVpCasillaZona(r, esActiva(r)) : '') + punto + '<span class="vp-nombre" title="' + escHtml(r.nombre) + '">' + escHtml(r.nombre) + '</span>' + est;
    }, p: function(x) { return x.etiqueta ? escHtml(x.etiqueta) : 'TOTAL'; } },
    { t: 'Venta neta ' + y, cls: 'num vp-col-cmp', f: function(r) {
      return '<span title="' + dVpMoney(r.netoAnt) + '">' + (r.ant ? dMoneyM(r.netoAnt) : '—') + '</span>' + barra(r.netoAnt, DVP_COLOR_ANT);
    }, p: function(x) { return '<span title="' + dVpMoney(x.netoAnt) + '">' + dMoneyM(x.netoAnt) + '</span>'; } },
    { t: 'Venta neta ' + ya, cls: 'num vp-col-cmp', f: function(r) {
      return '<b title="' + dVpMoney(r.neto) + '">' + (r.act ? dMoneyM(r.neto) : '—') + '</b>' + barra(r.neto, color(r));
    }, p: function(x) { return '<span title="' + dVpMoney(x.neto) + '">' + dMoneyM(x.neto) + '</span>'; } },
    { t: 'Diferencia', cls: 'num', f: function(r) { return '<span title="' + dVpMoney(r.dif) + '">' + dVpDifHtml(r.dif, dMoneyM) + '</span>'; },
      p: function(x) { return dVpDifHtml(x.dif, dMoneyM); } },
    { t: 'Var. %', cls: 'num', f: function(r) { return dVpVarHtml(r.var); }, p: function(x) { return dVpVarHtml(x.var); } }
  ];
  var html = '';
  if (esUnidad && filas.length) {
    var seg = function(k, anio) {
      var pos = filas.filter(function(r) { return r[k] > 0; });
      var suma = pos.reduce(function(s, r) { return s + r[k]; }, 0);
      if (!suma) return '';
      return '<div class="vp-seg-fila"><span class="vp-seg-anio">' + anio + '</span><div class="seg-bar">' + pos.map(function(r) {
        var w = r[k] / suma * 100;
        return '<div class="seg" title="' + escHtml(anio + ' · ' + r.nombre + ': ' + dVpMoney(r[k]) + ' (' + dVpPct(r[k] / suma) + ' de lo positivo)') + '" style="width:' + w.toFixed(2) +
          '%;background:' + color(r) + '">' + (w >= 9 ? Math.round(w) + '%' : '') + '</div>';
      }).join('') + '</div></div>';
    };
    html += '<div class="vp-seg">' + seg('netoAnt', y) + seg('neto', ya) + '</div>';
  }
  var pie = function(tt, aa, extra) {
    return Object.assign({ netoAnt: aa.neto, neto: tt.neto, dif: tt.neto - aa.neto, var: VentasParcelar.variacion(tt.neto, aa.neto) }, extra || {});
  };
  // Con zonas elegidas, segunda fila de pie con lo de la selección.
  var pieSel = multi && zsel.length && filas.length > 1 ? pie(t, a, { etiqueta: 'SELECCIÓN (' + zsel.length + ')' }) : null;
  html += dVpTabla(cols, filas, filas.length > 1 ? pie(tUni, aUni) : null, {
    pie2: pieSel,
    filaAttrs: function(r) { return dVpFilaFiltroAttrs(campo, r, esActiva(r), multi, zsel.length); }
  });
  el.innerHTML = html;
}

function dVpPintarVendMes() {
  var u = dVpUltimo, el = document.getElementById('vp-vendmes');
  if (!el || !u) return;
  var subVM = document.getElementById('vp-vendmes-sub');
  var sel = dVpVista.meses;
  if (subVM) subVM.innerHTML = dVpSubFiltro('millones de pesos · pasa el cursor para ver el valor exacto' +
    (u.cmp ? ' · solo ' + u.anio + ' (la comparación por vendedor está arriba)' : ''), 'clic en un vendedor o en un mes para filtrar', 'vendedor') +
    (sel.length ? ' <button type="button" class="vp-sel-quitar" onclick="dVpQuitarMeses(this)">✕ Quitar meses</button>' : '');
  var meses = u.res.mesesRango, vs = u.res.matriz, t = u.res.total;
  if (!vs.length) { el.innerHTML = '<div class="vp-vacio">Sin datos con estos filtros</div>'; return; }
  var totMes = {};
  u.res.porMesTodas.forEach(function(m) { totMes[m.mes] = m.neto; });
  var on = function(m) { return sel.indexOf(m) >= 0; };
  var clsMes = function(m) { return 'num' + (!sel.length ? '' : on(m) ? ' vp-mes-on' : ' vp-mes-off'); };
  var celda = function(v) { return v ? '<span title="' + dVpMoney(v) + '">' + dMoneyM(v) + '</span>' : '<span class="vp-cero">—</span>'; };
  var h = '<table class="mini-table vp-table vp-matriz"><thead><tr><th>Vendedor</th>' +
    meses.map(function(m) {
      return '<th class="' + clsMes(m) + ' vp-mes-col" data-valor="' + m + '" onclick="dVpFiltrarPor(\'meses\', this.dataset.valor, this)" title="' +
        escHtml((on(m) ? 'Quitar ' : sel.length ? 'Sumar ' : 'Ver solo ') + VentasParcelar.mesTxt(m)) + '">' + VentasParcelar.mesCorto(m) + '</th>';
    }).join('') + '<th class="num">' + (sel.length ? 'Selección' : 'Total') + '</th></tr></thead><tbody>';
  vs.forEach(function(v) {
    h += '<tr' + dVpFilaFiltroAttrs('vendedor', v, dVpVista.vendedor === v.clave) + '><td><span class="vp-nombre" title="' + escHtml(v.nombre) + '">' + escHtml(v.nombre) + '</span></td>' +
      meses.map(function(m) { return '<td class="' + clsMes(m) + '">' + celda(v.porMes[m] || 0) + '</td>'; }).join('') +
      '<td class="num"><b>' + celda(v.neto) + '</b></td></tr>';
  });
  h += '<tr class="vp-total"><td>TOTAL</td>' + meses.map(function(m) { return '<td class="' + clsMes(m) + '">' + celda(totMes[m] || 0) + '</td>'; }).join('') +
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

// ── Clientes y productos comparando: estado (nuevo / dejó de comprar / repite) ──
var DVP_COLS_CMP_CLI = ['nombre', 'vendedor', 'zona', 'netoAnt', 'neto', 'dif', 'var', 'estado', 'ultFecha'];
var DVP_COLS_CMP_PROD = ['nombre', 'unidad', 'clasif', 'undAnt', 'unidades', 'varUnd', 'netoAnt', 'neto', 'dif', 'var', 'estado'];
var DVP_COLS_CLI = ['nombre', 'vendedor', 'zona', 'nFacturas', 'facturado', 'devol', 'neto', 'pct', 'ultFecha', 'nMeses'];
var DVP_COLS_PROD = ['nombre', 'unidad', 'clasif', 'unidades', 'litros', 'neto', 'pct', 'precioProm', 'clientes'];

function dVpFiltroEstado(lista, est) {
  if (!est) return lista;
  return lista.filter(function(r) { return est === 'crece' || est === 'cae' ? r.tendencia === est : r.estado === est; });
}
// Selector de estado + resumen con chips clicables. tipo: 'cli' | 'prod'. Fuera de la comparación los oculta.
function dVpPintarEstados(tipo) {
  var u = dVpUltimo, sel = document.getElementById('vp-' + tipo + '-estado'), res = document.getElementById('vp-' + tipo + '-resumen');
  if (!sel || !res) return;
  if (!u || !u.cmp) { sel.style.display = 'none'; res.innerHTML = ''; res.style.display = 'none'; return; }
  var esCli = tipo === 'cli', R = esCli ? u.cmp.resumenCli : u.cmp.resumenProd, y = u.anioAnt, ya = u.anio;
  var est = esCli ? dVpVista.cliEst : dVpVista.prodEst;
  var ops = [
    ['', 'Todos'],
    ['ambos', (esCli ? 'Compraron' : 'Vendidos') + ' los dos años (' + R.ambos.n + ')'],
    ['crece', '— de ellos, crecieron (' + R.crece.n + ')'],
    ['cae', '— de ellos, cayeron (' + R.cae.n + ')'],
    ['nuevo', 'Nuevos en ' + ya + ' (' + R.nuevo.n + ')'],
    ['perdido', (esCli ? 'Dejaron de comprar en ' : 'Sin ventas en ') + ya + ' (' + R.perdido.n + ')']
  ];
  if (R.ninguno.n || est === 'ninguno') ops.push(['ninguno', 'Sin facturas en ninguno (' + R.ninguno.n + ')']);
  sel.innerHTML = ops.map(function(o) { return '<option value="' + o[0] + '"' + (o[0] === est ? ' selected' : '') + '>' + escHtml(o[1]) + '</option>'; }).join('');
  sel.style.display = '';
  var chip = function(k, txt, detalle) {
    return '<button type="button" class="vp-chipcmp vp-chipcmp-' + k + (est === k ? ' activa' : '') + '" onclick="dVpEstado(\'' + tipo + '\', \'' + k + '\')" title="' +
      (est === k ? 'Quitar el filtro' : 'Ver solo estos') + '"><b>' + escHtml(txt) + '</b> ' + detalle + '</button>';
  };
  res.innerHTML =
    chip('ambos', (esCli ? 'Compraron los dos años: ' : 'Vendidos los dos años: ') + R.ambos.n, '· ' + dMoneyM(R.ambos.netoAnt) + ' → ' + dMoneyM(R.ambos.neto)) +
    chip('crece', 'Crecieron: ' + R.crece.n, '· ' + dVpDifHtml(R.crece.neto - R.crece.netoAnt, dMoneyM)) +
    chip('cae', 'Cayeron: ' + R.cae.n, '· ' + dVpDifHtml(R.cae.neto - R.cae.netoAnt, dMoneyM)) +
    chip('nuevo', 'Nuevos en ' + ya + ': ' + R.nuevo.n, '· ' + dMoneyM(R.nuevo.neto) + ' en ' + ya) +
    chip('perdido', (esCli ? 'Dejaron de comprar: ' : 'Sin ventas en ' + ya + ': ') + R.perdido.n, '· tenían ' + dMoneyM(R.perdido.netoAnt) + ' en ' + y);
  res.style.display = '';
}
// Chip: activa ese estado (otro clic lo quita). Selector: toma el valor tal cual.
function dVpEstado(tipo, k, desdeSelector) {
  var campo = tipo === 'cli' ? 'cliEst' : 'prodEst';
  dVpVista[campo] = desdeSelector ? (k || '') : (dVpVista[campo] === k ? '' : (k || ''));
  if (tipo === 'cli') dVpPintarClientes(); else dVpPintarProductos();
}

// Atributos de las filas de las tablas de clientes y de productos (sirven con y sin comparación).
function dVpFilaCliente(r) { return dVpFilaFiltroAttrs('cliente', r, dVpVista.cliente === r.clave); }
function dVpFilaProducto(r) { return dVpFilaFiltroAttrs('producto', r, dVpVista.producto === r.clave); }

function dVpPintarClientesCmp(el) {
  var u = dVpUltimo, c = u.cmp, y = u.anioAnt, ya = u.anio;
  if (DVP_COLS_CMP_CLI.indexOf(dVpVista.ordCli) < 0) { dVpVista.ordCli = 'neto'; dVpVista.dirCli = -1; }
  dVpPintarEstados('cli');
  var q = (document.getElementById('vp-cli-q') || {}).value || '';
  var base = dVpFiltroEstado(c.porCliente, dVpVista.cliEst);
  var lista = dVpOrdenarLista(dVpBuscar(base, q, ['nombre', 'vendedor', 'zona']), dVpVista.ordCli, dVpVista.dirCli);
  var sub = document.getElementById('vp-cli-sub');
  if (sub) sub.innerHTML = dVpSubFiltro((q || dVpVista.cliEst ? lista.length + ' de ' : '') + c.porCliente.length + ' cliente(s) en ' + y + ' o ' + ya,
    'clic en un cliente para filtrar', 'cliente');
  var cols = [
    { t: 'Cliente', k: 'nombre', f: function(r) { return '<span class="vp-nombre vp-ancho" title="' + escHtml(r.nombre) + '">' + escHtml(r.nombre) + '</span>'; } },
    { t: 'Vendedor', k: 'vendedor', f: function(r) { return '<span class="vp-nombre" title="' + escHtml(r.vendedor) + '">' + escHtml(r.vendedor) + '</span>'; } },
    { t: 'Zona', k: 'zona', f: function(r) { return escHtml(r.zona); } },
    { t: 'Venta neta ' + y, k: 'netoAnt', cls: 'num', f: function(r) { return r.ant ? dVpMoney(r.netoAnt) : '—'; } },
    { t: 'Venta neta ' + ya, k: 'neto', cls: 'num', f: function(r) { return '<b>' + (r.act ? dVpMoney(r.neto) : '—') + '</b>'; } },
    { t: 'Diferencia', k: 'dif', cls: 'num', f: function(r) { return dVpDifHtml(r.dif, dVpMoney); } },
    { t: 'Var. %', k: 'var', cls: 'num', f: function(r) { return dVpVarHtml(r.var); } },
    { t: 'Estado', k: 'estado', f: function(r) { return dVpEstHtml(r, ya); } },
    { t: 'Última compra', k: 'ultFecha', cls: 'num', f: function(r) { return r.ultFecha ? escHtml(fmtDate(r.ultFecha)) : '—'; } }
  ];
  el.innerHTML = dVpTabla(cols, lista, null, { orden: { k: dVpVista.ordCli, dir: dVpVista.dirCli }, onSort: 'dVpOrdenCli', cls: 'vp-cmp-tabla',
    filaAttrs: dVpFilaCliente });
}

function dVpPintarProductosCmp(el) {
  var u = dVpUltimo, c = u.cmp, y = u.anioAnt, ya = u.anio;
  if (DVP_COLS_CMP_PROD.indexOf(dVpVista.ordProd) < 0) { dVpVista.ordProd = 'neto'; dVpVista.dirProd = -1; }
  dVpPintarEstados('prod');
  var q = (document.getElementById('vp-prod-q') || {}).value || '';
  var base = dVpBuscar(dVpFiltroEstado(c.porProducto, dVpVista.prodEst), q, ['nombre', 'unidad', 'clasif']);
  dVpProdBase = base;
  var filtrada = dVpColFilAplicar(base, dVpVista.prodCol);
  var hayCol = dVpColFilHay('prod');
  dVpPintarLinea(filtrada, !!(q || dVpVista.prodEst || hayCol), { act: c.act.total.neto, ant: c.ant.total.neto, anioAct: ya, anioAnt: y });
  var lista = dVpOrdenarLista(filtrada, dVpVista.ordProd, dVpVista.dirProd);
  var sub = document.getElementById('vp-prod-sub');
  if (sub) sub.innerHTML = dVpSubFiltro((q || dVpVista.prodEst || hayCol ? lista.length + ' de ' : '') + c.porProducto.length + ' producto(s) en ' + y + ' o ' + ya,
    'clic en un producto para filtrar', 'producto');
  var cols = [
    { t: 'Producto', k: 'nombre', fil: 'nombre', f: function(r) { return '<span class="vp-nombre vp-ancho" title="' + escHtml(r.nombre) + '">' + escHtml(r.nombre) + '</span>'; } },
    { t: 'Unidad', k: 'unidad', fil: 'unidad', f: function(r) { return escHtml(r.unidad); } },
    { t: 'Clasificación', k: 'clasif', fil: 'clasif', f: function(r) { return escHtml(r.clasif); } },
    { t: 'Und. ' + y, k: 'undAnt', cls: 'num', f: function(r) { return r.ant ? dVpNum(r.undAnt, 0) : '—'; } },
    { t: 'Und. ' + ya, k: 'unidades', cls: 'num', f: function(r) { return r.act ? dVpNum(r.unidades, 0) : '—'; } },
    { t: 'Var. und.', k: 'varUnd', cls: 'num', f: function(r) { return dVpVarHtml(r.varUnd); } },
    { t: 'Venta neta ' + y, k: 'netoAnt', cls: 'num', f: function(r) { return r.ant ? dVpMoney(r.netoAnt) : '—'; } },
    { t: 'Venta neta ' + ya, k: 'neto', cls: 'num', f: function(r) { return '<b>' + (r.act ? dVpMoney(r.neto) : '—') + '</b>'; } },
    { t: 'Diferencia', k: 'dif', cls: 'num', f: function(r) { return dVpDifHtml(r.dif, dVpMoney); } },
    { t: 'Var. %', k: 'var', cls: 'num', f: function(r) { return dVpVarHtml(r.var); } },
    { t: 'Estado', k: 'estado', fil: 'estado', f: function(r) { return dVpEstHtml(r, ya, DVP_EST_TXT_PROD); } }
  ];
  el.innerHTML = dVpTabla(cols, lista, null, { orden: { k: dVpVista.ordProd, dir: dVpVista.dirProd }, onSort: 'dVpOrdenProd', cls: 'vp-cmp-tabla', colFil: 'prod',
    filaAttrs: dVpFilaProducto });
  dVpColFilBoton('prod');
}

function dVpPintarClientes() {
  var u = dVpUltimo, el = document.getElementById('vp-cli');
  if (!el || !u) return;
  if (u.cmp) { dVpPintarClientesCmp(el); return; }
  dVpPintarEstados('cli');
  if (DVP_COLS_CLI.indexOf(dVpVista.ordCli) < 0) { dVpVista.ordCli = 'neto'; dVpVista.dirCli = -1; }
  var q = (document.getElementById('vp-cli-q') || {}).value || '';
  var lista = dVpOrdenarLista(dVpBuscar(u.res.porCliente, q, ['nombre', 'vendedor', 'zona']), dVpVista.ordCli, dVpVista.dirCli);
  var sub = document.getElementById('vp-cli-sub');
  if (sub) sub.innerHTML = dVpSubFiltro((q ? lista.length + ' de ' : '') + u.res.porCliente.length + ' cliente(s)', 'clic en un cliente para filtrar', 'cliente');
  var cols = [
    { t: 'Cliente', k: 'nombre', f: function(r) { return '<span class="vp-nombre vp-ancho" title="' + escHtml(r.nombre) + '">' + escHtml(r.nombre) + '</span>'; } },
    { t: 'Vendedor', k: 'vendedor', f: function(r) { return '<span class="vp-nombre" title="' + escHtml(r.vendedor) + '">' + escHtml(r.vendedor) + '</span>'; } },
    { t: 'Zona', k: 'zona', f: function(r) { return escHtml(r.zona); } },
    { t: 'Facturas', k: 'nFacturas', cls: 'num', f: function(r) { return dVpNum(r.nFacturas, 0); } },
    { t: 'Facturado', k: 'facturado', cls: 'num', f: function(r) { return dVpMoney(r.facturado); } },
    { t: 'Devoluciones', k: 'devol', cls: 'num', f: function(r) { return r.devol ? dVpMoney(-r.devol) : '—'; } },
    { t: 'Venta neta', k: 'neto', cls: 'num', f: function(r) { return '<b>' + dVpMoney(r.neto) + '</b>'; } },
    { t: '%', k: 'pct', cls: 'num', f: function(r) { return dVpPct(r.pct); } },
    { t: 'Última compra', k: 'ultFecha', cls: 'num', f: function(r) { return r.ultFecha ? escHtml(fmtDate(r.ultFecha)) : '—'; } },
    { t: 'Meses con compra', k: 'nMeses', cls: 'num', f: function(r) { return dVpNum(r.nMeses, 0); } }
  ];
  el.innerHTML = dVpTabla(cols, lista, null, { orden: { k: dVpVista.ordCli, dir: dVpVista.dirCli }, onSort: 'dVpOrdenCli', filaAttrs: dVpFilaCliente });
}

function dVpPintarProductos() {
  var u = dVpUltimo, el = document.getElementById('vp-prod');
  if (!el || !u) return;
  if (u.cmp) { dVpPintarProductosCmp(el); return; }
  dVpPintarEstados('prod');
  if (DVP_COLS_PROD.indexOf(dVpVista.ordProd) < 0) { dVpVista.ordProd = 'neto'; dVpVista.dirProd = -1; }
  var q = (document.getElementById('vp-prod-q') || {}).value || '';
  var base = dVpBuscar(u.res.porProducto, q, ['nombre', 'unidad', 'clasif']);
  dVpProdBase = base;
  var filtrada = dVpColFilAplicar(base, dVpVista.prodCol);
  var hayCol = dVpColFilHay('prod');
  dVpPintarLinea(filtrada, !!(q || hayCol), { act: u.res.total.neto, anioAct: u.anio });
  var lista = dVpOrdenarLista(filtrada, dVpVista.ordProd, dVpVista.dirProd);
  var sub = document.getElementById('vp-prod-sub');
  if (sub) sub.innerHTML = dVpSubFiltro((q || hayCol ? lista.length + ' de ' : '') + u.res.porProducto.length + ' producto(s)', 'clic en un producto para filtrar', 'producto');
  var cols = [
    { t: 'Producto', k: 'nombre', fil: 'nombre', f: function(r) { return '<span class="vp-nombre vp-ancho" title="' + escHtml(r.nombre) + '">' + escHtml(r.nombre) + '</span>'; } },
    { t: 'Unidad', k: 'unidad', fil: 'unidad', f: function(r) { return escHtml(r.unidad); } },
    { t: 'Clasificación', k: 'clasif', fil: 'clasif', f: function(r) { return escHtml(r.clasif); } },
    { t: 'Und. vendidas', k: 'unidades', cls: 'num', f: function(r) { return dVpNum(r.unidades, 0); } },
    { t: 'Litros', k: 'litros', cls: 'num', f: function(r) { return r.litros ? dVpNum(r.litros, 2) : '—'; } },
    { t: 'Venta neta', k: 'neto', cls: 'num', f: function(r) { return '<b>' + dVpMoney(r.neto) + '</b>'; } },
    { t: '%', k: 'pct', cls: 'num', f: function(r) { return dVpPct(r.pct); } },
    { t: 'Precio prom.', k: 'precioProm', cls: 'num', f: function(r) { return r.precioProm == null ? '—' : dVpMoney(r.precioProm); } },
    { t: 'Clientes', k: 'clientes', cls: 'num', f: function(r) { return dVpNum(r.clientes, 0); } }
  ];
  el.innerHTML = dVpTabla(cols, lista, null, { orden: { k: dVpVista.ordProd, dir: dVpVista.dirProd }, onSort: 'dVpOrdenProd', colFil: 'prod', filaAttrs: dVpFilaProducto });
  dVpColFilBoton('prod');
}

// ── Filtros por columna tipo Excel (tabla de productos; pedido 2026-12-10) ──
// Un botón ▾ en Producto, Unidad, Clasificación y Estado abre una lista con casillas. Filtran SOLO la tabla (y su resumen por línea).
// Los valores que ofrece cada lista salen de las filas que dejan pasar la búsqueda, el estado y los filtros de las OTRAS columnas.
var DVP_COLFIL = {
  prod: { estado: 'prodCol', base: function() { return dVpProdBase || []; }, repintar: function() { dVpPintarProductos(); },
    titulos: { nombre: 'Producto', unidad: 'Unidad', clasif: 'Clasificación', estado: 'Estado' } }
};
var dVpProdBase = null;        // filas de productos tras la búsqueda y el estado, antes de los filtros de columna
var dVpColFil = null;          // lista abierta: { tabla, campo, vals: [{ v, n, on }], q, btn }
function dVpColValor(campo, r) {
  if (campo === 'estado') {
    var t = DVP_EST_TXT_PROD[r.estado] || '';
    return (r.estado === 'nuevo' || r.estado === 'perdido') && dVpUltimo ? t + ' en ' + dVpUltimo.anio : t;
  }
  return String(r[campo] == null ? '' : r[campo]);
}
function dVpColFilAplicar(lista, filtros, excepto) {
  var ks = Object.keys(filtros || {}).filter(function(k) { return k !== excepto && Array.isArray(filtros[k]); });
  if (!ks.length) return lista;
  var sets = ks.map(function(k) { var o = {}; filtros[k].forEach(function(v) { o[v] = 1; }); return o; });
  return lista.filter(function(r) { return ks.every(function(k, i) { return sets[i][dVpColValor(k, r)] === 1; }); });
}
function dVpColFilHay(tabla) {
  var f = dVpVista[DVP_COLFIL[tabla].estado] || {};
  return Object.keys(f).some(function(k) { return Array.isArray(f[k]); });
}
// Botón «Quitar filtros de columnas» de la barra de la tabla.
function dVpColFilBoton(tabla) {
  var b = document.getElementById('vp-' + tabla + '-colfil-limpiar');
  if (b) b.style.display = dVpColFilHay(tabla) ? '' : 'none';
}
function dVpColFilQuitarTodo(tabla) {
  dVpVista[DVP_COLFIL[tabla].estado] = {};
  dVpColFilCerrar();
  DVP_COLFIL[tabla].repintar();
}
function dVpColFilCerrar() {
  var p = document.getElementById('vp-colfil-pop');
  if (p) p.remove();
  var btn = dVpColFil && dVpColFil.btn;
  dVpColFil = null;
  document.removeEventListener('mousedown', dVpColFilFuera, true);
  document.removeEventListener('keydown', dVpColFilTecla, true);
  window.removeEventListener('resize', dVpColFilCerrar);
  window.removeEventListener('scroll', dVpColFilScroll, true);
  return btn;
}
function dVpColFilFuera(e) {
  var p = document.getElementById('vp-colfil-pop');
  if (p && !p.contains(e.target) && !(e.target.closest && e.target.closest('.vp-colfil-btn'))) dVpColFilCerrar();
}
function dVpColFilTecla(e) {
  if (e.key === 'Escape') { e.preventDefault(); var b = dVpColFilCerrar(); if (b && document.body.contains(b)) b.focus(); }
}
function dVpColFilScroll(e) {
  var p = document.getElementById('vp-colfil-pop');
  if (p && e.target !== p && !(e.target.nodeType === 1 && p.contains(e.target))) dVpColFilCerrar();
}
function dVpColFilAbrir(tabla, campo, btn) {
  if (dVpColFil && dVpColFil.tabla === tabla && dVpColFil.campo === campo) { dVpColFilCerrar(); return; }
  dVpColFilCerrar();
  var cfg = DVP_COLFIL[tabla], filtros = dVpVista[cfg.estado] || {}, sel = Array.isArray(filtros[campo]) ? filtros[campo] : null;
  var cnt = {};
  dVpColFilAplicar(cfg.base(), filtros, campo).forEach(function(r) { var v = dVpColValor(campo, r); cnt[v] = (cnt[v] || 0) + 1; });
  (sel || []).forEach(function(v) { if (!(v in cnt)) cnt[v] = 0; });   // lo marcado que ya no aparece se sigue viendo (con 0)
  var vals = Object.keys(cnt).sort(function(a, b) {
    return VentasParcelar.sinTildes(a).localeCompare(VentasParcelar.sinTildes(b), 'es');
  }).map(function(v) { return { v: v, n: cnt[v], on: !sel || sel.indexOf(v) >= 0 }; });
  dVpColFil = { tabla: tabla, campo: campo, vals: vals, q: '', btn: btn };
  var tit = cfg.titulos[campo] || campo;
  var pop = document.createElement('div');
  pop.id = 'vp-colfil-pop'; pop.className = 'vp-colfil-pop';
  pop.setAttribute('role', 'dialog'); pop.setAttribute('aria-label', 'Filtrar por ' + tit);
  pop.innerHTML =
    '<div class="vp-colfil-tit">Filtrar por <b>' + escHtml(tit) + '</b></div>' +
    '<input type="search" class="vp-colfil-q" id="vp-colfil-q" placeholder="Buscar…" aria-label="Buscar en la lista" oninput="dVpColFilBuscar(this.value)"' +
    ' onkeydown="if (event.key === \'Enter\') { event.preventDefault(); dVpColFilAceptar(); }">' +
    '<label class="vp-colfil-item vp-colfil-todo"><input type="checkbox" id="vp-colfil-todo" onchange="dVpColFilTodo(this.checked)"> <span>(Seleccionar todo)</span></label>' +
    '<div class="vp-colfil-lista" id="vp-colfil-lista">' + vals.map(function(o, i) {
      return '<label class="vp-colfil-item" data-i="' + i + '"><input type="checkbox" data-i="' + i + '"' + (o.on ? ' checked' : '') +
        ' onchange="dVpColFilMarcar(' + i + ', this.checked)"> <span class="vp-colfil-v">' + (o.v ? escHtml(o.v) : '<i>(vacío)</i>') + '</span>' +
        '<span class="vp-colfil-n">' + o.n + '</span></label>';
    }).join('') + '<div class="vp-colfil-nada" id="vp-colfil-nada" style="display:none">Nada coincide</div></div>' +
    '<div class="vp-colfil-acc">' +
      (sel ? '<button type="button" class="vp-colfil-quitar" onclick="dVpColFilQuitar()">Quitar filtro</button>' : '<span></span>') +
      '<span class="vp-colfil-der"><button type="button" class="vp-colfil-cancel" onclick="dVpColFilCerrar()">Cancelar</button>' +
      '<button type="button" class="vp-colfil-ok" id="vp-colfil-ok" onclick="dVpColFilAceptar()">Aceptar</button></span></div>';
  document.body.appendChild(pop);
  // La parte VISIBLE de la pantalla: en el celular esta página es más ancha que la pantalla (la barra de navegación desborda) y el área
  // de diseño crece; getBoundingClientRect y position:fixed van en esas coordenadas, y lo visible es el visualViewport dentro de ella.
  var vv = window.visualViewport;
  var x0 = vv ? vv.offsetLeft : 0, y0 = vv ? vv.offsetTop : 0;
  var vw = vv ? vv.width : (document.documentElement.clientWidth || window.innerWidth);
  var vh = vv ? vv.height : (document.documentElement.clientHeight || window.innerHeight);
  var rc = btn.getBoundingClientRect(), w = pop.offsetWidth, h = pop.offsetHeight;
  var left = rc.right - w >= x0 + 8 ? rc.right - w : rc.left;
  left = Math.max(x0 + 8, Math.min(left, x0 + vw - w - 8));
  var top = rc.bottom + 4;
  if (top + h > y0 + vh - 8) top = Math.max(y0 + 8, rc.top - h - 4);
  pop.style.left = left + 'px'; pop.style.top = top + 'px';
  dVpColFilRefrescar();
  document.addEventListener('mousedown', dVpColFilFuera, true);
  document.addEventListener('keydown', dVpColFilTecla, true);
  window.addEventListener('resize', dVpColFilCerrar);
  window.addEventListener('scroll', dVpColFilScroll, true);
  var qEl = document.getElementById('vp-colfil-q');
  if (qEl) qEl.focus();
}
function dVpColFilVisibles() {
  var F = dVpColFil;
  if (!F) return [];
  var w = VentasParcelar.sinTildes(F.q || '').toLowerCase().split(/\s+/).filter(Boolean);
  return F.vals.map(function(o, i) { return i; }).filter(function(i) {
    if (!w.length) return true;
    var s = VentasParcelar.sinTildes(F.vals[i].v).toLowerCase();
    return w.every(function(p) { return s.indexOf(p) >= 0; });
  });
}
// Pinta qué se ve, las casillas, «(Seleccionar todo)» y si se puede aceptar.
function dVpColFilRefrescar() {
  var F = dVpColFil;
  if (!F) return;
  var vis = dVpColFilVisibles(), visSet = {};
  vis.forEach(function(i) { visSet[i] = 1; });
  document.querySelectorAll('#vp-colfil-lista .vp-colfil-item').forEach(function(el) {
    var i = Number(el.getAttribute('data-i'));
    el.style.display = visSet[i] ? '' : 'none';
    var cb = el.querySelector('input');
    if (cb) cb.checked = !!F.vals[i].on;
  });
  var nada = document.getElementById('vp-colfil-nada');
  if (nada) nada.style.display = vis.length ? 'none' : '';
  var marcados = vis.filter(function(i) { return F.vals[i].on; }).length;
  var todo = document.getElementById('vp-colfil-todo');
  if (todo) { todo.checked = vis.length > 0 && marcados === vis.length; todo.indeterminate = marcados > 0 && marcados < vis.length; todo.disabled = !vis.length; }
  var ok = document.getElementById('vp-colfil-ok');
  if (ok) ok.disabled = marcados === 0;
}
function dVpColFilBuscar(q) {
  var F = dVpColFil;
  if (!F) return;
  F.q = q || '';
  // Como en Excel: al buscar, quedan marcados los que coinciden; «Aceptar» filtra a esos.
  if (F.q.trim()) dVpColFilVisibles().forEach(function(i) { F.vals[i].on = true; });
  dVpColFilRefrescar();
}
function dVpColFilMarcar(i, on) { if (dVpColFil && dVpColFil.vals[i]) { dVpColFil.vals[i].on = !!on; dVpColFilRefrescar(); } }
function dVpColFilTodo(on) {
  if (!dVpColFil) return;
  dVpColFilVisibles().forEach(function(i) { dVpColFil.vals[i].on = !!on; });
  dVpColFilRefrescar();
}
function dVpColFilAceptar() {
  var F = dVpColFil;
  if (!F) return;
  var cfg = DVP_COLFIL[F.tabla], filtros = dVpVista[cfg.estado] = dVpVista[cfg.estado] || {};
  var conBusqueda = !!F.q.trim();
  var idx = conBusqueda ? dVpColFilVisibles() : F.vals.map(function(o, i) { return i; });
  var marcados = idx.filter(function(i) { return F.vals[i].on; }).map(function(i) { return F.vals[i].v; });
  if (!marcados.length) return;
  if (!conBusqueda && marcados.length === F.vals.length) delete filtros[F.campo];   // todo marcado = sin filtro
  else filtros[F.campo] = marcados;
  var tabla = F.tabla, campo = F.campo;
  dVpColFilCerrar();
  cfg.repintar();
  var b = document.querySelector('.vp-colfil-btn[data-tabla="' + tabla + '"][data-campo="' + campo + '"]');
  if (b) b.focus();
}
function dVpColFilQuitar() {
  var F = dVpColFil;
  if (!F) return;
  var cfg = DVP_COLFIL[F.tabla];
  delete (dVpVista[cfg.estado] || {})[F.campo];
  dVpColFilCerrar();
  cfg.repintar();
}

// ── Resumen por línea (clasificación) sobre la tabla de productos (pedido 2026-12-10) ──
// Sigue la búsqueda, el estado y los filtros de columna de la tabla. % = participación en la venta neta de los productos que muestra la tabla.
// totales: { act, ant, anioAct, anioAnt } = venta neta del período completo (para «x % del total» cuando la tabla está filtrada).
var dVpLineaUlt = [];
function dVpFmtCant(v) { return v ? dVpNum(v, Math.abs(v) < 100 ? 1 : 0) : '—'; }
function dVpPintarLinea(filas, filtrada, totales) {
  var el = document.getElementById('vp-prod-linea');
  if (!el) return;
  var R = VentasParcelar.resumenLinea(filas), cmp = !!totales.anioAnt, ya = totales.anioAct, y = totales.anioAnt;
  dVpLineaUlt = R.grupos;
  var maxPct = R.grupos.reduce(function(m, g) { return Math.max(m, g.act.pct || 0); }, 0) || 1;
  function sub(txt) { return '<div class="vp-sub">' + txt + '</div>'; }
  function antTxt(v, fmt) { return sub(y + ': ' + fmt(v)); }
  var cols = [
    { t: 'Línea (clasificación)', f: function(g) { return '<span class="vp-nombre" title="' + escHtml(g.nombre) + '">' + escHtml(g.nombre) + '</span>'; }, p: function() { return 'TOTAL'; } },
    { t: 'Productos', cls: 'num', f: function(g) { return dVpNum(g.productos, 0); }, p: function(t) { return dVpNum(t.productos, 0); } },
    { t: 'Litros' + (cmp ? ' ' + ya : ''), cls: 'num', f: function(g) {
      return dVpFmtCant(g.act.litros) + (cmp ? antTxt(g.ant.litros, dVpFmtCant) + (g.ant.litros || g.act.litros ? sub(dVpVarHtml(g.varLitros)) : '') : '');
    }, p: function(t) { return dVpFmtCant(t.act.litros) + (cmp ? antTxt(t.ant.litros, dVpFmtCant) + sub(dVpVarHtml(t.varLitros)) : ''); } },
    { t: 'Kilos' + (cmp ? ' ' + ya : ''), cls: 'num', f: function(g) {
      return dVpFmtCant(g.act.kilos) + (cmp ? antTxt(g.ant.kilos, dVpFmtCant) + (g.ant.kilos || g.act.kilos ? sub(dVpVarHtml(g.varKilos)) : '') : '');
    }, p: function(t) { return dVpFmtCant(t.act.kilos) + (cmp ? antTxt(t.ant.kilos, dVpFmtCant) + sub(dVpVarHtml(t.varKilos)) : ''); } },
    { t: 'Venta neta' + (cmp ? ' ' + ya : ''), cls: 'num', f: function(g) {
      return '<b>' + dVpMoney(g.act.neto) + '</b>' + (cmp ? antTxt(g.ant.neto, dVpMoney) + sub(dVpVarHtml(g.varNeto)) : '');
    }, p: function(t) { return dVpMoney(t.act.neto) + (cmp ? antTxt(t.ant.neto, dVpMoney) + sub(dVpVarHtml(t.varNeto)) : ''); } },
    { t: '% participación' + (cmp ? ' ' + ya : ''), cls: 'num vp-col-neto', f: function(g) {
      return dVpPct(g.act.pct) + (cmp ? antTxt(g.ant.pct, dVpPct) : '') +
        '<div class="vp-bar"><span style="width:' + Math.max(0, Math.min(100, (g.act.pct || 0) / maxPct * 100)).toFixed(1) + '%;background:' + DVP_COLOR_BARRA + '"></span></div>';
    }, p: function(t) {
      var h = dVpPct(t.act.neto ? 1 : null) + (cmp ? antTxt(t.ant.neto ? 1 : null, dVpPct) : '');
      if (!filtrada) return h;
      return h + sub(dVpPct(totales.act ? t.act.neto / totales.act : null) + ' del total ' + (ya || '')) +
        (cmp ? sub(dVpPct(totales.ant ? t.ant.neto / totales.ant : null) + ' del total ' + y) : '');
    } }
  ];
  var nSin = 0, ejemplos = [];
  filas.forEach(function(r) {
    var a = cmp ? r.act : r, b = cmp ? r.ant : null;
    var litInf = (a && a.litros) || (b && b.litros);
    if (!litInf && !VentasParcelar.medidaNombre(r.nombre)) { nSin++; if (ejemplos.length < 12) ejemplos.push(r.nombre); }
  });
  var sinMed = R.total.act.sinMed, sinMedAnt = R.total.ant ? R.total.ant.sinMed : 0;
  var h = '<div class="vp-linea-tit"><b>📊 Por línea (clasificación)</b> <span class="vp-sub">' +
    (filtrada ? 'con los filtros de la tabla · ' : '') + 'litros y kilos vendidos netos, sin bonificadas · % sobre la venta neta de los productos de la tabla · clic en una línea para filtrar toda la pestaña</span></div>' +
    dVpTabla(cols, R.grupos, R.grupos.length ? R.total : null, {
      cls: cmp ? 'vp-cmp-tabla vp-linea-tabla' : 'vp-linea-tabla',
      filaAttrs: function(g) {
        var i = R.grupos.indexOf(g);
        var activa = dVpVista.clasif === g.clave;
        return ' class="vp-fila-filtro' + (activa ? ' activa' : '') + '" onclick="dVpLineaFiltrar(' + i + ', this)" title="' +
          escHtml(activa ? 'Quitar el filtro' : 'Ver solo ' + g.nombre) + '"';
      }
    });
  if (nSin || sinMed || sinMedAnt) {
    h += '<div class="vp-linea-nota" title="' + escHtml(ejemplos.join(' · ') + (nSin > ejemplos.length ? ' …' : '')) + '">' +
      escHtml(dVpNum(nSin, 0) + ' producto(s) sin litros ni kilos reconocibles en el nombre') +
      ' (venta neta ' + dVpMoney(sinMed) + (cmp ? ' en ' + ya + ' · ' + dVpMoney(sinMedAnt) + ' en ' + y : '') + '): suman a la venta neta pero no a litros ni kilos.</div>';
  }
  el.innerHTML = h;
}
// Clic en una línea del resumen: filtra toda la pestaña por esa clasificación, igual que «Por clasificación» (otro clic lo quita).
function dVpLineaFiltrar(i, el) {
  var g = dVpLineaUlt[i];
  if (g) dVpFiltrarPor('clasif', g.clave, el);
}


function dVpPintarNota() {
  var el = document.getElementById('vp-nota');
  if (!el || !dVpUltimo) return;
  var t = dVpUltimo.res.total;
  el.innerHTML =
    '<p><b>Cómo se calcula.</b> Fuente: el informe de ventas que exporta contabilidad, cargado por el administrador (cada carga reemplaza el año completo). ' +
    'Se toma cada línea del informe; las filas «Total …» (subtotales por cliente y vendedor) se omiten.</p>' +
    '<p><b>Venta neta</b> = facturas (FV) − devoluciones (DMC). <b>Las notas crédito (NCCL) no se incluyen</b> en ningún indicador: por eso la venta neta no coincide con el «Total general» del informe, que sí las resta. ' +
    'Los porcentajes de participación son sobre la venta neta del período filtrado.</p>' +
    '<p><b>Unidades y litros</b> son netos de devoluciones; los litros salen de la columna LITROS (presentación × cantidad), vacía en lo que no se vende por litro.</p>' +
    '<p><b>Clientes con compra</b>: con al menos una factura en el período. <b>Ticket promedio</b> = facturado ÷ número de facturas. <b>Precio prom.</b> = valor facturado ÷ unidades facturadas.' +
    (t.otros ? ' Otros documentos (ni FV, ni DMC, ni notas crédito): ' + dVpMoney(t.otros) + ', incluidos en la venta neta.' : '') + '</p>' +
    '<p><b>Filtrar con un clic</b>: en un vendedor, zona, unidad de negocio, clasificación o línea, cliente, producto o mes, todos los indicadores y el Excel quedan solo con lo elegido; ' +
    'otro clic lo quita. Se pueden elegir varias zonas y varios meses; el gráfico y la tabla por mes, y las columnas de «Venta neta por vendedor y mes», siguen mostrando todo el rango con los meses elegidos resaltados. ' +
    'Los filtros ▾ de columna y los buscadores siguen afectando solo a su tabla.</p>' +
    '<p>«Fertilización foliar» se unió con «Fertilizante foliar» (son la misma clasificación escrita de dos formas en el informe).</p>' +
    '<p><b>Por línea (clasificación)</b>, sobre la tabla de productos: suma los productos que muestra la tabla (búsqueda, estado y filtros ▾ de columna) agrupados por su clasificación. ' +
    'Los litros salen de la columna LITROS del informe; para los productos que no la traen, y para los <b>kilos</b> (el informe no los trae), se lee la presentación del nombre ' +
    '(«X 25 KG» = 25 kg por unidad, «X 500 GR» = 0,5 kg, «X KILO» = 1 kg, «X 500 ML» = 0,5 L, «X GALON» = 4 L, como en el informe). Un producto cuyo nombre no dice la presentación ' +
    'suma a la venta neta pero no a litros ni kilos. Si un producto tiene líneas en dos clasificaciones, cuenta en la que más líneas tiene (la de la tabla).</p>' +
    (dVpUltimo.cmp ? dVpNotaCmp(dVpUltimo) : '');
}
function dVpNotaCmp(u) {
  var y = u.anioAnt, ya = u.anio;
  return '<p><b>Comparación ' + ya + ' contra ' + y + '.</b> Se toman los <b>mismos meses</b> en los dos años y los mismos filtros (vendedor, zona, unidad, clasificación, cliente, producto). ' +
    'Sin «Desde / Hasta» elegidos, solo los meses que tienen ventas cargadas en los dos años (hoy ' + escHtml(dVpRangoTxt({ desde: u.cmp.filtros.desde, hasta: u.cmp.filtros.hasta })) +
    ' contra ' + escHtml(dVpRangoTxt({ desde: u.cmp.filtrosAnt.desde, hasta: u.cmp.filtrosAnt.hasta })) + '). ' +
    '<b>Var. %</b> = (' + ya + ' − ' + y + ') ÷ ' + y + '; si en ' + y + ' fue cero o negativa no se calcula (—). En devoluciones, subir sale en rojo. ' +
    '<b>Acumulado</b>: la venta neta sumada desde el primer mes del rango.</p>' +
    '<p>Un cliente es <b>nuevo</b> si tiene facturas en ' + ya + ' y ninguna en los mismos meses de ' + y + '; <b>dejó de comprar</b>, al revés; los que solo tienen devoluciones salen «sin facturas». ' +
    'Igual con los productos y con vendedores, zonas, unidades y clasificaciones. Los nombres se comparan tal como vienen en los dos informes (sin importar mayúsculas ni espacios de más): ' +
    'si contabilidad escribe distinto un cliente o un producto en cada año, sale como dos. La tabla «Venta neta por vendedor y mes» muestra solo ' + ya + '.</p>';
}

// ── Exportar ──
function dVpExportar() {
  if (typeof XLSX === 'undefined') { showToast('La librería de Excel aún no carga; intenta de nuevo en unos segundos', '#e74c3c'); return; }
  if (dVpUltimo && dVpUltimo.cmp) {
    if (!dVpUltimo.cmp.act.lineas.length && !dVpUltimo.cmp.ant.lineas.length) { showToast('No hay datos para exportar', '#e74c3c'); return; }
    dVpExportarCmp();
    return;
  }
  if (!dVpUltimo || !dVpUltimo.res.lineas.length) { showToast('No hay datos para exportar', '#e74c3c'); return; }
  var u = dVpUltimo, R = u.res, t = R.total, f = R.filtros;
  function p4(v) { return v == null ? '' : Math.round(v * 10000) / 10000; }
  function r0(v) { return v == null ? '' : Math.round(v); }
  function r2(v) { return v == null ? '' : Math.round(v * 100) / 100; }
  function fila(nombreCol, r) {
    var o = {};
    o[nombreCol] = r.nombre;
    o['Venta neta'] = r0(r.neto); o['% de la venta neta'] = p4(r.pct);
    o['Facturado'] = r0(r.facturado); o['Devoluciones'] = r0(-r.devol);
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
    ['Vendedor', f.vendedor || 'Todos'], ['Zona', dVpZonaTxt(f.zona, 'Todas')], ['Unidad de negocio', f.unidad || 'Todas'], ['Clasificación', f.clasif || 'Todas'],
    ['Cliente', f.cliente ? dVpNombreFiltro('cliente', f.cliente) : 'Todos'], ['Producto', f.producto ? dVpNombreFiltro('producto', f.producto) : 'Todos'],
    ['Datos cargados', u.carga ? (dVpFechaHora(u.carga.creado_en) + (u.carga.creado_por_nombre ? ' por ' + u.carga.creado_por_nombre : '') + (u.carga.Archivo ? ' · ' + u.carga.Archivo : '')) : ''],
    ['Generado', new Date().toLocaleString('es-CO')],
    [],
    ['Venta neta', r0(t.neto)], ['Facturado', r0(t.facturado)], ['Devoluciones', r0(-t.devol)],
    ['Devoluciones / facturado', p4(t.pctDevol)], ['Facturas', t.nFacturas], ['Ticket promedio', r0(t.ticket)],
    ['Clientes con compra', t.clientes], ['Venta neta por cliente', r0(t.netoPorCliente)],
    ['Unidades vendidas (netas)', r2(t.unidades)], ['Unidades bonificadas', r2(t.bonif)], ['Litros vendidos (netos)', r2(t.litros)], ['Litros bonificados', r2(t.litrosBonif)],
    [],
    ['Venta neta = facturas (FV) − devoluciones (DMC). Las notas crédito (NCCL) no se incluyen (no coincide con el «Total general» del informe). Bonificada = valor unitario menor a $' + VentasParcelar.VALOR_UNIT_BONIF + '; sus unidades y litros van aparte.']
  ];
  var wsR = XLSX.utils.aoa_to_sheet(resumen);
  wsR['!cols'] = [{ wch: 34 }, { wch: 60 }];
  var porMes = R.porMes.map(function(m) {
    return { 'Mes': m.nombre, 'Facturas': m.nFacturas, 'Clientes': m.clientes, 'Facturado': r0(m.facturado), 'Devoluciones': r0(-m.devol),
      'Venta neta': r0(m.neto), 'Variación vs. mes anterior': p4(m.varPct),
      'Unidades vendidas': r2(m.unidades), 'Unidades bonificadas': r2(m.bonif), 'Litros vendidos': r2(m.litros) };
  });
  porMes.push({ 'Mes': 'TOTAL', 'Facturas': t.nFacturas, 'Clientes': t.clientes, 'Facturado': r0(t.facturado), 'Devoluciones': r0(-t.devol),
    'Venta neta': r0(t.neto), 'Unidades vendidas': r2(t.unidades), 'Unidades bonificadas': r2(t.bonif), 'Litros vendidos': r2(t.litros) });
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
      'Devoluciones': r0(-r.devol), 'Venta neta': r0(r.neto), '% de la venta neta': p4(r.pct),
      'Última compra': r.ultFecha, 'Meses con compra': r.nMeses, 'Unidades vendidas': r2(r.unidades), 'Litros vendidos': r2(r.litros) };
  });
  var productos = R.porProducto.map(function(r) {
    return { 'Producto': r.nombre, 'Unidad de negocio': r.unidad, 'Clasificación': r.clasif, 'Unidades vendidas': r2(r.unidades),
      'Unidades bonificadas': r2(r.bonif), 'Litros vendidos': r2(r.litros), 'Facturado': r0(r.facturado), 'Devoluciones': r0(-r.devol),
      'Venta neta': r0(r.neto), '% de la venta neta': p4(r.pct), 'Precio promedio': r0(r.precioProm), 'Clientes': r.clientes };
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
  XLSX.utils.book_append_sheet(wb, dVpHojaLinea(R.porProducto, null), 'Por línea');
  XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(detalle), 'Detalle');
  XLSX.writeFile(wb, 'indicadores_PARCELAR_' + u.anio + '_' + today() + '.xlsx');
}

// Excel comparando: mismas hojas, con las columnas de los dos años, la diferencia y la variación (con los filtros aplicados).
function dVpExportarCmp() {
  var u = dVpUltimo, C = u.cmp, t = C.act.total, a = C.ant.total, y = u.anioAnt, ya = u.anio, f = C.filtros;
  var EST = { ambos: 'Compró los dos años', nuevo: 'Nuevo en ' + ya, perdido: 'Dejó de comprar en ' + ya, ninguno: 'Sin facturas' };
  var ESTP = { ambos: 'Vendido los dos años', nuevo: 'Nuevo en ' + ya, perdido: 'Sin ventas en ' + ya, ninguno: 'Sin facturas' };
  function p4(v) { return v == null ? '' : Math.round(v * 10000) / 10000; }
  function r0(v) { return v == null ? '' : Math.round(v); }
  function r2(v) { return v == null ? '' : Math.round(v * 100) / 100; }
  var V = VentasParcelar.variacion;
  function dimFila(nombreCol, r) {
    var o = {};
    o[nombreCol] = r.nombre;
    o['Venta neta ' + y] = r0(r.netoAnt); o['Venta neta ' + ya] = r0(r.neto); o['Diferencia'] = r0(r.dif); o['Variación'] = p4(r.var);
    o['Facturado ' + y] = r0(r.ant ? r.ant.facturado : 0); o['Facturado ' + ya] = r0(r.act ? r.act.facturado : 0);
    o['Clientes ' + y] = r.ant ? r.ant.clientes : 0; o['Clientes ' + ya] = r.act ? r.act.clientes : 0;
    o['Estado'] = r.estado === 'ambos' ? '' : (r.estado === 'nuevo' ? 'Nuevo en ' + ya : r.estado === 'perdido' ? 'Sin ventas en ' + ya : 'Sin facturas');
    return o;
  }
  function dimHoja(nombreCol, lista) {
    var filas = lista.map(function(r) { return dimFila(nombreCol, r); });
    var tot = dimFila(nombreCol, { nombre: 'TOTAL', netoAnt: a.neto, neto: t.neto, dif: t.neto - a.neto, var: V(t.neto, a.neto), ant: a, act: t, estado: 'ambos' });
    filas.push(tot);
    return XLSX.utils.json_to_sheet(filas);
  }
  var ind = [
    ['Venta neta', a.neto, t.neto], ['Facturado', a.facturado, t.facturado], ['Devoluciones', a.devol, t.devol],
    ['Facturas', a.nFacturas, t.nFacturas], ['Ticket promedio', a.ticket, t.ticket],
    ['Clientes con compra', a.clientes, t.clientes], ['Venta neta por cliente', a.netoPorCliente, t.netoPorCliente],
    ['Unidades vendidas (netas)', a.unidades, t.unidades], ['Unidades bonificadas', a.bonif, t.bonif],
    ['Litros vendidos (netos)', a.litros, t.litros], ['Litros bonificados', a.litrosBonif, t.litrosBonif], ['Productos vendidos', a.productos, t.productos]
  ];
  var resumen = [
    ['Indicadores de ventas · PARCELAR · comparación ' + ya + ' contra ' + y],
    ['Período ' + ya, dVpRangoTxt(f)], ['Período ' + y, dVpRangoTxt(C.filtrosAnt)],
    ['Vendedor', f.vendedor || 'Todos'], ['Zona', dVpZonaTxt(f.zona, 'Todas')], ['Unidad de negocio', f.unidad || 'Todas'], ['Clasificación', f.clasif || 'Todas'],
    ['Cliente', f.cliente ? dVpNombreFiltro('cliente', f.cliente) : 'Todos'], ['Producto', f.producto ? dVpNombreFiltro('producto', f.producto) : 'Todos'],
    ['Datos ' + ya, u.carga ? (dVpFechaHora(u.carga.creado_en) + (u.carga.Archivo ? ' · ' + u.carga.Archivo : '')) : ''],
    ['Datos ' + y, u.cargaAnt ? (dVpFechaHora(u.cargaAnt.creado_en) + (u.cargaAnt.Archivo ? ' · ' + u.cargaAnt.Archivo : '')) : ''],
    ['Generado', new Date().toLocaleString('es-CO')],
    [],
    ['Indicador', String(y), String(ya), 'Diferencia', 'Variación']
  ].concat(ind.map(function(x) {
    var dec = /Unidades|Litros/.test(x[0]) ? r2 : r0;
    return [x[0], x[1] == null ? '' : dec(x[1]), x[2] == null ? '' : dec(x[2]), x[1] == null || x[2] == null ? '' : dec(x[2] - x[1]), p4(V(x[2], x[1]))];
  })).concat([
    ['Devoluciones / facturado', p4(a.pctDevol), p4(t.pctDevol)],
    [],
    ['Mismos meses en los dos años. Variación = (' + ya + ' − ' + y + ') ÷ ' + y + ' (vacía si ' + y + ' es cero o negativo). Venta neta = facturas (FV) − devoluciones (DMC); las notas crédito (NCCL) no se incluyen.'],
    ['Nuevo = con facturas en ' + ya + ' y ninguna en los mismos meses de ' + y + '; dejó de comprar / sin ventas = al revés. Los nombres se comparan tal como vienen en los informes.']
  ]);
  if (C.faltanAnt.length) resumen.push([y + ' no tiene ventas cargadas en: ' + C.faltanAnt.map(function(m) { return VentasParcelar.mesNombre(m.slice(5)); }).join(', ') + ' (se compara contra cero).']);
  var wsR = XLSX.utils.aoa_to_sheet(resumen);
  wsR['!cols'] = [{ wch: 34 }, { wch: 20 }, { wch: 20 }, { wch: 18 }, { wch: 12 }];

  var porMes = C.porMes.map(function(m) {
    var o = { 'Mes': m.nombre };
    o['Facturado ' + y] = r0(m.ant.facturado); o['Facturado ' + ya] = r0(m.act.facturado);
    o['Venta neta ' + y] = r0(m.netoAnt); o['Venta neta ' + ya] = r0(m.neto); o['Diferencia'] = r0(m.dif); o['Variación'] = p4(m.var);
    o['Acumulado ' + y] = r0(m.acumAnt); o['Acumulado ' + ya] = r0(m.acum); o['Variación acumulada'] = p4(m.varAcum);
    o['Facturas ' + y] = m.ant.nFacturas; o['Facturas ' + ya] = m.act.nFacturas;
    o['Clientes ' + y] = m.ant.clientes; o['Clientes ' + ya] = m.act.clientes;
    return o;
  });
  var tm = { 'Mes': 'TOTAL' };
  tm['Facturado ' + y] = r0(a.facturado); tm['Facturado ' + ya] = r0(t.facturado);
  tm['Venta neta ' + y] = r0(a.neto); tm['Venta neta ' + ya] = r0(t.neto); tm['Diferencia'] = r0(t.neto - a.neto); tm['Variación'] = p4(V(t.neto, a.neto));
  tm['Facturas ' + y] = a.nFacturas; tm['Facturas ' + ya] = t.nFacturas; tm['Clientes ' + y] = a.clientes; tm['Clientes ' + ya] = t.clientes;
  porMes.push(tm);

  var clientes = C.porCliente.map(function(r) {
    var o = { 'Cliente': r.nombre, 'Vendedor': r.vendedor, 'Zona': r.zona };
    o['Venta neta ' + y] = r0(r.netoAnt); o['Venta neta ' + ya] = r0(r.neto); o['Diferencia'] = r0(r.dif); o['Variación'] = p4(r.var);
    o['Facturas ' + y] = r.ant ? r.ant.nFacturas : 0; o['Facturas ' + ya] = r.act ? r.act.nFacturas : 0;
    o['Estado'] = EST[r.estado] + (r.tendencia === 'crece' ? ' (creció)' : r.tendencia === 'cae' ? ' (cayó)' : '');
    o['Última compra'] = r.ultFecha;
    return o;
  });
  var productos = C.porProducto.map(function(r) {
    var o = { 'Producto': r.nombre, 'Unidad de negocio': r.unidad, 'Clasificación': r.clasif };
    o['Unidades ' + y] = r2(r.undAnt); o['Unidades ' + ya] = r2(r.unidades); o['Variación unidades'] = p4(r.varUnd);
    o['Venta neta ' + y] = r0(r.netoAnt); o['Venta neta ' + ya] = r0(r.neto); o['Diferencia'] = r0(r.dif); o['Variación'] = p4(r.var);
    o['Estado'] = ESTP[r.estado] + (r.tendencia === 'crece' ? ' (creció)' : r.tendencia === 'cae' ? ' (cayó)' : '');
    return o;
  });
  var R = C.act;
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
  var detalle = [];
  [[y, C.ant.lineas], [ya, C.act.lineas]].forEach(function(p) {
    p[1].forEach(function(x) {
      detalle.push({ 'Año': p[0], 'Fecha': x.fecha, 'Documento': x.doc, 'Tipo': x.tipo, 'Vendedor': x.vendedor, 'Cliente': x.cliente, 'Zona': x.zona,
        'Unidad de negocio': x.unidad, 'Clasificación': x.clasif, 'Producto': x.producto, 'Cantidad': x.cant, 'Litros': x.litros || '',
        'Valor': x.valor, 'Bonificada': x.bonif ? 'Sí' : '' });
    });
  });
  var wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, wsR, 'Resumen');
  XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(porMes), 'Por mes');
  XLSX.utils.book_append_sheet(wb, dimHoja('Vendedor', C.porVendedor), 'Por vendedor');
  XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(vendMes), 'Vendedor por mes ' + ya);
  XLSX.utils.book_append_sheet(wb, dimHoja('Zona', C.porZona), 'Por zona');
  XLSX.utils.book_append_sheet(wb, dimHoja('Unidad de negocio', C.porUnidad), 'Por unidad de negocio');
  XLSX.utils.book_append_sheet(wb, dimHoja('Clasificación', C.porClasif), 'Por clasificación');
  XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(clientes), 'Clientes');
  XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(productos), 'Productos');
  XLSX.utils.book_append_sheet(wb, dVpHojaLinea(C.porProducto, { ya: ya, y: y }), 'Por línea');
  XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(detalle), 'Detalle');
  XLSX.writeFile(wb, 'indicadores_PARCELAR_' + ya + '_vs_' + y + '_' + today() + '.xlsx');
}

// Hoja «Por línea» del Excel: el resumen por clasificación de TODOS los productos del período filtrado (no sigue los filtros de la tabla).
function dVpHojaLinea(productos, anios) {
  function r0(v) { return v == null ? '' : Math.round(v); }
  function r2(v) { return v == null ? '' : Math.round(v * 100) / 100; }
  function p4(v) { return v == null ? '' : Math.round(v * 10000) / 10000; }
  var R = VentasParcelar.resumenLinea(productos || []);
  function fila(g) {
    if (!anios) {
      return { 'Línea (clasificación)': g.nombre, 'Productos': g.productos, 'Litros': r2(g.act.litros), 'Kilos': r2(g.act.kilos),
        'Venta neta': r0(g.act.neto), '% participación': p4(g.act.pct), 'Venta neta sin litros ni kilos': r0(g.act.sinMed) };
    }
    var o = { 'Línea (clasificación)': g.nombre, 'Productos': g.productos };
    o['Litros ' + anios.y] = r2(g.ant.litros); o['Litros ' + anios.ya] = r2(g.act.litros); o['Var. litros'] = p4(g.varLitros);
    o['Kilos ' + anios.y] = r2(g.ant.kilos); o['Kilos ' + anios.ya] = r2(g.act.kilos); o['Var. kilos'] = p4(g.varKilos);
    o['Venta neta ' + anios.y] = r0(g.ant.neto); o['Venta neta ' + anios.ya] = r0(g.act.neto); o['Var. venta neta'] = p4(g.varNeto);
    o['% participación ' + anios.y] = p4(g.ant.pct); o['% participación ' + anios.ya] = p4(g.act.pct);
    o['Venta neta sin litros ni kilos ' + anios.y] = r0(g.ant.sinMed); o['Venta neta sin litros ni kilos ' + anios.ya] = r0(g.act.sinMed);
    return o;
  }
  var filas = R.grupos.map(fila);
  if (R.grupos.length) filas.push(fila(R.total));
  var ws = XLSX.utils.json_to_sheet(filas);
  XLSX.utils.sheet_add_aoa(ws, [[], ['Litros y kilos vendidos netos, sin bonificadas. Litros de la columna LITROS del informe; los que no trae y los kilos, de la presentación del nombre (X 25 KG = 25 kg, X 500 GR = 0,5 kg, X 500 ML = 0,5 L, X GALON = 4 L). % sobre la venta neta del período. No sigue los filtros de la tabla de la pantalla.']], { origin: -1 });
  return ws;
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
  h += '<div class="vp-info">Se cargarán <b>' + dVpNum(P.incluidas.length, 0) + ' líneas</b> (total del informe <b>' + dVpMoney(sumaInc) + '</b>, con notas crédito; en los indicadores no se incluyen)' +
    (P.omitidas.length ? ' · se omiten ' + dVpNum(P.omitidas.length, 0) + ' línea(s) posteriores al ' + escHtml(fmtDate(VentasParcelar.ultimoDia(P.corte))) : '') + '.</div>';
  var actual = dVp && dVp.cargas.filter(function(c) { return c.Anio === L.anio; })[0];
  h += actual
    ? '<div class="vp-warn">Esto <b>reemplaza</b> las ventas de ' + L.anio + ' cargadas ' + (actual.creado_en ? 'el ' + escHtml(dVpFechaHora(actual.creado_en)) : '') +
      (actual.creado_por_nombre ? ' por ' + escHtml(actual.creado_por_nombre) : '') + ' (' + dVpNum(actual.Filas, 0) + ' líneas, total del informe ' + dVpMoney(Number(actual.Valor_Neto)) + ').</div>'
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
  showToast('✅ Ventas de ' + L.anio + ' cargadas: ' + dVpNum(res.filas, 0) + ' líneas · total del informe ' + dVpMoney(Number(res.valor_neto)) + ' (con notas crédito)', '#27ae60', 6000);
  dVpInvalidar();
  dVpVista.anio = L.anio;
  ['desde', 'hasta', 'vendedor', 'unidad', 'clasif'].forEach(function(k) { dVpVista[k] = ''; });
  dVpVista.zona = [];
  if (dActiveTab === 'parcelar') buildVentasParcelarDash();
}
