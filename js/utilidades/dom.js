/* =========================================================
   AYUDANTES PARA EL HTML (uno solo para todas las pantallas)
   =========================================================
   Antes cada pantalla tenía su propia copia de estas dos funciones.
   Uso:
     import { $, crear } from "../utilidades/dom.js";
   ========================================================= */
import { etiquetaDia, formatearFecha } from "./fechas.js";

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

// Lista agrupada por DÍA con "Ver más" al final (1.8.3). La usan el
// historial de Turnos y la lista de OT del auxiliar.
//   ul: la <ul> donde se pinta (se agrega al final; vaciarla antes)
//   items: ya ordenados del más nuevo al más antiguo
//   fechaDe(item) → "AAAA-MM-DD"   fila(item) → <li>
//   limite: cuántos se muestran   porPagina: cuántos suma "Ver más"
//   unidad: ["turno", "turnos"] para el título de cada día
//   El botón "Ver más" lleva data-ver-mas: cada pantalla decide qué hace.
export function pintarPorDia(ul, items, { fechaDe, fila, limite, porPagina, unidad }) {
  const porDia = new Map();
  for (const item of items) porDia.set(fechaDe(item), (porDia.get(fechaDe(item)) || 0) + 1);
  let diaActual = null;
  items.slice(0, limite).forEach((item) => {
    const fecha = fechaDe(item);
    if (fecha !== diaActual) {
      diaActual = fecha;
      const n = porDia.get(fecha);
      const titulo = crear("li", "historial-dia");
      titulo.append(crear("span", "", etiquetaDia(fecha)), crear("small", "", `${formatearFecha(fecha)} · ${n} ${n === 1 ? unidad[0] : unidad[1]}`));
      ul.appendChild(titulo);
    }
    ul.appendChild(fila(item));
  });
  const faltan = items.length - limite;
  if (faltan > 0) {
    const li = crear("li", "historial-mas");
    const boton = crear("button", "boton-secundario boton-ancho", `Ver ${Math.min(faltan, porPagina)} más (quedan ${faltan})`);
    boton.type = "button";
    boton.dataset.verMas = "";
    li.appendChild(boton);
    ul.appendChild(li);
  }
}
