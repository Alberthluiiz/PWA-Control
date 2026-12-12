/* =========================================================
   PANEL DEL COORDINADOR: revisar las OT de sus auxiliares
   =========================================================
   Solo en el modo en línea, con una cuenta de coordinador. Lo carga
   pantallas/sesion.js.
     #coord        → bandeja: OT por revisar, filtro por auxiliar y estado
     #coord/<id>   → una OT: datos, turno ligado, historial y revisión

     #coord/cumplimiento → cumplimiento del mes por auxiliar (meta 80 %)
     #coord/mejorar      → quienes están bajo la meta + mensaje (mejorar.js)
     #coord/auxiliares   → mis auxiliares: lista, agregar, contraseña, quitar
                           (pantallas/auxiliares.js)
   ========================================================= */
import { registrarVista, ir, refrescar } from "./navegacion.js";
import { cargarBandeja, leerOT, historialDeOT, revisarOT, turnosEntre, otsEntre, turnoDeOT, LIMITE_REVISADAS, ESTADO_OT } from "../datos/supabase/coordinador.js";
import { cumplimientoMes } from "../servicios/cumplimiento.js";
import { mesVisible, pintarSelectoresMes, textoMes } from "./estado.js";
import { META_EFICIENCIA } from "../config.js";
import { ESTADOS_OT, TIPOS_OT } from "../servicios/ot.js";
import { usuarioActivo } from "../servicios/usuarios.js";
import { aCentavos, centavosATexto, formatoDinero, nombreDiferencia } from "../utilidades/dinero.js";
import { formatearFecha, diasDesde, mesesCompletos } from "../utilidades/fechas.js";
import { exportarCumplimiento } from "./excel-coordinador.js";
import { formatoPorcentaje } from "../servicios/turnos.js";
import { confirmar } from "../utilidades/dialogos.js";
import { mostrarMensaje } from "../utilidades/mensaje-breve.js";
import { pintarAuxiliares, textoBuscable } from "./auxiliares.js";
import { graficaCumplimiento } from "./grafica-cumplimiento.js";
import { imprimirReporte } from "./reporte-coordinador.js";
import { pintarMejorar } from "./mejorar.js";
import { $, crear } from "../utilidades/dom.js";

const form = $("#form-revision");

const claseMonto = { pendiente: "amarillo", valida: "verde", "no-valida": "rojo" };
const fechaHora = (iso) => new Date(iso).toLocaleString("es-EC", { dateStyle: "short", timeStyle: "short" });

// Lo último que se trajo del servidor (se vuelve a traer al entrar a la bandeja)
let bandeja = null;
let filtro = "pendiente";
let rapido = ""; // 1.9.3: filtro rápido dentro del estado ("" = todas)
let auxiliarElegido = "";
let otAbierta = null; // la fila de Supabase que se está revisando

// 1.8.4: la bandeja muestra de 20 en 20 ("Ver más") y se puede agrupar
// por auxiliar. En computadora (≥ 900 px) la lista queda a la izquierda
// y la OT elegida a la derecha (coord-doble).
const POR_PAGINA = 20;
let limiteBandeja = POR_PAGINA;
const CLAVE_AGRUPAR = "pwa-control-coord-agrupar";
let agrupar = localStorage.getItem(CLAVE_AGRUPAR) === "1";
let otEnPantalla = ""; // id de la OT abierta (para marcarla en la lista)
const pantallaGrande = window.matchMedia("(min-width: 56.25rem)");

const nombreAuxiliar = (id) => bandeja?.perfiles.find((p) => p.id === id)?.full_name || "Auxiliar";
const nombreEstacion = (codigo) => bandeja?.estaciones.find((e) => e.code === codigo)?.name || codigo;
const estadoApp = (ot) => ESTADO_OT[ot.status] || "pendiente";

function mostrarError(caja, error) {
  caja.textContent = error
    ? error.tipo === "sin-conexion"
      ? "Sin conexión. Para revisar OT necesitas internet."
      : error.message
    : "";
  caja.hidden = !error;
}

/* =================== 1. BANDEJA =================== */
async function traerBandeja() {
  try {
    bandeja = await cargarBandeja(usuarioActivo().id);
    mostrarError($("#coord-error"), null);
  } catch (error) {
    mostrarError($("#coord-error"), error);
  }
}

function pintarSelectorAuxiliares() {
  const selector = $("#coord-auxiliar");
  selector.length = 1; // deja "Todos mis auxiliares"
  for (const p of bandeja?.perfiles || []) {
    const pendientes = bandeja.ots.filter((ot) => ot.auxiliary_id === p.id && ot.status === "pendiente").length;
    selector.appendChild(new Option(`${p.full_name}${pendientes ? ` (${pendientes})` : ""}`, p.id));
  }
  selector.value = auxiliarElegido;
}

// Las pestañas de estado: cuántas OT y cuánto suman (del auxiliar elegido)
function pintarResumen(ots) {
  document.querySelectorAll("#coord-filtros [data-filtro]").forEach((boton) => {
    const deEste = ots.filter((ot) => estadoApp(ot) === boton.dataset.filtro);
    boton.querySelector("strong").textContent = deEste.length;
    boton.querySelector("small").textContent = formatoDinero(deEste.reduce((s, ot) => s + ot.amount_cents, 0));
  });
}

const iniciales = (nombre) => {
  const partes = String(nombre).trim().split(/\s+/);
  return ((partes[0]?.[0] || "") + (partes[1]?.[0] || "")).toUpperCase();
};

// Días esperando → color del aviso (más de una semana = urgente)
const claseEspera = (dias) => (dias > 7 ? "chip-urgente" : dias > 3 ? "chip-atento" : "");

// Una OT en la bandeja: quién, cuánto, qué pasó y cuánto lleva esperando
function itemOT(ot) {
  const estado = estadoApp(ot);
  const li = document.createElement("li");
  const enlace = crear("a", `item-ot item-ot-${ESTADOS_OT[estado].clase}`);
  enlace.href = `#coord/${encodeURIComponent(ot.id)}`;
  if (ot.id === otEnPantalla) {
    enlace.classList.add("item-ot-abierta");
    enlace.setAttribute("aria-current", "true");
  }
  const turno = turnoDeOT(ot);

  const cabeza = crear("div", "ot-cabeza");
  cabeza.append(crear("span", "ot-auxiliar", nombreAuxiliar(ot.auxiliary_id)), crear("strong", `ot-monto ${claseMonto[estado]}`, formatoDinero(ot.amount_cents)));
  const sub = crear("small", "ot-sub", `${ot.number} · ${formatearFecha(ot.ot_date)} · ${turno ? nombreEstacion(turno.station_code) : "Sin turno"}`);
  const motivo = crear("p", "ot-motivo", ot.reason);

  const pie = crear("div", "ot-chips");
  pie.appendChild(crear("span", `ot-chip ${ot.difference_type === "sobrante" ? "chip-sobrante" : "chip-faltante"}`, nombreDiferencia(ot.difference_type)));
  pie.appendChild(crear("span", "ot-chip ot-or", `OR: ${ot.operator_name || "No registrado"}`));
  if (estado === "pendiente") {
    const dias = diasDesde(ot.ot_date);
    pie.appendChild(crear("span", `ot-chip ${claseEspera(dias)}`, dias === 0 ? "De hoy" : `Espera ${dias} d`));
  } else {
    pie.appendChild(crear("span", `etiqueta etiqueta-${ESTADOS_OT[estado].clase}`, ESTADOS_OT[estado].texto + (ot.corrected ? " · Corregida" : "")));
  }
  enlace.append(cabeza, sub, motivo, pie);
  li.appendChild(enlace);
  return li;
}

// Lo que se ve en la bandeja ahora (mismo orden que la lista)
function otsVisibles() {
  const delAuxiliar = (bandeja?.ots || []).filter((ot) => !auxiliarElegido || ot.auxiliary_id === auxiliarElegido);
  const busqueda = textoBuscable($("#coord-buscar").value.trim());
  const coincide = (ot) =>
    !busqueda || textoBuscable(`${nombreAuxiliar(ot.auxiliary_id)} ${ot.number} ${ot.reason} ${ot.operator_name || ""}`).includes(busqueda);
  const base = delAuxiliar.filter((ot) => (filtro === "todas" || estadoApp(ot) === filtro) && coincide(ot));
  // Si el filtro rápido ya no tiene OT (cambió el estado o la búsqueda), se quita
  if (rapido && !base.some(RAPIDOS[rapido]?.cumple || (() => false))) rapido = "";
  let visibles = rapido ? base.filter(RAPIDOS[rapido].cumple) : base;
  // Por revisar: las más antiguas primero (las que más esperan)
  if (filtro === "pendiente") visibles = [...visibles].reverse();
  return { delAuxiliar, base, visibles, busqueda };
}

// 1.9.3: filtros rápidos. "Esperan +7 días" es el mismo umbral del chip rojo
// de la lista (claseEspera). Solo se muestran los que tienen alguna OT.
const RAPIDOS = {
  urgentes: { texto: "Esperan +7 días", cumple: (ot) => estadoApp(ot) === "pendiente" && diasDesde(ot.ot_date) > 7 },
  faltante: { texto: "Faltantes", cumple: (ot) => ot.difference_type === "faltante" },
  otros: { texto: "Otros", cumple: (ot) => ot.difference_type === "otros" },
  sobrante: { texto: "Sobrantes", cumple: (ot) => ot.difference_type === "sobrante" },
};
function pintarRapidos(base) {
  const caja = $("#coord-rapidos");
  caja.innerHTML = "";
  const chip = (clave, texto, n) => {
    const b = crear("button", `chip-rapido${clave === "urgentes" ? " chip-rapido-urgente" : ""}`);
    b.type = "button";
    b.dataset.rapido = clave;
    b.setAttribute("aria-pressed", String(rapido === clave));
    b.append(crear("span", "", texto), crear("strong", "", String(n)));
    caja.appendChild(b);
  };
  chip("", "Sin filtro", base.length); // no "Todas": ese botón ya existe (todos los estados)
  for (const [clave, r] of Object.entries(RAPIDOS)) {
    const n = base.filter(r.cumple).length;
    if (n) chip(clave, r.texto, n);
  }
  caja.hidden = base.length === 0;
}
$("#coord-rapidos").addEventListener("click", (evento) => {
  const boton = evento.target.closest("[data-rapido]");
  if (!boton) return;
  rapido = boton.dataset.rapido;
  limiteBandeja = POR_PAGINA;
  pintarBandeja();
});

// Por revisar, en el orden de la bandeja (para "siguiente OT")
function pendientesEnOrden() {
  return (bandeja?.ots || [])
    .filter((ot) => ot.status === "pendiente" && (!auxiliarElegido || ot.auxiliary_id === auxiliarElegido))
    .reverse();
}

const TITULOS_LISTA = {
  pendiente: (n) => (n ? `${n} por revisar · las que más esperan primero` : ""),
  valida: (n) => `${n} validada${n === 1 ? "" : "s"} · las más recientes primero`,
  "no-valida": (n) => `${n} no validada${n === 1 ? "" : "s"} · las más recientes primero`,
  todas: (n) => `Todas: ${n} OT`,
};

function pintarBandeja() {
  pintarSelectorAuxiliares();
  const { delAuxiliar, base, visibles, busqueda } = otsVisibles();
  pintarResumen(delAuxiliar);
  pintarRapidos(base);
  document.querySelectorAll("#coord-bandeja .filtro").forEach((b) => {
    const activo = b.dataset.filtro === filtro;
    b.classList.toggle("activo", activo);
    b.setAttribute("aria-pressed", String(activo));
  });
  pintarContadorBarra();
  $("#coord-lista-titulo").textContent = bandeja?.perfiles.length ? TITULOS_LISTA[filtro](visibles.length) : "";
  const lista = $("#coord-lista");
  lista.innerHTML = "";
  if (!bandeja) return;
  if (!bandeja.perfiles.length) {
    lista.appendChild(crear("li", "historial-vacio", 'Todavía no tienes auxiliares. Agrégalos en "Auxiliares", abajo.'));
    return;
  }
  if (!visibles.length) {
    lista.appendChild(
      crear("li", "historial-vacio", busqueda ? "Ninguna OT coincide con la búsqueda." : filtro === "pendiente" ? "No hay OT por revisar. ¡Al día!" : "No hay OT en este grupo."),
    );
    return;
  }
  // Agrupada: cada auxiliar junto (en el orden en que aparece el primero
  // de sus OT, así para "Por revisar" va primero quien más espera)
  let enOrden = visibles;
  if (agrupar && !auxiliarElegido) {
    const grupos = new Map();
    for (const ot of visibles) {
      if (!grupos.has(ot.auxiliary_id)) grupos.set(ot.auxiliary_id, []);
      grupos.get(ot.auxiliary_id).push(ot);
    }
    enOrden = [...grupos.values()].flat();
  }
  let grupoActual = null;
  enOrden.slice(0, limiteBandeja).forEach((ot) => {
    if (agrupar && !auxiliarElegido && ot.auxiliary_id !== grupoActual) {
      grupoActual = ot.auxiliary_id;
      const suyas = visibles.filter((o) => o.auxiliary_id === grupoActual);
      const titulo = crear("li", "historial-dia coord-grupo");
      titulo.append(
        crear("span", "", nombreAuxiliar(grupoActual)),
        crear("small", "", `${suyas.length} OT · ${formatoDinero(suyas.reduce((suma, o) => suma + o.amount_cents, 0))}`),
      );
      lista.appendChild(titulo);
    }
    lista.appendChild(itemOT(ot));
  });
  const faltan = enOrden.length - limiteBandeja;
  if (faltan > 0) {
    const li = crear("li", "historial-mas");
    const boton = crear("button", "boton-secundario boton-ancho", `Ver ${Math.min(faltan, POR_PAGINA)} más (quedan ${faltan})`);
    boton.type = "button";
    boton.dataset.verMas = "";
    li.appendChild(boton);
    lista.appendChild(li);
  }
  if (bandeja.revisadasLimitadas && filtro !== "pendiente") {
    lista.appendChild(
      crear("li", "historial-vacio", `Se muestran las ${LIMITE_REVISADAS} OT revisadas más recientes. Las anteriores están en el Excel del tablero de cumplimiento.`),
    );
  }
}

// Numerito de OT por revisar en "Revisión" (barra de abajo)
function pintarContadorBarra() {
  const n = (bandeja?.ots || []).filter((ot) => ot.status === "pendiente" && bandeja.perfiles.some((p) => p.id === ot.auxiliary_id)).length;
  const contador = $("#nav-coord-contador");
  contador.textContent = n > 99 ? "99+" : n;
  contador.hidden = n === 0;
}

$("#coord-buscar").addEventListener("input", () => {
  limiteBandeja = POR_PAGINA;
  pintarBandeja();
});
$("#coord-lista").addEventListener("click", (evento) => {
  if (!evento.target.closest("[data-ver-mas]")) return;
  limiteBandeja += POR_PAGINA;
  pintarBandeja();
});
$("#coord-agrupar").checked = agrupar;
$("#coord-agrupar").addEventListener("change", (evento) => {
  agrupar = evento.target.checked;
  localStorage.setItem(CLAVE_AGRUPAR, agrupar ? "1" : "0");
  pintarBandeja();
});

// "Ver OT" desde Mis auxiliares: la bandeja de ese auxiliar, todas
document.addEventListener("ver-ot-de", (evento) => {
  auxiliarElegido = evento.detail;
  filtro = "todas";
  rapido = "";
  limiteBandeja = POR_PAGINA;
  $("#coord-buscar").value = "";
  ir("#coord");
});

$("#coord-bandeja").addEventListener("click", (evento) => {
  const boton = evento.target.closest(".filtro");
  if (!boton) return;
  filtro = boton.dataset.filtro;
  limiteBandeja = POR_PAGINA;
  pintarBandeja();
});
$("#coord-auxiliar").addEventListener("change", (evento) => {
  auxiliarElegido = evento.target.value;
  limiteBandeja = POR_PAGINA;
  pintarBandeja();
});
$("#coord-actualizar").addEventListener("click", async (evento) => {
  evento.currentTarget.disabled = true;
  await traerBandeja();
  pintarBandeja();
  evento.currentTarget.disabled = false;
});

/* =================== 2. REVISAR UNA OT =================== */
function dato(lista, titulo, valor) {
  const caja = document.createElement("div");
  caja.append(crear("dt", "", titulo), crear("dd", "", valor));
  lista.appendChild(caja);
}

const TEXTO_ACCION = {
  creado: "Registrada por el auxiliar",
  editado: "Editada por el auxiliar",
  corregida: "Corregida por el coordinador",
  validada: "Validada",
  no_validada: "No validada",
  pendiente: "Volvió a revisión",
  comentario: "Observación del coordinador",
  anulado: "Anulada",
};

async function pintarDetalle(id) {
  const errorCaja = $("#error-revision");
  mostrarError(errorCaja, null);
  let historial = [];
  try {
    if (!bandeja) await traerBandeja();
    [otAbierta, historial] = await Promise.all([leerOT(id), historialDeOT(id)]);
  } catch (error) {
    mostrarError(errorCaja, error);
  }
  // Solo OT de mis auxiliares de hoy (uno quitado ya no se ve)
  if (otAbierta && bandeja && !bandeja.perfiles.some((p) => p.id === otAbierta.auxiliary_id)) otAbierta = null;
  // El auxiliar la eliminó (junto con su turno): ya no hay nada que revisar
  if (otAbierta && otAbierta.state !== "activo") {
    otAbierta = null;
    mostrarMensaje("El auxiliar eliminó esa OT junto con su turno");
    ir("#coord");
    return;
  }
  if (!otAbierta) {
    if (!errorCaja.hidden) return; // sin internet: se ve el mensaje
    ir("#coord");
    return;
  }
  const ot = otAbierta;
  const estado = estadoApp(ot);
  const persona = nombreAuxiliar(ot.auxiliary_id);
  const sobrante = ot.difference_type === "sobrante";
  // "Otros" se descuenta igual que un faltante; solo cambia el nombre
  const queFalta = ot.difference_type === "otros" ? "Descuadre (otros)" : "Faltante";
  document.querySelector("#titulo-vista").textContent = "Revisar OT";
  window.scrollTo({ top: 0 }); // al pasar a la siguiente OT, se empieza arriba

  // Cabecera: quién, qué OT y en qué va
  $("#coord-avatar").textContent = iniciales(persona);
  $("#coord-persona").textContent = persona;
  $("#coord-sub").textContent = `${ot.number} · ${formatearFecha(ot.ot_date)}`;
  $("#coord-estado").className = `etiqueta etiqueta-${ESTADOS_OT[estado].clase}`;
  $("#coord-estado").textContent = ESTADOS_OT[estado].texto + (ot.corrected ? " · Corregida" : "");
  const pendientes = pendientesEnOrden();
  const posicion = pendientes.findIndex((o) => o.id === ot.id);
  $("#coord-posicion").textContent = posicion >= 0 ? `${posicion + 1} de ${pendientes.length} por revisar` : "";

  // Cuánto y qué pasa con ese dinero
  $("#coord-monto").className = `monto-grande ${claseMonto[estado]}`;
  $("#coord-monto").textContent = formatoDinero(ot.amount_cents);
  $("#coord-efecto").textContent = sobrante
    ? "Sobrante · no se descuenta"
    : estado === "valida"
      ? `${queFalta} cubierto · no se descuenta`
      : estado === "no-valida"
        ? `${queFalta} · se descuenta`
        : `${queFalta} · se descuenta si no la validas`;
  $("#coord-motivo").textContent = ot.reason;

  const lista = $("#coord-datos");
  lista.innerHTML = "";
  dato(lista, "OR que la dio", ot.operator_name || "No registrado");
  dato(lista, "Tipo", TIPOS_OT[ot.incident_type] || ot.incident_type);
  if (estado === "pendiente") {
    const dias = diasDesde(ot.ot_date);
    dato(lista, "Esperando", dias === 0 ? "Desde hoy" : `${dias} día${dias === 1 ? "" : "s"}`);
  }
  if (ot.coordinator_comment) dato(lista, "Tu último comentario", ot.coordinator_comment);

  // El turno de esa OT, en su propia cajita
  const cajaTurno = $("#coord-turno");
  cajaTurno.replaceChildren(crear("span", "ficha-turno-titulo", "Turno ligado"));
  const turno = turnoDeOT(ot);
  if (turno) {
    const resultado = turno.result === "cuadrada"
      ? "Cuadrado"
      : `${nombreDiferencia(turno.difference_type)}${turno.amount_cents ? ` de ${formatoDinero(turno.amount_cents)}` : ""}`;
    cajaTurno.append(
      crear("strong", "", `${formatearFecha(turno.shift_date)} · ${nombreEstacion(turno.station_code)}`),
      crear("small", "", `Turno ${turno.shift_type === "fijo" ? "fijo" : "de reserva"} · ${resultado}`),
    );
    if (turno.observation) cajaTurno.appendChild(crear("p", "", `“${turno.observation}”`));
  } else {
    cajaTurno.appendChild(crear("small", "", "Esta OT no está ligada a un turno."));
  }

  // Formulario: vacío, con los datos actuales para corregir
  form.reset();
  form.elements.tipoDiferencia.value = ot.difference_type;
  form.elements.monto.value = centavosATexto(ot.amount_cents);
  form.querySelector(".coord-correccion").open = false;
  $("#coord-no-valida").textContent = sobrante ? "Queda como descuadre" : ot.difference_type === "otros" ? "Se descuenta" : "El faltante se descuenta";
  $("#coord-reabrir").hidden = estado === "pendiente";
  form.querySelector(".boton-valida").classList.toggle("actual", estado === "valida");
  form.querySelector(".boton-no-valida").classList.toggle("actual", estado === "no-valida");
  $(".barra-decision-valida").classList.toggle("actual", estado === "valida");
  $(".barra-decision-no").classList.toggle("actual", estado === "no-valida");

  const pasos = $("#coord-historial");
  pasos.innerHTML = "";
  let estadoPaso = "pendiente";
  const filas = historial.map((a) => {
    if (a.new_status) estadoPaso = ESTADO_OT[a.new_status] || estadoPaso;
    return { ...a, estadoPaso };
  });
  actualizarBarra(); // ya hay OT abierta: la barra de decisión puede verse
  // 1.9.3: el título dice también el último paso ("· último: Validada")
  const ultimo = filas[filas.length - 1];
  pasos.closest("details").querySelector("summary").textContent =
    `Historial de la OT (${filas.length})${ultimo ? ` · último: ${TEXTO_ACCION[ultimo.action] || ultimo.action}` : ""}`;
  filas.reverse().forEach((a) => {
    const li = crear("li", `paso paso-${ESTADOS_OT[a.estadoPaso]?.clase || "pendiente"}`);
    const quien = a.actor_id === ot.auxiliary_id ? persona : a.actor_id === usuarioActivo().id ? "Tú" : "Coordinador";
    li.append(crear("strong", "", TEXTO_ACCION[a.action] || a.action), crear("small", "", `${fechaHora(a.created_at)} · ${quien}`));
    if (a.comment) li.appendChild(crear("p", "", a.comment));
    pasos.appendChild(li);
  });
}

// Validar / No validar / Solo comentario / Volver a revisión
form.addEventListener("submit", async (evento) => {
  evento.preventDefault();
  const errorCaja = $("#error-revision");
  const accion = evento.submitter?.value;
  const ot = otAbierta;
  if (!ot || !accion) return;
  const comentario = form.elements.comentario.value.trim();

  // Correcciones: solo lo que de verdad cambió
  const correcciones = {};
  const textoMonto = form.elements.monto.value.trim();
  const monto = aCentavos(textoMonto);
  if (textoMonto && monto === null) return mostrarError(errorCaja, new Error("El monto no es válido. Escríbelo así: 0,45"));
  if (monto && monto !== ot.amount_cents) correcciones.amount_cents = monto;
  const diferencia = form.elements.tipoDiferencia.value;
  if (diferencia && diferencia !== ot.difference_type) correcciones.difference_type = diferencia;
  const hayCorreccion = Object.keys(correcciones).length > 0;

  const estado = accion === "comentario" ? ot.status : accion;
  if (accion === "comentario" && !comentario && !hayCorreccion) {
    form.elements.comentario.focus();
    return mostrarError(errorCaja, new Error("Escribe un comentario o corrige un dato."));
  }
  if (accion === "no_validada" && !comentario) {
    form.elements.comentario.focus();
    return mostrarError(errorCaja, new Error("Escribe el motivo en el comentario: el auxiliar necesita saber por qué no se validó."));
  }
  mostrarError(errorCaja, null);
  const persona = nombreAuxiliar(ot.auxiliary_id);
  const ventanas = {
    validada: { titulo: `Validar ${ot.number}`, texto: "El descuadre queda cubierto y no se descontará.", aceptar: "Validar", tipo: "exito" },
    no_validada: { titulo: `No validar ${ot.number}`, texto: ot.difference_type === "sobrante" ? "Queda como descuadre del turno." : ot.difference_type === "otros" ? "El monto se descontará." : "El faltante se descontará.", aceptar: "No validar", peligro: true },
    pendiente: { titulo: `Devolver ${ot.number}`, texto: "La OT vuelve a quedar pendiente de revisión.", aceptar: "Devolver" },
    comentario: { titulo: hayCorreccion ? "Guardar corrección" : "Guardar comentario", texto: `Se guardará en la ${ot.number}.`, aceptar: "Guardar" },
  };
  const v = ventanas[accion];
  if (!(await confirmar(`${v.texto}\n${persona} recibirá un aviso.`, v))) return;

  // Al revisar una pendiente, se sigue con la próxima que espera
  const estabaPendiente = ot.status === "pendiente";
  // form.elements incluye también los de la barra flotante (form="form-revision")
  const botones = [...form.elements].filter((e) => e.tagName === "BUTTON");
  botones.forEach((b) => (b.disabled = true));
  try {
    await revisarOT(ot, estado, comentario || null, correcciones);
    await traerBandeja();
    const siguiente = estabaPendiente && accion !== "comentario" ? pendientesEnOrden()[0] : null;
    const hecho = { validada: "OT validada", no_validada: "OT no validada", pendiente: "OT devuelta a revisión", comentario: "Guardado" }[accion];
    if (siguiente) {
      mostrarMensaje(`${hecho} · sigue la próxima`);
      ir(`#coord/${encodeURIComponent(siguiente.id)}`);
    } else {
      mostrarMensaje(estabaPendiente && accion !== "comentario" ? `${hecho} · ¡no quedan por revisar!` : hecho);
      ir("#coord");
    }
  } catch (error) {
    mostrarError(errorCaja, error);
    // La OT cambió mientras se revisaba: volver a leerla
    if (error.codigo === "40001") await pintarDetalle(ot.id).then(() => mostrarError(errorCaja, error));
  } finally {
    botones.forEach((b) => (b.disabled = false));
  }
});

// 1.9.3: barra flotante de decisión. Se ve mientras los botones de
// "¿Qué decides?" no están en pantalla y hay una OT abierta.
let decisionALaVista = true;
function actualizarBarra() {
  $("#coord-barra-decision").hidden = decisionALaVista || $("#coord-detalle").hidden || !otAbierta;
}
if ("IntersectionObserver" in window) {
  new IntersectionObserver(([entrada]) => {
    decisionALaVista = entrada.isIntersecting;
    actualizarBarra();
  }).observe(form.querySelector(".decision"));
  new MutationObserver(actualizarBarra).observe($("#coord-detalle"), { attributes: true, attributeFilter: ["hidden"] });
}

/* =================== 3. CUMPLIMIENTO DEL MES =================== */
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
async function pintarCumplimiento(traer = true) {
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

// Tocar un auxiliar (en la lista o en la gráfica) → su bandeja de OT (todas)
const abrirOTDe = (evento) => {
  const boton = evento.target.closest("[data-auxiliar]");
  if (!boton) return;
  auxiliarElegido = boton.dataset.auxiliar;
  filtro = "todas";
  ir("#coord");
};
$("#cumpl-lista").addEventListener("click", abrirOTDe);
$("#cumpl-grafica").addEventListener("click", abrirOTDe);

/* =================== 4. LA VISTA =================== */
async function mostrar([id]) {
  const perfil = usuarioActivo();
  if (!perfil || perfil.rol === "av") {
    ir("#inicio");
    return;
  }
  const esCumplimiento = id === "cumplimiento";
  const esAuxiliares = id === "auxiliares";
  const esMejorar = id === "mejorar";
  const esSeccion = esCumplimiento || esAuxiliares || esMejorar;
  // Computadora: lista a la izquierda y la OT (o "Elige una OT") a la derecha
  const doble = pantallaGrande.matches && !esSeccion;
  $('[data-vista="coord"]').classList.toggle("coord-doble", doble);
  otEnPantalla = id && !esSeccion ? decodeURIComponent(id) : "";
  $("#coord-bandeja").hidden = Boolean(id) && !doble;
  $("#coord-cumplimiento").hidden = !esCumplimiento;
  $("#coord-auxiliares").hidden = !esAuxiliares;
  $("#coord-mejorar").hidden = !esMejorar;
  $("#coord-detalle").hidden = !id || esSeccion;
  $("#coord-elige").hidden = !(doble && !id);
  // Barra de abajo: marcar la sección (el detalle de una OT es de "Revisión")
  const seccion = esCumplimiento ? "cumplimiento" : esAuxiliares ? "auxiliares" : esMejorar ? "mejorar" : "bandeja";
  document.querySelectorAll(".nav-coordinador [data-coord]").forEach((enlace) => {
    const activo = enlace.dataset.coord === seccion;
    enlace.classList.toggle("activo", activo);
    if (activo) enlace.setAttribute("aria-current", "page");
    else enlace.removeAttribute("aria-current");
  });
  if (esCumplimiento) {
    document.querySelector("#titulo-vista").textContent = "Cumplimiento";
    await pintarCumplimiento();
  } else if (esAuxiliares) {
    document.querySelector("#titulo-vista").textContent = "Auxiliares";
    await pintarAuxiliares();
  } else if (esMejorar) {
    document.querySelector("#titulo-vista").textContent = "Mejorar";
    await pintarMejorar();
  } else if (id) {
    if (doble) {
      if (!bandeja) await traerBandeja();
      pintarBandeja();
    }
    await pintarDetalle(decodeURIComponent(id));
  } else {
    otAbierta = null;
    await traerBandeja();
    pintarBandeja();
  }
}

registrarVista("coord", "Revisión de OT", mostrar);

// Al pasar de celular a computadora (o al revés) se rearma la bandeja
pantallaGrande.addEventListener("change", () => {
  if (location.hash.startsWith("#coord") && usuarioActivo()?.rol !== "av") refrescar();
});

// Al volver a la app, traer lo nuevo si se está viendo la bandeja
document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "visible" && location.hash === "#coord" && usuarioActivo()?.rol !== "av") refrescar();
});
