/* =========================================================
   AYUDANTES PARA EL HTML (uno solo para todas las pantallas)
   =========================================================
   Antes cada pantalla tenía su propia copia de estas dos funciones.
   Uso:
     import { $, crear } from "../utilidades/dom.js";
   ========================================================= */

// Buscar UN elemento: $("#form-turno")
export const $ = (selector) => document.querySelector(selector);

// Crear un elemento con clase y texto en una línea:
//   crear("strong", "rojo", "$0,45") → <strong class="rojo">$0,45</strong>
//   El texto va con textContent: nunca se interpreta como HTML (seguro).
export function crear(etiqueta, clase, texto) {
  const elemento = document.createElement(etiqueta);
  if (clase) elemento.className = clase;
  if (texto !== undefined) elemento.textContent = texto;
  return elemento;
}
