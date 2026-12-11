/* =========================================================
   GRÁFICA DE CUMPLIMIENTO POR AUXILIAR (coordinador)
   =========================================================
   Barras horizontales, una por auxiliar, hechas solo con HTML y CSS
   (igual que el gráfico "Por estación" del Inicio del auxiliar).
   Horizontales porque los nombres son largos y en el celular se leen
   mejor encima de la barra que de lado.

   Cada barra va de 0 % a 100 % del mes:
     - parte verde  = a favor (cuadrados + descuadres con OT validada)
     - parte ámbar  = descuadres con OT esperando respuesta del coordinador
     - lo que queda = en contra
   Una línea vertical marca la meta (80 %).

   Recibe las filas que ya calcula pantallas/coordinador.js:
     [{ perfil: { id, full_name, username }, r: cumplimientoMes(...) }]
   La usan el tablero (interactivo: tocar una barra abre sus OT) y el
   reporte para imprimir (pantallas/reporte-coordinador.js).
   ========================================================= */
import { formatoPorcentaje } from "../servicios/turnos.js";

function crear(etiqueta, clase, texto) {
  const elemento = document.createElement(etiqueta);
  if (clase) elemento.className = clase;
  if (texto !== undefined) elemento.textContent = texto;
  return elemento;
}

// De mayor a menor porcentaje; los que no tienen registros, al final
export function ordenarParaGrafica(filas) {
  return [...filas].sort(
    (a, b) =>
      Number(a.r.sinRegistros) - Number(b.r.sinRegistros) ||
      b.r.porcentaje - a.r.porcentaje ||
      a.perfil.full_name.localeCompare(b.perfil.full_name, "es"),
  );
}

// Texto completo de una barra (lector de pantalla y globito al pasar el dedo)
export function describirFila({ perfil, r }, meta) {
  if (r.sinRegistros) return `${perfil.full_name}: sin registros este mes`;
  const partes = [
    `${perfil.full_name}: ${formatoPorcentaje(r.porcentaje)} (${r.cumple ? "cumple" : "no cumple"} la meta del ${meta} %)`,
    `${r.total} turnos`,
    `${r.cuadrados} cuadrados`,
    `${r.cubiertos} con OT validada`,
  ];
  if (r.enEspera) partes.push(`${r.enEspera} esperan respuesta`);
  partes.push(`${r.enContra} en contra`);
  return partes.join(" · ");
}

// Devuelve un <div class="grafica-cumpl"> listo para insertar.
//   interactivo: true → cada fila es un botón con data-auxiliar
export function graficaCumplimiento(filas, { meta, interactivo = false } = {}) {
  const caja = crear("div", "grafica-cumpl");
  caja.style.setProperty("--meta", `${meta}%`);

  const leyenda = crear("p", "leyenda grafica-leyenda");
  const punto = (clase, texto) => {
    const span = crear("span");
    span.append(crear("i", `punto ${clase}`), texto);
    return span;
  };
  const lineaMeta = crear("span");
  lineaMeta.append(crear("i", "grafica-leyenda-meta"), `Meta ${meta} %`);
  leyenda.append(punto("punto-favor", "A favor"), punto("punto-espera", "Esperan tu respuesta"), lineaMeta);
  caja.appendChild(leyenda);

  const lista = crear("ul", "grafica-filas");
  lista.setAttribute("role", "list");
  for (const fila of ordenarParaGrafica(filas)) {
    const { perfil, r } = fila;
    const li = crear("li");
    const cuerpo = crear(interactivo ? "button" : "div", "grafica-fila");
    if (interactivo) {
      cuerpo.type = "button";
      cuerpo.dataset.auxiliar = perfil.id;
    }
    const texto = describirFila(fila, meta);
    cuerpo.title = texto;
    cuerpo.setAttribute("aria-label", interactivo ? `${texto}. Toca para ver sus OT.` : texto);

    const arriba = crear("div", "grafica-fila-texto");
    const valor = crear("strong", "grafica-valor", r.sinRegistros ? "Sin registros" : formatoPorcentaje(r.porcentaje));
    if (!r.sinRegistros) {
      // Con símbolo además del color: ✓ cumple, ✕ no cumple
      valor.prepend(crear("span", `grafica-estado ${r.cumple ? "cumple" : "no-cumple"}`, r.cumple ? "✓ " : "✕ "));
    }
    arriba.append(crear("span", "grafica-nombre", perfil.full_name), valor);

    const pista = crear("div", "grafica-pista");
    if (!r.sinRegistros && r.total > 0) {
      const favor = ((r.cuadrados + r.cubiertos) / r.total) * 100;
      const espera = (r.enEspera / r.total) * 100;
      if (favor > 0) {
        const barra = crear("span", "grafica-favor");
        barra.style.width = `${favor}%`;
        pista.appendChild(barra);
      }
      if (espera > 0) {
        const barra = crear("span", "grafica-espera");
        barra.style.width = `${espera}%`;
        pista.appendChild(barra);
      }
    }
    pista.appendChild(crear("span", "grafica-meta"));

    cuerpo.append(arriba, pista);
    li.appendChild(cuerpo);
    lista.appendChild(li);
  }
  caja.appendChild(lista);
  return caja;
}
