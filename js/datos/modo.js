/* =========================================================
   MODO DE LA APP: local (como siempre) o en línea (Supabase)
   =========================================================
   Mientras se prueba, el modo en línea se activa SOLO en el celular
   que abre la app con "?modo=supabase" al final de la dirección:
     https://.../?modo=supabase   → este celular usa Supabase
     https://.../?modo=local      → vuelve al modo de siempre
   Se recuerda en el celular. Sin ese parámetro, cada celular sigue en
   el modo de config.js (FUENTE_DATOS). Los datos del modo local NO se
   tocan al cambiar de modo: siguen ahí al volver.
   ========================================================= */
import { FUENTE_DATOS } from "../config.js";

const CLAVE = "pwa-control-modo";
const MODOS = ["local", "supabase"];

// (fuera del navegador, ej. en las pruebas, no hay dirección: modo de config.js)
const direccion = typeof location === "undefined" ? null : new URL(location.href);
const pedido = direccion?.searchParams.get("modo");
if (MODOS.includes(pedido)) {
  localStorage.setItem(CLAVE, pedido);
  // Quitar "?modo=..." de la dirección (sin recargar)
  direccion.searchParams.delete("modo");
  history.replaceState(null, "", direccion.pathname + direccion.search + direccion.hash);
}

const guardado = globalThis.localStorage?.getItem(CLAVE);
export const MODO = MODOS.includes(guardado) ? guardado : FUENTE_DATOS === "supabase" ? "supabase" : "local";
export const EN_LINEA = MODO === "supabase";
