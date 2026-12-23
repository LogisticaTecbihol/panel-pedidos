# Panel Pedidos

## Regla principal

No hagas cualquier cambio hasta que tengas el 95% de confianza en lo que necesites construir. Hazme preguntas de seguimiento hasta que alcances dicho porcentaje de confianza.

## Stack

- Frontend: HTML estático + CSS + JavaScript vanilla (sin frameworks)
- Backend: Supabase (auth, base de datos PostgreSQL, storage, edge functions)
- Proyecto Supabase: `opghwfuxrvjpbuxeykxn`
- Repositorio: GitHub `LogisticaTecbihol`

## Estructura

- `*.html` — Páginas del panel (login, pedidos, ingresos, ordenes, inventario, etc.)
- `js/` — Lógica de cada módulo (un archivo JS por página)
- `css/` — Estilos
- `supabase/` — Migraciones SQL y edge functions
- `sql/` — Scripts SQL auxiliares

## Convenciones

- Los archivos JS usan el cliente Supabase directamente (no hay API intermedia)
- Las migraciones van en `supabase/migrations/` con formato de timestamp
- El idioma del código y UI es español

## gstack

Suite de skills instalada en `~/.claude/skills/gstack` (requiere `bun` + `./setup`).

- **Navegación web**: usa la habilidad `/browse` de gstack cuando esté disponible. Si `/browse` falla o el binario no está instalado, recurre a las herramientas de navegador integradas.
- Skills disponibles: `/office-hours`, `/plan-ceo-review`, `/plan-eng-review`, `/plan-design-review`, `/design-consultation`, `/design-shotgun`, `/design-html`, `/review`, `/ship`, `/land-and-deploy`, `/canary`, `/benchmark`, `/browse`, `/connect-chrome`, `/qa`, `/qa-only`, `/design-review`, `/setup-browser-cookies`, `/setup-deploy`, `/setup-gbrain`, `/retro`, `/investigate`, `/document-release`, `/document-generate`, `/codex`, `/cso`, `/autoplan`, `/plan-devex-review`, `/devex-review`, `/careful`, `/freeze`, `/guard`, `/unfreeze`, `/gstack-upgrade`, `/learn`

## Kardex → Existencias por Empresa: listado fijo de PARCELAR

`PARCELAR_LISTADO` (`js/kardex.js`, junto a `_existSoloUnaEmpresa`) es una lista fija de 121 productos (92 propios + 26 Carval + 3 Maxi Pasto, tomada de
`PRODUCTOS PARCELAR.xlsx`). Para quien ve la empresa PARCELAR (`_existVeParcelar`), `calcularExistencias` los crea en cero si no tienen movimientos (o reutiliza
la fila existente, comparando sin mayúsculas/espacios) y los marca `_listado`. El rol con acceso **solo** a PARCELAR, que normalmente solo ve existencias ≠ 0,
ve estos productos también en cero (y la opción «Solo sin existencia» se le habilita). Cada producto cae en su sección (Propio / Carval / Maxi Pasto) por las
reglas de siempre. Los nombres deben ser los del maestro/movimientos: «CLEAN CROP X 20 LITROS» (el Excel decía «BIDON DE 20 LITROS»). Para agregar o quitar un
producto se edita el arreglo; no hay tabla en BD. Solo aplica a la pestaña Existencias por Empresa (no a Existencias NC ni al Comparativo).

## Kardex → Existencias por Empresa: apartados y cierre de mes

Pedido 2026-11-12: que al cambiar de mes ningún apartado pueda alterar lo que maneja contabilidad. Un apartado (`apartados_pedido`, `apartados_muestra`, OC de traslado viva ligada a un pedido) **no es un
movimiento**: solo baja el «disponible neto». Lo que contabilidad usa para el cierre (existencia a fecha de corte, valorizado del Dashboard, Reportes/remisiones, borrador de inventario físico) sale
solo de movimientos (`_kx_movs`, `get_saldos_holding`, `_computeExistenciasParaEmpresa`) y **no lee apartados**. El único sitio donde se mezclaban era Existencias por Empresa con **fecha de corte**.

- **Corte pasado** (`_existCortePasado()`, `js/kardex.js`): con `ex-f-corte` anterior a hoy (fecha local, `today()`) se ocultan **APARTADO y DISP. NETO** en la tabla, el pie y el Excel, y sale el aviso
  `#ex-nota-corte` (en el Excel, en la 3.ª fila). Antes la existencia era la de esa fecha pero el apartado el de HOY (el 12-nov, un corte al 31-oct restaba 443 ud de hoy cuando al cierre de octubre
  había 39 vigentes). Corte de hoy, futuro o vacío: todo como siempre. `calcularExistencias` sigue calculando `_apa` (no se dejó de calcular, solo de mostrar). **No se reconstruye** el apartado a una fecha
  pasada (un consumo parcial resta la cantidad en la misma fila; haría falta `audit_log`).
- **«🔒 Apartados vigentes»** (botón junto a «Exportar Excel»; modal `#apv-overlay` en `kardex.html`, código `openApartadosVigentes` / `_apvConstruir` / `renderApartadosVigentes` /
  `exportApartadosVigentesExcel` en `js/kardex.js`): **solo consulta**, no libera nada (eso sigue en Pedidos / Muestras / Órdenes). Relee de la base cada vez que se abre (no usa el snapshot de Kardex ni el
  corte de la tabla). Lista las MISMAS tres fuentes y criterios que `Existencias.computeApartadoPorEmpresa` (pedido Activo, muestra Activa, OC `esSolicitudCompraViva` con `Ref_Pedido` y sin
  `Remision_Origen`), así que **suma lo mismo que la columna APARTADO** (comprobado con la función real). **Si cambias esos criterios, cambia `_apvConstruir`.**
  - Columnas: tipo, empresa del stock, producto, cantidad, referencia (OC = consecutivo de la OC), cliente/responsable (OC: «Para el pedido SIGLA #n» + aprobación/diferida/destino), compromiso, días,
    existencia **actual** de esa empresa (mismos cubos de PARCELAR que `calcularExistencias`, sin corte), apartado total del producto en esa empresa, neto y alertas. «Creado» solo va en el Excel (tooltip de «Días»).
  - **Alertas** (`APV_DIAS_ALERTA = 7`, `APV_UMBRAL_STOCK = 0.8`): ⏳ más de 7 días apartado sin remisionarse (en OC, desde su creación); 🔒 el apartado total de ese producto en esa empresa cubre el 80 % o más de la
    existencia («sin stock libre» si el neto es ≤ 0). El compromiso vencido **no** se resalta (se decidió así; la columna sí se muestra).
  - **Visibilidad**: solo las empresas de `EMPRESAS_EXIST` (más GRANEL si `_granelVisibleKx()`); un usuario de una sola empresa ve solo lo suyo. Filtros: tipo, empresa, «Solo con alertas». Excel `Apartados_vigentes_<fecha>.xlsx`.
  - **Si falla la lectura de cualquiera de las tres fuentes no muestra nada parcial**: mensaje «El listado NO es confiable» y no exporta (un listado de control incompleto engaña).
- **Hallazgos al 2026-11-12** (consultas de solo lectura): 10 apartados de pedido activos (214 ud), 8 de muestra (19 ud) y 2 OC diferidas GREEN → IASO (210 ud, Oxicloruro de cobre); ningún apartado creado antes de
  noviembre sigue activo (las únicas reservas que cruzaron octubre → noviembre fueron 4 de IASO, 39 ud, ya liberadas el 9-nov). Casos a vigilar: GREEN MOLUS-KILL X GALON 4 de 4; Oxicloruro GREEN 210 de 250;
  YODO X 250 ML (RESO #1) apartado con compromiso del 2-nov. Las OC diferidas de un pedido que cruzan de mes mueven el inventario con la **fecha de la remisión del pedido**, no la de la OC.
- **Nota aparte** (no es de apartados): el borrador de inventario físico guarda «Cant. Sistema» al crearse; una remisión con fecha dentro del conteo pero registrada después no lo actualiza.
- Probado con un arnés de navegador sobre el código real de `kardex.js` (Existencias por Empresa completa + el listado) y `existencias.js`, con Supabase simulado y los datos de producción del 12-nov: 51 comprobaciones
  (corte vacío/ayer/hoy/futuro, tabla y Excel con y sin corte, conciliación producto por producto con `computeApartadoPorEmpresa`, alertas, filtros, usuario de una sola empresa, fallas de lectura, escape de HTML,
  1366 px sin scroll horizontal). **No se probó con un usuario real ni con Supabase real.** Sin migración: no toca la base.

## Cambios de mercancía: trámite parcial (`devoluciones.html` → pestaña «Cambios de Mercancía»)

«Gestionar» ya no registra cada lado de una sola vez: cada pasada guarda lo que **realmente** ingresó y/o salió (cantidad por línea) con su propia remisión,
y lo que falta queda pendiente para otra pasada. Una línea puede tener varias remisiones de ingreso y varias de salida.

- **Modelo** (`supabase/migrations/add_tramite_parcial_cambios.sql`, migración remota `add_tramite_parcial_cambios`): cada línea de `CambiosMercancia` trae
  `Movs_Ingreso` / `Movs_Salida` (jsonb `[{rem, cant, fecha, bodega}]`, un elemento por pasada). Ingreso = líneas CAMBIAR; salida = líneas ENTREGAR, o CAMBIAR si el
  cambio no tiene ENTREGAR (mismo producto). **Las filas anteriores** tienen los arreglos vacíos: su `Remision_*` cubre TODA la `Cantidad`, como siempre; no hubo backfill.
  Las columnas `Remision_*`/`Bodega_*`/`Fecha_*` se siguen llenando en las filas con movimientos (remisiones separadas por coma, bodega y fecha de la última pasada)
  solo para búsquedas y exportes: **el stock sale de los arreglos**. `Cierre_Con_Faltante` marca el cierre con cantidades sin tramitar.
- **Estados**: `Parcial` mientras quede algo pendiente en cualquier lado, `Cerrado` al completar ambos. «Cerrar con faltante» (observación ≥ 10 car.; exige algún
  movimiento previo) y «Cerrar sin recibir producto» (solo si no ha entrado nada) cierran dejando lo pendiente sin mover inventario; ninguno se reabre.
- **Un solo lugar escribe**: el RPC `tramitar_cambio(jsonb)` (SECURITY INVOKER → aplican las RLS de la tabla). Atómico y con las filas del cambio bloqueadas; valida que
  las líneas sean exactamente el cambio, que cada cantidad sea entera y ≤ lo pendiente, y calcula el estado. Si falla no escribe nada y `apiPost` libera las
  remisiones generadas (`_genRem`). El candado `trg_cambios_movs_guard` impide arreglos mal formados o por encima de la `Cantidad`. Desde JS: `apiPost({action:'tramitarCambio', …})`
  (shared.js). La acción antigua `gestionarCambio` queda solo por pestañas abiertas con código viejo y se niega a tocar un cambio con movimientos.
- **Lectura única de movimientos**: `camEventosLinea` / `camLadoAplica` / `camResumenGrupo` / `camCantPendiente` (shared.js) devuelven los movimientos de una línea (los del
  arreglo, o —en filas anteriores— uno por toda la `Cantidad`). **Todo lector del inventario debe usarlos**, y su equivalente SQL es `_kx_cam_eventos` / `_cam_cant_hecha`.
  Hoy los usan: `_kx_movs` (SQL; la usan `get_saldos_holding` y `get_movs_holding_otras`), `existencias.js` (`buildKxMovimientos` y `_computeMovimientos_Inv`), `kardex.js`
  (Buenos y Bodega NC), `legalizacion-prorrateo.js`, `reportes.js` (Remisiones), `despachos-devcam.js` (una fila por remisión de salida) y el detalle/PDF de `cambios.js`.
  Si agregas un lector nuevo de `CambiosMercancia`, pide `Movs_Ingreso,Movs_Salida` en las columnas y reutiliza esos helpers. `get_prorrateo_legalizacion_*` ya devuelven los arreglos.
- **Pantalla «Gestionar»** (`cambios.js`): tablas con solicitada / ya tramitada / pendiente / «ahora» por línea (por defecto lo pendiente; «Todo lo pendiente» / «Ninguna»). El motor de
  asignación de inventario (`asignacion-inventario.js`) sigue en la salida de los cambios con líneas ENTREGAR; lo asignado a una línea no puede superar lo que se entrega ahora.
  Con «Ingreso y salida», un lado sin cantidades simplemente no se registra (no genera remisión). Cada remisión sale a contabilidad con SOLO las cantidades de su pasada.
- **Detalle**: una tarjeta por remisión (con su botón PDF) y columnas «Ingresada/Entregada» y «Falta» por línea. **Editar y eliminar** un cambio con movimientos están bloqueados
  (editar borra y recrea las líneas, y se perderían las remisiones).
- Probado contra producción con transacciones revertidas (parcial, exceso, grupo incompleto, cierre con faltante, solo CAMBIAR, dato anterior) y con arneses de navegador
  (paridad SQL↔JS de `_kx_movs`/`buildKxMovimientos`/kardex Buenos y NC/prorrateo/reportes, y el modal con Supabase simulado). El flujo completo con usuarios reales no se probó.

## Cambios de mercancía: datos de entrega (Sucursal, Dirección, Municipio, Departamento)

El formulario «Registrar Cambio de Mercancía» captura los mismos datos de entrega que «Nuevo Pedido» (`pedidos.html`): **Sucursal**, **Dirección**, **Municipio** y **Departamento**.

- **Modelo** (`supabase/migrations/add_direccion_entrega_cambios.sql`, migración remota `add_direccion_entrega_cambios`; aplicar ANTES de publicar el código, porque `agregarCambio`
  ya inserta las columnas): `CambiosMercancia.Sucursal`, `Direccion_Envio`, `Municipio`, `Departamento` (text, default `''`, mismos nombres que en `Pedidos`). Son datos del cambio
  completo, no de cada línea: se repiten en todas las filas, como Cliente/NIT/Teléfono. **Los cambios anteriores quedan vacíos** (sin backfill; el detalle muestra «—») y,
  como un cambio con movimientos no se edita, así se quedan. El trámite parcial (`Movs_*`, `tramitar_cambio`) no usa estas columnas.
- **Obligatoriedad**: Municipio y Departamento obligatorios; Dirección y Sucursal opcionales. Al guardar se normaliza igual que Nuevo Pedido (`normalizarMunicipio` /
  `normalizarDepartamento` de `js/colombia-geo.js`: corrige la grafía y completa el departamento). La **carga histórica** (admin) queda exenta de la obligatoriedad.
  Si se edita un cambio anterior (sin movimientos) hay que completar municipio y departamento para guardar.
- **Lógica de Nuevo Pedido, reutilizada**: Departamento/Municipio usan `setupGeoAutocomplete` (`js/colombia-geo.js`, lista oficial). Las opciones de Sucursal y lo que se rellena al elegir
  el cliente salen de `js/entrega-cliente.js` (`entregaSucursales`, `entregaPorDefecto`, `entregaUltimoPedido`), que es el equivalente de `_populateSucursalDL` y del `onSelect` del
  cliente en `pedidos.js`: ficha del cliente en Clientes + sus pedidos anteriores; con más de una dirección no se rellena nada y se elige la sucursal (que rellena dirección, municipio
  y departamento); con una sola se rellena con la ficha y, donde falte, con el último pedido. **`pedidos.js` conserva su propia copia: si cambias una, cambia la otra** (paridad
  comprobada contra el código real de `pedidos.js` con 4000 casos aleatorios, 0 diferencias). Como `devoluciones.html` no carga pedidos, los pedidos del cliente se piden al elegirlo con
  `apiGet('getPedidosDeCliente', {cliente, columns})` (shared.js; solo ese cliente; respeta `_filterGerenteIaso`); si falla o no hay acceso, quedan solo los datos de Clientes.
  Diferencia menor: al elegir cliente aquí se limpian los cuatro campos antes de rellenar (Nuevo Pedido deja los valores anteriores cuando el cliente tiene varias direcciones).
- **Se ven en**: formulario de alta y de edición (`cam-sucursal`, `cam-direccion`, `cam-municipio`, `cam-departamento`; el desplegable `.ac-dropdown` de geo está en el `<style>` de
  `devoluciones.html`), detalle del cambio, búsqueda de la lista y los PDF: solicitud (OP-PDC-FO11, +2 filas por columna) y las remisiones de ingreso/salida, tanto al exportar como
  las que salen a contabilidad al «Gestionar» (los cuatro sitios usan `_camEntregaPdf` en `cambios.js`).
- Probado con un arnés de navegador (Supabase simulado: relleno por cliente con una y varias direcciones, sucursal, geo, validación, alta, edición, histórico, detalle y PDF) y con la
  migración dentro de una transacción revertida contra producción (columnas, idempotencia, filas anteriores con `''`, inserción, `_kx_movs` idéntico: 4284 filas). El flujo con usuarios
  reales (permisos de lectura de `Pedidos` por rol) no se probó.

## Devoluciones y Cambios: archivos de soporte al registrar

Los formularios «Registrar Devolución» y «Registrar Cambio de Mercancía» (`devoluciones.html`) tienen la zona **opcional** «📎 Archivos de soporte» (`#dev-soporte` / `#cam-soporte`):
se eligen o arrastran varios archivos antes de guardar y **se suben después de que el registro se guardó bien** (no quedan huérfanos si falla el guardado). Un solo componente,
`js/adjuntos-soporte.js` (`aspCrear`, `aspFiltrar`, `aspSubir`, `aspSubirSoporte`; lo carga la página antes de `devoluciones.js`/`cambios.js`).

- **Reglas**: PDF/JPG/PNG/WEBP, hasta 5 MB c/u (`ASP_MAX_BYTES`) y 10 archivos por vez (`ASP_MAX_ARCHIVOS`); sin archivos vacíos ni repetidos. Si el navegador no informa el tipo se usa la extensión.
  Los buckets repiten el tope y los tipos. Si cambias una regla, cámbiala en el bucket también.
- **Dónde quedan**: Cambios → bucket `cambios-adjuntos` (público, ya existía; es la misma carpeta que lista su detalle: `<SIGLA>/<consecutivo>_<cliente>/<marca>_<nombre>`).
  Devoluciones → bucket nuevo **`devoluciones-adjuntos`, privado** (URL firmada de 1 h; `supabase/migrations/create_devoluciones_adjuntos.sql`, migración remota `create_devoluciones_adjuntos`,
  aplicar ANTES de publicar el código; políticas: cualquier usuario autenticado con rol, `get_user_role()` no nulo, igual que las de cambios endurecidas), misma estructura de carpeta (`devAdjuntoFolder`).
- **Sin consecutivo no se adjunta**: la carga histórica con consecutivo manual vacío no guarda si hay archivos (la carpeta se arma con el consecutivo).
- **Si falla alguna subida** el registro ya existe: se avisa en un toast largo (`showToast(msg, color, ms)`, 3.er parámetro nuevo y opcional en `shared.js`) y se agrega desde el detalle.
- **Detalle de la devolución** (nuevo, `devAdjuntosSeccionHtml` / `loadDevAdjuntos` en `devoluciones.js`): lista, ver (imagen/PDF), descargar, eliminar y adjuntar varios; un grupo del listado puede juntar varios
  consecutivos (misma empresa/cliente/vendedor/fecha): se listan las carpetas de todos con la etiqueta «Consec. N» y se elige a cuál adjuntar. Subir exige `AUTH.canEdit()`, eliminar `AUTH.canUploadAdjuntos()`
  (igual que el detalle de Cambios, que no se tocó).
- **En «Editar»** la zona se reemplaza por un aviso (editar un cambio borra y recrea las líneas): los soportes se manejan desde el detalle. «Enviar Solicitud» y las remisiones a contabilidad **no** llevan los adjuntos.
- La carpeta incluye el nombre del cliente (como en pedidos/cambios): si se edita el cliente de una devolución, sus archivos dejan de verse en el detalle (siguen en Storage).
- Probado con un arnés de navegador (Supabase simulado en memoria: validación, alta con subida, falla parcial, detalle, grupo con dos consecutivos, ver/descargar/eliminar, edición, histórica sin consecutivo,
  arrastrar y soltar) y con la migración en una transacción revertida contra producción (bucket, políticas, idempotencia; admin inserta/ve, usuario sin fila en `usuarios` bloqueado, `anon` no ve nada).
  Subida/URL firmada/eliminación contra Storage real con un usuario real no se probaron.

## Solicitudes de Eventos (formato MC-ISO-FO01)

`solicitudes-eventos.html` + `js/solicitudes-eventos.js`: el comercial diligencia el formato de solicitud de eventos (6 secciones).
Mismo patrón que «Solicitudes a Mercadeo» (`solicitudes-mercadeo.*`): aprobación previa aquí, y solo al aprobarse la solicitud se crea en el módulo
**Eventos** de panel-pqrs (estado «Radicada»), donde el Líder de Mercadeo la evalúa (máx. 48 h hábiles).

- **Permisos**: se REUTILIZAN `solicitudes_mercadeo` (enviar) y `solicitudes_mercadeo_aprobar` (aprobar); no hay claves nuevas en `usuario_modulos`.
  Las tarjetas muestran «Solicitudes de Eventos» con ese mismo permiso. En el navbar de todas las páginas, «Solicitudes a Mercadeo» y «Solicitudes de
  Eventos» van agrupadas en el desplegable «📣 Mercadeo» (mismo patrón `.nav-dropdown` que el menú Admin; la página actual marca `has-active` en el
  botón y `active` en su opción). El manejador de `shared.js` cierra el otro desplegable al abrir uno.
- **Tabla** `solicitudes_eventos` (`supabase/add_solicitudes_eventos.sql`, aplicada como migración remota `add_solicitudes_eventos`): SIN políticas,
  solo las Edge Functions (service_role). Numeración visible `SE-<n>`. Todo el formulario normalizado viaja en `datos` (jsonb); columnas sueltas:
  empresa, nombre y fecha del evento, `fecha_radicacion`.
- **Edge Functions** (`supabase/functions/`): `solicitud-evento` (`verify_jwt=true`; acciones `contexto`, `preparar`, `crear`, `reenviar`, `editar`,
  `listar`, `pendientes`, `aprobadas`, `observar`, `aprobar`, `rechazar`, `archivo_url`, `pdf`) y `solicitud-evento-aviso` (`verify_jwt=false`, la llama pqrs
  con `PQRS_BRIDGE_SECRET`; eventos `estado`, `respuesta`, `rechazo`). El puente hacia pqrs es `solicitud-evento-pedidos` (URL por defecto en el código;
  `PQRS_EVENTO_BRIDGE_URL` opcional); mismo secreto `PQRS_BRIDGE_SECRET` que ya usa Solicitudes a Mercadeo.
  **`ventas-evento-resumen`** (`verify_jwt=false`, mismo secreto; archivos `index.ts` + `calculo.js`): SOLO LECTURA. La llama la función `impacto-evento` de pqrs (Eventos > «Impacto en ventas») y le devuelve las
  ventas de `Pedidos` AGREGADAS (sumas, conteos y fechas; nunca nombres de clientes ni líneas) antes/después de un evento, por distribuidor (NIT sin DV), municipio y productos, contra el resto de la empresa.
  No escribe nada ni toca el esquema. Se despliega a mano (`supabase functions deploy ventas-evento-resumen --no-verify-jwt` o desde el dashboard).
- **Empresas adicionales** (`supabase/add_solicitudes_eventos_empresas.sql`, migración remota `add_solicitudes_eventos_empresas`): además de las 5 del
  holding, el campo Empresa ofrece `CHIA_ABAGO` («Chía Abagó»), `TECBIHOL` («Tecbihol») y `OTROS` (exige escribir el nombre, 3–100 car., en
  `datos.empresa_otra`). No son del holding, así que NO dependen de `usuario_empresas`: la función las devuelve en `contexto.empresas_extra` y las
  puede elegir cualquiera que envíe solicitudes. `validarFormulario` las acepta y la BD de pqrs las vuelve a validar (migración 0032 de panel-pqrs).
- **Política de 15 días**: solo advertencia (no bloquea). `fecha_radicacion` = día del envío del solicitante (un reenvío tras un rechazo cuenta como
  radicar de nuevo; editar sin rechazo NO la reinicia). `aprobar` se niega si la fecha del evento ya pasó (409): se rechaza para que se corrija.
- **Formulario por pasos**: 5 pasos (Solicitante · Evento · Objetivos y público · Requerimientos · Presupuesto y envío; las secciones 5 y 6 del formato van
  juntas). «Siguiente» valida solo el paso actual, volver atrás no valida, y la barra de pasos (clicable) muestra ✓ o ! en los ya vistos. El último paso trae un
  resumen antes de enviar; enviar revisa todos los pasos y lleva al primero con error (`evValidarPaso` / `evPrimerError` en `solicitudes-eventos.js`).
- **Lugar del evento** (físico/híbrido): ya no es un texto libre sino `datos.lugar_municipio` + `lugar_departamento` (obligatorios, pareja validada contra
  `COLOMBIA_DEPTOS_MUNIS` de `js/colombia-geo.js`; combos con `setupGeoAutocomplete`), `lugar_distribuidor` + `lugar_distribuidor_nit` (opcionales; combo de
  `apiGet('getClientesUnicos')`, admite texto libre; al elegir un cliente rellena NIT y, si el lugar está vacío, su municipio/departamento) y `lugar_finca`.
  La función arma `datos.lugar` («Municipio, Depto · Distribuidor/cliente: X (NIT n) · Finca: Y», ≤ 300) y ese texto es lo único que lee pqrs
  (`solicitud-evento-pedidos` toma solo `d.lugar`; el formulario de Eventos de pqrs sigue con su campo libre). Las solicitudes anteriores conservan su `lugar`
  en texto libre; al editarlas se pide completar municipio y departamento (se les muestra el texto anterior).
- **Listas con «Otro/a»** (sin cambios en el servidor, `datos` sigue igual): `Departamento / Área` (Comercial, Cartera, Contabilidad, Administrativo, Otros) y
  `Plataforma` (Zoom, Microsoft Teams, Google Meet, YouTube Live, Facebook Live, Otra) y `Segmentación` (Agricultor, Agrónomos, Dueños de almacén, Mostrador,
  Distribuidor, Otros). Al elegir «Otros/Otra» aparece un campo obligatorio y se guarda el texto escrito en lugar de «Otros/Otra»
  (`evAreaValor` / `evPlataformaValor` / `evSegmentacionValor`); al editar, un valor fuera de la lista vuelve a mostrarse como «Otros/Otra» + texto.
  La Segmentación reemplaza a segmento demográfico, segmento profesional y nivel de conocimiento: se guarda en `datos.segmento_profesional` (la columna que lee
  pqrs); las otras dos claves ya no se piden (las solicitudes antiguas las siguen mostrando en el detalle, pero al editarlas se descartan).
- **Alineado con panel-pqrs**: el formulario de Eventos de Mercadeo (`panel/eventos.html` + `js/panel/eventos.js` en panel-pqrs, migración 0035) tiene los mismos
  campos y reglas que este: empresa primero, área / plataforma / segmentación como listas con «Otros/Otra», y el lugar por partes (la única diferencia: allá
  «Distribuidor o cliente» es texto libre porque no tiene la lista de clientes). Si cambias uno de los dos formularios, cambia el otro.
- **Avance del checklist de Mercadeo**: el equipo de Mercadeo gestiona cada evento con un checklist de actividades (panel-pqrs, migración 0036). En las listas y el
  detalle solo se muestra el AVANCE («3 de 5» + barra) en «Mis solicitudes» y en el detalle (`evAvanceMercadeoHtml`), que llega de la función puente en `actividades_total` /
  `actividades_hechas` y que `solicitud-evento` (`mapFila`) pasa tal cual. Las actividades con su responsable salen SOLO en el PDF del evento (siguiente punto); las notas, nunca.
- **Base de datos de asistentes** (fila del «Seguimiento en Mercadeo» del detalle y del PDF del evento): Pedidos NO guarda esta fecha; la lee de pqrs en cada consulta
  (`bd_asistentes_fecha` / `bd_no_aplica`, que `mapFila` y la acción `pdf` pasan tal cual). Desde la migración 0049 de panel-pqrs (2026-12-01) la fecha se llena sola cuando Mercadeo
  registra la planilla de asistencia de un evento Realizado (el día del primer asistente registrado desde el día del evento; Mercadeo la puede corregir o marcar «no aplica»). Por eso
  aquí no cambió código: SE-3 (EV-5) y SE-2 (EV-6) pasaron solas a «Recibida el 30/11/2026». Solo cambió la ayuda de la página («📋 Base de datos de asistentes»), que se lo explica al solicitante.
- **Asistentes registrados** (decisión del usuario, 2026-12-01): la planilla de asistencia que digita Mercadeo (Registro de asistentes de panel-pqrs, migraciones 0042 y 0051) se ve aquí
  COMPLETA, con cédula, teléfono y correo, para quien ve el PDF del evento (solicitante, a nombre de quién y aprobadores; `solicitud-evento` lo comprueba como en `pdf`). Tres lugares: la sección
  «Asistentes registrados» del detalle de la solicitud (`evPintarAsistentesMercadeo`: tabla con scroll y encabezado fijo, aviso de uso de datos personales), su «⬇ Descargar para Excel»
  (`evDescargarAsistentesCsv`: CSV con `;` y BOM, las mismas columnas que la descarga de pqrs, con la protección contra fórmulas) y la sección «Registro de asistentes» del PDF (de `solicitud`, copiada
  de pqrs; `ver` pasa `r.asistentes`). Solo lectura: corregir o agregar es de Mercadeo. Llega en la MISMA respuesta de la acción `pdf` que «Archivos del evento en Mercadeo» (el detalle ya la pedía al
  abrirse): el puente v11 entrega `asistentes` (lista blanca, de a 1000) y `asistentes_error`, y `solicitud-evento` los reenvía. Desplegar primero el puente de pqrs y luego `solicitud-evento`; con el puente
  anterior la sección dice «Mercadeo todavía no ha registrado asistentes». Desplegado el 2026-12-01: puente v11 en pqrs y `solicitud-evento` v12 aquí. Probado con un arnés de navegador con la CSP real de la página y una función simulada (tabla con HTML escapado, CSV con BOM y
  fórmula neutralizada, PDF con la tabla, lista con error, `pdf` caído + Reintentar, lista vacía, función anterior sin el campo). **No probado contra el servidor real.**
- **PDF del evento** (pedido 2026-12-01; botón «📄 PDF» en cada fila de «Mis solicitudes» y de «Aprobadas con Mercadeo», y «📄 Ver PDF» en el detalle): el MISMO PDF del módulo Eventos
  de panel-pqrs, formato MC-ISO-FO01 completo: estado y aprobaciones, secciones 1–5, archivos adjuntos, **checklist de actividades con responsable, fecha límite y quién la marcó** (sin
  las notas internas) y, en Realizada/Cerrada, el **registro fotográfico**. Decisiones del usuario: idéntico al de pqrs (con checklist y fotos); lo ven el solicitante, a nombre de quién
  se hizo y los aprobadores (mismo criterio que abrir los adjuntos); solo cuando la solicitud ya llegó a Mercadeo (`pqrs_evento_id`, que `mapFila` expone como `evento_mercadeo`), en
  cualquier estado allá (también rechazada o cancelada); una «Por aprobar» o rechazada por el gerente no tiene PDF. Sin migración en ninguno de los dos proyectos.
  - **Cadena**: navegador → acción `pdf` de `solicitud-evento` (vuelve a comprobar el permiso y que haya evento; si pqrs aún no tiene la acción responde «Mercadeo todavía no tiene
    habilitado el PDF del evento») → acción `pdf` del puente `solicitud-evento-pedidos` de pqrs, que filtra por `id` **y** `origen_ref` = la solicitud y devuelve la fila del evento con una
    lista blanca (`COLS_PDF`), el checklist sin `notas`, solo `{id, nombre}` de los responsables (mismo criterio que `list_equipo_mercadeo()`), los adjuntos y las fotos con URL firmada de
    lectura de 10 min. Si fallan las fotos, el PDF sale igual y lo dice. Del Registro de asistentes (0042) sale el número (fila «Asistentes registrados» de «Estado y aprobaciones»,
    `evento.asistentes_registrados`, puente v10) y, desde el 2026-12-01, la LISTA COMPLETA (ver «Asistentes registrados» más abajo). **La evidencia de cada actividad (0041) SÍ sale** (decisión del usuario,
    2026-12-01): el puente la pone dentro de cada fila del checklist (`archivos` con URL firmada de 10 min, o `archivos_error`), `solicitud-evento` la reenvía sin cambios (pasa
    `checklist` tal cual) y `ver` arma `vistasActividades` para la sección «Evidencia de las actividades», igual que en pqrs.
  - **`js/eventos-pdf.js` es COPIA de `js/panel/eventos-pdf.js` de panel-pqrs**: los ayudantes de texto, `reducirImagen`, el bloque de vista previa de adjuntos (`PDFJS` … `prepararAdjuntos`), `solicitud`, `avisoPestana` y `nombreArchivo` son copia exacta
    (comprobado: mismos bytes del PDF que pqrs en 6 casos, salvo la fecha interna del archivo). Solo cambian `ver` (recibe `cargar`, que llama a la acción `pdf`) y `cargarFotos` (descarga de
    las URL firmadas con `fetch`); los catálogos los pasa `solicitudes-eventos.js` (`EV_OBJETIVOS`…), no hay otra copia. **Si cambias el PDF en pqrs, copia el cambio aquí** y, si usa otra
    columna de `mercadeo_eventos`, agrégala a `COLS_PDF` del puente. Abre en pestaña nueva (dentro del clic; si el navegador la bloquea, se descarga) con jsPDF 2.5.2 + autotable 3.8.4.
  - **CSP**: `solicitudes-eventos.html` agrega `blob:` a `img-src` (las fotos se leen con `<img src="blob:…">` en `reducirImagen`; sin eso las 3 fotos de la prueba salían «No se pudo
    cargar»). `connect-src` ya tenía el dominio de pqrs (descarga de las fotos). El PDF abierto en la pestaña hereda la CSP (`object-src 'none'`) y aun así Chrome 158 lo muestra
    (probado con un clic real en Chrome sin interfaz).
  - Probado: la copia contra la de pqrs con los mismos datos (6 casos: realizada con 3 fotos, radicada OTROS virtual, cerrada con 7 fotos, cancelada con lugar anterior, rechazada
    TECBIHOL, fotos caídas → PDF idénticos); la página real con la función simulada y la CSP real (botones por estado y origen, detalle, fotos sin URL o 404, error del servidor con
    la pestaña cerrada y aviso, doble clic, HTML en el nombre); la acción `pdf` del puente en Node con Supabase simulado (24 casos: filtro por solicitud, lista blanca, sin notas,
    responsables sin lector ni otros módulos, nombre vacío → correo, URL firmadas, fallas de fotos/firma/usuarios); y la consulta de `COLS_PDF` contra la base real de pqrs.
    **No se probó** con las funciones desplegadas ni con usuarios reales (ni las fotos reales de Storage).
  - **Vista previa de los adjuntos** (dic-2026, copiada de pqrs): bajo la lista de «Archivos adjuntos», un facsímil de cada uno, tres por fila: la imagen, o la PRIMERA página del
    PDF (pdf.js 3.11.174 de cdn.jsdelivr.net, cargado solo si hay un PDF; scripts normales y el worker cargado como script, así pdf.js no crea Web Worker; `isEvalSupported: false`,
    que cierra CVE-2024-4367; `intent: 'print'` porque con la pestaña del PDF delante esta queda en segundo plano y el modo normal, con requestAnimationFrame, se colgaba). Excel,
    Word y demás salen como ficha con el tipo. El puente entrega cada adjunto con `tipo_mime` y URL firmada de 10 min; `ver` los descarga con `fetch`. **Los usuarios de Pedidos ven
    ahora la primera página de cada adjunto del evento, también los que subió Mercadeo.** Probado con la CSP real de `solicitudes-eventos.html` (sin violaciones; PDF con fuentes
    estándar, PDF real, PNG, XLSX, sin URL, 404). No probado con la función desplegada.
- **Archivos del evento en Mercadeo (descarga)** (dic-2026, pedido del usuario; sin migración ni cambios en funciones): en el detalle de una solicitud que ya llegó a Mercadeo
  (`evento_mercadeo`), debajo de «Archivos enviados», la sección «Archivos del evento en Mercadeo» lista con «⬇ Descargar»: los adjuntos que subió Mercadeo en su panel, la evidencia de
  cada actividad del checklist (agrupada por actividad) y las fotografías del evento. Los datos salen de la acción `pdf` (mismo permiso que el PDF: solicitante, a nombre de quién o
  aprobador) y cada archivo trae URL firmada de 10 min; los que envió el solicitante no se repiten (se reconocen por nombre y tamaño contra `s.archivos`). La descarga hace `fetch` de la
  URL (connect-src ya permite el dominio de pqrs), crea un `blob:` y lo guarda con el nombre original con un `<a download>`: no abre pestañas y los errores salen en un aviso (archivo sin
  URL, 404). La lista se reutiliza 8 min (`EV_ARCH_VIGENCIA_MS`) al reabrir el detalle; pasado ese tiempo, «Descargar» vuelve a pedirla antes de bajar (busca el mismo archivo por
  grupo y nombre). Si la acción falla, la sección lo dice con «Reintentar». Código: `evGruposArchivosMercadeo`, `evPintarArchivosMercadeo`, `evCargarArchivosMercadeo`,
  `evDescargarArchivoMercadeo` (`solicitudes-eventos.js`), atributos `data-ev-arch` / `data-ev-arch-reintentar`. Probado con la página real, la CSP real y una función simulada
  (agrupación, sin duplicar lo del solicitante, descarga con nombre y tipo, sin URL, 404, URL vencida → recarga, caché al reabrir, falla + Reintentar, clic real sin errores).
  **No probado con usuarios reales** ni con los archivos reales de Storage.
- **Logística y presencialidad**: las opciones (`registros`, `coordinacion_logistica`, `plataforma_virtual`, `presencia_mercadeo` = «Se solicita presencia de Mercadeo»)
  viven en TRES sitios que hay que mantener iguales: `EV_LOGISTICA` (solicitudes-eventos.js), `LOGISTICA` en la función `solicitud-evento` y, en panel-pqrs,
  `LOGISTICA` de `solicitud-evento-pedidos` + el CHECK `mercadeo_eventos_logistica_check` y el brief (migración 0034) + la lista `CAT.LOGISTICA` de `js/panel/eventos-pdf.js` (única copia en panel-pqrs; la usan Eventos, el PDF y el Tablero).
  Una opción nueva exige aplicar primero la migración de pqrs; si no, el CHECK rechaza el evento al aprobarse.
- **Qué se puede editar**: mientras Mercadeo no haya aprobado el evento (`radicada`/`en_revision`). Una solicitud aprobada aquí pero sin aprobar en
  Mercadeo se «retira» (el evento pasa a `cancelada` en pqrs) y vuelve a aprobación; ya aprobada por Mercadeo, se le deja una **observación**.
- **Avisos**: campanita con módulo `solicitudes_mercadeo` y referencia `SE-<n>`; `js/notificaciones.js` enruta las `SE-` a `solicitudes-eventos.html`.
- Probado con un arnés de navegador (Edge Function simulada en memoria); las funciones se desplegaron y rechazan llamadas sin credenciales. El flujo
  completo contra producción requiere una sesión real de un usuario con el permiso.

## Muestras: «Cliente» y «NIT» opcionales (`muestras.html` → «Nueva Solicitud de Muestras»)

Pedido 2026-11-20. Dos campos **opcionales** en el formulario de alta y de edición, entre Responsable y Departamento (`mu-cliente`, `mu-nit`). Hasta ahora la remisión PDF de muestras imprimía el
**Solicitante** (casi siempre una persona interna: «Mercadeo», «Paula Martinez»…) en la fila «Cliente» y dejaba el NIT en blanco; el campo nuevo es el cliente real.

- **Modelo** (`supabase/migrations/add_cliente_nit_muestras.sql` + `_rollback.sql`; migración remota `add_cliente_nit_muestras` **aplicada el 2026-11-20** y verificada: 2 columnas, 331 filas con `''`; va ANTES de publicar el código, porque `agregarMuestra` ya inserta las dos columnas): `SolicitudMuestras."Cliente"` y `"NIT"`
  (text NOT NULL default `''`, mismos nombres que Pedidos / Devoluciones / CambiosMercancia). Son datos de la solicitud completa: se repiten en todas las líneas del consecutivo, como Responsable o Municipio.
  Las solicitudes anteriores quedan con `''` (sin backfill; el detalle muestra «—»).
- **Escritura** (`shared.js`): `agregarMuestra` guarda ambos (recortados) en cada línea; `editarMuestra` solo los toca si el body trae `Cliente`/`NIT` (el modal de edición sí los manda; `saveEntregas`, que
  edita línea por línea, **no** los manda y no los pisa). Al agregar líneas a una solicitud ya existente (`saveEntregas`, `saveLineasNuevasMuestra`) se copian de la cabecera.
- **Campo Cliente** (`setupMuClienteAC`, `loadClientesMu`, `muestras.js`): buscador sobre `apiGet('getClientesUnicos')` (la misma lista de Cambios de Mercancía; sugiere por nombre o NIT, sin repetidos) con el
  `muInitAC` de los productos; al elegir uno rellena el NIT. Se puede escribir un nombre que no esté en la lista (prospecto) y el NIT a mano. **No** rellena municipio/departamento (en una muestra son el lugar de
  aplicación). Si la lista no carga, quedan como texto libre y se reintenta al abrir de nuevo. No se valida el formato del NIT.
- **Orden de producción** (`Tipo_Solicitud = 'Produccion'`): no hay cliente; `onMuTipoChange` oculta los dos campos y `_muClienteNitForm` guarda `''` aunque tuvieran texto.
- **PDF** (`_muClientePdf`): la **remisión** (al guardar, al despachar en «Guardar entregas» y desde el detalle) imprime `Cliente` y `NIT` si se escribieron; **sin Cliente sigue saliendo el Solicitante, como antes**
  (y el NIT que haya). La hoja «Solicitud de muestras» (`_dataMuestraSolicitud`, también la que va en el paquete a contabilidad) agrega las filas Cliente y NIT **solo si tienen valor**, al inicio de la columna
  izquierda; sin ellos queda igual que siempre. **No se tocó** el PDF de la remisión de ingreso de una devolución de muestra (`_muDevPdfData`) ni el registro de la devolución (`Cliente: 'Muestra #n'`).
- **Se ve en**: formulario (alta y edición), detalle de la solicitud (no en órdenes de producción), búsqueda de la lista (`f-txt`), pestaña «Detalle» (columna Cliente, ordenable) y su Excel (Cliente y NIT).
  No se agregaron a la tabla principal ni al panel/Excel de Despachos.
- Como una edición solo actualiza la línea que se edita (igual que Responsable, Municipio…), el Cliente/NIT que se muestra es el de la primera línea del consecutivo.
- Probado: la migración dentro de una transacción revertida contra producción (idempotencia, 331 filas anteriores con `''`, tipos y nulabilidad, insert con y sin los campos, update, rollback; producción
  quedó sin las columnas) y un arnés de navegador sobre el `muestras.js`/`shared.js` reales con el HTML real del modal y Supabase simulado (39 comprobaciones: campos, buscador y NIT automático, texto libre,
  alta con PDF a contabilidad, sin Cliente igual que antes, orden de producción, edición, fila anterior, PDF de remisión y solicitud con/sin Cliente, `agregarMuestra`/`editarMuestra`). **No se probó con un usuario
  real ni contra el Supabase real** (permisos de lectura de `ClientesUnicos` por rol).

## Solicitudes a Mercadeo: envío directo de las no comerciales

`solicitudes-mercadeo.html` + `js/solicitudes-mercadeo.js` + Edge Function `solicitud-mercadeo`. Una solicitud **no comercial** se salta la aprobación del gerente
comercial: se crea de una vez en el Tablero de Mercadeo (panel-pqrs, «Recibido») y allí Mercadeo la acepta o la rechaza, como a cualquier otra.

- **Regla** (`esComercial` en la función; `smEsDirecta` en el JS solo AVISA, la que decide es la función): es comercial —y sigue la aprobación de siempre— si quien envía
  tiene rol `admin`/`editor`/`comercial`/`gerente_iaso` (`ROLES_COMERCIALES`), **o** la persona «a nombre de» tiene uno de esos roles, **o** el área elegida es «Comercial»
  (compara sin tildes ni mayúsculas, también si se escribió en «Otros»). Todo lo demás (contabilidad, cartera, producción… con cualquier otra área o sin área) va directo.
  Quien ya puede aprobar (`solicitudes_mercadeo_aprobar`) conserva su autoaprobación de siempre. La función manda `roles_comerciales` / `area_comercial` en `contexto`.
- **Datos** (`supabase/add_solicitudes_mercadeo_directa.sql`, migración remota `add_solicitudes_mercadeo_directa`, aplicar ANTES de desplegar la función): columna
  `directa_mercadeo boolean`. La fila queda `Aprobada` con `aprobada_por = NULL`, `aprobada_por_nombre = 'Envío directo (sin aprobación comercial)'` (es el texto que ve
  el Tablero como «aprobada por») e historial `envio_directo`. Editar o reenviar apaga la bandera y vuelve a evaluar la ruta (un cambio de área puede mandarla a aprobación).
- **Pantalla**: el campo «Estado» del formulario cambia a «Directo a Mercadeo» (azul) al elegir área/solicitante; en la lista y el detalle la etapa «Gerente comercial»
  muestra «No aplica». Si el envío directo falla (Mercadeo no responde) la solicitud queda «Por aprobar» y se avisa a los aprobadores, como en la autoaprobación.
- Las solicitudes anteriores no se tocaron: una «Por aprobar» de un usuario no comercial sigue en la bandeja hasta que alguien la apruebe o su dueño la edite (entonces va directo).

## Solicitudes a Mercadeo y de Eventos: «Productos relacionados»

Campo **opcional** en `solicitudes-mercadeo.html` (después de la descripción) y en `solicitudes-eventos.html` (paso 3 «Objetivos y público», después de los objetivos). Es un
solo componente, `js/productos-solicitud.js` (`psCrear`, lo cargan las dos páginas antes de su JS): buscador con chips, varios productos por solicitud.

- **Nombre sin presentación**: las sugerencias salen de `maestro_productos` (`apiGet('getMaestroProductos')`; la leen todos los roles con sesión) cortando cada nombre en la primera « X »
  sin importar mayúsculas (`psNombreBase`): «CALIMAN X LITRO» y «CALIMAN X GALON» dan «CALIMAN». Hoy 555 filas dan 210 nombres únicos. Los 30 que no traen « X » («ACIDO CITRICO»,
  «HIDROPLANTS INICIO NPK11-45-11+0»…) se ofrecen completos, y si un producto está escrito de dos maneras en el maestro («ACTIV K 50 LITRO» y «ACTIV K 50 X …») salen dos opciones:
  se corrige en el maestro, no aquí. La búsqueda ignora tildes y mayúsculas y pide todas las palabras escritas.
- **Fuera del listado**: lo escrito que no coincide con un producto del listado se ofrece como «➕ Agregar «…»» (Enter o el botón «Agregar»), queda como chip punteado ámbar y se guarda
  tal cual **en la solicitud**; NO se agrega a `maestro_productos`. Un texto escrito y sin agregar impide enviar (aviso con el texto) para que no se pierda en silencio.
- **Reglas** (las mismas en `productos-solicitud.js`, en `solicitud-mercadeo` y `solicitud-evento` —`productosValidos`—, en `solicitud-mercadeo-pedidos` y `solicitud-evento-pedidos`
  de panel-pqrs y en el CHECK de pqrs): hasta 20 productos, de 2 a 100 caracteres, una sola línea, sin repetir (sin tildes ni mayúsculas; el servidor descarta el repetido sin error).
  El servidor no consulta el maestro: acepta cualquier texto dentro de esos límites. Si cambias una regla, cámbiala en todos.
- **Modelo**: Solicitudes a Mercadeo → columna `solicitudes_mercadeo.productos text[]` (`supabase/add_solicitudes_mercadeo_productos.sql`, migración remota
  `add_solicitudes_mercadeo_productos`; aplicar ANTES de desplegar la función, que ya la escribe). Solicitudes de Eventos → dentro de `datos.productos` (jsonb): sin migración.
  Las solicitudes anteriores quedan sin productos (el detalle muestra «—»); editarlas permite agregarlos.
- **Hacia Mercadeo (panel-pqrs)**: en el Tablero, la tarea trae una línea «Productos relacionados: A, B» al inicio del brief (junto a Empresa y Departamento / Área; no hay columna
  propia). En Eventos, columna `mercadeo_eventos.productos` (migración 0038 de panel-pqrs): el trigger de aprobación la incluye en el brief de la tarea, el PDF del evento la muestra, la
  bitácora anota sus cambios y la búsqueda de la lista la encuentra. El formulario de Eventos de pqrs también tiene el campo (alineado con este), pero allá es texto libre: no hay maestro.
- **Se ve en**: formulario (alta y edición), resumen del último paso de Eventos y detalle de la solicitud (bandeja del solicitante y de los aprobadores).
- **Orden de despliegue**: migración 0038 de pqrs → funciones de pqrs (`solicitud-mercadeo-pedidos`, `solicitud-evento-pedidos`) → migración `add_solicitudes_mercadeo_productos` →
  funciones de pedidos (`solicitud-mercadeo`, `solicitud-evento`) → frontends de los dos repos. Una función vieja de pqrs ignora el campo `productos` sin fallar, pero la nueva lo inserta.
- Probado con arneses de navegador sobre las páginas reales con la Edge Function simulada (catálogo con casos reales del maestro, búsqueda, texto libre, repetidos, tope, texto
  pendiente, alta, detalle, edición, escritorio y móvil) y con las dos migraciones en transacciones revertidas contra producción (columnas, CHECK, filas anteriores vacías,
  brief y bitácora de Eventos, idempotencia). El flujo completo con usuarios reales no se probó.

## Pedidos: el stock que trae una OC de traslado queda apartado para SU pedido

> **Actualización 2026-11-11:** las OC de traslado de un pedido ahora son «diferidas» (ver la sección «OC de traslado diferidas»): ya no se legalizan a mano ni mueven inventario al legalizarse, y el trigger
> `reservar_stock_oc_traslado` **se salta** las diferidas. Lo de abajo describe el modelo anterior, que sigue valiendo solo para las OC que **no** son diferidas (las ya legalizadas antes del cambio).

Cuando un pedido pide stock a otra empresa se crea una OC `Tipo='Traslado'` ligada a la línea (`OrdenesCompra.pedido_id`, `Ref_Pedido`). Mientras está abierta, esas unidades cuentan
como apartadas contra la empresa ORIGEN. **Al legalizarse la OC esa reserva desaparecía** y las unidades entraban a la empresa destino como existencia común: cualquier otro pedido
podía tomarlas en «+ Añadir» (`EntregasPedido.orden_compra_id` estaba vacío en las 1.046 filas, así que tampoco quedaba rastro de qué OC respaldaba cada despacho).

- **Migración** (`supabase/migrations/reservar_stock_oc_traslado.sql`, migración remota `reservar_stock_oc_traslado`; aplicar ANTES de publicar el código): trigger
  `trg_oc_traslado_reserva_pedido` (AFTER UPDATE en `OrdenesCompra`) → `fn_oc_traslado_reserva_pedido` → `reservar_stock_oc_traslado(oc_id)`. Cuando una OC de traslado con `pedido_id`
  recibe su `Remision` de destino (se legaliza) crea o amplía el apartado Activo de ESA línea en `Empresa_Destino` (`apartados_pedido.orden_compra_id` = la OC y nota
  «Reservado por OC <consecutivo> (n ud)»; varias OC de la misma línea se acumulan en una sola fila y en la nota). Solo corre al pasar `Remision` de vacío a lleno, así que retocar una OC ya legalizada no reserva otra vez.
  La base ya exige que la OC esté **Aprobada** para legalizarse (`oc_legalizacion_requiere_aprobacion`), por eso la reserva solo nace de OC aprobadas.
- **Reglas**: se aparta `MIN(Cantidad de la OC, hueco)` con `hueco = Cantidad − Cant_Entregada − apartados activos de la línea` (si la OC trajo de más, o la línea ya se surtió de otro stock,
  el sobrante queda libre). No aparta si la OC o la línea están anuladas, si la OC no trae `pedido_id` o si `Empresa_Destino` no es la empresa del pedido. **Nunca bloquea la legalización**:
  cualquier fallo (p. ej. pedido «Pendiente de aprobación», que `trg_apartado_no_pendiente_aprobacion` rechaza) queda como WARNING y las unidades quedan libres. Un `pg_advisory_xact_lock`
  por pedido evita que dos OC de la misma línea legalizadas a la vez se pasen del hueco. Las funciones no son llamables por clientes (REVOKE a `public/anon/authenticated`).
- **Después de la reserva todo lo demás ya existía**: anular el pedido o cerrarlo libera el apartado (`fn_apartados_cascade_pedido`), bajar la cantidad exige «Descomprometer» primero, el panel
  «Stock ya apartado para este pedido» ofrece «Emitir entrega» / «Liberar», y `consumir_apartados_pedido` lo descuenta al despachar.
- **Regularización incluida en la migración**: OC ya legalizadas de líneas que siguen abiertas y a las que la OC trajo más unidades de las despachadas desde esa empresa. Hoy eran 2 filas:
  IASO #30, NUTRICEL K50 X LITRO (pedido_id 2925 → 12 ud, 2926 → 1 ud). El resto de OC legalizadas no se toca. Volver a correr la migración no reserva dos veces (el tope es el hueco).
- **Pantalla** (`pedidos.js`): el panel muestra la etiqueta «de OC <consecutivo>»; «Emitir entrega» deja el chip con `orden_compra_id` y `EntregasPedido.orden_compra_id` se guarda **solo en las
  entregas emitidas desde la reserva** (una entrega tomada del stock libre queda en null aunque al guardar `consumirApartados` descuente primero el apartado propio de la línea en esa empresa, como siempre).
  Al abrir un pedido los mapas de apartados se rearman con el snapshot de existencias recién leído (`_reconstruirApartadosDesdeSnapshot`; antes se leían al cargar la página y una OC
  legalizada después no aparecía). `loadSnapshot` ahora devuelve `apartadosOk` (false si falló la lectura de apartados) y los apartados traen `orden_compra_id,notas`.
- **Revalidación al guardar** (`_validarEntregasContraStockFresco`, solo si hay entregas directas): vuelve a leer existencias y apartados, descuenta de cada entrega el apartado propio de la línea
  y exige que lo que exceda quepa en el stock LIBRE (existencia − apartados de todos). Si no cabe, no se gasta la remisión, se refresca el modal y el aviso nombra qué pedidos tienen apartado
  ese producto. Si no se pudo releer, no frena (como antes). Si `consumir_apartados_pedido` falla al guardar, ahora se avisa (antes se ignoraba y el apartado quedaba restando dos veces).
- **Unidades en una OC sin legalizar no se despachan** (caso IASO #26, BODEGA ESPINAL, PEGASSO PH X LITRO 60 ud con la OC T-20261029-100802-PARCELAR de 60): mientras la OC siga viva
  (`esSolicitudCompraViva`: traslado, sin Remisión de destino, ni anulada ni cerrada; también «Por aprobar») sus unidades salen del tope del selector. `ocEnCaminoPorLinea[Pedidos.id]`
  (`_buildOCEnCaminoMap`, se arma al cargar y se relee con `_refrescarOCEnCamino` al abrir el pedido) y `_pendienteLibre(i) = pedida − entregada − asignado − unidades en OC` gobiernan
  `_maxAsignable`, `validateAsignCant` y `renderAsignacionCell`: con 60 de 60 en OC el modal no ofrece selector ni cantidad, muestra «🛒 60 ud … en una orden de compra sin legalizar: <OC> (aprobada,
  falta legalizar)» y deja solo «Emitir entrega» de lo ya apartado; con una OC parcial (40 de 60) quedan 20 por asignar con normalidad. **Lo no cubierto por una OC sigue pudiendo salir del stock
  libre** (decisión del usuario); al legalizarse la OC, sus unidades pasan a ser el apartado de la línea. El tope vale también para las solicitudes de compra nuevas (no se vuelve a pedir lo ya pedido).
  Al guardar, `_validarEntregasContraStockFresco(entregas, solicitudes)` relee las OC (`_leerOCEnCamino`) y lo entregado (`_leerEntregadas`) y frena si lo asignado pasa de
  `Cantidad − entregada − unidades en OC`. Las OC históricas sin `pedido_id` no se pueden atar a una línea y no restringen; si no se pueden releer las OC, no se frena por este motivo.
- **«Para qué pedidos está apartado»** (selector de empresa del modal): bajo el selector, un desplegable «🔒 Apartado (PARCELAR 30) — ver para qué pedidos» lista, por empresa de stock, quién tiene
  reservado el producto: apartados de pedidos (con «de OC …» si vienen de una OC), apartados de muestras y solicitudes de compra a esa empresa (OC viva, con su estado «aprobada, falta legalizar» /
  «por aprobar»), marcando «este pedido» en la propia. Sale de `Existencias.getApartadoDetalle(snapshot, producto, {soloGranel})` (`existencias.js`), que usa las MISMAS dos fuentes y criterios que
  `computeApartadoPorEmpresa`, así que lo que suma por empresa es exactamente el «(n apartado)» de cada opción. Respeta las empresas visibles del usuario. `SNAPSHOT_COLS.ordenes` ahora pide
  `id,Consecutivo,pedido_id,Estado_Aprobacion` (para mostrar la OC y el cliente de la solicitud). Al elegir una empresa con apartado el desplegable se abre y resalta su grupo (`onAsignEmpresaChange`).
  Se complementa con el panel «Quién tiene este producto apartado» (`_competenciaApartadoHtml`), que solo sale cuando el neto no alcanza y trae los botones «Liberar».
- **«Liberar» una OC desde el modal** (`liberarOC`, `pedidos.js`): una OC de traslado viva retiene stock en la empresa origen pero NO es un apartado (`apartados_pedido`), así que «Liberar» y
  «Descomprometer» por línea no la tocaban y la única salida era Órdenes (el ✕ de la línea borra la línea del pedido, no libera nada). Cada solicitud de compra trae ahora un botón «Liberar»
  (solo `AUTH.canDescomprometer()`: admin/editor) en el panel «🛒 solicitudes de compra pendientes», en el aviso 🛒 de la línea («Liberar N ud», uno por OC) y en las filas «solicitud de compra
  OC …» del desplegable «Apartado …» (`getApartadoDetalle` trae `oc_id`). Relee la OC, exige que siga viva (`esSolicitudCompraViva` y sin Remisión de origen) y la ANULA (`Estado='Anulada'`, lo mismo que
  hace la cascada de `fn_apartados_cascade_pedido` y el «Descomprometer» del pedido completo); la línea del pedido no se toca y esas unidades quedan por asignar. UPDATE directo bajo RLS
  (`OrdenesCompra_update` admite admin/editor/contabilidad/gerente_iaso/remisionador con acceso a la empresa), sin migración; `trg_oc_traslado_no_excede` solo vigila filas en Estado 'Abierta'. Una OC de
  OTRO pedido pide además un motivo, que queda en `Observaciones` («Anulada desde Pedidos (IASO #26) por <usuario>: <motivo>»). Si la OC cambió desde la lectura (`.eq('Estado', leído)`) no la pisa.
  Después recarga y reabre el pedido (se pierden las asignaciones sin guardar; el confirm lo avisa). Los apartados de pedido/muestra del desplegable no llevan botón: se liberan con el panel
  «Quién tiene este producto apartado» o con «Descomprometer». Probado con un arnés de navegador sobre el código real (38 comprobaciones: render, permisos, OC propia y ajena, OC ya legalizada /
  cerrada / anulada, 0 filas, error, confirm cancelado); no se probó con un usuario real contra producción.
- **Alcance elegido: control solo en pantalla.** No hay candado en la base de datos: una entrega registrada por otra vía todavía podría usar unidades reservadas para otro pedido. Tampoco
  se cubren las OC de muestras (`muestra_id`) ni las OC de IASO a PARCELAR (`oc-como-pedido.js`, solo consulta).
- Probado con la migración dentro de una transacción revertida contra producción (regularización: 2 filas, idempotencia, legalizar una OC, tope al hueco, suma sobre un apartado existente, pedido pendiente
  de aprobación sin bloquear la OC, retoque de una OC ya legalizada, anulación del pedido) y con un arnés de navegador sobre el código real de `pedidos.js`/`existencias.js` (30 comprobaciones: panel, chip,
  `EntregasPedido`, revalidación y `apartadosOk`). El flujo completo con usuarios reales (legalizar en Órdenes y despachar después) no se probó.

## OC de traslado «diferidas»: el inventario solo se mueve al remisionar el pedido

Antes, legalizar una OC de traslado de un pedido (Órdenes → Cerrada, que genera RE destino / RS origen) movía la existencia en el acto (Salida en origen, Entrada en destino) aunque el pedido no se
hubiera remisionado; aprobarla nunca movió nada. Ahora las OC `Tipo='Traslado'` con `pedido_id` son **diferidas** (`OrdenesCompra."Traslado_Diferido" = true`): aprobarlas **no mueve nada** y **no se
legalizan a mano**; mientras tanto siguen **apartando** stock en el origen (siguen «vivas» para `esSolicitudCompraViva` / `computeApartadoPorEmpresa`, que NO cambiaron). El inventario real se mueve
cuando el pedido se remisiona: la OC se legaliza sola (RE/RS) **en proporción a lo remisionado** y con la **fecha de esa remisión** (antes el Kardex usaba la fecha de creación de la OC).
Efecto neto de una pasada: origen −N, destino +N−N = 0. Decisiones del usuario (2026-11-11): existencia intacta pero apartada; RE/RS al remisionar el pedido; movimiento proporcional; aplica a OC nuevas y a
las aprobadas sin legalizar (las ya legalizadas no se tocaron; al activar eran 2 filas: ids 667 y 668, GREEN → IASO, 150 y 60 ud).

- **Modelo: se divide la fila** (`supabase/migrations/oc_traslado_diferido.sql`, `tramitar_traslado_oc.sql`, `oc_traslado_diferido_activar.sql`, cada una con su `_rollback.sql`). Una pasada que cubre toda la fila
  la actualiza en sitio (`Fecha` = día de la remisión, `Remision`, `Remision_Origen`, `Estado='Cerrada'`); una pasada parcial baja la `Cantidad` del remanente (que sigue Abierta y apartando) e **inserta una pieza
  Cerrada** con las remisiones, mismo `Consecutivo`/`Ref_Pedido`/`pedido_id`/aprobación y `Traslado_Padre_Id` = la fila de la que salió (60 = 20 + 40). Así cada pieza es una fila de OC legalizada normal y **Kardex,
  Existencias, `_kx_movs`, reportes, facturación por remisión y el paquete PDF no cambian** (se descartó un jsonb tipo `Movs_*` de Cambios: habría que tocar todos los lectores). Un mismo `Consecutivo` puede
  tener entonces piezas Cerradas con pares RE/RS distintos y un remanente Abierto. La `Cantidad` original ya no está en una sola fila.
- **Un solo lugar escribe**: RPC `tramitar_traslado_oc(jsonb)` (SECURITY DEFINER, **no ejecutable por clientes**; sola movería inventario sin remisión del pedido) llamada por **`guardar_pedido_con_traslados(p_header,
  p_lineas, p_delete_ids, p_tramite)`** (DEFINER, la usa el navegador vía `apiPost({action:'editarPedido', tramites:{fecha, remision_pedido, lineas:[{pedido_id,cantidad}]}})`, shared.js). El envoltorio tramita y luego
  llama a `editar_pedido_completo`, **todo en una transacción** (si algo falla se revierten también los consecutivos RE/RS, que se generan en SQL con `_remision_siguiente` —copia de `generar_remision` sin el guard
  `user_has_company(origen)`, porque un editor de una sola empresa no podría remisionar con una OC de otra—), y comprueba que `Cant_Entregada` subió al menos lo tramitado. Devuelve el resultado de
  `editar_pedido_completo` más `tramite: {pares, piezas, por_linea}`. La RPC reparte la cantidad entre las OC diferidas **Aprobadas**, Abiertas y sin remisiones de cada línea (FIFO por id), con
  `pg_advisory_xact_lock` por línea y `FOR UPDATE ORDER BY id`; valida rol (admin/editor/contabilidad/gerente_iaso/remisionador), `user_has_company(empresa del pedido)`, pedido no Anulado/Cerrado/Pendiente de
  aprobación/GRANEL, cantidades **enteras** y ≤ lo pendiente de la línea y ≤ lo entregable por las OC. Un par RE/RS por pasada y por `(Consecutivo, origen, destino)`.
- **Candados** (`trg_oc_diferida_guard`, INVOKER a propósito para ver `current_user`): una diferida pendiente no admite `Remision`/`Remision_Origen`/`Estado='Cerrada'` fuera de la RPC (`app.oc_tramite='on'`, que ningún
  cliente PostgREST puede fijar); una pieza ya tramitada es inmutable (cantidad, producto, empresas, estado, remisiones; ni DELETE) salvo para un admin o SQL directo; una diferida **Rechazada pasa sola a
  `Anulada`** (si no seguiría «viva» apartando). `trg_oc_diferida_alta` (BEFORE INSERT, parte 3) marca `Traslado_Diferido = (Tipo='Traslado' AND pedido_id IS NOT NULL)` en toda fila nueva (el cliente no decide).
  **Salida de emergencia**: un admin o el SQL directo pueden poner `Traslado_Diferido=false` a una diferida pendiente y entonces se legaliza a mano como una OC común.
- **Ajustes a lo anterior** (reescritos sobre el cuerpo VIGENTE en producción): `reservar_stock_oc_traslado` / `fn_oc_traslado_reserva_pedido` se saltan las diferidas (no hay stock que apartar en el destino);
  `fn_apartados_cascade_pedido` anula las diferidas pendientes también al **cerrar** el pedido y al **borrar** la línea (antes solo al anular: quedarían apartando para siempre) y bajar la `Cantidad` de la línea
  cuenta lo pendiente en diferidas; `fn_oc_avisar_contabilidad` se calla mientras corre la RPC (esta avisa por su cuenta: `_oc_avisar_tramite`, «📦 OC legalizada … · <RE>», uno por pasada y por contabilidad de
  origen y destino; el trigger habría dado un «aprobada» espurio en el INSERT de la pieza y deduplicado la 2.ª pasada por título).
- **Pedidos** (`pedidos.js`): `ocEnCaminoPorLinea[id]` ahora trae `{cant, entregable, bloqueada}`: **entregable** = OC diferidas ya Aprobadas, **bloqueada** = el resto (por aprobar / no diferidas). En el modal, el aviso
  de la línea ofrece **«🚚 Entregar N ud con OC»** (`entregarConOC`): un chip `_fromOC` a nombre de la empresa del pedido que **no consume stock ni apartados del destino** (se excluye de `_asignadoEnSesion`,
  `_faltasStockLibre`, `apartarSinRemisionar` y del agregado de `consumirApartados`). `_pendienteLibre` = restante − bloqueada − (entregable aún sin chip). `_validarEntregasContraStockFresco` valida los `_fromOC` contra lo
  entregable releído (no contra existencias). `guardarTodo` manda `tramites` en `editarPedido`; justo después de que el guardado salga bien consolida `dl._entregas` y limpia los chips de la misma empresa (un reintento no
  debe entregar ni tramitar dos veces) y, si algo falla después, el toast avisa que el pedido **YA quedó remisionado**. `persistirEntregasYTraslados` deja **una fila de `EntregasPedido` por pieza** con `orden_compra_id` = la OC.
  El paquete PDF no necesitó cambios (la RPC ya hizo commit antes de leer las OC; `oc_fecha_legalizacion` cuenta también los INSERT).
- **Órdenes** (`ordenes.js`): insignias «🚚 En espera de remisión del pedido» / «🚚 Tramitada con el pedido»; el editor bloquea `Cerrada`, las remisiones y la casilla Auto en una diferida pendiente, y bloquea cantidad/
  producto/empresas/estado en una pieza tramitada (salvo admin) (`_applyDiferidaLockOC`); `editarOrdenCompra` (shared.js) rechaza legalizar una diferida **antes** de `_genRem` (no gasta consecutivos). `_grupoOC` ignora la
  `Fecha` para diferidas; los PDF de remisiones salen **uno por par RE/RS** (`_paresRemisionOC`, `_remisionesDeFila`) y la Solicitud suma las partes de cada producto con la fecha más antigua (`_grupoSolicitudOC`). La
  facturación por remisión ya iba por número de remisión, así que cada pasada se factura aparte.
- **Orden de despliegue**: (1) `oc_traslado_diferido.sql` y `tramitar_traslado_oc.sql` (inertes: ninguna fila está marcada) → (2) publicar el código (los `select` piden `Traslado_Diferido`, por eso la migración 1 va antes;
  subir los `?v=` de `pedidos.html` y `ordenes.html`) → (3) **`oc_traslado_diferido_activar.sql` justo después** (trigger de alta + backfill). Entre (2) y (3) todo sigue como antes; activar sin el código nuevo dejaría esas OC
  sin poder legalizarse ni despacharse. Rollback: activar → tramitar → diferido (cada `_rollback.sql`; no deshacen trámites ya hechos: las piezas son OC normales).
- **Fuera de alcance**: OC de muestras/cambios (`muestra_id`), OC de IASO a PARCELAR (`oc-como-pedido.js`, solo consulta, muestra cada pasada como un «pedido»), OC ya legalizadas, candado en la base contra entregas hechas por otra
  vía (el control de stock libre sigue siendo en pantalla), «Programación de planta» (ya contaba doble los traslados pendientes; preexistente). Los avisos «aprobada sin legalizar» del 10/11 sobre las OC 667/668 (⏳ «falta
  legalizarla») quedan desactualizados. Para **deshacer** un trámite hecho por error hay que anular la remisión con «Remisión anulada» (no se puede borrar ni editar la pieza).
- Probado contra producción con **transacciones revertidas** (`DO` que termina en excepción; usuarios reales simulados con `request.jwt.claims`): migraciones aplicadas dos veces sin error; `_kx_movs` idéntico antes y después
  (4701 filas, suma 11520); privilegios (el RPC interno no es ejecutable por `authenticated`); legalizar a mano una diferida rechazado; rechazar → Anulada; remisión completa de la OC 668 (60 de 60: RE/RS, OC Cerrada, sin
  `apartados_pedido`, avisos, contadores +1); envoltorio sin entrega del pedido → falla y revierte; tres pasadas sobre la OC 667 (20, 50 y 80, la última en sitio: suma 150, Kardex GREEN −150 / IASO +150); FIFO con dos OC
  aprobadas y una por aprobar a nombre de un **editor de una sola empresa** (genera el RS del origen sin error, un solo par); exceso, cantidad fraccionaria y fecha inválida; pieza inmutable y no borrable para un
  remisionador; cascada al cerrar/anular/borrar y bajar cantidad; OC sin `pedido_id` se sigue legalizando a mano; el rollback de la parte 1 deja las 4 funciones **idénticas** a producción (mismo md5). En el navegador, con las
  funciones reales extraídas y datos simulados: mapa de OC, topes, chips, validación fresca, `persistirEntregasYTraslados` (una fila por pieza), `editarPedido` con/sin trámite, `editarOrdenCompra` sobre diferida/común/sin
  columna, agrupación por pasada, PDF por par, bloqueos del editor. **No se probó**: el flujo completo `guardarTodo` en la página real (solo sus piezas), con usuarios reales (permisos de cada rol, PDF y avisos en vivo), ni las
  migraciones aplicadas de verdad en producción.

## Legalización de gastos: «TECBIHOL» en el reparto entre empresas

`legalizacion-gastos.html` + `js/legalizacion-gastos.js`: la tabla «Reparto entre empresas» (formularios de ruta, mantenimiento y envío; todos usan `empresaRowOptionsHtml`) ofrece, además de las 5 empresas del
holding, tres **grupos externos**: `TECBIHOL`, `CHIA ABAGO` y `MATERIAS PRIMAS`. Tecbihol sigue el patrón de «Chia Abago», no el de una empresa real: se guarda como el texto `'TECBIHOL'` en
`LegalizacionGastosEmpresas.Empresa` (columna de texto libre, sin CHECK), no está en `empresas` ni en `usuario_empresas`, no se asigna a usuarios y no toca Pedidos, Kardex ni el resto del panel.
A diferencia de los otros dos, **no sale de una remisión externa**: solo se elige a mano (por eso NO entra en `esEmpresaExterna`, que es de las remisiones).

- **Quién la elige**: igual que Chia Abago, todo el que NO sea de una sola empresa (admin, cartera y los de varias empresas). El usuario de una sola empresa (p. ej. PARCELAR) no la ve en el listado,
  ve en un viaje compartido solo su parte («PARCELAR + otras») y no lo edita (`legEsCompartida` ya cuenta a Tecbihol como «otra empresa»). Los cuatro filtros «Empresa» (Legalizaciones, Envíos, Prorrateo,
  Vista detallada) la ofrecen a quien puede elegirla (`populateEmpresaSelect(..., extras)`); hoy son los únicos que filtran por un grupo externo (Chia Abago y Materias primas no se filtran).
- **Quién la ve** (BD, `supabase/migrations/legalizacion_gastos_tecbihol_grupo_externo.sql`; rollback en `..._rollback.sql`; **aplicar ANTES de publicar el código**): `legalizacion_gastos_visible` ignora la fila
  `TECBIHOL` como ignora las de los otros dos grupos. Sin eso `'TECBIHOL'` contaba como una empresa del holding sin acceso (`user_has_company` es false salvo admin/cartera) y una legalización repartida
  solo a Tecbihol quedaba invisible hasta para el editor que la creó. Reparto solo de grupos externos → lo ve todo el que tiene el módulo; reparto mixto (PARCELAR + TECBIHOL) → decide por las empresas del holding.
- **La lista `('CHIA ABAGO', 'MATERIAS PRIMAS', 'TECBIHOL')` vive en CUATRO sitios que hay que mantener iguales**: `legalizacion_gastos_visible`, `get_historial_legalizacion_gastos` y
  `get_cambios_legalizacion_gastos` (cada una con su copia de la regla para la legalización eliminada) y `LegProrrateo.empresaVisible` / `EMPRESA_*` (`js/legalizacion-prorrateo.js`, que también carga
  `dashboard.html`: subir su `?v=` en las dos páginas). Un grupo externo nuevo exige tocar los cuatro. Quien copie una de esas funciones de una migración vieja pierde la lista nueva.
- **Prorrateo / Dashboard**: Tecbihol aparece (con el nombre `TECBIHOL`, chip gris `sigla-DEFAULT`) en «Combustible por empresa» y «Mantenimiento por empresa», porque ahí se reparte por el Monto del reparto manual. El
  prorrateo por producto va por la empresa de cada remisión y **no hay remisiones de Tecbihol**, así que ahí no recibe nada. «⚖ Calcular reparto» tampoco le asigna monto (si la fila ya estaba, queda en $0 y hay
  que digitarlo a mano). Lo ven en Prorrateo/Dashboard solo quienes ven TODAS las empresas del holding (misma regla que Chia Abago). El filtro «Empresa» del Dashboard no la ofrece.
- Probado con la migración dentro de una transacción revertida contra producción (usuarios reales simulados bajo RLS: antes del cambio una legalización solo-Tecbihol era invisible para el editor creador, su
  Historial por consecutivo fallaba y «Cambios desde una fecha» la omitía; después las tres la ven/incluyen, las mixtas y las de Chia Abago no cambian, permisos EXECUTE intactos, sin gastar consecutivos `LEG-`)
  y con un arnés de navegador sobre la página real con Supabase simulado (listado y filtros según perfil, guardado, detalle, Prorrateo con y sin filtro, usuario de una sola empresa). Con usuarios reales de
  producción no se probó.

## Pedidos: una remisión = una sola orden

Caso **IASO-RS-0171** (2026-11-03): quedó en la orden 146 (AGROPECUARIA INTERNACIONAL SAS, 5:00 p.m.) y en la 152 (HURTADO SANTANA DENIS MACIEL, 5:06 p.m.), y Reportes → Remisiones mostraba
«Orden 146, Orden 152». El contador emitió el 0171 una sola vez: el segundo uso fue un número **escrito a mano** (rol `admin`/`remisionador`, casilla «Auto» desmarcada en `pedidos.html`; `AUTH.canAutoConsec`)
y no había ninguna validación. De las 371 remisiones de formato estándar (SIGLA-RS/RE-0000, vigente desde 2026-08-19) era la única que cubría más de una orden/cliente; en `Pedidos.Remisiones` hay además 6 números sueltos
históricos (1415, 1417, 189, 0090, 152, 1047; el último uso fue el 2026-09-03) compartidos por varias órdenes, casi todos de un mismo cliente. **Reportes agrupa por empresa + número + módulo** (`reportes.js`, `_buildRemisionesInner`): no valida nada, solo refleja el dato.

- **«Misma orden»** = mismo `Consecutivo` y mismo `Cliente` dentro de la misma `Nombre_Empresa` (la clave `keyOf` con la que `pedidos.js` arma cada orden). **El consecutivo NO identifica una orden por sí solo**: un mismo
  consecutivo agrupa varios clientes (p. ej. IASO #148 = AGRONIZA y EXIAGRICOLA, cada uno con su remisión; PARCELAR #91–95 igual). Agregar líneas al MISMO pedido con su remisión sigue permitido.
- **Dos capas** (si cambias la regla, cámbiala en las dos):
  1. **Pantalla** (`pedidos.js`, `_remisionClave` / `_remisionFilaOtraOrden` / `_remisionUsadaEnOtraOrden`, llamadas al inicio de `guardarTodo`): si hay un número escrito a mano, consulta `Pedidos` de la empresa y, si otra orden ya lo usa
     (o usa una variante suya, ver «Clave canónica»), **bloquea** con un toast que nombra la orden y el cliente («allí figura como …» si lo escribió distinto). Va ANTES de gastar el consecutivo y de escribir nada.
     Si la consulta falla no frena (el trigger es el respaldo).
  2. **Base** (`supabase/migrations/remision_unica_por_orden_pedidos.sql`, migración remota `remision_unica_por_orden_pedidos` aplicada el 2026-11-04; rollback `..._rollback.sql`. La 2.ª,
     `remision_unica_por_orden_pedidos_variantes.sql` + `..._variantes_rollback.sql`, reemplaza el cuerpo del trigger por la comparación por clave canónica: **aplicar ANTES de publicar el código**): trigger `trg_pedidos_remision_unica_por_orden`
     (BEFORE UPDATE OF `Remisiones` en `Pedidos`, `WHEN` el valor cambia) → `fn_pedidos_remision_unica_por_orden` + `fn_pedidos_codigos_remision`. Va sobre `Pedidos.Remisiones` y no sobre `EntregasPedido`
     porque el Kardex, Existencias y Reportes leen ese campo (`EntregasPedido` es un log secundario). Solo valida los números que la línea AGREGA, así que el 0171 ya repetido no bloquea otras ediciones ni su corrección.
     Acepta el cliente anterior (`OLD`) o el nuevo (`NEW`) porque `editar_pedido_completo` actualiza línea por línea. `SECURITY DEFINER` (ve órdenes que la RLS del usuario no ve) y `pg_advisory_xact_lock`
     por empresa+número contra guardados simultáneos. Rechazo duro (23505): `editar_pedido_completo` es una sola transacción y el mensaje llega a `pedidos.js`.
- **Clave canónica** (`fn_remision_clave` en SQL, `_remisionClave` en JS: deben dar lo mismo; paridad comprobada en 46 entradas): «IASO-RS-0171», «iaso rs 171», «IASO_RS_171» e «IASORS171» son el mismo número
  (`IASO-RS-171`); RS (salida) y RE (entrada) no se mezclan; un número suelto («0090» = «90») solo se iguala a otro suelto, **nunca a uno estándar**: hay 441 números sueltos históricos que chocarían por azar con los que
  genera el contador y bloquearían guardados normales con «Auto». Consecuencia conocida: escribir «0171» a secas en una orden de IASO NO se detecta como repetición de IASO-RS-0171. El trigger lleva un prefiltro (el número
  sin ceros a la izquierda debe aparecer en el texto de la otra orden): sin él cada evaluación tardaba ~180 ms por línea; con él, 4–17 ms.
- **Rechazo y contador**: si el guardado falla por «ya pertenece a la orden…», `guardarTodo` NO devuelve el consecutivo al contador. `liberar_remision` solo compara texto exacto: un choque por variante (p. ej. «IASO-RS-200»
  escrito antes de que el contador llegue a 0200) se devolvería y cada intento volvería a generar el mismo número. Hoy los 12 contadores coinciden con el mayor número usado (nadie escribió números por delante).
- **Alcance**: solo Pedidos. Ingresos, OC, Muestras, Reenvases y Devoluciones comparten el contador pero no este candado (hoy hay un número estándar repetido entre módulos, PARCELAR-RE-0015 en Ingresos y OC; no se investigó si es legítimo). Entre empresas
  distintas no se compara. El candado también rechaza que dos órdenes del MISMO cliente salgan en una sola remisión (pasaba con números sueltos antes del 2026-09-03); no hay forma de saltarlo sin cambiar el trigger. **No corrige datos existentes**: el caso del 0171 se corrigió aparte con
  `sql/corregir_remision_iaso_rs_0171_orden_152.sql` (ejecutado el 2026-11-04: la 152 pasó a IASO-RS-0174, la 146 conserva el 0171; el PDF de la 152 con el número nuevo se reemite desde el panel). No usar «Remisión anulada» para estos casos: funciona por número y anularía también la remisión legítima.
- Probado con la migración dentro de una transacción revertida contra producción (10 casos: sin cambio sobre el 0171 repetido, número de otra orden, número libre, hermana de la misma orden, mismo consecutivo con otro cliente,
  cambio de cliente en el mismo guardado, otra empresa, minúsculas, volver a poner el 0171) y con un arnés de navegador sobre el `pedidos.js` real (15 casos: caso real, misma orden, otro cliente, minúsculas, subcadenas,
  lista heredada sin `|`, comodines `%`/`_`, otra empresa, error de red). El flujo completo con un usuario real no se probó.
- La 2.ª migración se probó en una transacción revertida contra producción (20 casos de la clave, los 10 anteriores y 10 de variantes: sin ceros, con espacios, guiones bajos o sin separadores, ceros de más, suelto contra estándar,
  RS contra RE, «90» contra el «0090» histórico, variante en la misma orden) y `pedidos.js` con un arnés de navegador (paridad SQL↔JS en 46 entradas y 24 casos de comportamiento). Con un usuario real no se probó.

## Pedidos: un valor unitario con decimales no se guarda

Caso 2026-12-02: orden **RESO #135** (GRANENLACE SAS, GREEN 50 DBF X LITRO, 300 ud). Se escribió «102.905» con punto de miles, como se escribe en Colombia. El campo numérico tomó el punto
como decimal: quedó en 102,905 pesos y el total salió en $30.871,5, cuando debía ser $30.871.500. Ninguna lista de precios trae decimales (1.098 precios, ninguno menor a $1.000).
En `Pedidos` solo había 3 líneas con decimales, las tres por este mismo error:
- RESO #135 (abierta).
- GREEN #5, Bodega ANTIOQUIA, PEGASSO TOP X LITRO a 18,6 (cerrada; el precio Dealer es $18.600).
- IAS #74, CHI ABAGO, ACTIV FUNG-BAC X LITRO a 35,002 (cerrada).

**Decisión del usuario: avisar y no dejar guardar.** Sin migración: el control es solo de pantalla (`js/pedidos.js`, bloque «Valor unitario con decimales» junto a `updateDetailLine`).

- **Dónde**:
  - El detalle de la orden (`.md-vuni`): «Guardar cambios y enviar». La validación va al inicio de `_guardarYEnviarCore`, ANTES de preguntar por el envío a contabilidad, y se repite en `guardarTodo`.
  - «Agregar línea de producto» (`#nl-vunitario`, `agregarNuevaLinea`).
  - «Editar» (`.ed-vuni`, `saveEdit`, antes de releer la base).
  - Nuevo Pedido / Nuevo Traslado / Nueva Cotización (`.nv-vuni`, al inicio de `guardarNuevoPedido`, antes de delegar en `guardarCotizacion`).
- **Cómo se ve**: el campo se pone en rojo (`input.ef.vuni-error`) y debajo sale el aviso (`.vuni-aviso`, estilos en el `<style>` de `pedidos.html`). Ejemplo: «Tiene decimales. ¿Quisiste decir $102.905? Escríbelo sin punto: 102905.».
  Sale al escribir (un listener `input` del documento) y también **al abrir** una orden que ya tiene un valor así, como la RESO #135.
  Al guardar, `_vuniValidarAntesDeGuardar(selector)` marca todos, muestra un toast con la línea y el producto (y cuántos hay), deja el foco en el primero y no guarda nada.
- **Sugerencia** (`_vuniSugerido`; solo se muestra, **nunca se aplica sola**):
  - Con 3 o más cifras después del punto, se quita el punto: «102.905» → 102905. Chrome deja «1.234.567» como 1.234567, que da 1234567.
  - Con menos de 3, se completa con ceros: «18.6» → 18600.
  - Un texto que el campo no entiende (`validity.badInput`) pide escribirlo sin puntos ni comas.
- **Un campo deshabilitado no se marca ni frena**: es una línea entregada y quien edita no es admin, así que no la puede corregir. Las órdenes cerradas GREEN #5 e IAS #74 solo las puede corregir un administrador.
  Al admin le salen en rojo y no le deja guardar esa orden hasta corregirlas. **Los datos existentes no se corrigieron**: la RESO #135 la corrige quien la edite.
- **Fuera de alcance**: la importación de pedidos desde Excel y el resto de módulos con valores. No hay candado en la base: otra vía de escritura podría guardar decimales.
- Probado con un arnés de navegador sobre la página real `pedidos.html` y los `shared.js` / `existencias.js` / `pedidos.js` / `cotizaciones.js` reales, con Supabase simulado y las 3 órdenes reales: 40 comprobaciones. Cubre:
  - Detalle: abrir, guardar bloqueado sin preguntar por contabilidad, foco, corregir, total.
  - «Agregar línea», «Editar», Nuevo Pedido (precio puesto por la lista, bonificado, dos líneas malas) y Cotización.
  - Línea entregada con y sin admin, orden con precio entero, y la sugerencia en 7 casos.

  También se probó escribiendo con el teclado real: «102.905» y «1.234.567». **No se probó con un usuario real.**

## Pedidos: el rol comercial solo usa productos del maestro

Pedido 2026-12-07. Un usuario con rol `comercial` solo puede guardar nombres de producto que existan en `maestro_productos`; no puede escribir otro nombre.
**Estado (2026-12-07): migración remota `producto_maestro_comercial` APLICADA en producción** (con `apply_migration`, el mismo SQL del repo; verificada: los dos triggers activos, la función no es ejecutable por `anon` ni `authenticated`). El código de pantalla se subió a `main` el 2026-12-07 y lo publica GitHub Pages (`pedidos.js?v=20261207a`). Con una copia anterior de la página el comercial puede escribir libre, pero la base rechaza al guardar un nombre fuera del maestro con el mensaje del trigger.

Decisiones del usuario:
- **Solo el rol comercial.** Los demás roles siguen escribiendo libre, y el panel agrega el nombre nuevo al maestro, como siempre.
- **Dónde aplica**: Nuevo Pedido / Nuevo Traslado, las líneas de un pedido («Agregar línea», «Editar», el nombre en el detalle de la orden) y Cotizaciones. «Subir pedido desde Excel» (solo admin) queda fuera.
- **Candado en pantalla y en la base.**

Reglas:
- **Comparación**: sin tildes, sin mayúsculas y sin espacios de más (`_normTxt` en JS; en SQL, la misma expresión de `Producto_Clave`). Si coincide, el campo toma la grafía exacta del maestro.
- **Solo se revisa lo nuevo o lo cambiado.** Una línea ya guardada cuyo nombre no cambia pasa aunque no esté en el maestro. En pantalla lo marca el atributo `data-prod-orig` de `.md-prod` / `.ed-prod`; en la base, un UPDATE con el mismo nombre normalizado. Hay 44 líneas así (41 cerradas, 1 abierta, 1 alistada, 1 anulada) y se siguen editando en lo demás (cantidad, entregas, estado). De las 643 líneas que crearon comerciales desde septiembre, ninguna estaba fuera del maestro.
- **Un producto vacío se rechaza.**

**Pantalla** (`js/pedidos.js`, bloque «Rol comercial: el producto debe salir del maestro», junto a `updateDetailLine`):
- Campos: `.nv-prod` (también en modo cotización), `#nl-producto`, `.ed-prod` y `.md-prod`.
- Al salir del campo se corrige la grafía o se pinta en rojo con un aviso debajo (`.prod-error` / `.prod-aviso`; estilos en el `<style>` de `pedidos.html`).
- Al guardar, `_prodMaestroValidarAntesDeGuardar` frena con un toast que nombra la línea, deja el foco en la primera mala y no gasta consecutivo ni escribe nada. Está en `guardarNuevoPedido` (antes de delegar en la cotización), `agregarNuevaLinea`, `saveEdit`, `_guardarYEnviarCore` y `guardarTodo`.
- Si el maestro no carga, no guarda y lo dice («No se pudo cargar el maestro…»); al volver la red lo lee al guardar.
- Solo para el comercial: buscador en el nombre del detalle (`.md-prod`, `_mdProdACs`) y placeholder «Escribe y elige de la lista».

**⚠ `productosCache` NO es solo el maestro.** `_mergePreciosEmbedded` le suma los nombres de las listas de precios incluidas en `pedidos.js` (`_PRECIOS_*_RAW`), con `empresa` lleno.
- Al 2026-12-07, 14 de esos 314 nombres no están en el maestro: CALIMAN X BIDON 20 LITROS, ACTIV CEL X 250 ML, ACTIV K 50 X LITRO, GROW-GREEN SP X 250 ML / X 500 ML / X CANECA 200 LITROS / X 60 LTS, GREEN CA-L X 60 LITROS, GREEN K X 60 LITROS, GROW GREEN 50DBF X 250 ML / X BIDON 20 LITROS / X GALON / X LITRO, MIMOX ZN.
- Para el comercial la pantalla usa solo las filas del maestro (`_prodMaestroItems`: sin `empresa`, o marcadas `_maestro` por `agregarProductosNuevosAlMaestro`; `_prodItemsAC` alimenta los cuatro buscadores). Por eso esos 14 no le salen ni le pasan.
- Si son productos reales, hay que crearlos en Productos. Los demás roles los siguen viendo como antes.

**Base** (`supabase/migrations/producto_maestro_comercial.sql` + `_rollback.sql`):
- Función `fn_producto_en_maestro_comercial` (SECURITY INVOKER, no ejecutable por clientes) y triggers `trg_pedidos_producto_maestro` y `trg_cotizacion_lineas_producto_maestro` (BEFORE INSERT OR UPDATE OF "Producto").
- Solo actúa si `get_user_role() = 'comercial'`. El SQL directo sin sesión pasa.
- `CotizacionLineas` se reemplaza completa en cada edición, así que ahí toda línea se valida al guardar. La única cotización que hay (18 líneas) está toda en el maestro.
- Es independiente del código: puede aplicarse antes o después de publicarlo.

**Fuera de alcance**: la importación desde Excel, los demás módulos (Muestras, Órdenes, Devoluciones…) y la presentación.

**Probado**:
- La migración en una transacción revertida contra producción, con un comercial y un editor reales simulados (16 casos): mismo producto, inventado, grafía distinta, línea nueva, vacío, línea vieja fuera del maestro sin cambio y renombrada, INSERT directo, editor libre, cotización, sin sesión. Al terminar no quedó nada.
- Un arnés de navegador sobre la página real `pedidos.html` y los `shared.js` / `pedidos.js` / `cotizaciones.js` reales, con Supabase simulado. Cubre:
  - Nuevo Pedido, «Agregar línea», «Editar», el detalle y la cotización: rojo, grafía, bloqueo al guardar y guardado válido.
  - Línea vieja sin cambio y nombres de las listas incluidas fuera del maestro.
  - Maestro que no carga y luego sí.
  - El rol editor sin cambios: escribe libre y el nombre se agrega al maestro.

- Ya aplicada, una transacción revertida en producción con un comercial y un editor reales simulados, sobre una línea abierta del comercial (8 casos): otra columna sin tocar el producto, nombre inventado, misma clave con otra grafía, otro producto del maestro, vacío, «CALIMAN X BIDON 20 LITROS» (de las listas incluidas), editor con nombre libre, sin sesión. Todo según lo esperado; la línea quedó intacta.

**No se probó** con usuarios reales desde el navegador.

### Incluir en el maestro un producto que tiene existencia (2026-12-07)

**Estado (2026-12-07): migración remota `producto_maestro_incluir_con_existencia` APLICADA en producción** (con `apply_migration`, el mismo SQL del repo; rollback en `_rollback.sql`). Verificada: las RPC solo para `authenticated`, la interna para nadie (`_producto_clave` es un helper puro, sin datos) y, como un comercial real simulado, la lista devuelve 12 productos en ~0,6 s. **El código se subió a `main` el mismo día** (`pedidos.js?v=20261207c`, `shared.js?v=20261207a`). Con una copia del código sin la migración, la opción simplemente no aparece y todo queda como en la sección anterior.

Si el comercial escribe un nombre que no está en el maestro, pero ese producto **tiene existencia**, la pantalla le ofrece **«➕ Incluir en el maestro»**. Decisiones del usuario:
- «Incluir» = agregarlo a `maestro_productos`: queda disponible para todos. El trigger de la sección anterior no cambia; ya en el maestro, el producto pasa como cualquier otro.
- Basta con existencia > 0 en **cualquier** empresa del holding (la tabla `empresas` menos GRANEL; Chía Abagó no cuenta), no solo en la del pedido.
- Se avisa al administrador por la campanita.

**Base** (todas `SECURITY DEFINER`):
- `_producto_clave(text)`: la clave sin tildes, mayúsculas ni espacios de más (la misma expresión del trigger).
- `_productos_existencia_holding()`: interna, no ejecutable por clientes. Mismo cálculo que `get_saldos_holding` (Kardex / Reportes): `_kx_movs('2026-09-01')` desde el primer «Saldo Inicial», por producto y empresa. El nombre es la grafía más usada en los movimientos: así entra al maestro igual que en el inventario. Hace falta porque `get_saldos_holding` exige el módulo `reportes` (al 2026-12-07 solo 1 de 9 comerciales lo tenía).
- `productos_con_existencia_fuera_maestro()`: la lista para la pantalla (`[{producto,total,por_empresa}]`). La llaman los roles que escriben en Pedidos (admin, editor, contabilidad, gerente_iaso, remisionador, comercial); los demás reciben 42501. Al 2026-12-07 trae 12 productos (p. ej. MIMOX ZN, RESO 93; PONY NPK 13-3-43 * 25 KLS, RESO 194) y tarda ~260 ms.
- `incluir_producto_maestro_con_existencia(p_producto)`:
  - Pide los mismos roles y bloquea por clave (`pg_advisory_xact_lock`).
  - Si el producto ya está en el maestro, devuelve `agregado:false` con su grafía.
  - **Vuelve a comprobar la existencia** y, si no hay, rechaza.
  - Inserta en `maestro_productos` (auditado; `creado_por` = quien lo incluye).
  - Avisa a los administradores activos, menos a quien lo incluyó (módulo `pedidos`, sin referencia: el clic abre `pedidos.html`). Ejemplo: «➕ Producto agregado al maestro: MIMOX ZN» / «<nombre> (comercial) lo agregó desde Pedidos: … tiene existencia (RESO 93 ud).». Si el aviso falla, queda como WARNING y no frena la inclusión.

**Pantalla** (`js/pedidos.js`, bloque «Rol comercial»; solo para el comercial; `apiGet('getProductosExistenciaFueraMaestro')` y `apiPost({action:'incluirProductoMaestro'})` en `shared.js`):
- La lista se lee al usarla y se relee cada 5 min (`_PROD_FUERA_TTL`). Si falla (o falta la migración), la opción no aparece y se reintenta al minuto.
- **Buscador** (los cuatro campos de producto): al final de las sugerencias salen estos productos, con «➕ no está en el maestro · existencia: RESO 93 ud · elígelo para incluirlo». Elegir uno pide confirmación y lo incluye.
- **Al salir del campo** con ese nombre escrito: toma la grafía del inventario y muestra en ámbar «No está en el maestro de productos, pero tiene existencia (…)» con el botón.
- **Al guardar** con uno sin incluir: frena con «…usa «➕ Incluir en el maestro» junto al campo». Con un nombre sin existencia, el aviso dice «…y no tiene existencia» (solo si la lista cargó). No se guarda nada.
- Al incluir: confirmación («Quedará disponible para todos y se le avisará al administrador»), toast de éxito y el campo queda bien. Si la RPC falla, sale un toast de error, el campo sigue en rojo y la lista se relee.

**Probado**:
- La migración en una transacción revertida contra producción con un comercial y un administrador reales simulados: la existencia es idéntica a `get_saldos_holding` (0 diferencias); 12 en la lista; incluir con otra grafía y espacios; repetir; producto ya en el maestro; sin existencia; vacío; el trigger acepta el pedido después; aviso al admin con el texto; lector, despachador y `anon` bloqueados; el admin no se avisa a sí mismo. Al terminar no quedó nada.
- Un arnés de navegador sobre la página real `pedidos.html` y los `shared.js` / `pedidos.js` / `cotizaciones.js` reales, con Supabase simulado:
  - Nuevo Pedido, detalle (buscador), «Agregar línea», «Editar» y cotización: sugerencia, confirmación (cancelar no llama a nada), botón, bloqueo al guardar y guardado después de incluir.
  - Sin existencia, lista caída, inclusión fallida y lista vieja que se relee.
  - El rol editor sin cambios.

**No se probó** con usuarios reales ni el aviso en la campanita en vivo.

## Cotizaciones (`pedidos.html` → pestaña «Cotizaciones»)

Propuesta de precios para un cliente **o prospecto**. Si el cliente la acepta, se ajusta si hace falta y se convierte en pedido. Vive dentro de Pedidos (botón «📝 Nueva Cotización» junto a
«Nuevo Pedido» y pestaña «📝 Cotizaciones»); **no hay módulo ni permiso nuevo en `usuario_modulos`**. Todo el código nuevo está en `js/cotizaciones.js`, que carga DESPUÉS de `pedidos.js` y usa sus
funciones globales.

- **Modelo** (`supabase/migrations/create_cotizaciones.sql`, migración remota `create_cotizaciones`; aplicar ANTES de publicar el código): cabecera `Cotizaciones` (una fila por cotización) +
  `CotizacionLineas` (se reemplazan completas en cada edición). Número visible **`COT-<SIGLA>-<Consecutivo>`**, consecutivo **por empresa** (no por comercial: el de pedidos, por comercial, ya duplicó
  números). Estados guardados: `Abierta` → `Aceptada` → `Convertida`; `Abierta/Aceptada` → `Rechazada` (con motivo) → `Abierta` (reabrir con vigencia nueva). **«Vencida» no se guarda**: es una `Abierta`
  con `Vigente_Hasta < hoy` (`cotEstadoEfectivo`). Editable: Abierta y Aceptada. Convertible: solo Aceptada. Sin versiones: lo editado queda en `audit_log` (ambas tablas lo tienen).
- **Vigencia**: `COT_VIGENCIA_DIAS = 8` días **calendario** (corridos, no hábiles; el pedido sí usa 8 hábiles para el compromiso) desde la fecha de la cotización; «Válida hasta» se puede ajustar. No se acepta
  una vencida (hay que editarla y extender la vigencia) ni se guarda una Abierta con vigencia pasada.
- **Sin IVA ni descuentos**: los productos no manejan IVA, así que ni el formulario ni el PDF lo mencionan. Valores como en el pedido: producto, cantidad, valor unitario, total.
- **Escritura SOLO por RPC** (atómicas, `SECURITY INVOKER` → aplican las RLS): `guardar_cotizacion(id, cab, lineas)` (crea o edita; recalcula `Valor_Total` y `Total` en el servidor), `cambiar_estado_cotizacion`,
  `marcar_cotizacion_convertida`. `generar_consecutivo_cotizacion` es `SECURITY DEFINER` a propósito (con RLS un comercial solo ve lo suyo y el `MAX()+1` saldría repetido; lock por empresa).
  El trigger `trg_cotizaciones_guard` hace cumplir las transiciones aunque alguien escriba directo a la tabla (Convertida inmutable, Rechazada no se edita, empresa/número no cambian, no se acepta vencida).
  Desde JS: `apiPost({action:'guardarCotizacion'|'cambiarEstadoCotizacion'|'marcarCotizacionConvertida'})` y `apiGet('getCotizaciones'|'getCotizacion',{id})` (shared.js). La lista se carga **al abrir la pestaña**
  (no en `loadFromAPI`, que ya es lenta).
- **Permisos** (RLS calcada de `Pedidos`): admin, editor, contabilidad, gerente_iaso y remisionador crean/editan en sus empresas; `lector` solo consulta; `comercial` solo ve/edita las suyas
  (`comercial_id` o `creado_por = auth.uid()`; al crear exige `comercial_id = auth.uid()`); borrar: solo admin (no hay botón). Despachador, cartera y producción no tienen acceso. En JS:
  `AUTH.verCotizaciones()` (canEdit + lector) para la pestaña y `AUTH.canEdit()` para escribir.
- **El formulario es el modal de «Nuevo Pedido» en «modo cotización»** (mismo patrón que «Nuevo Traslado»): clase `.modo-cot` en `#nuevo-overlay` (el CSS oculta consecutivo, Facturar a, NIT adicional, Consignación,
  Bodega de facturación y Carga histórica; por CSS y no por JS porque `_toggleBodegaField` los vuelve a mostrar) + banderas `_nvEsCotizacion` / `_nvCotizacionId` / `_nvCotizacionOrigen` (declaradas en `pedidos.js`;
  `openNuevoPedido` y `closeNuevo` las apagan con `cotAplicarModo(false)`). Ganchos en `pedidos.js`: `guardarNuevoPedido` delega en `guardarCotizacion` si `_nvEsCotizacion`; `switchPedidoTab` conoce la pestaña
  (y oculta `.stats`/`.filters`, que son de pedidos). **Si cambias el modal de Nuevo Pedido (ids `nv-*`), revisa también `cotAplicarModo` y `cotPrecargarModal`.**
- **Cliente o prospecto**: no se exige NIT y la cotización NO crea nada en Clientes ni agrega productos al maestro; eso ocurre solo al convertir, por el flujo normal del pedido
  (`registrarClienteNuevoDesdePedido` + aprobación de Cartera si es cliente nuevo). Se puede cotizar a un cliente bloqueado/inactivo (solo avisa al elegirlo); al convertir, el servidor rechaza el pedido como siempre.
- **Conversión**: «🛒 Convertir en pedido» (solo Aceptada) abre **Nuevo Pedido precargado** (`cotPrecargarModal(cot,'pedido')`): el comercial revisa, completa (p. ej. Bodega de facturación en PARCELAR, comercial
  si la cotización no lo traía) y guarda con `guardarNuevoPedido` de siempre, con todas sus validaciones. Al guardarse bien el pedido, `cotMarcarConvertida` deja la cotización `Convertida` con `Pedido_Consecutivo` y
  `Pedido_Cliente`. El pedido lleva `Archivo_Fuente = 'Ingreso manual'` **a propósito** (el trigger de aprobación de cliente nuevo compara esa cadena exacta; con otro valor se saltaría la aprobación) y las
  observaciones empiezan con «Cotización COT-…». **Los precios cotizados no se pisan con la lista**: las líneas precargadas llevan `precio_fijo` y el `blur` del producto (que reaplica el precio de lista) las respeta;
  cambiar lista, empresa o cliente sí reprecia (`_reapplyPreciosNuevo` suelta la marca), igual que elegir otro producto del autocompletado.
- **Riesgo conocido**: no hay transacción entre crear el pedido (JS, `agregarPedido`) y marcar la cotización. Si `marcar_cotizacion_convertida` falla después de crear el pedido (red), la cotización queda
  «Aceptada» y se avisa con un toast largo («PERO COT-… no quedó marcada como convertida… no dupliques el pedido»); hay que avisar a un administrador (se corrige en la base).
- **PDF** (`generarCotizacionPDF`, media carta apaisada con `_nuevoPdfDoc()`): membrete con logo, razón social, NIT, dirección y contacto de la empresa (`_pdfRemisionHeaderInfoFor`), «COTIZACIÓN COT-…», fecha y
  «Válida hasta», datos del cliente, asesor (nombre, no el código: `cotNombreComercial`), plazo de pago, tabla (columna «Bonif.» solo si hay línea bonificada), total, observaciones y pie paginado. **No muestra el tipo
  de lista de precios** (Dealer/Mayorista, dato interno) ni IVA. Al crear una cotización se descarga solo; después, desde el detalle o el 📄 de la lista (se genera siempre con lo guardado).
- **Se ve en**: lista (N°, fechas, empresa, cliente, NIT, comercial, total, estado con el pedido enlazado; filtros de empresa, estado —incluye «Vencida»— y búsqueda), detalle (banner por estado, líneas, auditoría y botones
  según estado y rol; rechazar y reabrir piden su dato en un recuadro dentro del detalle), `js/backup.js` (`BACKUP_TABLES`) y el filtro de tablas de `auditoria.html`.
- **Fuera de alcance** (por decisión): correo desde el panel (solo PDF descargable), descuentos, versiones/revisiones, revisión de stock al cotizar, notificaciones en la campanita, Dashboard/Reportes y el alcance de
  Contabilidad en Auditoría (`audit_tablas_documentales`).
- Probado con la migración dentro de una transacción revertida contra producción (consecutivo por empresa independiente de la visibilidad de cada rol, RLS por rol —admin, comerciales A/B, lector, gerente, contabilidad de
  otra empresa, despachador, cartera, anon—, edición atómica con línea inválida, transiciones, vencimiento, bloqueo de lo convertido, borrado solo admin, unicidad, totales y auditoría) y con un arnés de navegador sobre
  la página real `pedidos.html` con Supabase simulado (alta de prospecto sin NIT, PDF de 1 y de 4 páginas, edición con precio conservado, rechazar/reabrir/aceptar, vencida, conversión con precio intacto y vínculo, falla
  del vínculo, regresión de «Nuevo Pedido» y «Nuevo Traslado», roles lector/comercial/despachador, HTML malicioso en nombres y errores de carga). **El flujo con usuarios reales (permisos reales de cada rol y el envío del PDF al
  cliente) no se probó.**

## Órdenes de compra: Contabilidad se entera al aprobarse, rechazarse o legalizarse la OC

Antes, al aprobar una OC `ordenes.js` solo avisaba a quien la creó (`_notifyCreadorAprobacionOC`) y al crearla, a los aprobadores de la empresa ORIGEN (`find_oc_approvers`): la contabilidad de la
empresa DESTINO (la que recibe el stock) no sabía nada hasta que se despachaba el pedido (paquete de remisiones de `pedidos.js`) o, ya despachado, el «complemento tardío»
(`_avisarContabilidadTrasladoTardio`). Caso real: OC 621 (IASO ← PARCELAR), aprobada el 29/10 y legalizada el 05/11 sin que la contabilidad de IASO lo supiera. Contabilidad = 1 usuario activo por empresa
(rol `contabilidad` + `usuario_empresas`); todos tienen `ordenes_aprobar`, por eso la de la empresa origen ya veía y aprobaba la OC, y la de destino no.

- **Dónde vive**: un trigger en la base, no en el navegador (`supabase/migrations/avisar_contabilidad_oc.sql`, migración remota `avisar_contabilidad_oc` aplicada el 2026-11-10; rollback `..._rollback.sql`, que no borra los
  avisos ya enviados). `trg_oc_avisar_contabilidad` (AFTER INSERT OR UPDATE OF `Estado_Aprobacion`, `Remision`, `Remision_Origen` en `OrdenesCompra`) → `fn_oc_avisar_contabilidad` → `_oc_avisar_contabilidad`
  (arma y guarda el aviso) + `_oc_contabilidad_destinatarios` (contabilidad activa de la empresa destino Y de la origen). Funciona sin importar quién ni desde qué pantalla se apruebe, y **no hay cambios en el
  frontend**: es una fila en `notificaciones` (módulo `ordenes`, referencia = consecutivo) y la campanita ya la recibe por Realtime con sonido y contador; el clic abre `ordenes.html?buscar=<consecutivo>` (`NOTIF.destino`).
  Solo llega en vivo si contabilidad tiene el panel abierto (y, para que suene, si hizo clic en la página); si no, lo ve al entrar.
- **Eventos** (uno por OC, no por línea): `aprobada` (✅, `Estado_Aprobacion` pasa a «Aprobada» o la OC nace ya aprobada), `rechazada` (❌, con el motivo) y `legalizada` (📦, `Remision` o `Remision_Origen`
  pasa de vacío a lleno en una OC aprobada y no anulada; el mensaje trae las remisiones de entrada y salida). El título usa el mismo formato que los avisos de `ordenes.js`: `<evento> OC …: <sigla destino> ← <sigla origen> #<consecutivo>`.
- **Reglas**: no se avisa a quien ejecutó la acción (`auth.uid()`); en aprobada/rechazada tampoco al creador de la OC (ya recibe el suyo desde `ordenes.js`). Sin duplicados: aprobada/rechazada no repiten el mismo aviso
  dentro de 10 min (aprobar actualiza todas las líneas de golpe); legalizada y pendiente, una sola vez por OC y persona (legalizar actualiza línea por línea). OC sin consecutivo (filas históricas) no avisan; una empresa
  fuera del holding (CHIA ABAGO) no tiene contabilidad, así que solo se avisa a la de la otra empresa. **Nunca bloquea** aprobar/rechazar/legalizar: un fallo queda como WARNING. Las tres funciones no son llamables por
  clientes (REVOKE a `public/anon/authenticated`, comprobado en producción).
- **Aviso único** (al aplicar la migración): las OC aprobadas y aún sin legalizar (con consecutivo y `Fecha_Aprobacion`) avisaron una vez con el evento `pendiente` (⏳). Fueron 4 avisos: las dos OC IASO ← GREEN del
  09/11 (T-20261109-102347-GREEN y T-20261109-104711-GREEN) a Alison (IASO) y Sharon (GREEN). Las filas históricas sin consecutivo ni fecha de aprobación se omiten a propósito. Repetir la migración no repite avisos.
- **Convive con lo anterior**: el aviso es de TEXTO (no lleva PDF; el PDF de remisiones sigue saliendo por el paquete del despacho y el complemento tardío) y no reemplaza el aviso al creador ni el de «por aprobar» a los aprobadores.
  Si cambias el formato de los títulos, revisa `NOTIF.destino` (usa `referencia`) y el dedupe, que compara `titulo` exacto.
- Probado contra producción con transacciones revertidas (usuarios reales simulados con `request.jwt.claims`): crear no avisa; aprobar 2 líneas de golpe → 1 aviso a Alison, sin Lizeth (la aprobadora); reaprobar en 10 min no duplica;
  legalizar línea por línea → 1 aviso a cada contabilidad; aprueba un gerente → Alison y Lizeth; rechazo con motivo; OC que nace aprobada; consecutivo vacío no avisa; sin sesión (script SQL) avisa con `de_usuario_id` nulo;
  creador contabilidad no recibe duplicado; destino CHIA ABAGO → solo la origen; OC anulada no avisa al poner remisión; sobre una OC REAL ligada a un pedido el trigger de reserva de stock y este conviven (apartado
  creado y avisos a Alison y Sharon). Todo revertido y verificado. El flujo completo con usuarios reales (aprobar en Órdenes y ver la campanita de contabilidad) no se probó.

## Legalización de gastos: cierre de mes

`legalizacion-gastos.html` + `js/legalizacion-gastos.js`. Un mes **cerrado** (y todos los anteriores) solo lo toca un administrador: para cualquier otro usuario NO se puede **crear, editar ni eliminar** una
legalización (Ruta / Mantenimiento) ni un envío cuya `Fecha` caiga en un período cerrado, ni **cambiar la fecha** de un registro para meterlo o sacarlo de él. Pedido el 2026-11-11: **octubre cerrado**
(con septiembre, que es el mes anterior y donde empiezan los datos: 2026-09-01).

- **Modelo** (`supabase/migrations/legalizacion_gastos_cierre_mes.sql`, migración remota `legalizacion_gastos_cierre_mes` aplicada el 2026-11-11; rollback `..._rollback.sql`; **aplicar ANTES de publicar el código**): tabla
  `LegalizacionGastosCierres` (una fila por cierre; `Cerrado_Hasta` = último día cerrado, siempre un fin de mes —CHECK— y único). **Una fecha está cerrada si es ≤ al mayor `Cerrado_Hasta`**, o sea que cerrar un mes
  cierra también los anteriores. Hoy hay una sola fila: `2026-10-31`. Lectura: quien tiene `legalizacion_gastos` o `_aprobar`; escritura: solo admin (RLS) o SQL/migración.
  - **Cerrar noviembre**: `INSERT INTO "LegalizacionGastosCierres" ("Cerrado_Hasta","Nota") VALUES ('2026-11-30','Cierre de noviembre de 2026');` (con SQL editor o `apply_migration`; **no hay botón en pantalla**).
  - **Reabrir**: borrar esa fila (y las posteriores). Para reabrir octubre pero dejar cerrado septiembre: borrar la de octubre e insertar `2026-09-30`. Con un solo cierre vigente, borrarlo deja TODO abierto.
- **Cómo se hace cumplir** (BD, no se puede saltar desde la consola): triggers `trg_legalizacion_gastos_cierre_mes` (BEFORE INSERT/UPDATE/DELETE) en `LegalizacionGastos`, `LegalizacionGastosItems` y
  `LegalizacionGastosEmpresas` (las líneas y el reparto miran la fecha de su legalización) → `fn_legalizacion_gastos_cierre_mes` / `fn_legalizacion_gastos_hijos_cierre_mes` →
  `legalizacion_gastos_asegurar_fecha_abierta(fecha)`. Son triggers y no políticas RLS para no tocar las políticas vigentes. Error: «Período cerrado: la fecha dd/mm/aaaa pertenece a un mes cerrado (hasta el …)…».
  - **Quién pasa**: `usuarios.rol = 'admin'` (`get_user_role()`; hoy un solo usuario) y las llamadas **sin sesión** (SQL editor, service role, migraciones: `auth.uid()` NULL). No está atado a un id: otro admin futuro también pasa.
  - **Conciliar/rechazar sigue permitido** en meses cerrados (RPC `conciliar_legalizacion_gastos`): el trigger de la cabecera compara la fila sin `Estado_Conciliacion`, saldos, `Conciliado_Por`, `Fecha_Conciliacion`,
    `Motivo_Rechazo` y `modificado_*`; si solo cambió eso, deja pasar. Los 64 registros de octubre estaban todos «Por conciliar». Para cerrar también la conciliación habría que quitar esa excepción.
  - Las funciones de apoyo no son llamables por clientes (REVOKE); solo `legalizacion_gastos_cerrado_hasta()` (la usa la pantalla) tiene EXECUTE para `authenticated`.
  - **Fuera de alcance** (por decisión): los **soportes adjuntos** (bucket `legalizacion-gastos-adjuntos`: la pantalla los oculta/rechaza en meses cerrados pero la BD no), las **Remisiones externas** (Chia Abago /
    Materias primas), las notas del Consecutivo y los vehículos.
- **Pantalla** (`js/legalizacion-gastos.js`, bloque «Cierre de mes» junto a `puedeEditarLeg`): `loadCierreLeg()` lee el cierre (RPC) dentro de `loadLegalizaciones()`; si falla queda `null` y NO oculta nada (la BD manda).
  `puedeEditarLeg` ya no deja editar un registro de período cerrado a un no admin (esconde ✏️ y «Editar», y las tres `openForm*` avisan con `msgNoEditableLeg`); `fechaLegAbierta(inputId)` avisa al elegir la fecha y
  frena `saveForm` / `saveFormMant` / `saveFormEnvio` antes de gastar nada; los adjuntos (subir/eliminar) se ocultan y rechazan; 🔒 junto a la fecha en las dos listas y «🔒 Período cerrado» en el detalle (también para
  el admin, informativo). El botón 🗑️ ya era solo de admin. Si cambias la regla, cámbiala en las dos capas (trigger y `legFechaCerrada` / `legCerradaParaUsuario`).
- Probado: la migración completa dentro de una transacción revertida contra producción con usuarios reales simulados (`request.jwt.claims`; editor, editor-conciliador y admin; 45 casos: crear/editar/mover fecha/borrar en
  octubre, septiembre, meses muy anteriores y noviembre, líneas y reparto, conciliar y rechazar, admin con cascada, sin sesión, tabla de cierres por RLS, CHECK de fin de mes, UNIQUE, cerrar y reabrir noviembre) y después
  de aplicarla sobre registros reales de octubre y noviembre (también revertido: 144 legalizaciones intactas, 0 de prueba). La pantalla con un arnés de navegador sobre el código real (sintaxis de todo el archivo y 20 casos de
  los helpers: no admin, admin, rpc con error / excepción / sin cierres). **No se probó la pantalla completa con un usuario real** (crear/editar/adjuntar desde el navegador).

## Legalización de gastos: conciliación contable (facturas por empresa)

Pedido 2026-11-23. «Conciliar» ya no es aprobar cada legalización: es **registrar la factura (o documento) del sistema contable por empresa**, con su valor y el **rango de fechas** que cubre, y que descuente
lo causado de esa empresa en el Prorrateo. **Estado: migración remota `legalizacion_gastos_facturas` APLICADA en producción el 2026-11-23** (con `apply_migration`; verificada: tabla vacía, RLS con 4 políticas, 3 triggers, 8 CHECK, índice único parcial,
la función del trigger no es ejecutable por clientes y `anon` no lee nada; las 174 legalizaciones intactas). El código se subió a `main` el 2026-11-23 (commit `7f704b6`) y lo publica GitHub Pages. Si algún día se vuelve a
publicar el código sin la tabla, la pantalla funciona igual, pero «Facturado» y «Pendiente» muestran «—» y la pestaña nueva avisa que falta la migración. El asesor de seguridad de Supabase marca `legalizacion_factura_empresa_visible`
como «SECURITY DEFINER ejecutable por `authenticated`», igual que sus hermanas `legalizacion_gastos_visible` y `legalizacion_empresa_restringida`: es a propósito (la política RLS la necesita) y solo responde si el que llama ve esa empresa.

- **Modelo** (`supabase/migrations/legalizacion_gastos_facturas.sql` + `_rollback.sql`): tabla `LegalizacionGastosFacturas` — `Empresa` (nombre completo del holding, como en `LegalizacionGastosEmpresas`, o `TECBIHOL` / `CHIA ABAGO` /
  `MATERIAS PRIMAS`; CHECK), `Numero_Documento` (único por empresa entre vigentes, sin importar mayúsculas), `Fecha_Documento`, `Periodo_Desde` / `Periodo_Hasta` (fechas de las **legalizaciones y envíos** que cubre, no la fecha del
  documento), `Valor` (> 0), `Observacion`, `Causado_Al_Registrar` (lo que el Prorrateo daba para esa empresa y rango al guardar; lo calcula el navegador, NULL si no estaba listo), `Estado` (`Vigente` | `Anulada`) + motivo / quién /
  cuándo. **Nada se borra: se anula** (motivo ≥ 5 caracteres; una anulada no se modifica y libera su número); borrar de verdad solo admin. Sin RPC: la pantalla escribe directo (`apiPost` `guardarLegalizacionFactura` /
  `anularLegalizacionFactura`, `apiGet('getLegalizacionFacturas')` en `shared.js`) y la base hace cumplir las reglas con el trigger `trg_legalizacion_facturas_guard` + CHECKs + índice único parcial. Auditoría estándar.
  - **Permisos (RLS)**: ver = módulo `legalizacion_gastos` o `_aprobar` + empresas que ve (`legalizacion_factura_empresa_visible`: holding = `user_has_company`; los tres grupos externos = quien ve las 5 empresas del holding);
    registrar / editar / anular = `legalizacion_gastos_aprobar` («Conciliar legalización de gastos (registrar facturas)»; el admin pasa siempre; el rol `lector` no) con la misma restricción de empresa. Hoy tienen el permiso
    Carlos Ramirez (solo PARCELAR) y Johana Hernandez (todas). El **cierre de mes no aplica** (registrar una factura no cambia ninguna legalización).
  - **La lista de grupos externos `('CHIA ABAGO','MATERIAS PRIMAS','TECBIHOL')` ya vive en CINCO sitios**: los cuatro de la sección «TECBIHOL en el reparto» + `legalizacion_factura_empresa_visible` y el CHECK de la tabla de facturas.
- **Cuenta** (`js/legalizacion-prorrateo.js`, compartida con el Dashboard; pura, sin DOM): `causadoPorEmpresa(calc)` = gasto por producto + Combustible + Mantenimiento de cada empresa; `sinEmpresaDe(calc)` = Otros + Sin identificar +
  Combustible y Mantenimiento «Sin reparto asignado» (nadie lo recibe: **ninguna factura por empresa lo descuenta**, sigue pendiente hasta asignarle reparto a su legalización); `resumenConciliacion` arma causado / facturado /
  pendiente por empresa. Causado total = Σ empresas + sin empresa = Σ gastos de las legalizaciones (sin las rechazadas), comprobado. Una factura cuenta en un período **solo si su rango cae completo dentro de Desde / Hasta**; las
  que lo cruzan no se descuentan y se avisan (no se prorratea por días). Varias facturas por empresa, incluso cruzadas (complementarias), se suman; `analizarFacturas` marca «⚠ supera lo causado» cuando las vigentes que se cruzan suman más
  que lo causado en el rango unido (tolerancia `FACTURA_TOLERANCIA` = $1; **se avisa y se pide confirmar, no se bloquea**) y «↻ el reparto cambió» si lo causado hoy difiere de `Causado_Al_Registrar`. **Si cambias estas reglas, el
  Dashboard usa la misma función** (`dLegKpiPendiente`).
- **Pantalla** (`legalizacion-gastos.html`, `js/legalizacion-conciliacion.js`): pestaña nueva «🧾 Conciliación contable» (filtros Empresa / Desde / Hasta / Estado / Buscar, «+ Registrar factura», resumen por empresa del período, lista
  ordenable con causado en el rango y diferencia, editar, anular, Excel con hoja «Resumen por empresa»); tarjeta «Conciliación contable del período» en Prorrateo (sigue sus filtros, y su Excel trae la hoja «Conciliación contable»);
  tarjetas de arriba: Total legalizaciones · Valor total · Facturado · Pendiente por conciliar (con «incluye $X sin empresa»), que toman el período de la pestaña activa (Prorrateo o Conciliación contable; vacío en las demás).
  El formulario avisa antes de guardar: causado de la empresa en ese rango, otras facturas que se cruzan y pendiente resultante.
  - **El archivo carga ANTES de `legalizacion-gastos.js`** (ese arranca la carga al final de su archivo y ya llama a estas funciones); solo usa los globales de aquél dentro de funciones. `LG_COLS_FAC` se registra en `LG_SORT_COLS.fac`.
  - El cálculo por empresa usa **todas las legalizaciones** (`prorrateoGrupo` para quien no ve todo por RLS) y luego solo se le muestran sus empresas; «Sin empresa» y los grupos externos solo los ve quien ve las 5 empresas del holding
    (`concVeTodo`). Hasta que cargan los mapas de remisiones (`prorrateoListo`) quien no ve todo ve «…» (con los mapas vacíos todo cae en Sin identificar). Al cambiar legalizaciones o mapas hay que llamar `concInvalidar()`.
- **Se retiró el Conciliar / Rechazar de cada legalización** (nadie lo usó: 0 de 163): bloque «Conciliación» del detalle, `doConciliarLG`, filtros y columnas «Estado» de las listas, de la Vista detallada y de sus Excel, y las tarjetas
  Por conciliar / Conciliadas. **Se conservan**: la función `conciliar_legalizacion_gastos`, las columnas `Estado_Conciliacion` / `Saldo_*` / `Conciliado_Por`… (todo sigue «Por conciliar» y eso sigue habilitando editar y borrar), la acción
  `conciliarLegalizacionGastos` de `shared.js` (sin uso) y el Historial. El **Dashboard**: la tarjeta «Por conciliar» pasó a «Pendiente por conciliar» (misma cuenta); su listado de documentos aún muestra una columna «Estado»
  (hoy «Por conciliar» en todos). Backup (`BACKUP_TABLES`) incluye la tabla nueva.
- Probado: la migración dentro de una transacción revertida contra producción con usuarios reales simulados bajo RLS (Johana, Carlos, contabilidad, lector, editor sin el permiso, cartera sin módulo, admin y `anon`: 40 casos —alta,
  número repetido, CHECKs, nace Vigente, anular con/sin motivo, anulada inmutable, número reutilizable, visibilidad por empresa y por grupo externo, borrar solo admin, auditoría—; después se aplicó de verdad) y la página real
  con arneses de Chrome sin interfaz (Supabase simulado, datos con cifras hechas a mano: 151 comprobaciones en 6 escenarios —admin con alta / duplicado / validaciones / complementaria que supera / editar / anular / períodos que cruzan
  / Excel / orden; con facturas ya cargadas y el Dashboard; sin permiso; usuario de una empresa; de dos empresas; tabla inexistente—). **No se probó con usuarios reales ni con las cifras de producción** (no se midió cuánto de los
  $31,7 M queda «Sin empresa»; se ve en pantalla) ni el Dashboard completo (solo `dLegKpiPendiente`).

## Salidas a producción: tipo de salida (Reenvase / Reetiquetado / Reformulación / …)

**Estado:** migración remota `reenvases_tipo_salida` (`supabase/migrations/reenvases_tipo_salida.sql`) **aplicada el 2026-11-12** y verificada en producción (452 líneas, ninguna sin tipo, sin salidas mezcladas, auditoría intacta,
funciones no expuestas a clientes); va ANTES de publicar `reenvases.js`, `ingresos.js` y `shared.js` (ya piden/escriben `Tipo_Salida`). Rollback: `..._rollback.sql`. Mismo patrón que «Ingresos: tipo de ingreso» (abajo).

- **Siete tipos** (`RE_TIPOS`, `js/reenvases.js`; mismos ids que el CHECK `reenvases_tipo_salida_check`): `REENVASE`, `REETIQUETADO` (cambio de etiqueta/tapa), `REFORMULACION`, `MUESTRAS` (Muestra_Ref o pruebas/laboratorio),
  `TRASLADO_DEVOLUCION` (sin planta y con empresa destino, o notas de devolución/traslado), `OTROS` y `SIN_CLASIFICAR` (histórico sin nota: 43 salidas, todas pendientes; solo se corrige a mano, las nuevas exigen tipo).
  Decisiones del usuario: Reetiquetado y Traslado/devolución con categoría propia; las sin nota quedan «Sin clasificar»; los ingresos de retorno heredan el tipo de su salida.
- **Modelo**: `Reenvases."Tipo_Salida"` (text NOT NULL default `''`); reglas en `_reenvase_tipo_sugerido` (lee las Observaciones de TODAS las líneas de la salida, Remision + Empresa); trigger `trg_reenvases_tipo_defecto`
  (vacío → hereda de otra línea de la misma salida o deduce); relleno del histórico con la auditoría apagada. Probado en transacción revertida contra producción (237 salidas: Reenvase 96, Reformulación 27, Reetiquetado 31,
  Traslado/devolución 24, Muestras 7, Otros 9, Sin clasificar 43; sin tipos mezclados, auditoría intacta, migración dos veces).
- **Herencia hacia Ingresos**: `_ingreso_tipo_sugerido` (ahora STABLE) lee la salida: retorno de una salida REFORMULACION → ingreso REFORMULACION; cualquier otra → REENVASE (Ingresos no tiene «reetiquetado»). La migración corrige
  los ingresos ya vinculados (13 líneas) y el trigger `trg_reenvases_tipo_a_ingresos` mueve los retornos entre REENVASE y REFORMULACION cuando cambia el tipo de la salida, SOLO si seguían con el tipo heredado.
  `ingresos.js`: `ingTipoSugerido(…, tipoSalida)`, `_tipoSalidaDeRef`, `_ingReenvaseTipoSalida`; `getReenvases` pide `Tipo_Salida`.
- **Pantalla**: tarjetas por tipo (salidas, unidades y pendientes de retorno; según los demás filtros y la bodega activa) que filtran la tabla (`setReTipoFiltro`); columna «Tipo» y borde de color (por salidas y por productos);
  filtro `f-tipo`; formulario con «Tipo de salida» obligatorio (`re-tipo`; solo se propone Muestras o Traslado/devolución, lo demás lo elige el usuario; fijo al agregar un producto; oculto al editar una línea);
  **el tipo se cambia desde el detalle para TODAS las líneas** (`editarTipoSalidaReenvase`, shared.js; `guardarTipoSalidaReenvase`). Se quitaron las tarjetas «Con remisión / Sin remisión / Unidades totales».
  La regla JS `reTipoSugerido` y la SQL deben mantenerse iguales (el JS no mira texto).
- Probado con arnés de navegador (Supabase simulado) sobre `reenvases.html` y `ingresos.html` reales: tarjetas, filtros, orden, detalle, clasificar una salida, formulario, alta, agregar producto, edición, camino del JS anterior y herencia.
  No se probó con usuarios reales. `js/ingresos.js`, `js/reenvases.js` y `reenvases.html` tenían además cambios AJENOS sin commit (avisos a contabilidad): separarlos al hacer commit.

## Ingresos: tipo de ingreso (Fabricado / PT proveedor / Reenvase / …)

`ingresos.html` + `js/ingresos.js` distinguen **qué clase de ingreso es**, no solo de dónde viene. Pedido 2026-11-12: separar lo realmente fabricado del producto terminado de
proveedores, los reenvases y el resto. Solo aplica a Ingresos (Kardex, Existencias y Reportes NO leen el tipo).

- **Siete tipos** (`ING_TIPOS`, `js/ingresos.js`; mismos ids que el CHECK de la base): `FABRICADO` (planta propia: Mosquera / Cachipay), `PT_PROVEEDOR` (Carval, **Chia Abago**,
  Germisemillas, Bodega Villeta), `REENVASE`, `REFORMULACION`, `BIDONES_USADOS`, `GRANEL` (destino GRANEL) y `OTROS` (Ecociclus, personas —p. ej. DISNEY CASTELLANOS, JOHN PAEZ—, bodegas,
  retornos de consignación…). Decisiones del usuario: Chia Abago es proveedor de PT; bidones usados y granel son categorías separadas; reformulación tiene la suya; Ecociclus y orígenes
  «otros» van en Otros. Nota: en `shared.js` (`_getCategoria`) Disney C. figura como proveedor de oxicloruro; aquí se dejó en Otros por decisión del usuario.
- **Modelo** (`supabase/migrations/ingresos_tipo_ingreso.sql`, migración remota `ingresos_tipo_ingreso` **aplicada el 2026-11-12**, rollback `..._rollback.sql`; va ANTES de publicar el código, porque `getIngresos` ya pide la columna): `Ingresos."Tipo_Ingreso"`
  (text NOT NULL, default `''`, CHECK con los siete valores). Se repite en todas las líneas del ingreso, como Origen o Responsable. `_ingreso_tipo_sugerido(origen, destino, reenvase_ref, observaciones)`
  guarda las reglas EN LA BASE (orden: vínculo `Reenvase_Ref` → REENVASE; destino GRANEL → GRANEL; planta + «bidones usados» → BIDONES_USADOS; planta + «reformul» → REFORMULACION; planta +
  reenvase/reembase/reempaque → REENVASE; planta → FABRICADO; origen proveedor → PT_PROVEEDOR; resto → OTROS; las reglas por texto solo miran orígenes que empiezan por «planta»). El trigger
  `trg_ingresos_tipo_defecto` (BEFORE INSERT / UPDATE OF `Tipo_Ingreso`) las aplica si el valor llega vacío: así una pestaña con el JS anterior o cualquier otro camino de escritura nunca deja un ingreso sin tipo.
- **Histórico**: la migración rellena lo ya guardado POR INGRESO (mismas columnas con las que agrupa `keyOfIng`, leyendo las Observaciones de todas sus líneas, para que no queden tipos mezclados dentro de un
  ingreso) con los triggers de auditoría apagados, igual que `add_placa_por_linea_mantenimiento.sql`: no genera «modificaciones» falsas. Resultado probado contra producción (transacción revertida, 375 ingresos / 705 líneas):
  FABRICADO 176, REENVASE 98 (68 vinculados + 30 detectados por texto), PT_PROVEEDOR 66, GRANEL 13, OTROS 10, REFORMULACION 9, BIDONES_USADOS 3. **Lo deducido por texto es una sugerencia sobre texto libre**:
  se corrige editando el ingreso («Tipo de ingreso»).
- **Pantalla**: tarjetas por tipo (más «Todos») que cuentan ingresos y unidades según los demás filtros (menos el de Tipo) y al hacer clic filtran la tabla (`setIngTipoFiltro`; segundo clic quita el filtro);
  columna «Tipo» con insignia y borde de color en la primera celda (tabla agrupada y «Vista detallada»); filtro «Tipo» (`f-tipo`, también por texto en «Buscar»); insignia en el encabezado del detalle;
  columna «Tipo» en los dos Excel. Las tarjetas «Planta Mosquera / Planta Cachipay» se quitaron (Origen sigue siendo filtro). `keyOfIng` incluye el tipo: cambiar el tipo de UNA línea la separa del ingreso
  (igual que pasa con Origen o `Reenvase_Ref`).
- **Formulario**: campo obligatorio «Tipo de ingreso» (`ing-tipo`) que se PROPONE solo (`ingTipoSugerido`: vínculo con salida a producción → Reenvase; destino GRANEL → Granel; planta → Fabricado; proveedor → PT proveedor;
  resto → Otros) mientras el usuario no lo toque; al elegirlo a mano, o al editar / agregar un producto a un ingreso que ya tiene tipo, se respeta (`_ingTipoManual`). **La regla de `ingTipoSugerido` (JS) y la de
  `_ingreso_tipo_sugerido` (SQL) deben mantenerse iguales** (el JS no mira Observaciones). `agregarIngreso` / `editarIngreso` (`shared.js`) guardan `Tipo_Ingreso`; en la edición solo si el form lo envía.
  Los PDF de remisión de ingreso no llevan el tipo.
- Probado: la migración dentro de una transacción revertida contra producción (corrida dos veces, auditoría y `modificado_en` intactos, 375 ingresos antes y después, ningún ingreso con tipos mezclados, 19 casos de las
  reglas, trigger con insert sin tipo / tipo explícito / update a vacío, CHECK rechaza valores inválidos) y la pantalla real con un arnés de navegador (`ingresos.html` + `shared.js` + `ingresos.js` con Supabase simulado: 30 comprobaciones
  de tarjetas, filtros, orden, detalle, Excel, formulario, alta, edición, agregar producto, retorno de reenvase y camino del JS anterior). **No se probó con un usuario real contra producción.**

## Remisiones de entrada/salida: aviso SIEMPRE a la contabilidad de la empresa

Toda remisión de ingreso (RE) o salida (RS) de las empresas del holding (PARCELAR, RESO, IASO, IAS, GREEN) que mueve inventario debe llegarle a la contabilidad **de la empresa dueña del consecutivo**
(la sigla del prefijo: `GREEN-RE-0058` → contabilidad de GREEN). Hay 1 usuario `contabilidad` activo por empresa (`usuario_empresas`, RPC `list_contabilidad_por_empresa`). GRANEL no tiene contabilidad:
su remisión va a producción (`NOTIF.resolverProduccion`). Auditoría del 2026-11-12 contra producción: los permisos de `notificaciones` y de Storage dejan enviar a cualquier rol con sesión (el remisionador también);
los huecos estaban en el código de cada módulo.

- **Mecanismo** (`js/notificaciones.js`, no hay trigger en la base salvo para OC): al guardar, el módulo llama a `NOTIF.confirmarEnvioContabilidad(empresa|[empresas], módulo, {empresas})` (diálogo «Guardar y Enviar») y, ya guardado,
  a `NOTIF.enviarPDFContabilidad(doc, meta)`, que además suma la contabilidad de cada empresa de `meta.empresa/empresas` y de la sigla de cada consecutivo de `meta.remisiones/titulo/referencia`. Se omite al propio usuario
  (si la contabilidad es quien guarda no se auto-avisa). El botón manual «📨 Enviar» (`openModalEnviar`) siempre agrega a esa contabilidad y no se puede desmarcar. Las **OC de traslado** avisan por trigger
  (`trg_oc_avisar_contabilidad`, ver su sección): no pasan por aquí.
- **Módulos con aviso al guardar** (`AUTO_CONTAB_MODS`): pedidos, ingresos, devoluciones, cambios, muestras, reenvases y **kardex** (nuevo: remisiones de la bodega NC; `modulo='kardex'` ya estaba en el CHECK de `notificaciones`).
- **Huecos que se cerraron** (2026-11-12; en producción 17 de 19 RE de Reenvases y 3 de Bodega NC no habían llegado a su contabilidad): (1) **Reenvases**: el PDF automático solo llevaba la RS; ahora lleva RS + RE
  (`_reDocContabilidad`) y la confirmación incluye la empresa destino. (2) **Kardex → Bodega NC** (ingreso/salida NC): antes solo descargaba el PDF; ahora confirma y envía (`_ncEnviarContabilidad`); un registro histórico
  no avisa. (3) **Devoluciones, «Tramitar» masivo**: antes no avisaba; ahora confirma una vez y envía un PDF por devolución a la contabilidad de SU empresa (`_devEnviarContabilidad`). (4) **Editar** un Ingreso, un Reenvase o un
  registro NC que genera o cambia una remisión: ahora envía (sin diálogo previo; el aviso lo da el toast). (5) **Fallos silenciosos**: los `catch` de los envíos solo dejaban un `console.error`.
- **Los fallos ya no se pierden**: `NOTIF.falloEnvio(e, botón)` y las alertas de `enviarPDFContabilidad` dejan una **franja roja** fija abajo (`#notif-alertas`, se cierra a mano), porque el toast (`#toast`, uno solo) lo pisaba
  el «✅ guardado» siguiente. Se avisa (sin frenar el guardado, la remisión ya existe) cuando: la consulta de contabilidad falla (se reintenta una vez), una empresa del holding no tiene contabilidad activa
  (`resolverContabilidad` devuelve `sinContab`), el PDF no se puede armar, o solo llegó a parte de los destinatarios. Los módulos ya no exigen `contabIds.length` para enviar: si la consulta falló al confirmar,
  se vuelve a resolver al enviar.
- **Corrección de paso**: `editarReenvase` guardaba `Remision_Destino = ''` porque el formulario no la enviaba (borraba la RE existente al editar una línea); `saveReenvase` ahora manda la del formulario.
- **Pendiente / fuera de alcance**: el aviso sigue siendo del navegador (si se cierra la pestaña entre guardar y enviar, no sale; se reenvía con «Enviar»); no se avisó retroactivamente de las ~23 remisiones que ya habían quedado sin aviso
  (Reenvases RE, Bodega NC, algunas de Ingresos/Devoluciones anteriores al 1-oct); las cargas históricas no avisan (no afectan existencias).
- Probado con un arnés de navegador sobre los archivos reales (`with(scope)` con Supabase, PDF y DOM simulados; 85 comprobaciones): `NOTIF` (reintento, sin contabilidad, contabilidad = quien guarda, externas, fallo parcial/total,
  franja persistente) y el alta/edición de Reenvases, Ingresos, Bodega NC y el trámite masivo de Devoluciones (confirmación única, un PDF por devolución a su empresa, envío caído, cancelar). **No se probó con usuarios reales ni contra Storage real.**

## Devoluciones y Cambios: la solicitud va en el PDF automático a contabilidad

Caso 2026-12-02: a Karol Quiroga (contabilidad PARCELAR) le llegó la PARCELAR-RE-0143 (devolución #28, AGROVERT SAS) **sin la solicitud**. No era un fallo puntual. Desde el 3 de agosto
la solicitud solo iba en el botón manual «📨 Enviar Ingreso / Salida» del detalle. El envío automático (agregado el 28 de agosto) armaba solo las remisiones, en Devoluciones y en Cambios.
Ahora los envíos automáticos agregan la solicitud **al final, después de las remisiones**, igual que el botón manual (mismo número de páginas, comprobado):

- **Devoluciones** (`js/devoluciones.js`, helper `_devAgregarSolicitudPDF(doc, head, lines)` que reutiliza `_dataDevSolicitud`). Aplica en tres envíos:
  - «✓ Tramitar y enviar» (`saveTramitarDev`): la solicitud incluye las líneas agregadas en el trámite, que quedan como parte de la devolución.
  - El «Tramitar» masivo (`_devEnviarContabilidad`, parámetro nuevo `solicitud` = `devLineasBase(key)`): un PDF por devolución, cada uno con SU solicitud.
  - La remisión adicional de «Reabrir» (`guardarReabrirDev`).
- **Cambios de Mercancía** (`js/cambios.js`, `saveGestionarCam`): **cada pasada** de «Gestionar» lleva la solicitud OP-PDC-FO11 (decisión del usuario), con el estado que deja esa pasada.
  `exportarCamSolicitudPDF` acepta `opts.ctx` (`{head, lines, cambiar, entregar}`) para armarla fuera del detalle; sin `ctx` sigue usando el cambio que se está viendo.
- **Si la solicitud no se puede armar, la remisión sale igual**, sola y sin hoja en blanco: el error queda en la consola y no se reporta como fallo de envío. El título y la referencia del aviso no cambiaron.
- **Fuera de alcance**:
  - El envío automático de Cambios sigue sin las remisiones de traslado de las OC: el botón manual sí las incluye.
  - No cambió la remisión de ingreso de una devolución de muestra (`muestras.js`).
  - No se reenvió nada de lo ya enviado. La solicitud de algo anterior se manda con «📨 Enviar Ingreso» o «📨 Enviar Solicitud» del detalle.
- Probado con un arnés de navegador sobre la página real `devoluciones.html` y los `shared.js` / `pdf-remision.js` / `existencias.js` / `devoluciones.js` / `cambios.js` reales, con Supabase simulado: 36 comprobaciones. Cubre:
  - El caso de Karol y la paridad de páginas con el envío manual.
  - Ingreso + salida con una línea agregada en el trámite; trámite masivo de dos devoluciones; remisión adicional.
  - Cambio con ENTREGAR (solo ingreso, parcial) y cambio solo CAMBIAR en dos pasadas.
  - Falla al armar cada solicitud; la solicitud del detalle sin `ctx`.

  La versión anterior, con el mismo arnés, da 13 de 31 (sin solicitud). **No se probó con usuarios reales ni contra Supabase / Storage reales.**

## Bodegas satélite / consignación: inventario propio por bodega (piloto IASO)

**Estado (2026-11-17): MIGRACIONES APLICADAS EN PRODUCCIÓN y código publicado en `main`; las 3 bodegas del piloto ya están habilitadas (`BodegaConfig`, corte 2026-10-01). La prueba guiada se CERRÓ el 2026-11-18 (ver al final de esta sección): hoy no hay usuarios de bodega ni movimientos.** Las 5 migraciones se aplicaron
con `apply_migration` unas horas DESPUÉS de publicar el código (hasta entonces el Backup mostraba error en las tablas nuevas); después se aplicaron un 6.º ajuste menor (`bodega_satelite_search_path`: `search_path` fijo en 3 helpers puros, por un aviso del
análisis de seguridad) y un 7.º (`bodega_satelite_usuarios_panel`, ver la regla 8). Tras aplicar se repitió en producción un recorrido completo con las funciones reales (revertido): administración, aislamiento, conteo inicial, recibir con diferencia + aviso, salida y anulación, traslados entre bodegas
(enviar/cancelar/recibir, otra empresa rechazada); `_kx_movs` quedó idéntico (4844 filas / 12958) y los contadores `id` se reiniciaron a 1. Alcance acordado: fases 0 (fundaciones) + 1 (núcleo) + 1b (traslados entre bodegas);
**sin** fase 2 (solicitudes de muestra/cambio/devolución a la principal) ni fase 3 (supervisión en la principal más allá de la pestaña «Gestión»). **Piloto: IASO — Bodega COATOL (Chicoral), Bodega COATOL (Ibagué) y Bodega ESPINAL**
(ids 1, 4 y 5 de `BodegasConsignacion`; COATOL está dos veces en el catálogo, misma empresa y nombre, distinto municipio: códigos `COATOL-CHICORAL` y `COATOL-IBAGUE`).

- **Idea**: cada bodega habilitada lleva su **libro propio** (tablas `Bodega*`) y sus usuarios son, normalmente, cuentas de Auth **sin fila en `usuarios`** (también puede serlo una cuenta del panel, regla 8; `get_user_role()` es NULL → las políticas de la principal les niegan todo; comprobado en
  producción: solo leen `empresas`). Nada de `_kx_movs`, `get_saldos_holding`, Kardex, Existencias, Dashboard ni Reportes lee las tablas `Bodega*` (comprobado: `_kx_movs` idéntico antes/después de un guion completo, 4844 filas).
  Las tablas **no tienen políticas de escritura** (solo SELECT para admin, para Backup): se escribe SOLO por RPC `SECURITY DEFINER` (guarda `_bodega_acceso` + `pg_advisory_xact_lock` por bodega).
- **Migraciones** (`supabase/migrations/bodega_satelite_*.sql`, cada una con `_rollback.sql`; aplicar con `apply_migration` ANTES de publicar el código, EN ESTE ORDEN): `tablas` → `avisos` (amplía `notificaciones_modulo_check` con `'bodegas'`,
  único objeto existente que toca) → `nucleo` → `traslados_bodega` → `admin` (→ `search_path` → `usuarios_panel`). Tablas: `BodegaConfig` (código + `fecha_corte`), `BodegaUsuarios`, `BodegaUsuarioBodegas`, `BodegaConsecutivos`, `BodegaConteos`, `BodegaConteoLineas`,
  `BodegaTraslados`, `BodegaMovimientos` (libro; el signo sale del tipo; nada se borra, se anula; un trigger impide editar/borrar). Probadas contra producción en **transacciones revertidas** (usuario de bodega y admin simulados con
  `request.jwt.claims`): ~120 comprobaciones (idempotencia, restricciones, aislamiento, cada RPC, traslados en tránsito/cancelación/diferencia, permisos, la principal intacta). Los rollbacks se comprobaron solo de forma estática (cada
  `DROP FUNCTION` coincide con una función creada), **no ejecutados**.
- **Reglas que NO son obvias**: (1) los traslados de la principal se leen de `Pedidos` con el MISMO criterio que `_kx_movs` (`Remisiones` = `REMISION|cant|fecha` separadas por coma, `Historico` ≠ true, `Estado_2` ≠ 'Anulado' —no `Estado`,
  que vale `recibido`—, fuera de `RemisionesAnuladas`) y solo cuentan las remisiones **posteriores** a `fecha_corte` (las anteriores se asumen dentro del conteo); (2) clave del saldo = **producto normalizado sin mayúsculas** (el maestro
  solo tiene el nombre; `Pedidos.Presentacion` viene escrita de varias formas) y el nombre visible es el del maestro (`_bodega_nombre_canonico`); (3) cantidades **enteras**; (4) el conteo **inicial** debe tener la fecha de corte de la
  bodega y bloquea salidas/traslados hasta aplicarse (recibir de la principal sí se puede antes); (5) recibir con diferencia exige observación y avisa a la principal (campanita: admin + contabilidad de la empresa; `NOTIF.destino`
  abre `bodegas-consignacion.html?tab=gestion`); `ENTRADA_TRASLADO*` admiten cantidad 0 (línea que no llegó); (6) un traslado entre bodegas solo dentro de la **misma empresa** (función + trigger), en tránsito hasta que el destino confirma,
  bloqueo de ambas bodegas en orden de id; (7) no se anulan `SALDO_INICIAL`, `ENTRADA_TRASLADO` ni movimientos con traslado (se corrigen con conteo/ajuste o «Cancelar traslado»); (8) **una cuenta del panel principal (p. ej. un comercial) SÍ puede
  ser también usuario de bodega con su MISMA cuenta** (requisito de negocio del 2026-11-17): `_bodega_acceso` solo mira `BodegaUsuarios`/`BodegaUsuarioBodegas`, nunca el rol, y vincularla no cambia nada de su acceso al panel (comprobado con un
  comercial real en transacción revertida: mismos pedidos visibles y mismo rol; desactivarle el acceso a bodega tampoco le quita el rol). Lo que se protegía con la regla anterior («solo cuentas sin rol») era a la inversa —un usuario SOLO de bodega al que luego den un rol del panel vería la principal—,
  por eso ahora Gestión muestra la columna «Cuenta» («Solo bodega» o «Panel: <rol>»). Migración `bodega_satelite_usuarios_panel` (parte 7; antes `bodega_admin_guardar_usuario` rechazaba esas cuentas): **APLICADA en producción el 2026-11-17** y verificada ahí
  en una transacción revertida con un comercial real (16 comprobaciones: buscar/listar con `rol_panel`, correo que no corresponde a la cuenta, uid inexistente, bodega no habilitada, vincular a 2 bodegas, el comercial solo ve esas 2 y no puede usar las RPC de admin ni autoasignarse otra, desactivado queda sin acceso a bodega y conserva su rol).
  `bodega_admin_guardar_usuario` exige que el correo escrito coincida con el de la cuenta de Auth. La app de bodega la usan igual: entra por `bodega-login.html` con su misma contraseña (sesión aparte de la del panel). Rollback: `..._usuarios_panel_rollback.sql` (si ya hay cuentas del panel vinculadas, desactivarlas antes).
- **Frontend**: `bodega-login.html`, `bodega-recuperar.html`, `bodega-satelite.html` + `js/bodega-satelite.js` (Existencias · Por recibir · Traslados entre bodegas · Salidas con PDF `BOD-<COD>-RS-0001` · Conteos y ajustes · Movimientos con Excel),
  `js/bodega-auth.js`, `js/bodega-cliente.js`. **No cargan `auth.js`** y usan un cliente Supabase con otra clave de sesión (`sb-bodega-auth`): `shared.js` crea `_sb` con la clave por defecto, la MISMA del panel principal (mismo origen), y
  `auth.js` hace `signOut()` global a cualquier cuenta sin fila en `usuarios` → sin clave propia las dos apps se cerrarían la sesión entre sí. `bodega-cliente.js` envuelve `supabase.createClient` (va entre la librería y `shared.js`).
  La app nunca cierra sesión por su cuenta si la cuenta no es de bodega (solo avisa); cerrar sesión es `scope:'local'`. Reutiliza `generarRemisionPDF` sin modificarlo. En `bodegas-consignacion.html` hay una pestaña NUEVA **«Gestión de bodegas
  satélite»** (solo admin: habilitar bodega con código y fecha de corte; crear/editar usuarios de bodega: cuenta NUEVA = Edge Function `create-user` + `bodega_admin_guardar_usuario` (pide contraseña temporal); cuenta YA EXISTENTE —incluida una del panel— = se busca por correo, se pide confirmación y se vincula sin
  contraseña); las 3 pestañas anteriores no cambiaron.
  Otros archivos tocados: `js/notificaciones.js` (ruta del módulo `bodegas`; subir su `?v=` en las 24 páginas que lo cargan) y `js/backup.js` (las tablas `Bodega*`).
- **Disponible al elegir el producto** (pedido 2026-11-26, durante la prueba guiada): en los editores que sacan de la existencia (`soloStock`: Salidas, Traslados entre bodegas, Devolución a la principal y Muestra
  «del stock de la bodega») el rótulo «Producto» muestra «· Disponible: N ud» en cuanto el texto coincide con un producto de la existencia (`bsDispHint`, evento `ln-prod`), con N = existencia − lo ya agregado a esa
  misma lista (`bsDisponibleLista`; si ya hay, lo dice: «existencia 14, ya agregaste 3»), y lo pone como `max` de la cantidad. «Agregar» ya no deja pasar de ese disponible (antes agregaba la línea en rojo y frenaba
  al guardar con `bsValidarExistencia`, que sigue igual, como la RPC). No aplica a conteos, cambios ni a la muestra que despacha la principal. Solo pantalla, sin migración.
  **Mientras se escribe** (2.ª versión, `?v=20261126b`, tras «no me aparece» en la prueba guiada: solo salía con el nombre exacto, y quien escribe unas letras o elige con el teclado no lo veía) muestra el disponible de los productos
  con existencia que contienen todas las palabras escritas, sin tildes ni mayúsculas (`bsCoincidenStock`; hasta 3, «+N más»; «Ningún producto con existencia coincide» si no hay), y **Enter** en «Producto» con una sola
  coincidencia completa el nombre y pasa a la cantidad (antes Enter intentaba agregar con el nombre a medias y salía «Elige un producto de la lista»).
  Probado con un arnés de navegador sobre la página real y Supabase simulado (Salidas, Traslados, Devolución, Muestra del stock y de la principal, Cambio, Conteo; tope con la lista; agotado; 375 px sin desborde).
- **Entrada desde el login del panel** (`login.html`, función `irABodegaSiAplica`; 2026-11-17): un usuario de bodega tiende a escribir su correo en el login de siempre, y `index.html` (`auth.js`) le cerraba la sesión (global) por no tener fila en
  `usuarios` (caso de prueba3/prueba4: login 200 y `logout?scope=global` 1–5 s después). Ahora, tras el login correcto, `login.html` consulta `usuarios` (misma consulta que `auth.js`, `activo = true`) y, **solo si no hay fila**, llama a
  `bodega_mi_contexto`; si la cuenta es usuaria activa de alguna bodega, cierra la sesión del panel (scope **local**), abre la de bodegas con las mismas credenciales (cliente con `storageKey 'sb-bodega-auth'`) y navega a `bodega-satelite.html`
  (si ese 2.º login falla, a `bodega-login.html`). Cualquier error o duda deja el flujo de siempre (`index.html`). **Una cuenta con fila activa en `usuarios` entra al panel aunque también sea de bodega**: esas cuentas (p. ej. un comercial) siguen
  entrando a la app de bodegas por `bodega-login.html` (no hay aún un acceso desde el inicio del panel). Costo para todos: una consulta extra a `usuarios` en cada login. Probado con un arnés de navegador sobre el `login.html` real
  (`shared.js`/`auth.js` reales, librería simulada; 9 casos: panel, solo bodega, panel+bodega, ninguno, panel inactivo + bodega, 2.º login fallido, RPC o consulta con error, contraseña incorrecta). Con Supabase real no se probó el flujo completo
  (sí la consulta y la RPC, por separado, con las cuentas de prueba simuladas bajo RLS).
- **Pasos manuales al activar** (1 y 2 YA HECHOS el 2026-11-17): (1) aplicar las migraciones; (2) publicar el código; (3) en Supabase Auth → URL Configuration agregar a las redirecciones permitidas `…/bodega-recuperar.html` (sin eso el correo de recuperación
  no vuelve a la app); (4) Gestión: habilitar las 3 bodegas con la fecha del conteo físico y crear sus usuarios; (5) cada bodega aplica su conteo inicial; (6) probar con un usuario REAL (no se hizo).
- **Probado en navegador** con Supabase simulado sobre las páginas reales (≈75 comprobaciones: recibir con diferencia, salidas + PDF + anular, traslados + cancelar, conteos inicial y periódico, Kardex y Excel, escape de HTML,
  cuenta de la principal sin acceso y sin cerrarle la sesión, login, gestión, móvil 375 px sin desborde). **No se probó**: con usuarios reales ni contra el Supabase real, el correo de recuperación, el aspecto del PDF a ojo (solo que se genera:
  3 páginas), el flujo completo `create-user`, concurrencia real (dos usuarios a la vez; el bloqueo se razonó y se probó el orden de ids, no la carrera).
- **Pendiente / fuera de alcance**: **«Paso 0» de endurecimiento DE LA PRINCIPAL aplazado** (decisión del usuario, 2026-11-17): hay funciones `SECURITY DEFINER` de `public` sin guarda de rol y dos políticas INSERT sin rol
  (`notificaciones`, `audit_log`) que una cuenta sin fila en `usuarios` aún puede usar; el aislamiento de LECTURA ya funciona sin tocarlas. Antes de aplicarlo hay que ver si el panel de Chía Abago (otro repo, esquema `abago`, mismas cuentas sin
  fila en `public.usuarios`) las usa. Tampoco hecho: avisos por correo (la fase 2 —solicitudes, devolución a la principal y existencias por bodega— está construida pero NO aplicada: ver más abajo),
  conciliar contra ventas, valorización contable del stock de las satélites (hoy fuera de todo reporte), y bloquear en el catálogo el cambio de empresa de una bodega ya habilitada. Hallazgo preexistente confirmado:
  `rebuildConsecs` (`pedidos.js` ~1243) no copia `Bodega_Consignacion_Id` al reabrir un traslado (la base lo conserva por `COALESCE` en `editar_pedido_completo`).

### Fase 2: solicitudes a la principal, devolución y existencias por bodega (2026-11-18)

**Estado (2026-11-18): APLICADA EN PRODUCCIÓN y publicada en `main` (commit `1e57500`).** Migración `supabase/migrations/bodega_satelite_solicitudes.sql` (+ `_rollback.sql`), aplicada con `apply_migration` (versión remota `bodega_satelite_solicitudes`) unos minutos DESPUÉS de publicar el código:
mientras tanto la app de bodega no cargaba (`bodega_solicitudes` no existía). Hoy no hay datos de la fase 2 (0 solicitudes) y falta asignar el módulo `bodegas_consignacion` a quienes atienden. Alcance decidido por el usuario: muestras, cambios y devoluciones como **solicitudes que atiende la principal**; la muestra sale de la principal
o del stock de la bodega (a elección de la bodega); atienden quienes ya manejan Muestras/Devoluciones; y la pestaña «Existencias por bodega» en la principal. Sigue sin haber apartados ni bodega de no conformes.

- **Modelo**: `BodegaSolicitudes` (consecutivo `BOD-<COD>-SM|SC|DV-n`; tipos MUESTRA / CAMBIO / DEVOLUCION). Estados: MUESTRA y CAMBIO `Pendiente → En proceso → Atendida | Rechazada` (la bodega solo cancela desde `Pendiente`); DEVOLUCION `En tránsito → Recibida | Recibida con diferencia`
  (se cancela solo en tránsito). Un CHECK liga tipo y estado. Series nuevas `SM` y `SC` en `BodegaConsecutivos` (`DV` ya existía). `BodegaMovimientos.solicitud_id` + tipo nuevo `SALIDA_MUESTRA`; un CHECK exige que `SALIDA_MUESTRA` y `SALIDA_DEVOLUCION_PRINCIPAL` cuelguen de una solicitud (y solo ellos);
  `fn_bodega_mov_guard` ahora protege también `solicitud_id`. Se escribe solo por RPC `SECURITY DEFINER`, como el resto de las tablas `Bodega*`.
- **Reglas de stock**: la muestra *despachada por la principal* y el **cambio no mueven** el stock de la bodega (el producto defectuoso nunca entra al saldo). La muestra *del stock de la bodega* **baja al registrarse** (exige conteo inicial, fecha ≥ corte y existencia suficiente) y se **reintegra** —se anulan sus movimientos— si la
  principal la rechaza o la bodega la cancela. La devolución **baja al registrarse** y queda «En tránsito»; confirmarla en la principal **no mueve nada** (el Ingreso lo registra la principal a mano en Ingresos); cancelarla en tránsito reintegra. Los movimientos de una solicitud no se anulan sueltos
  (`bodega_anular_movimiento` los rechaza). Un cambio lleva líneas «DEVUELVE» (con lote/vencimiento) y, opcionalmente, «REEMPLAZO».
- **RPC**: de la bodega `bodega_crear_solicitud` (MUESTRA|CAMBIO), `bodega_registrar_devolucion` (documento y PDF `BOD-<COD>-DV-n`), `bodega_cancelar_solicitud`, `bodega_solicitudes`; `bodega_existencias` ahora devuelve también `en_transito_devolucion`. De la principal `bodega_principal_permisos`,
  `bodega_solicitudes_principal`, `bodega_solicitud_atender` (`EN_PROCESO` | `ATENDIDA` | `RECHAZADA` para muestra/cambio; `RECIBIDA` | `RECIBIDA_DIF` para devolución; `ATENDIDA`/`RECIBIDA` exigen la referencia del documento de la principal, `RECHAZADA`/`RECIBIDA_DIF` exigen un texto) y `bodega_supervision_resumen`
  (solo lectura). `bodega_solicitud_atender` solo cambia el estado de la solicitud (y reintegra la muestra rechazada): **no escribe nada en Muestras, Cambios ni Ingresos**.
- **Quién ve y quién atiende** (decisión del usuario, 2026-11-18): *ver* (bandeja y existencias, solo lectura) = rol admin/editor/contabilidad/gerente_iaso/remisionador/lector con el módulo `bodegas_consignacion` y la empresa de la bodega (`_bodega_principal_ver`). *Atender* = admin, o rol
  editor/contabilidad/gerente_iaso/remisionador con `muestras_aprobar` + (`muestras` para MUESTRA, `devoluciones` para CAMBIO y DEVOLUCION) + la empresa de la bodega (`_bodega_principal_atiende`); en IASO hoy son contabilidad, la gerencia y el remisionador. **Esas personas necesitan además el módulo
  `bodegas_consignacion`** para entrar a las pestañas (hoy solo lo tiene el admin y las cuentas de prueba): asignarlo desde Usuarios. Un comercial que también es usuario de bodega **no** ve la bandeja de la principal (su rol no está en la lista).
- **Avisos**: `_bodega_avisar_solicitud` (campanita, módulo `bodegas`) al administrador y a los atendedores de ese tipo y empresa, al crear una solicitud/devolución y al cancelarla. **La bodega no recibe avisos** (no tiene campanita): ve el estado y la respuesta en su pestaña. `NOTIF.destino` abre `?tab=solicitudes` cuando
  la referencia es `BOD-…-SM|SC|DV-n` (y `?tab=gestion` para lo demás); se subió el `?v=` de `notificaciones.js` en las 24 páginas. **Ojo al probar**: tanto `_bodega_avisar` (recepción con diferencia; ya restaurada: administradores + contabilidad de la empresa) como `_bodega_avisar_solicitud` avisan a personas reales de la principal (en IASO, contabilidad, la gerencia y el remisionador):
  cualquier recepción con diferencia o solicitud que se cree (también de prueba) les llega. Avisarles antes de hacer pruebas.
- **Pantallas**: app de bodega, pestaña «📨 Solicitudes» (formularios de muestra con origen principal/stock de la bodega, de cambio con lote y reemplazo, y de devolución con PDF; historial con filtros, detalle y cancelar; tarjeta «Solicitudes abiertas» y tabla de devoluciones en tránsito en Existencias; `SALIDA_MUESTRA` en Movimientos).
  El editor de líneas se generalizó (`bsOptsLista`, columna extra de lote). Principal, `bodegas-consignacion.html`: pestañas «📨 Solicitudes de bodegas» (bandeja con contador, modal para atender con guía a Muestras / Devoluciones y Cambios / Ingresos) y «📦 Existencias por bodega» (resumen, detalle por bodega y Excel);
  se muestran según `bodega_principal_permisos`. `backup.js` incluye la tabla nueva.
  **Modal para atender (2026-11-26, tras la prueba guiada: al rechazar pedía «Referencia en la principal» y confundía)**: primero se elige la acción con botones de opción («▶ La estoy gestionando» solo si está Pendiente, «✅ Ya la atendí», «✖ Rechazarla»;
  en devoluciones «✅ Llegó completa» / «⚠️ Llegó con diferencia») y `bcSolAccion` muestra SOLO el dato de esa acción con su rótulo: consecutivo en Muestras / en Devoluciones y Cambios (atendida, obligatorio), remisión de entrada en
  Ingresos (recibida, obligatoria; con diferencia, opcional), motivo del rechazo / diferencia (obligatorios) o un comentario opcional para la bodega. Un único botón cambia de texto y color; la referencia de un campo oculto no viaja. Las
  reglas siguen siendo las de `bodega_solicitud_atender` (sin cambios en la base). Probado con un arnés de navegador (Supabase simulado: las 5 acciones, validaciones y lo que se envía).
- **Probado**: la migración aplicada dos veces y 55 comprobaciones en una transacción revertida contra producción con usuarios reales simulados (bodega, contabilidad con y sin el módulo, gerencia, editor sin `muestras_aprobar`, contabilidad de otra empresa, comercial que es también de bodega, admin; `_kx_movs` y Pedidos idénticos
  antes y después); el rollback (deja las funciones con el mismo md5 que producción); y unas 60 comprobaciones de pantalla en el navegador con Supabase simulado (flujos de la bodega y de la principal, permisos sin acceso / solo lectura / atiende, móvil de 375 px sin desborde, y regresión de Salidas y Movimientos).
  **Aplicada en producción el 2026-11-18** y verificada ahí: objetos, permisos (las 8 funciones públicas solo para `authenticated`, las 7 internas para nadie, la tabla solo la lee el admin y nadie escribe directo) y una prueba humo revertida (muestra del stock + cancelación,
  permisos de admin y de contabilidad, supervisión; `_kx_movs` y Pedidos idénticos y 0 filas de la fase 2 al terminar). **No se probó**: con usuarios reales desde el navegador, el aspecto del PDF de la devolución a ojo, ni la campanita en vivo con los avisos nuevos.
- **Fuera de alcance de la fase 2**: adjuntos (fotos/PDF) en la solicitud, PDF de la muestra que sale del stock, enlazar una salida de reemplazo con su solicitud de cambio, avisos a la bodega, recepción de la devolución por líneas, y lo que ya estaba pendiente (Paso 0, correo, valorización contable).

### Cierre de la prueba guiada (2026-11-18)

Con el visto bueno del usuario se cerró la prueba y las bodegas quedaron listas para empezar de cero:
- Se vació el libro y lo que colgaba de él (movimientos, conteos y sus líneas, traslados, solicitudes, series, usuarios de bodega y sus asignaciones) con `TRUNCATE … RESTART IDENTITY`: los `id` y las series `BOD-…` vuelven a empezar en 1.
  **Se conservó `BodegaConfig`**: las 3 bodegas siguen habilitadas con su código y su fecha de corte 2026-10-01. Esa fecha es la de la prueba; como no hay conteo inicial aplicado, el admin puede cambiarla (y el código) desde «Gestión» antes de empezar de verdad
  (una vez aplicado el conteo inicial ya no se puede).
- Se borraron de Auth las 2 cuentas creadas solo para la prueba (no eran del panel ni habían dejado filas en otras tablas). La cuenta del panel que se había vinculado a las bodegas (un comercial) **no** se borró: solo perdió el vínculo.
  También se borraron los avisos del módulo `bodegas`; `audit_log` se dejó intacto (34 filas de las tablas `Bodega*`: historial de lo hecho en la prueba).
- `_bodega_avisar` se restauró a su definición original (administradores + contabilidad de la empresa); durante la prueba estaba limitada al administrador.
- Siguen pendientes para empezar de verdad: fijar la fecha de corte real de cada bodega, crear sus usuarios, aplicar el conteo inicial, asignar `bodegas_consignacion` a quienes atienden y agregar `…/bodega-recuperar.html` a las redirecciones de Supabase Auth.

### Prueba completa con usuarios reales (2026-11-25/26) — cerrada

Segunda prueba guiada, ahora de punta a punta con dos cuentas de prueba reales en el navegador (el usuario operó; las comprobaciones se hicieron en la base después de cada fase) y la fase 2 incluida. Durante la prueba los
avisos (`_bodega_avisar` y `_bodega_avisar_solicitud`) llegaron SOLO al administrador; al cerrar se restauraron a su definición original (md5 idéntico).

- **Fases y resultado (todas bien)**: A cuentas (sin fila en `usuarios`, bodegas correctas; simuladas en la base ven 0 filas de las tablas de la principal); B acceso por `bodega-login.html` y por `login.html` (redirige a la app de
  bodegas), aislamiento; C recibir (la remisión anterior al corte no se ofrece; recepción con diferencia + aviso) y conteo inicial; D salidas con PDF, rechazos, anulación con motivo, el número anulado no se reutiliza; E traslados entre
  bodegas (envío, cancelación en tránsito, recepción con diferencia + aviso); F solicitudes (muestra del stock y de la principal, cambio, devolución con PDF, cancelación, rechazo con reintegro, atención desde el panel); G conteo
  periódico con borrador, ajustes, anulación de un ajuste, filtros y Excel. La principal no recibió nada: ningún registro de `audit_log`, `Pedidos` ni `notificaciones` de las cuentas de prueba fuera de las tablas `Bodega*`, y
  `_kx_movs` sin documentos `BOD-`/`CONTEO-`.
- **Mejoras publicadas durante la prueba**: el «Disponible» al elegir/escribir el producto (commits `0a5522b` y `491f0ca`) y el modal para atender solicitudes por acción (`e6ed528`); ver sus notas arriba.
- **Hallazgos, ya corregidos (2026-11-26, `bodega-satelite.js?v=20261126c`)**: (1) aplicar el **conteo inicial** abre primero «Revisa el conteo inicial antes de aplicarlo» (`bsResumenInicialHtml`): fecha, productos y
  unidades, tabla producto por producto (los de cantidad 0 en gris, «no se registra») y aviso de revisar la presentación; el botón es «Está correcto: aplicar» y «Cancelar» vuelve al editor sin guardar (en la prueba se había
  elegido «AJO AJI ORTIGA X BIDON 20 LITROS» en vez de «X LITRO»); (2) «Nueva salida» y la devolución ya no dicen un «-0001» fijo: muestran la serie y el **último número emitido** (`bsSerieTxt`, desde los movimientos
  cargados, que incluyen anulados; a propósito no se anuncia «el siguiente», que otro usuario de la bodega podría tomar); (3) la guía de uso (Claude Doc y su Word) ya dice que un **traslado entre bodegas exige el conteo
  inicial en ORIGEN y DESTINO** (regla de `bodega_crear_traslado_bodega`; la pantalla muestra el destino deshabilitado «— sin conteo inicial»), con una pregunta frecuente nueva, y que recibir de la principal sí se puede antes.
  Probado con un arnés de navegador (Supabase simulado: resumen, cancelar sin guardar, aplicar, serie con anulados y con número 10 > 2, bodega sin documentos).
- **No se probó**: el correo de recuperación (las cuentas eran de correos ajenos), los avisos a la contabilidad real, el celular.
- **Cierre (con OK del usuario)**: vaciadas con `TRUNCATE … RESTART IDENTITY` las tablas `Bodega*` salvo `BodegaConfig` (3 bodegas habilitadas, corte provisional 2026-10-01, sin conteo inicial), borradas las 2 cuentas de prueba de
  Auth y los avisos `bodegas`; `audit_log` conservado (127 filas de las tablas `Bodega*` en total).

## Bandeja de notificaciones (`notificaciones.html`): Nicolle Pardo ve solo lo recibido

Caso 2026-11-19 (Nicolle Pardo, rol `cartera`): su bandeja mostraba 46 filas (15 recibidas + 31 que ELLA envió a otros) y 21 salían como «Nueva» (el estado del destinatario, que ella no puede
marcar: los botones ✓ y las casillas son solo de admin), mientras la campanita le marcaba 0. Los avisos que le **llegan** eran todos correctos (10 «Pedido por aprobar (cliente nuevo)» + 4 «Cliente nuevo»
informativos de PARCELAR + 1 «SM-5 aprobada»); el defecto era solo lo que mostraba la página.

- **Regla** (`loadInbox`, `js/notificaciones-page.js`): el admin ve todo (menos lo dirigido a administradores, que oculta `applyFilters`/`renderStats`); **los usuarios de `SOLO_RECIBIDAS_IDS` (hoy solo Nicolle Pardo, por pedido del usuario) ven solo `para_usuario_id = él`**;
  **todos los demás siguen como siempre: `para = él OR de = él`** (commit `9909c5c`, «ver enviadas y recibidas»), o sea que también ven lo que enviaron.
  Para Nicolle coincide con la campanita (`NOTIF.loadUnread`) y con el filtro de Realtime de la misma página. Para sumar a otra persona basta agregar su id (columna `id` de `usuarios`) a `SOLO_RECIBIDAS_IDS`
  (la lista lleva el uuid, no el correo, porque el JS es público). Ojo: otros usuarios no admin con avisos enviados (comerciales, gerencia) tienen el mismo síntoma de «Nueva» ajenas; no se tocaron porque el pedido fue solo para Nicolle.
- **La base no cambió**: la política `notif_select_own` sigue dejando leer filas donde el usuario es remitente (hace falta para insertar y releer lo suyo); el filtro es del cliente. Nicolle ya no
  tiene dónde ver lo que envió. Quienes reciben los avisos de «cliente nuevo» (`find_aprobadores_cliente_nuevo`: usuarios activos con rol `cartera` o `admin`; el informativo, solo `cartera`)
  no dependen de la empresa, por lo que hoy Cartera los recibe de todas.
- Probado con un arnés de Chrome sin interfaz sobre el `notificaciones-page.js` real con Supabase simulado (Nicolle: 15 de 15, 0 no leídas, sin enviadas ni ajenas; admin: sin cambios; otro usuario no admin: recibidas + enviadas, como antes).
  No se probó con la sesión real de Nicolle.

## Campanita de notificaciones: contador y lista con TODAS las no leídas

Caso 2026-11-23 (Sharon Bajonero, contabilidad GREEN/IAS): se reclamó que no le llegó el aviso del traslado GREEN-RS-0122 / IASO-RE-0296 (Salidas a producción, Reenvases #484, Lady Puentes, 20/11 9:08 a. m.).
El aviso **sí se generó** (fila en `notificaciones` con PDF, igual que el de Alison Vargas de IASO) y ella lo leyó a las 4:17 p. m.: llegó, pero estuvo ~7 h sin verse porque la campanita solo es en vivo con el panel abierto.
El defecto real de la campanita: `loadUnread` (`js/notificaciones.js`) cargaba solo las **20 más recientes** y el contador contaba las no leídas **dentro de esas 20**. Sharon tenía 31 sin leer en la base y la campanita
mostraba 3; las otras 28 (incluidas 7 del 19/11) no se listaban ni se contaban (solo se veían en `notificaciones.html`, que carga hasta 1000).

- **Ahora** (`loadUnread` → `_loadUnreadOnce`): 3 consultas en paralelo — las `RECIENTES_MAX = 20` más recientes (como siempre), las no leídas más recientes hasta `SIN_LEER_MAX = 100` y un **conteo exacto** de no leídas
  (`count:'exact', head:true`). La lista es la unión sin repetidos, en orden cronológico: si todas las no leídas ya estaban entre las 20 recientes, queda **idéntica a antes**. El contador usa `_unreadTotal` (el conteo real);
  si el conteo falla cae a las no leídas de la caché, y si falla la consulta de no leídas se comporta como antes (20 recientes) pero con el contador real. El tope visual «99+» del distintivo no cambió.
- «Marcar todas leídas» marca las **listadas** (hasta 100) y recarga, así que con más de 100 sin leer quedan las restantes (la lista avisa «Hay N sin leer más que no se listan aquí» + «Ver todas»).
  `openItem` descuenta 1 del total al marcar (vale también cuando lo llama la bandeja completa) y el evento Realtime UPDATE resincroniza con la base.
- **Recargas agrupadas**: marcar N avisos dispara N eventos Realtime; si llega una recarga mientras otra está en curso se repite UNA vez al terminar (antes eran N consultas simultáneas, ahora 3 consultas × 2 rondas como máximo).
- Subido el `?v=` de `notificaciones.js` a `20261123a` en las 24 páginas que lo cargan (subirlo de nuevo en todas si se vuelve a tocar).
- **No cambió** lo que hace llegar el aviso (mecanismo de «Remisiones de entrada/salida: aviso SIEMPRE a la contabilidad»): ahí no había falla. El título «Remisión salida #… / entrada #…» tampoco dice «traslado» (no se tocó).
- Probado con un arnés de Chrome sin interfaz sobre el `notificaciones.js` real con Supabase simulado (33 comprobaciones: el caso de Sharon —31 sin leer, 3 en las 20 recientes, lista de 48 filas—, abrir una antigua, marcar todas,
  sin regresión cuando todas las no leídas son recientes, sin no leídas, fallo del conteo, fallo de la consulta de no leídas, más de 100 sin leer, agrupación de 25 recargas, aviso en vivo). **No se probó con la sesión real de Sharon ni contra el Supabase real.**

## Clientes: borrado masivo con pantalla de validación (`clientes.html`)

Pedido 2026-11-24. La tabla de Clientes tiene una columna de **casillas** para marcar varias filas y borrarlas de una vez, siempre tras una pantalla de confirmación. Sin migración: no toca la base.

- **Quién**: mismos permisos que el 🗑️ individual (`AUTH.canDelete()` = admin, o rol cartera). Los demás roles no ven columna ni casillas (`_puedeBorrarClientes`, `js/clientes.js`). La RLS de `ClientesUnicos` (DELETE para admin/editor/contabilidad/gerente_iaso/remisionador/cartera) sigue siendo la que manda.
- **La fila es un grupo** (todos los registros con el mismo NIT = sus sedes, `groupClientes`). Decisión del usuario: marcar la fila **borra todas sus sedes**, aunque estén en otras empresas (el 🗑️ individual solo existe en grupos de un solo registro). La pantalla de confirmación lo dice: columna «Registros», todas las siglas de empresa y un aviso azul.
- **Selección** (`selIds` = ids de registros, siempre por grupo completo): «seleccionar todo» del encabezado marca **solo la página visible** (decisión del usuario; `toggleSelPagina`). La selección se conserva al cambiar de página, pero `renderTable` la **poda a lo que se ve con los filtros actuales** (`_podarSeleccion`), así nunca se borran filas ocultas; una fila podada no reaparece marcada al quitar el filtro. Barra: «🗑️ Eliminar seleccionados (N)» y «✕ Quitar selección» (solo con N > 0).
- **Pantalla de validación** (`#bulk-delete-overlay`, `openBulkDelete` / `confirmBulkDelete`): resumen («¿Eliminar N clientes (M registros en total)?»), lista de lo que se borra, **aviso ámbar si alguno tiene pedidos** (filas resaltadas; decisión del usuario: se permite y se advierte, los pedidos no se borran pero el cliente deja el catálogo; usa `_grupoTienePedidos`, el mismo cruce por NIT/nombre de la columna «¿Tiene pedidos?») y casilla obligatoria «Entiendo que se eliminarán definitivamente…» que habilita «Sí, eliminar». Lo que se borra es la **foto** (`bulkDeleteIds`) que mostró la pantalla. Cancelar o cerrar no llama a la base; el doble clic no duplica (`_bulkBorrando`).
- **Escritura**: `apiPost({action:'eliminarClientesUnicos', ids})` (`shared.js`), lotes de 100 ids con `.delete().in('id', …).select('id')`. Devuelve `deleted` (lo realmente borrado: la RLS descarta sin error lo que no puede) y `requested`; la pantalla avisa si fue parcial («Se eliminaron X de Y»), si fue 0, o si un lote falló después de borrar los anteriores (lo ya borrado se recarga). Cada fila borrada queda en `audit_log` por el trigger de siempre. La acción `eliminarClienteUnico` (individual) no se tocó.
- **No se borra**: la Bitácora de contacto (`BitacoraContactoClientes`, va por NIT, sin llave foránea) ni nada de Pedidos; `ClientesUnicos` no tiene llaves foráneas que lo referencien.
- Probado con un arnés de navegador sobre el `clientes.html`, `shared.js` y `clientes.js` reales con Supabase simulado en memoria (130 clientes + un grupo de 3 sedes en 2 empresas, con y sin pedidos): 46 comprobaciones (casillas, «seleccionar todo» solo de la página, selección entre páginas, poda por filtro, modal y sus avisos, cancelar, confirmar, borrado parcial, 0 borrados, 133 ids en 2 lotes con fallo del 2.º, fallo del 1.º, roles admin/cartera/lector, doble clic, 🗑️ individual intacto), sin errores de consola. **No se probó con usuarios reales ni contra el Supabase real** (RLS real de cada rol).

## Dashboard: pestaña «Rentabilidad IASO» (costo manual por producto)

Pedido 2026-11-24 (parte del análisis de rentabilidad bruta de IASO hecho en Excel el mismo día). Pestaña nueva del Dashboard (`dashboard.html`, botón «💰 Rentabilidad IASO» junto a Legalización) que estima el margen
de lo **remisionado por IASO** y deja **digitar a mano el costo unitario** de cada producto. **Estado: migración remota `create_costos_producto` APLICADA en producción el 2026-11-24** (con `apply_migration`, el mismo SQL probado; verificada: tabla vacía, RLS activa con 4 políticas solo-admin, 3 triggers, 4 CHECK,
índice único, `Producto_Clave` generada, `anon` sin acceso, la función de apoyo no es ejecutable por clientes, Pedidos y ListaPrecios intactos y sin avisos nuevos del asesor de seguridad). **El código se subió a `main` el 2026-11-24 (commit `a7459bc`) y lo publica GitHub Pages**: la pestaña la ve solo el administrador.
Si algún día se publicara el código sin la tabla, la pestaña carga con los costos automáticos, avisa en la nota y deshabilita los campos de costo; el resto del Dashboard no se afecta.

- **Quién** (actualizado 2026-11-25): **editar** (digitar costos manuales, cambiar clasificaciones, restablecer) = solo el administrador (`dRentPuedeEditar()` = `AUTH.isAdmin()`; INSERT/UPDATE/DELETE de `CostosProducto` y `ClasificacionProducto` siguen siendo
  `get_user_role() = 'admin'`). **Ver** = el administrador o quien tenga el permiso **`dashboard_rentabilidad`** (casilla «💰 Dashboard → Rentabilidad IASO (solo ver)» en el modal de Usuarios; `dRentPermiso()` = `AUTH.hasModule('dashboard_rentabilidad')`;
  `switchDashTab` se niega con aviso a cualquier otro; la persona necesita además el módulo `dashboard` para abrir la página). Con el permiso y sin ser admin la pestaña funciona igual (precios, costos automáticos, margen, bonificaciones, Excel) pero los campos
  «Costo manual» y «Clasificación» salen **deshabilitados** (tooltip «Solo el administrador…», sin botón ↺), la nota avisa «solo consulta» y las funciones de edición se niegan aunque se invoquen a mano.
  - **Modelo** (`supabase/migrations/add_modulo_dashboard_rentabilidad.sql` + `_rollback.sql`; migración remota `add_modulo_dashboard_rentabilidad` **APLICADA el 2026-11-25**, antes de publicar el código): agrega la clave al CHECK `usuario_modulos_modulo_check`
    (lista = la vigente en producción, con `crm` y los `prod_*`; **si agregas otro módulo, parte de esa lista**) y reemplaza SOLO las políticas SELECT de las dos tablas por `get_user_role() = 'admin' OR user_has_module('dashboard_rentabilidad')`.
    Pedidos, OrdenesCompra, RemisionesAnuladas y ListaPrecios **no cambiaron**: la pestaña solo calcula IASO y quien la ve necesita la empresa IASO (RLS por empresa de siempre; ListaPrecios la lee cualquier rol), así que ve las mismas cifras que el admin.
  - **Quién la tiene hoy**: Jhon Paez (editor, IAS + IASO), asignada el 2026-11-25 con un INSERT en `usuario_modulos`. A cualquier otro se le da desde Usuarios. **Ojo**: el modal de Usuarios borra y vuelve a insertar TODOS los módulos del usuario al guardar; con una copia
    de `auth.js` anterior a `?v=20261125a` (sin la casilla nueva) un guardado le quitaría este permiso.
  - Probado: la migración dentro de una transacción revertida contra producción con usuarios simulados bajo RLS (Jhon sin permiso ve 0 filas, con permiso ve las 12 + 91 y no puede insertar/actualizar/borrar ni autoasignarse módulos; un editor sin permiso ve 0; el admin ve todo y escribe; el CHECK
    rechaza claves inventadas) y `rentabilidad.js` real con un arnés de Node (25 comprobaciones: admin, editor con permiso, editor sin permiso, sin `AUTH`). **No se probó** con la sesión real de Jhon ni en el navegador con la página completa.
  Decisión del usuario (anterior): ni gerente_iaso ni contabilidad la ven por tener el módulo Dashboard (hace falta el permiso nuevo).
- **Qué mide** (`js/rentabilidad.js`, objeto puro `Rentabilidad` + funciones `dRent*`; carga ANTES de `dashboard.js`): IASO es cliente de GREEN, IAS, PARCELAR y RESO y les compra al precio **Mayorista** de su lista (las OC a IASO traen valor 0).
  Margen = (precio de venta del pedido − costo) por unidad, sobre las unidades remisionadas con precio. «Desde / Hasta» del Dashboard se aplican a la **fecha de cada remisión** (la de `Pedidos.Remisiones`, formato `núm|cant|fecha`), no a la del pedido;
  el filtro de empresa se oculta (solo IASO; `Rentabilidad.EMPRESA_IASO`).
  - **Fuera**: pedidos anulados, cargas históricas (`Historico`), y pedidos **a bodegas o en consignación** con la misma regla del resto del Dashboard (`dEsConsignacion`: `Bodega_Consignacion_Id`, cliente «BODEGA COATOL/ESPINAL» o `Consignacion` = Sí/Si);
    la nota de la pestaña informa cuántas unidades y pedidos quedaron fuera. Remisiones anuladas por número (`RemisionesAnuladas` de IASO) tampoco cuentan.
  - **Precio de venta**: `Valor_Unitario` × cantidad de cada remisión. No entran las unidades bonificadas, las líneas con valor menor a $10 (cero o simbólico, p. ej. $1 sin marcar bonificado) ni mayor a 5 × el Dealer de IASO (error de digitación probable).
    Esas unidades se ven en la tooltip de «Unidades» y en la nota.
  - **Costo automático** (precio Mayorista): 1) lista de la proveedora principal según las OC `Traslado`/`Compra` aprobadas y no anuladas con destino IASO (la de más unidades); 2) otra proveedora de esas OC; 3) otra empresa (el **mayor** si difieren; tag ámbar «otra empresa»).
    ⚠ junto al producto = el costo automático es mayor que el Dealer de IASO (revisar la lista). **No se estima** (decisión del usuario: nada de Dealer ÷ 1,35): sin Mayorista ni costo manual el producto es «Sin costo» y no entra al margen.
  - **Costo manual** (columna editable «Costo manual»; Enter o salir del campo guarda): reemplaza al automático en **todo** el período (un valor vigente por producto, sin fechas de vigencia; decisión del usuario). Vaciar el campo o «↺» lo restablece al automático
    (borra la fila). Un valor igual al automático no se guarda. El automático sigue visible en su columna y en la tooltip del tag «Manual».
  - **Pantalla**: 6 tarjetas (ventas, costo, margen $, margen %, productos sin costo, costos manuales; la cobertura es lo vendido con costo ÷ lo vendido), buscador, filtro (todos / sin costo / manual / automático), **filtro de margen** (`#rent-margen`, 2026-11-25: «Todos los márgenes» / «Solo margen negativo (N)»; negativo = el costo usado supera al precio promedio de venta, el mismo criterio que pinta la fila en rojo, `dRentEsMargenNegativo`; un producto «Sin costo» no tiene margen y no entra; se combina con la búsqueda, la clasificación y el filtro de costo; N = cuántos hay en el período y se actualiza al corregir un costo, aunque la fila editada se queda hasta repintar; el Excel no lo aplica: exporta todo; al 2026-11-25 eran 8 productos, p. ej. SHARDIZOL 250 EC X LITRO, AFINADOR CAB X LITRO y BORCAMAG X LITRO), orden por columna y Excel
    (`rentabilidad_IASO_<fecha>.xlsx`, hojas «Rentabilidad» y «Criterios»). Guardar actualiza solo la fila editada y las tarjetas (no se pierde el foco al digitar varios seguidos).
- **Datos**: la pestaña hace su propia carga al abrirse (`dRentCargar`, caché `dRent`, se invalida en cada `loadDashboard`): `getPedidos` (columnas mínimas), `getRemisionesAnuladas`, `getOrdenesCompra` (con `Producto`, que el Dashboard no trae),
  lista de precios (reutiliza `dListaPrecios`; si no está, la pide) y `getCostosProducto`. Si falla alguna de las cuatro primeras, avisa y no muestra tabla; si falla solo la de costos, funciona sin edición.
- **Modelo** (`supabase/migrations/create_costos_producto.sql` + `_rollback.sql`): `CostosProducto` — `Empresa` (CHECK: las 5 del holding), `Producto` (como en Pedidos), `Producto_Clave` (**columna generada**: sin tildes, minúsculas y espacios colapsados; mismo criterio que
  `Rentabilidad.clave` y `dNormLp`), `Costo_Unitario` (> 0), `Nota` (hoy no se edita desde la pantalla), auditoría estándar (`set_auditoria_row` + `audit_log`: quién, cuándo y valor anterior de cada cambio y borrado). Único por (`Empresa`, `Producto_Clave`).
  Escritura por `apiPost` `guardarCostoProducto` (alta, o edición con `id`) y `eliminarCostoProducto` (`shared.js`); lectura `apiGet('getCostosProducto')`. Se agregó a `js/backup.js` y al filtro de tablas de `auditoria.html`.
- **Orden de despliegue**: aplicar la migración con `apply_migration` (HECHO el 2026-11-24) → publicar el código (`dashboard.html` sube `rentabilidad.js?v=20261124a` y `dashboard.js?v=20261124a`; subir los `?v=` si se vuelve a tocar).
- **Otras empresas**: el cálculo ya recibe `empresa`, pero la carga, el filtro de pedidos, las tarjetas y el nombre de la pestaña están fijos en IASO; ampliar exige un selector y revisar la regla de consignación (hoy solo IASO tiene bodegas excluidas por nombre).
- **Parentesco con el Excel** del 2026-11-24 (`IASO_remisionado_vs_lista_Mayorista_…xlsx`, sin commit): mismos criterios de precio y costo, salvo que allí se probó además una estimación (Dealer ÷ 1,35) que aquí se descartó, y que el Excel limita por fecha de pedido ≥ 01-jul y la pestaña no.
- Probado: la migración dentro de una transacción revertida contra producción con usuarios reales simulados (admin crea, edita y borra con auditoría; duplicado por mayúsculas/tildes/espacios, costo ≤ 0, empresa fuera del holding y producto vacío rechazados; un editor no ve ni escribe; `anon` sin acceso;
  función de apoyo no ejecutable por clientes; idempotencia: 16 comprobaciones); el módulo puro con líneas reales de producción en Node (56 comprobaciones contra las cifras de SQL: unidades, bonificadas, valor, remisiones, proveedoras, costo automático por nivel, márgenes, período,
  remisión anulada, reglas de precio, costo manual) y la pantalla con un arnés de navegador sobre el código real extraído de `dashboard.js` / `shared.js` / `rentabilidad.js` y el HTML real de la pestaña, con Supabase simulado (75 comprobaciones: permisos, carga, caché, filtros y orden,
  edición, restablecer, entradas inválidas, fallo del servidor, período, tabla de costos ausente, fallo de carga, HTML malicioso, Excel, carrera de cargas y `switchDashTab` real). **No se probó**: con la sesión de un administrador real contra producción, con las ~600 remisiones completas en pantalla ni el Dashboard entero cargando con la pestaña.

### Rentabilidad IASO: clasificación por producto (2026-11-25)

Pedido 2026-11-25 con `categorias.xlsx` (72 productos; 63 con clasificación y 9 en blanco). La pestaña tiene una columna **«Clasificación»** editable, ordena los productos por ella y suma la rentabilidad **por clasificación**.
**Estado: migración remota `create_clasificacion_producto` APLICADA en producción el 2026-11-25** (con `apply_migration`, el mismo SQL probado en transacción revertida; verificada: 63 filas / 63 claves / 14 clasificaciones con los mismos conteos del Excel, 0 filas en `audit_log` por la carga, RLS con 4 políticas solo-admin, 3 triggers, 3 CHECK,
índice único, función del trigger no ejecutable por clientes, `anon` sin acceso). **El código aún NO está en `main`** (hasta entonces la pestaña publicada no trae la columna; la tabla ya existe y no afecta a nada que no la lea). Si algún día se publicara el código sin la tabla, la pestaña muestra todo como «Otros», deshabilita la columna y avisa en la nota.

- **Modelo** (`supabase/migrations/create_clasificacion_producto.sql` + `_rollback.sql`): tabla `ClasificacionProducto` — **una clasificación por producto, global** (no por empresa: un producto es el mismo en todas). `Producto` (nombre como en Pedidos), `Producto_Clave` (columna generada, mismo criterio
  que `CostosProducto`; único), `Clasificacion` (2–60 caracteres, **nunca «Otros»**: lo impone un CHECK). **«Otros» = no hay fila**: dejar un producto en «Otros» borra su fila. El trigger `trg_clasificacion_producto_guard` normaliza espacios y conserva la grafía ya usada si la misma clasificación llega
  escrita distinto («fungicida» → «Fungicida»). RLS solo administrador (como `CostosProducto`); auditoría estándar (el valor anterior queda en `audit_log`). La carga inicial (63 filas de `categorias.xlsx`, `creado_por_nombre = 'Carga inicial (categorias.xlsx)'`) va **antes** de crear los triggers de auditoría: no llena `audit_log`.
  Repetir la migración no pisa lo ya editado (`ON CONFLICT DO NOTHING`).
- **Los 14 nombres** de la lista inicial: Abono orgánico, Bioestimulante, Biorremediación, Coadyuvante, Desinfectante, Enmienda líquida, Enmienda sólida, Fungicida, Inductor de resistencia, Insecticida, Molusquicida, Nano menores, Nematicida, Tensoactivo. Los 9 productos en blanco del Excel (ACIDO CITRICO, JABOLAN EXPORTACION X LITRO, MALOLITA, METALOSATE 777, MIXBOM 325 SC, MOSKAKILL X 250 ML,
  NUL X KILO, TERMINUM, YESO AGRICOLA) quedan en «Otros».
  - **Carga de 21 productos más** (`supabase/migrations/clasificacion_producto_carga_pendientes.sql` + `_rollback.sql`, migración remota `clasificacion_producto_carga_pendientes` **APLICADA el 2026-11-25**; deja 21 filas en `audit_log` y `creado_por_nombre = 'Carga asistida 2026-11-25 (por nombre o presentación)'`).
    A 2026-11-25 IASO había vendido 40 productos que no figuraban en el Excel (todas las fechas); se clasificaron 21, confirmados con el usuario: **12 son otra presentación** de un producto ya clasificado y heredan su clasificación (AJO AJI ORTIGA X GALON, BORCAMAG X BIDON 20 L, GENIUS-TECH X 250 ML y X LITRO,
    GREEN CORRECTOR X 250 ML, GREEN FUNGY-BAC X GALON, NUTRICEL K50 X GALON, PEGASSO OIL X 250 ML, PEGASSO PH X 250 ML y X GALON, THYME GREEN X LITRO, YODO X 500 ML) y **9 por el nombre o la línea** (PEGASSO TOP ×2 → Tensoactivo; NEMATO CROP ×2 → Nematicida; GRADUS 43 SC, FOSTAL 80 WP —proveedor CV—, GROW GREEN SP ×2 y GREEN YODO → Fungicida).
    Estas 9 son marcas propias que no se pudieron verificar en fuentes externas (se buscó en la web): son una propuesta editable. **Siguen en «Otros» 19**, por decisión del usuario: 10 que parecen fertilizantes (HAIFA PONY NPK 13-3-43, VASTAGO 9-13-28 ×2, NITRATO DE ZINC ×3, GREEN CA-L, FERTI-HUMI 16 ×3; ninguna de las 14 clasificaciones los cubre y se
    decidió no crear «Fertilizante»), 7 sin identificar (ACI SI, ARACK GREEN ×3, CUFIGA 80 WP, SABIAGRA, JABOLAN X GALON) y MOSKAKILL X LITRO y NUL, iguales a presentaciones que el Excel dejó en blanco. Total hoy: 84 filas, siempre 14 clasificaciones.
  - **Ojo**: «JABOLAN EXPORTACION X LITRO» y «JABOLAN X GALON» (sin clasificación) y «JABOTAN …» (Insecticida) parecen el mismo producto escrito de dos formas en los pedidos; se dejó como vino.
- **Cuenta** (`js/rentabilidad.js`, módulo puro): `calcular` recibe `clasificaciones` y deja `f.clasificacion` (texto; «Otros» por defecto) y `f.clasif` (la fila guardada o `null`); las filas salen **ordenadas por clasificación** (alfabético sin tildes ni mayúsculas, «Otros» al final; dentro de cada una, por valor vendido) y
  `res.grupos` trae, por clasificación, sus filas y sus `totales` con la **misma función `totalizar`** del total general, así que la suma de los grupos es el total (comprobado). El margen % de cada grupo es sobre las ventas de sus productos **con costo**, como el KPI general. Helpers: `catalogo`, `canonica`, `compararClasif`, `porClasificacion`, `esOtros`.
- **Pantalla**: tarjeta «🏷️ Rentabilidad por clasificación» sobre la tabla de productos (productos, unidades, ventas, % de ventas, costo, margen $, margen %, productos sin costo, y fila TOTAL); **clic en una fila filtra** la tabla de productos a esa clasificación (otro clic o el desplegable «Todas las clasificaciones» lo quita; el filtro se suelta solo si el grupo
  queda sin productos). Columna «Clasificación» (ordenable; es el orden por defecto) con una lista desplegable por producto: «Otros», las que existen y «➕ Nueva clasificación…» (pide el nombre con `prompt`; si ya existe sin importar mayúsculas o tildes se usa la grafía existente). Sin clasificación guardada la lista sale **resaltada en ámbar**.
  Cambiar una clasificación repinta tabla, resumen y filtro conservando el scroll; cambiar un costo manual también actualiza el resumen. Las clasificaciones que nadie tiene dejan de aparecer en las listas (no hay catálogo aparte).
- **Excel** (`rentabilidad_IASO_<fecha>.xlsx`): columna «Clasificación» tras «Producto» (filas en el mismo orden), hoja nueva **«Por clasificación»** (con TOTAL) y una línea en «Criterios». **No se actualizaron** los tres Excel sueltos de IASO de la raíz del repo (`IASO_remisionado_vs_lista_Mayorista_…xlsx`, sin commit).
- **Escritura** (`shared.js`): `apiPost` `guardarClasificacionProducto` (alta, o edición con `id`; devuelve la fila guardada porque la base puede corregir la grafía) y `eliminarClasificacionProducto`; lectura `apiGet('getClasificacionesProducto')`. Se agregó a `js/backup.js` y a `auditoria.html`. Subidos los `?v=` de `shared.js` y `rentabilidad.js` en `dashboard.html` y de `backup.js` en `backup.html`.
- **Fuera de alcance**: renombrar una clasificación en bloque (hay que cambiarla producto por producto), clasificar por producto base en lugar de por presentación (el Excel venía por presentación), mostrar subtotales dentro de la tabla de productos, y las demás empresas (la tabla ya es global; la pestaña sigue siendo solo IASO).
- Probado: la migración completa en una transacción revertida contra producción con usuarios reales simulados (carga de 63 filas con la doble espacio de MICROZUL normalizada, 14 clasificaciones, **0 filas en `audit_log` por la carga**, alta con grafía distinta, «otros» y una letra rechazados, duplicado por mayúsculas/espacios y contra la carga rechazados,
  admin ve/edita/borra, editor no ve ni escribe, `anon` sin acceso, función del trigger no ejecutable por clientes); el módulo puro en Node (54 comprobaciones nuevas con la lista real y las 56 anteriores, que siguen pasando); y la pantalla con un arnés de navegador sobre el `rentabilidad.js`/`shared.js` reales y el HTML/CSS real de la pestaña, con Supabase simulado
  (cambio, nueva clasificación, grafía existente, cancelar, vacío, una letra, volver a «Otros», error del servidor, duplicado, filtro por clic/desplegable/búsqueda, filtro que se suelta, orden por columnas, costo manual → resumen, Excel, tabla ausente, rango de fechas). **No se probó**: con la sesión de un administrador real, con las cifras de producción en pantalla ni el aspecto a ojo del resumen (el panel de pruebas era muy angosto para capturas legibles).

### Rentabilidad IASO: sub-pestaña «🎁 Bonificaciones» (costo de lo bonificado, 2026-11-25)

Pedido 2026-11-25 («un resumen del costo de los productos bonificados en una pestaña aparte»; el usuario eligió que viva **dentro de la pestaña «Rentabilidad IASO»**, con desglose por cliente, mes y clasificación). Dentro de `#panel-rentabilidad` hay ahora dos sub-pestañas (`dRentSubTab('rent'|'bonif')`,
estado `dRentSub`): «💰 Rentabilidad» (todo lo anterior, sin cambios) y «🎁 Bonificaciones». **Sin migración**: no toca la base (las bonificaciones salen de `Pedidos`).

- **Qué mide** (`Rentabilidad.resumirBonificaciones`, `js/rentabilidad.js`, módulo puro): costo = **unidades bonificadas y remisionadas × el costo usado del producto** (`f.costo`, el mismo de la tabla de rentabilidad: manual si existe, si no el Mayorista de la proveedora). Si cambias un costo en «Rentabilidad», este resumen se recalcula (`dRentPintarBonif` desde `dRentRecalcularFila`
  y `dRentClasifRepintar`). Un producto **sin costo** no entra al costo: sus unidades salen aparte («+N ud sin costo», tarjeta «Unidades sin costo»). Sin anulados, **sin cargas históricas** (`Pedidos.Historico`; son las marcadas «Carga histórica» en `Archivo_Fuente`: 50 líneas bonificadas, todas con remisiones anteriores a julio), bodegas/consignación ni remisiones anuladas.
  **Período (pedido del usuario, 2026-11-25): todos los indicadores de esta sub-pestaña se miden SIEMPRE desde el 01/07/2026** (`Rentabilidad.BONIF_DESDE`), por **fecha de cada remisión**: un pedido anterior a julio remisionado después sí cuenta (hoy 8 líneas / 12 unidades); una remisión **sin fecha** no (no se puede ubicar). El «Hasta» del Dashboard se aplica; el «Desde» solo cuenta si es **posterior** al 01/07
  (uno anterior no abre el período). El denominador del «% de las ventas» son las ventas con precio válido remisionadas en ese mismo período. **La sub-pestaña «Rentabilidad» NO cambió**: sigue usando el rango de arriba sin el piso (por eso su «(+N bonif.)» por producto puede traer más unidades que «Bonificaciones»). Un cartel «📅 Desde el 01/07/2026…» (`#bon-chip`) y la nota lo dicen; el Excel también.
  Las bonificaciones **no suman a ventas ni a margen** (su $1 sigue sin contar como venta).
- **Vistas** (cada una con TOTAL y `% del costo`): por producto (unidades, costo unitario, fuente del costo, costo total, clientes, pedidos), por clasificación, por cliente y por mes (el de la remisión; «Sin fecha» si la remisión no la trae). Las cuatro salen de las mismas entradas, así que **suman lo mismo** (comprobado). Tarjetas: costo total (con % de las ventas remisionadas), unidades, clientes, unidades sin costo.
- **Clientes por NIT** (`nitBase`: sin puntos ni dígito de verificación; `pedidos.NIT` se agregó a `DRENT_COLS_PEDIDOS`): une las formas de escribir un nombre («AGRICOLA CADENA SAS» / «Agrícola Cadena»); una línea sin NIT se une a otra del mismo nombre que sí lo tenga y, si no hay, queda por nombre normalizado (hoy «Los pinos» y «vitalcrop» quedan sin NIT).
  Se muestra el nombre con más unidades. Limitación: dos clientes distintos escritos con el MISMO NIT se juntan (pasa con «Gustavo Silva» y «Almacen Todo Agro», y con AGRINTER / AGROPECUARIA INTERNACIONAL, que comparten NIT en los pedidos).
- **Excel** (`rentabilidad_IASO_<fecha>.xlsx`): cuatro hojas nuevas «Bonificados por producto / cliente / mes / clasificación» (con TOTAL) y líneas en «Criterios»; solo si hay bonificaciones en el período.
- **Cifras de producción al 2026-11-25, desde el 01/07/2026**: 303 unidades, 31 productos, 49 clientes, 126 pedidos, **$15.496.801 de costo (3,75 % de las ventas remisionadas desde julio)**; 5 unidades sin costo (NUTRICEL K50 X LITRO 3, TERMINUM X 312GR 2). Mayor costo: GROW GREEN X LITRO ($4,3 M), GEON3 X LITRO, JABOTAN X LITRO, YODO X LITRO; por clasificación, Fungicida e Insecticida.
  (Antes del piso, con todo el histórico remisionado, eran 319 unidades y $16.414.095: la diferencia son 16 unidades de mayo y junio.)
- **⚠ Trampa de datos: `Pedidos.Bonificado` se guarda como «Sí» (con tilde), «Si» (PARCELAR, 2 líneas) o vacío/null.** Compararlo con `'si'` en SQL **no** encuentra las «Sí» (el JS no falla porque `clave()` quita tildes). En SQL usar `translate(lower(btrim(coalesce("Bonificado",''))),'í','i') = 'si'`.
  (Ese error contaminó un Excel de «pedidos sin precio» del 2026-11-25 —203 de 231 líneas eran bonificadas con $1 correcto—; se rehízo con las 28 líneas realmente sin precio.)
- Probado: el módulo puro con casos hechos a mano (61 comprobaciones: NIT con DV y puntos, unión por nombre, costo manual/Mayorista/sin costo, remisión anulada y sin fecha, períodos, el piso del 01/07 —30/06 fuera, 01/07 dentro, «Desde» anterior y posterior—, suma de las cuatro vistas); con **datos reales de producción** (1.026 líneas de IASO, 668 OC, 1.098 precios, 12 costos manuales, 84 clasificaciones) y contrastado con una consulta SQL independiente
  (303 unidades, 31 productos, mismo desglose por mes y misma huella md5 de unidades por producto); y la pantalla con el arnés de navegador sobre el código real con Supabase simulado (cambio de sub-pestaña, tablas, costo manual y clasificación → resumen, Excel, período vacío, septiembre, el piso con «Desde» vacío / anterior / posterior, bonificación de junio y carga histórica fuera, HTML malicioso en el cliente). **No se probó** con la sesión de un administrador real ni el aspecto a ojo (panel de pruebas angosto).

## Dashboard: pestaña «Indicadores PARCELAR» (informe de ventas de contabilidad)

Pedido 2026-12-07 con `INFORME DE VENTAS ENERO A NOVIEMBRE 2026.xlsx`. Pestaña nueva del Dashboard (`dashboard.html`, botón «📈 Indicadores PARCELAR») con los indicadores de ventas de PARCELAR del año
según el **informe que exporta contabilidad** (no sale de Pedidos). **Estado (2026-12-07): migraciones remotas `create_ventas_parcelar` y `ventas_parcelar_privilegios_minimos` APLICADAS en producción**; permiso asignado a
Carlos Ramirez. **El código se subió a `main` el 2026-12-09** (GitHub Pages lo publica) y **al subirlo NO había ventas cargadas** (tablas vacías): falta que el administrador cargue el Excel con el botón.

Decisiones del usuario:
- **Los datos se cargan desde el panel** (no van en el repositorio: el JS es público). El administrador usa «📤 Cargar Excel» en la pestaña; cada carga **reemplaza todo el año** del archivo.
- **Quién ve**: el administrador y quien tenga el permiso nuevo **`dashboard_ventas_parcelar`** (casilla «📈 Dashboard → Indicadores PARCELAR (solo ver)» en Usuarios). Al 2026-12-07 solo Carlos Ramirez (editor). Necesita además el módulo `dashboard`.
  Cargar: solo el administrador.
- **Cifra principal = venta neta** = facturas (FV) − devoluciones (DMC). **Desde el 2026-12-10 las notas crédito (NCCL) no entran en ningún indicador** (ver «Notas crédito fuera de los indicadores» más abajo), así que la venta neta ya NO es el «Total general» del Excel. Facturado y devoluciones salen aparte.
- **Solo enero a noviembre**: la vista previa de la carga trae «Cargar hasta (incluido)»; por defecto excluye el mes en curso (`corteSugerido`). Las 50 líneas del 2-dic ($24.043.070) del archivo quedan fuera.

**Modelo** (`supabase/migrations/create_ventas_parcelar.sql` + `_rollback.sql`):
- `VentasParcelarCargas`: una fila por carga (año, archivo, hoja, rango de fechas, corte, filas, omitidas, venta neta, facturado, «Total general» del archivo). Una vigente por año; las anteriores quedan como historial. Auditoría estándar.
- `VentasParcelar`: una fila por línea del Excel (sin las filas «Total …»), con `Carga_Id`. **Sin auditoría por fila** a propósito (cada carga cambia ~3.000 filas).
- RPC `cargar_ventas_parcelar(p_carga, p_filas)` (SECURITY INVOKER): exige administrador si hay sesión, valida que todas las fechas sean del año, bloquea por año, borra el año, marca no vigente la carga anterior y crea la nueva con sus totales. Todo en una transacción.
- RLS: leer = admin o `user_has_module('dashboard_ventas_parcelar')`; escribir = admin. `anon` sin acceso. Supabase da ALL a `authenticated` en tablas nuevas (con TRUNCATE, que se salta RLS): la 2.ª migración lo deja en
  SELECT/INSERT/UPDATE/DELETE (cargas) y SELECT/INSERT/DELETE (detalle); el archivo del repo ya trae el `REVOKE` corregido.
- La clave del permiso se agregó al CHECK `usuario_modulos_modulo_check` sobre la lista vigente. **Si agregas otro módulo, parte de esa lista.** Se subió `auth.js?v=20261207a` en las 25 páginas con barra
  (el modal de Usuarios borra y reinserta todos los módulos: con un `auth.js` anterior un guardado quitaría el permiso).

**Lectura del Excel** (`js/ventas-parcelar.js`, objeto puro `VentasParcelar`, también exportable a Node): busca la hoja con más columnas reconocidas y el encabezado en las primeras 25 filas; acepta variantes de nombre
(«CALSIFICIACION», «PRESNTACION», «FECHA1», «ITOTAL»). Obligatorias: Vendedor, Cliente, Documento, Fecha, Cantidad, ITotal. Omite las filas «Total …» (subtotales) y toma el «Total general» para cuadrar; arrastra vendedor
y cliente vacíos de la fila anterior; calcula Litros (presentación × cantidad) si falta. Frena la carga si hay líneas inválidas, si no hay líneas o si hay fechas de varios años; avisa si la suma no cuadra con el «Total general».
«FERTILIZACION FOLIAR» se une con «FERTILIZANTE FOLIAR» (`ALIAS_CLASIF`).

**Indicadores** (`VentasParcelar.calcular`, por fecha del documento; filtros propios: año, desde/hasta por mes, vendedor, zona, unidad de negocio, clasificación; los filtros generales del Dashboard se ocultan en esta pestaña):
- Tarjetas: venta neta, facturado (facturas y ticket promedio), devoluciones (y % de lo facturado), clientes con compra (con al menos una FV), unidades netas (+ bonificadas), litros netos (+ bonificados).
- Gráfico por mes (barras = venta neta, línea = facturado; un solo eje) con tabla y variación contra el mes anterior.
- Por vendedor, zona, unidad de negocio (con barra de participación) y clasificación; **clic en una fila filtra** (otro clic lo suelta). Matriz vendedor × mes. Clientes y productos con búsqueda y orden por columna.
- **Bonificada** = línea FV/DMC con valor unitario menor a $10 (`VALOR_UNIT_BONIF`): sus unidades y litros van aparte; su valor (casi nulo) sí está en la venta neta.
- Excel `indicadores_PARCELAR_<año>_<fecha>.xlsx` con 10 hojas (Resumen, Por mes, Por vendedor, Vendedor por mes, Por zona, Por unidad de negocio, Por clasificación, Clientes, Productos, Detalle), con los filtros aplicados.
- Cifras del archivo, enero–noviembre 2026: 2.889 líneas, total del informe $1.347.014.801 (con notas crédito), facturado $1.550.814.842 (839 facturas), devoluciones $185.756.890, notas crédito $18.043.151, 116 clientes con compra. Sin notas crédito, la venta neta que muestra la pestaña es $1.365.057.952.

**Código**: `js/ventas-parcelar.js` (carga ANTES de `dashboard.js`), ganchos en `dashboard.js` (`D_TABS`, `switchDashTab` con su permiso y oculta `#dash-filters`, `loadDashboard` → `dVpAplicarPermiso` / `dVpInvalidar`,
`buildDashboard`), `apiGet('getVentasParcelarCargas' | 'getVentasParcelar', {anio})` y `apiPost({action:'cargarVentasParcelar'})` en `shared.js`. Backup (`BACKUP_TABLES`) y Auditoría incluyen las tablas.

**Probado**:
- La migración en una transacción revertida contra producción con usuarios reales simulados (carga, reemplazo, otro año, vacío, Carlos sin y con permiso, Carlos no puede cargar ni borrar, contabilidad sin permiso, `anon`,
  CHECK con clave inventada, auditoría solo de las cargas). Ya aplicada: objetos, RLS, privilegios y asesor de seguridad sin avisos nuevos.
- La página real `dashboard.html` con los `shared.js` / `auth.js` / `dashboard.js` / `ventas-parcelar.js` reales y Supabase simulado, cargando el **Excel real** por el modal: vista previa (2.939 líneas, cuadra con el «Total general»,
  corte en noviembre → 2.889), las sumas de cada dimensión igual al total, **cifras idénticas a un cálculo independiente en Python** (por vendedor, por mes, facturas y clientes), filtros y clic en filas, búsqueda, orden,
  Excel (10 hojas, Detalle de 2.889 filas), reemplazo con corte en diciembre, falla de la base sin tocar lo anterior, archivo no Excel, Excel sin columnas, dos años, cantidad inválida, selector de años, HTML malicioso
  escapado, lectura caída y reintento; usuario con permiso (ve todo, sin «Cargar Excel», la base le rechaza la carga), usuario sin permiso (sin pestaña, 0 filas); 1366 px y 375 px sin desborde de la pestaña.
- **No se probó** con un usuario real ni la carga contra el Supabase real (la hará el administrador con el botón).

### Indicadores PARCELAR: comparación entre años (2026-12-10)

Pedido 2026-12-10: comparar 2025 contra 2026. **Sin migración**: los dos años ya estaban cargados (2025 completo, 3.628 líneas, cargado el 2026-12-10; 2026 enero–noviembre, 2.889 líneas). Decisiones del usuario:
- Va en la **misma vista**: selector «Comparar con» junto a «Año». Por defecto está en «Sin comparar», y entonces todo queda como antes (mismo Excel, mismas tablas).
- Solo se compara contra un año **anterior** cargado. Con 2025 elegido, el selector sale deshabilitado.
- **Mismos meses** en los dos años, por número de mes, con los mismos filtros. Sin «Desde / Hasta» elegidos se usan los meses con ventas en los dos años (`VentasParcelar.rangoComun`); hoy, enero–noviembre contra enero–noviembre.
  Si el rango elegido incluye meses sin datos en el año anterior, el encabezado y el Excel lo avisan: esos meses se comparan contra cero.
- **Vendedores se comparan igual**, aunque solo 2 de los 10 vendieron los dos años. Los demás salen «Nuevo en 2026» o «Sin ventas en 2026».
- Clientes y productos: **tabla completa** con estado y filtro.

**Cálculo** (`VentasParcelar.comparar`, módulo puro de `js/ventas-parcelar.js`): llama a `calcular` para cada año y cruza por clave las listas de mes, vendedor, zona, unidad, clasificación, cliente y producto (`cruzar`). La clave es la misma de siempre: nombre en mayúsculas y sin espacios de más.
- **Estado**: «ambos» = con facturas (FV) en los dos años; «nuevo» = solo en el año elegido; «perdido» = solo en el anterior; «ninguno» = solo devoluciones o notas crédito. Así coincide con «Clientes con compra». Entre los «ambos», `tendencia` dice si crecieron o cayeron.
- **Var. %** = (actual − anterior) ÷ anterior. Si el anterior es cero o negativo no se calcula (`variacion` devuelve null) y se muestra «—».
- **Filtros**: comparando, ofrecen lo de los dos años (`unirOpciones`), así que se puede elegir un vendedor que solo vendió en 2025. El clic en una fila filtra los dos años.

**Pantalla** (`dVpPintar*Cmp`):
- Tarjetas con el valor del año elegido y «▼ 23,9 % vs. 2025: $1.793 M». En devoluciones, subir sale en rojo.
- Mes a mes: barras de los dos años (gris = el anterior) y tabla con facturado, venta neta, diferencia, variación, **acumulado** y clientes.
- Vendedor, zona, unidad y clasificación en millones, con barras a la misma escala. Unidad de negocio lleva además la barra de mezcla de cada año.
- Clientes y productos: chips de resumen clicables (los dos años / crecieron / cayeron / nuevos / dejaron de comprar) y selector de estado. Las tablas comparativas llevan la clase `vp-cmp-tabla` (menos relleno) para caber a 1366 px.
- «Venta neta por vendedor y mes» sigue mostrando solo el año elegido y lo dice en su subtítulo.
- Excel `indicadores_PARCELAR_2026_vs_2025_<fecha>.xlsx` (`dVpExportarCmp`): las mismas 10 hojas con columnas de los dos años. «Detalle» trae las líneas de los dos años con la columna Año.

**Cifras al 2026-12-10, enero–noviembre, sin notas crédito**:

| | 2025 | 2026 | Variación |
|---|---|---|---|
| Venta neta | $1.793.265.377 | $1.365.057.952 | −23,9 % |
| Facturado | $1.957.264.214 | $1.550.814.842 | −20,8 % |
| Clientes con compra | 155 | 116 | −25,2 % |

- Clientes: 71 compraron los dos años (25 crecieron, 45 cayeron), 45 son nuevos ($521 M), 84 dejaron de comprar (tenían $302 M en 2025) y 10 tienen solo devoluciones.
- Productos: 101 se vendieron los dos años, 25 son nuevos, 41 no tuvieron ventas en 2026 y 7 tienen solo devoluciones (3 productos que solo aparecían en notas crédito ya no salen).
- Con las notas crédito (como se publicó el mismo día, antes del cambio de abajo) eran −21,3 % ($1.711 M → $1.347 M), 27 crecieron y 43 cayeron.

**Probado** con el arnés de navegador (`dashboard.html` real con Supabase simulado), sembrado con los **dos Excel reales** por la misma lectura de la carga (`leerLibro` + `aplicarCorte`). Las cargas quedaron idénticas a producción.
- Cifras contra SQL independiente sobre la base real: las 6 tarjetas de cada año, los 11 meses, el acumulado, las sumas de cada tabla, los conteos de estado de clientes y productos y los clientes que más cayeron.
- 63 comprobaciones de comportamiento: selector, filtro por un vendedor que solo vendió en 2025, chips y selector de estado, búsqueda, orden, rango de meses y su acumulado, «Limpiar», quitar la comparación (vista y Excel de siempre), año 2025 sin año anterior, el Excel comparativo (10 hojas y totales), meses faltantes en 2025 (rango común y aviso), falla de lectura y reintento, usuario de solo consulta, escape de HTML, 1366 px y 375 px sin desborde de la pestaña.
- La página tiene un desborde horizontal por la barra de navegación, también en «Resumen general»: es anterior a este cambio.

**No se probó** con un usuario real contra el Supabase real.

### Indicadores PARCELAR: notas crédito fuera de los indicadores (2026-12-10)

Pedido 2026-12-10: «quita el valor de las notas crédito de estos indicadores». Decisiones del usuario: **quitarlas del todo** (no restarlas ni mostrarlas aparte) y en **toda la pestaña** (con y sin comparar, y los dos Excel). **Sin migración**.

- **Cálculo**: `VentasParcelar.preparar` descarta las líneas de clase `nc` (`claseDoc`: tipo que empieza por «NC»; en los informes, NCCL). Venta neta = facturas − devoluciones; el % de devoluciones es devoluciones ÷ facturado. En los informes las NCCL no traen cantidad ni litros, así que unidades y litros no cambian. Los agregados conservan los campos `nc` / `nNC`, que ahora valen 0.
- **La carga no cambió**: el Excel se sigue cargando completo, con sus notas crédito, y `cargar_ventas_parcelar` guarda en `VentasParcelarCargas.Valor_Neto` el total CON notas crédito (cuadra con el «Total general» del archivo). Por eso la vista previa de la carga, el aviso de reemplazo y el mensaje al terminar dicen «total del informe … (con notas crédito)», no «venta neta». La venta neta de la pestaña ya no coincide con el «Total general»; la nota de la pestaña y el Excel lo dicen.
- **Pantalla**: la tarjeta «Devoluciones y notas crédito» pasó a «Devoluciones»; se quitaron la columna «Notas crédito» del mes a mes y «Devol. + NC» de vendedor / zona / unidad / clasificación y de clientes (ahora «Devoluciones», que ordena por el monto: clave `devol`). En el Excel salen las filas y columnas de notas crédito y la hoja «Detalle» no trae líneas NCCL.
- Para volver a incluirlas basta con quitar `&& x.clase !== 'nc'` del filtro de `preparar` (y devolver las columnas a pantalla y Excel).
- **Probado** con el mismo arnés y los dos Excel reales: los totales sin notas crédito, los 11 meses de cada año, el acumulado, las sumas de cada tabla y los conteos de clientes, contra SQL independiente sobre la base real; tarjetas y tablas sin notas crédito; los dos Excel (Detalle sin NCCL: 2.854 líneas de 2026 y 3.319 de 2025 ene–nov); textos de la carga; 1366 px y 375 px; sin errores de consola. Los conteos de productos se comprobaron solo en SQL. **No se probó** con un usuario real.

### Indicadores PARCELAR: productos con filtros por columna y resumen por línea (2026-12-10)

Pedido 2026-12-10 sobre la tabla de Productos: filtrar por las columnas no numéricas y ver por línea los litros y/o kilos, el valor y el % de participación. **Sin migración**. Decisiones del usuario:
- «Por línea» = **por clasificación**, en un cuadro aparte, no columnas nuevas en cada producto.
- Kilos (y los litros que el informe no trae) **leídos del nombre del producto**.
- Filtros **con casillas tipo Excel**.
- Al comparar, **los dos años**.

**Litros y kilos** (`VentasParcelar.medidaNombre`, módulo puro):
- El informe solo trae LITROS, y solo para ~82 productos (los propios de PARCELAR). Ningún producto trae kilos.
- La presentación se lee del nombre y se toma la ÚLTIMA medida (va al final): «CONTRA 200 SC X 200 CC» = 0,2 L.
- Litros: «X LITRO», «X LT», «XLT», «X 20 LITROS», «X 20 L», «X 200L», «X 500 ML», «X 250 CC», «X GALON» = 4 L (como en el informe).
- Kilos: «X KILO», «X 25 KG», «X 25 KILOS», «X 25 KLS», «X 500 GR», «X50GR», «X 50 G», «X K» al final, «LIBRA» = 0,5 kg.
- Sin número no cuentan «L», «ML», «CC», «GR» ni «G» (así «ESAM*L» no es un litro).
- Por línea del informe, `preparar` deja `litrosT` (LITROS del informe; si viene vacía, cantidad × presentación en litros), `kilos` y `med` ('L', 'KG' o ''). `cerrar` suma `litrosT`, `kilos` y `netoSinMed`.
- Litros y kilos son netos de devoluciones y **sin bonificadas**, como los litros de siempre.
- **Lo que ya existía no cambió**: la tarjeta «Litros vendidos» y la columna «Litros» de la tabla siguen saliendo solo de la columna LITROS del informe. Por eso el cuadro da más litros (2026 ene–nov: 28.410 L contra 23.901).
- Comprobado con los 210 nombres reales: 61 casos a mano, todos bien. Hay 14 productos sin medida en el nombre («SIN USO», «MATERIA PRIMA», «FOSFATO MONOAMONICO K», «EMAZOATE…»): suman a la venta neta pero no a litros ni kilos, y el cuadro lo avisa.

**Cuadro «📊 Por línea (clasificación)»** (`VentasParcelar.resumenLinea` + `dVpPintarLinea`; contenedor `#vp-prod-linea` en el card de Productos, entre los chips y la tabla):
- Agrupa las filas que muestra la tabla de productos, después de la búsqueda, los chips o el selector de estado y los filtros ▾.
- Columnas: productos, litros, kilos, venta neta y % de participación con barra. Al comparar, cada celda muestra el año elegido y debajo el anterior con la variación.
- El % es sobre la venta neta de los productos de la tabla, así que las líneas suman 100 %. Con la tabla filtrada, el TOTAL dice además qué % es del total del período.
- Clic en una línea = filtro de Clasificación de **toda la pestaña** (desde el 2026-12-14; antes solo de la tabla); otro clic lo quita.
- Cada producto cuenta en la clasificación de la tabla (la de más líneas). Hay 4 productos con líneas en dos clasificaciones (p. ej. «IAS1 AJOAJI X LITRO»), así que el cuadro puede diferir algo de la tarjeta «Por clasificación» de arriba, que suma por línea del informe.

**Filtros ▾ por columna** (`DVP_COLFIL`, `dVpColFil*`; `dVpVista.prodCol` = campo → valores marcados):
- Están en Producto, Unidad, Clasificación y, al comparar, Estado («Vendido los dos años», «Nuevo en 2026», «Sin ventas en 2026», «Sin facturas»).
- La lista se agrega al `body` con `position: fixed`, porque la tabla está dentro de `.vp-scroll`, que la recortaría.
- Trae buscador, «(Seleccionar todo)» y el conteo de cada valor. Funciona como Excel: al buscar quedan marcados los que coinciden, y «Aceptar» o Enter filtra a esos. Todo marcado = sin filtro. Sin nada marcado no se puede aceptar.
- Cada lista ofrece solo los valores de las filas que dejan pasar los OTROS filtros (en cascada).
- Se cierra con Escape, con un clic fuera o al desplazar la página.
- El botón ▾ se pinta en azul si su filtro está activo, y «✕ Quitar filtros de columnas» los quita todos.
- Los filtros se reinician al cambiar de año, al activar o quitar la comparación y con «Limpiar».
- **Solo filtran la tabla y el cuadro**: no tocan las tarjetas, las otras tablas ni el Excel.
- La posición usa `visualViewport`, porque en el celular esta página es más ancha que la pantalla (desborde de la barra de navegación, anterior a esto).

**Columna «Und. bonificadas» fuera de la tabla** (2026-12-11, pedido del usuario; `dVpPintarProductos` y `DVP_COLS_PROD`, `ventas-parcelar.js?v=20261211a`): solo se quitó de la VISTA de la tabla de productos sin comparar (la comparativa no la tenía). Las bonificadas siguen en la tarjeta «Unidades vendidas», en el cálculo (`r.bonif`) y en los Excel (columna «Unidades bonificadas»). Para volver a mostrarla, restaurar la columna `k: 'bonif'` y su clave en `DVP_COLS_PROD`. Probado con la página real y Supabase simulado (cabeceras, 9 celdas por fila, orden guardado en `bonif` vuelve a venta neta, sin errores de consola).

**Varias zonas a la vez en «Por zona»** (2026-12-11, pedido del usuario; `ventas-parcelar.js?v=20261211c`; sin migración): el filtro de zona pasó de un texto a una **lista** (`dVpVista.zona` = `[]` → todas; `VentasParcelar.listaFiltro` acepta texto o lista y `calcular` / `comparar` aceptan ambos). Vendedor, unidad y clasificación siguen siendo un solo valor.
- **Cómo se elige**: cada clic en una fila de «Por zona» (o en su casilla) **suma o quita** esa zona (`dVpFiltrarPor`); «✕ Quitar selección» en el subtítulo de la tarjeta, «✕ Limpiar» y el desplegable «Zona» de arriba (muestra «Varias zonas (n)»; elegir una del desplegable deja solo esa) también la cambian. Cambiar de año la reinicia. El chip del período y el Excel dicen «zonas A, B».
- **La tabla muestra SIEMPRE todas las zonas** (con los demás filtros): `calcular` devuelve `porZonaTodas` y `totalZonas` (todas las zonas sin el filtro de zona; su % es sobre ese total) y la tabla usa `DVP_DIMS.zona.lista = 'porZonaTodas'`; si no, al elegir una zona desaparecerían las demás y no se podría sumar otra. El pie trae «TOTAL» (todas) y, con selección, «SELECCIÓN (n)» (`opts.pie2` de `dVpTabla`; su % es la participación de la selección). Comparando (`comparar().porZonaTodas`) igual, y una zona que solo vendió el año anterior también se puede elegir.
- **Lo demás sí sigue la selección** (tarjetas, mes a mes, vendedor, unidad, clasificación, clientes, productos y los Excel). La hoja «Por zona» del Excel trae solo las zonas elegidas (`porZona`), como el resto del Excel.
- Una zona elegida que otro filtro deja sin ventas (p. ej. otro vendedor) sigue contando como elegida pero no sale en la tabla: se ve el «n elegidas» y el botón para quitarla.
- Probado con la lógica en Node (23 comprobaciones: texto y lista, universo y % de `porZonaTodas`, clientes únicos, rango de meses, comparación) y con la página real + Supabase simulado: clics reales en filas y casillas, quitar una, desplegable, «Quitar selección», «Limpiar», comparación 2026 vs 2025 con una zona solo de 2025, los dos Excel, ancho 1500 px y sin errores de consola. **No se probó con un usuario real ni con los datos de producción.**

**Excel**: hoja nueva **«Por línea»** antes de «Detalle», en los dos Excel (`dVpHojaLinea`). Trae todos los productos del período, sin los filtros de la tabla. Columnas: litros, kilos, venta neta, % y «venta neta sin litros ni kilos»; al comparar, las de los dos años más su variación.

**Cifras 2026 ene–nov**:
- Bio estimulantes 8.706 L, $391 M (28,7 %); Fungicida 302 L + 6.295 kg, $178 M (13,0 %).
- 6.295 kg de Fungicida = CUFIGA X 500 GR: 9.680 ud = 4.840 kg; Oxicloruro X K: 820 kg; Fostal X 500 GR: 582 kg; …
- Total 28.410 L y 8.549 kg; en 2025, 36.472 L y 14.487 kg.

**Probado** con el arnés de navegador y los dos Excel reales:
- Venta neta por clasificación contra SQL: igual, salvo los $86.000 de AJOAJI, que esperadamente cambian de grupo.
- Litros del informe contra SQL, kilos producto por producto, totales y % = 100 en los dos años.
- 33 comprobaciones de comportamiento: lista, cascada, buscar + Enter, Escape, clic fuera, quitar filtros, clic en una línea, chips + lista, Estado al comparar, Excel de las dos vistas, reinicio al cambiar la comparación y escape de HTML.
- Clics reales del ratón en la lista. 1366 px y 375 px, con la lista dentro de lo visible. Sin errores de consola.
- **No se probó** con un usuario real.

### Indicadores PARCELAR: filtrar con un clic toda la pestaña (2026-12-14)

Pedido del usuario: un clic en un vendedor (en «Venta neta por vendedor y mes»), un cliente, una línea (clasificación) o un producto filtra el resto de indicadores. Sin migración.

- **Dónde se hace clic**: filas de la tabla vendedor × mes, de Clientes y de Productos (con y sin comparar) y del cuadro «Por línea». Las tablas de arriba ya filtraban. Otro clic en la fila resaltada lo quita.
- **Cliente y producto** son filtros nuevos (`dVpVista.cliente` / `.producto`, la clave en mayúsculas; `calcular` los aplica por `cliKey` / `prodKey`, así que valen para los dos años y el Excel). No tienen lista desplegable: salen como fichas
  («Cliente: … ✕») bajo los filtros, en el encabezado del período y en el Resumen del Excel. «Limpiar», cambiar de año o que ya no existan en los datos los sueltan. Un solo valor por filtro (la única selección múltiple es la de zonas).
- **«Por línea»** pone el filtro global de Clasificación (`dVpVista.clasif`, por línea del informe), ya no el filtro ▾ de la tabla. Con los 4 productos que tienen líneas en dos clasificaciones, la cifra filtrada puede diferir un poco de la del cuadro antes del clic.
- La tabla donde se hace clic también queda filtrada (se ve solo lo elegido). `dVpSinSaltar` deja su tarjeta en el mismo sitio de la pantalla al repintar.
- Probado con la página real, los dos Excel reales y Supabase simulado (48 comprobaciones: cifras contra la suma de las líneas, con y sin comparar, combinaciones, fichas, «Limpiar», Excel, cambio de año, HTML en un nombre; clics reales; 1400 y 375 px; sin errores de consola).
  **No se probó con un usuario real.** En local, `npx serve` quita el «.html» y la página entra en bucle al login: abrir la página de prueba sin extensión.

**Nota al pie sin las bonificadas** (2026-12-14, pedido del usuario; `ventas-parcelar.js?v=20261214b`): `dVpPintarNota` ya no las explica ni las menciona. El cálculo no cambió, y las tarjetas («+ N bonificadas»), el cuadro «Por línea» y el Excel las siguen mostrando.

### Indicadores PARCELAR: filtro cruzado por mes (2026-12-14)

Pedido del usuario. Decisiones: **varios meses a la vez** (como las zonas) y el gráfico y la tabla por mes **siguen mostrando todo el rango, con los elegidos resaltados**. Sin migración.

- **Dónde se hace clic**: cualquier punto de la franja de un mes en el gráfico «Ventas por mes», la fila de la tabla (con casilla) o el encabezado del mes en «Venta neta por vendedor y mes» (clic en una fila de vendedor sigue filtrando
  por vendedor). Se quita con otro clic, la ficha «Mes: … ✕», «✕ Quitar selección» / «✕ Quitar meses» o «✕ Limpiar».
- **Estado**: `dVpVista.meses` = lista de `'YYYY-MM'` dentro del rango «Desde / Hasta» (los que quedan fuera se sueltan). Comparando, los mismos meses del año anterior (`comparar` los lleva de año).
- **Cálculo** (`calcular`, `f.meses`): todo sale de las líneas de esos meses, salvo `porMesTodas` / `totalMeses` (gráfico y tabla) y `matriz` (vendedor × mes: todas las columnas; el total de cada vendedor es lo elegido), que no
  llevan el filtro de mes, igual que `porZonaTodas` con las zonas. `porMes` / `meses` = solo los elegidos (Excel). Con meses elegidos, la tabla por mes suma la fila «SELECCIÓN (n)»; el acumulado de pantalla es el de todo el rango y el del Excel, el de lo elegido.
- **`dMixedChart`** (`dashboard.js`, compartido): dos opciones nuevas y opcionales, `activos` por serie (atenúa barras) y `opts.onClick(índice)`. Los demás gráficos no cambian. El clic se aplaza con `setTimeout` porque repintar destruye el gráfico.
- Probado con la página real, los dos Excel reales y Supabase simulado (clics reales en el gráfico; cifras contra la suma de las líneas; 150 combinaciones de filtros contra el cálculo publicado; comparación, Excel, 375 px; sin errores de consola).
  **No se probó con un usuario real.**

## Dashboard: pestaña «Rentabilidad Parcelar» (costo de lo vendido por PARCELAR)

Pedido 2026-12-11 con `INFORME DE COSTO PARCELAR OK.xlsx` (lista de costos de PARCELAR: hojas `COSTO ` y `LIQUIDACION `, 23 productos). Pestaña nueva del Dashboard (`dashboard.html`, botón «💰 Rentabilidad Parcelar» junto a «Indicadores PARCELAR»)
que cruza las **ventas ya cargadas en Indicadores PARCELAR** (tabla `VentasParcelar`) con esa lista de costos y calcula costo, margen bruto y margen % por producto y presentación, con el costo emparejado por **nombre y presentación**
(500 CC = 500 ML = 0,5 L). **Estado (2026-12-11): migración remota `create_costos_parcelar` APLICADA en producción** (con `apply_migration`, el mismo SQL del repo; verificada: tablas vacías, RLS activa con 4 + 3 políticas, 2 triggers de auditoría solo en las cargas, 5 CHECK, índice único,
`anon` sin acceso a las tablas ni a la función, `authenticated` sin TRUNCATE ni UPDATE del detalle, 0 avisos nuevos del asesor de seguridad; las 2 cargas de ventas y los permisos existentes intactos). **El código está listo y probado pero SIN commit** y **falta que el administrador cargue el Excel**
con «📤 Cargar costos»: hasta entonces la pestaña dice «Aún no hay una lista de costos cargada».

Decisiones del usuario:
- **Costo = hoja LIQUIDACION** (lista de precios mayorista: trae costo, venta y % de utilidad por presentación; incluye 5 productos NUTRICION que la hoja COSTO no trae). La hoja COSTO difiere ~4 % en mediana (22 de 75 pares son menores): el lector también la acepta, pero solo trae costos (sin precio de lista).
- **Ventas = el informe de contabilidad** ya cargado en Indicadores PARCELAR (venta neta FV − DMC; Pedidos no interviene).
- **Quién la ve = igual que Indicadores PARCELAR**: administrador o permiso `dashboard_ventas_parcelar` (no hay clave nueva en `usuario_modulos`). **Cargar el Excel de costos: solo el administrador** (botón «📤 Cargar costos»).
- **Extras**: resumen por línea, precio real contra la lista mayorista y la lista de costos cargada (sub-pestaña «🧾 Lista de costos»).

**Datos sensibles**: el JS del panel es público, así que la lista de costos NO está en el repositorio: se carga desde la pestaña y queda en la base. En `rentabilidad-parcelar.js` solo hay equivalencias de nombre (no sensibles).

**Modelo** (`supabase/migrations/create_costos_parcelar.sql` + `_rollback.sql`):
- `CostosParcelarCargas` (una fila por carga: archivo, hoja, `Fecha_Lista`, filas, productos, quién y cuándo; una vigente) y `CostosParcelar` (una fila por producto y presentación: `Linea`, `Producto`, `Presentacion` en litros o kilos, `Presentacion_Txt`, `Costo`, `Precio_Lista`, `Pct_Utilidad`).
  Único por (carga, producto en mayúsculas, presentación). Auditoría solo en las cargas (no por fila, a propósito).
- RLS calcada de `VentasParcelar`: leer = admin o `user_has_module('dashboard_ventas_parcelar')`; escribir = admin; `anon` sin acceso. REVOKE ALL y GRANT mínimo.
- RPC `cargar_costos_parcelar(p_carga, p_filas)` (SECURITY INVOKER; admin si hay sesión): reemplaza TODA la lista en una transacción (bloqueo, borra, marca la carga anterior como no vigente, inserta). Desde JS:
  `apiPost({action:'cargarCostosParcelar', carga:{Archivo,Hoja,Fecha_Lista}, filas})` y `apiGet('getCostosParcelar')` (`shared.js`). Backup (`BACKUP_TABLES`) y el filtro de Auditoría incluyen las tablas.
- **Orden de despliegue**: aplicar la migración con `apply_migration` (ANTES de publicar el código) → publicar → el administrador carga el Excel con el botón. Sin la migración, el resto del Dashboard no se afecta.

**Cómo se empareja el costo** (`RentabilidadParcelar.emparejar`, módulo puro de `js/rentabilidad-parcelar.js`, que también se exporta a Node):
- **Nombre**: se quita el código del informe («E5 », «GR02 », «NE01 »), mayúsculas, sin tildes, espacios ni signos. La clave de la lista debe ser igual a la de la venta o un prefijo seguido de una presentación
  (`X`, `LITRO`, `GALON`, `KILO`, `CAN`, `CC`, `ML`…), así «YODOPLUS» no se confunde con «YODO» y «NOI-10» no con «NOI-1». Gana el nombre más largo de la lista («PEGASSO PH» sobre «PEGASSO»).
  Equivalencias (`ALIAS_PRODUCTO`): `PESASSO`→`PEGASSO` (la lista lo escribe mal), `FERTIHUMI`→`HUMI`, `AFINADORCALCIOBORO`→`AFINADORCAB`, `LOMBRICROP` se ignora; «NEMATO CROP» = «NEMATOCROP» sale solo de quitar los espacios.
- **Presentación**: en litros o kilos (250 CC = 0,25; 500 CC/ML = 0,5; LITRO/KILO = 1; GALON = 4). Se prueba primero la **columna Presentación del informe de ventas** (`VentasParcelar.pres`, agregado a `preparar`; es la confiable en los productos propios)
  y, si no coincide o no viene, la que dice el nombre (`medidaNombre`). Tolerancia 1e-9.
- **Tres estados**: `ok` (con costo), `sin_pres` (el producto está en la lista pero no esa presentación: 100 CC, 60 L, 200 L, 500 ML de MICROZUL…) y `sin_producto` (no está: GREEN 40 F, GREEN VAX, MOLUSKILL, BA BO ZINC, AJOAJI, NEMOCAP —mal escrito—, CARVAL…).
  **No se estima ningún costo**: sin costo la venta queda «Sin costo» y no entra al margen (la cobertura dice qué parte de la venta tiene costo). El tooltip del estado dice con qué fila de la lista se emparejó o qué presentaciones trae.
- Al 2026-12-11 (ventas 2026): 63 de 82 productos PARCELAR con costo; 19 sin costo (8 no están en la lista, 11 sin esa presentación).

**Cuenta** (`RentabilidadParcelar.calcular`):
- Unidad de negocio por defecto = **PARCELAR** (CARVAL, OPORTUNIDAD y GERMISEMILLAS no tienen costos en la lista; se pueden ver quitando el filtro, saldrán «Sin costo»).
- Venta y unidades = facturas − devoluciones, **sin las líneas bonificadas** (valor unitario menor a $10) y sin notas crédito (como Indicadores). Las bonificadas **no restan del margen**, y **la pestaña y su Excel no muestran información de bonificados** (pedido 2026-12-11): sin tarjeta «Costo de lo bonificado», sin «· N bonificadas» bajo el producto y sin sus columnas ni filas en el Excel.
  **Ni la nota de cálculo ni la hoja «Criterios» lo mencionan** (la nota dice solo «sin las notas crédito», aunque las líneas con valor unitario menor a $10 siguen sin contarse; por eso la venta puede diferir unos pesos del informe). `RentabilidadParcelar.calcular` sigue devolviendo `bonifUnd` / `bonifCosto` / `bonifVal` por producto y en el total (ya no se pintan); para volver a mostrarlos hay que restaurar la tarjeta, el subtítulo del producto y esas columnas del Excel.
- Margen bruto = venta con costo − costo; margen % sobre la venta con costo; con venta ≤ 0 el margen % no se calcula. Se concilia con Indicadores: venta neta de Indicadores = venta + valor simbólico de las bonificadas.
- **Una sola lista de costos, sin vigencia por fecha**, aplicada a cualquier año; si la lista es de un año distinto al que se ve, el encabezado lo avisa. Los costos de LIQUIDACION salen de otro libro fechado 2026-12-02; la lista del Excel es del 2026-01-15.

**Pantalla** (`js/rentabilidad-parcelar.js`, funciones `dRp*`; usa `dVpCargarCargas` / `dVpCargarAnio` / `dVpTabla` de `ventas-parcelar.js`, que carga ANTES, y `dashboard.js`, que la conecta en `D_TABS`, `switchDashTab`, `loadDashboard` y `buildDashboard`):
- Filtros propios: año, desde / hasta por mes, unidad de negocio (PARCELAR) y clasificación; los filtros generales del Dashboard se ocultan. Tarjetas: venta neta, costo, margen $, margen % y venta con costo (cobertura).
- «Rentabilidad por línea» (clasificación del informe) con TOTAL y % de la venta y del margen; «Rentabilidad por producto y presentación» ordenable, con búsqueda y filtro de estado (con costo / sin costo / no está en la lista / falta presentación / margen negativo),
  precio promedio contra precio de lista y utilidad real contra la de la lista; sub-pestaña «Lista de costos» con lo vendido de cada costo.
- Excel `rentabilidad_PARCELAR_<año>_<fecha>.xlsx`: Resumen, Rentabilidad, Por línea, Sin costo, Lista de costos y Criterios (con las equivalencias usadas).
- Carga del Excel (`#rp-overlay`): lee la hoja que trae costo (y venta) por presentación (`leerLibroCostos`), detecta el encabezado, arrastra la línea, convierte «500 CC / LITRO/KILO / 4 LITROS» a litros, **bloquea** con costos no numéricos, ≤ 0 o repetidos, avisa productos sin costo y
  muestra cuánto de la venta del año quedaría con costo con esa lista ANTES de reemplazar la vigente.

**Probado**:
- La migración en una transacción revertida contra producción con usuarios reales simulados (admin carga y recarga, duplicados, costos ≤ 0, sin permiso, con permiso sin poder cargar, `anon`, auditoría de las cargas). Después se verificó que producción quedó limpia (sin tablas ni funciones).
- El módulo puro en Node con las dos hojas reales (231 comprobaciones): 100 costos en LIQUIDACION y 76 en COSTO (suma de costos igual a un cálculo independiente en Python), errores, fechas, ~50 emparejamientos con nombres reales de ventas y la aritmética de `calcular`.
- La página real `dashboard.html` con Supabase simulado: el Excel real subido por el modal, **ventas sintéticas con los nombres reales de producto** (los precios son inventados) y 80+ comprobaciones: cifras contra un cálculo a mano y contra Indicadores, filtros, orden, búsqueda, lista, Excel de 6 hojas, reemplazo de lista,
  archivos inválidos, falla de la base, perfiles (admin / solo ver / sin permiso), tabla ausente, lecturas caídas, HTML inyectado escapado, clics reales, 1366 px y 375 px sin desborde del panel, «Volver a cargar» estando en la pestaña. Sin errores de consola.
- **No se probó** con usuarios reales ni con las ventas reales de producción en pantalla (hay que cargar el Excel con el botón y revisar las cifras). La migración ya aplicada se verificó por catálogo (objetos, RLS, privilegios) y, tras el fallo de abajo, con una carga y un reemplazo reales en una transacción revertida.
- **⚠ Fallo en la primera carga real (2026-12-11): «DELETE requires a WHERE clause».** La API de Supabase (rol `authenticator`: `session_preload_libraries = supautils, safeupdate`) rechaza todo `DELETE`/`UPDATE` sin `WHERE`, también dentro de una función
  llamada por RPC. `cargar_costos_parcelar` borraba la lista con `DELETE FROM "CostosParcelar"` a secas. Mis pruebas anteriores corrían como `postgres` (sin esa extensión) y no lo detectaron; `LOAD 'safeupdate'` no está permitido desde la conexión del MCP, así que no se puede reproducir ahí.
  Corregido el mismo día (migración remota `cargar_costos_parcelar_delete_con_where`, y `create_costos_parcelar.sql` ya trae el estado final): `DELETE … WHERE "Carga_Id" IS NOT NULL`. **Toda RPC que reemplace una tabla completa debe llevar un `WHERE` explícito** (como `cargar_ventas_parcelar`, que filtra por año);
  revisar el cuerpo con `pg_get_functiondef` en vez de fiarse de una prueba como `postgres`. Verificado después en producción (transacción revertida, rol `authenticated` + administrador real): 1.ª carga 3 filas, reemplazo que borra 3 y deja 1, una sola carga vigente, 3 registros de auditoría de cargas, no administrador → 42501, y producción quedó limpia.

### Rentabilidad Parcelar: segunda lista de costos «Carval» (2026-12-15)

Pedido 2026-12-15 con `PRECIOS COMPRA PRODUCTOS CARVAL.xlsx` (lista de precios de **compra** a Carval, fechada 2026-06-03, «válidos hasta el 31 de agosto»). Los productos Carval del informe de ventas (unidad `CARVAL`, nombres como «CV01 CERTUS 70 WS X 100 GR CV») salían todos «Sin costo»; ahora toman el costo de esta lista.
**Estado (2026-12-15): migración remota `costos_parcelar_lista_carval` APLICADA en producción** (con `apply_migration`, el mismo SQL del repo; verificada: la carga existente de PARCELAR quedó `Lista = 'PARCELAR'`, vigente y con sus 100 filas; CHECK, índice único por lista y función nueva presentes; `anon` sin EXECUTE; antes se probó en una transacción revertida, ver «Probado»). **El código sigue SIN commit ni publicar** y falta que el administrador cargue el Excel de Carval. **Orden: migración (hecha) → publicar el código → el administrador carga el Excel de Carval con «📤 Cargar costos».** Si el código sale antes que la migración, la pestaña entera avisa «Falta aplicar la migración costos_parcelar_lista_carval.sql» (la lectura pide la columna `Lista`) y no muestra nada hasta aplicarla; no hay camino de carga que pise la lista de PARCELAR, porque sin lectura no se llega al botón.
**Los costos NO van en el repositorio** (el JS es público): se cargan desde la pestaña y viven en la base, igual que la lista de PARCELAR.

Decisiones del usuario:
- **Dos listas independientes**, cada una con su propia carga vigente: «PARCELAR» (la de siempre, con precio de lista) y «CARVAL» (solo el precio de compra: `Precio_Lista` y `Pct_Utilidad` quedan vacíos). Cargar una **no toca** la otra. El botón sigue siendo uno solo («📤 Cargar costos»): detecta cuál es por el contenido del Excel y el botón de confirmar dice «Cargar/Reemplazar la lista Carval|PARCELAR».
- **Una sola lista sin fechas de vigencia** (también la de Carval), aplicada a todas las ventas de cualquier año; el encabezado de la pestaña muestra la fecha de cada lista y avisa si es de otro año que el que se ve. Cuando salga una lista nueva se reemplaza.
- **Vista inicial = PARCELAR + CARVAL + OPORTUNIDAD** (`DRP_UNIDAD_DEF`; el selector de unidad ofrece además Todas y cada unidad sola; «Limpiar» vuelve a esa vista). GERMISEMILLAS queda fuera de la vista inicial (no tiene costos).
- **GRADUS 43 SC**: el Excel lo trae dos veces; vale el de las filas visibles (tebuconazol: $22.863 por litro y $12.617 por 500 ml), no el de las filas ocultas ($66.950 / $33.990; el $66.950 es idéntico al de FIPRID 500 ml, parece copiado, y con él el producto daría pérdida).
- **Oxicloruro de cobre y Boro 21 SÍ**: el Excel no trae presentación; se toman **por kilo** (`CARVAL_SIN_PRES`, con aviso en la carga). En el informe de ventas están en la unidad OPORTUNIDAD, no en CARVAL (por eso la vista inicial incluye esa unidad). Margen ≈ 15,8 % y ≈ 13,2 %.
- **Quedan «Sin costo» a propósito** (el usuario no los marcó): **WIPE OFF** 1, 4 y 20 L (filas ocultas; ≈ $14 M de venta en 2026) y **COMBO SEMBRO** (fórmula sin presentación). Tampoco hay costo para CV19 PILAR MD ni «ESAM*L SIN USO» (no están en la lista).

Reglas del lector (`RentabilidadParcelar.leerHojaCarval`, `leerLibroCostos`):
- Formato **largo**: una fila por producto y presentación, con la presentación dentro del nombre («FOSTAL 80 WP x 500 g») y una sola columna «PRECIO COMPRA». Se reconoce la hoja que tiene las columnas PRODUCTO y PRECIO COMPRA; la fecha sale de la celda de arriba del encabezado.
- **Las filas ocultas del Excel NO se cargan** (se leen con `XLSX.read(..., {cellStyles:true})`: sin eso SheetJS no informa `hidden`); la vista previa las lista como omitidas con el motivo «oculta». Lo mismo las filas sin presentación (salvo `CARVAL_SIN_PRES`). Bloquea con precio no numérico, ≤ 0 o producto + presentación repetidos.
- La línea es la categoría propia de Carval (FUNGICIDA, HERBICIDA…), sin arrastrar la anterior.

Emparejamiento (`ALIAS_PRODUCTO` ampliado: FICLORAN→FICLORAM, FICLORAMSL→FICLORAM, SAGUM25SC→SAGUM, FIPRID75SC→FIPRID, GRADUS43SC→GRADUS43, RUDOWN747→RUDOWN, HEXAZINONA75WG→HEXAZINONA, SHOCKUPIWG→SHOCKUPI36EG; `RE_COLA` acepta presentaciones pegadas como «100MLCV»). El informe de ventas no trae columna de presentación para Carval: sale del nombre (`medidaNombre`), como siempre. **Cada fila emparejada lleva `listaOrigen`** y la tabla «Lista de costos» tiene la columna «Lista»; los Excel exportados traen la lista en el Resumen, en la hoja «Lista de costos», en «Rentabilidad» y en «Criterios».

Base (`supabase/migrations/costos_parcelar_lista_carval.sql` + `_rollback.sql`): `CostosParcelarCargas."Lista"` (text NOT NULL default `'PARCELAR'`, CHECK `cpc_lista_valida` IN ('PARCELAR','CARVAL')); el índice único de «una sola vigente» pasa a ser **una vigente por lista** (`cpc_vigente_lista_uidx`); `cargar_costos_parcelar` lee `p_carga->>'Lista'` (por defecto PARCELAR, así una pestaña con código viejo sigue cargando PARCELAR) y borra **solo** el detalle de las cargas de esa lista, con `WHERE` explícito (regla de `safeupdate`, ver arriba). RLS y privilegios no cambian. Lectura: `apiGet('getCostosParcelar')` ahora devuelve `cargas:{PARCELAR,CARVAL}` y cada fila con su `Lista`; `apiPost({action:'cargarCostosParcelar', carga:{…, Lista}})`. Si la migración falta, `dRpErrTxt` lo dice con el código 42703.

Resultado con los Excel reales (Node y navegador coinciden): lista Carval = 29 costos de 16 productos, 0 errores, 2 avisos, 6 filas omitidas (5 ocultas + COMBO SEMBRO). Vista inicial: **90 de 125 productos con costo, cobertura 96,9 %, venta $1.355.922.148, costo $867.473.654, margen 34,0 %**; Carval solo: 25 de 30 productos con costo, margen 19,8 %. **Los 27 productos que cambian son todos Carval/Oportunidad y ninguno de PARCELAR** (63 de 81 con costo, margen 42,22 %, igual que antes).

Probado: el módulo puro en Node con el Excel real de ventas, el de costos de PARCELAR y el de Carval (antes y después, producto por producto); y la página real con Supabase simulado y los tres Excel reales subidos por el modal (vista previa de cada lista, cargar una y luego la otra sin que se pisen, tarjetas, selector, sub-pestaña «Lista de costos», Excel de 6 hojas, mensaje de migración faltante y recuperación, y que el botón y el modal no están para quien solo ve). La migración, en una transacción revertida contra producción con el administrador y un editor reales simulados (`request.jwt.claims` + rol `authenticated`; 10 comprobaciones): la carga existente queda `PARCELAR` y vigente; el administrador carga CARVAL (3 filas, 0 borradas) sin tocar las 100 de PARCELAR; recargar CARVAL borra solo sus 3 y deja una sola vigente; una carga sin `Lista` (código viejo) reemplaza solo PARCELAR y no toca CARVAL; lista «OTRA» → 22023; editor → 42501; `anon` sin EXECUTE; dos vigentes de la misma lista → `unique_violation`; el CHECK rechaza listas inventadas; repetir la migración no falla. Al terminar producción quedó igual (1 carga, 100 filas, sin columna `Lista`; solo avanzó la secuencia de ids, que no se revierte). El `DELETE … WHERE` no se pudo reproducir con `safeupdate` (no se puede cargar desde esta conexión): se revisó el cuerpo y todo `DELETE`/`UPDATE` lleva `WHERE`. **No se probó**: el rollback, la carga con un administrador real desde el navegador, ni con las ventas reales de producción en pantalla.

## Ingresos: Contabilidad ve también los ingresos de su empresa ORIGEN

Caso 2026-11-25 (Sharon Bajonero, contabilidad GREEN/IAS): no veía en `ingresos.html` el ingreso RESO-RE-0082 (Empresa_Origen GREEN, Empresa_Destino RESO, reenvase de la planta Mosquera). La política
`Ingresos_select` (`add_contabilidad_role.sql` 2026-08-20, repetida en `fix_reenvases_select_rls.sql`) solo dejaba a `contabilidad` ver las filas con `Empresa_Destino` propia. El aviso con el PDF sí le había llegado
(campanita); lo que faltaba era la fila en la lista.

- **Cambio** (`supabase/migrations/ingresos_contabilidad_ve_origen.sql`, migración remota `ingresos_contabilidad_ve_origen` **APLICADA el 2026-11-25** y verificada; rollback `..._rollback.sql`): solo la rama `contabilidad` de SELECT pasa a
  «destino propio **o** origen propio». El origen lleva la misma guarda que los demás roles (`Empresa_Origen` no nulo ni en blanco): `user_has_company(NULL o '')` devuelve true y sin ella las 160 filas sin origen se verían para toda la contabilidad.
  INSERT/UPDATE/DELETE no cambiaron (ya admitían origen o destino) y el resto de roles queda idéntico.
- **Efecto**: Sharon 255 → 450 ingresos, Karol (PARCELAR) 284 → 401, Lizeth (RESO) 178 → 180, Alison (IASO) 66 = 66. Nadie perdió filas y ninguna fila nueva con origen en blanco. En el Kardex el efecto es mínimo (las salidas de GREEN y PARCELAR
  desde su planta no cuentan; solo 2 filas de RESO del 2026-09-17, 187 ud). Kardex, Existencias, Inventario, Reportes, Dashboard y Legalización leen `Ingresos` con `getIngresos` bajo RLS: hoy ven lo mismo que admin/editor para su empresa.
- Probado en transacciones revertidas contra producción con usuarios simulados (`request.jwt.claims`): 10 usuarios de roles distintos, conteo independiente «destino u origen en mis empresas» igual al de la política, y verificación tras aplicar
  (Sharon y Lizeth ven el id 819, Alison y Karol no). **No se probó con la sesión real de Sharon en el navegador.**

## Salidas a producción: se ve la salida que cita un ingreso de retorno que el usuario ya ve

Caso 2026-11-25 (continuación del de «Ingresos: Contabilidad ve también los ingresos de su empresa ORIGEN»): Sharon Bajonero (contabilidad GREEN/IAS) ya veía el ingreso RESO-RE-0082 (origen GREEN, planta Mosquera) pero no la salida
RESO-RS-0263 a la que responde (`Ingresos.Reenvase_Ref`): `Reenvases_select` solo mostraba filas con `Empresa` o `Empresa_Destino` propia, y esa RS es de RESO y sin destino (va a la planta).
Esa RS y su RE **no mueven inventario de GREEN** (en `_kx_movs` solo afectan a RESO); por eso no entraba en el criterio «remisiones que afectan el inventario de mi empresa», que ya estaba cubierto al 100 % para Ingresos y Salidas
a producción tras la migración anterior (comprobado con las 5 cuentas de contabilidad: 0 filas sin ver). La regla de abajo es la de «reenvase relacionado», decidida por el usuario.

- **Cambio** (`supabase/migrations/reenvases_ver_por_ingreso_vinculado.sql`, migración remota `reenvases_ver_por_ingreso_vinculado` **APLICADA el 2026-11-25**, rollback `..._rollback.sql`): `Reenvases_select` suma una 4.ª condición:
  existe un `Ingresos` con `Reenvase_Ref <> ''` igual a la `Remision` de la salida. La subconsulta corre bajo la RLS de Ingresos del propio usuario, así que **la salida se ve si el usuario ve el ingreso de retorno que la cita**
  (si cambia quién ve cada ingreso, esto lo sigue). Solo lectura: INSERT/UPDATE/DELETE siguen exigiendo `Empresa` propia (Sharon ve la RS-0263 pero no puede editarla ni borrarla). Se ven todas las líneas de la remisión.
  **Una salida sin ingreso de retorno registrado todavía no se ve**: la relación nace al registrar el retorno. La regla vale para todos los roles (también editores con la empresa), igual que `Ingresos_select`.
- **Efecto**: Sharon 177 → 225 líneas, Karol (PARCELAR) 135 → 146, Lizeth (RESO) 147 → 156, Alison (IASO) 81 = 81; editores con GREEN/PARCELAR/IAS +11 y Jhon Paez +1; nadie pierde filas. Los 143 ingresos con `Reenvase_Ref`
  apuntan a una salida existente (93 remisiones distintas) y existe `idx_ingresos_reenvase_ref`. Las filas nuevas son de otras empresas, así que no deberían mover las cifras por empresa de Kardex/Existencias (razonado, no probado en el navegador).
- Probado en transacciones revertidas contra producción con 18 usuarios simulados (lo visible después = lo anterior + las salidas citadas por un ingreso visible, diferencia 0) y, tras aplicar, con Sharon, Lizeth, Karol y Alison.
  **Ojo al probar en un solo bloque**: simular el `DELETE` de un usuario antes de medir a otro contamina la medición (pasó una vez). **No se probó con la sesión real de Sharon en el navegador.**

## Vencimientos de vehículos (`vehiculos-vencimientos.html`) + aviso al grupo de WhatsApp

Pedido 2026-11-25 (operaciones). Control de **SOAT y técnico-mecánica** por placa, con un aviso diario al grupo de WhatsApp de lo vencido y por vencer. Los datos vienen de `Relación carros Holding.xlsx` (10 vehículos).
**Estado (2026-11-25): MIGRACIÓN APLICADA EN PRODUCCIÓN** (remotas `create_vehiculos_vencimientos`, `vehiculos_vencimientos_avisos_solo_lectura` y `vehiculos_vencimientos_privilegios_minimos`; el archivo del repo ya trae el estado final de las tres). **Los 10 vehículos y 17 documentos del Excel ya están cargados** (carga inicial del 2026-11-25, `creado_por_nombre = 'Carga inicial (Relación carros Holding.xlsx)'`, `BTI1756` entró como `BTI756`; sin marcas de aviso, así que el primer aviso llevará 6 documentos: 5 vencidos y el SOAT de HKT455 a 22 días), y desde el 2026-11-25 también: **Edge Function `vencimientos-vehiculos-aviso` DESPLEGADA** (v1, `verify_jwt=false`; sin credenciales responde 401/403/405 y CORS correcto), migración remota `vehiculos_vencimientos_token_cron` aplicada y secretos del cron en Vault (`vencimientos_vehiculos_cron_secret`, 64 caracteres, validado, y `vencimientos_vehiculos_url`; `pg_net` instalado). Pasarela **Whapi.Cloud** (canal «Your First Channel» en prueba gratuita **hasta el 2026-12-01**, luego US$35/mes; el usuario puso `WA_PROVIDER`, `WA_TOKEN` y `WA_GROUP_ID` en Supabase). **Primer envío real hecho el 2026-11-25** (disparado desde la base como lo hace el cron: HTTP 200, 6 documentos, historial `automatico/enviado`, 6 marcas en `VehiculosVencimientosEstado`; el usuario confirmó que **llegó bien al grupo**). **Cron PROGRAMADO el 2026-11-25** (`cron.job` id 3, `vencimientos-vehiculos-aviso`, `0 13 * * *` = **8:00 a. m.** Colombia desde el 2026-11-26 —antes 7:00—, usa los secretos de Vault). Como todo quedó marcado, **no habrá aviso automático hasta el 2026-12-02** (vencidos: recordatorio semanal; SOAT de HKT455: escalón de 15 días), salvo que se carguen o cambien fechas. La primera ejecución del cron (2026-11-26, 7:00 a. m.) corrió bien: HTTP 200, sin nada nuevo que enviar. El código del módulo **se publicó el 2026-11-25** (commit `26cdf64` en `main`). Desde el 2026-11-26 hay además aviso por la **campanita** del panel (subsección de abajo). Verificado en producción: RLS activa y 9 políticas, permisos por rol (`anon` nada; `authenticated` solo lee el historial y no toca Estado; funciones internas solo `service_role`), `Vehiculos` y `usuario_modulos` (260 filas) intactos, y sin avisos nuevos del asesor de seguridad salvo el INFO «RLS sin política» de `VehiculosVencimientosEstado`, a propósito.
**Whapi pasó al plan Sandbox GRATIS el 2026-12-02** (decisión del usuario, para no pagar US$35/mes): la prueba venció el 2026-12-01 y el envío automático del 2026-12-02 a las 8:00 falló con `whapi respondió 404: Channel not found` (fila 2 de `VehiculosVencimientosAvisos`, `automatico/error`, sin marcas). Se pausó el cron id 3 unas horas; el usuario creó el canal Sandbox con el mismo número dedicado y cambió `WA_TOKEN` (`WA_GROUP_ID` igual). Prueba disparada desde la base con el mismo comando del cron: HTTP 200 `{"enviado":true,"documentos":5}`, historial `automatico/enviado`, 5 marcas; cron id 3 reactivado. Límites del Sandbox (sin vencimiento ni tarjeta): 5 conversaciones/mes (el grupo es UNA), 150 mensajes/día, **1.000 llamadas a la API/mes**, un Sandbox por cuenta y «actividad periódica» sin definir; este aviso usa ~30 llamadas/mes. Si Whapi vuelve a responder 404 o 402, revisar el canal en panel.whapi.cloud; la alternativa gratuita evaluada es WAHA autoalojado (la función ya soporta `WA_PROVIDER=waha`).
**⏸ WhatsApp DESACTIVADO otra vez el 2026-12-02** (decisión del usuario, después de que el mensaje de prueba del Sandbox quedara «Esperando el mensaje» en el grupo): `cron.alter_job(3, active := false)`. El aviso diario queda solo en la **campanita** (id 4), que desde ese día sale a pantalla completa (ver abajo). Para reactivar: `select cron.alter_job(3, active := true);`.
**Botón «📲 Enviar aviso ahora» QUITADO el 2026-12-02** (pedido del usuario; `vehiculos-vencimientos.html` sin el botón ni su ventana de vista previa, `js/vehiculos-vencimientos.js?v=20261202a` sin `vvAbrirAviso` / `vvEnviarAviso` / `vvInvocarAviso`). La página ya no llama a la Edge Function; el historial de avisos y «Ver mensaje» siguen. La función `vencimientos-vehiculos-aviso` NO se tocó: sigue aceptando `vista_previa` / `enviar` de quien tenga permiso de editar si alguien la llama directamente (para cerrarlo del todo, quitar esa entrada en la función y redesplegar). Las menciones del botón más abajo son historia. Probado con un arnés de navegador y un Supabase simulado (editor: solo «Agregar vehículo» y «Actualizar»; solo-ver: solo «Actualizar»; lista, historial con «Ver mensaje» y formulario de alta sin errores).
- **Tablas nuevas e independientes** (`supabase/migrations/create_vehiculos_vencimientos.sql` + `_rollback.sql`; aplicar con `apply_migration` ANTES de publicar el código): `VehiculosVencimientos` (placa única en mayúsculas, propietario, identificación C.C./NIT, `Activo`),
  `VehiculosVencimientosDocs` (una fila por vehículo y documento `SOAT | TECNOMECANICA`, `Fecha_Vencimiento`; para otro documento hay que ampliar el CHECK `vvd_documento_valido`), `VehiculosVencimientosEstado` (último escalón avisado por documento; solo la Edge Function, sin políticas)
  y `VehiculosVencimientosAvisos` (historial, solo lo escribe la función). **No tocan `"Vehiculos"`** (catálogo de Legalización de gastos): esa tabla mezcla 7 placas reales con 5 entradas que no lo son (Caja menor, Dia de la Salud, PLANTA GREEN, RAM, Viaje Medellin) y solo la leen quienes tienen permiso de Legalización; decisión del usuario: tabla propia.
  Auditoría estándar del panel en vehículos y documentos (`set_auditoria_row` + `fn_audit_log`); `js/backup.js` y el filtro de `auditoria.html` incluyen las tablas. Sin datos personales en el repositorio: la carga de los 10 vehículos va por `execute_sql`/SQL Editor, no en un archivo versionado.
- **Permisos** (dos claves nuevas en el CHECK `usuario_modulos_modulo_check` de `public.usuario_modulos`, lista = la vigente + las dos; **si agregas otro módulo parte de esa lista**; otro esquema tiene una tabla con el mismo nombre de CHECK, por eso se califica): `vehiculos_vencimientos` = **ver** (abre la página, lee) y
  `vehiculos_vencimientos_editar` = **editar y «Enviar aviso ahora»** (requiere también «ver», porque la política de lectura exige «ver»). El administrador pasa siempre (`user_has_module` ya lo devuelve true) y el rol `lector` **nunca** escribe aunque tenga la clave. Se asignan desde Usuarios (casillas nuevas en `ALL_MODULES` de `auth.js`, `?v=20261125b` en las 24 páginas con barra).
  Borrar un vehículo solo el admin (el resto lo da de baja con «Activo» desmarcado). **Quién los tiene hoy**: Johana Hernandez (editor) con **ver + editar** (el 2026-11-25 se le agregó `vehiculos_vencimientos_editar` con un INSERT en `usuario_modulos`; «ver» ya lo tenía asignado desde Usuarios); comprobado en producción con una transacción revertida actuando como ella (lee 10 vehículos / 17 documentos, edita y crea con auditoría a su nombre; no borra vehículos, no escribe avisos ni llama las funciones internas). A cualquier otro se le da desde Usuarios.
- **Escritura**: RPC `guardar_vehiculo_vencimiento(...)` (SECURITY INVOKER → aplican las RLS; atómica: vehículo + las dos fechas; fecha en blanco = quita ese documento). Normaliza la placa (mayúsculas, sin espacios; 3–10 caracteres) y rechaza repetidas (23505). Si cambia la fecha de un documento, el trigger `trg_vv_reset_estado` borra su marca de aviso y vuelve a avisar en el escalón que corresponda.
- **Avisos** (`vv_pendientes` / `vv_marcar`, solo `service_role`): un solo mensaje al día con lo **nuevo**. Escalones **30 y 15 días y, desde 7 días antes, TODOS LOS DÍAS hasta el día 0** (antes 30, 15, 7, 3 y 0; ver «Aviso diario en la última semana»); ya vencido, recordatorio **cada 7 días**. Cada escalón se avisa una vez; si el cron falla un día se recupera al siguiente. Solo vehículos activos. Los días se cuentan en hora de Bogotá.
  **Sin deduplicar por día**: la marca guarda el escalón, no la fecha, así que si el envío falla no se marca nada y se reintenta mañana.
- **Edge Function `vencimientos-vehiculos-aviso`** (`supabase/functions/`, desplegar con `--no-verify-jwt`: el cron no manda un JWT; la función verifica ella misma). Dos entradas: (1) **pg_cron** con `Authorization: Bearer <secreto del cron>` → envía lo nuevo y lo marca (el secreto vive SOLO en Vault, `vencimientos_vehiculos_cron_secret`, y la función lo valida con la RPC `vv_token_cron_valido`, solo `service_role`: migración `vehiculos_vencimientos_token_cron.sql`; no hay `CRON_SECRET` entre los secretos de la función ni hay que copiarlo a ningún sitio); (2) el **navegador** con la sesión (exige no ser lector + `vehiculos_vencimientos` y `_editar`, o admin): `{action:'vista_previa'}` devuelve el texto sin enviar,
  `{action:'enviar'}` manda el **resumen completo** (todo lo vencido o a ≤ 30 días) y **no cambia las marcas de escalón**. Cada envío, bueno o fallido, queda en `VehiculosVencimientosAvisos`. Pasarela intercambiable por secretos (`WA_PROVIDER = whapi | waha | evolution`, `WA_TOKEN`, `WA_GROUP_ID`, `WA_URL`, `WA_SESSION`); CORS solo para `https://logisticatecbihol.github.io` y `x-region` (el navegador la llama en `us-west-2`).
- **Programación** (`supabase/vencimientos_vehiculos_cron.sql`, **no es migración**: crea secretos en Vault y programa el job, se ejecuta a mano una sola vez; **no lleva ningún secreto**, el del cron lo genera la propia base con valor al azar): `pg_net` + secretos en Vault + `cron.schedule('vencimientos-vehiculos-aviso', '0 13 * * *')` = 8:00 a. m. Colombia. `pg_cron` ya estaba habilitado (aviso de Programación de planta).
- **Pantalla**: tarjetas (vehículos activos, documentos vencidos, ≤ 7 días, 8–30 días, vigentes), filtros (texto sin tildes, estado, «Ver inactivos»), lista ordenada por urgencia con la fecha y un indicador «Vencido hace N días / En N días» por documento, formulario de alta/edición, botón **«📲 Enviar aviso ahora»** (vista previa + confirmación, porque escribe en un grupo real) e historial de avisos con «Ver mensaje».
  Quien solo puede ver no ve botones ni columna Acción. Barra: enlace en las 24 páginas y tarjeta en el inicio. **Fuera de alcance** (decisión del usuario): licencia de tránsito e impuestos del Excel, importar desde Excel, exportar.
- **⚠ Pasarela no oficial** (opción A elegida): Whapi.Cloud / WAHA / Evolution vinculan un número por QR como «dispositivo vinculado» y van contra los términos de WhatsApp: el número se puede bloquear. Usar un número **dedicado** dentro del grupo y mantener un solo mensaje diario. Evolution API v2.4+ exige activar la instancia con su servidor de licencias. La API oficial de Meta solo admite grupos de hasta 8 personas creados por la propia API. Costos de Whapi.Cloud: sandbox gratis (5 conversaciones/mes, 150 mensajes/día; alcanza para 1 mensaje diario a 1 grupo, a confirmar) o ~US$29–40/mes por número.
- **Pasos para activarlo** (en este orden): (1) elegir pasarela, conectar el número dedicado y obtener `WA_GROUP_ID` (con Whapi: `GET https://gate.whapi.cloud/groups`); (2) aplicar la migración (**HECHO el 2026-11-25**); (3) cargar los vehículos (**HECHO el 2026-11-25**); (3b) migración `vehiculos_vencimientos_token_cron.sql`; (4) secretos de la función `WA_PROVIDER=whapi`, `WA_TOKEN`, `WA_GROUP_ID` (Dashboard > Edge Functions > Secrets, o `supabase secrets set`; la CLI no está instalada en el equipo) y desplegar `vencimientos-vehiculos-aviso` con verificación de JWT desactivada;
  (5) publicar el código; (6) asignar los permisos en Usuarios; (7) probar con «Enviar aviso ahora» (el primer mensaje saldrá con rojos: ya hay documentos vencidos); (8) ejecutar `supabase/vencimientos_vehiculos_cron.sql`. **Ojo**: el modal de Usuarios borra y reinserta TODOS los módulos de la persona al guardar; con un `auth.js` anterior a `?v=20261125b` un guardado quitaría estos permisos.
- **Datos del Excel**: `BTI1756` (7 caracteres) se trata como **`BTI756`** (ya existe en `"Vehiculos"`); `DDD294` no trae propietario ni fechas (queda cargada sin documentos); `JDY74I` no trae técnico-mecánica. Documentos ya vencidos al 2026-11-25: BTI756 (ambos, 02/05/2026), DBN900 (ambos, 04/11/2026) y la técnico-mecánica de HKT455 (21/11/2026).
- Probado: la migración dos veces y 29 comprobaciones bajo RLS en un Postgres local con las funciones reales `user_has_module` / `set_auditoria_row` (admin, solo-ver, editor, editar-sin-ver, lector, sin permisos y `anon`; escalones, vencidos semanales, inactivos, reinicio al cambiar la fecha, funciones internas solo `service_role`); la Edge Function real en Node con Supabase y WhatsApp simulados
  (31 comprobaciones: cron con secreto de Vault, secreto equivocado / sin secreto / error al validarlo → 403, botón manual, 401/403/405/400, lector, editar sin ver, usuario inactivo, fallo de la pasarela sin marcar, las tres pasarelas; y 12 de `vv_token_cron_valido` en Postgres local con un Vault simulado); y la página real en el navegador con Supabase simulado (45 comprobaciones: tarjetas, orden, filtros, alta, edición, quitar documento, validaciones, inactivar, aviso con vista previa y envío, fallo de WhatsApp, historial, perfiles ver/lector/admin,
  migración ausente, HTML malicioso, móvil sin desborde). Después de aplicarla se repitió en producción dentro de una transacción revertida, con los triggers reales de auditoría (admin crea y queda auditado, el aviso marca y se reinicia al cambiar la fecha; lector, usuario sin permisos y `anon` bloqueados; el CHECK de permisos acepta las claves nuevas y rechaza inventadas): quedó todo en cero. **No se probó**: con usuarios reales desde el navegador, el envío real a WhatsApp, `pg_cron`/Vault en este proyecto, ni el despliegue de la función.

### Vencimientos de vehículos: aviso por la campanita del panel (2026-11-26)

Pedido 2026-11-26: además del grupo de WhatsApp, quien tiene acceso al módulo recibe los avisos en la **campanita** (arriba a la derecha), **con sonido**, como los demás avisos del panel.
**Estado: migración remota `vehiculos_vencimientos_campana` APLICADA en producción el 2026-11-26** y trabajo de `pg_cron` **id 4 `vencimientos-vehiculos-campana`** (`0 13 * * *` = **8:00 a. m.** Colombia; se aplicó a las 7:00 y el 2026-11-26, por pedido del usuario, los DOS trabajos —WhatsApp y campanita— se pasaron a las 8:00 con `cron.alter_job`). El primer aviso real sale el **2026-11-27 a las 8:00 a. m.**
(ese día, con lo que esté pendiente: al 2026-11-26 eran 5 documentos de BTI756, DBN900 y HKT455). Destinatarios al 2026-11-26: Diana Marquez (admin), Johana Hernandez y Giovanny Botia.

- **Cómo** (`supabase/migrations/vehiculos_vencimientos_campana.sql` + `_rollback.sql`): el cron llama directamente a la función SQL `vv_avisar_campana()` (`SECURITY DEFINER`, no ejecutable por clientes), que inserta una fila en
  `notificaciones` (módulo nuevo **`vehiculos`**, añadido al CHECK `notificaciones_modulo_check` sobre la lista vigente) para cada destinatario. **No pasa por la Edge Function ni por Whapi**: la campanita ya escucha los INSERT de `notificaciones`
  por Realtime, suena (`_playNotifSound`, el mismo de todos los módulos) y suma al contador. Solo suena en vivo si la persona tiene el panel abierto y ya hizo clic en la página; si no, lo ve al entrar.
- **Destinatarios**: usuarios **activos** con acceso al módulo = rol `admin` o permiso `vehiculos_vencimientos` (ver) en `usuario_modulos` (quien solo tiene `_editar` sin «ver» no entra al módulo y no recibe). Se calcula en cada corrida:
  asignar o quitar el permiso en Usuarios basta. Si no hay nadie, no crea nada ni marca (le llegará a quien tenga acceso después).
- **Independiente de WhatsApp**: registro propio `VehiculosVencimientosEstadoCampana` (mismo diseño que `VehiculosVencimientosEstado`, sin políticas) y función propia `vv_pendientes_campana()` con **la misma regla** que
  `vv_pendientes('nuevos')`: escalones 30 y 15 días y cada día de los últimos 7 (0–7), una vez cada uno (los dos leen `vv_umbral`); ya vencido, cada 7 días; solo vehículos activos. **Si cambias la regla de escalones, cámbiala en las dos funciones.** Si WhatsApp falla (p. ej. al
  terminar la prueba de Whapi) la campanita avisa igual, y al revés. Renovar un documento (cambiar su fecha) reinicia **los dos** registros (`vv_reset_estado`). «Enviar aviso ahora» sigue siendo solo para WhatsApp.
- **El aviso** (uno por persona y por día, solo si hay algo nuevo): título `Documentos por revisar: <placas>` y mensaje con el conteo, p. ej. «4 documentos vencidos · 1 vence en los próximos 30 días». Sin PDF, sin referencia y
  **sin remitente** (`de_usuario_id` NULL). Al hacer clic abre `vehiculos-vencimientos.html`.
- **Panel** (`js/notificaciones.js` y `js/notificaciones-page.js`, `?v=20261126a`; `notificaciones.js` en las 25 páginas que lo cargan): etiqueta «🚗 Vencimientos de vehículos» (`MOD_LABEL`), destino del clic (`MOD_PAGE.vehiculos`),
  opción en el filtro de módulos de `notificaciones.html`, y **«Aviso automático»** en lugar de «De —» cuando el aviso no tiene remitente (vale para todo aviso sin remitente, también los de OC generados desde SQL).
- **Aviso a pantalla completa** (pedido del usuario 2026-12-02, mientras WhatsApp no es confiable; sin migración; `js/notificaciones.js`, `?v=20261202a` en las 25 páginas): los avisos **sin leer** del módulo
  `vehiculos` ya no quedan solo en el contador: una ventana que cubre toda la pantalla (`role="alertdialog"`, fondo oscuro, tarjeta con borde rojo) muestra cada aviso con su título, el mensaje partido en chips
  (vencidos en rojo, ≤ 7 días en naranja, ≤ 30 días en amarillo) y la fecha. Sale al llegar el aviso por Realtime y, si llegó con el panel cerrado (el cron es a las 8:00 a. m.), al abrir **cualquier** página con
  campanita. **«🚗 Ver vencimientos»** marca los avisos como leídos y abre `vehiculos-vencimientos.html` (si ya está ahí, solo cierra); **«Entendido»** o Escape los marcan como leídos y cierran. Si marcar falla,
  avisa con un toast y no vuelve a salir en esa pestaña (ids en `sessionStorage` `notif_pantalla_cerrados` + memoria), para no quedar en un bucle; reaparece en otra pestaña o sesión. Si se leen en otra
  pestaña, la ventana se cierra sola. Varios sin leer salen juntos, el más nuevo arriba. Foco en el botón principal, Tab no sale de la ventana y al cerrar vuelve a donde estaba. **Para otro módulo**: agregarlo a
  `AVISO_PANTALLA` (icono, título, botón). Probado con un arnés de navegador y un Supabase simulado (dos avisos sin leer al cargar, Tab/Shift+Tab, Escape, aviso de otro módulo sin ventana, aviso nuevo por
  Realtime, leídos en otra pestaña, recarga sin repetir, falla al marcar, «Ver vencimientos» navega, HTML en el título escapado, celular 375 px). Publicado el 2026-12-02 (commit `91888c9`) y **probado con
  la sesión real del admin**: un aviso de prueba insertado por SQL («🧪 PRUEBA del aviso a pantalla completa (no es real)») apareció a pantalla completa y quedó leído 29 s después; ese aviso de prueba se borró el mismo día.
- **De paso**: `pg_net` había quedado instalado en el esquema `public` (se creó el 2026-11-25 sin indicar esquema) y el asesor de seguridad lo marcaba (`extension_in_public`). Se reinstaló en `extensions` (migración remota
  `pg_net_en_esquema_extensions`; no es reubicable y nada más dependía de él); sus funciones siguen en `net`, así que el cron de WhatsApp no cambió. Comprobado con una llamada sin credenciales a la función: 401.
  `supabase/vencimientos_vehiculos_cron.sql` ya lo crea con `WITH SCHEMA extensions`.
- Probado: la migración dos veces y 22 comprobaciones en un Postgres local (destinatarios exactos —admin, ver, editor, lector con ver; sin solo-editar, sin módulo ni inactivos—, texto, segunda corrida sin repetir, canales
  independientes en ambos sentidos, recordatorio semanal, renovación que reinicia los dos, sin destinatarios no marca, permisos, un solo trabajo de cron, rollback limpio que deja WhatsApp intacto); el `notificaciones.js` real en
  Node (11 comprobaciones: destino del clic, los demás módulos sin cambios, remitente); y en producción, ya aplicada, una corrida **revertida** de `vv_avisar_campana()` (3 avisos a Diana, Giovanny y Johana, texto correcto,
  segunda corrida 0, marcas de WhatsApp intactas; después, 0 avisos y 0 marcas). Asesor de seguridad: sin avisos nuevos salvo el INFO «RLS sin política» de la tabla nueva, a propósito. **No se probó**: el sonido y la
  campanita en una sesión real (el primer aviso real es el 2026-11-27).
- **Hallazgo al aplicar**: Johana Hernandez ya usa el módulo: el 2026-11-25 renovó la técnico-mecánica de HKT455 (vence 2027-11-23) y cargó el SOAT y la técnico-mecánica de DDD294.

### Vencimientos de vehículos: aviso diario en la última semana (2026-12-11)

Caso 2026-12-11: el SOAT de HKT455 (vence el 17/12) avisó el 10/12 a 7 días y el 11/12 (6 días) no avisó, porque los escalones eran 30, 15, 7, 3 y 0. No era una falla: así estaba la regla.
**Migración remota `vehiculos_vencimientos_aviso_diario` APLICADA el 2026-12-11** (`supabase/migrations/vehiculos_vencimientos_aviso_diario.sql` + `_rollback.sql`). Decisiones del usuario:
- **Desde 7 días antes y hasta el día en que vence, avisa TODOS LOS DÍAS** (7, 6, 5, 4, 3, 2, 1 y 0). Siguen los escalones de 30 y 15 días.
- **Ya vencido, sigue el recordatorio semanal** (no diario).
- **El mensaje dice cuántos días faltan** a cada documento de la última semana.

Cómo:
- `vv_umbral` devuelve los días que faltan cuando son 0–7 (antes 7 / 3 / 0). Como `vv_pendientes` y `vv_pendientes_campana` avisan cuando el escalón de hoy es menor que el último avisado, cada día es un escalón nuevo; si el cron falla un día, al siguiente avisa con los días de ese día. Ninguna tabla tiene CHECK sobre `ultimo_umbral`.
- **`vv_umbral` la usan los dos canales**: WhatsApp (cron id 3, apagado desde el 2026-12-02) también avisará a diario cuando se reactive. Su mensaje ya traía los días por documento.
- `vv_avisar_campana`: el mensaje nombra cada documento de la última semana (hasta 5, los que vencen primero; si hay más, «y N más vencen en 7 días o menos»): «HKT455 SOAT vence en 6 días (17/12)», «… vence mañana (…)», «… vence hoy (…)», «… Técnico-mecánica …». Vencidos y ≤ 30 días siguen como conteo. **El texto de cada documento no puede llevar « · »**: es el separador de los chips.
- `js/notificaciones.js` (`_chipsMensaje`, `?v=20261211a` en las 25 páginas): pinta en naranja también «vence en N días», «mañana» y «hoy».
- Con la regla anterior el rollback deja avisar en el siguiente escalón (3 o 0) a un documento marcado con 6, 5, 4, 2 o 1.

Ese mismo día, con el OK del usuario, se corrió `vv_avisar_campana()` a mano después de aplicar: 4 avisos (Diana Marquez, Evelyn Jimenez, Giovanny Botia, Johana Hernandez), «HKT455 SOAT vence en 6 días (17/12)». Desde el 12/12 lo hace el cron de las 8:00.

Probado en una transacción revertida contra producción con las funciones nuevas: escalones de −8 a 32; pendientes de hoy; aviso de hoy (4 avisos, texto) y segunda corrida 0; día siguiente (marca 6 → avisa con 5, marca 5 → no); cron caído (marca 7 → avisa con 4); vencidos a los 6 días no y a los 7 sí; mensaje con hoy, mañana, 2, 3, 5 y 7 días (6 en la semana → «y 1 más»), técnico-mecánica y uno a 20 días; permisos (`authenticated` y `anon` sin acceso). Los chips con el `_chipsMensaje` real en Node. **No se probó** la ventana a pantalla completa en el navegador con el aviso nuevo.

## Backup (`backup.html`): Excel de datos y script de estructura

- **Excel de datos** (`js/backup.js`, `BACKUP_TABLES`): una hoja por tabla, nombrada con su etiqueta. Excel prohíbe `: \ / ? * [ ]` en el nombre de una hoja y SheetJS lanza un error:
  desde el 2026-11-17 la etiqueta «Bodegas Satélite: Configuración» detenía el backup al 48 % sin descargar nada (corregido el 2026-11-26, commit `f9e608a`). `nombreHoja()` limpia esos caracteres,
  corta a 31 y evita repetidos, así que las etiquetas pueden llevar «:». Solo lee las tablas de `public` (supabase-js solo consulta esquemas expuestos): **no trae los datos de `abago` ni de `prod_priv`**.
- **Script de estructura** (`exportar_estructura_bd` → `_estructura_bd_ddl`, solo admin): desde el 2026-11-26 (migración remota `exportar_estructura_bd_todos_esquemas`, rollback en `..._rollback.sql`)
  **exporta todo esquema propio**: dueño `postgres`/`pg_database_owner`, que no sea de una extensión, menos `extensions` y `supabase_migrations`. Hoy son `public`, `abago` (panel de Chía Abagó) y
  `prod_priv` (creado el 2026-11-24, de otro repositorio). Un esquema nuevo entra solo. Lleva además `CREATE SCHEMA` + permisos de esquema, vistas (con `security_invoker`, en orden de dependencia),
  permisos de secuencias y comentarios de vistas/funciones; las funciones que usan columnas (`abago.hoy()`, `abago.nit_normalizado`) salen **antes** de las tablas. Sigue sin incluir: datos, Auth,
  archivos de Storage, secretos de Vault y de Edge Functions, esquemas expuestos de la API (al restaurar hay que exponer `abago`), privilegios por defecto y permisos por columna.
- Probado el 2026-11-26 contra producción en transacciones revertidas: el script (1,09 MB, 0,3 s) se ejecutó completo en esquemas renombrados (`rtpub`/`rtabago`/`rtprodpriv`, sin FK a `auth.users`,
  realtime, buckets, cron ni políticas de storage) sin un solo error, y lo restaurado coincide con el original en columnas (2120), funciones (350), vistas (8), índices (362), triggers (255),
  políticas (322), RLS, permisos de tablas/funciones/esquemas, secuencias y comentarios. Única diferencia: el CHECK `vv_placa_formato` sale con otra agrupación de paréntesis (misma regla). Por el
  panel (rol `authenticated`, límite de 8 s) responde al admin y rechaza a los demás (42501). **No se probó** restaurarlo en un proyecto Supabase nuevo.

## Facturas de entregas (`pedidos.html` → Despachos y detalle del pedido)

Caso 2026-12-14: «el número de factura se borra». **Nunca se guardaba.** La factura vive en `EntregasPedido.num_factura` / `fecha_factura`; las políticas recreadas el 2026-08-24 (`add_remisionador_to_all_rls`) dejaron fuera a `contabilidad`
y los usuarios contables pasaron a ese rol el 28/08. Su UPDATE afectaba 0 filas sin error y salía «Factura actualizada». No se borró ningún dato; lo digitado desde entonces no llegó a la base.

- **Base** (`supabase/migrations/entregas_pedido_factura_contabilidad.sql` + `_rollback.sql`; migración remota del mismo nombre **aplicada el 2026-12-14**): `contabilidad` ve (SELECT) y actualiza las entregas de sus empresas. El trigger
  `trg_entregas_contabilidad_solo_factura` solo le deja cambiar `num_factura` y `fecha_factura`. INSERT y DELETE no cambiaron. **Si se reescriben las políticas de `EntregasPedido`, conserva `contabilidad` en SELECT y UPDATE.**
- **Pantalla** (`js/pedidos.js`): las dos vías de guardado usan `_escribirFacturaEntregas`, que pide las filas devueltas y, sin ninguna, avisa en rojo (`_avisarFacturaNoGuardada`), vuelve a lo guardado y en el detalle NO marca «Facturado».
  Un UPDATE filtrado por RLS no da error: **comprueba siempre las filas afectadas.**
- **Sigue sin poderse** (decisión pendiente): las remisiones sin fila en `EntregasPedido` (anteriores a agosto de 2026) no tienen dónde guardar la factura; `gerente_iaso` no tiene permiso.
- **Estado «Facturado»** (corregido el mismo día): se ponía y se perdía a los segundos (en la auditoría, 32 de 32 veces desde octubre). Al guardar el pedido, la pantalla y `editar_pedido_completo` lo reemplazaban por «Entregado»,
  y el detalle solo lo ponía si todas las facturas se digitaban en la misma apertura. Ahora:
  - `_actualizarEstadoFacturado(remision, idsDeLinea)` la usan el detalle **y Despachos** (decisión del usuario): decide con las remisiones y facturas que están en la base; `guardarTodo` y «Editar» releen el estado y lo conservan.
    Hacen falta número Y fecha de factura en todas las remisiones de la línea; una línea parcial sigue «Parcial».
  - `editar_pedido_completo` conserva «Facturado» si la línea sigue completa (migración `editar_pedido_conserva_facturado` + `_rollback`, **aplicada el 2026-12-14**; cambia solo esa rama del CASE). **Si reescribes la función, consérvala.**
  - «Facturado» bloquea, cuenta y pinta igual que «Entregado» (`_lineaEntregada`). **Al comparar el estado de una línea usa ese helper**, no `=== 'entregado'`.
- **Regularización** (`sql/marcar_facturado_lineas_con_factura.sql`): 20 líneas de 5 pedidos que ya tenían todas sus facturas pasaron a «Facturado» el 2026-12-14.
- Probado: en la base con transacciones revertidas (usuarios reales simulados) y la página real con Supabase simulado. **No probado** con la sesión de un usuario contable.

## Kardex: los ajustes de inventario suman sin remisión (2026-12-23)

Regla del Kardex: un movimiento sin remisión no cuenta, **salvo Saldo Inicial y Ajuste** (`KardexAjustes`: «Ajuste manual» y los de Inventario Físico) y, en la bodega NC, el motivo `Ajuste inventario fisico`.
Antes los ajustes de un conteo quedaban guardados pero no movían existencias (caso IAS del 23-dic: +5 y +2). La regla vive en cuatro sitios que hay que mantener iguales: `buildMovimientos` y `buildNCMovimientos`
(`js/kardex.js`), `buildKxMovimientos` (`js/existencias.js`) y `_kx_movs` (migración remota `kx_movs_ajustes_sin_remision` **aplicada el 2026-12-23**, con `_rollback.sql`). Un ajuste NC de conteo no resta de
Productos Buenos. `_computeMovimientos_Inv` (pantalla Inventario) no usa ajustes. «Generar ajustes» solo crea uno por empresa, fecha y producto: lo filtran `generarAjustesDesdeConteo` (shared.js, suma líneas repetidas) y los índices únicos de `ajustes_conteo_unico.sql` (aplicada el 2026-12-23); el botón queda en «✓ Ajustes ya generados».

## Cierre de inventario por fechas (2026-12-23)

Del 23-dic-2026 al 13-ene-2027 (se reanuda el 14) solo un **administrador** (o SQL / service role / cron) mueve inventario. Migración remota `cierre_inventario` **aplicada el 2026-12-23** (con `_rollback.sql`).
- Fechas en `"CierreInventario"` (`Desde`, `Hasta` = último día cerrado). Para abrir antes o ampliar, cambiar `Hasta`; no requiere publicar código.
- Candado: trigger `trg_aa_cierre_inventario` en 19 tablas (ingresos, salidas a producción, muestras, devoluciones, cambios, OC, ajustes, NC, inventario físico, anuladas, contador de remisiones, `Bodega*`).
  **Una tabla nueva que mueva inventario debe sumarse.**
- Sigue permitido: crear pedidos sin remisión, facturar (`num_factura`/`fecha_factura`), apartar, editar/anular pedidos sin remisiones, anular OC sin remisiones y todo lo que no mueve existencias.
- Pantalla: franja en `auth.js` (`_renderAvisoCierre`, RPC `cierre_inventario_vigente`). No deshabilita botones: al intentar guardar sale el error de la base.
