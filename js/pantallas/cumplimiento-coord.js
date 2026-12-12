/* =========================================================
   PANEL DEL COORDINADOR: CUMPLIMIENTO DEL MES (#coord/cumplimiento)
   =========================================================
   1.9.4: separado de coordinador.js (sin cambios de comportamiento).
   Por auxiliar: turnos del mes, OT y porcentaje con la fórmula de
   servicios/cumplimiento.js; gráfica o lista, buscador y filtros,
   reporte PDF y Excel del mes.
   ========================================================= */
import { cargarBandeja, turnosEntre, otsEntre } from "../datos/supabase/coordinador.js";
import { cumplimientoMes } from "../servicios/cumplimiento.js";
import { mesVisible, pintarSelectoresMes, textoMes } from "./estado.js";
import { META_EFICIENCIA } from "../config.js";
import { usuarioActivo } from "../servicios/usuarios.js";
import { mesesCompletos } from "../utilidades/fechas.js";
import { exportarCumplimiento } from "./excel-coordinador.js";
import { formatoPorcentaje } from "../servicios/turnos.js";
import { textoBuscable } from "./auxiliares.js";
import { graficaCumplimiento } from "./grafica-cumplimiento.js";
import { imprimirReporte } from "./reporte-coordinador.js";
import { estadoApp, mostrarError } from "./coord-comun.js";
import { $, crear } from "../utilidades/dom.js";

let bandeja = null; // la última traída para el tablero (mis auxiliares)
let filtroCumplimiento = "todos";
let vistaCumplimiento = "grafica"; // "grafica" | "lista"
let turnosDelMes = null; // lo último traído para el tablero
let filasCumplimiento = []; // todas (sin filtro), para el Excel
// Cada pedido al servidor lleva un número: si el coordinador cambia de mes
// varias veces seguidas, solo se pinta la respuesta del ÚLTIMO pedido
// (una respuesta vieja que llega tarde no pisa el mes que se está viendo).
let pedidoCumplimiento = 0;

// "2026-12" → desde "2026-12-01" hasta "2027-01-01" (sin incluir)
function rangoDelMes(anio, mes) {
  const dos = (n) => String(n).padStart(2, "0");
  const siguiente = mes === 11 ? [anio + 1, 0] : [anio, mes + 1];
  return [`${anio}-${dos(mes + 1)}-01`, `${siguiente[0]}-${dos(siguiente[1] + 1)}-01`];
}

// traer = true: vuelve a pedir OT y turnos al servidor (al entrar o
// cambiar de mes). Los filtros solo reordenan lo ya traído.
// alTraerBandeja: coordinador.js guarda la bandeja recién traída (la misma
// que usa Revisión), así no se pide dos veces.
export async function pintarCumplimiento(traer = true, alTraerBandeja = () => {}) {
  pintarSelectoresMes();
  document.querySelectorAll("#cumpl-filtros .filtro").forEach((b) => b.classList.toggle("activo", b.dataset.filtro === filtroCumplimiento));
  const lista = $("#cumpl-lista");
  if (traer || !turnosDelMes) {
    const miPedido = ++pedidoCumplimiento;
    try {
      const [nueva, turnosMes] = await Promise.all([
        cargarBandeja(usuarioActivo().id),
        turnosEntre(...rangoDelMes(mesVisible.anio, mesVisible.mes)),
      ]);
      if (miPedido !== pedidoCumplimiento) return; // ya se pidió otro mes
      bandeja = nueva;
      alTraerBandeja(nueva);
      turnosDelMes = turnosMes;
      mostrarError($("#cumpl-error"), null);
    } catch (error) {
      if (miPedido === pedidoCumplimiento) mostrarError($("#cumpl-error"), error);
      return;
    }
  }
  const turnos = turnosDelMes;

  const filas = bandeja.perfiles.map((p) => {
    const deEste = turnos.filter((t) => t.auxiliary_id === p.id);
    const suyos = deEste.map((t) => ({ id: t.id, cuadrado: t.result === "cuadrada" }));
    const ots = deEste.flatMap((t) =>
      (t.work_orders || []).filter((ot) => ot.state === "activo").map((ot) => ({ turnoId: t.id, estado: estadoApp(ot) })),
    );
    return { perfil: p, r: cumplimientoMes(suyos, ots) };
  });
  filasCumplimiento = filas;
  $("#cumpl-excel").disabled = !filas.length;
  $("#cumpl-reporte").disabled = !filas.length;
  document.querySelectorAll("#cumpl-vista [data-vista-cumpl]").forEach((b) => {
    const activo = b.dataset.vistaCumpl === vistaCumplimiento;
    b.classList.toggle("activo", activo);
    b.setAttribute("aria-pressed", String(activo));
  });
  const grafica = $("#cumpl-grafica");
  grafica.hidden = vistaCumplimiento !== "grafica";
  lista.hidden = vistaCumplimiento !== "lista";
  grafica.replaceChildren();
  const grupo = (f) => (f.r.sinRegistros ? "sin-registros" : f.r.cumple ? "cumple" : "no-cumple");
  const conDatos = filas.filter((f) => !f.r.sinRegistros);
  $("#cumpl-resumen").textContent = bandeja.perfiles.length
    ? `${textoMes()}: ${conDatos.filter((f) => f.r.cumple).length} de ${conDatos.length} auxiliares con registros cumplen la meta del ${META_EFICIENCIA} %.` +
      (filas.length > conDatos.length ? ` ${filas.length - conDatos.length} sin registros.` : "")
    : "";

  // Los que no cumplen primero (del más bajo al más alto); sin registros al final
  const orden = { "no-cumple": 0, cumple: 1, "sin-registros": 2 };
  const busqueda = textoBuscable($("#cumpl-buscar").value.trim());
  const visibles = filas
    .filter((f) => filtroCumplimiento === "todos" || grupo(f) === filtroCumplimiento)
    .filter((f) => !busqueda || textoBuscable(`${f.perfil.full_name} ${f.perfil.username}`).includes(busqueda))
    .sort((a, b) => orden[grupo(a)] - orden[grupo(b)] || a.r.porcentaje - b.r.porcentaje);

  lista.innerHTML = "";
  const vacio = !bandeja.perfiles.length
    ? "Todavía no tienes auxiliares asignados."
    : !visibles.length
      ? busqueda ? "Nadie coincide con la búsqueda." : "Nadie en este grupo."
      : "";
  if (vacio) {
    lista.appendChild(crear("li", "historial-vacio", vacio));
    grafica.appendChild(crear("p", "historial-vacio", vacio));
    return;
  }
  // La gráfica sigue el mismo buscador y filtro que la lista
  grafica.appendChild(graficaCumplimiento(visibles, { meta: META_EFICIENCIA, interactivo: true }));
  for (const { perfil, r } of visibles) {
    const li = document.createElement("li");
    const boton = crear("button", `cumpl-item cumpl-${grupo({ r })}`);
    boton.type = "button";
    boton.dataset.auxiliar = perfil.id;
    const arriba = crear("div", "fila-separada");
    const etiqueta = r.sinRegistros
      ? crear("span", "etiqueta", "Sin registros")
      : crear("span", `etiqueta ${r.cumple ? "etiqueta-verde" : "etiqueta-roja"}`, r.cumple ? "Cumple" : "No cumple");
    arriba.append(crear("strong", "", perfil.full_name), etiqueta);
    boton.appendChild(arriba);
    if (!r.sinRegistros) {
      const medio = crear("div", "fila-separada");
      medio.append(
        crear("small", "", `${r.total} turnos · ${r.cuadrados} cuadrados · ${r.cubiertos} con OT validada · ${r.enContra} en contra`),
        crear("strong", `cumpl-porcentaje ${r.cumple ? "verde" : "rojo"}`, formatoPorcentaje(r.porcentaje)),
      );
      boton.appendChild(medio);
      if (r.enEspera) {
        const texto = !r.cumple && r.cumpliriaConPendientes
          ? `${r.enEspera} descuadre(s) esperan tu respuesta: si sus OT se validan, llegaría a la meta.`
          : `${r.enEspera} descuadre(s) esperan tu respuesta.`;
        boton.appendChild(crear("p", "cumpl-espera", texto));
      }
    }
    li.appendChild(boton);
    lista.appendChild(li);
  }
}

$("#cumpl-buscar").addEventListener("input", () => pintarCumplimiento(false));

$("#cumpl-filtros").addEventListener("click", (evento) => {
  const boton = evento.target.closest(".filtro");
  if (!boton) return;
  filtroCumplimiento = boton.dataset.filtro;
  pintarCumplimiento(false);
});

$("#cumpl-vista").addEventListener("click", (evento) => {
  const boton = evento.target.closest("[data-vista-cumpl]");
  if (!boton) return;
  vistaCumplimiento = boton.dataset.vistaCumpl;
  pintarCumplimiento(false);
});

// Reporte para imprimir o guardar en PDF: siempre con TODOS sus
// auxiliares (sin el buscador ni el filtro) del mes que se está viendo
$("#cumpl-reporte").addEventListener("click", () => {
  if (!filasCumplimiento.length) return;
  imprimirReporte({
    filas: filasCumplimiento,
    nombreMes: `${mesesCompletos[mesVisible.mes]} ${mesVisible.anio}`,
    coordinador: usuarioActivo()?.nombre || "",
    meta: META_EFICIENCIA,
  });
});

// Excel del mes que se está viendo (lo ya traído del servidor)
$("#cumpl-excel").addEventListener("click", async (evento) => {
  if (!bandeja || !filasCumplimiento.length) return;
  const boton = evento.currentTarget;
  const { anio, mes } = mesVisible;
  const misAuxiliares = new Set(bandeja.perfiles.map((p) => p.id));
  boton.disabled = true;
  try {
    const ots = await otsEntre(...rangoDelMes(anio, mes));
    exportarCumplimiento({
      filas: filasCumplimiento,
      ots: ots.filter((ot) => misAuxiliares.has(ot.auxiliary_id)),
      estadoDe: estadoApp,
      anio,
      mes,
      nombreMes: `${mesesCompletos[mes]} ${anio}`,
      coordinador: usuarioActivo()?.nombre || "",
    });
    mostrarError($("#cumpl-error"), null);
  } catch (error) {
    mostrarError($("#cumpl-error"), error);
  } finally {
    boton.disabled = false;
  }
});

// Tocar un auxiliar (en la lista o en la gráfica) → su bandeja de OT (todas).
// Es el mismo aviso que usa "Ver sus OT" de Auxiliares (coordinador.js lo atiende).
const abrirOTDe = (evento) => {
  const boton = evento.target.closest("[data-auxiliar]");
  if (!boton) return;
  document.dispatchEvent(new CustomEvent("ver-ot-de", { detail: boton.dataset.auxiliar }));
};
$("#cumpl-lista").addEventListener("click", abrirOTDe);
$("#cumpl-grafica").addEventListener("click", abrirOTDe);
