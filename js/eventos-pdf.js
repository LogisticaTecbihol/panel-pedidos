// PDF de una solicitud de evento (formato MC-ISO-FO01): COPIA del PDF del módulo Eventos de Mercadeo de panel-pqrs
// (js/panel/eventos-pdf.js), para que Solicitudes de Eventos muestre el MISMO documento: estado y aprobaciones, las secciones
// 1–5 del formato, archivos adjuntos, el checklist de actividades de Mercadeo con su avance y los archivos de cada actividad (sin las
// notas internas: el puente no las entrega; `solicitud` las imprime solo si llegan), el
// registro de asistentes (todos los datos de la planilla, decisión del 2026-12-01) y el registro fotográfico del evento.
//
// `L`, `vacio`, `fecha`, `p2`, `fechaHora`, `hhmm`, `monto`, `tam`, `etiqueta`, `marcados`, `reducirImagen`, el bloque «Vista previa
// de los archivos adjuntos» (de `PDFJS` a `prepararAdjuntos`: la imagen o la primera página de cada adjunto, con pdf.js sin worker ni eval,
// compatible con la CSP de esta página), `solicitud`, `avisoPestana` y `nombreArchivo` son copia EXACTA de pqrs: si cambias una allá,
// cópiala aquí (y si el PDF empieza a usar otra
// columna de mercadeo_eventos, agrégala a COLS_PDF de la función `solicitud-evento-pedidos` de pqrs). Lo único propio de Pedidos
// es cómo llegan los datos: `ver` los pide con `o.cargar()` (acción `pdf` de la Edge Function `solicitud-evento`, que los trae
// del puente de pqrs) y `cargarFotos` descarga las fotos de URLs firmadas en vez de Storage. Los catálogos (objetivos, canales,
// materiales, logística) los pasa quien llama (EV_* de solicitudes-eventos.js), para no tener otra copia.
// Usa jsPDF 2.5.2 + jspdf-autotable 3.8.4 (las mismas que pqrs), cargadas con <script defer> en solicitudes-eventos.html.
var EVENTO_PDF = (function () {
  var AZUL = [26, 82, 118];
  var MODALIDAD = { fisico: 'Físico', virtual: 'Virtual', hibrido: 'Híbrido' };
  var ESTADO_T = { radicada: 'Radicada', en_revision: 'En revisión', aprobada: 'Aprobada', en_preparacion: 'En preparación', realizada: 'Realizada', cerrada: 'Cerrada', rechazada: 'Rechazada', cancelada: 'Cancelada' };
  // Igual que etiquetaEmpresa() de pqrs (js/shared/supabase-client.js): las empresas adicionales con su etiqueta; las del holding, la sigla.
  var EMPRESA_T = { CHIA_ABAGO: 'CHÍA ABAGÓ', TECBIHOL: 'TECBIHOL', OTROS: 'OTROS' };

  // Texto seguro para la fuente estándar: comillas y guiones tipográficos a su equivalente simple; lo que no cabe en Latin-1 se quita.
  function L(v) {
    if (v === null || v === undefined) return '';
    return String(v)
      .replace(/[‘’‚]/g, "'").replace(/[“”„]/g, '"')
      .replace(/[–—]/g, '-').replace(/…/g, '...').replace(/[•●]/g, '-')
      .replace(/[    ]/g, ' ')
      .replace(/[^\n -~¡-ÿ]/g, '');
  }
  function vacio(v) { var t = L(v).trim(); return t === '' ? '-' : t; }
  function fecha(d) {
    var m = /^(\d{4})-(\d{2})-(\d{2})/.exec(L(d));
    return m ? m[3] + '/' + m[2] + '/' + m[1] : '';
  }
  function p2(n) { return String(n).padStart(2, '0'); }
  function fechaHora(v) {
    if (!v) return '';
    var dt = new Date(v);
    if (isNaN(dt.getTime())) return '';
    return p2(dt.getDate()) + '/' + p2(dt.getMonth() + 1) + '/' + dt.getFullYear() + ' ' + p2(dt.getHours()) + ':' + p2(dt.getMinutes());
  }
  function hhmm(t) { return t ? String(t).slice(0, 5) : ''; }
  function monto(v) { return '$ ' + Math.round(Number(v) || 0).toLocaleString('es-CO'); }
  function tam(b) { return b > 1048576 ? (b / 1048576).toFixed(1).replace('.', ',') + ' MB' : Math.max(1, Math.round((b || 0) / 1024)) + ' KB'; }
  function etiqueta(cat, k) { var c = (cat || []).filter(function (x) { return x[0] === k; })[0]; return c ? c[1] : k; }
  function marcados(arr, cat, otro) {
    var l = (arr || []).map(function (k) { return etiqueta(cat, k); });
    if (L(otro).trim()) l.push('Otros: ' + L(otro).trim());
    return l.length ? l.map(function (x) { return '- ' + x; }).join('\n') : '-';
  }

  // Decodifica una imagen (Blob) y la dibuja reducida en un canvas: lado mayor <= `lado` px, fondo blanco (un PNG transparente no queda
  // negro al pasarlo a JPEG). Con <img> el navegador ya aplica la orientación EXIF de las fotos del celular, así que el canvas sale derecho.
  // Rechaza si el navegador no sabe leer el formato (p. ej. HEIC del iPhone en Chrome o Windows). La usan la subida de fotos y el PDF.
  async function reducirImagen(blob, lado) {
    var url = URL.createObjectURL(blob);
    try {
      var img = new Image();
      img.src = url;
      try { await img.decode(); } catch (_e) { throw new Error('el navegador no puede leer este formato de imagen (usa JPG o PNG)'); }
      var w = img.naturalWidth, h = img.naturalHeight;
      if (!w || !h) throw new Error('la imagen está vacía');
      var k = Math.min(1, lado / Math.max(w, h));
      var c = document.createElement('canvas');
      c.width = Math.max(1, Math.round(w * k));
      c.height = Math.max(1, Math.round(h * k));
      var g = c.getContext('2d');
      g.fillStyle = '#fff';
      g.fillRect(0, 0, c.width, c.height);
      g.drawImage(img, 0, 0, c.width, c.height);
      return c;
    } finally {
      URL.revokeObjectURL(url);
    }
  }

  // ── Vista previa de los archivos adjuntos (facsímil en el PDF) ──
  // Imagen: miniatura (la misma reducción de las fotos). PDF: su PRIMERA página, dibujada con pdf.js 3.11.174, que se carga solo si hay un
  // PDF adjunto. Va con scripts normales y sin Web Worker (el worker se carga como script y pdf.js lo usa en la página): así no choca con la
  // CSP de Pedidos. SIN eval (isEvalSupported: false): cierra CVE-2024-4367, un PDF malicioso no puede ejecutar código en el panel.
  // Lo demás (Excel, Word, …) sale como ficha con el tipo de archivo. Nada de esto se guarda: se arma cada vez que se genera el PDF.
  var PDFJS = 'https://cdn.jsdelivr.net/npm/pdfjs-dist@3.11.174/build/';
  var VISTA_MAX_BYTES = 20 * 1024 * 1024;   // un adjunto más pesado no se descarga solo para la vista previa
  var VISTA_LADO = 900, VISTA_PLAZO_MS = 25000;
  var pdfjsListo = null;

  function extArchivo(nombre) { var m = /\.([a-z0-9]{1,5})$/i.exec(L(nombre)); return m ? m[1].toUpperCase() : ''; }
  // 'imagen', 'pdf' u 'otro', por el tipo MIME o, si no viene, por la extensión.
  function claseArchivo(nombre, mime) {
    var ext = extArchivo(nombre).toLowerCase(), t = String(mime || '').toLowerCase();
    if (t === 'application/pdf' || ext === 'pdf') return 'pdf';
    if (/^image\/(jpeg|png|webp|gif|bmp)$/.test(t) || /^(jpe?g|png|webp|gif|bmp)$/.test(ext)) return 'imagen';
    return 'otro';
  }
  function cargarScript(src) {
    return new Promise(function (ok, ko) {
      var s = document.createElement('script');
      s.src = src; s.async = true;
      s.onload = function () { ok(); };
      s.onerror = function () { ko(new Error('no cargó el lector de PDF')); };
      document.head.appendChild(s);
    });
  }
  function cargarPdfjs() {
    if (!pdfjsListo) {
      pdfjsListo = cargarScript(PDFJS + 'pdf.min.js')
        .then(function () { return cargarScript(PDFJS + 'pdf.worker.min.js'); })
        .then(function () {
          var lib = window.pdfjsLib;
          if (!lib || !window.pdfjsWorker) throw new Error('no cargó el lector de PDF');
          lib.GlobalWorkerOptions.workerSrc = PDFJS + 'pdf.worker.min.js';
          return lib;
        })
        .catch(function (err) { pdfjsListo = null; throw err; });
    }
    return pdfjsListo;
  }
  function conPlazo(p, ms) {
    return Promise.race([p, new Promise(function (_ok, ko) { setTimeout(function () { ko(new Error('tardó demasiado')); }, ms); })]);
  }
  async function primeraPagina(blob, lado) {
    var lib = await cargarPdfjs();
    var tarea = lib.getDocument({ data: new Uint8Array(await blob.arrayBuffer()), isEvalSupported: false, disableAutoFetch: true, disableStream: true, disableRange: true });
    try {
      var doc = await tarea.promise;
      var pag = await doc.getPage(1);
      var v1 = pag.getViewport({ scale: 1 });
      var v = pag.getViewport({ scale: lado / Math.max(v1.width, v1.height) });
      var c = document.createElement('canvas');
      c.width = Math.max(1, Math.ceil(v.width));
      c.height = Math.max(1, Math.ceil(v.height));
      var g = c.getContext('2d');
      g.fillStyle = '#fff';
      g.fillRect(0, 0, c.width, c.height);
      // intent 'print': pdf.js dibuja sin requestAnimationFrame. El PDF se abre en una pestaña nueva y esta queda en segundo plano, donde el
      // navegador pausa requestAnimationFrame: con el modo normal la vista previa se quedaba colgada hasta el plazo.
      await pag.render({ canvasContext: g, viewport: v, intent: 'print' }).promise;
      return { canvas: c, paginas: doc.numPages };
    } catch (err) {
      if (err && err.name === 'PasswordException') throw new Error('protegido con contraseña');
      if (err && err.name === 'InvalidPDFException') throw new Error('el PDF está dañado');
      throw err;
    } finally {
      tarea.destroy();
    }
  }
  // Facsímil de un adjunto ya descargado: { data (dataURL JPEG), w, h, paginas? }. Lanza si no se puede leer.
  async function vistaAdjunto(blob, nombre, mime) {
    if (claseArchivo(nombre, mime) === 'imagen') {
      var ci = await reducirImagen(blob, VISTA_LADO);
      return { data: ci.toDataURL('image/jpeg', 0.75), w: ci.width, h: ci.height };
    }
    var r = await conPlazo(primeraPagina(blob, VISTA_LADO), VISTA_PLAZO_MS);
    return { data: r.canvas.toDataURL('image/jpeg', 0.75), w: r.canvas.width, h: r.canvas.height, paginas: r.paginas };
  }
  // Prepara la vista previa de cada adjunto (de a 2 a la vez). `bajar(fila)` devuelve el Blob del archivo (cada panel lo trae a su manera).
  // Cada resultado lleva nombre, tamaño, extensión y, o bien el facsímil (data, w, h, paginas), o bien `aviso` con por qué no lo hay.
  async function prepararAdjuntos(filas, bajar, progreso) {
    var out = new Array(filas.length), sig = 0, hechas = 0;
    async function trabajador() {
      while (sig < filas.length) {
        var i = sig++, a = filas[i];
        var r = { nombre_original: a.nombre_original, tamano_bytes: a.tamano_bytes, ext: extArchivo(a.nombre_original) };
        var clase = claseArchivo(a.nombre_original, a.tipo_mime);
        try {
          if (clase === 'otro') r.aviso = 'Sin vista previa para este tipo de archivo';
          else if ((a.tamano_bytes || 0) > VISTA_MAX_BYTES) r.aviso = 'Archivo muy pesado para la vista previa';
          else Object.assign(r, await vistaAdjunto(await bajar(a), a.nombre_original, a.tipo_mime));
        } catch (err) {
          r.aviso = 'No se pudo mostrar: ' + ((err && err.message) || 'error desconocido');
        }
        out[i] = r;
        hechas++;
        if (progreso) progreso(hechas, filas.length);
      }
    }
    var ps = [];
    for (var k = 0; k < Math.min(2, filas.length); k++) ps.push(trabajador());
    await Promise.all(ps);
    return out;
  }

  // ctx = { e (fila de mercadeo_eventos, más `asistentes_registrados`: número de personas del Registro de asistentes, null si no se
  //         pudo consultar), cat: { OBJETIVOS, CANALES, MATERIALES, LOGISTICA }, estado (texto), empresa (texto),
  //         checklist: [fila de mercadeo_evento_checklist], equipo: [{id,nombre}], adjuntos: [{nombre_original, tamano_bytes}],
  //         vistasAdjuntos: [resultado de prepararAdjuntos] (facsímiles; vacío si no hay adjuntos),
  //         vistasActividades: [{ actividad (texto), vistas: [resultado de prepararAdjuntos] }] (evidencia del checklist; opcional,
  //         vistasActividadesError: texto si no se pudo consultar),
  //         fotos: [{ data (dataURL JPEG) | error (texto), w, h, nombre_original, subido_por_nombre, creado_en }] o null si no se
  //         pudieron consultar (fotosError: texto),
  //         asistentes: [{ nombre, cedula, cultivo, municipio, departamento, vereda, hectareas, telefono, correo, usa_organicos }]
  //         (Registro de asistentes; opcional, asistentesError: texto si no se pudo consultar), generadoPor (texto), ahora (Date) }
  function solicitud(ctx) {
    var JsPDF = window.jspdf && window.jspdf.jsPDF;
    if (!JsPDF) throw new Error('La librería de PDF aún no cargó. Intenta de nuevo en unos segundos.');
    var doc = new JsPDF({ unit: 'mm', format: 'letter', orientation: 'portrait' });
    if (typeof doc.autoTable !== 'function') throw new Error('El complemento de tablas del PDF aún no cargó. Intenta de nuevo.');
    var e = ctx.e, cat = ctx.cat || {}, ahora = ctx.ahora || new Date();
    var W = doc.internal.pageSize.getWidth(), H = doc.internal.pageSize.getHeight(), M = 15, y = 16;
    var estilos = { fontSize: 8.5, cellPadding: 1.7, textColor: 30, lineColor: [200, 205, 210], overflow: 'linebreak' };
    var colEtiqueta = { 0: { fontStyle: 'bold', fillColor: [240, 244, 248], cellWidth: 48 } };

    function titulo(txt) {
      if (y > H - 38) { doc.addPage(); y = 16; }
      doc.setFont('helvetica', 'bold'); doc.setFontSize(11); doc.setTextColor(AZUL[0], AZUL[1], AZUL[2]);
      doc.text(L(txt), M, y); y += 3.5;
      doc.setTextColor(30);
    }
    function tabla(filas) {
      doc.autoTable({ startY: y, theme: 'grid', margin: { left: M, right: M }, styles: estilos, columnStyles: colEtiqueta, body: filas });
      y = doc.lastAutoTable.finalY + 6;
    }
    function seccion(txt, filas) { titulo(txt); tabla(filas.map(function (f) { return [f[0], vacio(f[1])]; })); }
    // Facsímiles de archivos (resultado de prepararAdjuntos), tres por fila: la imagen o la primera página del PDF ajustada a su recuadro;
    // si no hay vista previa, una ficha con el tipo de archivo y el motivo. Debajo, el nombre y «tipo - páginas - tamaño». `nota` (opcional)
    // va en una línea antes; `alias` distingue las imágenes de cada cuadrícula dentro del PDF.
    function cuadricula(lista, nota, alias) {
      var G3 = 5, CW3 = (W - 2 * M - 2 * G3) / 3, BH3 = 70, FILA3 = BH3 + 11;
      if (y + (nota ? 5 : 0) + FILA3 > H - 16) { doc.addPage(); y = 16; }
      if (nota) {
        doc.setFont('helvetica', 'italic'); doc.setFontSize(8); doc.setTextColor(110);
        doc.text(L(nota), M, y + 2);
        y += 5;
      }
      for (var q = 0; q < lista.length; q++) {
        var cq = q % 3, va = lista[q];
        if (cq === 0 && q > 0) y += FILA3;
        if (cq === 0 && y + FILA3 > H - 16) { doc.addPage(); y = 16; }
        var xq = M + cq * (CW3 + G3);
        if (va.data && va.w && va.h) {
          var sq = Math.min(CW3 / va.w, BH3 / va.h), iwq = va.w * sq, ihq = va.h * sq, ixq = xq + (CW3 - iwq) / 2, iyq = y + (BH3 - ihq) / 2;
          doc.addImage(va.data, 'JPEG', ixq, iyq, iwq, ihq, alias + q);
          doc.setDrawColor(190); doc.setLineWidth(0.2); doc.rect(ixq, iyq, iwq, ihq);
        } else {
          doc.setFillColor(245, 247, 250); doc.setDrawColor(210); doc.setLineWidth(0.2); doc.rect(xq, y, CW3, BH3, 'FD');
          doc.setFont('helvetica', 'bold'); doc.setFontSize(16); doc.setTextColor(AZUL[0], AZUL[1], AZUL[2]);
          doc.text(va.ext || 'ARCHIVO', xq + CW3 / 2, y + BH3 / 2 - 2, { align: 'center' });
          doc.setFont('helvetica', 'italic'); doc.setFontSize(7.5); doc.setTextColor(120);
          doc.text(doc.splitTextToSize(L(va.aviso || 'Sin vista previa'), CW3 - 8), xq + CW3 / 2, y + BH3 / 2 + 6, { align: 'center' });
        }
        doc.setFont('helvetica', 'bold'); doc.setFontSize(7.5); doc.setTextColor(50);
        var nomq = doc.splitTextToSize(L(va.nombre_original || 'archivo'), CW3 - 4);
        doc.text(nomq[0] + (nomq.length > 1 ? '...' : ''), xq, y + BH3 + 4);
        doc.setFont('helvetica', 'normal'); doc.setFontSize(7); doc.setTextColor(110);
        doc.text([va.ext, va.paginas ? va.paginas + (va.paginas === 1 ? ' página' : ' páginas') : '', tam(va.tamano_bytes)].filter(Boolean).join(' - '), xq, y + BH3 + 7.5);
      }
      doc.setTextColor(30);
      y += FILA3 + 4;
    }

    // ── Encabezado ──
    doc.setFont('helvetica', 'bold'); doc.setFontSize(14); doc.setTextColor(AZUL[0], AZUL[1], AZUL[2]);
    doc.text('SOLICITUD DE EVENTOS', M, y);
    doc.setFontSize(11); doc.text('EV-' + e.id, W - M, y, { align: 'right' });
    doc.setFontSize(9.5); doc.setFont('helvetica', 'normal'); doc.setTextColor(60);
    y += 5.5; doc.text('Formato MC-ISO-FO01 - Mercadeo', M, y);
    doc.setFont('helvetica', 'bold'); doc.text(L(ctx.estado), W - M, y, { align: 'right' });
    y += 3; doc.setDrawColor(AZUL[0], AZUL[1], AZUL[2]); doc.setLineWidth(0.5); doc.line(M, y, W - M, y);
    y += 6;
    doc.setFont('helvetica', 'bold'); doc.setFontSize(12); doc.setTextColor(30);
    var nom = doc.splitTextToSize(L(e.nombre), W - 2 * M);
    doc.text(nom, M, y); y += nom.length * 5 + 2;
    doc.setFont('helvetica', 'normal'); doc.setFontSize(9); doc.setTextColor(90);
    doc.text(L(ctx.empresa) + '  |  ' + (fecha(e.fecha_evento) || '-'), M, y); y += 6;
    doc.setTextColor(30);

    // ── Estado y aprobaciones ──
    var ant = e.dias_anticipacion === null || e.dias_anticipacion === undefined ? '' :
      e.dias_anticipacion + ' días' + (e.extemporanea ? ' (menos de 15 días: política incumplida, es una advertencia)' : '');
    var origen = e.origen === 'panel_pedidos' ? 'Desde Pedidos' + (e.origen_numero ? ' (SE-' + e.origen_numero + ')' : '') + (e.enviado_por_nombre ? ', enviada por ' + e.enviado_por_nombre : '') : 'Digitada en Mercadeo';
    var filasEstado = [
      ['Estado en Mercadeo', ctx.estado],
      ['Origen', origen],
      ['Fecha en que llegó la solicitud', fecha(e.fecha_radicacion)],
      ['Anticipación', ant],
    ];
    if (e.origen === 'panel_pedidos') filasEstado.push(['Aprobada en Pedidos', e.aprobada_origen_por_nombre ? e.aprobada_origen_por_nombre + (e.aprobada_origen_en ? ' el ' + fechaHora(e.aprobada_origen_en) : '') : '']);
    if (e.aprobado_por_nombre) filasEstado.push(['Aprobada por Mercadeo', e.aprobado_por_nombre + (e.aprobado_en ? ' el ' + fechaHora(e.aprobado_en) : '')]);
    if (e.rechazado_por_nombre || e.motivo_rechazo) filasEstado.push(['Rechazada', (e.rechazado_por_nombre || '') + (e.rechazado_en ? ' el ' + fechaHora(e.rechazado_en) : '') + (e.motivo_rechazo ? '. Motivo: ' + e.motivo_rechazo : '')]);
    if (e.cancelado_por_nombre || e.motivo_cancelacion) filasEstado.push(['Cancelada', (e.cancelado_por_nombre || '') + (e.cancelado_en ? ' el ' + fechaHora(e.cancelado_en) : '') + (e.motivo_cancelacion ? '. Motivo: ' + e.motivo_cancelacion : '')]);
    if (e.realizado_en) filasEstado.push(['Realizada', fechaHora(e.realizado_en)]);
    if (e.estado === 'realizada' || e.estado === 'cerrada') {
      filasEstado.push(['Base de datos de asistentes', e.bd_no_aplica ? 'No aplica' : (e.bd_asistentes_fecha ? 'Recibida el ' + fecha(e.bd_asistentes_fecha) : 'Pendiente')]);
    }
    // Personas digitadas en el Registro de asistentes (migración 0042); la lista completa va en su sección, «Registro de asistentes».
    // No es una columna: la agrega quien arma el PDF (`ver`, o el puente para Pedidos). null = no se pudo consultar; 0 o sin dato = no sale.
    var nAsis = e.asistentes_registrados;
    if (nAsis === null) filasEstado.push(['Asistentes registrados', 'No se pudo consultar']);
    else if (nAsis > 0) filasEstado.push(['Asistentes registrados', Number(nAsis).toLocaleString('es-CO') + (nAsis === 1 ? ' persona registrada' : ' personas registradas') + ' en la planilla de asistencia']);
    if (e.cerrado_en) filasEstado.push(['Cerrada', fechaHora(e.cerrado_en)]);
    seccion('Estado y aprobaciones', filasEstado);

    // ── 1. Solicitante ──
    seccion('1. Información general del solicitante', [
      ['Empresa', ctx.empresa],
      ['Nombre del solicitante', e.solicitante_nombre],
      ['Departamento / Área', e.solicitante_area],
      ['Correo electrónico', e.solicitante_correo],
      ['Teléfono de contacto', e.solicitante_telefono],
      ['Fecha límite de aprobación', fecha(e.fecha_limite_aprobacion)],
    ]);

    // ── 2. Detalles del evento ──
    var horario = hhmm(e.hora_inicio) ? hhmm(e.hora_inicio) + (hhmm(e.hora_fin) ? ' a ' + hhmm(e.hora_fin) : '') : '';
    var filasEvento = [
      ['Nombre del evento', e.nombre],
      ['Descripción', e.descripcion],
      ['Fecha del evento', fecha(e.fecha_evento)],
      ['Horario', horario],
      ['Modalidad', MODALIDAD[e.modalidad] || e.modalidad],
    ];
    if (e.modalidad === 'fisico' || e.modalidad === 'hibrido') {
      if (e.lugar_municipio) {
        filasEvento.push(['Municipio', e.lugar_municipio], ['Departamento', e.lugar_departamento]);
        if (e.lugar_distribuidor) filasEvento.push(['Distribuidor o cliente', e.lugar_distribuidor + (e.lugar_distribuidor_nit ? ' (NIT ' + e.lugar_distribuidor_nit + ')' : '')]);
        if (e.lugar_finca) filasEvento.push(['Finca', e.lugar_finca]);
      } else {
        filasEvento.push(['Lugar / Ubicación', e.lugar]);   // solicitudes anteriores: texto libre
      }
    }
    if (e.modalidad === 'virtual' || e.modalidad === 'hibrido') filasEvento.push(['Plataforma', e.plataforma]);
    seccion('2. Detalles del evento', filasEvento);

    // ── 3. Objetivos y público ──
    var asist = [];
    if (e.total_invitados !== null && e.total_invitados !== undefined) asist.push(e.total_invitados + ' invitados');
    if (e.asistentes_presencial !== null && e.asistentes_presencial !== undefined) asist.push(e.asistentes_presencial + ' presenciales');
    if (e.asistentes_virtual !== null && e.asistentes_virtual !== undefined) asist.push(e.asistentes_virtual + ' virtuales');
    var filasPublico = [
      ['Objetivos del evento', marcados(e.objetivos, cat.OBJETIVOS, e.objetivos_otro)],
      ['Productos relacionados', (e.productos || []).join(', ')],
      ['Público objetivo', e.publico_objetivo],
      ['Segmentación', e.segmento_profesional],
    ];
    if (L(e.segmento_demografico).trim()) filasPublico.push(['Segmento demográfico', e.segmento_demografico]);
    if (L(e.nivel_conocimiento).trim()) filasPublico.push(['Nivel de conocimiento', e.nivel_conocimiento]);
    filasPublico.push(['Asistentes esperados', asist.join(' / ')]);
    seccion('3. Objetivos y público', filasPublico);

    // ── 4. Requerimientos ──
    seccion('4. Requerimientos específicos de Mercadeo', [
      ['Canales de promoción', marcados(e.canales, cat.CANALES, e.canales_otro)],
      ['Materiales gráficos y visuales', marcados(e.materiales, cat.MATERIALES, e.materiales_otro)],
      ['Logística y presencialidad', marcados(e.logistica, cat.LOGISTICA, e.logistica_otro)],
    ]);

    // ── 5. Presupuesto ──
    titulo('5. Presupuesto');
    tabla([
      ['Presupuesto estimado del evento', monto(e.presupuesto_estimado)],
      ['Total solicitado a Mercadeo', monto(e.total_solicitado)],
    ]);
    y -= 3;
    var desglose = (e.desglose_gastos || []).filter(function (l) { return l && L(l.concepto).trim(); });
    if (desglose.length) {
      var suma = desglose.reduce(function (a, l) { return a + (Number(l.valor) || 0); }, 0);
      doc.autoTable({
        startY: y, theme: 'grid', margin: { left: M, right: M }, styles: estilos,
        head: [['Desglose de gastos', 'Valor']],
        headStyles: { fillColor: AZUL, textColor: 255, fontSize: 8.5 },
        columnStyles: { 1: { halign: 'right', cellWidth: 40 } },
        body: desglose.map(function (l) { return [L(l.concepto), monto(l.valor)]; }).concat([[{ content: 'Suma del desglose', styles: { fontStyle: 'bold' } }, { content: monto(suma), styles: { fontStyle: 'bold', halign: 'right' } }]]),
      });
      y = doc.lastAutoTable.finalY + 6;
    } else {
      y += 3;
    }

    // ── Archivos adjuntos ──
    var ad = ctx.adjuntos || [];
    seccion('Archivos adjuntos', [['Archivos', ad.length ? ad.map(function (a) { return '- ' + L(a.nombre_original || 'archivo') + ' (' + tam(a.tamano_bytes) + ')'; }).join('\n') : 'Sin archivos']]);
    var vistas = ctx.vistasAdjuntos || [];
    if (vistas.length) { y -= 2; cuadricula(vistas, 'Vista previa de los archivos (de los PDF, la primera página):', 'adjunto'); }

    // ── Checklist de actividades ──
    var chk = ctx.checklist || [], hechas = chk.filter(function (a) { return a.hecha; }).length;
    titulo('Checklist de actividades' + (chk.length ? '  (' + hechas + ' de ' + chk.length + ' hechas, ' + Math.round(hechas / chk.length * 100) + ' %)' : ''));
    if (!chk.length) {
      doc.setFont('helvetica', 'italic'); doc.setFontSize(8.5); doc.setTextColor(120);
      doc.text('Aún no hay actividades registradas.', M, y + 2); y += 8; doc.setTextColor(30);
    } else {
      var nombreDe = function (id) { var u = (ctx.equipo || []).filter(function (x) { return x.id === id; })[0]; return u ? u.nombre : ''; };
      doc.autoTable({
        startY: y, theme: 'grid', margin: { left: M, right: M }, styles: estilos,
        head: [['Hecha', 'Actividad', 'Responsable', 'Fecha límite', 'Hecha por']],
        headStyles: { fillColor: AZUL, textColor: 255, fontSize: 8.5 },
        columnStyles: { 0: { cellWidth: 14, halign: 'center' }, 2: { cellWidth: 34 }, 3: { cellWidth: 24 }, 4: { cellWidth: 40 } },
        // La celda «Actividad» lleva también el detalle: las notas (solo si quien arma el PDF las entrega; el puente no las da a Pedidos)
        // y los nombres de sus archivos de evidencia (`archivos` de cada fila; su vista previa va en «Evidencia de las actividades»).
        body: chk.map(function (a) {
          var det = L(a.descripcion), nota = L(a.notas).trim();
          var arch = (a.archivos || []).map(function (f) { return L(f.nombre_original || 'archivo'); });
          if (nota) det += '\n\nNotas: ' + nota;
          if (arch.length) det += '\n' + (nota ? '' : '\n') + (arch.length === 1 ? 'Archivo: ' : 'Archivos (' + arch.length + '): ') + arch.join(', ');
          return [a.hecha ? 'Sí' : 'No', det, vacio(nombreDe(a.responsable_id)), vacio(fecha(a.fecha_limite)),
            a.hecha ? L(a.hecha_por_nombre) + (a.hecha_en ? '\n' + fechaHora(a.hecha_en) : '') : '-'];
        }),
      });
      y = doc.lastAutoTable.finalY + 6;
    }
    // Evidencia de cada actividad (archivos adjuntos a la actividad, migración 0041): la vista previa, agrupada por actividad en el orden del
    // checklist. Solo sale si quien arma el PDF la entrega (ctx.vistasActividades: [{ actividad (texto), vistas: [...] }]).
    var evid = (ctx.vistasActividades || []).filter(function (g) { return g.vistas && g.vistas.length; });
    if (evid.length || ctx.vistasActividadesError) {
      titulo('Evidencia de las actividades');
      y += 1.5;
      if (ctx.vistasActividadesError) {
        doc.setFont('helvetica', 'italic'); doc.setFontSize(8.5); doc.setTextColor(120);
        doc.text('No se pudieron consultar los archivos de las actividades: ' + L(ctx.vistasActividadesError), M, y + 2);
        y += 8; doc.setTextColor(30);
      }
      evid.forEach(function (g, gi) {
        cuadricula(g.vistas, 'Actividad: ' + L(g.actividad) + '  (' + g.vistas.length + (g.vistas.length === 1 ? ' archivo' : ' archivos') + ')', 'actividad' + gi + '_');
      });
    }

    // ── Registro de asistentes (migraciones 0042 y 0051): la planilla de asistencia digitada por Mercadeo, con todos sus datos (decisión del
    // usuario, 2026-12-01: también en el PDF de Pedidos). Solo sale si quien arma el PDF entrega la lista y hay alguien, o si no se pudo consultar.
    var asis = ctx.asistentes || [];
    if (asis.length || ctx.asistentesError) {
      titulo('Registro de asistentes' + (asis.length ? '  (' + asis.length.toLocaleString('es-CO') + (asis.length === 1 ? ' persona' : ' personas') + ')' : ''));
      if (ctx.asistentesError) {
        doc.setFont('helvetica', 'italic'); doc.setFontSize(8.5); doc.setTextColor(120);
        doc.text('No se pudo consultar la lista de asistentes: ' + L(ctx.asistentesError), M, y + 2);
        y += 8; doc.setTextColor(30);
      } else {
        doc.autoTable({
          startY: y, theme: 'grid', margin: { left: M, right: M },
          styles: { fontSize: 6.8, cellPadding: 1, textColor: 30, lineColor: [200, 205, 210], overflow: 'linebreak' },
          headStyles: { fillColor: AZUL, textColor: 255, fontSize: 6.8 },
          head: [['No.', 'Nombre completo', 'Cédula', 'Cultivo', 'Municipio', 'Vereda o ubicación', 'Ha', 'Teléfono', 'Correo', 'Orgánicos']],
          columnStyles: {
            0: { cellWidth: 7, halign: 'right' }, 1: { cellWidth: 30 }, 2: { cellWidth: 17 }, 3: { cellWidth: 17 }, 4: { cellWidth: 22 },
            5: { cellWidth: 20 }, 6: { cellWidth: 9, halign: 'right' }, 7: { cellWidth: 18 }, 8: { cellWidth: 30 }, 9: { cellWidth: 15, halign: 'center' },
          },
          body: asis.map(function (a, k) {
            return [String(k + 1), vacio(a.nombre), vacio(a.cedula), vacio(a.cultivo),
              a.municipio ? L(a.municipio) + (a.departamento ? '\n' + L(a.departamento) : '') : '-',
              vacio(a.vereda),
              a.hectareas === null || a.hectareas === undefined ? '-' : Number(a.hectareas).toLocaleString('es-CO', { maximumFractionDigits: 2 }),
              vacio(a.telefono), vacio(a.correo), a.usa_organicos === true ? 'Sí' : a.usa_organicos === false ? 'No' : '-'];
          }),
        });
        y = doc.lastAutoTable.finalY + 6;
      }
    }

    // ── Registro fotográfico (fotos de soporte del evento realizado, migración 0047) ──
    // Dos fotos por fila, cada una ajustada a su recuadro sin deformarla; debajo, quién la subió y cuándo.
    var fotos = ctx.fotos || [];
    if (e.estado === 'realizada' || e.estado === 'cerrada' || fotos.length) {
      var GAP = 6, CW = (W - 2 * M - GAP) / 2, BH = 64, FILA = BH + 9;
      if (y + 8 + FILA > H - 16) { doc.addPage(); y = 16; }   // el título no queda solo al final de una hoja
      titulo('Registro fotográfico del evento' + (fotos.length ? '  (' + fotos.length + (fotos.length === 1 ? ' foto' : ' fotos') + ')' : ''));
      y += 1.5;
      if (ctx.fotosError || !fotos.length) {
        doc.setFont('helvetica', 'italic'); doc.setFontSize(8.5); doc.setTextColor(120);
        doc.text(ctx.fotosError ? 'No se pudieron consultar las fotografías: ' + L(ctx.fotosError) : 'Sin fotografías registradas.', M, y + 2);
        y += 8; doc.setTextColor(30);
      } else {
        for (var k = 0; k < fotos.length; k++) {
          var col = k % 2, f = fotos[k];
          if (col === 0 && k > 0) y += FILA;
          if (col === 0 && y + FILA > H - 16) { doc.addPage(); y = 16; }
          var x = M + col * (CW + GAP);
          if (f.data && f.w && f.h) {
            var s = Math.min(CW / f.w, BH / f.h), iw = f.w * s, ih = f.h * s, ix = x + (CW - iw) / 2, iy = y + (BH - ih) / 2;
            doc.addImage(f.data, 'JPEG', ix, iy, iw, ih, 'foto' + k);
            doc.setDrawColor(200); doc.setLineWidth(0.2); doc.rect(ix, iy, iw, ih);
          } else {
            doc.setFillColor(245, 247, 250); doc.setDrawColor(210); doc.setLineWidth(0.2); doc.rect(x, y, CW, BH, 'FD');
            doc.setFont('helvetica', 'italic'); doc.setFontSize(8); doc.setTextColor(120);
            doc.text(doc.splitTextToSize('No se pudo cargar esta foto' + (f.error ? ': ' + L(f.error) : ''), CW - 10), x + CW / 2, y + BH / 2, { align: 'center' });
          }
          doc.setFont('helvetica', 'normal'); doc.setFontSize(7.5); doc.setTextColor(90);
          var pie = 'Foto ' + (k + 1) + (f.subido_por_nombre ? ' - subida por ' + L(f.subido_por_nombre) : '') + (f.creado_en ? ' el ' + fechaHora(f.creado_en) : '');
          doc.text(doc.splitTextToSize(pie, CW)[0], x, y + BH + 4);
          doc.setTextColor(30);
        }
        y += FILA + 2;
      }
    }

    // ── Pie de página en todas las hojas ──
    var n = doc.getNumberOfPages();
    for (var i = 1; i <= n; i++) {
      doc.setPage(i);
      doc.setDrawColor(200); doc.setLineWidth(0.2); doc.line(M, H - 12, W - M, H - 12);
      doc.setFont('helvetica', 'normal'); doc.setFontSize(7.5); doc.setTextColor(120);
      doc.text('EV-' + e.id + ' - Formato MC-ISO-FO01 - Generado el ' + fechaHora(ahora) + (ctx.generadoPor ? ' por ' + L(ctx.generadoPor) : ''), M, H - 8);
      doc.text('Página ' + i + ' de ' + n, W - M, H - 8, { align: 'right' });
    }
    return doc;
  }

  // Descarga las fotos del evento (de a 3 a la vez) desde sus URLs firmadas y las deja listas para el PDF: JPEG de máximo 1100 px
  // (igual que pqrs). Una foto que falle no detiene las demás: sale en el PDF como «No se pudo cargar esta foto».
  async function cargarFotos(filas, progreso) {
    var out = new Array(filas.length), sig = 0, hechas = 0;
    async function trabajador() {
      while (sig < filas.length) {
        var i = sig++, f = filas[i];
        var r = { nombre_original: f.nombre_original, subido_por_nombre: f.subido_por_nombre, creado_en: f.creado_en };
        try {
          if (!f.url) throw new Error('el archivo no está disponible');
          var resp = await fetch(f.url);
          if (!resp.ok) throw new Error('el archivo no llegó (' + resp.status + ')');
          var c = await reducirImagen(await resp.blob(), 1100);
          r.data = c.toDataURL('image/jpeg', 0.72); r.w = c.width; r.h = c.height;
        } catch (err) {
          r.error = (err && err.message) || 'error desconocido';
        }
        out[i] = r;
        hechas++;
        if (progreso) progreso(hechas, filas.length);
      }
    }
    var ps = [];
    for (var k = 0; k < Math.min(3, filas.length); k++) ps.push(trabajador());
    await Promise.all(ps);
    return out;
  }

  function avisoPestana(w, txt) {
    if (!w) return;
    try { w.document.body.innerHTML = '<p style="font-family:sans-serif;padding:24px;color:#4a5568">' + txt + '</p>'; } catch (_e) { /* sin acceso a la pestaña */ }
  }

  // Abre el PDF del evento en una pestaña nueva. o = { id (N° EV), cargar (función que devuelve la respuesta de la acción `pdf`:
  // { evento, checklist, equipo, adjuntos: [{nombre_original, tamano_bytes, tipo_mime, url}],
  //   fotos: [{url, nombre_original, subido_por_nombre, creado_en}], fotos_error }),
  // cat ({ OBJETIVOS, CANALES, MATERIALES, LOGISTICA }), generadoPor (texto) }. Si algo falla, cierra la pestaña y lanza el error.
  // Hay que llamarla DENTRO del clic: la pestaña se abre ya (así el navegador no la bloquea) y se llena cuando el PDF está listo;
  // si aun así la bloquea, el PDF se descarga.
  async function ver(o) {
    var w = window.open('', '_blank');
    if (w) {
      try { w.document.title = 'PDF EV-' + o.id; } catch (_e) { /* sin acceso a la pestaña */ }
      avisoPestana(w, 'Generando el PDF…');
    }
    try {
      var r = await o.cargar();
      var e = r && r.evento;
      if (!e) throw new Error('El evento ya no está en Mercadeo');
      var fotos = [];
      if (!r.fotos_error && r.fotos && r.fotos.length) {
        fotos = await cargarFotos(r.fotos, function (n, total) { avisoPestana(w, 'Generando el PDF… cargando fotos (' + n + ' de ' + total + ')'); });
      }
      // Facsímil de los adjuntos y de la evidencia de cada actividad: cada archivo llega con su URL firmada (10 min) desde la acción `pdf` del
      // puente de pqrs (la evidencia, dentro de su fila del checklist: `archivos`).
      var bajar = async function (a) {
        if (!a.url) throw new Error('el archivo no está disponible');
        var resp = await fetch(a.url);
        if (!resp.ok) throw new Error('el archivo no llegó (' + resp.status + ')');
        return resp.blob();
      };
      var vistas = await prepararAdjuntos(r.adjuntos || [], bajar, function (n, total) { avisoPestana(w, 'Generando el PDF… vista previa de los adjuntos (' + n + ' de ' + total + ')'); });
      var chk = r.checklist || [];
      var conArch = chk.filter(function (a) { return a.archivos && a.archivos.length; });
      var planos = [];
      conArch.forEach(function (a) { a.archivos.forEach(function (f) { planos.push(f); }); });
      var prevAct = await prepararAdjuntos(planos, bajar, function (n, total) { avisoPestana(w, 'Generando el PDF… archivos de las actividades (' + n + ' de ' + total + ')'); });
      var desde = 0;
      var vistasAct = conArch.map(function (a) { var v = prevAct.slice(desde, desde + a.archivos.length); desde += a.archivos.length; return { actividad: a.descripcion, vistas: v }; });
      var vistasActError = (chk.filter(function (a) { return a.archivos_error; })[0] || {}).archivos_error || '';
      var doc = solicitud({
        e: e, cat: o.cat || {},
        estado: ESTADO_T[e.estado] || e.estado,
        empresa: (EMPRESA_T[e.empresa] || e.empresa) + (e.empresa === 'OTROS' && e.empresa_otra ? ': ' + e.empresa_otra : ''),
        checklist: chk, adjuntos: r.adjuntos || [], vistasAdjuntos: vistas, vistasActividades: vistasAct, vistasActividadesError: vistasActError,
        equipo: r.equipo || [], fotos: fotos, fotosError: r.fotos_error || '',
        // Registro de asistentes completo (acción `pdf` del puente de pqrs, v11); con un puente anterior no llega y la sección no sale.
        asistentes: r.asistentes || [], asistentesError: r.asistentes_error || '',
        generadoPor: o.generadoPor || '', ahora: new Date(),
      });
      if (w) w.location.href = doc.output('bloburl');
      else doc.save(nombreArchivo(e));
    } catch (err) {
      if (w) w.close();
      throw err;
    }
  }

  function nombreArchivo(e) {
    var base = L(e.nombre).normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-zA-Z0-9]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 40);
    return 'Evento_EV-' + e.id + (base ? '_' + base : '') + '.pdf';
  }

  return { solicitud: solicitud, ver: ver, nombreArchivo: nombreArchivo, reducirImagen: reducirImagen, ESTADO_T: ESTADO_T };
})();
