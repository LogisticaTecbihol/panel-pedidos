// ============================================================
// js/existencias.js
//
// Este módulo expone dos APIs con propósitos distintos:
//
//   A) API "Kardex" (usada por pedidos.js al registrar entregas)
//      ─────────────────────────────────────────────────────────
//      Replica exactamente el cálculo del módulo Kardex
//      (js/kardex.js → buildMovimientos + calcularExistencias),
//      para que los números que ve el usuario en el desplegable
//      "Empresa origen del stock" coincidan uno a uno con la
//      pestaña "Existencias por Empresa" del Kardex.
//
//        • loadSnapshot()            → carga las 9 fuentes que
//                                       usa Kardex y calcula los
//                                       saldos por (producto,
//                                       empresa) desde el Saldo
//                                       Inicial más antiguo.
//        • getPorEmpresa(snap, prod) → array [{empresa, sigla,
//                                       disponible}] filtrado por
//                                       las empresas visibles al
//                                       usuario (AUTH).
//        • getPorEmpresaEspecifica(...)  → número.
//
//   B) API "Inventario" (usada por inventario.js)
//      ───────────────────────────────────────────
//      Globals de compatibilidad para el módulo Inventario, que
//      calcula "Disponible" como stock_fisico(Inventario) +
//      movimientos − comprometido(pedidos pendientes). NO se
//      cambia el comportamiento actual del módulo Inventario.
//
//        • computeComprometido()   (window global)
//        • computeMovimientos()    (window global)
//        • enrichInventario()      (window global)
// ============================================================

(function(global) {
  'use strict';

  // ═════════════════════════════════════════════════════════
  // Utilidades comunes
  // ═════════════════════════════════════════════════════════

  function _norm(s) {
    if (typeof norm === 'function') return norm(s);
    return String(s || '').toLowerCase().trim();
  }

  // Misma normalización que kardex.js:_normProd
  function _normProd(s) { return String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/\s+/g, ' ').trim(); }

  function _esBueno(bodega) {
    var b = (bodega || '').toLowerCase().trim();
    return b !== 'producto no conforme';
  }

  function _empresaTienePlanta(empresa) {
    var s = (typeof getSigla === 'function') ? getSigla(empresa) : empresa;
    return s === 'GREEN' || s === 'PARCELAR';
  }

  function _esOrigenPlanta(origen) {
    return /planta/i.test(origen || '');
  }

  var _NC_MOTIVOS_IGNORAR_SALIDA = {
    'Devolucion_cliente': true,
    'Retorno_conforme': true,
    'Traslado_NC': true
  };


  // ═════════════════════════════════════════════════════════
  // API A) KARDEX — cálculo idéntico al del módulo Kardex
  // ═════════════════════════════════════════════════════════

  // Construye el stream unificado de movimientos, replicando
  // js/kardex.js:buildMovimientos (líneas 118-402). No muta
  // ningún global; devuelve el array.
  function buildKxMovimientos(src) {
    var movs = [];

    // Pedidos — SALIDA por cada entrega parseada de Remisiones
    (src.pedidos || []).forEach(function(p) {
      if (p.Historico === true) return; // carga histórica: no afecta stock
      var cantE = Number(p.Cant_Entregada) || 0;
      if (cantE <= 0) return;
      var est2 = (p.Estado_2 || '').trim();
      if (est2 === 'Anulado') return;
      var empresa = p.Nombre_Empresa || '';
      var producto = _normProd(p.Producto);
      var presentacion = p.Presentacion || '';
      var remStr = (p.Remisiones || '').trim();
      if (!remStr) return;
      var hasStructured = remStr.indexOf('|') >= 0;
      if (hasStructured) {
        remStr.split(',').forEach(function(seg) {
          seg = seg.trim();
          if (!seg) return;
          var parts = seg.split('|');
          var rem = (parts[0] || '').trim();
          if (!rem) return;
          var cant = Number(parts[1]) || 0;
          var fecha = parts[2] || p.Fecha_Ult_Entrega || p.Fecha_Pedido || '';
          if (cant <= 0) return;
          movs.push({
            fecha: fecha, tipo: 'Salida', modulo: 'Pedidos',
            remision: rem, empresa: empresa, producto: producto,
            presentacion: presentacion, cantidad: cant
          });
        });
      } else {
        movs.push({
          fecha: p.Fecha_Ult_Entrega || p.Fecha_Pedido || '',
          tipo: 'Salida', modulo: 'Pedidos', remision: remStr,
          empresa: empresa, producto: producto,
          presentacion: presentacion, cantidad: cantE
        });
      }
    });

    // Ingresos — ENTRADA destino siempre; SALIDA origen salvo Cachipay/Planta/misma empresa
    (src.ingresos || []).forEach(function(ing) {
      if (ing.Historico === true) return; // carga histórica: no afecta stock
      var cant = Number(ing.Cantidad) || 0;
      if (cant <= 0) return;
      var origenLc = (ing.Origen || '').toLowerCase();
      var esCachipay = origenLc.indexOf('cachipay') >= 0 || origenLc.indexOf('proveedor') >= 0;
      var esPlantaOrigen = _esOrigenPlanta(ing.Origen);
      if (ing.Empresa_Destino) {
        movs.push({
          fecha: ing.Fecha || '', tipo: 'Entrada', modulo: 'Ingresos',
          remision: ing.Remision_Destino || '',
          empresa: ing.Empresa_Destino, producto: _normProd(ing.Producto),
          presentacion: ing.Presentacion || '', cantidad: cant
        });
      }
      var skipSalida = esCachipay || (_empresaTienePlanta(ing.Empresa_Origen) && esPlantaOrigen);
      if (ing.Empresa_Origen && !skipSalida && ing.Empresa_Origen !== ing.Empresa_Destino) {
        movs.push({
          fecha: ing.Fecha || '', tipo: 'Salida', modulo: 'Ingresos',
          remision: ing.Remision_Origen || '',
          empresa: ing.Empresa_Origen, producto: _normProd(ing.Producto),
          presentacion: ing.Presentacion || '', cantidad: cant
        });
      }
    });

    // Devoluciones — ENTRADA (excluye Bodega NC)
    (src.devoluciones || []).forEach(function(d) {
      if (d.Historico === true) return; // carga histórica: no afecta stock
      var estado = (d.Estado || '').toLowerCase();
      if (estado === 'anulado' || estado === 'pendiente') return;
      var cant = Number(d.Cant_Entregada != null && d.Cant_Entregada !== '' ? d.Cant_Entregada : d.Cantidad) || 0;
      if (cant <= 0) return;
      var bodegaIng = (d.Bodega_Ingreso || '').trim();
      if (bodegaIng === 'Producto No Conforme') return;
      movs.push({
        fecha: d.Fecha_Devolucion || d.Fecha || '', tipo: 'Entrada',
        modulo: 'Devoluciones', remision: d.Remision || d.Remision_Ingreso || '',
        empresa: d.Empresa || '', producto: _normProd(d.Producto),
        presentacion: d.Presentacion || '', cantidad: cant
      });
    });

    // Devoluciones — SALIDA desde Productos Buenos (cuando hay remisión de salida)
    (src.devoluciones || []).forEach(function(d) {
      if (d.Historico === true) return; // carga histórica: no afecta stock
      var estado = (d.Estado || '').toLowerCase();
      if (estado === 'anulado' || estado === 'pendiente') return;
      var cant = Number(d.Cant_Entregada != null && d.Cant_Entregada !== '' ? d.Cant_Entregada : d.Cantidad) || 0;
      if (cant <= 0) return;
      var remSal = String(d.Remision_Salida || '').trim();
      if (!remSal) return;
      var bodegaSal = (d.Bodega_Salida || '').trim();
      if (bodegaSal !== 'Productos Buenos' && bodegaSal !== 'Producto Terminado') return;
      movs.push({
        fecha: d.Fecha_Salida || d.Fecha_Devolucion || d.Fecha || '', tipo: 'Salida',
        modulo: 'Devoluciones', remision: remSal,
        empresa: d.Empresa || '', producto: _normProd(d.Producto),
        presentacion: d.Presentacion || '', cantidad: cant
      });
    });

    // Cambios — agrupar para detectar si hay líneas ENTREGAR
    var _cGrp = {}, _cTE = {};
    (src.cambios || []).forEach(function(c) {
      var gk = (c.Empresa || '') + '||' + (c.Consecutivo || c.id);
      if (!_cGrp[gk]) _cGrp[gk] = [];
      _cGrp[gk].push(c);
    });
    Object.keys(_cGrp).forEach(function(gk) {
      _cTE[gk] = _cGrp[gk].some(function(l) { return l.Tipo_Linea === 'ENTREGAR'; });
    });

    // Cambios de Mercancía (cerrado o parcial) — un movimiento por cada remisión registrada de cada línea
    // (camEventosLinea, shared.js): ENTRADA = línea CAMBIAR a bodega buena; SALIDA = línea ENTREGAR, o
    // CAMBIAR si el cambio no tiene ENTREGAR (mismo producto). Un trámite parcial aporta solo su cantidad.
    (src.cambios || []).forEach(function(c) {
      if (c.Historico === true) return; // carga histórica: no afecta stock
      if ((Number(c.Cantidad) || 0) <= 0) return;
      var estado = (c.Estado || '').toLowerCase();
      if (estado !== 'cerrado' && estado !== 'cerrada' && estado !== 'parcial') return;
      var tieneEntregar = _cTE[(c.Empresa || '') + '||' + (c.Consecutivo || c.id)];
      [['ingreso', 'Entrada'], ['salida', 'Salida']].forEach(function(par) {
        if (!camLadoAplica(c, par[0], tieneEntregar)) return;
        camEventosLinea(c, par[0]).forEach(function(e) {
          if (e.cant <= 0) return;
          if (e.bodega !== 'Productos Buenos' && e.bodega !== 'Producto Terminado') return;
          movs.push({
            fecha: e.fecha || c.Fecha_Solicitud || '', tipo: par[1],
            modulo: 'Cambios', remision: e.rem,
            empresa: c.Empresa || '', producto: _normProd(c.Producto),
            presentacion: c.Presentacion || '', cantidad: e.cant
          });
        });
      });
    });

    // Órdenes de Compra — ENTRADA destino + SALIDA origen
    // (misma lógica que kardex.js: requiere Remision para procesar)
    (src.ordenes || []).forEach(function(oc) {
      var cant = Number(oc.Cantidad) || 0;
      if (cant <= 0) return;
      var rem = String(oc.Remision || '').trim();
      if (!rem) return;
      if (oc.Empresa_Destino) {
        movs.push({
          fecha: oc.Fecha || '', tipo: 'Entrada', modulo: 'Órdenes de Compra',
          remision: rem, empresa: oc.Empresa_Destino,
          producto: _normProd(oc.Producto),
          presentacion: oc.Presentacion || '', cantidad: cant
        });
      }
      if (oc.Empresa_Origen && oc.Empresa_Origen !== oc.Empresa_Destino) {
        movs.push({
          fecha: oc.Fecha || '', tipo: 'Salida', modulo: 'Órdenes de Compra',
          remision: rem, empresa: oc.Empresa_Origen,
          producto: _normProd(oc.Producto),
          presentacion: oc.Presentacion || '', cantidad: cant
        });
      }
    });

    // Muestras — SALIDA
    (src.muestras || []).forEach(function(m) {
      if (m.Historico === true) return; // carga histórica: no afecta stock
      // Las órdenes de producción de muestras no despachan (ver kardex.js).
      if ((m.Tipo_Solicitud || 'Despacho') === 'Produccion') return;
      var cantE = Number(m.Cant_Entregada);
      var cant = (isNaN(cantE) || cantE === 0) ? 0 : cantE;
      if (cant <= 0) return;
      var rem = String(m.Remision || '').trim();
      if (!rem) return;
      movs.push({
        fecha: m.Fecha_Despacho || m.Fecha_Entrega || m.Fecha_Solicitud || '',
        tipo: 'Salida', modulo: 'Muestras', remision: rem,
        empresa: m.Empresa || '', producto: _normProd(m.Producto),
        presentacion: m.Presentacion || '', cantidad: cant
      });
    });

    // Reenvases (Producción) — SALIDA (solo Producto Terminado)
    (src.reenvases || []).forEach(function(re) {
      if (re.Historico === true) return; // carga histórica: no afecta stock
      var bodega = re.Bodega || 'Productos Buenos';
      if (bodega !== 'Productos Buenos' && bodega !== 'Producto Terminado') return;
      var cant = Number(re.Cantidad) || 0;
      if (cant <= 0) return;
      var rem = String(re.Remision || '').trim();
      if (!rem) return;
      var esTraslado = !!(re.Empresa_Destino);
      movs.push({
        fecha: re.Fecha || '', tipo: 'Salida', modulo: esTraslado ? 'Traslado' : 'Producción',
        remision: rem, empresa: re.Empresa || '',
        producto: _normProd(re.Producto),
        presentacion: re.Presentacion || '', cantidad: cant
      });
      if (esTraslado) {
        movs.push({
          fecha: re.Fecha || '', tipo: 'Entrada', modulo: 'Traslado',
          remision: String(re.Remision_Destino || '').trim() || rem, empresa: re.Empresa_Destino,
          producto: _normProd(re.Producto),
          presentacion: re.Presentacion || '', cantidad: cant
        });
      }
    });

    // Ingresos a Bodega NC — SALIDA (excepto devoluciones de cliente)
    (src.ajustesNC || []).forEach(function(a) {
      if (a.Historico === true) return; // carga histórica: no afecta stock
      if (a.Tipo !== 'Ingreso_NC') return;
      if (_NC_MOTIVOS_IGNORAR_SALIDA[a.Motivo]) return;
      var cant = Number(a.Cantidad) || 0;
      if (cant <= 0) return;
      movs.push({
        fecha: a.Fecha || '', tipo: 'Salida', modulo: 'Bodega NC',
        remision: a.Remision || '', empresa: a.Empresa || '',
        producto: _normProd(a.Producto),
        presentacion: a.Presentacion || '', cantidad: cant
      });
    });

    // Salidas de Bodega NC que retornan a Productos Buenos — ENTRADA.
    // Espejo de js/kardex.js:buildMovimientos (motivos Reacondicionamiento /
    // Retorno conforme). Antes de KX_NC_RETORNO_DESDE quedan fuera (revisión manual).
    var _ncRetDesde = (typeof KX_NC_RETORNO_DESDE !== 'undefined') ? KX_NC_RETORNO_DESDE : '2026-09-01';
    (src.ajustesNC || []).forEach(function(a) {
      if (a.Historico === true) return; // carga histórica: no afecta stock
      if (a.Tipo !== 'Salida_NC') return;
      var _mn = _norm(a.Motivo).normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]/g, '');
      if (_mn !== 'reacondicionamiento' && _mn !== 'retornoconforme' && _mn !== 'retornoabodegaconforme') return;
      var cant = Number(a.Cantidad) || 0;
      if (cant <= 0) return;
      if (_ncRetDesde && (a.Fecha || '') < _ncRetDesde) return;
      movs.push({
        fecha: a.Fecha || '', tipo: 'Entrada', modulo: 'Bodega NC',
        remision: a.Remision || '', empresa: a.Empresa || '',
        producto: _normProd(a.Producto),
        presentacion: a.Presentacion || '', cantidad: cant
      });
    });

    // Ajustes manuales y Saldos Iniciales
    (src.ajustes || []).forEach(function(a) {
      var cant = Number(a.Cantidad) || 0;
      if (cant <= 0) return;
      var tipo = a.Tipo || '';
      var esTipo, modulo;
      if (tipo === 'Saldo_Inicial') { esTipo = 'Entrada'; modulo = 'Saldo Inicial'; }
      else if (tipo === 'Ajuste_Sobrante') { esTipo = 'Entrada'; modulo = 'Ajuste'; }
      else if (tipo === 'Ajuste_Faltante') { esTipo = 'Salida'; modulo = 'Ajuste'; }
      else return;
      movs.push({
        fecha: a.Fecha || '', tipo: esTipo, modulo: modulo,
        remision: '', empresa: a.Empresa || '',
        producto: _normProd(a.Producto),
        presentacion: a.Presentacion || '', cantidad: cant
      });
    });

    // Regla global: sin remisión solo se admiten Saldo Inicial y Ajustes
    movs = movs.filter(function(m) {
      if (m.modulo === 'Saldo Inicial' || m.modulo === 'Ajuste') return true;
      return !!(m.remision && String(m.remision).trim());
    });

    return movs;
  }

  // Suma Entrada/Salida por (producto, empresa) a partir de la
  // fecha del Saldo Inicial más antiguo. Idéntico a
  // js/kardex.js:calcularExistencias (líneas 1974-2010).
  function computeSaldosPorEmpresa(kxMovimientos) {
    var saldos = {}; // producto → { empresa: cantidad }

    var fechaCorte = null;
    kxMovimientos.forEach(function(m) {
      if (m.modulo === 'Saldo Inicial' && m.fecha && !_esGranel(m.empresa)) { // GRANEL no mueve el corte del holding
        if (!fechaCorte || m.fecha < fechaCorte) fechaCorte = m.fecha;
      }
    });

    kxMovimientos.forEach(function(m) {
      if (!m.producto || !m.empresa) return;
      if (fechaCorte && m.fecha < fechaCorte) return;
      var prodKey = m.producto;
      if (!saldos[prodKey]) saldos[prodKey] = {};
      if (typeof saldos[prodKey][m.empresa] === 'undefined') {
        saldos[prodKey][m.empresa] = 0;
      }
      if (m.tipo === 'Entrada') saldos[prodKey][m.empresa] += m.cantidad;
      else                       saldos[prodKey][m.empresa] -= m.cantidad;
    });

    return saldos;
  }

  // Columnas que loadSnapshot pide a cada fuente. Única fuente de verdad: el
  // dashboard las une con las suyas para bajar cada tabla UNA sola vez
  // (opts.prefetched) y aun así entregar al cálculo exactamente estas columnas.
  var SNAPSHOT_COLS = {
    pedidos:          'Nombre_Empresa,Cant_Entregada,Estado_2,Producto,Presentacion,Remisiones,Fecha_Ult_Entrega,Fecha_Pedido,Historico',
    ingresos:         'Cantidad,Origen,Empresa_Destino,Empresa_Origen,Fecha,Remision_Destino,Remision_Origen,Producto,Presentacion,Historico',
    ordenes:          'id,Consecutivo,pedido_id,Estado_Aprobacion,Cantidad,Remision,Remision_Origen,Empresa_Destino,Empresa_Origen,Fecha,Producto,Presentacion,Estado,Tipo,Bodega,Ref_Pedido,Traslado_Diferido',
    muestras:         'Cant_Entregada,Remision,Fecha_Despacho,Fecha_Entrega,Fecha_Solicitud,Empresa,Producto,Presentacion,Tipo_Solicitud,Historico',
    reenvases:        'Empresa,Empresa_Destino,Bodega,Cantidad,Remision,Remision_Destino,Fecha,Producto,Presentacion,Historico',
    devoluciones:     'Cant_Entregada,Cantidad,Estado,Bodega_Ingreso,Bodega_Salida,Fecha_Devolucion,Fecha,Fecha_Salida,Remision,Remision_Ingreso,Remision_Salida,Empresa,Producto,Presentacion,Historico',
    ajustes:          'id,Cantidad,Tipo,Fecha,Empresa,Producto,Presentacion',
    ajustesNC:        'id,Cantidad,Tipo,Motivo,Fecha,Remision,Empresa,Producto,Presentacion,Historico',
    cambios:          'Tipo_Linea,Cantidad,Estado,Consecutivo,Remision_Ingreso,Remision_Salida,Fecha_Ingreso,Fecha_Salida,Fecha_Solicitud,Empresa,Producto,Bodega_Ingreso,Bodega_Salida,Historico,Cierre_Sin_Recepcion,Cierre_Con_Faltante,Movs_Ingreso,Movs_Salida',
    remAnuladas:      'Remision',
    apartadosPedido:  'id,pedido_id,empresa_pedido,consecutivo,cliente,producto,presentacion,empresa_stock,cantidad,estado,plazo_pago,precio_facturacion,fecha_compromiso,bonificado,orden_compra_id,notas',
    apartadosMuestra: 'id,muestra_id,empresa_muestra,consecutivo,responsable,solicitante,producto,presentacion,empresa_stock,cantidad,estado,fecha_despacho,fecha_aplicacion'
  };

  // 'a,b' + 'b,c' → 'a,b,c' (sin repetir; conserva el orden).
  function unirColumnas(a, b) {
    var visto = {}, out = [];
    ((a || '') + ',' + (b || '')).split(',').forEach(function(c) {
      c = c.trim();
      if (c && !visto[c]) { visto[c] = true; out.push(c); }
    });
    return out.join(',');
  }

  // Deja en cada fila de resp[arrKey] solo las columnas pedidas: equivale a
  // haber consultado únicamente esas (incluye __row, como _addRow). No muta la
  // respuesta original porque otro consumidor puede estar leyéndola.
  function proyectarRespuesta(resp, arrKey, colsCsv) {
    if (!resp || !resp.ok || !Array.isArray(resp[arrKey])) return resp;
    var cols = colsCsv.split(',').map(function(c) { return c.trim(); });
    var tieneId = cols.indexOf('id') >= 0;
    var out = {};
    Object.keys(resp).forEach(function(k) { out[k] = resp[k]; });
    out[arrKey] = resp[arrKey].map(function(row) {
      var o = {};
      for (var i = 0; i < cols.length; i++) o[cols[i]] = row[cols[i]];
      o.__row = tieneId ? o.id : undefined;
      return o;
    });
    return out;
  }

  // opts.prefetched (opcional): { pedidos, ingresos, ordenes, muestras,
  // reenvases, devoluciones, cambios } → promesa de la respuesta de apiGet ya
  // pedida con un SUPERCONJUNTO de SNAPSHOT_COLS. Se usa en vez de volver a
  // consultar la tabla y se proyecta a SNAPSHOT_COLS, de modo que el cálculo
  // ve las mismas filas que con su propia consulta. Sin opts nada cambia.
  async function loadSnapshot(opts) {
    if (typeof _authReady !== 'undefined') {
      try { await _authReady; } catch(e) {}
    }
    var pre = (opts && opts.prefetched) || {};
    function fuente(key, action, arrKey) {
      if (pre[key]) {
        return Promise.resolve(pre[key]).then(function(r) {
          return proyectarRespuesta(r, arrKey, SNAPSHOT_COLS[key]);
        });
      }
      return apiGet(action, { columns: SNAPSHOT_COLS[key] });
    }
    var res = await Promise.all([
      fuente('pedidos', 'getPedidos', 'pedidos')
        .catch(function() { return { ok: true, pedidos: [] }; }),
      fuente('ingresos', 'getIngresos', 'ingresos')
        .catch(function() { return { ok: true, ingresos: [] }; }),
      fuente('ordenes', 'getOrdenesCompra', 'ordenes')
        .catch(function() { return { ok: true, ordenes: [] }; }),
      fuente('muestras', 'getMuestras', 'muestras')
        .catch(function() { return { ok: true, muestras: [] }; }),
      fuente('reenvases', 'getReenvases', 'reenvases')
        .catch(function() { return { ok: true, reenvases: [] }; }),
      fuente('devoluciones', 'getDevoluciones', 'devoluciones')
        .catch(function() { return { ok: true, devoluciones: [] }; }),
      fuente('ajustes', 'getKardexAjustes', 'ajustes')
        .catch(function() { return { ok: true, ajustes: [] }; }),
      fuente('ajustesNC', 'getKardexNC', 'ajustesNC')
        .catch(function() { return { ok: true, ajustesNC: [] }; }),
      fuente('cambios', 'getCambios', 'cambios')
        .catch(function() { return { ok: true, cambios: [] }; }),
      fuente('remAnuladas', 'getRemisionesAnuladas', 'remisionesAnuladas')
        .catch(function() { return { ok: true, remisionesAnuladas: [] }; }),
      // ok:false si la lectura de apartados falla: el snapshot sigue saliendo (sin esa capa,
      // como siempre) pero `apartadosOk` avisa a quien necesite fiarse de ella.
      fuente('apartadosPedido', 'getApartadosPedido', 'apartados')
        .catch(function() { return { ok: false, apartados: [] }; }),
      fuente('apartadosMuestra', 'getApartadosMuestra', 'apartados')
        .catch(function() { return { ok: false, apartados: [] }; })
    ]);

    var sources = {
      pedidos:      (res[0].pedidos      || []).filter(function(p) {
        return p.Nombre_Empresa !== 'Nombre_Empresa' && p.Cliente !== 'Cliente';
      }),
      ingresos:     res[1].ingresos      || [],
      ordenes:      res[2].ordenes       || [],
      muestras:     res[3].muestras      || [],
      reenvases:    res[4].reenvases     || [],
      devoluciones: res[5].devoluciones  || [],
      ajustes:      res[6].ajustes       || [],
      ajustesNC:    res[7].ajustesNC     || [],
      cambios:      res[8].cambios       || []
    };
    var remAnuladas = res[9].remisionesAnuladas || [];
    // Apartados de pedido + de muestra: ambos son la misma capa derivada
    // sobre `saldos` (reservan stock sin descontar existencia física).
    // computeApartadoPorEmpresa solo lee estado/producto/empresa_stock/cantidad,
    // así que se concatenan sin normalizar.
    var apartadosPedido  = (res[10] && res[10].apartados) || [];
    var apartadosMuestra = (res[11] && res[11].apartados) || [];
    apartadosMuestra.forEach(function(a) { a._esMuestra = true; });
    var apartados = apartadosPedido.concat(apartadosMuestra);

    var kxMovs = buildKxMovimientos(sources);

    if (remAnuladas.length) {
      var remAnuladasSet = {};
      remAnuladas.forEach(function(ra) {
        var r = String(ra.Remision || '').trim();
        if (r) remAnuladasSet[r] = true;
      });
      kxMovs = kxMovs.filter(function(m) {
        return !remAnuladasSet[String(m.remision || '').trim()];
      });
    }

    var saldos = computeSaldosPorEmpresa(kxMovs);
    var apartadoPorEmpresa = computeApartadoPorEmpresa(apartados, sources.ordenes);

    return {
      sources: sources,
      kxMovimientos: kxMovs,
      saldos: saldos,
      apartados: apartados,
      apartadoPorEmpresa: apartadoPorEmpresa,
      apartadosOk: !!(res[10] && res[10].ok !== false) && !!(res[11] && res[11].ok !== false)
    };
  }

  // ═════════════════════════════════════════════════════════
  // Capa "apartado" — derivada sobre saldos, NUNCA lo modifica.
  // ═════════════════════════════════════════════════════════
  //
  // Un apartado reserva stock para un pedido sin descontar la
  // existencia física. Dos fuentes:
  //   • filas de apartados_pedido con estado 'Activo'  (misma empresa)
  //   • OC Tipo='Traslado' abiertas ligadas a un pedido (otra empresa)
  //     → apartado contra Empresa_Origen
  // Devuelve { _normProd(producto) → { empresa_stock: cantidad } }.
  function computeApartadoPorEmpresa(apartados, ordenes) {
    var out = {};
    function add(prod, emp, c) {
      var p = _normProd(prod);
      var e = String(emp || '').trim();
      var n = Number(c) || 0;
      if (!p || !e || n <= 0) return;
      if (!out[p]) out[p] = {};
      out[p][e] = (out[p][e] || 0) + n;
    }
    (apartados || []).forEach(function(a) {
      if (String(a.estado || '') !== 'Activo') return;
      add(a.producto, a.empresa_stock, a.cantidad);
    });
    (ordenes || []).forEach(function(oc) {
      if (!esSolicitudCompraViva(oc)) return;
      if (String(oc.Remision_Origen || '').trim()) return; // ya salió del origen
      if (!String(oc.Ref_Pedido || '').trim()) return;     // solo traslados ligados a un pedido
      add(oc.Producto, oc.Empresa_Origen, oc.Cantidad);
    });
    return out;
  }

  function getApartadoEspecifico(snapshot, empresa, producto) {
    if (!snapshot || !snapshot.apartadoPorEmpresa) return 0;
    var m = snapshot.apartadoPorEmpresa[_normProd(producto)] || {};
    return m[empresa] || 0;
  }

  function getDisponibleNeto(snapshot, empresa, producto) {
    return getPorEmpresaEspecifica(snapshot, empresa, producto)
         - getApartadoEspecifico(snapshot, empresa, producto);
  }

  // QUIÉN tiene apartado un producto, en cualquier empresa visible al usuario. Usa las mismas
  // dos fuentes y los mismos criterios que computeApartadoPorEmpresa, así que lo que suma por
  // empresa coincide con el «(n apartado)» del selector de pedidos. Cada elemento:
  //   { tipo, empresa_stock, cantidad, ... } con tipo
  //     'apartado'  → fila Activa de apartados_pedido (empresa_pedido, consecutivo, cliente,
  //                   pedido_id, notas)
  //     'muestra'   → fila Activa de apartados_muestra (empresa_pedido = empresa de la muestra,
  //                   consecutivo, cliente = responsable/solicitante)
  //     'solicitud' → OC de traslado viva ligada a un pedido, apartada contra Empresa_Origen
  //                   (ref_pedido, pedido_id, oc_id, oc_consecutivo, aprobacion)
  // opts.soloGranel igual que en getPorEmpresa.
  function getApartadoDetalle(snapshot, producto, opts) {
    if (!snapshot) return [];
    var prodKey = _normProd(producto);
    var base = (opts && opts.soloGranel) ? [EMPRESA_GRANEL] : EMPRESAS_HOLDING;
    var visibles = (typeof AUTH !== 'undefined' && AUTH.getFilteredEmpresas)
      ? AUTH.getFilteredEmpresas(base)
      : base;
    var permitidas = {};
    visibles.forEach(function(e) { permitidas[e.value] = true; });
    var out = [];
    (snapshot.apartados || []).forEach(function(a) {
      if (String(a.estado || '') !== 'Activo') return;
      if (_normProd(a.producto) !== prodKey) return;
      var emp = String(a.empresa_stock || '').trim();
      var n = Number(a.cantidad) || 0;
      if (!emp || !permitidas[emp] || n <= 0) return;
      if (a._esMuestra) {
        out.push({
          tipo: 'muestra', empresa_stock: emp, cantidad: n, empresa_pedido: a.empresa_muestra || '',
          consecutivo: a.consecutivo || '', cliente: a.responsable || a.solicitante || ''
        });
      } else {
        out.push({
          tipo: 'apartado', empresa_stock: emp, cantidad: n, pedido_id: a.pedido_id,
          empresa_pedido: a.empresa_pedido || '', consecutivo: a.consecutivo || '',
          cliente: a.cliente || '', notas: a.notas || ''
        });
      }
    });
    ((snapshot.sources && snapshot.sources.ordenes) || []).forEach(function(oc) {
      if (!esSolicitudCompraViva(oc)) return;
      if (String(oc.Remision_Origen || '').trim()) return; // ya salió del origen
      if (!String(oc.Ref_Pedido || '').trim()) return;     // solo traslados ligados a un pedido
      if (_normProd(oc.Producto) !== prodKey) return;
      var emp = String(oc.Empresa_Origen || '').trim();
      var n = Number(oc.Cantidad) || 0;
      if (!emp || !permitidas[emp] || n <= 0) return;
      out.push({
        tipo: 'solicitud', empresa_stock: emp, cantidad: n, ref_pedido: oc.Ref_Pedido,
        pedido_id: oc.pedido_id != null ? oc.pedido_id : null,
        oc_id: oc.id != null ? oc.id : null,
        oc_consecutivo: oc.Consecutivo || '', aprobacion: oc.Estado_Aprobacion || '',
        // OC «diferida»: su existencia solo se mueve al remisionar el pedido (sigue apartando en el origen)
        diferida: !!oc.Traslado_Diferido
      });
    });
    return out;
  }

  // Devuelve [{empresa, sigla, disponible, apartado, disponibleNeto}]
  // ordenado por sigla, filtrado por las empresas visibles al usuario (AUTH).
  //   presentacion → ignorada (todos los llamadores la pasan por
  //                  compatibilidad con getPorEmpresaEspecifica).
  //   opts.neto = true → filtra/ordena por disponibleNeto (para el modal de
  //                      apartar); por defecto filtra por disponible físico > 0.
  //   opts.soloGranel = true → universo de empresas = solo GRANEL, en vez del
  //                      holding (pedidos de la bodega Granel: solo pueden
  //                      descontar su propio stock, nunca el de otra empresa).
  //
  // OJO: `opts` tiene que ser el 4.º parámetro (con `presentacion` real de
  // por medio) porque TODOS los llamadores invocan la función como
  // getPorEmpresa(snap, producto, presentacion, opts). Antes `opts` estaba
  // declarado como 3.er parámetro: recibía por error el string de
  // `presentacion` y el objeto de opciones real se perdía silenciosamente
  // (opts.neto/opts.soloGranel nunca se evaluaban a true). Bug preexistente
  // que además desactivaba el filtro de "disponible neto" (apartados) en
  // pedidos.js/muestras.js/asignacion-inventario.js.
  function getPorEmpresa(snapshot, producto, presentacion, opts) {
    if (!snapshot || !snapshot.saldos) return [];
    var neto = !!(opts && opts.neto);
    var soloGranel = !!(opts && opts.soloGranel);
    var prodKey = _normProd(producto);
    var perEmp = snapshot.saldos[prodKey] || {};
    var perApa = (snapshot.apartadoPorEmpresa && snapshot.apartadoPorEmpresa[prodKey]) || {};

    var base = soloGranel ? [EMPRESA_GRANEL] : EMPRESAS_HOLDING;
    var visibles = (typeof AUTH !== 'undefined' && AUTH.getFilteredEmpresas)
      ? AUTH.getFilteredEmpresas(base)
      : base;
    var permitidas = {};
    visibles.forEach(function(e) { permitidas[e.value] = true; });

    // Universo de empresas: las que tienen saldo o apartado.
    var empresas = {};
    Object.keys(perEmp).forEach(function(e) { empresas[e] = true; });
    Object.keys(perApa).forEach(function(e) { empresas[e] = true; });

    var out = [];
    Object.keys(empresas).forEach(function(emp) {
      if (!permitidas[emp]) return;
      var disp = perEmp[emp] || 0;
      var apa = perApa[emp] || 0;
      var netoVal = disp - apa;
      if (neto ? (netoVal <= 0) : (disp <= 0)) return;
      out.push({
        empresa: emp,
        sigla: (typeof getSigla === 'function') ? getSigla(emp) : emp,
        disponible: disp,
        apartado: apa,
        disponibleNeto: netoVal
      });
    });
    out.sort(function(a, b) { return a.sigla.localeCompare(b.sigla, 'es'); });
    return out;
  }

  function getPorEmpresaEspecifica(snapshot, empresa, producto) {
    if (!snapshot || !snapshot.saldos) return 0;
    var prodKey = _normProd(producto);
    var perEmp = snapshot.saldos[prodKey] || {};
    return perEmp[empresa] || 0;
  }


  // ═════════════════════════════════════════════════════════
  // API B) INVENTARIO — compatibilidad con inventario.js
  // ═════════════════════════════════════════════════════════
  //
  // Estas funciones consumen las variables globales de inventario.js
  // (inventario, pedidos, reenvasesInv, etc.) y NO cambian su
  // comportamiento previo. Mantienen la lógica original basada en
  // la tabla Inventario + módulos de movimientos, con la resta del
  // "comprometido" (pedidos pendientes) que el módulo Inventario
  // usa para pintar su columna "Disponible".

  function _computeComprometido_Inv(pedidos) {
    var comp = {};
    (pedidos || []).forEach(function(p) {
      if (p.Historico === true) return; // carga histórica: no afecta existencias
      var prod = _norm(p.Producto);
      if (!prod) return;
      var pedida = Number(p.Cantidad) || 0;
      var entregada = Number(p.Cant_Entregada) || 0;
      var pendiente = Math.max(0, pedida - entregada);
      var estado2 = (p.Estado_2 || '').toLowerCase();
      if (estado2 === 'cerrado' || estado2 === 'alistado' ||
          estado2 === 'anulado' || estado2 === 'bloqueado por cartera' ||
          estado2 === 'pendiente de aprobación') return;
      if (!comp[prod]) comp[prod] = 0;
      comp[prod] += pendiente;
    });
    return comp;
  }

  function _computeMovimientos_Inv(sources) {
    var mov = {};
    function add(empresa, producto, cantidad) {
      var prod = _norm(producto);
      if (!prod) return;
      var key = _norm(empresa) + '||' + prod;
      if (!mov[key]) mov[key] = 0;
      mov[key] += cantidad;
    }
    (sources.reenvases || []).forEach(function(re) {
      if (re.Historico === true) return; // carga histórica: no afecta existencias
      if (!_esBueno(re.Bodega || 'Productos Buenos')) return;
      var cant = Number(re.Cantidad) || 0;
      add(re.Empresa, re.Producto, -cant);
      if (re.Empresa_Destino) add(re.Empresa_Destino, re.Producto, cant);
    });
    (sources.muestras || []).forEach(function(m) {
      if (m.Historico === true) return; // carga histórica: no afecta existencias
      if ((m.Tipo_Solicitud || 'Despacho') === 'Produccion') return;
      var cant = Number(m.Cant_Entregada) || 0;
      if (cant <= 0) return;
      add(m.Empresa, m.Producto, -cant);
    });
    (sources.ingresos || []).forEach(function(ing) {
      if (ing.Historico === true) return; // carga histórica: no afecta existencias
      var cant = Number(ing.Cantidad) || 0;
      if (cant <= 0) return;
      if (ing.Empresa_Origen)  add(ing.Empresa_Origen,  ing.Producto, -cant);
      if (ing.Empresa_Destino) add(ing.Empresa_Destino, ing.Producto,  cant);
    });
    (sources.ordenes || []).forEach(function(oc) {
      if ((oc.Estado || '').toLowerCase() === 'anulada') return;
      var cant = Number(oc.Cantidad) || 0;
      if (cant <= 0) return;
      var remDest = String(oc.Remision || '').trim();
      var remOrig = String(oc.Remision_Origen || '').trim();
      if (!remDest && !remOrig) return;
      var tipo = (oc.Tipo || 'Compra');
      if (tipo === 'Traslado') {
        if (remOrig && oc.Empresa_Origen)  add(oc.Empresa_Origen,  oc.Producto, -cant);
        if (remDest && oc.Empresa_Destino) add(oc.Empresa_Destino, oc.Producto,  cant);
      } else {
        if (remOrig && oc.Empresa_Origen && oc.Empresa_Origen !== oc.Empresa_Destino) {
          add(oc.Empresa_Origen, oc.Producto, -cant);
        }
        if (remDest && _esBueno(oc.Bodega)) {
          add(oc.Empresa_Destino, oc.Producto, cant);
        }
      }
    });
    (sources.devoluciones || []).forEach(function(d) {
      if (d.Historico === true) return; // carga histórica: no afecta existencias
      if ((d.Estado || '').toLowerCase() !== 'tramitada') return;
      var cant = Number(d.Cantidad) || 0;
      if (cant <= 0) return;
      if (String(d.Remision_Ingreso || '').trim() && _esBueno(d.Bodega_Ingreso)) {
        add(d.Empresa, d.Producto, cant);
      }
      if (String(d.Remision_Salida || '').trim() && _esBueno(d.Bodega_Salida)) {
        add(d.Empresa, d.Producto, -cant);
      }
    });
    var cambiosGrp = {};
    (sources.cambios || []).forEach(function(c) {
      if (c.Historico === true) return; // carga histórica: no afecta existencias
      var gk = (c.Empresa || '') + '||' + (c.Consecutivo || c.id);
      if (!cambiosGrp[gk]) cambiosGrp[gk] = [];
      cambiosGrp[gk].push(c);
    });
    Object.keys(cambiosGrp).forEach(function(gk) {
      var lines = cambiosGrp[gk];
      var hdr = lines[0];
      var estCam = (hdr.Estado || '').toLowerCase();
      if (estCam !== 'cerrado' && estCam !== 'parcial') return;
      var tieneEntregar = camGrupoTieneEntregar(lines);
      // Cada lado cuenta solo por las remisiones registradas, con la cantidad de cada una
      // (camEventosLinea, shared.js): un trámite parcial aporta solo lo que realmente entró o salió.
      var hayRemIng = false, hayRemSal = false;
      lines.forEach(function(l) {
        if (camLadoAplica(l, 'ingreso', tieneEntregar) && camEventosLinea(l, 'ingreso').length) hayRemIng = true;
        if (camLadoAplica(l, 'salida', tieneEntregar) && camEventosLinea(l, 'salida').length) hayRemSal = true;
      });
      // Compat.: cambios cerrados antiguos sin remisiones guardadas → contar ambos lados completos.
      // Excepción: "cerrado sin recepción" (sin ingreso ni salida) no mueve inventario.
      if (estCam === 'cerrado' && !hayRemIng && !hayRemSal && hdr.Cierre_Sin_Recepcion !== true && hdr.Cierre_Con_Faltante !== true) {
        lines.forEach(function(l) {
          var cant = Number(l.Cantidad) || 0;
          if (cant <= 0) return;
          if (l.Tipo_Linea === 'CAMBIAR' && _esBueno(hdr.Bodega_Ingreso)) add(hdr.Empresa, l.Producto, cant);
          if (((tieneEntregar && l.Tipo_Linea === 'ENTREGAR') || (!tieneEntregar && l.Tipo_Linea === 'CAMBIAR')) && _esBueno(hdr.Bodega_Salida)) {
            add(hdr.Empresa, l.Producto, -cant);
          }
        });
        return;
      }
      lines.forEach(function(l) {
        if (camLadoAplica(l, 'ingreso', tieneEntregar)) {
          camEventosLinea(l, 'ingreso').forEach(function(e) { if (e.cant > 0 && _esBueno(e.bodega)) add(hdr.Empresa, l.Producto, e.cant); });
        }
        if (camLadoAplica(l, 'salida', tieneEntregar)) {
          camEventosLinea(l, 'salida').forEach(function(e) { if (e.cant > 0 && _esBueno(e.bodega)) add(hdr.Empresa, l.Producto, -e.cant); });
        }
      });
    });
    (sources.entregasPedido || []).forEach(function(e) {
      var cant = Number(e.cantidad) || 0;
      if (cant <= 0) return;
      add(e.empresa_stock, e.producto, -cant);
    });
    return mov;
  }

  function _enrichInventarioRows(rows, comprometido, movimientos) {
    (rows || []).forEach(function(r) {
      var prod = _norm(r.Producto);
      var emp = _norm(r.Empresa);
      var stock = Number(r.Cantidad) || 0;
      var comp = comprometido[prod] || 0;
      var m = movimientos[emp + '||' + prod] || 0;
      r._comprometido = comp;
      r._movimientos = m;
      r._disponible = stock - comp + m;
    });
    return rows;
  }


  // ═════════════════════════════════════════════════════════
  // Exportar
  // ═════════════════════════════════════════════════════════

  async function debugProducto(filtro) {
    var snap = await loadSnapshot();
    var movs = snap.kxMovimientos;
    var f = (filtro || '').toUpperCase();
    var encontrados = movs.filter(function(m) {
      return m.producto && m.producto.toUpperCase().indexOf(f) >= 0;
    });
    var porEmpresa = {};
    encontrados.forEach(function(m) {
      var k = m.empresa;
      if (!porEmpresa[k]) porEmpresa[k] = { entradas: [], salidas: [], saldo: 0 };
      if (m.tipo === 'Entrada') {
        porEmpresa[k].entradas.push(m);
        porEmpresa[k].saldo += m.cantidad;
      } else {
        porEmpresa[k].salidas.push(m);
        porEmpresa[k].saldo -= m.cantidad;
      }
    });
    console.log('=== DEBUG Existencias (' + filtro + ') ===');
    console.log('Total movimientos:', encontrados.length);
    Object.keys(porEmpresa).sort().forEach(function(emp) {
      var d = porEmpresa[emp];
      console.log('\n--- ' + emp + ' --- Saldo: ' + d.saldo);
      console.log('Entradas (' + d.entradas.length + '):');
      d.entradas.forEach(function(m) {
        console.log('  +' + m.cantidad, m.modulo, m.remision, m.fecha);
      });
      console.log('Salidas (' + d.salidas.length + '):');
      d.salidas.forEach(function(m) {
        console.log('  -' + m.cantidad, m.modulo, m.remision, m.fecha);
      });
    });
    console.log('\nSaldos snapshot:', snap.saldos[_normProd(filtro)] || 'No encontrado (busca nombre exacto)');
    return porEmpresa;
  }

  global.Existencias = {
    loadSnapshot: loadSnapshot,
    SNAPSHOT_COLS: SNAPSHOT_COLS,
    unirColumnas: unirColumnas,
    proyectarRespuesta: proyectarRespuesta,
    getPorEmpresa: getPorEmpresa,
    getPorEmpresaEspecifica: getPorEmpresaEspecifica,
    getApartadoEspecifico: getApartadoEspecifico,
    getApartadoDetalle: getApartadoDetalle,
    getDisponibleNeto: getDisponibleNeto,
    computeApartadoPorEmpresa: computeApartadoPorEmpresa,
    buildKxMovimientos: buildKxMovimientos,
    computeSaldosPorEmpresa: computeSaldosPorEmpresa,
    debug: debugProducto
  };

  // Compatibilidad con inventario.js (globals antiguos).
  global.computeComprometido = function() {
    return _computeComprometido_Inv(typeof pedidos !== 'undefined' ? pedidos : []);
  };
  global.computeMovimientos = function() {
    return _computeMovimientos_Inv({
      reenvases:      typeof reenvasesInv     !== 'undefined' ? reenvasesInv     : [],
      ingresos:       typeof ingresosInv      !== 'undefined' ? ingresosInv      : [],
      muestras:       typeof muestrasInv      !== 'undefined' ? muestrasInv      : [],
      devoluciones:   typeof devolucionesInv  !== 'undefined' ? devolucionesInv  : [],
      cambios:        typeof cambiosMercInv   !== 'undefined' ? cambiosMercInv   : [],
      ordenes:        typeof ordenesCompraInv !== 'undefined' ? ordenesCompraInv : [],
      entregasPedido: typeof entregasPedidoInv !== 'undefined' ? entregasPedidoInv : []
    });
  };
  global.enrichInventario = function() {
    var comp = global.computeComprometido();
    var mov = global.computeMovimientos();
    _enrichInventarioRows(typeof inventario !== 'undefined' ? inventario : [], comp, mov);
  };
})(window);
