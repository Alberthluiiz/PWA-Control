/* =========================================================
   VISTA: TURNOS (historial del mes + hoja para registrar)
   =========================================================
   Direcciones:
     #turnos               → historial del mes
     #turnos/nuevo         → abre la hoja para registrar un turno
     #turnos/editar/<id>   → abre la hoja con ese turno cargado
   Desde la 1.8.1 el formulario vive en una hoja (#dialogo-turno) que sube
   desde abajo, y el historial va agrupado por día con filas compactas:
   tocar una fila abre sus acciones (editar, ver OT, comprobante, eliminar).
   ========================================================= */
import { registrarVista, refrescar, ir } from "./navegacion.js";
import { mesVisible, pintarSelectoresMes, textoMes, irAlMes } from "./estado.js";
import {
  ESTACIONES, turnosDelMes, obtenerTurno, ordenarRecientes,
  validarTurno, guardarTurno, eliminarTurno,
} from "../servicios/turnos.js";
import { misOT, otDelTurno, ESTADOS_OT, TIPOS_OT, normalizarNumero, validarOT, crearOT, sugerirNombresOR } from "../servicios/ot.js";
import { mostrarMensaje } from "../utilidades/mensaje-breve.js";
import { leerFoto } from "../datos/fotos.js";
import { fechaDeHoy, formatearFecha, etiquetaDia } from "../utilidades/fechas.js";
import { aCentavos, centavosATexto, formatoDinero, nombreDiferencia } from "../utilidades/dinero.js";
import { mismoId } from "../utilidades/ids.js";
import { esImagenValida } from "../utilidades/seguridad.js";
import { achicarComprobante } from "../utilidades/imagenes.js";
import { etiquetaSync } from "./etiqueta-sync.js";
import { avisar, confirmar, elegirAccion } from "../utilidades/dialogos.js";
import { $, crear } from "../utilidades/dom.js";

const dialogoTurno = $("#dialogo-turno");
const form = $("#form-turno");
const selectEstaciones = form.elements.estacion;
const inputFecha = form.elements.fecha;
const textoFecha = $(".fecha-texto");
const bloqueDiferencia = $("#bloque-diferencia");
const errorTurno = $("#error-turno");
const botonGuardar = $("#boton-guardar");
const listaHistorial = $("#lista-historial");
const previa = $("#comprobante-previa");
const botonQuitarFoto = $("#quitar-comprobante");

// Estado del formulario
let turnoEditando = null; // id del turno que se edita (null = nuevo)
let fotoNueva = null; // foto elegida y achicada, aún sin guardar
let fotoQuitada = false; // se tocó "Quitar foto" al editar
let urlPrevia = ""; // dirección temporal de la miniatura
let filtro = "todos";
const POR_PAGINA = 30; // filas del historial antes de "Ver más"
let limite = POR_PAGINA;

/* ---------- 1. Preparar el formulario ---------- */

// Opción vacía al inicio: obliga a elegir una estación
selectEstaciones.innerHTML = '<option value="" disabled selected>Elegir…</option>';
Object.keys(ESTACIONES).forEach((estacion) => {
  const opcion = document.createElement("option");
  opcion.value = estacion;
  opcion.textContent = estacion;
  selectEstaciones.appendChild(opcion);
});

// Fecha: hoy por defecto, sin fechas futuras, y escrita como dd/mm/aaaa
// encima del input en celular (el celular usa el formato de SU idioma)
function mostrarFechaElegida() {
  textoFecha.textContent = inputFecha.value ? formatearFecha(inputFecha.value) : "dd/mm/aaaa";
}
inputFecha.addEventListener("change", mostrarFechaElegida);
inputFecha.addEventListener("input", mostrarFechaElegida);
inputFecha.addEventListener("focus", () => (inputFecha.max = fechaDeHoy()));

// "No cuadrada" muestra el bloque de diferencia (faltante/sobrante + monto)
// y, en un turno nuevo, la pregunta "¿Te dieron una OT?"
const otEnTurno = $("#ot-en-turno");
const camposOT = $("#campos-ot-turno");
function actualizarBloqueDiferencia() {
  bloqueDiferencia.hidden = form.elements.resultado.value !== "no-cuadrada";
  // Con "Otros" el monto es opcional (faltante y sobrante lo exigen)
  $("#rotulo-monto-turno").textContent = form.elements.tipoDiferencia.value === "otros" ? "Monto (opcional)" : "Monto";
  otEnTurno.hidden = Boolean(turnoEditando); // al editar, sus OT se ven abajo
  camposOT.hidden = form.elements.tieneOT.value !== "si";
}
form.addEventListener("change", (evento) => {
  if (["resultado", "tieneOT", "tipoDiferencia"].includes(evento.target.name)) actualizarBloqueDiferencia();
});

// Chips del tipo de incidencia (los mismos de la pantalla de OT)
Object.entries(TIPOS_OT).forEach(([clave, texto]) => {
  const label = document.createElement("label");
  label.className = "chip";
  const radio = document.createElement("input");
  radio.type = "radio";
  radio.name = "tipoOT";
  radio.value = clave;
  const span = document.createElement("span");
  span.textContent = texto;
  label.append(radio, span);
  $("#chips-tipo-ot-turno").appendChild(label);
});

function mostrarError(mensaje) {
  errorTurno.textContent = mensaje || "";
  errorTurno.hidden = !mensaje;
}

// Miniatura del comprobante
function mostrarPrevia(foto) {
  if (urlPrevia) URL.revokeObjectURL(urlPrevia);
  urlPrevia = foto ? URL.createObjectURL(foto) : "";
  previa.src = urlPrevia;
  previa.hidden = !foto;
  botonQuitarFoto.hidden = !foto;
}

// Dejar el formulario limpio, en modo "Registrar turno"
function limpiarFormulario() {
  form.reset();
  inputFecha.value = fechaDeHoy();
  inputFecha.max = fechaDeHoy();
  mostrarFechaElegida();
  selectEstaciones.value = "";
  turnoEditando = null;
  fotoNueva = null;
  fotoQuitada = false;
  mostrarPrevia(null);
  mostrarError("");
  actualizarBloqueDiferencia();
  $("#aviso-revisar").hidden = true;
  $("#ot-del-turno").hidden = true;
  $("#titulo-formulario").textContent = "Registrar turno";
  botonGuardar.textContent = "Guardar turno";
  $("#cancelar-edicion").hidden = true;
}
limpiarFormulario();

// Si cambia la persona, se cancela la edición (nadie guarda en un turno ajeno)
document.addEventListener("cambio-usuario", () => {
  limpiarFormulario();
  if (dialogoTurno.open) dialogoTurno.close();
});

/* ---------- 1b. La hoja del formulario ---------- */
function abrirHoja() {
  if (!dialogoTurno.open) dialogoTurno.showModal();
  dialogoTurno.scrollTop = 0;
}
$("#cerrar-turno").addEventListener("click", () => dialogoTurno.close());
// Tocar el fondo oscuro (fuera de la hoja) también la cierra
dialogoTurno.addEventListener("click", (evento) => {
  if (evento.target === dialogoTurno) dialogoTurno.close();
});
// Al cerrar: si se estaba EDITANDO se descarta (nada se guarda sin tocar
// "Guardar"). Un turno NUEVO a medio llenar se conserva para seguir luego.
dialogoTurno.addEventListener("close", () => {
  if (turnoEditando) limpiarFormulario();
  if (location.hash.startsWith("#turnos/")) {
    history.replaceState(null, "", "#turnos");
    refrescar();
  }
});
// Si se navega a otra pantalla (ej. "+ Agregar OT"), la hoja se cierra
window.addEventListener("hashchange", () => {
  if (!location.hash.startsWith("#turnos") && dialogoTurno.open) dialogoTurno.close();
});

/* ---------- 2. Editar un turno ---------- */
async function empezarEdicion(id) {
  const turno = await obtenerTurno(id);
  if (!turno) {
    ir("#turnos");
    return;
  }
  const susOT = await otDelTurno(turno.id);
  limpiarFormulario();
  turnoEditando = turno.id;
  otEnTurno.hidden = true;

  inputFecha.value = turno.fecha;
  mostrarFechaElegida();
  selectEstaciones.value = turno.estacion;
  form.elements.turno.value = turno.turno;
  form.elements.resultado.value = turno.resultado;
  form.elements.observacion.value = turno.observacion || "";
  form.elements.tipoDiferencia.value = turno.tipoDiferencia || "";
  form.elements.monto.value = centavosATexto(turno.montoCentavos);
  $("#aviso-revisar").hidden = !turno.montoRevisar;
  actualizarBloqueDiferencia();

  // OT de este turno + botón para agregar otra
  $("#ot-del-turno").hidden = false;
  pintarOTDelTurno(susOT);
  $("#agregar-ot-turno").href = `#ot/nueva/${encodeURIComponent(turno.id)}`;

  $("#titulo-formulario").textContent = "Editar turno";
  botonGuardar.textContent = "Guardar cambios";
  $("#cancelar-edicion").hidden = false;

  if (turno.comprobante) {
    try {
      const foto = await leerFoto(turno.id);
      if (foto && mismoId(turnoEditando, turno.id)) mostrarPrevia(foto);
    } catch {
      /* si no se puede leer, se edita sin miniatura */
    }
  }
}

// Una "chapita" por OT: número + estado, con enlace a su detalle
function chipOT(ot) {
  const enlace = document.createElement("a");
  enlace.href = `#ot/${encodeURIComponent(ot.id)}`;
  enlace.className = `etiqueta etiqueta-${ESTADOS_OT[ot.estado].clase}`;
  enlace.textContent = `${ot.numero} · ${ESTADOS_OT[ot.estado].texto}`;
  return enlace;
}

function pintarOTDelTurno(susOT) {
  const lista = $("#lista-ot-turno");
  lista.innerHTML = "";
  if (susOT.length === 0) {
    const vacio = document.createElement("li");
    vacio.className = "campo-ayuda";
    vacio.textContent = "Este turno todavía no tiene OT.";
    lista.appendChild(vacio);
  }
  susOT.forEach((ot) => {
    const li = document.createElement("li");
    li.className = "item-simple";
    const textos = document.createElement("span");
    const motivo = document.createElement("small");
    motivo.textContent = `${ot.motivo} · ${formatoDinero(ot.montoCentavos)}`;
    textos.append(chipOT(ot), motivo);
    li.appendChild(textos);
    lista.appendChild(li);
  });
}

$("#cancelar-edicion").addEventListener("click", () => {
  limpiarFormulario();
  ir("#turnos");
});

/* ---------- 3. Foto del comprobante ---------- */
$("#camara-comprobante").addEventListener("click", () => $("#camara-input-comprobante").click());
$("#elegir-comprobante").addEventListener("click", () => $("#input-comprobante").click());

async function usarFoto(evento) {
  const input = evento.target;
  const archivo = input.files[0];
  input.value = "";
  if (!archivo || !esImagenValida(archivo)) return;
  try {
    fotoNueva = await achicarComprobante(archivo);
    fotoQuitada = false;
    mostrarPrevia(fotoNueva);
  } catch {
    avisar("Prueba con otra foto.", { titulo: "No se pudo leer esa imagen", tipo: "error" });
  }
}
$("#input-comprobante").addEventListener("change", usarFoto);
$("#camara-input-comprobante").addEventListener("change", usarFoto);

botonQuitarFoto.addEventListener("click", () => {
  fotoNueva = null;
  fotoQuitada = true;
  mostrarPrevia(null);
});

/* ---------- 4. Guardar ---------- */
form.addEventListener("submit", async (evento) => {
  evento.preventDefault(); // que la página no se recargue

  // FormData lee todos los campos usando su atributo "name"
  const datos = new FormData(form);
  const noCuadro = datos.get("resultado") === "no-cuadrada";
  const textoMonto = String(datos.get("monto") || "").trim();
  const campos = {
    fecha: datos.get("fecha"),
    estacion: datos.get("estacion"),
    turno: datos.get("turno"),
    resultado: datos.get("resultado"),
    observacion: String(datos.get("observacion") || "").trim(),
  };
  if (!campos.resultado) return mostrarError("Elige si la caja cuadró o no.");
  if (noCuadro) {
    campos.tipoDiferencia = datos.get("tipoDiferencia");
    campos.montoCentavos = aCentavos(textoMonto);
    if (textoMonto && campos.montoCentavos === null) return mostrarError("El monto no es válido. Escríbelo así: 0,45");
  }
  const error = validarTurno(campos);
  if (error) return mostrarError(error);

  // Turno nuevo con descuadre: ¿hubo OT? (con OT se guarda junto al turno)
  const eraNuevo = !turnoEditando;
  let otNueva = null;
  if (eraNuevo && noCuadro) {
    const tieneOT = datos.get("tieneOT");
    if (!tieneOT) return mostrarError("Indica si te dieron una OT por este descuadre.");
    if (tieneOT === "si") {
      otNueva = {
        numero: normalizarNumero(datos.get("numeroOT")),
        fecha: campos.fecha,
        turnoId: null,
        estacion: campos.estacion,
        tipo: datos.get("tipoOT"),
        tipoDiferencia: campos.tipoDiferencia,
        montoCentavos: campos.montoCentavos,
        motivo: String(datos.get("motivoOT") || "").trim(),
        nombreOR: String(datos.get("nombreOROT") || "").trim().replace(/\s+/g, " "),
      };
      const errorOT = await validarOT(otNueva);
      if (errorOT) return mostrarError(errorOT);
    }
  }
  mostrarError("");

  botonGuardar.disabled = true;
  try {
    const { turno, errorFoto } = await guardarTurno(campos, turnoEditando, { nueva: fotoNueva, quitada: fotoQuitada });
    if (errorFoto) avisar("El turno se guardó, pero no se pudo guardar la foto del comprobante.", { titulo: "Foto no guardada", tipo: "alerta" });

    let errorOT = null;
    if (otNueva) {
      try {
        await crearOT({ ...otNueva, turnoId: turno.id });
      } catch (e) {
        errorOT = e;
      }
    }

    limpiarFormulario();
    if (dialogoTurno.open) dialogoTurno.close();
    irAlMes(turno.fecha); // mostrar el mes del turno guardado
    filtro = "todos";
    limite = POR_PAGINA;
    mostrarMensaje(!eraNuevo ? "Turno actualizado" : otNueva && !errorOT ? "Turno y OT registrados" : "Turno registrado");

    if (errorOT) {
      // El turno quedó guardado; la OT se puede volver a intentar desde su pantalla
      await avisar(`${errorOT.message}\nRevisa los datos y regístrala de nuevo.`, { titulo: "El turno se guardó, la OT no", tipo: "alerta" });
      ir(`#ot/nueva/${encodeURIComponent(turno.id)}`);
      return;
    }
    // Quitar "/editar/..." de la dirección sin agregar un paso al "atrás"
    history.replaceState(null, "", "#turnos");
    await refrescar();
  } catch (e) {
    mostrarError(e.message);
  } finally {
    botonGuardar.disabled = false;
  }
});

/* ---------- 5. Historial del mes ---------- */
const iconoClip = `<svg class="icono" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21.4 11.1l-9.2 9.2a6 6 0 0 1-8.5-8.5l9.2-9.2a4 4 0 0 1 5.7 5.7l-9.2 9.2a2 2 0 0 1-2.8-2.8l8.5-8.5" /></svg>`;

// Lo que se muestra a la derecha de cada fila: "Cuadrada" o el monto
function valorDelTurno(turno) {
  if (turno.resultado === "cuadrada") return { texto: "Cuadrada", clase: "verde" };
  if (!turno.montoCentavos) return { texto: "Sin monto", clase: "texto-suave" };
  const faltante = turno.tipoDiferencia !== "sobrante"; // "otros" se descuenta como faltante
  return { texto: `${faltante ? "−" : "+"}${formatoDinero(turno.montoCentavos)}`, clase: faltante ? "rojo" : "amarillo" };
}

// Una fila compacta. Todo lo que escribió la persona va con textContent.
function filaTurno(turno, susOT) {
  const cuadrada = turno.resultado === "cuadrada";
  const li = crear("li", `registro ${cuadrada ? "registro-cuadrada" : "registro-descuadre"}`);
  li.dataset.id = turno.id;
  if (mismoId(turno.id, turnoEditando)) li.classList.add("editando");

  // Toda la fila es UN botón: abre las acciones del turno
  const boton = crear("button", "registro-boton");
  boton.type = "button";
  boton.setAttribute("aria-label", `Opciones del turno de ${turno.estacion}, ${formatearFecha(turno.fecha)}`);
  const icono = crear("span", "registro-icono", cuadrada ? "✓" : "!");
  icono.setAttribute("aria-hidden", "true");
  const info = crear("span", "registro-info");
  const detalle = [turno.turno === "fijo" ? "Fijo" : "Reserva"];
  if (!cuadrada && turno.tipoDiferencia) detalle.push(nombreDiferencia(turno.tipoDiferencia));
  info.append(crear("strong", "", turno.estacion), crear("small", "", detalle.join(" · ")));
  const valor = valorDelTurno(turno);
  const mas = crear("span", "registro-mas", "⋯");
  mas.setAttribute("aria-hidden", "true");
  boton.append(icono, info, crear("strong", `registro-valor ${valor.clase}`, valor.texto), mas);
  li.appendChild(boton);

  // Segunda línea (solo si hay algo que decir): OT, avisos, envío, foto, nota
  const extra = crear("div", "registro-extra");
  susOT.forEach((ot) => extra.appendChild(chipOT(ot)));
  // "Otros" puede ir sin monto: no se marca como "Falta el monto"
  if (!cuadrada && (turno.montoRevisar || (!turno.montoCentavos && turno.tipoDiferencia !== "otros"))) {
    extra.appendChild(crear("span", "etiqueta etiqueta-pendiente", turno.montoCentavos ? "Revisar monto" : "Falta el monto"));
  }
  const envio = etiquetaSync(turno);
  if (envio) extra.appendChild(envio);
  if (turno.comprobante) {
    const clip = crear("span", "registro-clip");
    clip.innerHTML = iconoClip; // ícono fijo (no lleva nada del usuario)
    clip.title = "Tiene foto del comprobante";
    extra.appendChild(clip);
  }
  if (turno.observacion) extra.appendChild(crear("p", "registro-obs", turno.observacion));
  if (extra.children.length) li.appendChild(extra);
  return li;
}

function pintarHistorial(turnosMes, todasOT) {
  listaHistorial.innerHTML = "";
  const visibles = turnosMes.filter((t) => {
    if (filtro === "cuadrados") return t.resultado === "cuadrada";
    if (filtro === "descuadrados") return t.resultado === "no-cuadrada";
    return true;
  });

  if (visibles.length === 0) {
    listaHistorial.appendChild(crear("li", "historial-vacio",
      turnosMes.length === 0 ? `No hay turnos registrados en ${textoMes()}.` : "No hay turnos con este filtro."));
    return;
  }

  // Agrupados por día (lo más nuevo arriba), y solo los primeros "limite"
  const ordenados = ordenarRecientes(visibles);
  const porDia = new Map();
  for (const t of ordenados) porDia.set(t.fecha, (porDia.get(t.fecha) || 0) + 1);
  let diaActual = null;
  ordenados.slice(0, limite).forEach((turno) => {
    if (turno.fecha !== diaActual) {
      diaActual = turno.fecha;
      const n = porDia.get(diaActual);
      const titulo = crear("li", "historial-dia");
      titulo.append(crear("span", "", etiquetaDia(diaActual)), crear("small", "", `${formatearFecha(diaActual)} · ${n} turno${n === 1 ? "" : "s"}`));
      listaHistorial.appendChild(titulo);
    }
    listaHistorial.appendChild(filaTurno(turno, todasOT.filter((ot) => mismoId(ot.turnoId, turno.id))));
  });

  const faltan = ordenados.length - limite;
  if (faltan > 0) {
    const li = crear("li", "historial-mas");
    const boton = crear("button", "boton-secundario boton-ancho", `Ver ${Math.min(faltan, POR_PAGINA)} más (quedan ${faltan})`);
    boton.type = "button";
    boton.dataset.verMas = "";
    li.appendChild(boton);
    listaHistorial.appendChild(li);
  }
}

// Filtros Todos / Cuadres / Descuadres, con cuántos hay de cada uno
$("#filtros-turnos").addEventListener("click", (evento) => {
  const boton = evento.target.closest(".filtro");
  if (!boton) return;
  filtro = boton.dataset.filtro;
  limite = POR_PAGINA;
  refrescar();
});

const NOMBRES_FILTRO = { todos: "Todos", cuadrados: "Cuadres", descuadrados: "Descuadres" };
function pintarFiltros(turnosMes) {
  const cuenta = {
    todos: turnosMes.length,
    cuadrados: turnosMes.filter((t) => t.resultado === "cuadrada").length,
    descuadrados: turnosMes.filter((t) => t.resultado === "no-cuadrada").length,
  };
  document.querySelectorAll("#filtros-turnos .filtro").forEach((boton) => {
    const elegido = boton.dataset.filtro === filtro;
    boton.classList.toggle("activo", elegido);
    boton.setAttribute("aria-pressed", elegido);
    boton.replaceChildren(crear("span", "", NOMBRES_FILTRO[boton.dataset.filtro]), crear("strong", "filtro-cuenta", String(cuenta[boton.dataset.filtro])));
  });
}

// Eliminar un turno elimina también sus OT (aunque tu coordinador ya
// las haya revisado): se avisa cuáles y que él deja de verlas.
async function confirmarEliminar(turno) {
  const susOT = await otDelTurno(turno.id);
  let detalle = "";
  if (susOT.length) {
    const lista = susOT.map((ot) => `${ot.numero} (${ESTADOS_OT[ot.estado]?.texto || ot.estado})`).join(", ");
    const revisada = susOT.some((ot) => ot.estado !== "pendiente");
    detalle = `\nTambién se elimina${susOT.length > 1 ? "n sus OT" : " su OT"}: ${lista}.` +
      (revisada ? "\nTu coordinador ya la revisó: dejará de verla en su portal y su revisión ya no cuenta." : "\nTu coordinador dejará de verla.");
  }
  return confirmar(`${turno.estacion} · ${formatearFecha(turno.fecha)}${detalle}`, { titulo: "¿Eliminar este turno?", aceptar: "Eliminar", peligro: true });
}

// Acciones de un turno (hoja que sube desde abajo)
async function accionesDeTurno(turno) {
  const susOT = await otDelTurno(turno.id);
  const opciones = [{ valor: "editar", texto: "Editar turno", detalle: "Cambiar fecha, estación, resultado o foto" }];
  if (susOT.length === 1) {
    opciones.push({ valor: "ot", texto: `Ver ${susOT[0].numero}`, detalle: `OT ${ESTADOS_OT[susOT[0].estado]?.texto.toLowerCase() || ""}` });
  } else if (susOT.length > 1) {
    opciones.push({ valor: "editar", texto: `Ver sus ${susOT.length} OT`, detalle: "Se muestran al editar el turno" });
  }
  if (turno.comprobante) opciones.push({ valor: "comprobante", texto: "Ver comprobante", detalle: "Foto del depósito" });
  opciones.push({ valor: "eliminar", texto: "Eliminar turno", detalle: susOT.length ? "También se eliminan sus OT" : "", peligro: true });
  const valor = valorDelTurno(turno);
  const eleccion = await elegirAccion({
    titulo: `${turno.estacion} · ${formatearFecha(turno.fecha)}`,
    texto: `${turno.turno === "fijo" ? "Fijo" : "Reserva"} · ${valor.texto}`,
    opciones,
  });

  if (eleccion === "editar") ir(`#turnos/editar/${encodeURIComponent(turno.id)}`);
  else if (eleccion === "ot") ir(`#ot/${encodeURIComponent(susOT[0].id)}`);
  else if (eleccion === "comprobante") abrirComprobante(turno);
  else if (eleccion === "eliminar" && (await confirmarEliminar(turno))) {
    await eliminarTurno(turno);
    if (mismoId(turnoEditando, turno.id)) limpiarFormulario();
    refrescar();
  }
}

// Delegación de eventos: UN solo "click" en la lista para todas las filas
listaHistorial.addEventListener("click", async (evento) => {
  if (evento.target.closest("[data-ver-mas]")) {
    limite += POR_PAGINA;
    refrescar();
    return;
  }
  if (evento.target.closest("a")) return; // chapita de OT: su propio enlace
  const fila = evento.target.closest(".registro-boton");
  if (!fila) return;
  const turno = await obtenerTurno(fila.closest(".registro").dataset.id);
  if (turno) accionesDeTurno(turno);
});

/* ---------- 6. Ver comprobante ---------- */
const dialogoComprobante = $("#dialogo-comprobante");
let urlComprobante = "";

async function abrirComprobante(turno) {
  let foto = null;
  try {
    foto = await leerFoto(turno.id);
  } catch {
    foto = null;
  }
  if (!foto) return avisar("La foto de este comprobante no está guardada en este celular.", { titulo: "Sin foto" });
  urlComprobante = URL.createObjectURL(foto);
  $("#comprobante-imagen").src = urlComprobante;
  $("#comprobante-detalle").textContent = `${turno.estacion} · ${formatearFecha(turno.fecha)}`;
  const descargar = $("#descargar-comprobante");
  descargar.href = urlComprobante;
  descargar.download = `comprobante-${turno.fecha}-${turno.estacion.replace(/\s+/g, "-")}.jpg`;
  dialogoComprobante.showModal();
}
$("#cerrar-comprobante").addEventListener("click", () => dialogoComprobante.close());
dialogoComprobante.addEventListener("close", () => {
  URL.revokeObjectURL(urlComprobante);
  $("#comprobante-imagen").removeAttribute("src");
});

/* ---------- 7. Mostrar la vista ---------- */
let mesPintado = "";
async function mostrar(parametros) {
  const [accion, id] = parametros;
  if (accion === "editar" && id) {
    if (!mismoId(id, turnoEditando)) await empezarEdicion(id);
    if (turnoEditando) abrirHoja();
  } else if (accion === "nuevo") {
    if (turnoEditando) limpiarFormulario();
    abrirHoja();
  } else if (dialogoTurno.open) {
    if (turnoEditando) limpiarFormulario(); // antes de pintar la lista
    dialogoTurno.close();
  }

  // Otro mes: el historial vuelve a mostrar solo la primera página
  const mes = `${mesVisible.anio}-${mesVisible.mes}`;
  if (mes !== mesPintado) limite = POR_PAGINA;
  mesPintado = mes;

  const turnosMes = await turnosDelMes(mesVisible.anio, mesVisible.mes);
  const todasOT = await misOT();
  sugerirNombresOR(todasOT);
  pintarSelectoresMes();
  pintarFiltros(turnosMes);
  pintarHistorial(turnosMes, todasOT);
}

registrarVista("turnos", "Turnos", mostrar);
