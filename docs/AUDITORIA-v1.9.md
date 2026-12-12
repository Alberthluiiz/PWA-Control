# Auditoría y propuesta de rediseño · v1.9

Fecha: 12/12/2026. Base: versión 1.8.5 publicada (commit del usuario después del arreglo del cierre de sesión).
Pedido: "Prompt maestro: rediseño integral y modernización de PWA-Control" (AV y CV) y "Mi coordinador" en el encabezado del AV.

Reglas que siguen vigentes: no borrar ni reemplazar datos, no cambiar fórmulas, migraciones solo con autorización, commit, push y Netlify los hace el usuario.

---

## 1. Estado técnico (fase 1: auditoría)

| Tema | Lo que hay hoy | Evaluación |
|---|---|---|
| Tecnología | HTML, CSS y JavaScript con módulos ES, sin paso de compilación (no es React). Datos: Supabase (en línea) con copia en el celular y cola sin conexión. PWA con `sw.js` "primero internet". | Funciona y es rápida. **No se migra a React:** sería reconstruir la app, lo que el pedido prohíbe, y no aporta nada que el usuario vea. El rediseño se hace sobre lo que existe. |
| Capas | `pantallas/` (vistas), `servicios/` (reglas), `datos/` (local, Supabase, cola) y `utilidades/`. | Buena separación. Las fórmulas están solo en `servicios/`. |
| Archivos grandes | `css/styles.css` 4.335 líneas · `index.html` 1.294 · `pantallas/coordinador.js` 714 · `adaptador-supabase.js` 643 · `turnos.js` 565. | `coordinador.js` mezcla bandeja, detalle, revisión y doble panel. Conviene separarlo poco a poco. |
| CSS | 29 secciones; varias corrigen secciones anteriores (el encabezado se define en §3, §6 y §28), 17 bloques `@media` repartidos. Las variables cubren solo colores. | Es la deuda principal. Hace falta una **capa de diseño** con variables de color, superficies, radios, espacios, sombras, tipografía y movimiento, y que los componentes las usen. |
| Seguridad | RLS en todas las tablas; la clave pública es la única en el frontend; el rol se valida en el servidor. | Bien. Hay dos observaciones menores (ver §4). |
| Offline | Copia por usuario y cola con reintentos y conflictos. El "Mi coordinador" nuevo también queda en la copia. | Bien. No se toca. |
| Pruebas | 14 suites en un Chrome sin pantalla (más de 290 comprobaciones), con cuentas de prueba. | Se amplían con cada etapa. |

## 2. Nueva función: "Mi coordinador" (hecha en 1.9.0)

- **Modelo actual:** `coordinator_auxiliaries` (`coordinator_id`, `auxiliary_id`, `valid_from`, `valid_to`).
  - El índice único `coordinator_auxiliaries_un_vigente` garantiza **como máximo un coordinador vigente por AV**. Por eso no hay que decidir entre varios.
  - Hoy: 0 AV con más de uno vigente y 7 AV activos sin coordinador.
- **Permisos:** RLS ya deja que el AV lea solo su asignación (`assignments_select`) y el nombre de su coordinador (`profiles_select` → `is_my_coordinator`). **No hace falta migración.**
- **Implementación:**
  - `adaptador-supabase.js → refrescar()` lee la asignación vigente junto con el resto de los datos.
  - `miCoordinador()` devuelve `{id, nombre}`, `null` (sin asignar) o `undefined` (todavía no se leyó).
  - `sesion.js → pintarCoordinador()` muestra el recuadro "Mi coordinador" con avatar en el encabezado, solo para AV. Si no hay asignación dice "Coordinador pendiente de asignación".
  - Se actualiza con cada lectura: al entrar, al volver a la app y cada 2 minutos. Sin internet se muestra lo último guardado.
- **Pruebas** (`navegador-coordinador`, 13/13):
  - RLS: el AV ve 1 sola asignación, la suya.
  - Nombre correcto y caso "pendiente" (simulado, sin tocar la base).
  - Sin conexión, 320 y 390 px.
  - El CV no lo ve y desaparece al cerrar sesión.

## 3. Análisis UX/UI (fase 2)

### AV (celular)
- **Encabezado:** "ÁREA DE RECAUDO" + título grande repetido en todas las vistas. Ocupa mucho y no saluda ni orienta. → Saludo + nombre, coordinador, estado de envío y campana en una barra compacta y fija (efecto vidrio al desplazar).
- **Inicio:** la tarjeta de eficiencia es buena, pero el bloque "En contra 51 de 20 permitidos" y la nota son textos largos. Los dos botones de acción compiten. → Tarjeta principal con el anillo; 3 indicadores; una franja **"Necesita atención"** (OT no válidas, falta el monto, OT pendientes), con datos que ya existen; y **"Últimos movimientos"** (últimos turnos y OT).
- **Formularios:** ya usan hoja inferior (1.8.1) y botones segmentados (Faltante / Sobrante / Otros). → Mismo estilo de campos en toda la app, foco visible, validación en línea y confirmación animada al guardar.
- **Historial y OT:** ya agrupados por día con "Ver más". → Filas más limpias, chip de estado con icono y comentario del CV visible en la fila.
- **Avisos:** ventana con lista por día. → Pestañas "Nuevos / Todos", icono por tipo (validada, no válida, mensaje) y "Marcar todo como leído". Sin cambiar cómo se guardan.

### CV (celular y computadora)
- **Navegación:** 5 secciones (Revisión, Cumplimiento, Auxiliares, Mejorar, Perfil). En computadora el menú lateral es de la 1.8.4. → Se mantiene la estructura. Se mejora el menú lateral (marca, grupos y contadores) y la barra del celular.
- **Revisión:** bandeja con búsqueda, agrupar y "Ver más". → Franja de indicadores arriba (OT pendientes, validadas y no válidas del mes, AV bajo la meta) con datos que ya se cargan. Filtros rápidos en chips: estado, tipo de diferencia y fecha.
- **Detalle de OT:** los botones Válida / No válida ya están separados y se confirman. → Barra de acciones fija abajo, con colores de estado claros. El historial de auditoría se muestra como línea de tiempo.
- **Auxiliares y cumplimiento:** → tarjeta por AV con porcentaje, barra, OT pendientes y última actividad; al tocarla se abre su detalle con pestañas (Resumen, Turnos, OT). Solo datos y fórmulas que ya existen.

## 4. Hallazgos que no son de diseño

1. **Contraste en modo claro.** El naranja `#ec6608` con texto blanco tiene contraste 3,25 (el mínimo AA es 4,5). Se corrige en la nueva paleta.
2. **`is_my_coordinator` no mira `valid_to`.** Un AV puede leer el perfil de un coordinador **anterior** (nombre y rol, nada más). Riesgo bajo. La app solo muestra el vigente. Arreglarlo requiere una migración pequeña (opcional, con autorización).
3. **Riesgo ya conocido:** un AV puede eliminar un turno cuya OT quedó "no válida" y así evitar el descuento. Sigue pendiente tu decisión.
4. **Cambio de asignación en vivo:** solo `notifications` está en Realtime. El nombre del coordinador cambia en la siguiente lectura (máximo unos 2 minutos), no al instante. Hacerlo instantáneo requiere agregar la tabla a Realtime (migración, con autorización). No parece necesario.

## 5. Propuesta visual (fase 3)

**Identidad: "Control · Nocturno"**, empresarial, tecnológica y sobria. Inspirada en patrones (no en marcas) de paneles modernos: superficies en capas, bordes finos luminosos, tipografía con jerarquía clara y un solo color de acento.

- **Base oscura:**
  - fondo azul noche `#070b16`;
  - superficies `#0d1322` y `#121a2c`, con bordes de 1 px semitransparentes;
  - un brillo radial muy tenue arriba.
- **Base clara:**
  - fondo `#f5f7fb`;
  - tarjetas blancas;
  - bordes `#e3e8f0` y sombras suaves.
- **Acento:** se elige en la pregunta de esta etapa. Con un solo acento, más los colores de estado (verde validada, ámbar pendiente, rojo no válida o faltante, gris neutro), toda paleta se valida con contraste AA.
- **Tipografía:** Poppins (ya incluida) con escala fija de 12, 14, 16, 20, 24 y 32 px y cifras tabulares en montos.
- **Componentes:**
  - botón principal con degradado sutil y brillo al tocar;
  - tarjetas con borde luminoso;
  - campos con foco en anillo de acento;
  - chips de estado con icono;
  - modales y hojas con desenfoque de fondo;
  - estados vacíos con icono y acción;
  - cargas tipo "esqueleto".
- **Movimiento:**
  - transición entre vistas de 160 a 220 ms (aparece y sube);
  - pulsación de botones (escala 0,98);
  - confirmación al guardar (check animado);
  - todo se apaga con "reducir movimiento" del sistema.
- **Sin cambios de función:** mismos ids, mismos botones y mismas vistas. El rediseño cambia presentación y orden, no la lógica. Las pruebas existentes lo verifican.

## 6. Plan por etapas (fase 4)

Cada etapa es pequeña, se prueba completa y la publicas tú.

| Versión | Contenido |
|---|---|
| **1.9.0** | "Mi coordinador" (hecho) + **sistema de diseño**: variables nuevas (color, superficie, radio, espacio, sombra, movimiento), botones, tarjetas, campos, modales, chips, navegación y transiciones en las dos vistas y los dos temas. |
| 1.9.1 | **Seguridad** (hecho): la contraseña podía quedar en la dirección al tocar "Entrar" antes de que cargara la app (ver MODO-EN-LINEA.md). |
| 1.9.2 | **AV** (hecho): encabezado con saludo, Inicio reorganizado (Necesita atención y Últimos movimientos), historial y avisos con pestañas. |
| 1.9.3 | **CV** (hecho): filtros rápidos con número en Revisión (las pestañas de estado ya eran los indicadores), barra flotante Validar / No validar en el detalle de OT, último paso en el título del historial (la línea de tiempo ya existía), Auxiliares con filtros rápidos y tarjetas más compactas. El detalle del auxiliar por pestañas queda para después si hace falta. |
| 1.9.4 | **Código** (hecho): `coordinador.js` separado en módulos y el índice de `styles.css` al día, sin cambiar el comportamiento. Cierre con el informe final (sección 7). |

## 7. Informe final del rediseño (fase 7, versión 1.9.4)

### Qué se hizo

| Versión | Resultado |
|---|---|
| 1.8.5 | Al cerrar sesión ya no aparece la carátula del modo local ("¿Quién va a registrar?"). |
| 1.9.0 | **Mi coordinador** en el encabezado del AV (desde `coordinator_auxiliaries`, respetando RLS; "Coordinador pendiente de asignación" si no tiene). Sistema visual "Control · Nocturno" con azul eléctrico, en tema oscuro y claro. |
| 1.9.1 | **Seguridad:** la contraseña ya no puede quedar en la dirección del navegador al iniciar sesión con internet lento. |
| 1.9.2 | AV: saludo, "Necesita atención", "Últimos movimientos", avisos con icono por tipo y filtro "Sin leer". |
| 1.9.3 | CV: filtros rápidos en Revisión y Auxiliares, barra flotante Validar / No validar y último paso en el historial. |
| 1.9.4 | Código ordenado (abajo). |

En ninguna etapa se cambió la base de datos: **cero migraciones**. No se borró ni reemplazó ningún dato real y no se cambiaron las fórmulas de cumplimiento ni de descuentos. Tampoco se cambió de tecnología: sigue siendo JavaScript sin dependencias.

### Orden del código (1.9.4)

- `js/pantallas/coordinador.js` (de 775 a ~580 líneas): bandeja, revisión de una OT y la vista `#coord`.
- `js/pantallas/cumplimiento-coord.js` (nuevo): tablero de cumplimiento del mes, con su gráfica, lista, reporte PDF y Excel. Tocar un auxiliar usa el mismo aviso `ver-ot-de` que "Ver sus OT" de Auxiliares.
- `js/pantallas/coord-comun.js` (nuevo): `estadoApp` y `mostrarError`, que usan los dos.
- `sw.js`: los dos archivos nuevos entran en la lista del modo sin conexión.
- `css/styles.css`: **no se reordenó**. Con la misma especificidad gana la regla de más abajo, y las capas 30–32 se ponen encima de las anteriores a propósito. Mover bloques podía cambiar cómo se ve la app sin que se notara en las pruebas. En su lugar, el índice del inicio del archivo quedó al día (secciones 0–32) y dice dónde están los colores reales (sección 30).

### Cómo se probó cada etapa

- Navegador sin ventana contra la app local, con las cuentas de prueba: 18 suites, 340+ comprobaciones.
- Revisión de diseño de 40 pantallas a 320, 360, 390 y 430 px, en tema oscuro y claro.
- Después de cada publicación, la prueba de la etapa contra el sitio en vivo.
- Los números nuevos ("Necesita atención" y los filtros rápidos) se compararon con los datos del servidor.

### Lo que queda pendiente (decisiones tuyas)

1. **Supabase → Authentication:** activar la protección contra contraseñas filtradas y desactivar el registro público.
2. **Riesgo conocido:** un AV puede eliminar un turno cuya OT quedó "no válida" y así evitar el descuento (hallazgo 3).
3. **Migraciones opcionales, con tu autorización:** que `is_my_coordinator` mire `valid_to` (hallazgo 2) y agregar `coordinator_auxiliaries` a Realtime (hallazgo 4).
4. **Detalle del auxiliar por pestañas** (CV): se dejó fuera de la 1.9.3; los filtros rápidos cubren lo principal.

