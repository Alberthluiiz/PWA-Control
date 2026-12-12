/* =========================================================
   PANTALLAS DE LA SESIÓN EN LÍNEA (Supabase)
   =========================================================
   Reemplaza a pantallas/usuarios.js SOLO en el modo en línea
   (datos/modo.js). main.js carga uno u otro; los dos exportan
   mostrarUsuario() y abrirEntrar().

     1. Iniciar sesión (usuario y contraseña)
     2. Encabezado: nombre, estado de los envíos y campana de avisos
     3. Ventana de avisos: lo que dijo el coordinador y lo que no se
        pudo enviar
     4. Perfil y cerrar sesión (borra los datos de este celular)
   ========================================================= */
import * as cliente from "../datos/supabase/cliente.js";
import * as enLinea from "../datos/adaptador-supabase.js";
import { borrarFoto } from "../datos/fotos.js";
import { escucharAvisos } from "../datos/supabase/tiempo-real.js";
import { usarPerfilEnLinea, usuarioActivo } from "../servicios/usuarios.js";
import { pintarAvatar } from "../utilidades/avatar.js";
import { refrescar, ir } from "./navegacion.js";
import "./coordinador.js"; // registra la vista #coord (panel del coordinador)
import { ofrecerSubida, hayDatosLocales } from "./subir-local.js";
import { avisar, confirmar } from "../utilidades/dialogos.js";
import { pedirContrasenaPersonal } from "./contrasena.js";
import { $, crear } from "../utilidades/dom.js";
import { etiquetaDia } from "../utilidades/fechas.js";

const dialogoSesion = $("#dialogo-sesion");
const formSesion = $("#form-sesion");
const errorSesion = $("#error-sesion");
const botonEntrar = $("#boton-entrar");
const botonSeguir = $("#seguir-sin-sesion");
const estadoSync = $("#estado-sync");
const botonAvisos = $("#boton-avisos");
const contadorAvisos = $("#avisos-contador");
const dialogoAvisos = $("#dialogo-avisos");
const dialogoPerfil = $("#dialogo-perfil");

const ROLES = { av: "Auxiliar de venta", cv: "Coordinador", admin: "Administrador" };
// av → registra turnos y OT · cv y admin → revisan OT (panel #coord)
const esCoordinador = (perfil) => perfil && perfil.rol !== "av";
const REFRESCAR_CADA_MS = 2 * 60 * 1000;

// SEGURIDAD (1.9.0). Antes, con internet lento, tocar "Entrar" antes de
// que cargara la app enviaba el formulario "a la antigua" y dejaba
// "?usuario=...&contrasena=..." en la dirección (historial y registros
// del servidor). Ahora el botón viene desactivado en index.html y se
// activa aquí, cuando el envío ya lo maneja este archivo.
{
  const direccion = new URL(location.href);
  if (direccion.searchParams.has("contrasena") || direccion.searchParams.has("usuario")) {
    direccion.searchParams.delete("contrasena");
    direccion.searchParams.delete("usuario");
    history.replaceState(null, "", direccion.pathname + direccion.search + direccion.hash);
  }
}
botonEntrar.disabled = false;

// En línea los datos NO quedan solo en el celular: el pie lo dice bien
$("#texto-privacidad").textContent = "Datos protegidos: solo tú y tu coordinador los ven";

/* ---------- La persona de la sesión ---------- */
// Avisos al instante (solo auxiliares): conexión en vivo con Supabase
let apagarEnVivo = null;
let enVivoDe = null;
function avisosEnVivo(perfil) {
  const id = perfil?.id || null; // auxiliar y coordinador reciben avisos al instante
  if (id === enVivoDe) return;
  apagarEnVivo?.();
  apagarEnVivo = null;
  enVivoDe = id;
  if (id) {
    apagarEnVivo = escucharAvisos(id, async () => {
      await enLinea.refrescar().catch(() => {});
      // El coordinador mirando su bandeja: que aparezca lo nuevo sin tocar nada
      if (esCoordinador(usuarioActivo()) && location.hash.startsWith("#coord")) refrescar();
    });
  }
}

function activarPerfil() {
  const p = enLinea.perfil();
  const valido = Boolean(p && p.active && ROLES[p.role]);
  usarPerfilEnLinea(
    valido
      ? { id: p.id, nombre: p.full_name, foto: "", creado: String(p.created_at || "").slice(0, 10), usuario: p.username, rol: p.role }
      : null,
  );
  avisosEnVivo(usuarioActivo());
  return valido;
}

// Al abrir la app con una sesión guardada: se trabaja con la copia del
// celular al instante (aunque no haya internet) y se actualiza detrás.
if (cliente.haySesion() && cliente.usuarioDeSesion()) {
  enLinea.iniciar(cliente.usuarioDeSesion());
  activarPerfil();
  enLinea.refrescar().then(revisarContrasenaTemporal, () => pintarEstado());
}

// ¿Entró con la contraseña TEMPORAL que le dio su coordinador? Primero
// tiene que crear la suya (la ventana no se puede cerrar).
let pidiendoContrasena = false;
async function revisarContrasenaTemporal() {
  const p = enLinea.perfil();
  if (!p?.must_change_password || pidiendoContrasena || !cliente.haySesion()) return;
  pidiendoContrasena = true;
  try {
    if (await pedirContrasenaPersonal({ obligatoria: true, usuario: p.username })) await enLinea.refrescar().catch(() => {});
  } finally {
    pidiendoContrasena = false;
  }
}

/* =================== 1. INICIAR SESIÓN =================== */
function mostrarError(mensaje) {
  errorSesion.textContent = mensaje;
  errorSesion.hidden = !mensaje;
}

export function abrirEntrar() {
  const perfil = usuarioActivo();
  // Sesión vencida con datos en el celular: se puede seguir sin conexión
  botonSeguir.hidden = !perfil;
  $("#sesion-lema").textContent = perfil
    ? "Tu sesión venció. Vuelve a entrar para enviar lo que registraste."
    : "Inicia sesión con el usuario y la contraseña que te entregaron.";
  if (perfil) formSesion.elements.usuario.value = perfil.usuario || "";
  formSesion.elements.contrasena.value = "";
  formSesion.elements.contrasena.type = "password"; // siempre empieza oculta
  $("#ver-contrasena").setAttribute("aria-pressed", "false");
  mostrarError("");
  if (!dialogoSesion.open) dialogoSesion.showModal();
  (perfil ? formSesion.elements.contrasena : formSesion.elements.usuario).focus();
}

// Ojo de la contraseña: mostrarla u ocultarla
$("#ver-contrasena").addEventListener("click", (evento) => {
  const boton = evento.currentTarget;
  const ver = boton.getAttribute("aria-pressed") !== "true";
  formSesion.elements.contrasena.type = ver ? "text" : "password";
  boton.setAttribute("aria-pressed", String(ver));
  boton.setAttribute("aria-label", ver ? "Ocultar contraseña" : "Mostrar contraseña");
});

// Esc / "atrás" no cierra el inicio de sesión (salvo "Seguir sin conexión")
dialogoSesion.addEventListener("cancel", (evento) => evento.preventDefault());
// Chrome deja cerrarla a la fuerza si se insiste con Esc/atrás: sin
// nadie con sesión en el celular, se vuelve a abrir.
dialogoSesion.addEventListener("close", () => {
  if (!usuarioActivo()) dialogoSesion.showModal();
});
botonSeguir.addEventListener("click", () => dialogoSesion.close());

// Si la cuenta no puede usar esta pantalla, se cierra y se borra todo
async function rechazarCuenta(mensaje) {
  await enLinea.borrarDatosLocales();
  await cliente.cerrarSesion();
  usarPerfilEnLinea(null);
  avisosEnVivo(null);
  mostrarError(mensaje);
}

formSesion.addEventListener("submit", async (evento) => {
  evento.preventDefault();
  const usuario = formSesion.elements.usuario.value.trim();
  const contrasena = formSesion.elements.contrasena.value;
  if (!usuario || !contrasena) return mostrarError("Escribe tu usuario y tu contraseña.");
  mostrarError("");
  botonEntrar.disabled = true;
  botonEntrar.textContent = "Entrando…";
  try {
    const id = await cliente.iniciarSesion(usuario, contrasena);
    enLinea.iniciar(id); // si es otra persona, se cambia de copia y de cola
    await enLinea.refrescar();
    const p = enLinea.perfil();
    if (!p) return await rechazarCuenta("Tu cuenta no tiene perfil. Avisa al administrador.");
    if (!p.active) return await rechazarCuenta("Tu cuenta está desactivada. Habla con tu coordinador.");
    if (!ROLES[p.role]) return await rechazarCuenta("Tu cuenta no tiene un rol válido. Avisa al administrador.");
    activarPerfil();
    dialogoSesion.close();
    await mostrarUsuario();
    await revisarContrasenaTemporal(); // contraseña temporal → crear la personal
    ofrecerSubida(); // ¿hay registros de la versión local para subir?
    mostrarMensajesNuevos(); // ¿le escribió su coordinador mientras no estaba?
  } catch (error) {
    mostrarError(
      error.tipo === "sin-conexion"
        ? "Sin conexión. Para entrar necesitas internet; después puedes registrar sin él."
        : error.message,
    );
  } finally {
    botonEntrar.disabled = false;
    botonEntrar.textContent = "Entrar";
  }
});

/* =================== 2. ENCABEZADO =================== */
export function mostrarUsuario() {
  const perfil = usuarioActivo();
  pintarAvatar($("#avatar-encabezado"), perfil?.nombre || "", "");
  // 1.9.2: saludo según la hora con el primer nombre ("Buenos días, Ana")
  const hora = new Date().getHours();
  const saludo = hora < 12 ? "Buenos días" : hora < 19 ? "Buenas tardes" : "Buenas noches";
  const saludoEl = $("#encabezado-saludo");
  saludoEl.textContent = perfil ? `${saludo}, ${perfil.nombre.split(" ")[0]}` : "Área de recaudo";
  saludoEl.classList.toggle("saludo-activo", Boolean(perfil));
  $("#nombre-encabezado").textContent = perfil ? perfil.nombre.split(" ")[0] : "";
  $("#boton-perfil").setAttribute("aria-label", perfil ? `Perfil de ${perfil.nombre}` : "Perfil");
  const coordinador = esCoordinador(perfil);
  estadoSync.hidden = !perfil;
  botonAvisos.hidden = !perfil; // auxiliar: respuestas a sus OT · coordinador: turnos y OT nuevas
  // El coordinador tiene su propio panel: sin la barra de abajo del auxiliar
  document.body.classList.toggle("rol-coordinador", Boolean(coordinador));
  pintarCoordinador();
  if (coordinador && !location.hash.startsWith("#coord")) history.replaceState(null, "", "#coord");
  pintarEstado();
  document.dispatchEvent(new Event("cambio-usuario"));
  return refrescar();
}

// "Mi coordinador" (1.9.0): solo el auxiliar, y solo su coordinador
// VIGENTE (adaptador-supabase.js → miCoordinador). Se vuelve a pintar con
// cada lectura del servidor, así un cambio de asignación se ve solo.
const cajaCoordinador = $("#mi-coordinador");
function pintarCoordinador() {
  const perfil = usuarioActivo();
  const coordinador = perfil?.rol === "av" ? enLinea.miCoordinador() : undefined;
  cajaCoordinador.hidden = coordinador === undefined; // undefined: aún no se sabe
  if (coordinador === undefined) return;
  const nombre = coordinador?.nombre || "";
  cajaCoordinador.classList.toggle("mi-coordinador-pendiente", !nombre);
  $("#mi-coordinador-nombre").textContent = nombre || "Coordinador pendiente de asignación";
  pintarAvatar($("#mi-coordinador-avatar"), nombre, "");
}
document.addEventListener("datos-actualizados", pintarCoordinador);

// Píldora del encabezado: ¿está todo enviado?
async function pintarEstado() {
  const estado = await enLinea.estadoSincronizacion();
  if (!estado || !usuarioActivo()) return;
  const problemas = estado.errores + estado.conflictos;
  let texto = "Al día";
  let clase = "ok";
  if (!estado.conSesion) [texto, clase] = ["Inicia sesión", "alerta"];
  else if (problemas) [texto, clase] = [`${problemas} sin enviar`, "alerta"];
  else if (!estado.enLinea) [texto, clase] = [estado.pendientes ? `Sin conexión · ${estado.pendientes}` : "Sin conexión", "espera"];
  else if (estado.pendientes) [texto, clase] = [`Enviando ${estado.pendientes}…`, "espera"];
  estadoSync.textContent = texto;
  estadoSync.className = `estado-sync estado-sync-${clase}`;
  estadoSync.setAttribute(
    "aria-label",
    estado.pendientes || problemas
      ? `${estado.pendientes} registro(s) por enviar y ${problemas} con problema. Toca para ver.`
      : "Todo está enviado. Toca para ver los avisos.",
  );
  contadorAvisos.textContent = estado.sinLeer;
  contadorAvisos.hidden = estado.sinLeer === 0;
  botonAvisos.setAttribute("aria-label", estado.sinLeer ? `Avisos: ${estado.sinLeer} sin leer` : "Avisos");
}

document.addEventListener("sync-estado", pintarEstado);

// Mensaje nuevo del coordinador (pantallas/mejorar.js): al auxiliar se le
// abre una ventana con el texto apenas llega (en vivo o al abrir la app).
// Se muestra una sola vez: al tocar "Entendido" queda leído.
let mostrandoMensajes = false;
async function mostrarMensajesNuevos() {
  const perfil = usuarioActivo();
  if (mostrandoMensajes || !perfil || esCoordinador(perfil) || dialogoSesion.open) return;
  const nuevos = enLinea
    .avisos()
    .filter((a) => a.tipo === "mensaje" && !a.leido)
    .sort((a, b) => String(a.fecha).localeCompare(String(b.fecha)))
    .slice(-3); // si se juntaron muchos, los 3 más recientes (el resto queda en la campana)
  if (!nuevos.length) return;
  mostrandoMensajes = true;
  try {
    for (const a of nuevos) {
      await avisar(a.mensaje, { titulo: `Mensaje de ${a.actor || "tu coordinador"}`, tipo: "info", aceptar: "Entendido" });
    }
    if (navigator.onLine !== false) await enLinea.marcarAvisosLeidos(nuevos.map((a) => a.id)).catch(() => {});
  } finally {
    mostrandoMensajes = false;
  }
}
document.addEventListener("datos-actualizados", () => mostrarMensajesNuevos());
window.addEventListener("online", pintarEstado);
// El coordinador no usa las vistas del auxiliar: siempre vuelve a su panel
window.addEventListener("hashchange", () => {
  if (esCoordinador(usuarioActivo()) && !location.hash.startsWith("#coord")) location.hash = "#coord";
});
window.addEventListener("offline", pintarEstado);

// Llegaron datos nuevos del servidor: volver a dibujar la vista, salvo
// que la persona esté llenando el formulario de una OT
document.addEventListener("datos-actualizados", () => {
  // (el panel del coordinador trae sus datos por su cuenta)
  if (!usuarioActivo() || /^#(ot\/(nueva|editar)|coord)/.test(location.hash)) return;
  refrescar();
  if (dialogoAvisos.open) pintarAvisos();
});

// Traer lo nuevo del coordinador: al volver a la app y cada 2 minutos
function actualizarDelServidor() {
  if (usuarioActivo() && cliente.haySesion() && navigator.onLine !== false) {
    enLinea.refrescar().catch(() => pintarEstado());
  }
}
document.addEventListener("visibilitychange", () => document.visibilityState === "visible" && actualizarDelServidor());
setInterval(() => document.visibilityState === "visible" && actualizarDelServidor(), REFRESCAR_CADA_MS);

// Errores pensados para la persona (ej: "tu coordinador ya revisó esta
// OT") que una pantalla no atrapó: se muestran en vez de perderse
window.addEventListener("unhandledrejection", (evento) => {
  if (evento.reason?.aviso) {
    evento.preventDefault();
    avisar(evento.reason.message, { titulo: "No se pudo hacer", tipo: "alerta" });
  }
});

/* =================== 3. AVISOS =================== */
const NOMBRE_TABLA = { shifts: "Turno", work_orders: "OT", discounts_applied: "Descuento" };

const fechaHora = (iso) => new Date(iso).toLocaleString("es-EC", { dateStyle: "short", timeStyle: "short" });

function queEs(op) {
  const nombre = NOMBRE_TABLA[op.tabla] || op.tabla;
  if (op.tipo === "insertar") return `${nombre} nuevo`;
  if (op.datos?.state === "anulado") return `Eliminar ${nombre.toLowerCase()}`;
  return `Cambio en ${nombre.toLowerCase()}`;
}

// 1.9.2: icono y color por tipo de aviso (los "kind" que hay en la base)
const ICONOS_AVISO = {
  validada: { clase: "verde", trazo: "m5 12.5 4.5 4.5L19 7.5" },
  no_validada: { clase: "rojo", trazo: "M7 7l10 10M17 7 7 17" },
  corregida: { clase: "ambar", trazo: "M4 20h4L19 9l-4-4L4 16v4z" },
  comentario: { clase: "acento", trazo: "M4 5h16v11H10l-6 4z" },
  mensaje: { clase: "acento", trazo: "M3 6h18v12H3zM3.5 7l8.5 6 8.5-6" },
  nueva_ot: { clase: "ambar", trazo: "M7 3h7l4 4v14H7zM10 12h5M10 16h5" },
  descuadre: { clase: "ambar", trazo: "M12 8v5M12 16.5v.5M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18z" },
};
function iconoAviso(tipo) {
  const icono = ICONOS_AVISO[tipo] || ICONOS_AVISO.comentario;
  const caja = crear("span", `aviso-icono aviso-icono-${icono.clase}`);
  caja.setAttribute("aria-hidden", "true");
  // Trazo fijo de la tabla de arriba (no viene del usuario)
  caja.innerHTML = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="${icono.trazo}"/></svg>`;
  return caja;
}

// Filtro "Todos / Sin leer" de la ventana de avisos
let soloSinLeer = false;
function aplicarFiltroAvisos() {
  const lista = $("#lista-avisos");
  let diaVisible = null;
  for (const li of lista.children) {
    if (li.classList.contains("aviso-dia")) {
      diaVisible = li;
      li.hidden = true; // se muestra si tiene algún aviso visible
      continue;
    }
    const ver = !soloSinLeer || li.dataset.nuevo === "1";
    li.hidden = !ver;
    if (ver && diaVisible) diaVisible.hidden = false;
  }
  document.querySelectorAll("#avisos-filtro button").forEach((b) => b.setAttribute("aria-pressed", String((b.dataset.filtroAvisos === "nuevos") === soloSinLeer)));
}
$("#avisos-filtro").addEventListener("click", (evento) => {
  const boton = evento.target.closest("[data-filtro-avisos]");
  if (!boton) return;
  soloSinLeer = boton.dataset.filtroAvisos === "nuevos";
  aplicarFiltroAvisos();
});

async function pintarAvisos() {
  const estado = await enLinea.estadoSincronizacion();
  if (!estado) return [];
  const partes = [];
  if (!estado.conSesion) partes.push("Tu sesión venció: vuelve a entrar para enviar lo pendiente.");
  else if (!estado.enLinea) partes.push("Sin conexión. Lo que registres se guarda en el celular y se envía solo al volver internet.");
  if (estado.pendientes) partes.push(`${estado.pendientes} registro(s) esperando para enviarse.`);
  if (!estado.pendientes && !estado.errores && !estado.conflictos) partes.push("Todo lo que registraste está enviado.");
  if (estado.refrescado) partes.push(`Actualizado: ${fechaHora(estado.refrescado)}`);
  $("#avisos-estado").textContent = partes.join(" ");

  // Lo que el servidor rechazó o chocó: la persona decide
  const problemas = await enLinea.operacionesConProblema();
  const listaProblemas = $("#lista-problemas");
  listaProblemas.innerHTML = "";
  problemas.forEach((op) => {
    const li = crear("li", "aviso-item aviso-item-problema");
    const textos = crear("div");
    textos.append(
      crear("strong", "", `${queEs(op)} · ${op.estado === "conflicto" ? "conflicto" : "rechazado"}`),
      crear("p", "", op.ultimoError || "No se pudo enviar."),
    );
    const descartar = crear("button", "boton-texto boton-peligro", "Descartar");
    descartar.type = "button";
    descartar.dataset.descartar = op.id;
    li.append(textos, descartar);
    listaProblemas.appendChild(li);
  });
  $("#avisos-problemas").hidden = problemas.length === 0;

  // Notificaciones del coordinador
  const avisos = enLinea.avisos();
  const listaAvisos = $("#lista-avisos");
  listaAvisos.innerHTML = "";
  if (!avisos.length) listaAvisos.appendChild(crear("li", "historial-vacio", "Todavía no tienes avisos."));
  const coordinador = esCoordinador(usuarioActivo());
  // 1.8.4: agrupados por día ("Hoy", "Ayer", "Jue 10 dic"); en cada aviso, la hora
  const diaDe = (iso) => new Date(iso).toLocaleDateString("en-CA"); // AAAA-MM-DD local
  const hora = (iso) => new Date(iso).toLocaleTimeString("es-EC", { timeStyle: "short" });
  let diaActual = null;
  avisos.forEach((a) => {
    if (a.fecha && diaDe(a.fecha) !== diaActual) {
      diaActual = diaDe(a.fecha);
      listaAvisos.appendChild(crear("li", "historial-dia aviso-dia", etiquetaDia(diaActual)));
    }
    const li = crear("li");
    if (!a.leido) li.dataset.nuevo = "1";
    const boton = crear("button", `aviso-item aviso-con-icono${a.leido ? "" : " aviso-item-nuevo"}`);
    boton.type = "button";
    // A dónde lleva: el coordinador a su panel; el auxiliar a su OT
    boton.dataset.ir = coordinador
      ? (a.otId ? `#coord/${encodeURIComponent(a.otId)}` : "#coord/cumplimiento")
      : (a.otId ? `#ot/${encodeURIComponent(a.otId)}` : "");
    const textos = crear("span", "aviso-textos");
    if (a.tipo === "mensaje") {
      // Mensaje escrito por el coordinador: con su título y saltos de línea
      boton.classList.add("aviso-item-mensaje");
      textos.append(crear("span", "aviso-mensaje-titulo", "Mensaje de tu coordinador"));
      if (!coordinador) boton.dataset.ir = "#inicio";
    }
    textos.append(crear("strong", "", a.mensaje), crear("small", "", `${a.fecha ? hora(a.fecha) : ""}${a.actor ? ` · ${a.actor}` : ""}${a.leido ? "" : " · Nuevo"}`));
    boton.append(iconoAviso(a.tipo), textos);
    li.appendChild(boton);
    listaAvisos.appendChild(li);
  });
  // Filtro: solo si hay alguno sin leer; al abrir, siempre "Todos"
  const sinLeer = avisos.filter((a) => !a.leido).length;
  $("#avisos-filtro").hidden = sinLeer === 0;
  $("#avisos-filtro-nuevos").textContent = `Sin leer (${sinLeer})`;
  soloSinLeer = false;
  aplicarFiltroAvisos();
  return avisos;
}

async function abrirAvisos() {
  const avisos = await pintarAvisos();
  if (!dialogoAvisos.open) dialogoAvisos.showModal();
  // Abrir la ventana = leer los avisos (se marcan en el servidor)
  const sinLeer = avisos.filter((a) => !a.leido).map((a) => a.id);
  if (sinLeer.length && navigator.onLine !== false) enLinea.marcarAvisosLeidos(sinLeer).catch(() => {});
}

botonAvisos.addEventListener("click", abrirAvisos);
estadoSync.addEventListener("click", async () => {
  if (!(await enLinea.estadoSincronizacion())?.conSesion) return abrirEntrar();
  abrirAvisos();
});
$("#cerrar-avisos").addEventListener("click", () => dialogoAvisos.close());

$("#lista-avisos").addEventListener("click", (evento) => {
  const boton = evento.target.closest("[data-ir]");
  if (!boton?.dataset.ir) return;
  dialogoAvisos.close();
  ir(boton.dataset.ir);
});

$("#lista-problemas").addEventListener("click", async (evento) => {
  const boton = evento.target.closest("[data-descartar]");
  if (!boton) return;
  if (!(await confirmar("En el celular quedará lo mismo que tiene el servidor.", { titulo: "¿Descartar este cambio?", aceptar: "Descartar", peligro: true }))) return;
  await enLinea.descartarOperacion(boton.dataset.descartar);
  pintarAvisos();
});

$("#sincronizar-ahora").addEventListener("click", async (evento) => {
  const boton = evento.currentTarget;
  boton.disabled = true;
  try {
    await enLinea.sincronizarAhora();
  } catch (error) {
    if (error.tipo === "sesion") return abrirEntrar();
    await (error.tipo === "sin-conexion"
      ? avisar("Se enviará solo cuando vuelva internet.", { titulo: "Sin conexión", tipo: "alerta" })
      : avisar(error.message, { titulo: "No se pudo enviar", tipo: "error" }));
  } finally {
    boton.disabled = false;
    pintarAvisos();
  }
});

/* =================== 4. PERFIL Y CERRAR SESIÓN =================== */
function abrirPerfil() {
  const perfil = usuarioActivo();
  if (!perfil) return abrirEntrar();
  pintarAvatar($("#avatar-perfil"), perfil.nombre, "");
  $("#perfil-titulo").textContent = perfil.nombre;
  $("#perfil-desde").textContent = `Usuario: ${perfil.usuario} · ${ROLES[perfil.rol] || perfil.rol}`;
  // Lo del modo local que aquí no aplica: editar o eliminar el perfil
  // (lo hace el administrador) y la copia de seguridad (todo queda en el servidor)
  $("#editar-perfil").hidden = true;
  $("#eliminar-perfil").hidden = true;
  $("#guardar-copia").closest("section").hidden = true;
  $("#abrir-subir").hidden = !hayDatosLocales();
  $("#cambiar-contrasena").hidden = false;
  // Los recordatorios de "registrar mi turno" son del auxiliar
  $('[data-recordatorio="turno"]').closest("section").hidden = esCoordinador(perfil);
  dialogoPerfil.showModal();
}
$("#boton-perfil").addEventListener("click", abrirPerfil);
$("#nav-perfil").addEventListener("click", abrirPerfil);
$("#nav-perfil-cv").addEventListener("click", abrirPerfil); // barra del coordinador
$("#cerrar-perfil").addEventListener("click", () => dialogoPerfil.close());
$("#cambiar-contrasena").addEventListener("click", () => {
  dialogoPerfil.close();
  pedirContrasenaPersonal({ usuario: usuarioActivo()?.usuario || "" });
});

// Cerrar sesión: primero se intenta enviar lo pendiente. Después se
// BORRA todo lo de esta persona en el celular, para que quien lo use
// después no vea nada.
$("#cerrar-sesion").addEventListener("click", async () => {
  if (cliente.haySesion() && navigator.onLine !== false) await enLinea.sincronizarAhora().catch(() => {});
  const estado = await enLinea.estadoSincronizacion();
  if (
    estado?.total &&
    !(await confirmar(`Tienes ${estado.total} registro(s) que NO se han enviado al servidor.\nSi cierras sesión ahora SE PIERDEN.`, { titulo: "¿Cerrar de todas formas?", aceptar: "Cerrar sesión", peligro: true }))
  ) return;
  const fotos = await enLinea.borrarDatosLocales();
  for (const id of fotos) await borrarFoto(id).catch(() => {});
  await cliente.cerrarSesion();
  usarPerfilEnLinea(null);
  avisosEnVivo(null);
  dialogoPerfil.close();
  await mostrarUsuario();
  abrirEntrar();
});
