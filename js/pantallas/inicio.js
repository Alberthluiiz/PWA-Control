/* =========================================================
   VISTA: INICIO
   Eficiencia del mes con la meta, descuadres permitidos, OT
   pendientes, descuentos del mes y gráfico por estación.
   =========================================================
   Patrón de TODAS las vistas: primero se piden los datos (await) y
   DESPUÉS se escribe en el HTML de una sola vez. Así, si la vista se
   dibuja dos veces seguidas, no quedan registros repetidos.
   ========================================================= */
import { registrarVista } from "./navegacion.js";
import { mesVisible, pintarSelectoresMes, textoMes } from "./estado.js";
import { turnosDelMes, misTurnos, ordenarRecientes, resumenMes, formatoPorcentaje, ESTACIONES } from "../servicios/turnos.js";
import { misOT, ordenarOT } from "../servicios/ot.js";
import { calcularMes } from "../servicios/descuentos.js";
import { formatoDinero, nombreDiferencia } from "../utilidades/dinero.js";
import { fechaCorta, mesesCompletos, etiquetaDia } from "../utilidades/fechas.js";
import { META_EFICIENCIA } from "../config.js";
import { EN_LINEA } from "../datos/modo.js";
import { resumenConOT } from "../servicios/cumplimiento.js";
import { $, crear } from "../utilidades/dom.js";

const CIRCUNFERENCIA = 264; // 2·π·42, el mismo número que está en el CSS

// Rayita de la meta sobre el anillo. El SVG está girado -90° (empieza
// arriba), así que el ángulo de la meta es simplemente meta × 360°.
//   Seno y coseno dan la posición en el círculo (radio 36 → 48).
function pintarMeta() {
  const angulo = (META_EFICIENCIA / 100) * 2 * Math.PI;
  const punto = (radio) => [50 + radio * Math.cos(angulo), 50 + radio * Math.sin(angulo)];
  const [x1, y1] = punto(35);
  const [x2, y2] = punto(49);
  const linea = $("#anillo-meta");
  linea.setAttribute("x1", x1);
  linea.setAttribute("y1", y1);
  linea.setAttribute("x2", x2);
  linea.setAttribute("y2", y2);
}
pintarMeta();

function pintarEficiencia(r) {
  $("#porcentaje").textContent = formatoPorcentaje(r.porcentaje);
  $("#total-turnos").textContent = r.total;
  $("#total-cuadrados").textContent = r.cuadrados;
  $("#total-descuadres").textContent = r.descuadres;

  // Rellenar el anillo: lo que se OCULTA es la parte que falta para el 100 %
  const anillo = $(".anillo-progreso");
  anillo.style.strokeDashoffset = CIRCUNFERENCIA * (1 - r.porcentaje / 100);
  anillo.style.opacity = r.porcentaje === 0 ? 0 : 1;
  anillo.classList.toggle("bajo-meta", r.total > 0 && !r.cumpleMeta);

  // Etiqueta de la meta y mensaje
  const etiqueta = $("#meta-etiqueta");
  etiqueta.hidden = r.total === 0;
  etiqueta.textContent = r.cumpleMeta ? `Sobre la meta del ${META_EFICIENCIA}\u00a0%` : `Bajo la meta del ${META_EFICIENCIA}\u00a0%`;
  etiqueta.className = `etiqueta ${r.cumpleMeta ? "etiqueta-verde" : "etiqueta-roja"}`;

  let mensaje = "Hay que mejorar";
  if (r.total === 0) mensaje = "Sin registros";
  else if (r.porcentaje >= 90) mensaje = "Excelente";
  else if (r.porcentaje >= META_EFICIENCIA) mensaje = "Buen ritmo";
  $("#mensaje").textContent = mensaje;

  // Rótulos: en línea "Cuadrados" incluye los descuadres con OT validada
  // (fórmula de servicios/cumplimiento.js), así que se llaman "A favor".
  $("#rotulo-cuadrados").textContent = EN_LINEA ? "A favor" : "Cuadrados";
  $("#rotulo-descuadres").textContent = EN_LINEA ? "En contra" : "Descuadres";
  $("#eficiencia-explica").textContent = EN_LINEA
    ? "A favor sobre el total del mes. La rayita es la meta."
    : "Cuadrados sobre el total del mes. La rayita es la meta.";

  // Descuadres permitidos: una barra que se llena. Verde mientras sobra,
  // ámbar al gastar 3/4 o más, roja si se pasó. Mismos números de siempre.
  $("#permitidos-rotulo").textContent = EN_LINEA ? "En contra" : "Descuadres";
  $("#permitidos-texto").textContent = r.descuadres;
  $("#permitidos-de").textContent = `de ${r.permitidos} permitido${r.permitidos === 1 ? "" : "s"}`;
  const usado = r.permitidos === 0 ? (r.descuadres > 0 ? 1 : 0) : Math.min(1, r.descuadres / r.permitidos);
  const pasado = r.descuadres > r.permitidos;
  const medidor = $("#permitidos-barra");
  medidor.className = `medidor ${pasado ? "medidor-rojo" : usado >= 0.75 ? "medidor-ambar" : "medidor-verde"}`;
  medidor.firstElementChild.style.width = `${usado * 100}%`;
  $("#permitidos-ayuda").textContent =
    r.total === 0
      ? "Registra tus turnos para ver cuántos descuadres te quedan."
      : pasado
        ? `Te pasaste por ${r.descuadres - r.permitidos}: con ${r.total} turnos caben ${r.permitidos} descuadres para estar en el ${META_EFICIENCIA} %.`
        : `Te ${r.restantes === 1 ? "queda" : "quedan"} ${r.restantes} antes de bajar del ${META_EFICIENCIA} % (con ${r.total} turnos).`;

  // Modo en línea: lo que cuenta a favor y lo que espera respuesta, aparte
  const notas = $("#permitidos-notas");
  notas.innerHTML = "";
  if (r.total > 0 && r.cubiertos) notas.appendChild(crear("li", "nota-verde", `${r.cubiertos} descuadre(s) con OT validada cuentan a favor`));
  if (r.total > 0 && r.enEspera) notas.appendChild(crear("li", "nota-ambar", `${r.enEspera} descuadre(s) esperan la respuesta de tu coordinador: si valida la OT, suben tu porcentaje`));
  notas.hidden = notas.children.length === 0;
}

function pintarOT(pendientes) {
  $("#inicio-ot").hidden = pendientes.length === 0;
  const suma = pendientes.reduce((s, ot) => s + ot.montoCentavos, 0);
  $("#inicio-ot-cuantas").textContent = `${pendientes.length} · ${formatoDinero(suma)}`;
  $("#inicio-ot-ver").textContent = pendientes.length > 3 ? `Ver las ${pendientes.length} pendientes →` : "Ver todas las OT →";
  const lista = $("#inicio-ot-lista");
  lista.innerHTML = "";
  pendientes.slice(0, 3).forEach((ot) => {
    const li = document.createElement("li");
    const enlace = document.createElement("a");
    enlace.href = `#ot/${encodeURIComponent(ot.id)}`;
    enlace.className = "item-simple";
    const textos = document.createElement("span");
    const numero = document.createElement("strong");
    numero.textContent = ot.numero;
    const detalle = document.createElement("small");
    detalle.textContent = `${fechaCorta(ot.fecha)} · ${ot.estacion || "Sin turno"} · ${ot.motivo}`;
    textos.append(numero, detalle);
    const monto = document.createElement("strong");
    monto.className = "amarillo";
    monto.textContent = formatoDinero(ot.montoCentavos);
    enlace.append(textos, monto);
    li.appendChild(enlace);
    lista.appendChild(li);
  });
}

/* ---------- 1.9.2: "Necesita atención" ----------
   Solo lo que el auxiliar puede resolver o debe saber, del mes que mira:
     - descuadres sin monto (no se pueden calcular): completar en Turnos
     - OT no válidas: se descuentan (el motivo está en la OT)
   Las OT pendientes ya tienen su propia tarjeta. Sin nada: "Todo en orden". */
function pintarAtencion(otDelMes, descuentos, hayTurnos) {
  const items = [];
  const noValidas = otDelMes.filter((ot) => ot.estado === "no-valida");
  if (descuentos.sinMonto) {
    items.push({
      clase: "ambar",
      titulo: `${descuentos.sinMonto} descuadre${descuentos.sinMonto === 1 ? "" : "s"} sin monto`,
      texto: "Escribe el monto para que se pueda calcular.",
      ir: "#descuentos",
    });
  }
  if (noValidas.length) {
    const suma = noValidas.reduce((s, ot) => s + ot.montoCentavos, 0);
    items.push({
      clase: "rojo",
      titulo: `${noValidas.length} OT no válida${noValidas.length === 1 ? "" : "s"} · ${formatoDinero(suma)}`,
      texto: "Tu coordinador no las validó: mira el motivo.",
      ir: "#ot",
    });
  }
  const lista = $("#atencion-lista");
  lista.innerHTML = "";
  for (const item of items) {
    const li = crear("li");
    const enlace = crear("a", `atencion-item atencion-${item.clase}`);
    enlace.href = item.ir;
    const textos = crear("span", "atencion-textos");
    textos.append(crear("strong", "", item.titulo), crear("small", "", item.texto));
    enlace.append(crear("span", "atencion-punto"), textos, crear("span", "atencion-flecha", "›"));
    li.appendChild(enlace);
    lista.appendChild(li);
  }
  lista.hidden = items.length === 0;
  $("#atencion-ok").hidden = items.length > 0;
  // Mes sin turnos: no hay nada que decir todavía
  $("#inicio-atencion").hidden = !hayTurnos && items.length === 0;
}

/* ---------- 1.9.2: "Últimos movimientos" (los 4 turnos más recientes) ---------- */
function pintarMovimientos(turnos) {
  const recientes = ordenarRecientes(turnos).slice(0, 4);
  $("#inicio-movimientos").hidden = recientes.length === 0;
  const lista = $("#movimientos-lista");
  lista.innerHTML = "";
  for (const t of recientes) {
    const cuadrada = t.resultado === "cuadrada";
    const li = crear("li", `movimiento ${cuadrada ? "movimiento-ok" : "movimiento-dif"}`);
    const icono = crear("span", "movimiento-icono", cuadrada ? "✓" : "!");
    icono.setAttribute("aria-hidden", "true");
    const textos = crear("span", "movimiento-textos");
    textos.append(
      crear("strong", "", t.estacion || "Sin estación"),
      crear("small", "", `${etiquetaDia(t.fecha)} · ${t.turno === "reserva" ? "Reserva" : "Fijo"}${cuadrada ? "" : ` · ${nombreDiferencia(t.tipoDiferencia)}`}`),
    );
    const monto = crear(
      "span",
      "movimiento-monto",
      cuadrada ? "Cuadrada" : t.montoCentavos ? `${t.tipoDiferencia === "sobrante" ? "+" : "−"}${formatoDinero(t.montoCentavos)}` : "Sin monto",
    );
    li.append(icono, textos, monto);
    lista.appendChild(li);
  }
}

function pintarDescuentos(d) {
  $("#inicio-desc-titulo").textContent = `Descuentos de ${mesesCompletos[mesVisible.mes].toLowerCase()}`;
  $("#inicio-desc-saldo").textContent = formatoDinero(d.saldo);
  $("#inicio-desc-revision").textContent = formatoDinero(d.enRevision);
  $("#inicio-desc-justificado").textContent = formatoDinero(d.justificado);
}

// Gráfico de columnas por estación, hecho solo con HTML y CSS
function mostrarPorEstacion(turnos) {
  const lista = $("#lista-estaciones");
  const aviso = $("#aviso-deslizar");
  $("#estaciones-mes").textContent = textoMes();
  lista.innerHTML = "";
  aviso.hidden = true;

  // Contar por estación: { "Quitumbe": { total: 3, descuadres: 1 }, ... }
  const resumen = {};
  turnos.forEach((turno) => {
    resumen[turno.estacion] ??= { total: 0, descuadres: 0 }; // ??= crea si no existe
    resumen[turno.estacion].total++;
    if (turno.resultado !== "cuadrada") resumen[turno.estacion].descuadres++;
  });

  // Primero (a la izquierda) la estación con más turnos
  const columnas = Object.entries(resumen).sort((a, b) => b[1].total - a[1].total || a[0].localeCompare(b[0]));
  if (columnas.length === 0) {
    const vacio = document.createElement("li");
    vacio.className = "historial-vacio";
    vacio.textContent = "No hay turnos registrados en este mes.";
    lista.appendChild(vacio);
    return;
  }

  const maximo = columnas[0][1].total; // la más alta ocupa el 100 %
  columnas.forEach(([estacion, datos]) => {
    const cuadrados = datos.total - datos.descuadres;
    const li = document.createElement("li");
    li.className = "columna";
    li.innerHTML = `
      <div class="columna-area">
        <span class="columna-total">${datos.total}</span>
        <div class="columna-barra">
          <span class="parte-naranja"></span>
          <span class="parte-verde"></span>
        </div>
      </div>
      <span class="columna-nombre"></span>
      <span class="columna-descuadres">${datos.descuadres > 0 ? datos.descuadres : ""}</span>`;
    // El nombre lo escribió alguien: va con textContent
    li.querySelector(".columna-nombre").textContent = ESTACIONES[estacion] || estacion.slice(0, 2).toUpperCase();
    li.title = estacion;
    li.querySelector(".columna-barra").style.height = `calc((100% - 1.5rem) * ${datos.total / maximo})`;
    li.querySelector(".parte-verde").style.height = `${(cuadrados / datos.total) * 100}%`;
    li.querySelector(".parte-naranja").style.height = `${(datos.descuadres / datos.total) * 100}%`;
    li.setAttribute("aria-label", `${estacion}: ${datos.total} turnos, ${cuadrados} cuadrados, ${datos.descuadres} con descuadre`);
    lista.appendChild(li);
  });
  aviso.hidden = lista.scrollWidth <= lista.clientWidth;
}

async function mostrar() {
  // a) Pedir todos los datos
  const turnos = await turnosDelMes(mesVisible.anio, mesVisible.mes);
  const todasOT = await misOT();
  const pendientes = ordenarOT(todasOT.filter((ot) => ot.estado === "pendiente"));
  const descuentos = await calcularMes(mesVisible.anio, mesVisible.mes);

  // b) Pintar
  pintarSelectoresMes();
  // Modo en línea: misma fórmula que el tablero del coordinador
  pintarEficiencia(EN_LINEA ? resumenConOT(turnos, todasOT) : resumenMes(turnos));
  pintarOT(pendientes);
  pintarAtencion(todasOT.filter((ot) => ot.fecha?.startsWith(`${mesVisible.anio}-${String(mesVisible.mes + 1).padStart(2, "0")}`)), descuentos, turnos.length > 0);
  pintarMovimientos(await misTurnos());
  pintarDescuentos(descuentos);
  mostrarPorEstacion(turnos);
}

// "Por estación" está plegado: al abrirlo se revisa si hace falta deslizar
$("#inicio-estaciones").addEventListener("toggle", () => {
  const lista = $("#lista-estaciones");
  $("#aviso-deslizar").hidden = lista.scrollWidth <= lista.clientWidth;
});

registrarVista("inicio", "Control de Cuadres", mostrar);
