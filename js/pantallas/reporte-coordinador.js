/* =========================================================
   REPORTE DEL MES PARA IMPRIMIR O GUARDAR EN PDF (coordinador)
   =========================================================
   Lo usa el tablero de cumplimiento (pantallas/coordinador.js, botón
   "Reporte PDF"). Arma una hoja en #reporte-imprimir (index.html) con:
     1. Encabezado: mes, coordinador y cuándo se generó.
     2. Números del mes (solo conteos, sin fórmulas nuevas).
     3. La misma gráfica del tablero (grafica-cumplimiento.js).
     4. La tabla con el detalle de cada auxiliar.
   Luego abre la ventana de imprimir del celular o la computadora,
   donde se elige "Guardar como PDF". En pantalla esa hoja nunca se ve
   (css/styles.css → @media print).

   Todo lo que escribió una persona (nombres) va con textContent.
   ========================================================= */
import { graficaCumplimiento, ordenarParaGrafica } from "./grafica-cumplimiento.js";
import { formatoPorcentaje } from "../servicios/turnos.js";

function crear(etiqueta, clase, texto) {
  const elemento = document.createElement(etiqueta);
  if (clase) elemento.className = clase;
  if (texto !== undefined) elemento.textContent = texto;
  return elemento;
}

// Arma la hoja (sin imprimir). Separado para poder probarlo.
export function armarReporte({ filas, nombreMes, coordinador, meta, ahora = new Date() }) {
  const hoja = document.querySelector("#reporte-imprimir");
  hoja.replaceChildren();

  const conDatos = filas.filter((f) => !f.r.sinRegistros);
  const cumplen = conDatos.filter((f) => f.r.cumple).length;
  const turnos = conDatos.reduce((s, f) => s + f.r.total, 0);
  const enEspera = conDatos.reduce((s, f) => s + f.r.enEspera, 0);

  const cabecera = crear("header", "reporte-cabecera");
  cabecera.append(
    crear("p", "reporte-marca", "Control de Cuadres · Área de Recaudo"),
    crear("h1", "", `Reporte de cumplimiento · ${nombreMes}`),
    crear("p", "reporte-datos", `Coordinador: ${coordinador || "—"} · Generado el ${ahora.toLocaleString("es-EC", { dateStyle: "long", timeStyle: "short" })}`),
  );

  const numeros = crear("div", "reporte-numeros");
  const numero = (valor, texto) => {
    const caja = crear("div", "reporte-numero");
    caja.append(crear("strong", "", String(valor)), crear("span", "", texto));
    return caja;
  };
  numeros.append(
    numero(`${cumplen} de ${conDatos.length}`, `cumplen la meta del ${meta} %`),
    numero(filas.length - conDatos.length, "sin registros"),
    numero(turnos, "turnos registrados"),
    numero(enEspera, "descuadres esperan respuesta"),
  );

  const seccionGrafica = crear("section", "reporte-seccion");
  seccionGrafica.append(crear("h2", "", "Cumplimiento por auxiliar"), graficaCumplimiento(filas, { meta }));

  const seccionTabla = crear("section", "reporte-seccion");
  const tabla = crear("table", "reporte-tabla");
  const encabezado = crear("tr");
  ["Auxiliar", "Turnos", "Cuadrados", "OT validadas", "Esperan", "En contra", "Cumplimiento", "Estado"].forEach((t) =>
    encabezado.appendChild(crear("th", "", t)),
  );
  const thead = crear("thead");
  thead.appendChild(encabezado);
  const tbody = crear("tbody");
  for (const { perfil, r } of ordenarParaGrafica(filas)) {
    const tr = crear("tr");
    const nombre = crear("td");
    nombre.append(crear("strong", "", perfil.full_name), crear("small", "", ` @${perfil.username}`));
    tr.appendChild(nombre);
    const valores = r.sinRegistros
      ? ["0", "—", "—", "—", "—", "—", "Sin registros"]
      : [r.total, r.cuadrados, r.cubiertos, r.enEspera, r.enContra, formatoPorcentaje(r.porcentaje), r.cumple ? "✓ Cumple" : "✕ No cumple"];
    valores.forEach((v) => tr.appendChild(crear("td", "", String(v))));
    tbody.appendChild(tr);
  }
  tabla.append(thead, tbody);
  seccionTabla.append(crear("h2", "", "Detalle"), tabla);

  const nota = crear(
    "p",
    "reporte-nota",
    `Cumplimiento = (turnos cuadrados + descuadres con su OT validada) ÷ total de turnos del mes. ` +
      `Meta: ${meta} %. Un descuadre con OT pendiente cuenta en contra hasta que se valide. Los sobrantes también son descuadres.`,
  );

  hoja.append(cabecera, numeros, seccionGrafica, seccionTabla, nota);
  return hoja;
}

// Arma la hoja y abre "Imprimir" (de ahí: Guardar como PDF)
export function imprimirReporte(datos) {
  const hoja = armarReporte(datos);
  const titulo = document.title;
  document.title = `Reporte cumplimiento ${datos.nombreMes}`; // nombre sugerido del PDF
  const limpiar = () => {
    document.title = titulo;
    hoja.replaceChildren();
  };
  window.addEventListener("afterprint", limpiar, { once: true });
  window.print();
}
