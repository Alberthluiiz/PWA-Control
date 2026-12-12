/* =========================================================
   CONFIGURACIÓN GENERAL DE LA APP
   =========================================================
   Todo lo que se "ajusta" sin tocar la lógica vive aquí.
   Los demás archivos lo importan con:
     import { VERSION_APP } from "./config.js";
   ========================================================= */

// Número de versión que se muestra en la carátula y en el pie.
//   1.4.11 → 1.5.0 porque es una mejora grande (OT, descuentos y código
//   ordenado en módulos). 1.5.1: los sobrantes ya no se descuentan.
//   OJO: sube también VERSION en sw.js.
//   1.6.0: versión en línea (Supabase) por defecto, coordinador, avisos,
//   gráfica, mensajes y nuevo inicio de sesión.
//   1.6.1: arreglo, el service worker no se registraba (no se podía instalar).
//   1.6.2: revisión de diseño para celulares pequeños (nada se sale de su caja).
//   1.7.0: panel del coordinador rediseñado, editar nombre, contraseña
//   personal del auxiliar, quitar sin desactivar y avisos solo con OT.
//   1.7.1: el auxiliar puede eliminar un turno aunque su OT ya esté revisada
//   (se anulan el turno y sus OT, y el coordinador deja de verlos).
//   1.8.0: etapa 1 del rediseño: naranja de la empresa también en modo
//   oscuro, letra Poppins dentro de la app, CSS ordenado y ayudantes
//   comunes (utilidades/dom.js). Sin cambios en datos ni en reglas.
//   1.8.1: etapa 2: Inicio del auxiliar más claro (A favor / En contra,
//   barra de permitidos, accesos rápidos) y Turnos con el formulario en una
//   hoja e historial agrupado por día. Mismas reglas y fórmulas.
//   1.8.2: tercera opción "Otros" junto a Faltante y Sobrante (turno, OT y
//   corrección del coordinador). Se descuenta como un faltante; en el
//   turno el monto es opcional. Necesita la migración 011.
//   1.8.3: etapa 3: OT con pestañas de estado (resumen y filtro a la vez)
//   y lista por día; Descuentos con los descuadres en grupos plegables.
//   1.8.4: etapas 4 y 5: bandeja del coordinador con "Ver más" y "Agrupar
//   por auxiliar"; en computadora (≥ 900 px) menú lateral, lista y OT lado
//   a lado y listas a dos columnas; avisos agrupados por día.
//   1.8.5: arreglo: al cerrar sesión en línea ya no aparece la carátula
//   "¿Quién va a registrar?" del modo local encima del inicio de sesión.
//   1.9.0: "Mi coordinador" en el encabezado del auxiliar (de Supabase) y
//   sistema visual nuevo "Control · Nocturno" con acento azul eléctrico
//   (css §30). Plan completo en docs/AUDITORIA-v1.9.md.
//   1.9.1: SEGURIDAD: con internet lento, tocar "Entrar" antes de que
//   cargara la app dejaba la contraseña en la dirección. Ahora el botón
//   espera a la app, el formulario es POST y la dirección se limpia.
//   1.9.2: pantallas del auxiliar: saludo en el encabezado, "Necesita
//   atención" y "Últimos movimientos" en Inicio, avisos con icono por
//   tipo y filtro "Sin leer" (css §31).
//   1.9.3: panel del coordinador: filtros rápidos con número en Revisión y
//   Auxiliares, barra flotante Validar / No validar en el detalle de la OT
//   y el último paso en el título del historial (css §32).
//   1.9.4: código ordenado: el tablero de cumplimiento pasa a
//   pantallas/cumplimiento-coord.js (y coord-comun.js); índice de
//   styles.css al día. Sin cambios de comportamiento.
export const VERSION_APP = "1.9.4";

// ¿De dónde salen los datos?
//   "supabase" → en línea, con usuario y contraseña (desde la 1.6.0, pedido
//               del usuario el 11/12/2026: que la app instalada abra la
//               versión real). Los datos del modo local NO se borran: al
//               entrar se ofrece subirlos. "?modo=local" vuelve al de antes.
//   "local" → del celular (localStorage), como hasta la 1.5.1.
//   "api"   → de nuestra API (cuando exista). Solo se cambia esta línea:
//             las pantallas y los servicios NO se tocan.
export const FUENTE_DATOS = "supabase";

// Dirección de la API (se usará cuando FUENTE_DATOS sea "api")
export const URL_API = "";

// Supabase (base de datos central). Proyecto "pwa-control".
//   La clave PÚBLICA está hecha para ir en la app: lo que protege los
//   datos son las políticas RLS de la base de datos.
//   NUNCA poner aquí la clave "service_role" (es de administrador).
export const URL_SUPABASE = "https://qmhbskqwipvbdjaulsze.supabase.co";
export const CLAVE_PUBLICA_SUPABASE = "sb_publishable_QmXVWazqbRQIjwHotBYapA_tgpT6Ap4";
// Las cuentas se crean con un correo interno que no existe:
//   usuario "mtorres" → "mtorres@pwa-control.invalid"
export const DOMINIO_USUARIOS = "pwa-control.invalid";

// Meta de eficiencia del mes (KPI): turnos cuadrados sobre el total.
export const META_EFICIENCIA = 80; // en %
