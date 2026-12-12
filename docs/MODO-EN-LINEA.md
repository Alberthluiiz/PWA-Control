# Modo en línea (Supabase) — en pruebas

> Estado al 11/12/2026: **funciona en el proyecto de prueba**, no está publicado.
> Sin activarlo, la app sigue exactamente igual que la versión 1.5.1 (todo en el celular).
>
> Auditoría y propuesta de rediseño de la versión 1.7.1: [AUDITORIA-v1.7.md](AUDITORIA-v1.7.md).

## 1. Qué es

Hasta la versión 1.5.1 cada auxiliar guarda sus turnos **solo en su celular**.
El modo en línea guarda todo **también** en una base de datos central (Supabase),
para que el **coordinador** pueda revisar y responder las OT desde su propia cuenta.

| Quién | Qué hace |
|---|---|
| **Auxiliar de venta (AV)** | Registra turnos, OT y descuentos (también **sin internet**). Ve la respuesta del coordinador y recibe avisos. |
| **Coordinador (CV)** | Ve solo a **sus** auxiliares. Valida, no valida (con motivo), comenta o corrige OT. Recibe un aviso al instante cuando uno de sus auxiliares registra un descuadre o una OT. Tiene su barra abajo (Revisión, Cumplimiento, Auxiliares, Perfil) con buscadores, y **gestiona a sus auxiliares**: crea cuentas, genera contraseñas nuevas, quita (desactiva) y reincorpora. |
| **Administrador** | Crea las cuentas de los coordinadores (`supabase/admin/cuentas.sql`). |

## 2. Cómo activarlo (solo para probar)

En el celular que va a probar, abrir la app con `?modo=supabase` al final:

```
https://<dirección-de-la-app>/?modo=supabase   → modo en línea
https://<dirección-de-la-app>/?modo=local      → vuelve al modo de siempre
```

El modo se recuerda en ese celular. Los datos del modo local **no se tocan**: siguen ahí al volver.

## 3. Cómo funciona sin internet (auxiliar)

1. Lo que registra se guarda **primero en el celular** (una copia y una "cola de envíos"
   propias de esa persona).
2. La cola lo envía a Supabase cuando hay internet: al volver la conexión, al volver a
   la app y cada minuto. Se envía **en orden** y **sin duplicados** (cada registro lleva
   su propio identificador).
3. El encabezado muestra el estado: **Al día**, **Enviando…**, **Sin conexión · N** o
   **N sin enviar** (lo que el servidor rechazó; se puede ver el motivo y descartarlo).
4. Si dos personas cambian lo mismo, **no se pisa en silencio**: queda como "conflicto".
5. **Cerrar sesión borra** la copia y la cola de esa persona en el celular (avisa antes si
   queda algo sin enviar). Así quien use el celular después no ve nada.

**Registrar un turno:** al guardar aparece "Turno registrado" y se va solo a los 2 segundos.
Si **no cuadró**, la app pregunta **"¿Te dieron una OT por este descuadre?"**:
- **No tengo OT** → se guarda solo el turno con su faltante o sobrante (y su monto).
- **Sí, tengo OT** → se escriben número, tipo de incidencia y motivo, y la OT se guarda
  **junto con el turno** (misma fecha, diferencia y monto), pendiente de revisión.

Los **avisos llegan al instante** a los dos lados (conexión en vivo con Supabase, solo los
de esa persona): el auxiliar recibe la respuesta del coordinador, y el coordinador recibe
"X registró un faltante/sobrante de $…" y "X registró la OT-… Espera tu revisión"
(migración `20261211000005`; un turno cuadrado no genera aviso, ni lo subido de la versión
local). Si la conexión en vivo falla, la app igual se actualiza cada 2 minutos
y al volver a ella.

El coordinador **necesita internet** para revisar: su respuesta tiene que llegar al
servidor al momento.

### Subir los registros de la versión local

Si el celular tiene datos del modo local (v1.5.1), al entrar en línea el auxiliar ve
**"Tus registros de este celular"** (una vez; después, en Perfil → *Subir registros de
este celular*):

1. Elige **cuál perfil local es el suyo** (un celular puede tener varios) y confirma.
2. Se suben turnos, OT y descuentos de ese perfil **a su cuenta**, con el id viejo en
   `legacy_id`.
3. **Sin duplicados**: cada registro viejo recibe siempre el mismo id; subir otra vez no repite.
4. Las OT llegan **pendientes** (el historial dice qué estado tenían en el celular).
5. **No se suben las fotos** y **no se borra nada** del modo local.
6. Lo que el servidor no aceptaría (estación desconocida, número de OT con otro formato,
   fecha futura, **descuadre sin monto**…) se lista y queda en el celular.

## 4. Reglas que hace cumplir la base de datos

Están en el servidor (políticas RLS y triggers), no solo en la pantalla:

- Cada auxiliar ve **solo lo suyo**; cada coordinador ve **solo a sus auxiliares asignados**.
- Una OT **nace pendiente**. Solo el coordinador cambia su estado, con la función
  `review_work_order`, que revisa la versión y **envía el aviso** al auxiliar.
- Una OT ya revisada (y el turno ligado a ella) **ya no la puede editar** el auxiliar.
- **Nada se borra**: eliminar = anular con motivo. Todo cambio queda en la **auditoría**
  (quién, cuándo, antes/después, comentario).
- No se aceptan fechas futuras ni descuadres sin tipo o sin monto (tampoco en lo subido
  desde la versión local: migración `20261211000004`).
- Una cuenta **desactivada** pierde el acceso a los datos al momento.
- Faltante se descuenta; **sobrante NO se descuenta** (igual que la versión 1.5.1).

- **Gestión de auxiliares** (migración `20261211000006` + Edge Function
  `supabase/functions/gestion-auxiliares`): crear cuentas y cambiar contraseñas necesita la
  clave de administrador, que vive **solo en el servidor de Supabase** (nunca en la app ni
  en el repositorio). La función sabe quién pide por su sesión y solo deja actuar a un
  coordinador activo sobre **sus** auxiliares. La contraseña la genera el servidor, se
  muestra **una vez** y no se guarda. Desde la 1.7.0, quitar = cerrar la asignación (el
  coordinador deja de ver todo lo del auxiliar) **sin** desactivar la cuenta: el auxiliar
  sigue entrando y conserva sus datos. Todo queda en la auditoría (`entity = 'account'`).
- **Versión 1.7.0** (migración `20261212000009`):
  - **Contraseña personal:** la que genera el coordinador es temporal
    (`profiles.must_change_password`). Al entrar, `js/pantallas/contrasena.js` obliga a crear
    una propia (mín. 8, letras y números); `password_changed()` quita la marca. También
    "Cambiar mi contraseña" en Perfil.
  - **Editar nombre** del auxiliar (`rename_auxiliary`, solo su coordinador vigente, queda en
    la auditoría).
  - **Avisos al coordinador solo con OT:** se quitó el disparador de turnos
    (`shifts_notify_coordinator`). Los avisos viejos de descuadre no se borran, solo no se
    muestran. Un coordinador no ve avisos de auxiliares que ya no tiene (política
    `notifications_select`).
  - Panel del coordinador rediseñado: pestañas de estado con resumen, ficha de la OT con
    "¿Qué decides?" y paso automático a la siguiente pendiente, "Opciones" por auxiliar
    (hoja de acciones) y "Mejorar" en 3 pasos.
- **Versión 1.7.1** (migración `20261212000010`): el auxiliar puede **eliminar un turno aunque
  su OT ya esté revisada** (ej. lo registró mal y el coordinador la validó). Editarlo sigue
  bloqueado; solo se permite anularlo. Al anular el turno, el servidor anula también sus OT
  (`shifts_void_work_orders`), así que dejan de verse en el portal del coordinador y en el
  cumplimiento. Nada se borra: queda todo en la auditoría.
- **Versión 1.8.0** (etapa 1 del rediseño, ver `AUDITORIA-v1.7.md`): el modo oscuro usa el
  naranja de la empresa; la letra Poppins viene dentro de la app (`fonts/`, ya no se pide a
  Google y se quitó de la CSP); `css/styles.css` ordenado por secciones con índice (se
  comprobó que los 17 366 elementos de 38 pantallas tienen exactamente el mismo estilo);
  `$()` y `crear()` en un solo archivo (`js/utilidades/dom.js`). Sin migraciones.
- **Versión 1.8.1** (etapa 2 del rediseño):
  - **Inicio del AV.** En modo en línea, los contadores dicen "A favor / En contra", que es lo que
    cuentan de verdad. Los descuadres permitidos se muestran con una barra (verde, ámbar o roja) y
    una frase corta, y las notas de "OT validada" y "esperan respuesta" van aparte. Hay accesos
    rápidos "+ Registrar turno" y "+ Nueva OT", y "Por estación" se puede plegar. La fórmula y los
    números no cambian.
  - **Turnos.**
    - El formulario vive en una hoja (`#dialogo-turno`) que se abre con "+ Registrar turno"
      (`#turnos/nuevo`) o al editar (`#turnos/editar/<id>`).
    - El historial se agrupa por día, con filas compactas y "Ver más" cada 30 turnos.
    - Tocar una fila abre las acciones: Editar, Ver OT, Ver comprobante y Eliminar.
    - Los filtros muestran cuántos turnos hay en cada uno.
    - Si cierras la hoja con un turno nuevo a medio llenar, se conserva lo escrito.
- **Versión 1.8.2** (pedido del usuario): tercera opción **«Otros»** junto a Faltante y Sobrante,
  en el turno, en la OT y en la corrección del coordinador.
  - **Descuento:** se descuenta igual que un faltante (decisión del usuario).
  - **Monto:** en el turno es opcional; en la OT sigue siendo obligatorio.
  - **Porcentaje:** cuenta como descuadre, como siempre.
  - **Requisito:** necesita la migración `20261212000011_diferencia_otros.sql`. Esa migración
    agrega el valor `otros`, permite el turno «otros» sin monto y arregla el texto del aviso al
    coordinador. No toca datos.
- **Versión 1.8.3** (etapa 3):
  - **OT del auxiliar.** Las 3 pestañas Pendientes / Válidas / No válidas muestran cuántas hay y
    cuánto suman, y sirven de filtro. Tocar otra vez la elegida, o "Ver todas", vuelve a mostrar
    todas. La lista va agrupada por día, con filas compactas y "Ver más" de 20 en 20.
  - **Descuentos.** Los descuadres del mes se separan en grupos plegables: A descontar, En revisión,
    Falta el monto y No se descuentan. El cálculo no cambió.
- **Versión 1.8.4** (etapas 4 y 5):
  - **Bandeja del coordinador.** Tiene "Ver más" de 20 en 20 y la casilla "Agrupar por auxiliar",
    que se recuerda en cada equipo.
  - **En computadora (≥ 900 px):**
    - la barra de abajo pasa a ser un menú lateral;
    - en Revisión, la lista queda a la izquierda y la OT elegida a la derecha;
    - Cumplimiento, Auxiliares y Mejorar se muestran a dos columnas.
  - **Avisos.** Se agrupan por día.
  - **Inicio de sesión.** Se mantiene como en la 1.7.0, porque ya cumplía lo planeado.
- **Versión 1.8.5** (arreglo): al cerrar sesión en línea se abría también, por error, la carátula
  del modo local "¿Quién va a registrar? / Crear mi perfil" (la de la 1.5.1). Quedaba encima aunque
  se volviera a entrar con usuario y contraseña. La causa: `copia.js` importa
  `pantallas/usuarios.js`, y sus botones de Perfil, Editar, Cerrar sesión y Eliminar perfil se
  conectaban también en línea. Ahora solo se conectan en el modo local. No toca datos.
- **Versión 1.9.0** (primera etapa del rediseño; auditoría y plan en [`AUDITORIA-v1.9.md`](AUDITORIA-v1.9.md)):
  - **Mi coordinador.** El encabezado del auxiliar muestra a su coordinador vigente.
    - Se lee de `coordinator_auxiliaries` (`valid_to` vacío; la base garantiza uno como máximo) con los permisos RLS que ya existían. **No necesita migración.**
    - Sin asignación muestra "Coordinador pendiente de asignación".
    - Se actualiza con cada lectura del servidor y queda en la copia del celular para usarse sin conexión.
  - **Sistema visual "Control · Nocturno"** (sección 30 de `styles.css`):
    - fondo azul noche y acento azul eléctrico (contraste AA medido en los dos temas);
    - tarjetas con borde fino, botones con degradado, campos con anillo de foco;
    - ventanas con fondo desenfocado y barra de navegación tipo vidrio con la sección activa marcada;
    - transiciones suaves que se apagan con "reducir movimiento".
  - Solo cambia la apariencia: los ids, los botones y la lógica son los mismos.
- **Versión 1.9.1 (seguridad).** Con internet lento, si se tocaba "Entrar" antes de que cargara la
  app, el navegador enviaba el formulario por su cuenta. La contraseña quedaba escrita en la
  dirección (`?usuario=…&contrasena=…`): en el historial del navegador y en los registros del
  servidor. Pasaba desde la 1.6.0 y apareció en las pruebas de "Mi coordinador". Arreglo:
  - el botón "Entrar" viene desactivado y `sesion.js` lo activa cuando ya maneja el envío;
  - el formulario es `method="post"`, así que nunca pone datos en la dirección;
  - una dirección que traiga `usuario=` o `contrasena=` se limpia al abrir la app.

  No toca datos ni el servidor. Recomendación: si alguien usó la app con internet muy lento,
  que cambie su contraseña desde Perfil.
- **Versión 1.9.2 (pantallas del auxiliar).** Sin consultas nuevas al servidor ni cambios de fórmulas:
  - **Encabezado:** saludo según la hora con el primer nombre ("Buenas tardes, Ana").
  - **Inicio → "Necesita atención"** (mes que se mira):
    - descuadres sin monto (lleva a Descuentos);
    - OT no válidas con su total (lleva a OT);
    - sin nada pendiente dice "Todo en orden".
  - **Inicio → "Últimos movimientos":** los 4 turnos más recientes, con resultado y monto (faltante "−", sobrante "+").
  - **Avisos:**
    - icono y color por tipo (validada, no válida, corregida, comentario, mensaje, nueva OT, descuadre);
    - marca "Nuevo";
    - filtro "Todos / Sin leer".
- **Versión 1.9.3 (panel del coordinador).** Sin consultas nuevas al servidor ni cambios de fórmulas:
  - **Revisión:** filtros rápidos con su número dentro del estado elegido: "Esperan +7 días" (el mismo umbral del aviso rojo de la lista), "Faltantes", "Otros" y "Sobrantes". Solo aparecen los que tienen alguna OT.
  - **Detalle de la OT:**
    - barra flotante "✓ Validar / ✕ No validar" mientras "¿Qué decides?" no está en pantalla. Son los mismos botones del formulario (`form="form-revision"`): piden el comentario y la confirmación igual;
    - el título del historial dice el último paso.
  - **Auxiliares:** filtros rápidos "Bajo la meta", "Cumplen", "Sin turnos" y "Contraseña temporal", y tarjetas más compactas.
- **Versión 1.9.4 (código ordenado).** Sin cambios de comportamiento:
  - el tablero de cumplimiento pasa de `coordinador.js` a `pantallas/cumplimiento-coord.js`, con lo común en `coord-comun.js`;
  - `sw.js` incluye los dos archivos nuevos para el modo sin conexión;
  - el índice de `css/styles.css` está al día.
  - Informe final del rediseño: `docs/AUDITORIA-v1.9.md`, sección 7.
- **Versión 1.6.0: en línea por defecto.** `FUENTE_DATOS = "supabase"` en `js/config.js`:
  la app instalada (que abre sin `?modo=`) ya muestra el inicio de sesión. Un celular que
  antes eligió `?modo=local` sigue en local hasta abrir `?modo=supabase`. Los datos locales no
  se borran: al entrar se ofrece subirlos. `pwa.js` busca versión nueva cada vez que la app
  vuelve a primer plano y, si la hay, pregunta "Actualizar ahora".
- **Necesitan mejorar + mensajes** (migración `20261211000008`, `js/pantallas/mejorar.js`):
  sección "Mejorar" del coordinador con sus auxiliares bajo la meta del mes. Elige a quién,
  escribe un mensaje (hay ideas listas) y se agrega el porcentaje actual de cada uno. Llega
  como aviso a la app del auxiliar (se le abre una ventana al instante) con
  `send_coordinator_message` (solo a SUS auxiliares, máximo 10 por hora a cada uno).
  **WhatsApp:** botón por auxiliar que abre WhatsApp con el chat y el texto listo (enlace
  `wa.me`); el coordinador toca Enviar. No hay envío automático: necesitaría la API de
  WhatsApp Business de Meta (cuenta de empresa, plantillas aprobadas y costo por mensaje).
- **Celular de cada auxiliar**: tabla `auxiliary_contacts`, solo la ven el auxiliar y su
  coordinador; la escribe el coordinador desde "Auxiliares" (`set_auxiliary_phone`). La
  auditoría guarda solo los 3 últimos dígitos.
- **Inicio de sesión** con nuevo diseño: logo, íconos, ver/ocultar contraseña y botón de tema.
- **Nombre del OR** (migración `20261211000007`): cada OT guarda el nombre del Operador de
  Recaudo que la entregó (`work_orders.operator_name`). Es obligatorio en la app al registrar
  o editar una OT (también en "¿Te dieron una OT?" del turno), con sugerencias de los nombres
  ya usados. Las OT anteriores quedan sin nombre ("No registrado"). El coordinador lo ve en
  el detalle, lo busca en la bandeja y sale en el Excel; no lo corrige.
- **Cumplimiento con gráfica y reporte**: el tablero muestra una barra por auxiliar
  (verde = a favor, ámbar = esperan respuesta, línea = meta 80 %), con botón Gráfica/Lista;
  tocar una barra abre sus OT. "Reporte PDF" arma una hoja con resumen, gráfica y tabla y
  abre la ventana de imprimir ("Guardar como PDF"). Usa la misma fórmula; no agrega ninguna.
  Código: `js/pantallas/grafica-cumplimiento.js` y `js/pantallas/reporte-coordinador.js`.
- Todas las ventanas (avisos, confirmaciones, preguntas) usan el estilo de la app
  (`js/utilidades/dialogos.js`): ya no se usan `alert`, `confirm` ni `prompt`.

Pruebas: `supabase/tests/pruebas_seguridad.sql` → **45 de 45** (se deshacen solas).

**Publicar la Edge Function** (si se cambia su código): se sube desde el panel de Supabase
o con `supabase functions deploy gestion-auxiliares --no-verify-jwt` (la función revisa la
sesión por su cuenta). Hoy ya está publicada en el proyecto.

## 5. Cumplimiento del mes (tablero del coordinador)

Fórmula acordada el 11/12/2026 (`js/servicios/cumplimiento.js`):

```
cumplimiento = (turnos cuadrados + descuadres con su OT validada) ÷ total de turnos del mes
```

- Un descuadre cuenta **a favor** solo si su turno tiene OT y **todas** sus OT están validadas.
- Descuadre **sin OT**, con OT **pendiente** o **no validada**: cuenta **en contra**.
  (El tablero avisa cuántos esperan respuesta y si, validándolos, el auxiliar llegaría a la meta.)
- El **sobrante** también es descuadre (baja el porcentaje igual que el faltante).
  En dinero sigue igual: el sobrante **no** se descuenta.
- Cumple si llega al **80 %**. Sin turnos en el mes: "Sin registros", no cumple.
- Filtros: todos, no cumplen, cumplen, sin registros. Tocar un auxiliar abre sus OT.
- **Exportar Excel del mes**: hoja "Cumplimiento" (una fila por auxiliar) y hoja
  "OT del mes" (estado, corregida, motivo y comentario del coordinador).
- Los descuentos del rol de pagos los sigue registrando **el auxiliar**.

El **Inicio del auxiliar** (modo en línea) usa esta misma fórmula, así los dos ven el
mismo porcentaje. En el modo local (v1.5.1) sigue la de siempre: cuadrados ÷ total.
Su Excel del mes también (filas "A favor", "En contra" y "Esperan al coordinador").

## 6. Archivos

| Archivo | Qué hace |
|---|---|
| `js/datos/modo.js` | Decide el modo (`?modo=`). |
| `js/datos/supabase/cliente.js` | Sesión y conexión con Supabase (sin librerías). |
| `js/datos/supabase/cola.js` | Cola de envíos sin internet. |
| `js/datos/adaptador-supabase.js` | Mismas funciones que el adaptador local, pero con copia + cola + Supabase. |
| `js/datos/supabase/coordinador.js` | Datos del panel del coordinador. |
| `js/datos/supabase/tiempo-real.js` | Avisos al instante (WebSocket, sin librerías). |
| `js/pantallas/sesion.js` | Inicio de sesión, indicador de envíos, avisos, perfil. |
| `js/pantallas/subir-local.js` | Subir los registros de la versión local a la cuenta. |
| `js/pantallas/coordinador.js` | Panel del coordinador (`#coord`) y tablero (`#coord/cumplimiento`). |
| `js/servicios/cumplimiento.js` | Fórmula de cumplimiento del mes. |
| `js/pantallas/excel-coordinador.js` | Excel del tablero (aparte del Excel del auxiliar). |
| `supabase/migrations/` | Esquema, permisos y correcciones (se aplican en orden). |
| `supabase/admin/cuentas.sql` | Crear cuentas, asignar, cambiar contraseña, desactivar. |

## 7. Seguridad de las claves

- En la app solo va la clave **pública** de Supabase (`js/config.js`). Está hecha para eso:
  lo que protege los datos son las reglas de la base de datos.
- La clave **service_role** (de administrador) **nunca** va en la app ni en este repositorio.
- El repositorio es **público**: no guardar aquí nombres, cédulas ni contraseñas reales.

## 8. Antes de usarlo con personas reales (pendiente)

- [x] Fórmula de cumplimiento y tablero del 80 % (sección 5).
- [x] El Inicio del auxiliar usa la misma fórmula del tablero.
- [ ] Confirmar nombres de los **7 coordinadores** y de los auxiliares con dudas.
- [ ] En Supabase: **desactivar el registro público** (Authentication → Sign In / Providers →
      "Allow new users to sign up") y **activar la protección de contraseñas filtradas**
      (Authentication → Policies / Password security).
- [ ] Borrar las cuentas de prueba `av_prueba` y `cv_prueba`.
- [x] Subir los datos que ya tiene cada celular (botón "Subir mis registros").
- [ ] Probar en celulares reales (Android y iPhone).
- [ ] Publicar (Netlify) solo con autorización.
