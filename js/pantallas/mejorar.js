/* =========================================================
   NECESITAN MEJORAR (panel del coordinador) · #coord/mejorar
   =========================================================
   1. Lista de SUS auxiliares con el cumplimiento del mes actual
      (misma fórmula del tablero). Por defecto, solo los que están bajo
      la meta y tienen registros; "Todos" muestra a todos.
   2. El coordinador elige a quién, escribe un mensaje (o usa una idea)
      y, si quiere, se agrega el porcentaje de cada uno.
   3. Enviar: a cada uno le llega un aviso a la campana de su app
      (función send_coordinator_message, revisa que sea SU auxiliar).
   4. WhatsApp: por cada uno, un botón que abre WhatsApp con su chat y el
      mensaje listo (enlace wa.me). El coordinador toca Enviar. No hay
      envío automático: haría falta la API de empresa de Meta.

   Los nombres y mensajes van siempre con textContent.
   ========================================================= */
import { enviarMensaje } from "../datos/supabase/coordinador.js";
import { cumplimientoMesActual } from "./auxiliares.js";
import { formatoPorcentaje } from "../servicios/turnos.js";
import { usuarioActivo } from "../servicios/usuarios.js";
import { META_EFICIENCIA } from "../config.js";
import { mesesCompletos } from "../utilidades/fechas.js";
import { mostrarCelular, enlaceWhatsApp } from "../utilidades/celular.js";
import { confirmar } from "../utilidades/dialogos.js";
import { mostrarMensaje } from "../utilidades/mensaje-breve.js";

const $ = (selector) => document.querySelector(selector);

function crear(etiqueta, clase, texto) {
  const elemento = document.createElement(etiqueta);
  if (clase) elemento.className = clase;
  if (texto !== undefined) elemento.textContent = texto;
  return elemento;
}

// Ideas para empezar (el coordinador las puede cambiar)
const PLANTILLAS = {
  meta: `Recuerda que la meta del mes es llegar al ${META_EFICIENCIA} % de cumplimiento. Revisa bien tu caja antes de cerrar cada turno.`,
  limite: "Ya llegaste al límite de descuadres de este mes: desde ahora no puedes tener más descuadres. Cuenta con calma y revisa cada transacción.",
  ot: "Si tuviste un descuadre con OT, regístrala en la app con su número y el nombre del OR para que pueda revisarla.",
  felicitar: "¡Buen trabajo! Sigue así lo que queda del mes.",
};

let filas = []; // [{ perfil, r }] del mes actual
let filtro = "mejorar"; // "mejorar" | "todos"
const elegidos = new Set(); // ids de auxiliares elegidos

const necesitaMejorar = ({ r }) => !r.sinRegistros && !r.cumple;
const mesActual = () => mesesCompletos[new Date().getMonth()].toLowerCase();
const primerNombre = (nombre) => String(nombre).trim().split(/\s+/)[0] || nombre;

// El texto final para UN auxiliar (el mismo en la app y en WhatsApp)
export function armarMensaje({ perfil, r }, mensaje, { conPorcentaje = true, coordinador = "" } = {}) {
  const partes = [`Hola ${primerNombre(perfil.full_name)}:`, mensaje.trim()];
  if (conPorcentaje) {
    partes.push(
      r.sinRegistros
        ? `Aún no tienes turnos registrados en ${mesActual()}.`
        : `Tu cumplimiento de ${mesActual()} va en ${formatoPorcentaje(r.porcentaje)} (meta ${META_EFICIENCIA} %): ` +
            `${r.cuadrados + r.cubiertos} de ${r.total} turnos a favor` +
            (r.enEspera ? `, ${r.enEspera} descuadre(s) esperan respuesta.` : "."),
    );
  }
  if (coordinador) partes.push(`— ${coordinador}, tu coordinador · Control de Cuadres`);
  return partes.join("\n\n");
}

/* ---------- 1. Traer y pintar ---------- */
export async function pintarMejorar() {
  const error = $("#mejorar-error");
  try {
    filas = await cumplimientoMesActual();
    error.hidden = true;
  } catch (e) {
    error.textContent = e.tipo === "sin-conexion" ? "Sin conexión. Para ver y enviar mensajes necesitas internet." : e.message;
    error.hidden = false;
  }
  // Quitar elegidos que ya no están (ej: lo quitaron de la lista)
  for (const id of [...elegidos]) if (!filas.some((f) => f.perfil.id === id)) elegidos.delete(id);
  pintarContador();
  pintarLista();
  pintarVista();
}

export function pintarContador() {
  const n = filas.filter(necesitaMejorar).length;
  const contador = $("#nav-mejorar-contador");
  contador.textContent = String(n);
  contador.hidden = n === 0;
}

function visibles() {
  return filas
    .filter((f) => filtro === "todos" || necesitaMejorar(f))
    .sort((a, b) => Number(a.r.sinRegistros) - Number(b.r.sinRegistros) || a.r.porcentaje - b.r.porcentaje);
}

function pintarLista() {
  const bajo = filas.filter(necesitaMejorar);
  const conDatos = filas.filter((f) => !f.r.sinRegistros);
  $("#mejorar-mes").textContent = `${mesesCompletos[new Date().getMonth()]} ${new Date().getFullYear()}`;
  $("#mejorar-resumen").textContent = filas.length
    ? bajo.length
      ? `${bajo.length} de ${conDatos.length} auxiliares con registros están bajo la meta del ${META_EFICIENCIA} %.`
      : `Todos tus auxiliares con registros cumplen la meta del ${META_EFICIENCIA} %.`
    : "";
  document.querySelectorAll("#mejorar-filtros .filtro").forEach((b) => {
    b.classList.toggle("activo", b.dataset.filtro === filtro);
    b.textContent = b.dataset.filtro === "todos" ? `Todos (${filas.length})` : `Bajo la meta (${bajo.length})`;
  });

  const lista = $("#mejorar-lista");
  lista.replaceChildren();
  const ver = visibles();
  $("#mejorar-todos-fila").hidden = ver.length < 2;
  $("#mejorar-todos").checked = ver.length > 0 && ver.every((f) => elegidos.has(f.perfil.id));
  if (!ver.length) {
    lista.appendChild(
      crear("li", "historial-vacio", filtro === "mejorar" && filas.length ? "Nadie está bajo la meta este mes. Toca \"Todos\" para escribirle a alguien." : "Todavía no tienes auxiliares."),
    );
    return;
  }
  for (const { perfil, r } of ver) {
    const li = crear("li");
    const etiqueta = crear("label", `mejorar-item${elegidos.has(perfil.id) ? " elegido" : ""}`);
    const casilla = crear("input");
    casilla.type = "checkbox";
    casilla.value = perfil.id;
    casilla.checked = elegidos.has(perfil.id);
    casilla.setAttribute("aria-label", `Elegir a ${perfil.full_name}`);

    const textos = crear("span", "mejorar-textos");
    const arriba = crear("span", "mejorar-fila");
    const valor = r.sinRegistros
      ? crear("strong", "mejorar-valor", "Sin registros")
      : crear("strong", `mejorar-valor ${r.cumple ? "verde" : "rojo"}`, `${r.cumple ? "✓" : "✕"} ${formatoPorcentaje(r.porcentaje)}`);
    arriba.append(crear("strong", "mejorar-nombre", perfil.full_name), valor);
    const pista = crear("span", "grafica-pista mejorar-pista");
    pista.style.setProperty("--meta", `${META_EFICIENCIA}%`);
    if (!r.sinRegistros) {
      const favor = crear("span", "grafica-favor");
      favor.style.width = `${((r.cuadrados + r.cubiertos) / r.total) * 100}%`;
      pista.appendChild(favor);
      if (r.enEspera) {
        const espera = crear("span", "grafica-espera");
        espera.style.width = `${(r.enEspera / r.total) * 100}%`;
        pista.appendChild(espera);
      }
    }
    pista.appendChild(crear("span", "grafica-meta"));
    const detalle = r.sinRegistros
      ? "Sin turnos este mes"
      : `${r.total} turnos · ${r.enContra} en contra${r.enEspera ? ` · ${r.enEspera} esperan tu respuesta` : ""}`;
    textos.append(
      arriba,
      pista,
      crear("small", "", detalle),
      crear("small", `mejorar-celular${perfil.celular ? "" : " sin-celular"}`, perfil.celular ? `WhatsApp ${mostrarCelular(perfil.celular)}` : "Sin celular: solo llegará a su app"),
    );
    etiqueta.append(casilla, textos);
    li.appendChild(etiqueta);
    lista.appendChild(li);
  }
}

// Vista previa con el primer elegido + texto del botón
function pintarVista() {
  const form = $("#form-mejorar");
  const mensaje = form.elements.mensaje.value.trim();
  const lista = filas.filter((f) => elegidos.has(f.perfil.id));
  const boton = $("#mejorar-enviar");
  boton.disabled = !lista.length || mensaje.length < 3;
  boton.textContent = !lista.length
    ? "Elige a quién enviar"
    : mensaje.length < 3
      ? "Escribe el mensaje"
      : `Enviar a ${lista.length} auxiliar${lista.length === 1 ? "" : "es"}`;
  const elegidosTexto = $("#mejorar-elegidos");
  elegidosTexto.hidden = !lista.length;
  elegidosTexto.textContent = `${lista.length} elegido${lista.length === 1 ? "" : "s"}`;
  const vista = $("#mejorar-vista");
  vista.hidden = !lista.length || !mensaje;
  if (vista.hidden) return;
  $("#mejorar-vista-titulo").textContent = `Así lo verá ${primerNombre(lista[0].perfil.full_name)}${lista.length > 1 ? " (cada uno con su porcentaje)" : ""}`;
  $("#mejorar-vista-texto").textContent = armarMensaje(lista[0], mensaje, {
    conPorcentaje: form.elements.conPorcentaje.checked,
    coordinador: usuarioActivo()?.nombre || "",
  });
}

/* ---------- 2. Elegir ---------- */
$("#mejorar-filtros").addEventListener("click", (evento) => {
  const boton = evento.target.closest(".filtro");
  if (!boton) return;
  filtro = boton.dataset.filtro;
  pintarLista();
});

$("#mejorar-lista").addEventListener("change", (evento) => {
  const casilla = evento.target.closest("input[type=checkbox]");
  if (!casilla) return;
  if (casilla.checked) elegidos.add(casilla.value);
  else elegidos.delete(casilla.value);
  pintarLista();
  pintarVista();
});

$("#mejorar-todos").addEventListener("change", (evento) => {
  for (const { perfil } of visibles()) {
    if (evento.target.checked) elegidos.add(perfil.id);
    else elegidos.delete(perfil.id);
  }
  pintarLista();
  pintarVista();
});

/* ---------- 3. Escribir ---------- */
$("#mejorar-plantillas").addEventListener("click", (evento) => {
  const boton = evento.target.closest("[data-plantilla]");
  if (!boton) return;
  const texto = $("#mejorar-texto");
  texto.value = PLANTILLAS[boton.dataset.plantilla];
  texto.focus();
  pintarVista();
});
$("#form-mejorar").addEventListener("input", pintarVista);

/* ---------- 4. Enviar ---------- */
$("#form-mejorar").addEventListener("submit", async (evento) => {
  evento.preventDefault();
  const form = evento.currentTarget;
  const mensaje = form.elements.mensaje.value.trim();
  const lista = filas.filter((f) => elegidos.has(f.perfil.id));
  const errorCaja = $("#mejorar-error-envio");
  if (!lista.length || mensaje.length < 3) return;
  const nombres = lista.map((f) => f.perfil.full_name).join(", ");
  if (!(await confirmar(`Le llegará un aviso a su app a: ${nombres}.\nDespués podrás enviarlo también por WhatsApp.`, {
    titulo: `¿Enviar el mensaje a ${lista.length}?`,
    aceptar: "Enviar",
    tipo: "pregunta",
  }))) return;

  const boton = $("#mejorar-enviar");
  boton.disabled = true;
  boton.textContent = "Enviando…";
  errorCaja.hidden = true;
  const opciones = { conPorcentaje: form.elements.conPorcentaje.checked, coordinador: usuarioActivo()?.nombre || "" };
  const resultados = [];
  for (const fila of lista) {
    const texto = armarMensaje(fila, mensaje, opciones);
    try {
      await enviarMensaje(fila.perfil.id, texto);
      resultados.push({ fila, texto, ok: true });
    } catch (e) {
      resultados.push({ fila, texto, ok: false, error: e.tipo === "sin-conexion" ? "Sin conexión" : e.message });
    }
  }
  pintarEnviados(resultados);
  const bien = resultados.filter((r) => r.ok).length;
  if (bien) {
    mostrarMensaje(bien === resultados.length ? "Mensaje enviado" : `Enviado a ${bien} de ${resultados.length}`);
    form.elements.mensaje.value = "";
    for (const r of resultados) if (r.ok) elegidos.delete(r.fila.perfil.id);
  } else {
    errorCaja.textContent = "No se pudo enviar. Revisa tu conexión e inténtalo de nuevo.";
    errorCaja.hidden = false;
  }
  pintarLista();
  pintarVista();
});

function pintarEnviados(resultados) {
  const caja = $("#mejorar-enviados");
  const lista = $("#mejorar-enviados-lista");
  lista.replaceChildren();
  for (const { fila, texto, ok, error } of resultados) {
    const li = crear("li", "enviado-item");
    const textos = crear("div", "enviado-textos");
    textos.append(
      crear("strong", "", fila.perfil.full_name),
      crear("small", ok ? "verde" : "rojo", ok ? "✓ Le llegó a su app" : `✕ No se envió: ${error}`),
    );
    li.appendChild(textos);
    if (ok && fila.perfil.celular) {
      const enlace = crear("a", "boton-whatsapp", "WhatsApp");
      enlace.href = enlaceWhatsApp(fila.perfil.celular, texto);
      enlace.target = "_blank";
      enlace.rel = "noopener noreferrer";
      enlace.setAttribute("aria-label", `Enviar por WhatsApp a ${fila.perfil.full_name}`);
      enlace.addEventListener("click", () => enlace.classList.add("abierto"), { once: true });
      li.appendChild(enlace);
    } else if (ok) {
      li.appendChild(crear("small", "enviado-sin-celular", "Sin celular"));
    }
    lista.appendChild(li);
  }
  caja.hidden = false;
  caja.scrollIntoView({ behavior: "smooth", block: "start" });
}
