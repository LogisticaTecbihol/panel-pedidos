// ── Notificaciones in-app (bandeja + envío de PDFs entre usuarios) ──
// Depende de: _sb (shared.js), AUTH (auth.js), escHtml/showToast (shared.js).
// Tabla y políticas en supabase/notificaciones.sql.

var NOTIF = (function() {
  var BUCKET = 'pedidos-adjuntos';
  var PREFIX = 'notificaciones';
  var MOD_LABEL = {
    pedidos:      '📋 Pedido',
    devoluciones: '🔄 Devolución',
    cambios:      '🔁 Cambio',
    muestras:     '🧪 Muestra',
    ordenes:      '🛒 Orden de compra',
    ingresos:     '📦 Ingreso',
    reenvases:    '🔃 Reenvase',
    reportes:     '📈 Reporte',
    solicitudes_mercadeo: '📣 Solicitud a Mercadeo',
    kardex:       '📊 Kardex',
    vehiculos:    '🚗 Vencimientos de vehículos'
  };

  var _uid = null;
  var _bellBtn = null;
  var _badge = null;
  var _drop = null;
  var _dropOpen = false;
  var _channel = null;
  var _cache = [];
  // Campanita: se listan los RECIENTES_MAX más recientes (leídos o no) MÁS todas las no leídas
  // que queden fuera de ellos (hasta SIN_LEER_MAX). Antes solo se cargaban las 20 más recientes
  // y el contador contaba dentro de esas 20: una no leída más vieja ni se listaba ni se contaba
  // (caso Sharon Bajonero, 2026-11-23: 31 sin leer en la base, la campanita mostraba 3).
  var RECIENTES_MAX = 20;
  var SIN_LEER_MAX = 100;
  // Total REAL de no leídas en la base (conteo). null = no se pudo contar: el contador cae
  // a las no leídas de _cache.
  var _unreadTotal = null;
  var _loadBusy = false;     // loadUnread en curso; las llamadas que lleguen mientras se agrupan en una sola
  var _loadAgain = false;
  var _stylesInjected = false;
  var _directorioPromise = null;
  var _enviadasCache = null;
  var _contabilidadMapPromise = null;
  // 'kardex' = remisiones de ingreso/salida de la bodega NC (Kardex).
  var AUTO_CONTAB_MODS = ['pedidos', 'ingresos', 'devoluciones', 'cambios', 'muestras', 'reenvases', 'kardex'];
  // Las empresas del holding que SÍ tienen contabilidad propia. Otras siglas (GRANEL,
  // CHIA ABAGO, nombres de terceros) no tienen, y eso no es una falla.
  var SIGLAS_CON_CONTAB = ['PARCELAR', 'GREEN', 'RESO', 'IASO', 'IAS'];
  // true si la última consulta de contabilidad por empresa falló: el mapa queda
  // vacío y NO significa "esa empresa no tiene contabilidad".
  var _contabMapFallo = false;

  function _loadContabilidadMap() {
    if (_contabilidadMapPromise) return _contabilidadMapPromise;
    _contabilidadMapPromise = _sb.rpc('list_contabilidad_por_empresa').then(function(res) {
      if (res.error) {
        console.error('NOTIF list_contabilidad_por_empresa', res.error);
        _contabilidadMapPromise = null;
        _contabMapFallo = true;
        return {};
      }
      _contabMapFallo = false;
      var map = {};
      (res.data || []).forEach(function(r) {
        if (!map[r.empresa_sigla]) map[r.empresa_sigla] = [];
        if (map[r.empresa_sigla].indexOf(r.usuario_id) < 0) map[r.empresa_sigla].push(r.usuario_id);
      });
      return map;
    }).catch(function(e) {
      console.error('NOTIF list_contabilidad_por_empresa', e);
      _contabilidadMapPromise = null;
      _contabMapFallo = true;
      return {};
    });
    return _contabilidadMapPromise;
  }

  // Consecutivos de remisión que genera el panel: SIGLA-RE-0069 (entrada) y
  // SIGLA-RS-0044 (salida). La sigla del prefijo dice de qué empresa es la
  // remisión, y por tanto a qué contabilidad le toca recibirla.
  var _RE_CONSEC_REMISION = /\b(PARCELAR|GREEN|RESO|IASO|IAS|GRANEL)-R[ES]-\d+/gi;

  // Siglas de empresa referenciadas en los consecutivos de remisión que
  // aparezcan en `textos` (números sueltos, títulos, referencias…).
  function siglasDeRemisiones(textos) {
    var out = [];
    [].concat(textos == null ? [] : textos).forEach(function(t) {
      if (t == null) return;
      (String(t).match(_RE_CONSEC_REMISION) || []).forEach(function(m) {
        var sg = m.split('-')[0].toUpperCase();
        if (out.indexOf(sg) < 0) out.push(sg);
      });
    });
    return out;
  }

  // Siglas cuya contabilidad debe recibir el PDF: las empresas dadas (nombre o
  // sigla) más las de los consecutivos de remisión que lleva el documento.
  function _siglasContab(empresas, remisiones) {
    var out = [];
    function add(sg) { if (sg && out.indexOf(sg) < 0) out.push(sg); }
    [].concat(empresas == null ? [] : empresas).forEach(function(e) {
      e = (e == null ? '' : String(e)).trim();
      if (e) add((typeof getSigla === 'function') ? getSigla(e) : e);
    });
    siglasDeRemisiones(remisiones).forEach(add);
    return out;
  }

  // Para PDFs que llevan remisiones de traslado de OC: la entrada (Remision)
  // es de la empresa destino y la salida (Remision_Origen) de la origen.
  // Acepta una fila de OrdenesCompra, o arrays (anidados) de filas. Devuelve
  // { remisiones, empresas } para pasar tal cual a openModalEnviar /
  // enviarPDFContabilidad: los números (la sigla del prefijo manda) y, para los
  // números manuales sin sigla, la empresa que les corresponde por posición.
  function refsDeOCs(ocs) {
    var rem = [], emp = [];
    (function walk(x) {
      if (!x) return;
      if (Array.isArray(x)) { x.forEach(walk); return; }
      var re = String(x.Remision || '').trim();
      var rs = String(x.Remision_Origen || '').trim();
      if (re) { rem.push(re); emp.push(x.Empresa_Destino); }
      if (rs) { rem.push(rs); emp.push(x.Empresa_Origen); }
    })(ocs);
    return { remisiones: rem, empresas: emp };
  }

  // Directorio de usuarios (id, nombre, email, rol, activo) resuelto vía
  // RPC SECURITY DEFINER — la RLS estricta de `usuarios` sólo deja a un
  // no-admin verse a sí mismo. Cachea la promesa por sesión.
  function _loadDirectorio() {
    if (_directorioPromise) return _directorioPromise;
    _directorioPromise = _sb.rpc('list_usuarios_directorio').then(function(res) {
      if (res.error) {
        console.error('NOTIF list_usuarios_directorio', res.error);
        _directorioPromise = null;
        return [];
      }
      return res.data || [];
    });
    return _directorioPromise;
  }

  // ────────────────────────────────────────────────────────────
  // Estilos (inyectados una sola vez)
  // ────────────────────────────────────────────────────────────
  function _injectStyles() {
    if (_stylesInjected) return;
    _stylesInjected = true;
    var css = '' +
      '.notif-inbox-bell { position: relative; background: rgba(255,255,255,0.15); border: none; color: white; width: 34px; height: 34px; border-radius: 50%; cursor: pointer; font-size: 1.05rem; display: inline-flex; align-items: center; justify-content: center; margin-right: 6px; transition: background .2s; }' +
      '.notif-inbox-bell:hover { background: rgba(255,255,255,0.28); }' +
      '.notif-inbox-badge { position: absolute; top: -3px; right: -3px; min-width: 18px; height: 18px; padding: 0 5px; background: #e74c3c; color: white; border-radius: 9px; font-size: 0.66rem; font-weight: 800; line-height: 18px; text-align: center; box-shadow: 0 1px 3px rgba(0,0,0,0.3); display: none; }' +
      '.notif-inbox-badge.on { display: inline-block; }' +
      '.notif-inbox-drop { position: fixed; z-index: 1500; background: white; border: 1px solid #cbd5e0; border-radius: 12px; box-shadow: 0 8px 32px rgba(0,0,0,0.22); width: 360px; max-height: 480px; overflow: hidden; display: flex; flex-direction: column; font-size: 0.86rem; color: #2d3748; }' +
      '.notif-inbox-hdr { padding: 11px 14px; background: #f7fafc; border-bottom: 1px solid #e2e8f0; display: flex; align-items: center; justify-content: space-between; }' +
      '.notif-inbox-hdr .t { font-weight: 700; color: #1a5276; font-size: 0.9rem; }' +
      '.notif-inbox-hdr .mark { background: none; border: none; color: #1a5276; font-size: 0.75rem; font-weight: 600; cursor: pointer; padding: 4px 8px; border-radius: 5px; }' +
      '.notif-inbox-hdr .mark:hover { background: #edf2f7; }' +
      '.notif-inbox-hdr .mark[disabled] { color: #a0aec0; cursor: default; }' +
      '.notif-inbox-more { padding: 7px 14px; background: #fffaf0; border-top: 1px solid #fbd38d; color: #975a16; font-size: 0.74rem; }' +
      '.notif-inbox-list { list-style: none; margin: 0; padding: 0; overflow-y: auto; max-height: 400px; }' +
      '.notif-inbox-list li { border-bottom: 1px solid #edf2f7; }' +
      '.notif-inbox-list li:last-child { border-bottom: none; }' +
      '.notif-inbox-list button.item { display: block; width: 100%; text-align: left; padding: 10px 14px; border: none; background: white; cursor: pointer; transition: background .12s; }' +
      '.notif-inbox-list button.item:hover { background: #f7fafc; }' +
      '.notif-inbox-list button.item.unread { background: #ebf5fb; }' +
      '.notif-inbox-list button.item.unread:hover { background: #d8ecf7; }' +
      '.notif-inbox-list .row1 { display: flex; align-items: center; gap: 6px; font-weight: 600; font-size: 0.85rem; color: #2d3748; }' +
      '.notif-inbox-list .row1 .dot { width: 8px; height: 8px; border-radius: 50%; background: #e74c3c; display: none; }' +
      '.notif-inbox-list .row1.unread .dot { display: inline-block; }' +
      '.notif-inbox-list .row2 { font-size: 0.78rem; color: #4a5568; margin-top: 3px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }' +
      '.notif-inbox-list .row3 { font-size: 0.72rem; color: #a0aec0; margin-top: 3px; display: flex; justify-content: space-between; }' +
      '.notif-inbox-empty { padding: 32px 16px; text-align: center; color: #718096; font-size: 0.84rem; }' +
      '.notif-inbox-ftr { display: block; padding: 10px 14px; background: #f7fafc; border-top: 1px solid #e2e8f0; text-align: center; font-weight: 700; color: #1a5276; text-decoration: none; font-size: 0.82rem; }' +
      '.notif-inbox-ftr:hover { background: #edf2f7; }' +

      // Modal Enviar
      '.notif-send-users { max-height: 260px; overflow-y: auto; border: 1px solid #e2e8f0; border-radius: 8px; background: #fafbfc; }' +
      '.notif-send-users .u { display: flex; align-items: center; gap: 10px; padding: 8px 12px; border-bottom: 1px solid #edf2f7; cursor: pointer; font-size: 0.86rem; }' +
      '.notif-send-users .u:last-child { border-bottom: none; }' +
      '.notif-send-users .u:hover { background: #edf2f7; }' +
      '.notif-send-users .u input { margin: 0; cursor: pointer; }' +
      '.notif-send-users .u .name { font-weight: 600; color: #2d3748; }' +
      '.notif-send-users .u .rol { font-size: 0.72rem; color: #718096; margin-left: auto; text-transform: uppercase; letter-spacing: 0.3px; }' +
      '.notif-send-search { width: 100%; padding: 8px 12px; border: 1px solid #cbd5e0; border-radius: 7px; font-size: 0.86rem; outline: none; margin-bottom: 10px; }' +
      '.notif-send-search:focus { border-color: #1a5276; }' +
      '.notif-send-msg { width: 100%; padding: 8px 12px; border: 1px solid #cbd5e0; border-radius: 7px; font-size: 0.86rem; resize: vertical; min-height: 60px; outline: none; margin-top: 12px; font-family: inherit; }' +
      '.notif-send-msg:focus { border-color: #1a5276; }' +
      '.notif-send-label { display: block; font-size: 0.8rem; font-weight: 700; color: #1a5276; margin-bottom: 6px; }' +
      '.notif-contab-fijo { background: #f4ecf7; border: 1px solid #d7bde2; border-radius: 8px; padding: 9px 12px; margin-bottom: 14px; font-size: 0.82rem; color: #4a235a; line-height: 1.5; }' +
      '.notif-contab-fijo .sg { display: inline-block; background: #7d3c98; color: white; border-radius: 9px; padding: 0 7px; font-size: 0.7rem; font-weight: 700; margin-left: 2px; }' +
      '.notif-contab-fijo.warn { background: #fdf2e9; border-color: #f0b27a; color: #784212; }' +

      // Aviso a pantalla completa (AVISO_PANTALLA)
      '.notif-pantalla { position: fixed; inset: 0; z-index: 5000; background: rgba(17,24,39,0.84); display: flex; align-items: center; justify-content: center; padding: 16px; overflow-y: auto; animation: notifPantIn .2s ease-out; }' +
      '.notif-pantalla-card { background: white; color: #2d3748; border-radius: 16px; border-top: 8px solid #c0392b; width: min(680px, 100%); max-height: calc(100dvh - 32px); overflow-y: auto; box-shadow: 0 20px 60px rgba(0,0,0,0.45); padding: 28px 28px 20px; text-align: center; }' +
      '.notif-pantalla-ico { font-size: 3.8rem; line-height: 1; display: inline-block; animation: notifPantPulso 1.4s ease-in-out infinite; }' +
      '.notif-pantalla-kicker { margin-top: 12px; font-size: 0.78rem; font-weight: 800; letter-spacing: 0.6px; text-transform: uppercase; color: #c0392b; }' +
      '.notif-pantalla h2 { margin: 6px 0 18px; font-size: 1.7rem; line-height: 1.2; color: #1a5276; }' +
      '.notif-pantalla-lista { text-align: left; display: flex; flex-direction: column; gap: 10px; }' +
      '.notif-pantalla-lista .it { border: 1px solid #e2e8f0; border-radius: 10px; padding: 12px 14px; background: #f8fafc; }' +
      '.notif-pantalla-lista .tt { font-weight: 700; font-size: 1.08rem; color: #2d3748; overflow-wrap: anywhere; }' +
      '.notif-pantalla-lista .chips { display: flex; flex-wrap: wrap; gap: 6px; margin-top: 8px; }' +
      '.notif-pantalla-lista .chip { padding: 4px 11px; border-radius: 999px; font-size: 0.88rem; font-weight: 700; background: #fef3c7; color: #8a4b08; }' +
      '.notif-pantalla-lista .chip.rojo { background: #fde2e1; color: #9b1c1c; }' +
      '.notif-pantalla-lista .chip.naranja { background: #feebc8; color: #9c4221; }' +
      '.notif-pantalla-lista .fecha { margin-top: 7px; font-size: 0.78rem; color: #718096; }' +
      '.notif-pantalla-acc { display: flex; gap: 10px; justify-content: center; flex-wrap: wrap; margin-top: 22px; }' +
      '.notif-pantalla-acc button { font: inherit; font-weight: 700; font-size: 1rem; border: none; border-radius: 10px; padding: 12px 24px; cursor: pointer; }' +
      '.notif-pantalla-acc .prim { background: #c0392b; color: white; }' +
      '.notif-pantalla-acc .prim:hover { background: #a93226; }' +
      '.notif-pantalla-acc .sec { background: #edf2f7; color: #2d3748; }' +
      '.notif-pantalla-acc .sec:hover { background: #e2e8f0; }' +
      '.notif-pantalla-acc button:focus-visible { outline: 3px solid #1a5276; outline-offset: 2px; }' +
      '.notif-pantalla-acc button[disabled] { opacity: 0.7; cursor: default; }' +
      '.notif-pantalla-pie { margin-top: 14px; font-size: 0.76rem; color: #718096; }' +
      '@keyframes notifPantIn { from { opacity: 0; } to { opacity: 1; } }' +
      '@keyframes notifPantPulso { 0%, 100% { transform: scale(1); } 50% { transform: scale(1.12); } }' +
      '@media (prefers-reduced-motion: reduce) { .notif-pantalla, .notif-pantalla-ico { animation: none; } }' +
      '@media (max-width: 480px) { .notif-pantalla-card { padding: 22px 16px 16px; } .notif-pantalla h2 { font-size: 1.35rem; } .notif-pantalla-acc button { flex: 1 1 100%; } }' +
      '';
    var s = document.createElement('style');
    s.textContent = css;
    document.head.appendChild(s);
  }

  // ────────────────────────────────────────────────────────────
  // Sonido de notificación (WAV generado en memoria + Audio element)
  // El navegador solo deja sonar a una página después de un clic o una tecla
  // del usuario EN ESA CARGA (recargar con Ctrl+F5 lo reinicia). Se usa un único
  // <audio> que se desbloquea en el primer gesto; si un aviso llega antes, se
  // muestra un mensaje en vez de fallar en silencio.
  // ────────────────────────────────────────────────────────────
  var _notifAudioUrl = null;
  var _notifAudioEl = null;
  var _audioDesbloqueado = false;
  var _avisosBloqueados = 0;
  var _GESTOS_AUDIO = ['click', 'keydown', 'touchend'];

  function _buildNotifWav() {
    var sr = 44100, dur = 0.45;
    var n = Math.floor(sr * dur);
    var buf = new ArrayBuffer(44 + n * 2);
    var v = new DataView(buf);
    var w = function(o, s) { for (var i = 0; i < s.length; i++) v.setUint8(o + i, s.charCodeAt(i)); };
    w(0, 'RIFF');
    v.setUint32(4, 36 + n * 2, true);
    w(8, 'WAVE');
    w(12, 'fmt ');
    v.setUint32(16, 16, true);
    v.setUint16(20, 1, true);
    v.setUint16(22, 1, true);
    v.setUint32(24, sr, true);
    v.setUint32(28, sr * 2, true);
    v.setUint16(32, 2, true);
    v.setUint16(34, 16, true);
    w(36, 'data');
    v.setUint32(40, n * 2, true);

    var PI2 = 2 * Math.PI;
    for (var i = 0; i < n; i++) {
      var t = i / sr;
      var sample = 0;

      // Nota 1: E6 (1318 Hz) — 0 a 0.12s, decay rápido tipo campana
      if (t < 0.18) {
        var e1 = Math.exp(-t * 18);
        sample += Math.sin(PI2 * 1318 * t) * e1 * 0.40;
        sample += Math.sin(PI2 * 2636 * t) * e1 * 0.15;
        sample += Math.sin(PI2 * 3954 * t) * e1 * 0.06;
      }

      // Nota 2: A5 (880 Hz) — arranca en 0.11s, decay más lento
      if (t >= 0.11) {
        var t2 = t - 0.11;
        var e2 = Math.exp(-t2 * 14);
        sample += Math.sin(PI2 * 880 * t2) * e2 * 0.45;
        sample += Math.sin(PI2 * 1760 * t2) * e2 * 0.12;
        sample += Math.sin(PI2 * 2640 * t2) * e2 * 0.05;
      }

      sample = Math.max(-1, Math.min(1, sample));
      v.setInt16(44 + i * 2, sample * 32767 | 0, true);
    }
    return URL.createObjectURL(new Blob([buf], { type: 'audio/wav' }));
  }

  function _notifAudio() {
    if (!_notifAudioEl) {
      if (!_notifAudioUrl) _notifAudioUrl = _buildNotifWav();
      _notifAudioEl = new Audio(_notifAudioUrl);
      _notifAudioEl.preload = 'auto';
    }
    return _notifAudioEl;
  }

  // Primer gesto real del usuario: deja el <audio> habilitado para sonar solo.
  // Si el navegador lo rechaza (p. ej. una tecla que no cuenta como interacción),
  // los listeners siguen armados para el próximo gesto.
  function _desbloquearAudio() {
    if (_audioDesbloqueado) return;
    try {
      var a = _notifAudio();
      a.volume = 0;
      var p = a.play();
      var listo = function() {
        _audioDesbloqueado = true;
        // Si ya empezó a sonar un aviso de verdad (volumen subido), no se corta.
        if (a.volume === 0) {
          a.pause();
          try { a.currentTime = 0; } catch (e) {}
        }
        _GESTOS_AUDIO.forEach(function(g) { document.removeEventListener(g, _desbloquearAudio, true); });
      };
      if (p && p.then) p.then(listo).catch(function() {});
      else listo();
    } catch (e) {}
  }
  _GESTOS_AUDIO.forEach(function(g) { document.addEventListener(g, _desbloquearAudio, true); });

  // El navegador no deja sonar sin interacción previa: se avisa en pantalla.
  function _avisoSonidoBloqueado() {
    _avisosBloqueados++;
    if (typeof showToast !== 'function') return;
    showToast(_avisosBloqueados === 1
      ? '🔔 Nueva notificación. Haz clic en cualquier parte de la página para activar el sonido.'
      : '🔔 Nueva notificación', '#e67e22');
  }

  function _playNotifSound() {
    try {
      var a = _notifAudio();
      a.volume = 0.5;
      try { a.currentTime = 0; } catch (e) {}
      var p = a.play();
      if (p && p.catch) {
        p.catch(function(err) {
          if (err && err.name === 'NotAllowedError') _avisoSonidoBloqueado();
        });
      }
    } catch (e) {}
  }

  // ────────────────────────────────────────────────────────────
  // Bootstrap
  // ────────────────────────────────────────────────────────────
  async function mountBell(container) {
    if (!container) return;
    if (typeof AUTH === 'undefined' || !AUTH.getUser) return;
    var u = AUTH.getUser();
    if (!u) return;
    _uid = u.id;
    _injectStyles();

    if (_bellBtn && _bellBtn.parentElement) _bellBtn.parentElement.removeChild(_bellBtn);
    _bellBtn = document.createElement('button');
    _bellBtn.className = 'notif-inbox-bell';
    _bellBtn.title = 'Notificaciones';
    _bellBtn.innerHTML = '🔔<span class="notif-inbox-badge">0</span>';
    _badge = _bellBtn.querySelector('.notif-inbox-badge');
    _bellBtn.addEventListener('click', function(e) {
      e.stopPropagation();
      _toggleDrop();
    });
    container.insertBefore(_bellBtn, container.firstChild);

    document.addEventListener('click', function(e) {
      if (!_dropOpen) return;
      if (_drop && (_drop === e.target || _drop.contains(e.target))) return;
      if (_bellBtn && (_bellBtn === e.target || _bellBtn.contains(e.target))) return;
      _closeDrop();
    });

    try { await loadUnread(); } catch (e) {}
    subscribe();
  }

  // ────────────────────────────────────────────────────────────
  // Datos
  // ────────────────────────────────────────────────────────────
  // Marcar muchas como leídas dispara un evento Realtime por fila: se agrupan las recargas
  // (si llega otra mientras se carga, se repite UNA vez al terminar).
  async function loadUnread() {
    if (!_uid) return;
    if (_loadBusy) { _loadAgain = true; return; }
    _loadBusy = true;
    try {
      do {
        _loadAgain = false;
        await _loadUnreadOnce();
      } while (_loadAgain);
    } finally {
      _loadBusy = false;
    }
  }

  async function _loadUnreadOnce() {
    var uid = _uid;
    if (!uid) return;
    var COLS = 'id, created_at, de_usuario_id, modulo, referencia, titulo, mensaje, storage_path, leida';
    var base = function() { return _sb.from('notificaciones').select(COLS).eq('para_usuario_id', uid); };
    var rs = await Promise.all([
      base().order('created_at', { ascending: false }).limit(RECIENTES_MAX),
      base().eq('leida', false).order('created_at', { ascending: false }).limit(SIN_LEER_MAX),
      _sb.from('notificaciones').select('id', { count: 'exact', head: true })
        .eq('para_usuario_id', uid).eq('leida', false)
    ]);
    var res = rs[0];
    if (res.error) { console.error('NOTIF.loadUnread', res.error); return; }
    var filas = (res.data || []).slice();

    // Las no leídas que quedaron fuera de las más recientes se agregan (sin repetir) y la lista
    // sigue en orden cronológico: si todas las no leídas ya estaban entre las recientes, no cambia nada.
    if (rs[1].error) {
      console.error('NOTIF.loadUnread (sin leer)', rs[1].error);
    } else {
      var vistos = {};
      filas.forEach(function(r) { vistos[r.id] = true; });
      (rs[1].data || []).forEach(function(r) {
        if (!vistos[r.id]) { vistos[r.id] = true; filas.push(r); }
      });
      filas.sort(function(a, b) { return a.created_at < b.created_at ? 1 : (a.created_at > b.created_at ? -1 : 0); });
    }
    _cache = filas;

    if (rs[2].error || typeof rs[2].count !== 'number') {
      if (rs[2].error) console.error('NOTIF.loadUnread (conteo)', rs[2].error);
      _unreadTotal = null;
    } else {
      _unreadTotal = rs[2].count;
    }

    // Resolver nombres de emisores desde el directorio (RPC).
    var emisorIds = {};
    _cache.forEach(function(r) { if (r.de_usuario_id) emisorIds[r.de_usuario_id] = true; });
    if (Object.keys(emisorIds).length) {
      var dir = await _loadDirectorio();
      var byId = {};
      dir.forEach(function(x) { byId[x.id] = x; });
      _cache.forEach(function(r) {
        var em = byId[r.de_usuario_id];
        r._de_nombre = em ? (em.nombre || em.email || '—') : '—';
      });
    }
    _updateBadge();
    if (_dropOpen) _renderDrop();
    _revisarAvisoPantalla();
  }

  function _updateBadge() {
    if (!_badge) return;
    var n = 0;
    if (typeof _unreadTotal === 'number') {
      n = _unreadTotal;
    } else {
      _cache.forEach(function(r) { if (!r.leida) n++; });
    }
    if (n > 0) {
      _badge.textContent = n > 99 ? '99+' : String(n);
      _badge.classList.add('on');
    } else {
      _badge.classList.remove('on');
    }
  }

  function subscribe() {
    if (!_uid || _channel) return;
    _channel = _sb.channel('notif-' + _uid)
      .on('postgres_changes', {
        event: 'INSERT',
        schema: 'public',
        table: 'notificaciones',
        filter: 'para_usuario_id=eq.' + _uid
      }, function() { _playNotifSound(); loadUnread(); })
      .on('postgres_changes', {
        event: 'UPDATE',
        schema: 'public',
        table: 'notificaciones',
        filter: 'para_usuario_id=eq.' + _uid
      }, function() { loadUnread(); })
      .subscribe();
  }

  // ────────────────────────────────────────────────────────────
  // Dropdown
  // ────────────────────────────────────────────────────────────
  function _toggleDrop() {
    if (_dropOpen) _closeDrop(); else _openDrop();
  }
  function _openDrop() {
    if (!_drop) {
      _drop = document.createElement('div');
      _drop.className = 'notif-inbox-drop';
      document.body.appendChild(_drop);
    }
    _positionDrop();
    _renderDrop();
    _drop.style.display = 'flex';
    _dropOpen = true;
    loadUnread();
  }
  function _closeDrop() {
    if (!_drop) return;
    _drop.style.display = 'none';
    _dropOpen = false;
  }
  function _positionDrop() {
    if (!_drop || !_bellBtn) return;
    var r = _bellBtn.getBoundingClientRect();
    var w = 360;
    var left = Math.min(r.right - w, window.innerWidth - w - 12);
    if (left < 12) left = 12;
    _drop.style.top = (r.bottom + 8) + 'px';
    _drop.style.left = left + 'px';
  }
  window.addEventListener('resize', function() { if (_dropOpen) _positionDrop(); });
  window.addEventListener('scroll', function() { if (_dropOpen) _positionDrop(); }, true);

  function _renderDrop() {
    if (!_drop) return;
    var unread = _cache.filter(function(r) { return !r.leida; }).length;
    var hdr =
      '<div class="notif-inbox-hdr">' +
        '<span class="t">🔔 Notificaciones</span>' +
        '<button class="mark" ' + (unread ? '' : 'disabled') + '>Marcar todas leídas</button>' +
      '</div>';

    var body;
    if (!_cache.length) {
      body = '<div class="notif-inbox-empty">Sin notificaciones.<br><span style="font-size:0.76rem">Cuando alguien te envíe un PDF, aparecerá aquí.</span></div>';
    } else {
      body = '<ul class="notif-inbox-list">' + _cache.map(function(r, i) {
        var mod = MOD_LABEL[r.modulo] || r.modulo;
        var ref = r.referencia ? (' <span style="color:#718096;font-weight:500">#' + escHtml(r.referencia) + '</span>') : '';
        var msg = r.mensaje ? escHtml(r.mensaje) : '';
        var sub = (r.de_usuario_id ? 'De ' + escHtml(r._de_nombre || '—') : 'Aviso automático') + (msg ? ' · ' + msg : '');
        return '<li>' +
          '<button class="item ' + (r.leida ? '' : 'unread') + '" data-i="' + i + '">' +
            '<div class="row1 ' + (r.leida ? '' : 'unread') + '">' +
              '<span class="dot"></span>' +
              '<span>' + mod + ref + '</span>' +
            '</div>' +
            '<div class="row2">' + escHtml(r.titulo || '') + '</div>' +
            '<div class="row3"><span>' + sub + '</span><span>' + _fmtDate(r.created_at) + '</span></div>' +
          '</button>' +
        '</li>';
      }).join('') + '</ul>';
    }

    // Más no leídas de las que se listan (solo pasa con más de SIN_LEER_MAX): el contador es el real.
    var mas = (typeof _unreadTotal === 'number') ? _unreadTotal - unread : 0;
    var nota = mas > 0
      ? '<div class="notif-inbox-more">Hay ' + mas + ' sin leer más que no se listan aquí. Usa «Ver todas».</div>'
      : '';
    var ftr = '<a href="notificaciones.html" class="notif-inbox-ftr">Ver todas →</a>';
    _drop.innerHTML = hdr + body + nota + ftr;

    var markBtn = _drop.querySelector('.mark');
    if (markBtn && !markBtn.disabled) {
      markBtn.addEventListener('click', function(e) {
        e.stopPropagation();
        _markAllRead();
      });
    }
    _drop.querySelectorAll('button.item').forEach(function(b) {
      b.addEventListener('click', function(e) {
        e.stopPropagation();
        var i = Number(b.getAttribute('data-i'));
        openItem(_cache[i]);
      });
    });
  }

  function _fmtDate(iso) {
    if (!iso) return '';
    var d = new Date(iso);
    if (isNaN(d)) return '';
    var now = new Date();
    var diff = (now - d) / 1000;
    if (diff < 60) return 'ahora';
    if (diff < 3600) return Math.floor(diff / 60) + ' min';
    if (diff < 86400) return Math.floor(diff / 3600) + ' h';
    return d.toLocaleDateString('es-CO', { day: '2-digit', month: 'short' });
  }

  async function _markAllRead() {
    var ids = _cache.filter(function(r) { return !r.leida; }).map(function(r) { return r.id; });
    if (!ids.length) return;
    var res = await _sb.from('notificaciones')
      .update({ leida: true, leida_at: new Date().toISOString() })
      .in('id', ids);
    if (res.error) { showToast('Error: ' + res.error.message, '#e74c3c'); return; }
    _cache.forEach(function(r) { r.leida = true; });
    if (typeof _unreadTotal === 'number') _unreadTotal = Math.max(0, _unreadTotal - ids.length);
    _updateBadge();
    _renderDrop();
    // Si quedaban más sin leer que no se listaban (tope), se traen ahora.
    loadUnread();
  }

  // ────────────────────────────────────────────────────────────
  // Destino de un aviso de solo texto (sin PDF)
  // Se deduce de modulo + referencia + titulo (la tabla no guarda una URL),
  // así que también sirve para los avisos ya existentes. Los títulos los arman
  // pedidos.js / cartera.js / muestras.js / ordenes.js: "<sigla> #<n>".
  // Si el formato cambia, el destino degrada al módulo con ?buscar=<referencia>.
  // ────────────────────────────────────────────────────────────
  var MOD_PAGE = {
    pedidos:      'pedidos.html',
    devoluciones: 'devoluciones.html',
    cambios:      'devoluciones.html',
    muestras:     'muestras.html',
    ordenes:      'ordenes.html',
    ingresos:     'ingresos.html',
    reenvases:    'reenvases.html',
    kardex:       'kardex.html',
    reportes:     'reportes.html',
    cartera:      'cartera.html',
    reabastecimiento:    'reabastecimiento.html',
    legalizacion_gastos: 'legalizacion-gastos.html',
    solicitudes_mercadeo: 'solicitudes-mercadeo.html',
    vehiculos:    'vehiculos-vencimientos.html',   // avisos de vencimientos (vehiculos_vencimientos_campana.sql)
    bodegas:      'bodegas-consignacion.html'   // avisos de las bodegas satélite (bodega_satelite_avisos.sql)
  };

  function destino(row) {
    if (!row || row.storage_path) return null;
    var mod = row.modulo;
    var page = MOD_PAGE[mod];
    if (!page) return null;
    var tit = row.titulo || '';
    var ref = row.referencia || '';
    var q = {};

    if (mod === 'pedidos' || mod === 'muestras') {
      // El N° se numera por empresa → hay que filtrar también por la sigla del título.
      var m = tit.match(/:\s*([^#:←]+?)\s+#/);
      if (ref) q.buscar = ref;
      if (m) q.empresa = m[1];
      // Pedido de cliente nuevo pendiente: lo resuelve Cartera, no Pedidos.
      if (mod === 'pedidos' && /por aprobar/i.test(tit)) page = 'cartera.html';
    } else if (mod === 'ordenes') {
      if (ref) q.buscar = ref;                 // OC-<destino>-<origen>-<n> es único
    } else if (mod === 'bodegas') {
      // Avisos de las bodegas satélite: solicitudes (BOD-<COD>-SM|SC|DV-n) → bandeja de solicitudes;
      // el resto (recepción con diferencia) → pestaña de gestión.
      q.tab = /^BOD-.+-(SM|SC|DV)-\d+$/i.test(ref) ? 'solicitudes' : 'gestion';
    } else if (mod === 'solicitudes_mercadeo') {
      // "por aprobar" -> bandeja de aprobación; aprobada/rechazada -> Mis solicitudes.
      q.tab = /por aprobar/i.test(tit) ? 'aprobar' : 'mis';
      // Las solicitudes de EVENTOS usan el mismo módulo y su referencia es SE-<n> (las de Mercadeo, SM-<n>).
      if (/^SE-/i.test(ref)) page = 'solicitudes-eventos.html';
    }

    var qs = new URLSearchParams(q).toString();
    return page + (qs ? '?' + qs : '');
  }

  // ────────────────────────────────────────────────────────────
  // Abrir un ítem
  // ────────────────────────────────────────────────────────────
  async function openItem(row) {
    if (!row) return;
    var dest = null;
    if (row.storage_path) {
      var sig = await _sb.storage.from(BUCKET).createSignedUrl(row.storage_path, 3600);
      if (sig.error || !sig.data || !sig.data.signedUrl) {
        showToast('No se pudo abrir el PDF: ' + (sig.error ? sig.error.message : 'sin URL'), '#e74c3c');
        return;
      }
      window.open(sig.data.signedUrl, '_blank', 'noopener');
    } else {
      dest = destino(row);
    }
    if (!row.leida) {
      var upd = await _sb.from('notificaciones')
        .update({ leida: true, leida_at: new Date().toISOString() })
        .eq('id', row.id);
      if (!upd.error) {
        row.leida = true;
        // La fila puede venir de la campanita o de la bandeja (notificaciones.html): en ambos casos era
        // una no leída de la base. Se resincroniza con el conteo real al llegar el evento Realtime.
        if (typeof _unreadTotal === 'number') _unreadTotal = Math.max(0, _unreadTotal - 1);
        _updateBadge();
        if (_dropOpen) _renderDrop();
      }
    }
    if (dest) window.location.href = dest;
  }

  // ────────────────────────────────────────────────────────────
  // Aviso a pantalla completa (2026-12-02)
  // Los avisos SIN LEER de estos módulos no se quedan solo en el contador de la campanita: además
  // se muestran en una ventana que cubre toda la pantalla, al llegar (Realtime) o al abrir cualquier
  // página del panel si llegaron con el panel cerrado (el cron de vehículos corre a las 8:00 a. m.).
  // «Ver …» abre el módulo y «Entendido» (o Escape) cierra; los dos marcan esos avisos como leídos.
  // Lo que se cierra no vuelve a salir en esta pestaña aunque marcar como leído falle (memoria +
  // sessionStorage), para no quedar en un bucle. Para sumar otro módulo basta agregarlo aquí.
  // ────────────────────────────────────────────────────────────
  var AVISO_PANTALLA = {
    vehiculos: { icono: '🚗', titulo: 'Vencimientos de vehículos', boton: 'Ver vencimientos' }
  };
  var _CERRADOS_KEY = 'notif_pantalla_cerrados';
  var _cerradosMem = {};
  var _pantalla = null;   // { el, mod, filas, previo, overflow, busy }

  function _esc(s) {
    return String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }

  function _yaCerrado(id) {
    if (_cerradosMem[id]) return true;
    try { return (JSON.parse(sessionStorage.getItem(_CERRADOS_KEY) || '[]') || []).indexOf(id) >= 0; }
    catch (e) { return false; }
  }

  function _recordarCerrados(ids) {
    ids.forEach(function(id) { _cerradosMem[id] = true; });
    try {
      var l = JSON.parse(sessionStorage.getItem(_CERRADOS_KEY) || '[]') || [];
      ids.forEach(function(id) { if (l.indexOf(id) < 0) l.push(id); });
      sessionStorage.setItem(_CERRADOS_KEY, JSON.stringify(l.slice(-200)));
    } catch (e) {}
  }

  // Se llama tras cada carga de la campanita (al abrir la página y con cada evento Realtime).
  function _revisarAvisoPantalla() {
    if (typeof document === 'undefined' || !document.body) return;
    if (_pantalla && _pantalla.busy) return;
    var pend = _cache.filter(function(r) { return !r.leida && AVISO_PANTALLA[r.modulo] && !_yaCerrado(r.id); });
    // Leídos en otra pestaña o en la bandeja: la ventana sobra.
    if (!pend.length) { _quitarPantalla(true); return; }
    // Un módulo a la vez: el del aviso más reciente (_cache va del más nuevo al más viejo).
    var mod = pend[0].modulo;
    _mostrarPantalla(mod, pend.filter(function(r) { return r.modulo === mod; }));
  }

  function _chipsMensaje(msg) {
    return String(msg || '').split(/\s*·\s*/).filter(function(p) { return p; }).map(function(p) {
      // Naranja = última semana: «… en 7 días o menos» y, desde el aviso diario (2026-12-11),
      // «HKT455 SOAT vence en 6 días (17/12)», «… vence mañana (…)», «… vence hoy (…)».
      var cls = /vencid/i.test(p) ? ' rojo' : (/7 días|hoy|mañana|vence en \d+ días?\b/i.test(p) ? ' naranja' : '');
      return '<span class="chip' + cls + '">' + _esc(p) + '</span>';
    }).join('');
  }

  function _fechaLarga(iso) {
    var d = new Date(iso);
    if (isNaN(d)) return '';
    try {
      return d.toLocaleString('es-CO', { weekday: 'long', day: 'numeric', month: 'long', hour: 'numeric', minute: '2-digit' });
    } catch (e) { return d.toLocaleString(); }
  }

  function _mostrarPantalla(mod, filas) {
    var cfg = AVISO_PANTALLA[mod];
    var nueva = !_pantalla;
    if (nueva) {
      var el = document.createElement('div');
      el.className = 'notif-pantalla';
      el.setAttribute('role', 'alertdialog');
      el.setAttribute('aria-modal', 'true');
      el.setAttribute('aria-labelledby', 'notif-pantalla-t');
      el.setAttribute('aria-describedby', 'notif-pantalla-d');
      el.addEventListener('click', function(e) {
        var b = e.target.closest && e.target.closest('[data-np]');
        if (b) _accionPantalla(b.getAttribute('data-np') === 'ver');
      });
      el.addEventListener('keydown', function(e) {
        if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); _accionPantalla(false); return; }
        if (e.key !== 'Tab') return;
        // El foco no sale de la ventana: solo hay dos botones.
        var bs = el.querySelectorAll('button:not([disabled])');
        if (!bs.length) { e.preventDefault(); return; }
        var primero = bs[0], ultimo = bs[bs.length - 1];
        if (e.shiftKey && document.activeElement === primero) { e.preventDefault(); ultimo.focus(); }
        else if (!e.shiftKey && document.activeElement === ultimo) { e.preventDefault(); primero.focus(); }
      });
      _pantalla = { el: el, previo: document.activeElement, overflow: document.documentElement.style.overflow };
      if (_dropOpen) _closeDrop();
      document.documentElement.style.overflow = 'hidden';
      document.body.appendChild(el);
    }
    _pantalla.mod = mod;
    _pantalla.filas = filas;

    var n = filas.length;
    _pantalla.el.innerHTML =
      '<div class="notif-pantalla-card">' +
        '<div class="notif-pantalla-ico" aria-hidden="true">' + _esc(cfg.icono) + '</div>' +
        '<div class="notif-pantalla-kicker">🔔 Aviso automático' + (n > 1 ? ' · ' + n + ' sin revisar' : '') + '</div>' +
        '<h2 id="notif-pantalla-t">' + _esc(cfg.titulo) + '</h2>' +
        '<div class="notif-pantalla-lista" id="notif-pantalla-d">' +
          filas.map(function(r) {
            return '<div class="it">' +
              '<div class="tt">' + _esc(r.titulo || cfg.titulo) + '</div>' +
              (r.mensaje ? '<div class="chips">' + _chipsMensaje(r.mensaje) + '</div>' : '') +
              '<div class="fecha">' + _esc(_fechaLarga(r.created_at)) + '</div>' +
            '</div>';
          }).join('') +
        '</div>' +
        '<div class="notif-pantalla-acc">' +
          '<button type="button" class="prim" data-np="ver">' + _esc(cfg.icono + ' ' + cfg.boton) + '</button>' +
          '<button type="button" class="sec" data-np="ok">Entendido</button>' +
        '</div>' +
        '<div class="notif-pantalla-pie">Cualquiera de los dos botones marca ' + (n > 1 ? 'estos avisos' : 'el aviso') +
          ' como leído' + (n > 1 ? 's' : '') + '. Siguen en la campanita 🔔.</div>' +
      '</div>';
    if (nueva) {
      var prim = _pantalla.el.querySelector('.prim');
      if (prim) try { prim.focus(); } catch (e) {}
    }
  }

  function _quitarPantalla(restaurarFoco) {
    if (!_pantalla) return;
    var p = _pantalla;
    _pantalla = null;
    if (p.el.parentElement) p.el.parentElement.removeChild(p.el);
    document.documentElement.style.overflow = p.overflow || '';
    if (restaurarFoco && p.previo && p.previo.focus && document.contains(p.previo)) {
      try { p.previo.focus(); } catch (e) {}
    }
  }

  async function _accionPantalla(ir) {
    if (!_pantalla || _pantalla.busy) return;
    var filas = (_pantalla.filas || []).slice();
    var ids = filas.map(function(r) { return r.id; });
    var dest = ir && filas.length ? destino(filas[0]) : null;
    // Ya en esa página: no hace falta recargarla.
    if (dest && window.location.pathname.split('/').pop() === dest.split('?')[0]) dest = null;
    _recordarCerrados(ids);

    if (dest) {
      // Se espera a marcarlos antes de salir: navegar cancelaría la petición.
      _pantalla.busy = true;
      var bs = _pantalla.el.querySelectorAll('button');
      Array.prototype.forEach.call(bs, function(b) { b.disabled = true; });
      var prim = _pantalla.el.querySelector('.prim');
      if (prim) prim.textContent = 'Abriendo…';
    } else {
      _quitarPantalla(true);
    }

    var res = null;
    try {
      res = await _sb.from('notificaciones')
        .update({ leida: true, leida_at: new Date().toISOString() })
        .in('id', ids);
    } catch (e) { res = { error: e }; }

    if (res && res.error) {
      console.error('NOTIF aviso a pantalla completa', res.error);
      if (!dest && typeof showToast === 'function') {
        showToast('No se pudo marcar el aviso como leído: ' + (res.error.message || res.error), '#e74c3c');
      }
    } else {
      var marcadas = 0;
      _cache.forEach(function(r) {
        if (ids.indexOf(r.id) >= 0 && !r.leida) { r.leida = true; marcadas++; }
      });
      if (typeof _unreadTotal === 'number') _unreadTotal = Math.max(0, _unreadTotal - marcadas);
      _updateBadge();
      if (_dropOpen) _renderDrop();
    }

    if (dest) { window.location.href = dest; return; }
    // Si hay avisos de otro módulo con ventana propia, salen ahora.
    _revisarAvisoPantalla();
  }

  // ────────────────────────────────────────────────────────────
  // Subir PDF y notificar a destinatarios
  // meta: { modulo, referencia, titulo, mensaje, destinatarios: [uid, ...] }
  // ────────────────────────────────────────────────────────────
  async function compartirPDF(doc, meta) {
    if (!doc || typeof doc.output !== 'function') return { ok: false, error: 'doc inválido' };
    if (!meta || !meta.modulo || !meta.titulo) return { ok: false, error: 'meta incompleta' };
    var dests = (meta.destinatarios || []).filter(Boolean);
    if (!dests.length) return { ok: false, error: 'sin destinatarios' };
    if (!_uid && typeof AUTH !== 'undefined' && AUTH.getUser) {
      var u = AUTH.getUser(); if (u) _uid = u.id;
    }
    if (!_uid) return { ok: false, error: 'sin sesión' };

    var blob = doc.output('blob');
    var ym = new Date().toISOString().slice(0, 7);
    var errores = [];
    var ok = 0;

    for (var i = 0; i < dests.length; i++) {
      var destId = dests[i];
      var fileId = (crypto && crypto.randomUUID) ? crypto.randomUUID() : (Date.now() + '-' + Math.random().toString(36).slice(2));
      var path = PREFIX + '/' + destId + '/' + ym + '/' + fileId + '.pdf';
      var up = await _sb.storage.from(BUCKET).upload(path, blob, {
        contentType: 'application/pdf',
        upsert: false
      });
      if (up.error) { errores.push(up.error.message); continue; }

      var ins = await _sb.from('notificaciones').insert({
        para_usuario_id: destId,
        de_usuario_id: _uid,
        modulo: meta.modulo,
        referencia: meta.referencia || null,
        titulo: meta.titulo,
        mensaje: meta.mensaje || null,
        storage_path: path
      });
      if (ins.error) { errores.push(ins.error.message); continue; }
      ok++;
    }
    return { ok: ok > 0, sent: ok, errors: errores };
  }

  // ────────────────────────────────────────────────────────────
  // Modal Enviar a...
  // meta = { modulo, referencia, titulo, buildDoc: () => jsPDFDoc, onSent?: (result) => void }
  // ────────────────────────────────────────────────────────────
  async function openModalEnviar(meta) {
    if (!meta || typeof meta.buildDoc !== 'function') {
      showToast('Configuración de envío inválida', '#e74c3c'); return;
    }
    _injectStyles();
    if (!_uid && typeof AUTH !== 'undefined' && AUTH.getUser) {
      var u = AUTH.getUser(); if (u) _uid = u.id;
    }

    var overlay = document.createElement('div');
    overlay.className = 'overlay show';
    overlay.style.zIndex = 2000;
    overlay.innerHTML =
      '<div class="modal-box" style="max-width:520px" onclick="event.stopPropagation()">' +
        '<div class="mhdr">' +
          '<div>' +
            '<h2>📨 Enviar PDF a usuarios</h2>' +
            '<div class="meta"><span>' + escHtml(MOD_LABEL[meta.modulo] || meta.modulo) + '</span>' +
              (meta.referencia ? '<span>#' + escHtml(meta.referencia) + '</span>' : '') + '</div>' +
          '</div>' +
          '<button class="btn-close" title="Cerrar">✕</button>' +
        '</div>' +
        '<div class="mbody">' +
          '<div class="notif-contab-fijo" style="display:none"></div>' +
          '<label class="notif-send-label">Destinatarios</label>' +
          '<input type="text" class="notif-send-search" placeholder="Buscar por nombre o email…">' +
          '<div class="notif-send-users"><div style="padding:20px;text-align:center;color:#718096;font-size:0.84rem">Cargando…</div></div>' +
          '<label class="notif-send-label" style="margin-top:14px">Mensaje (opcional)</label>' +
          '<textarea class="notif-send-msg" placeholder="Escribe un mensaje breve…"></textarea>' +
        '</div>' +
        '<div class="mftr" style="justify-content:flex-end">' +
          '<div class="mftr-btns">' +
            '<button class="btn-cancel">Cancelar</button>' +
            '<button class="btn-confirm" disabled>Enviar</button>' +
          '</div>' +
        '</div>' +
      '</div>';
    document.body.appendChild(overlay);

    var box = overlay.querySelector('.modal-box');
    var search = overlay.querySelector('.notif-send-search');
    var listWrap = overlay.querySelector('.notif-send-users');
    var msg = overlay.querySelector('.notif-send-msg');
    var btnCancel = overlay.querySelector('.btn-cancel');
    var btnClose = overlay.querySelector('.btn-close');
    var btnConfirm = overlay.querySelector('.btn-confirm');

    function close() { if (overlay.parentElement) overlay.parentElement.removeChild(overlay); }
    btnCancel.addEventListener('click', close);
    btnClose.addEventListener('click', close);
    overlay.addEventListener('click', function(e) { if (e.target === overlay) close(); });

    var users = await _loadUsuarios();
    var seleccion = {};

    // Contabilidad: recibe siempre copia (no se puede desmarcar). Salen de la
    // empresa del documento, de `meta.empresas` y de la sigla de cada
    // consecutivo de remisión que lleva el PDF (PARCELAR-RE-0069 → PARCELAR).
    function resolverFijos() {
      return resolverContabilidad(meta.empresa || [], {
        empresas: meta.empresas,
        remisiones: [meta.titulo, meta.referencia].concat(meta.remisiones || [])
      });
    }
    var contab = { contabIds: [], usuarios: [], siglas: [], fallo: false };
    try { contab = await resolverFijos(); }
    catch (e) { console.error('Auto-contabilidad lookup failed', e); contab.fallo = true; }
    var fijoBox = overlay.querySelector('.notif-contab-fijo');
    if (contab.usuarios.length) {
      fijoBox.innerHTML = '🔒 <b>Contabilidad (recibe siempre copia):</b> ' + contab.usuarios.map(function(u) {
        return escHtml(u.nombre) + ' <span class="sg">' + escHtml(u.siglas.join(' + ')) + '</span>';
      }).join(' · ');
      fijoBox.style.display = '';
    } else if (contab.fallo) {
      fijoBox.className = 'notif-contab-fijo warn';
      fijoBox.innerHTML = '⚠ No se pudo consultar la contabilidad destinataria; se reintentará al enviar.';
      fijoBox.style.display = '';
    }
    var fijos = {};
    contab.contabIds.forEach(function(id) { fijos[id] = true; });
    users = users.filter(function(u) { return !fijos[u.id]; });
    // Con contabilidad fija ya hay a quién enviar aunque no se marque a nadie.
    function actualizarConfirm() {
      btnConfirm.disabled = Object.keys(seleccion).length === 0 && contab.contabIds.length === 0;
    }

    // Remisión de GRANEL: producción queda preseleccionada como destinatario.
    if (meta.empresa && (typeof _esGranel === 'function') && _esGranel(meta.empresa)) {
      users.forEach(function(u) { if (u.rol === 'produccion') seleccion[u.id] = true; });
    }
    actualizarConfirm();

    function render(filter) {
      var f = (filter || '').toLowerCase().trim();
      var visibles = users.filter(function(u) {
        if (!f) return true;
        return (u.nombre || '').toLowerCase().indexOf(f) >= 0 ||
               (u.email || '').toLowerCase().indexOf(f) >= 0;
      });
      if (!visibles.length) {
        listWrap.innerHTML = '<div style="padding:20px;text-align:center;color:#718096;font-size:0.84rem">Sin resultados.</div>';
        return;
      }
      listWrap.innerHTML = visibles.map(function(u) {
        var checked = seleccion[u.id] ? 'checked' : '';
        return '<label class="u">' +
          '<input type="checkbox" data-id="' + escHtml(u.id) + '" ' + checked + '>' +
          '<span class="name">' + escHtml(u.nombre || u.email) + '</span>' +
          '<span class="rol">' + escHtml(u.rol || '') + '</span>' +
        '</label>';
      }).join('');
      listWrap.querySelectorAll('input[type=checkbox]').forEach(function(cb) {
        cb.addEventListener('change', function() {
          var id = cb.getAttribute('data-id');
          if (cb.checked) seleccion[id] = true; else delete seleccion[id];
          actualizarConfirm();
        });
      });
    }

    render('');
    search.addEventListener('input', function() { render(search.value); });

    btnConfirm.addEventListener('click', async function() {
      var dests = Object.keys(seleccion);
      if (!dests.length && !contab.contabIds.length) return;
      btnConfirm.disabled = true;
      btnConfirm.textContent = 'Enviando…';
      var mensaje = (msg.value || '').trim() || null;
      var totalSent = 0;
      var errores = [];

      // Si la consulta de contabilidad falló al abrir, se reintenta aquí: no se
      // envía sin poder garantizar que la contabilidad de la empresa lo reciba.
      var cfinal = contab;
      if (contab.fallo) {
        try { cfinal = await resolverFijos(); } catch (e) { cfinal = { contabIds: [], fallo: true }; }
        if (cfinal.fallo) {
          showToast('No se pudo verificar la contabilidad destinataria. Reintenta en un momento.', '#e74c3c');
          btnConfirm.disabled = false;
          btnConfirm.textContent = 'Enviar';
          return;
        }
      }
      cfinal.contabIds.forEach(function(cid) {
        if (cid !== _uid && dests.indexOf(cid) < 0) dests.push(cid);
      });
      if (!dests.length) {
        btnConfirm.disabled = false;
        btnConfirm.textContent = 'Enviar';
        return;
      }

      var jobs = [{ buildDoc: meta.buildDoc, m: { modulo: meta.modulo, referencia: meta.referencia || null, titulo: meta.titulo } }];
      if (meta.extras && meta.extras.length) {
        meta.extras.forEach(function(ex) {
          if (ex && ex.buildDoc && ex.meta && ex.meta.titulo) {
            jobs.push({ buildDoc: ex.buildDoc, m: { modulo: ex.meta.modulo || meta.modulo, referencia: ex.meta.referencia || null, titulo: ex.meta.titulo } });
          }
        });
      }
      try {
        for (var i = 0; i < jobs.length; i++) {
          var job = jobs[i];
          var doc = job.buildDoc();
          if (!doc) { errores.push('No se pudo generar "' + job.m.titulo + '"'); continue; }
          var r = await compartirPDF(doc, {
            modulo: job.m.modulo,
            referencia: job.m.referencia,
            titulo: job.m.titulo,
            mensaje: mensaje,
            destinatarios: dests
          });
          if (r.ok) totalSent += r.sent;
          if (r.errors && r.errors.length) errores = errores.concat(r.errors);
        }
        if (totalSent > 0) {
          var docCount = jobs.length;
          var msgOk = '📨 ' + docCount + ' PDF' + (docCount === 1 ? '' : 's') +
                      ' enviado' + (docCount === 1 ? '' : 's') +
                      ' a ' + dests.length + ' usuario' + (dests.length === 1 ? '' : 's');
          showToast(msgOk, '#27ae60');
          close();
          if (typeof meta.onSent === 'function') meta.onSent({ ok: true, sent: totalSent, docs: docCount, errors: errores });
        } else {
          showToast('Error: ' + (errores[0] || 'sin enviar'), '#e74c3c');
          btnConfirm.disabled = false;
          btnConfirm.textContent = 'Enviar';
        }
      } catch (e) {
        showToast('Error: ' + e.message, '#e74c3c');
        btnConfirm.disabled = false;
        btnConfirm.textContent = 'Enviar';
      }
    });
  }

  // ────────────────────────────────────────────────────────────
  // Notificación de sólo texto (sin PDF).
  // meta: { para_ids:[uuid,...], modulo, referencia, titulo, mensaje }
  //   modulo debe estar en el CHECK de notificaciones.sql
  //   ('pedidos'|'devoluciones'|'cambios'|'muestras'|'ordenes'|'ingresos'|'reenvases').
  // ────────────────────────────────────────────────────────────
  async function notifyUsers(meta) {
    if (!meta || !meta.modulo || !meta.titulo) return { ok: false, error: 'meta incompleta' };
    var dests = (meta.para_ids || []).filter(Boolean);
    if (!dests.length) return { ok: false, error: 'sin destinatarios' };
    if (!_uid && typeof AUTH !== 'undefined' && AUTH.getUser) {
      var u = AUTH.getUser(); if (u) _uid = u.id;
    }
    if (!_uid) return { ok: false, error: 'sin sesión' };

    // Evitar auto-notificarse.
    dests = dests.filter(function(id) { return id !== _uid; });
    if (!dests.length) return { ok: true, sent: 0 };

    var rows = dests.map(function(destId) {
      return {
        para_usuario_id: destId,
        de_usuario_id: _uid,
        modulo: meta.modulo,
        referencia: meta.referencia || null,
        titulo: meta.titulo,
        mensaje: meta.mensaje || null,
        storage_path: null
      };
    });
    var ins = await _sb.from('notificaciones').insert(rows);
    if (ins.error) return { ok: false, error: ins.error.message };
    return { ok: true, sent: rows.length };
  }

  async function _loadUsuarios() {
    var dir = await _loadDirectorio();
    var uid = _uid;
    return (dir || [])
      .filter(function(u) { return u.activo && u.id !== uid; })
      .sort(function(a, b) { return (a.nombre || '').localeCompare(b.nombre || ''); });
  }

  async function _loadEnviadas() {
    if (typeof _sb === 'undefined') return;
    try {
      var res = await _sb.from('remisiones_enviadas').select('modulo,referencia');
      if (res.data) {
        _enviadasCache = {};
        res.data.forEach(function(r) {
          _enviadasCache[r.modulo + '||' + r.referencia] = true;
        });
      }
    } catch (e) { _enviadasCache = {}; }
  }

  function _enviadaKey(modulo, referencia) {
    return (modulo || '') + '||' + (referencia || '');
  }

  function fueEnviada() {
    return false;
  }

  function _disableBtn(btn) {
    if (!btn) return;
    btn.disabled = true;
    btn.style.opacity = '0.5';
    btn.style.cursor = 'not-allowed';
    btn.title = 'Ya enviada';
    btn.textContent = '✅ Enviada';
  }

  function _enableBtn(btn, originalText, originalTitle) {
    if (!btn) return;
    btn.disabled = false;
    btn.style.opacity = '';
    btn.style.cursor = '';
    btn.title = originalTitle || '';
    btn.textContent = originalText || '';
  }

  function verificarBtn() {
  }

  // Resuelve los contactos de contabilidad activos de una empresa, sin
  // mostrar ningún diálogo. Usado tanto por confirmarEnvioContabilidad
  // (que sí pregunta antes de guardar) como por avisos automáticos
  // disparados desde otro flujo (ej. legalización tardía de una OC de
  // traslado en ordenes.js).
  //
  // `empresa` es el nombre (o sigla) de la empresa del documento, o un array.
  // opts.empresas   otras empresas cuya contabilidad también debe recibirlo.
  // opts.remisiones números/textos con consecutivos de remisión: la sigla de
  //                 cada SIGLA-RE-0069 / SIGLA-RS-0044 agrega esa empresa.
  // Devuelve { contabIds, contabNames, usuarios:[{id,nombre,siglas}], siglas,
  // fallo }. `fallo` = no se pudo consultar el mapa de contabilidad: una lista
  // vacía en ese caso NO prueba que la empresa no tenga contabilidad.
  async function resolverContabilidad(empresa, opts) {
    opts = opts || {};
    var siglas = _siglasContab([].concat(empresa == null ? [] : empresa, opts.empresas || []), opts.remisiones);
    // sinContab: siglas del holding que no tienen NINGÚN usuario de contabilidad activo (se calcula
    // antes de excluir al propio usuario, para no confundirlo con «la contabilidad soy yo»).
    var vacio = { contabIds: [], contabNames: '', usuarios: [], siglas: siglas, fallo: false, sinContab: [] };
    if (!siglas.length) return vacio;
    if (!_uid && typeof AUTH !== 'undefined' && AUTH.getUser) {
      var u0 = AUTH.getUser(); if (u0) _uid = u0.id;
    }
    var contabMap = await _loadContabilidadMap();
    vacio.fallo = _contabMapFallo;
    if (!vacio.fallo) {
      vacio.sinContab = siglas.filter(function(sg) {
        return SIGLAS_CON_CONTAB.indexOf(sg) >= 0 && !(contabMap[sg] || []).length;
      });
    }
    var porUsuario = {};
    var orden = [];
    siglas.forEach(function(sg) {
      (contabMap[sg] || []).forEach(function(id) {
        if (id === _uid) return;
        if (!porUsuario[id]) { porUsuario[id] = []; orden.push(id); }
        if (porUsuario[id].indexOf(sg) < 0) porUsuario[id].push(sg);
      });
    });
    if (!orden.length) return vacio;

    var dir = await _loadDirectorio();
    var usuarios = dir.filter(function(u) { return porUsuario[u.id] && u.activo; }).map(function(u) {
      return { id: u.id, nombre: u.nombre || u.email, siglas: porUsuario[u.id] };
    });
    if (!usuarios.length) return vacio;

    return {
      contabIds: usuarios.map(function(u) { return u.id; }),
      contabNames: usuarios.map(function(u) { return u.nombre; }).join(', '),
      usuarios: usuarios,
      siglas: siglas,
      fallo: vacio.fallo,
      sinContab: vacio.sinContab
    };
  }

  // Avisa en pantalla cuando una remisión se guardó pero su contabilidad no la va a recibir
  // porque no se pudo consultar quién es, o porque la empresa no tiene contabilidad activa.
  // Devuelve true si avisó. `accionManual` = nombre del botón para reenviarla a mano.
  function _avisarSinDestino(resuelto, accionManual) {
    if (!resuelto) return false;
    var manual = accionManual ? ' Reenvíala luego con "' + accionManual + '".' : '';
    if (resuelto.fallo) {
      _alerta('⚠ No se pudo consultar la contabilidad' +
              (resuelto.siglas && resuelto.siglas.length ? ' de ' + resuelto.siglas.join(' + ') : '') +
              ': la remisión se guardará pero NO se enviará.' + manual);
      return true;
    }
    if (resuelto.sinContab && resuelto.sinContab.length) {
      _alerta('⚠ ' + resuelto.sinContab.join(' + ') + ' no tiene un usuario de contabilidad activo: ' +
              'nadie recibirá esta remisión. Avisa a un administrador.');
      return true;
    }
    return false;
  }

  // Para los `catch` de los envíos automáticos: antes el error solo quedaba en la consola y la
  // remisión se guardaba sin que nadie supiera que contabilidad no la recibió.
  function falloEnvio(e, accionManual) {
    console.error('Auto-send contabilidad error', e);
    var manual = accionManual ? ' Reenvíala con "' + accionManual + '".' : '';
    _alerta('⚠ La remisión se guardó pero contabilidad NO fue notificada (' +
            ((e && e.message) ? e.message : e) + ').' + manual);
  }

  // Aviso de falla que NO se pierde: showToast usa un solo recuadro y el «✅ guardado» que sale
  // justo después lo pisaba al instante. Además del toast deja una franja roja que se cierra a mano.
  function _alerta(msg) {
    try { if (typeof showToast === 'function') showToast(msg, '#e74c3c', 9000); } catch (e) {}
    try {
      if (typeof document === 'undefined' || !document.body) return;
      var box = document.getElementById('notif-alertas');
      if (!box) {
        box = document.createElement('div');
        box.id = 'notif-alertas';
        box.style.cssText = 'position:fixed;left:50%;transform:translateX(-50%);bottom:72px;z-index:3000;display:flex;flex-direction:column;gap:8px;width:min(560px,92vw)';
        document.body.appendChild(box);
      }
      // El mismo aviso no se repite (p. ej. «IAS no tiene contabilidad» al confirmar y otra vez al enviar).
      var repetido = Array.prototype.some.call(box.children, function(c) { return c.firstChild && c.firstChild.textContent === msg; });
      if (repetido) return;
      var it = document.createElement('div');
      it.setAttribute('role', 'alert');
      it.style.cssText = 'background:#fdecea;border:1px solid #e74c3c;border-left:5px solid #c0392b;color:#7b241c;border-radius:8px;padding:10px 12px;font-size:0.84rem;line-height:1.4;box-shadow:0 4px 16px rgba(0,0,0,.25);display:flex;gap:10px;align-items:flex-start';
      var tx = document.createElement('span');
      tx.style.flex = '1';
      tx.textContent = msg;
      var bt = document.createElement('button');
      bt.type = 'button';
      bt.textContent = '✕';
      bt.title = 'Cerrar';
      bt.style.cssText = 'background:none;border:none;color:#7b241c;font-weight:800;cursor:pointer;font-size:0.95rem;line-height:1;padding:0 2px';
      bt.addEventListener('click', function() { if (it.parentElement) it.parentElement.removeChild(it); });
      it.appendChild(tx);
      it.appendChild(bt);
      box.appendChild(it);
    } catch (e) { console.error('NOTIF._alerta', e); }
  }

  // Usuarios activos con rol 'produccion' (destinatarios de las remisiones de la
  // bodega GRANEL). Excluye al emisor. Sin RPC propia: el directorio ya trae el rol.
  async function resolverProduccion() {
    if (!_uid && typeof AUTH !== 'undefined' && AUTH.getUser) {
      var u0 = AUTH.getUser(); if (u0) _uid = u0.id;
    }
    var dir = await _loadDirectorio();
    var us = dir.filter(function(u) { return u.activo && u.rol === 'produccion' && u.id !== _uid; });
    return {
      ids: us.map(function(u) { return u.id; }),
      names: us.map(function(u) { return u.nombre || u.email; }).join(', ')
    };
  }

  // opts.empresas / opts.remisiones: igual que en resolverContabilidad, para los
  // casos en que ya al guardar se sabe que el documento toca a otra empresa
  // (ej. un ingreso por traslado: la RE es de la empresa destino).
  async function confirmarEnvioContabilidad(empresa, modulo, opts) {
    if (!empresa || AUTO_CONTAB_MODS.indexOf(modulo) < 0) return { confirmed: true, contabIds: [] };
    var resuelto = await resolverContabilidad(empresa, opts);
    // Si la consulta falló, se reintenta una vez (el mapa en caché se descarta al fallar).
    if (resuelto.fallo) resuelto = await resolverContabilidad(empresa, opts);
    // Antes, con la consulta caída o sin contabilidad activa, el guardado seguía sin decir nada y
    // la remisión se quedaba sin avisar. Ahora se avisa ANTES de guardar (el guardado no se frena).
    _avisarSinDestino(resuelto, 'Enviar');
    var siglasConContab = [];
    resuelto.usuarios.forEach(function(u) {
      u.siglas.forEach(function(sg) { if (siglasConContab.indexOf(sg) < 0) siglasConContab.push(sg); });
    });
    var sigla = (siglasConContab.length ? siglasConContab : resuelto.siglas).join(' + ');
    var names = resuelto.contabNames;
    var ids = resuelto.contabIds.slice();
    var destinoLabel = 'Contabilidad';
    // Bodega GRANEL: la remisión también va al usuario de producción.
    if (typeof empresa === 'string' && (typeof _esGranel === 'function') && _esGranel(empresa)) {
      var prod = await resolverProduccion();
      if (!prod.ids.length) {
        showToast('⚠ No hay un usuario activo con rol Producción: la remisión de GRANEL no se enviará a producción.', '#e67e22');
      }
      prod.ids.forEach(function(id) { if (ids.indexOf(id) < 0) ids.push(id); });
      names = [names, prod.names].filter(Boolean).join(', ');
      if (prod.ids.length) destinoLabel = resuelto.contabIds.length ? 'Contabilidad + Producción' : 'Producción';
    }
    if (!ids.length) return { confirmed: true, contabIds: [], fallo: !!resuelto.fallo, sinContab: resuelto.sinContab || [] };

    return new Promise(function(resolve) {
      _injectStyles();
      var ov = document.createElement('div');
      ov.className = 'overlay show';
      ov.style.zIndex = '2000';
      ov.innerHTML =
        '<div class="modal-box" style="max-width:440px" onclick="event.stopPropagation()">' +
          '<div class="mhdr" style="background:linear-gradient(135deg,#7d3c98,#8e44ad)">' +
            '<div><h2>📨 Confirmar envío</h2></div>' +
            '<button class="btn-close" id="_contab-x">✕</button>' +
          '</div>' +
          '<div class="mbody" style="text-align:center;padding:24px">' +
            '<div style="font-size:2rem;margin-bottom:12px">📋</div>' +
            '<div style="font-size:0.92rem;color:#2d3748;margin-bottom:8px">Al guardar se enviará automáticamente el PDF a:</div>' +
            '<div style="font-size:1.1rem;font-weight:700;color:#7d3c98;margin-bottom:4px">' + escHtml(names) + '</div>' +
            '<div style="font-size:0.78rem;color:#718096">(' + escHtml(destinoLabel) + ' · ' + escHtml(sigla) + ')</div>' +
          '</div>' +
          '<div class="mftr" style="justify-content:center;gap:12px">' +
            '<button class="btn-cancel" id="_contab-no">Cancelar</button>' +
            '<button class="btn-confirm" id="_contab-yes" style="background:#7d3c98">✓ Guardar y Enviar</button>' +
          '</div>' +
        '</div>';
      document.body.appendChild(ov);
      function close() { if (ov.parentElement) ov.parentElement.removeChild(ov); }
      ov.querySelector('#_contab-x').addEventListener('click', function() { close(); resolve({ confirmed: false }); });
      ov.querySelector('#_contab-no').addEventListener('click', function() { close(); resolve({ confirmed: false }); });
      ov.querySelector('#_contab-yes').addEventListener('click', function() { close(); resolve({ confirmed: true, contabIds: ids, contabNames: names, destinoLabel: destinoLabel }); });
      ov.addEventListener('click', function(e) { if (e.target === ov) { close(); resolve({ confirmed: false }); } });
    });
  }

  // Envía el PDF a los usuarios de contabilidad de la empresa y avisa
  // por toast el resultado (éxito o fallo). Devuelve el resultado de
  // compartirPDF ({ ok, sent, errors }) o { ok:false, error }.
  //   meta.docLabel:    etiqueta del documento ('Remisión', 'Paquete', …). Default 'PDF'.
  //   meta.accionManual: nombre de un botón visible para reenviar a mano si falla.
  //   meta.remisiones / meta.empresas: consecutivos de remisión y empresas que
  //                     lleva el PDF. Además de lo confirmado al guardar
  //                     (meta.contabIds), se suma la contabilidad de cada
  //                     empresa cuya sigla aparezca en un consecutivo (también se
  //                     leen meta.titulo y meta.referencia), así la remisión
  //                     PARCELAR-RE-0069 llega a la contabilidad de PARCELAR
  //                     aunque el flujo haya partido de otra empresa.
  async function enviarPDFContabilidad(doc, meta) {
    if (!meta) return { ok: false, error: 'sin destinatarios' };
    var ids = (meta.contabIds || []).filter(function(id) { return id !== _uid; });
    var nombres = meta.contabNames ? [meta.contabNames] : [];
    var falloExtra = false, siglasExtra = [], sinContabExtra = [];
    try {
      var extra = await resolverContabilidad(meta.empresa || [], {
        empresas: meta.empresas,
        remisiones: [meta.titulo, meta.referencia].concat(meta.remisiones || [])
      });
      falloExtra = extra.fallo;
      siglasExtra = extra.siglas;
      sinContabExtra = extra.sinContab || [];
      extra.usuarios.forEach(function(u) {
        if (ids.indexOf(u.id) < 0) { ids.push(u.id); nombres.push(u.nombre); }
      });
    } catch (e) { console.error('enviarPDFContabilidad: contabilidad por consecutivo', e); falloExtra = true; }
    if (falloExtra && siglasExtra.length) {
      _alerta('⚠ No se pudo verificar la contabilidad de ' + siglasExtra.join(' + ') +
              ': revisa que le haya llegado la remisión.' +
              (meta.accionManual ? ' Reenvíala con "' + meta.accionManual + '".' : ''));
    }
    // Una empresa del holding sin contabilidad activa: antes no recibía nada y nadie se enteraba.
    if (sinContabExtra.length) {
      _alerta('⚠ ' + sinContabExtra.join(' + ') + ' no tiene un usuario de contabilidad activo: ' +
              'nadie recibirá esta remisión. Avisa a un administrador.');
    }
    if (!ids.length) return { ok: false, error: 'sin destinatarios' };
    var etiqueta = meta.docLabel || 'PDF';
    var destino = meta.destinoLabel || 'Contabilidad';
    var quien = nombres.length ? ' (' + nombres.join(', ') + ')' : '';
    var manual = meta.accionManual ? ' Reenvíalo manualmente con "' + meta.accionManual + '".' : '';
    try {
      var result = await compartirPDF(doc, {
        modulo: meta.modulo,
        referencia: meta.referencia || null,
        titulo: meta.titulo,
        mensaje: null,
        destinatarios: ids
      });
      if (result && result.ok) {
        // compartirPDF da ok si llegó al menos a uno: si alguno de los destinatarios falló, se dice.
        if (result.errors && result.errors.length) {
          _alerta('⚠ ' + destino + ' notificada solo a ' + result.sent + ' de ' + ids.length + ' destinatario(s)' +
                  quien + ' · ' + etiqueta + ' — ' + result.errors[0] + '.' + manual);
        } else {
          showToast('📨 ' + destino + ' notificada' + quien + ' · ' + etiqueta, '#8e44ad');
        }
        return result;
      }
      var det = (result && result.errors && result.errors[0]) ? ' — ' + result.errors[0] : '';
      _alerta('⚠ ' + destino + ' NO notificada' + quien + ' · ' + etiqueta + det + '.' + manual);
      return result || { ok: false, error: 'sin enviar' };
    } catch (e) {
      console.error('enviarPDFContabilidad error', e);
      _alerta('⚠ ' + destino + ' NO notificada' + quien + ' · ' + etiqueta + ': ' +
              (e && e.message ? e.message : e) + '.' + manual);
      return { ok: false, error: (e && e.message) ? e.message : String(e) };
    }
  }

  return {
    mountBell: mountBell,
    loadUnread: loadUnread,
    subscribe: subscribe,
    openItem: openItem,
    destino: destino,
    compartirPDF: compartirPDF,
    openModalEnviar: openModalEnviar,
    getDirectorio: _loadDirectorio,
    notifyUsers: notifyUsers,
    playSound: _playNotifSound,
    loadEnviadas: _loadEnviadas,
    fueEnviada: fueEnviada,
    verificarBtn: verificarBtn,
    confirmarEnvioContabilidad: confirmarEnvioContabilidad,
    enviarPDFContabilidad: enviarPDFContabilidad,
    resolverContabilidad: resolverContabilidad,
    falloEnvio: falloEnvio,
    siglasDeRemisiones: siglasDeRemisiones,
    refsDeOCs: refsDeOCs,
    resolverProduccion: resolverProduccion
  };
})();

