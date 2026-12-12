# Auditoría de PWA-Control v1.7.1: estado actual, diagnóstico y propuesta

**Fecha:** 12/12/2026
**Alcance:** código completo, pantallas AV y CV (capturas a 360 px), Supabase (estructura, RLS, avisos de seguridad y rendimiento) y datos (solo conteos).
**Cambios hechos durante la auditoría:** ninguno. No se modificó código ni datos, no se hicieron commits ni se publicó nada. Las consultas a Supabase fueron solo de lectura.
**Complementa** a `docs/AUDITORIA.md` (v1.5.0, antes de Supabase), que se conserva como historial.

> El repositorio es público: este documento no lleva nombres, cédulas ni contraseñas.

---

## FASE 1: Cómo funciona hoy

### Tecnología

- HTML, CSS y JavaScript sin frameworks, con módulos ES. No hay build ni dependencias de npm.
- **Netlify:** sitio estático. Publica cada `push` a `main`, con las cabeceras de seguridad de `_headers` (CSP, HSTS).
- **Supabase:**
  - Postgres con políticas RLS.
  - Auth: usuario y contraseña, con un correo interno `@pwa-control.invalid`.
  - Realtime para los avisos.
  - Una Edge Function (`gestion-auxiliares`) que usa la clave de administrador **solo en el servidor**.
- **PWA:** `manifest.webmanifest` y `sw.js` (caché v40). El service worker usa primero la red y, sin conexión, la caché, y avisa cuando hay una versión nueva.

### Capas del código (16.000 líneas)

| Capa | Archivos | Qué hace |
|---|---|---|
| `js/pantallas/` | 26 | Cada vista o ventana: dibuja y atiende botones |
| `js/servicios/` | 5 | Reglas de negocio: turnos, OT, descuentos, cumplimiento, usuarios |
| `js/datos/` | 9 + `supabase/` (4) | Adaptadores local / Supabase / API, cola de envíos, tiempo real |
| `js/utilidades/` | 12 | Fechas, dinero, ventanas, imágenes, zip, seguridad |
| `index.html` | 1 241 líneas | Todas las vistas (`<section data-vista>`) y 14 ventanas (`<dialog>`) |
| `css/styles.css` | 3 769 líneas | Un solo archivo con tema oscuro y claro (variables CSS) |

**Navegación:** router con `#`:
- Vistas del AV: `#inicio`, `#turnos`, `#ot…` y `#descuentos`.
- Vistas del CV: `#coord`, `#coord/<ot>` y `#coord/cumplimiento|auxiliares|mejorar`.
- Barra inferior con 5 botones, que cambian según el rol.

**Datos en línea:**
1. Al entrar, la app descarga una **copia local** del usuario (en `localStorage`, separada por usuario).
2. Cada cambio se guarda primero en la copia y entra a una **cola de envíos** (`cola.js`) con número de versión, para no pisar cambios.
3. Sin internet, la cola espera y se envía al volver la conexión. La etiqueta "Al día / Sin enviar" muestra el estado.

**Eliminar = anular:** nada se borra. Se marca `state = 'anulado'` con un motivo, y los *triggers* llenan `audit_log`.

### Base de datos (10 migraciones)

**Tablas:**
- `profiles` (rol `av`/`cv`);
- `coordinator_auxiliaries` (asignación con fechas de vigencia);
- `shifts` (turnos);
- `work_orders` (OT);
- `discounts_applied`;
- `audit_log` (solo crece);
- `notifications`;
- `auxiliary_contacts`;
- `stations`.

**Seguridad:**
- RLS: el AV solo ve lo suyo, y el CV solo ve a sus auxiliares vigentes (`can_see_auxiliary`).
- Solo el CV revisa una OT, mediante `review_work_order`.
- Los *triggers* impiden que el AV cambie lo que ya revisó el CV.

**Datos actuales (solo conteos, sin tocar nada):**

| | Cantidad |
|---|---|
| Cuentas reales | 17 AV · 8 CV |
| Cuentas de prueba | 16 (asignadas solo a `cv_prueba`, separadas de las reales) |
| Turnos activos / anulados | 464 / 14 (80 son de cuentas reales) |
| OT activas (pendientes) | 205 (61) |
| Descuentos registrados | 18 |
| Avisos | 431 |
| Registros de auditoría | 1 007 |

### Reglas de negocio (las que el usuario fijó)

**Cumplimiento** (`servicios/cumplimiento.js`):
- `a favor = cuadrados + descuadres con OT validada`;
- una OT pendiente cuenta en contra;
- un sobrante cuenta como descuadre;
- la meta es 80 %.

**Descuentos** (`servicios/descuentos.js`):
- se descuenta el **faltante** sin OT o con OT no válida;
- un faltante con OT pendiente queda "en revisión";
- el **sobrante nunca se descuenta**;
- no se compensan faltantes con sobrantes.

**"No cuadrada" ya existe:**
- en el formulario de turno: *Cuadrada / No cuadrada*, y luego faltante o sobrante con su monto;
- en la base de datos: `shift_result = 'no_cuadrada'`, que exige tipo y monto;
- en el historial, el filtro "Descuadres";
- en los cálculos.

---

## FASE 2: Diagnóstico

### Lo que funciona bien y se conserva

- Capas separadas: el diseño se puede cambiar sin tocar datos ni reglas.
- Dinero en centavos enteros, UUID generados en el celular y versiones para evitar choques al sincronizar.
- Anular en lugar de borrar, con auditoría completa.
- RLS revisada con pruebas, sin claves de administrador en la app.
- Cola sin conexión con estado visible.
- Tema oscuro y claro, ventanas propias en lugar de `alert`, accesibilidad básica (`aria`, foco).
- 11 suites de pruebas en el navegador (más de 250 comprobaciones), que sirven para verificar que nada se rompa.

### Problemas encontrados, por prioridad

#### Alta

1. **Listas sin límite.** El historial de Turnos, OT, Descuentos y la bandeja del CV dibujan **todos** los registros de una vez: 57 OT en una sola columna para el CV y el mes completo para el AV. Con datos reales esto significa pantallas eternas y más lentitud en celulares modestos.
2. **El CV en computadora ve una columna de celular.** Todo el contenido mide como máximo 30 rem (unos 480 px). En una pantalla de escritorio se desperdicia el 70 % del espacio, y la bandeja y el cumplimiento serían mucho más cómodos a dos columnas.
3. **Supabase, pendiente de tu lado:** la protección contra contraseñas filtradas sigue **desactivada** (lo confirma el asesor de seguridad), y falta confirmar que el registro público esté desactivado.
4. **Regla por decidir:** un AV puede eliminar un turno con faltante cuya OT salió "no válida", y así evita el descuento (sección 1.7.1).

#### Media

5. **CSS acumulado por versiones** ("11. VERSIÓN 1.5.0…", "PANEL DEL COORDINADOR 2"). Hay reglas que se sobrescriben unas a otras: 3 769 líneas difíciles de mantener.
6. **Ayudantes copiados:** `$()` y `crear()` están definidos de nuevo en 12 archivos de pantallas. Conviene un solo `utilidades/dom.js`.
7. **Dos identidades visuales:** el modo oscuro es azul y el claro es el naranja de la empresa. El mismo botón cambia de marca según el tema.
8. **Inicio del AV confuso:**
   - "Descuadres permitidos **39 de 15**" se lee al revés;
   - la barra de rayitas no se entiende;
   - el texto de ayuda es largo;
   - hay 5 tarjetas apiladas con el mismo peso visual.
9. **Tarjetas de turno y de OT grandes y repetitivas:** cada turno ocupa unos 110 px con punto de color, etiqueta "Descuadre", etiqueta "Fijo" y 2 botones. El mismo dato aparece dos veces (punto y etiqueta).
10. **El formulario de turno siempre está abierto encima del historial.** Para ver el historial hay que bajar más allá del formulario.
11. **La fuente Poppins se carga desde Google.** Es una dependencia externa: la primera carga sin internet sale con otra letra, y además está permitida en la CSP.
12. **`index.html` de 1 241 líneas** con todas las vistas del AV, del CV y del modo local.

#### Baja

13. **Supabase (rendimiento):**
    - 13 claves foráneas sin índice (aviso informativo, sin impacto con este volumen);
    - un índice sin usar;
    - el esquema `respaldo_20261211` sin claves primarias, lo cual es normal porque es una copia de seguridad.
14. **8 funciones `SECURITY DEFINER` que puede llamar un usuario con sesión.** Es **intencional**: cada una revisa el rol y la asignación por dentro. Las pruebas confirman que un AV no puede usar las del CV (403).
15. **`adaptador-api.js` sin usar.** Está pensado para una API futura. Se conserva, documentado.
16. **19 AV aún con la contraseña temporal:** 17 cuentas reales y 2 de prueba. La app les pide cambiarla al entrar.

---

## FASE 3: Propuesta

### Dirección visual

Profesional, sobria y "de operación". La pantalla debe responder primero **¿cómo voy?** y después **¿qué tengo que hacer?**

- **Una sola marca:** el naranja de la empresa como acento en ambos temas.
  - El azul queda solo para información.
  - Los estados conservan sus colores: verde válido, ámbar pendiente, rojo no válido o descuento.
- **Tokens nuevos** en `:root`:
  - escala de espacios 4/8/12/16/24/32;
  - radios 8/12/16;
  - 2 niveles de elevación;
  - escala tipográfica de 5 tamaños.

  Se cambian los **valores**, no el HTML.
- **Densidad:** filas de lista de 56 a 64 px en lugar de 110, con un solo indicador de estado por fila. Las acciones van en la **hoja de acciones** que ya existe (`elegirAccion`), y no en 2 botones por fila.
- **Fuente:** Poppins incluida en la app (`/fonts`, 4 pesos, unos 80 KB). Funciona sin internet y se quita Google de la CSP.

### Por pantalla

| Pantalla | Qué cambia | Qué se conserva |
|---|---|---|
| **Login** | Bloque más compacto; los 3 "beneficios" pasan a una línea; pie único (hoy la versión aparece dos veces) | Usuario, contraseña, ver contraseña, tema, mensaje de error y reapertura obligatoria |
| **Inicio AV** | Tarjeta principal: % grande con barra de meta y una frase clara ("Puedes tener hasta 15 descuadres este mes; llevas 39"). Debajo, 3 accesos: OT pendientes, saldo a descontar y registrar turno. "Por estación" se vuelve plegable | Los mismos números y la misma fórmula, sin ninguna regla nueva |
| **Turnos** | Botón grande "Registrar turno" que abre el formulario en una hoja; historial **agrupado por día**, filas compactas; tocar una fila abre Editar / Eliminar / Ver comprobante | El formulario completo: Cuadrada / No cuadrada, faltante o sobrante, monto, foto, "¿Hubo OT?", filtros y mes |
| **OT** | Pestañas resumen (como las del CV) en lugar de 3 cajas más filtros duplicados; filas compactas agrupadas por día; "Ver 20 más" | Nueva OT, detalle, historial, reglas de bloqueo |
| **Descuentos** | Resumen arriba; la lista separada en "A descontar", "En revisión" y "Justificado / sobrante" (plegables) | Cálculo, registro de descuento aplicado y Excel |
| **CV: Revisión** | "Ver 20 más"; opción **agrupar por auxiliar**; en computadora, lista a la izquierda y detalle a la derecha | Pestañas, buscador, orden por antigüedad, validar, pasar a la siguiente OT y corrección |
| **CV: Cumplimiento, Auxiliares, Mejorar** | Tabla a dos columnas en computadora | Todo lo actual (1.7.0) |
| **Avisos** | Agrupados en "Hoy / Antes" y botón "Marcar todo como leído" | Tiempo real, avisos solo con OT, mensajes |
| **Navegación** | Celular: la barra inferior actual. Computadora (≥ 900 px): **menú lateral** y contenido de hasta 1 100 px | Las mismas rutas `#` y el mismo botón atrás |

### Arquitectura (sin cambiar de tecnología)

- **`js/utilidades/dom.js`:** `$`, `crear` e iconos. Se quitan las 12 copias.
- **Componentes reutilizables nuevos:**
  - `listaPaginada()` ("ver más");
  - `agruparPorDia()`;
  - `filaRegistro()` (fila compacta con estado y acciones);
  - `pestanasResumen()` (generaliza las del CV).
- **CSS reordenado en secciones fijas:** tokens → base → componentes → vistas → temas → medios. Se eliminan las reglas que hoy se sobrescriben, y se revisa cada una contra las capturas para que no haya cambios no deseados.
- **No se reemplaza nada que funcione:** cada pantalla se rediseña sobre su archivo actual.

### Base de datos

**El rediseño no necesita migraciones.** Opcional, y solo con tu autorización: crear índices para las claves foráneas con `create index`. No es destructivo y no toca datos.

### Plan por etapas (una versión por etapa, con pruebas y captura antes y después)

| Etapa | Versión | Contenido | Riesgo |
|---|---|---|---|
| 1 | 1.8.0 | Tokens, fuente local, `dom.js`, CSS reordenado (se ve casi igual) | Bajo |
| 2 | 1.8.1 | Inicio AV y Turnos (hoja de registro, agrupado por día) | Medio |
| 3 | 1.8.2 | OT y Descuentos | Medio |
| 4 | 1.8.3 | CV: bandeja paginada o agrupada y diseño de computadora | Medio |
| 5 | 1.8.4 | Login, Perfil, Avisos y menú lateral de computadora | Bajo |

**En cada etapa:**
- se corren todas las suites;
- se comprueba con conteos de solo lectura que los registros sigan iguales antes y después (464 turnos, 205 OT…);
- se revisan las capturas de 320 a 430 px y de escritorio.

**Lo que no se hará en ninguna etapa:**
- tocar datos de Supabase;
- hacer commits ni publicar en Netlify sin tu autorización.

---

## Avance

### Etapa 1 · v1.8.0 (12/12/2026) · hecha, sin publicar

**Qué se hizo:**
- **Naranja de la empresa también en modo oscuro.**
  - Botones `#c2410c`: contraste 5,2 con letra blanca (cumple AA).
  - Textos y enlaces `#fb923c`: contraste 7,2.
  - El azul queda solo para la etiqueta "Fijo".
- **Letra Poppins dentro de la app** (`fonts/`, 4 pesos, 31 KB, con su licencia `OFL.txt`).
  - Ya no se pide nada a Google: se quitó de `index.html`, de la CSP (`_headers`) y de `sw.js`.
  - El service worker la guarda para usarla sin internet.
- **`css/styles.css` ordenado:**
  - índice al principio y secciones numeradas del 0 al 25 (base → AV → comunes → en línea → CV → ajustes);
  - 15 declaraciones repetidas que otra regla anulaba, fusionadas.
- **`js/utilidades/dom.js`:** `$()` y `crear()` en un solo lugar. Se quitaron 19 copias idénticas en 13 pantallas.

**Cómo se comprobó que no cambió nada más:**
- **Estilos:** se tomó una "foto" del estilo calculado de **17 366 elementos en 38 pantallas** (19 vistas y ventanas del AV y del CV, en tema oscuro y claro). Se comparó antes y después de cada paso:
  - fuente local y CSS ordenado: **0 diferencias**;
  - cambio de color: solo cambian los colores principales, sin ningún cambio de tamaño ni de posición.
- **Las 2 propuestas de orden del CSS que sí cambiaban estilos se descartaron.**
- **Pruebas:**
  - general 39/39, CV 28/28, avisos 13/13, cumplimiento 26/26;
  - auxiliares 30/30, mejorar 27/27, contraseña 30/30, eliminar turno 15/15;
  - en vivo 9/9, gráfica 12/12, tema 5/5, letra local 7/7.
  - Subir datos locales da 17/18. La falla es la de siempre: la prueba espera 50 % en un mes de prueba que acumuló datos de corridas anteriores. El código del Excel no se tocó.
- **Datos reales (solo lectura):** 17 AV, 8 CV y 80 turnos, igual que en la auditoría.
- **Diseño:** la revisión a 320–430 px no encontró nada que se salga de su caja.

**Nota sobre el tema claro:** el naranja `#ec6608` con letra blanca tiene un contraste de 3,25, por debajo del mínimo de accesibilidad (4,5). Se puede oscurecer un poco en la etapa 5 si el usuario lo aprueba.

### Etapa 2 · v1.8.1 (12/12/2026) · hecha, sin publicar

**Inicio del AV.**
- **Contadores:** en modo en línea dicen **A favor / En contra**, que es lo que cuenta la fórmula. En modo local siguen diciendo Cuadrados / Descuadres.
- **Descuadres permitidos:** cifra grande ("43 de 17 permitidos") con una barra verde, ámbar (≥ 75 %) o roja (pasado). Debajo va una frase corta y, aparte, las notas "N con OT validada cuentan a favor" y "N esperan la respuesta de tu coordinador".
- **Accesos rápidos:** "+ Registrar turno" y "+ Nueva OT".
- **"Por estación":** se puede plegar.
- **Fórmula y cifras:** iguales que antes.

**Turnos.**
- **Formulario:** va en una hoja (`#dialogo-turno`) que se abre con "+ Registrar turno" (`#turnos/nuevo`) o al editar (`#turnos/editar/<id>`). El formulario por dentro no cambió: mismos campos, validaciones y guardado. Si se cierra la hoja con un turno nuevo a medio llenar, se conserva lo escrito. Si se cierra al editar, se descarta la edición.
- **Historial:**
  - se agrupa por día ("Hoy", "Ayer", "Jue 10 dic") con el número de turnos;
  - cada turno es una fila compacta: estación, Fijo/Reserva, faltante/sobrante y el monto o "Cuadrada";
  - debajo de la fila, solo si hace falta, aparecen sus OT, "Revisar monto", "Sin enviar", la foto y la observación;
  - "Ver más" de 30 en 30.
- **Acciones:** tocar una fila abre Editar, Ver OT, Ver comprobante o Eliminar. Al eliminar se pide la misma confirmación de antes. El lápiz y la papelera se sustituyeron por esta hoja, así que no se perdió ninguna función.
- **Filtros:** Todos / Cuadres / Descuadres muestran cuántos turnos hay en cada uno.

**Comprobación.**
- **Pruebas:**
  - general 44/44, eliminar turno 15/15, cumplimiento 26/26, en vivo 9/9;
  - CV 28/28, avisos 13/13, auxiliares 30/30, mejorar 27/27;
  - contraseña 30/30, gráfica 12/12, tema 5/5, letra local 7/7.
  - Las pruebas nuevas cubren abrir la hoja, que se cierre al guardar, el historial por día y eliminar desde la hoja de acciones.
  - Subir datos locales sigue en 17/18, con la misma falla de datos de prueba de antes.
  - La prueba "en vivo" fallaba si corría justo después de la de cumplimiento, porque esa deja avisos sin leer en la cuenta de prueba. Ahora la prueba abre y cierra los avisos antes de empezar.
- **Diseño:** revisión a 320–430 px en tema oscuro y claro. Nada se sale de su caja y no hay errores de consola.
- **Datos reales (solo lectura):** 17 AV, 8 CV, 80 turnos (74 activos), 7 OT y 0 descuentos, igual que antes. El último cambio real en turnos es de las 13:24 UTC, anterior a este trabajo.

### Pedido extra · v1.8.2 (12/12/2026) · botón «Otros»

**Pedido:** «Otros» junto a Faltante y Sobrante.

**Decisiones del usuario:**
- se descuenta como un faltante;
- en el turno el monto es opcional;
- la observación es opcional;
- va en Turnos y en OT, incluida la corrección del coordinador.

**Base de datos:** migración 011, no destructiva. Debe aplicarse antes de publicar la app.
- Agrega el valor `otros` al tipo `difference_type`.
- `tg_shift_rules` deja guardar un turno «otros» sin monto.
- `tg_notify_coordinator` escribe "registró un descuadre (otros) sin monto". Antes, sin monto, el aviso quedaba vacío y el turno se rechazaba.

**App:**
- **Nombres:** un solo ayudante, `nombreDiferencia()` en `utilidades/dinero.js`, da el nombre de cada tipo en todas las pantallas y en los Excel.
- **Descuentos:** «Otros» sin monto aparece como "Otros · sin monto" y no cuenta como "falta el monto".
- **Etapas:** la etapa 3 (OT y Descuentos) pasa a ser la versión 1.8.3.

### Etapa 3 · v1.8.3 (12/12/2026) · hecha, sin publicar

**OT del auxiliar:**
- las 3 cajitas de resumen y los 4 filtros se unen en 3 pestañas con número y monto, que son también el filtro;
- la lista va agrupada por día, con filas compactas y "Ver más" de 20 en 20;
- el motivo ocupa una línea en la lista y se ve completo en el detalle.

**Descuentos:** los descuadres van en grupos plegables (A descontar, En revisión, Falta el monto y No se descuentan). El cálculo es el mismo.

**Código:** la agrupación por día está en un solo ayudante (`pintarPorDia` en `utilidades/dom.js`) que usan Turnos y OT.

### Etapas 4 y 5 · v1.8.4 (12/12/2026) · hechas, sin publicar

**Bandeja del coordinador:**
- "Ver más" de 20 en 20;
- casilla "Agrupar por auxiliar", que se recuerda en cada equipo;
- en "Por revisar" va primero quien tiene la OT que más espera.

**En computadora (≥ 900 px).** Todo es CSS dentro de `@media (min-width: 56.25rem)`, así que el celular no cambia.
- **Menú lateral:** la barra de abajo pasa a ser un menú a la izquierda.
- **Ancho del contenido:** 46rem para el auxiliar y 72rem para el coordinador.
- **Revisión:** la lista va a la izquierda y la OT abierta a la derecha, marcada en la lista. Sin OT elegida aparece "Elige una OT".
- **Cumplimiento, Auxiliares y Mejorar:** se muestran a dos columnas.

**Avisos:** agrupados por día, con la hora en cada uno. No se agregó "Marcar todo como leído", porque abrir la ventana ya los marca todos como leídos.

**Inicio de sesión y Perfil:** sin cambios. Ya se rediseñaron en la 1.7.0, y la revisión a 320–430 px no encontró problemas.
