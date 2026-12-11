# Auditoría de PWA-Control v1.5.0: diagnóstico y propuesta

**Fecha:** 11/12/2026
**Alcance:** revisión del código, la versión publicada en Netlify, Supabase y la lógica de negocio, antes de evolucionar la app hacia un sistema de Auxiliares de Venta (AV) y Coordinadores (CV).
**Cambios hechos durante la auditoría:** ninguno (sin modificar código, sin commits, sin publicar, sin tocar Supabase).

> Este documento **no** incluye nombres ni cédulas de personas: el repositorio de GitHub es público.
> El listado de auxiliares está en el archivo local `Listado-Auxiliares-de-venra.jpeg`, que **no debe subirse** al repositorio.

---

## 1. Lo que encontré

**Tecnología:** HTML, CSS y JavaScript sin frameworks, organizado en capas: `pantallas → servicios → datos`. No usa React. Los datos se guardan solo en el celular: `localStorage` para turnos, OT, descuentos y perfiles, e `IndexedDB` para las fotos. El service worker usa primero la red y, si no hay conexión, la caché. Netlify aplica las cabeceras de seguridad que define `_headers`. El proyecto no tiene `package.json`, pruebas automáticas ni `.gitignore`.

**Lo que se comprobó:**

- La versión publicada en Netlify es igual a la local (1.5.0, caché v19). Solo cambia un script que inyecta Netlify.
- Las cabeceras de seguridad están activas en producción: CSP, HSTS y X-Frame-Options.
- **Supabase no está configurado para esta app.** Los proyectos que existen en la cuenta son de otros clientes y no se tocaron.
- `js/datos/adaptador-api.js` existe, pero no se usa (`FUENTE_DATOS = "local"`).
- No hay claves ni secretos en el código.
- La interfaz no se pudo probar en el navegador durante la auditoría. La lógica de negocio sí se probó con Node y datos de prueba (sección 2).

**Lo que funciona bien y conviene conservar:**

- El dinero se guarda en centavos enteros: las sumas son exactas.
- Los IDs son UUID generados en el dispositivo: es la base para evitar duplicados al sincronizar.
- Las OT ya tienen historial de cambios de estado.
- Los datos se migran entre versiones sin perderse (`js/datos/migraciones.js`).
- El Excel se arma en el celular, sin librerías.
- La copia de seguridad revisa cada registro antes de restaurarlo y nunca borra nada.
- Los textos que escribe la persona se muestran de forma segura (sin riesgo de XSS).
- La app funciona sin conexión gracias a la caché del service worker.

---

## 2. Cómo calcula hoy (comprobado con datos de prueba)

### Porcentaje ("eficiencia"): `js/servicios/turnos.js` → `resumenMes()`

`turnos cuadrados ÷ total de turnos del mes × 100`, redondeado sin decimales. La meta es 80 % (`js/config.js`).

| Pregunta | Hoy |
|---|---|
| ¿Qué registros cuentan? | Solo los turnos del mes. Las OT **no** influyen. |
| ¿Cuál es la base? | El total de turnos registrados en el mes. |
| ¿Y las OT pendientes, válidas o no válidas? | No afectan. Un descuadre con OT **válida** sigue bajando el porcentaje: en la prueba, 7 cuadrados de 10 turnos dio 70 %. |
| ¿Sin registros? | 0 %, "Sin registros", y no cuenta como que cumple la meta. |
| ¿Las correcciones cambian el porcentaje? | Solo si cambian el resultado del turno (cuadrada o no cuadrada). |

### Descuentos: `js/servicios/descuentos.js` → `calcularMes()`

El monto de cada turno descuadrado se reparte así:

- la parte cubierta por OT **válidas** queda **justificada**;
- la parte cubierta por OT **pendientes** queda **en revisión**;
- el resto se **descuenta**.

Las OT sin turno ligado cuentan solas, según su fecha y su estado.

**⚠️ Esto contradice la regla operativa:** hoy **los sobrantes también se descuentan.** En la prueba, un sobrante de $5 sin OT apareció como "a descontar" y el total quedó en $15 en lugar de $10. El README también lo dice: *"un descuadre (faltante o sobrante) se descuenta"*. No hay compensación entre faltantes y sobrantes, y eso sí es correcto.

Corregirlo es un cambio pequeño, pero queda pendiente hasta confirmar las preguntas de la sección 6.

---

## 3. Problemas encontrados, por gravedad

### Críticos (para el sistema AV/CV)

1. **No hay autenticación ni servidor.** Los perfiles no tienen contraseña y cualquiera con el celular entra a cualquier perfil. Los datos de cada auxiliar viven solo en su teléfono: el coordinador no puede ver nada.
2. **El propio auxiliar marca su OT como Válida** escribiendo cualquier nombre de coordinador. Hoy la validación no tiene ningún control real.
3. **El historial se puede borrar:** el auxiliar puede editar o eliminar turnos y OT, y al eliminar una OT se borra también su historial.
4. **El repositorio de GitHub es PÚBLICO** y `Listado-Auxiliares-de-venra.jpeg` contiene **números de cédula**. Ahora no está incluido en ningún commit, pero un `git add .` lo publicaría. Hay que agregarlo a un `.gitignore` y no guardar cédulas en la app salvo que sean necesarias.

### Medios

5. La regla de sobrantes (sección 2).
6. El número de OT duplicado solo se revisa dentro del mismo celular.
7. `skipWaiting` en `sw.js` puede mezclar módulos de la versión vieja y la nueva durante una actualización.
8. La app usa `alert`, `confirm` y `prompt` (al eliminar un perfil se escribe un número para elegir a quién pasar los turnos), que en Android se ven mal.
9. `localStorage` guarda unos 5 MB como máximo, y las fotos de perfil se guardan ahí.

### Menores

- La fuente Poppins se carga desde Google Fonts (conviene incluirla en la app).
- No hay pruebas automáticas ni linter.
- La fecha "de hoy" depende del reloj del celular.

---

## 4. Lista de los 15 auxiliares

La imagen es una hoja de Excel, "RESUMEN ACUMULADO POR PERSONA", con columnas CI y NOMBRES y una pestaña por persona. Los 15 nombres se leen con claridad. No se transcriben aquí porque el repositorio es público.

**Por confirmar** (posición en la hoja):

- **n.º 13:** el apellido aparece sin espacio entre los dos apellidos. ¿Van separados?
- **n.º 14:** ¿el primer nombre está bien escrito?
- **n.º 9:** ¿la ortografía del segundo apellido (terminado en "-áles") es correcta?
- **Tildes:** los n.º 3, 9 y 10 tienen nombres sin tilde. ¿Se agrega o se quedan como en el original?

---

## 5. Arquitectura recomendada

- **Mantener JavaScript sin frameworks** en lugar de migrar a React. La estructura en capas ya separa los datos: se agrega un adaptador de Supabase sin rehacer las pantallas. Pasar a React costaría semanas y pondría en riesgo lo que ya funciona.
- **Supabase**, en un proyecto nuevo y separado:
  - `profiles` con el rol `av` o `cv`;
  - `coordinator_auxiliaries`, con fechas de vigencia para permitir reasignaciones;
  - `shifts`, `work_orders` y `discounts_applied`;
  - `work_order_audit`, que solo crece y se llena con un *trigger*;
  - `notifications`, creadas también por un *trigger* al cambiar el estado de una OT.

  No hacen falta tablas separadas de coordinadores y auxiliares: basta con `profiles.role`.
- **Seguridad en la base de datos (RLS):**
  - el auxiliar solo ve sus propios registros;
  - el coordinador solo ve a los auxiliares asignados a él;
  - solo el coordinador cambia el estado de una OT, mediante una función del servidor que valida el cambio;
  - la tabla de auditoría no se puede editar ni borrar, ni siquiera desde la app.
- **Porcentajes y descuentos calculados en una vista de SQL**, para que el auxiliar y el coordinador vean exactamente el mismo número.
- **Funcionamiento sin internet:**
  - cada registro se guarda primero en IndexedDB con su UUID y queda en una cola de envíos;
  - se reintenta al volver la conexión (eventos `online`/`visibilitychange` y reintentos cada vez más espaciados); Background Sync se usa solo como ayuda extra donde exista;
  - el UUID evita duplicados al enviar;
  - cada registro lleva un número de versión para detectar conflictos;
  - los datos locales van separados por usuario y se borran al cerrar sesión.
- **Notificaciones:** Supabase Realtime solo mientras la app está abierta, más una consulta de lo no leído al abrirla o al volver la conexión. No hace falta consultar cada cierto tiempo.
- **Migración de datos:** importar las copias `.json` actuales de cada auxiliar al primer inicio de sesión, para no perder el historial.

### Etapas propuestas (cada una pequeña y revisable)

| Etapa | Contenido |
|---|---|
| 0 | Seguridad del repositorio (`.gitignore`) y corrección de la regla de sobrantes con su prueba |
| 1 | Supabase: esquema y RLS en un proyecto de prueba |
| 2 | Inicio de sesión y roles |
| 3 | Cola de sincronización sin internet |
| 4 | Panel del coordinador y validación de OT |
| 5 | Notificaciones |
| 6 | Reportes y exportación |
| 7 | Pruebas y publicación |

---

## 6. Preguntas pendientes antes de definir las reglas

### Porcentaje de cumplimiento

1. ¿El "cumplimiento" es la eficiencia actual (turnos cuadrados ÷ turnos)? ¿O un descuadre cubierto por una OT **validada** debe contar como cuadrado?
2. ¿Una OT **pendiente** cuenta a favor, en contra o queda fuera del cálculo hasta que se resuelva?
3. ¿Se mide por mes calendario? ¿El 80 % es igual para todos?
4. La hoja de Excel de la imagen (con una pestaña por persona), ¿es la herramienta actual de la coordinadora? Una copia **sin cédulas** mostraría la fórmula real en sus columnas.

### Faltantes y sobrantes

5. Un sobrante nunca se descuenta. ¿Igual hay que registrarlo con OT? ¿Afecta al porcentaje?
6. Un faltante con OT **validada**, ¿queda sin descontar (como hoy)?
7. Si una OT de faltante sale **no validada**, ¿se descuenta el monto del turno o el monto de la OT?

### Roles y flujo

8. ¿Quién crea la OT en la app: el auxiliar (con el número que le da el Operador de Recaudo) o el coordinador?
9. Cuando el coordinador "corrige" una OT, ¿qué campos puede cambiar (monto, tipo, faltante o sobrante, fecha)? ¿"Corregida" es un estado aparte, o la OT además debe quedar validada o no validada?
10. ¿Puede el auxiliar editar o eliminar un turno u OT ya enviado? Propuesta: solo mientras la OT esté pendiente, y nada se borra de verdad, solo se anula con un motivo.
11. ¿El auxiliar sigue registrando los "descuentos aplicados en el rol de pagos", o eso pasa al coordinador?
12. ¿Cuáles son los nombres de los otros 7 coordinadores? ¿Habrá un administrador general que reasigne auxiliares?

### Cuentas y datos

13. ¿Cómo inician sesión: con correo y contraseña, o con un usuario o cédula y contraseña? (Supabase pide correo; se puede usar uno interno que no sea real.) ¿Quién crea las cuentas?
14. ¿Hay que guardar la cédula en el sistema? Recomendación: no, salvo que sea necesaria.
15. ¿Se crea un proyecto nuevo de Supabase para esto (plan gratuito, región São Paulo)? El plan gratuito permite 2 proyectos activos.
16. ¿Los auxiliares ya usan la app 1.5.0 con datos reales que haya que migrar?
17. ¿Se sigue usando la foto del comprobante? (Ocupa espacio en Supabase.)

---

## 7. Siguiente paso propuesto (Etapa 0, poco riesgo)

1. Agregar un `.gitignore` que excluya `Listado-Auxiliares-de-venra.jpeg` y cualquier listado con datos personales.
2. Corregir la regla de sobrantes en `js/servicios/descuentos.js` (y el texto del README) con una prueba que lo demuestre.
3. Presentar el esquema SQL y las reglas de seguridad (RLS) para revisión, antes de aplicar nada en Supabase.
