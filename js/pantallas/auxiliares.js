/* =========================================================
   MIS AUXILIARES (panel del coordinador) · #coord/auxiliares
   =========================================================
   - Lista de los auxiliares a su cargo HOY, con el cumplimiento del mes
     actual y un buscador.
   - Agregar: crear la cuenta de un auxiliar nuevo (la app genera la
     contraseña) o reincorporar a uno que no tiene coordinador.
   - "Opciones" de cada auxiliar (una hoja con botones grandes):
       · Editar nombre (si se registró mal) → función rename_auxiliary
       · Celular
       · Contraseña temporal nueva (si la olvidó): al entrar, el auxiliar
         crea su contraseña personal (pantallas/contrasena.js)
       · Quitar de mi lista: sale de la lista y el coordinador deja de ver
         TODO lo suyo; su cuenta sigue activa y él conserva sus datos.
   - Celular (para mandarle mensajes por WhatsApp desde "Mejorar"):
     lo guarda la función set_auxiliary_phone (solo de SUS auxiliares).
   Todo lo de cuentas lo hace la Edge Function "gestion-auxiliares": la
   clave de administrador nunca está en la app. El servidor revisa que el
   auxiliar sea de este coordinador.
   ========================================================= */
import { cargarBandeja, turnosEntre, gestionarAuxiliares, guardarCelular, cambiarNombre, ESTADO_OT } from "../datos/supabase/coordinador.js";
import { normalizarCelular, mostrarCelular } from "../utilidades/celular.js";
import { cumplimientoMes } from "../servicios/cumplimiento.js";
import { formatoPorcentaje } from "../servicios/turnos.js";
import { usuarioActivo } from "../servicios/usuarios.js";
import { formatearFecha } from "../utilidades/fechas.js";
import { confirmar, pedirTexto, avisar, elegirAccion } from "../utilidades/dialogos.js";
import { mostrarMensaje } from "../utilidades/mensaje-breve.js";
import { $, crear } from "../utilidades/dom.js";

// Para buscar sin importar tildes ni mayúsculas: "Pérez" = "perez"
export const textoBuscable = (texto) =>
  String(texto || "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();

let auxiliares = []; // [{ perfil, r }] del mes actual
let cargado = false;
let filtroAux = ""; // 1.9.3: filtro rápido ("" = todos)

// 1.9.3: filtros rápidos con su número; solo se ven los que tienen a alguien
const FILTROS_AUX = {
  "bajo-meta": { texto: "Bajo la meta", cumple: ({ r }) => !r.sinRegistros && !r.cumple },
  cumplen: { texto: "Cumplen", cumple: ({ r }) => !r.sinRegistros && r.cumple },
  "sin-turnos": { texto: "Sin turnos", cumple: ({ r }) => r.sinRegistros },
  temporal: { texto: "Contraseña temporal", cumple: ({ perfil }) => perfil.must_change_password },
};

function rangoMesActual() {
  const hoy = new Date();
  const dos = (n) => String(n).padStart(2, "0");
  const [a, m] = [hoy.getFullYear(), hoy.getMonth()];
  const [a2, m2] = m === 11 ? [a + 1, 0] : [a, m + 1];
  return [`${a}-${dos(m + 1)}-01`, `${a2}-${dos(m2 + 1)}-01`];
}

function iniciales(nombre) {
  const partes = String(nombre).trim().split(/\s+/);
  return ((partes[0]?.[0] || "") + (partes[1]?.[0] || "")).toUpperCase();
}

/* ---------- 1. Traer y pintar ---------- */
// Mis auxiliares de HOY con su cumplimiento del mes actual (misma fórmula
// del tablero). También lo usa pantallas/mejorar.js.
//   → [{ perfil: { id, full_name, username, celular, ... }, r: cumplimientoMes(...) }]
export async function cumplimientoMesActual() {
  const [bandeja, turnos] = await Promise.all([cargarBandeja(usuarioActivo().id), turnosEntre(...rangoMesActual())]);
  return bandeja.perfiles.map((perfil) => {
    const deEste = turnos.filter((t) => t.auxiliary_id === perfil.id);
    const ots = deEste.flatMap((t) =>
      (t.work_orders || []).filter((o) => o.state === "activo").map((o) => ({ turnoId: t.id, estado: ESTADO_OT[o.status] || "pendiente" })),
    );
    return { perfil, r: cumplimientoMes(deEste.map((t) => ({ id: t.id, cuadrado: t.result === "cuadrada" })), ots) };
  });
}

export async function pintarAuxiliares() {
  const error = $("#aux-error");
  try {
    auxiliares = await cumplimientoMesActual();
    cargado = true;
    error.hidden = true;
  } catch (e) {
    error.textContent = e.tipo === "sin-conexion" ? "Sin conexión. Para ver y gestionar auxiliares necesitas internet." : e.message;
    error.hidden = false;
    if (!cargado) return;
  }
  pintarLista();
}

function pintarLista() {
  const busqueda = textoBuscable($("#aux-buscar").value.trim());
  const buscados = auxiliares.filter(
    ({ perfil }) => !busqueda || textoBuscable(`${perfil.full_name} ${perfil.username}`).includes(busqueda),
  );
  if (filtroAux && !buscados.some(FILTROS_AUX[filtroAux].cumple)) filtroAux = "";
  const visibles = filtroAux ? buscados.filter(FILTROS_AUX[filtroAux].cumple) : buscados;
  const caja = $("#aux-filtros");
  caja.innerHTML = "";
  const chip = (clave, texto, n) => {
    const b = crear("button", `chip-rapido${clave === "bajo-meta" ? " chip-rapido-urgente" : ""}`);
    b.type = "button";
    b.dataset.filtroAux = clave;
    b.setAttribute("aria-pressed", String(filtroAux === clave));
    b.append(crear("span", "", texto), crear("strong", "", String(n)));
    caja.appendChild(b);
  };
  chip("", "Todos", buscados.length);
  for (const [clave, f] of Object.entries(FILTROS_AUX)) {
    const n = buscados.filter(f.cumple).length;
    if (n) chip(clave, f.texto, n);
  }
  caja.hidden = auxiliares.length === 0;
  const conDatos = auxiliares.filter((a) => !a.r.sinRegistros);
  $("#aux-titulo").textContent = `Mis auxiliares (${auxiliares.length})`;
  $("#aux-resumen").textContent = auxiliares.length
    ? `Este mes: ${conDatos.filter((a) => a.r.cumple).length} de ${conDatos.length} con registros cumplen la meta.`
    : "";

  const lista = $("#aux-lista");
  lista.innerHTML = "";
  if (!auxiliares.length) {
    lista.appendChild(crear("li", "historial-vacio", 'Todavía no tienes auxiliares. Toca "+ Agregar" para crear la primera cuenta.'));
    return;
  }
  if (!visibles.length) {
    lista.appendChild(crear("li", "historial-vacio", "Nadie coincide con la búsqueda."));
    return;
  }
  for (const { perfil, r } of visibles) {
    const li = crear("li", "aux-item");
    li.dataset.id = perfil.id;
    const avatar = crear("span", "avatar aux-avatar", iniciales(perfil.full_name));
    avatar.setAttribute("aria-hidden", "true");
    const textos = crear("div", "aux-textos");
    textos.append(
      crear("strong", "aux-nombre", perfil.full_name),
      crear("small", "", `@${perfil.username}${perfil.desde ? ` · desde ${formatearFecha(perfil.desde)}` : ""}`),
      crear("small", `aux-celular${perfil.celular ? "" : " sin-celular"}`, perfil.celular ? `Cel. ${mostrarCelular(perfil.celular)}` : "Sin celular registrado"),
    );
    // Todavía no entra a crear su contraseña personal
    if (perfil.must_change_password) textos.appendChild(crear("span", "aux-chip", "Contraseña temporal"));
    const porcentaje = crear("span", "aux-porcentaje" + (r.sinRegistros ? "" : r.cumple ? " verde" : " rojo"));
    porcentaje.append(
      crear("strong", "", r.sinRegistros ? "—" : formatoPorcentaje(r.porcentaje)),
      crear("small", "", r.sinRegistros ? "sin turnos" : `${r.total} turnos`),
    );
    porcentaje.title = r.sinRegistros ? "Sin registros este mes" : `Cumplimiento del mes: ${r.total} turnos`;
    const fila = crear("div", "aux-fila");
    fila.append(avatar, textos, porcentaje);

    const acciones = crear("div", "aux-acciones");
    const boton = (texto, accion, clase = "boton-secundario") => {
      const b = crear("button", clase, texto);
      b.type = "button";
      b.dataset.accion = accion;
      b.setAttribute("aria-label", `${texto} de ${perfil.full_name}`);
      return b;
    };
    acciones.append(boton("Ver sus OT", "ver"), boton("Opciones", "opciones"));
    li.append(fila, acciones);
    lista.appendChild(li);
  }
}

$("#aux-buscar").addEventListener("input", pintarLista);
$("#aux-filtros").addEventListener("click", (evento) => {
  const boton = evento.target.closest("[data-filtro-aux]");
  if (!boton) return;
  filtroAux = boton.dataset.filtroAux;
  pintarLista();
});

/* ---------- 2. Usuario y contraseña (se muestran UNA vez) ---------- */
const dialogoCredenciales = $("#dialogo-credenciales");
function mostrarCredenciales({ titulo, texto, usuario, contrasena }) {
  $("#credenciales-titulo").textContent = titulo;
  $("#credenciales-texto").textContent = texto;
  $("#credenciales-usuario").textContent = usuario;
  $("#credenciales-contrasena").textContent = contrasena;
  $("#credenciales-copiar").textContent = "Copiar";
  dialogoCredenciales.showModal();
}
$("#credenciales-copiar").addEventListener("click", async (evento) => {
  const boton = evento.currentTarget;
  const texto = `Usuario: ${$("#credenciales-usuario").textContent}\nContraseña: ${$("#credenciales-contrasena").textContent}`;
  try {
    await navigator.clipboard.writeText(texto);
    boton.textContent = "¡Copiado!";
  } catch {
    boton.textContent = "No se pudo copiar";
  }
});
// Al cerrar, la contraseña se borra de la pantalla
dialogoCredenciales.addEventListener("close", () => {
  $("#credenciales-contrasena").textContent = "";
});
$("#credenciales-listo").addEventListener("click", () => dialogoCredenciales.close());

const mensajeDe = (e) => (e.tipo === "sin-conexion" ? "Sin conexión. Necesitas internet para esto." : e.message);

/* ---------- 3. Acciones de cada auxiliar ---------- */
$("#aux-lista").addEventListener("click", async (evento) => {
  const boton = evento.target.closest("[data-accion]");
  if (!boton) return;
  const item = auxiliares.find((a) => a.perfil.id === boton.closest(".aux-item").dataset.id);
  if (!item) return;
  const { perfil } = item;

  if (boton.dataset.accion === "ver") {
    document.dispatchEvent(new CustomEvent("ver-ot-de", { detail: perfil.id }));
    return;
  }
  const accion = await elegirAccion({
    titulo: perfil.full_name,
    texto: `@${perfil.username}`,
    opciones: [
      { valor: "nombre", texto: "Editar nombre", detalle: "Si se registró mal" },
      { valor: "celular", texto: perfil.celular ? "Cambiar celular" : "Agregar celular", detalle: "Para enviarle mensajes por WhatsApp" },
      { valor: "contrasena", texto: "Contraseña temporal nueva", detalle: "Si olvidó la suya. Al entrar crea una personal" },
      { valor: "quitar", texto: "Quitar de mi lista", detalle: "Dejas de ver sus datos. Él conserva los suyos", peligro: true },
    ],
  });
  if (!accion) return;
  boton.disabled = true;
  try {
    await ACCIONES[accion](perfil);
  } finally {
    boton.disabled = false;
  }
});

const ACCIONES = {
  async nombre(perfil) {
    const texto = await pedirTexto("Corrige el nombre completo. Se actualiza en tu panel y en la app del auxiliar.", {
      titulo: "Editar nombre",
      etiqueta: "Nombre completo",
      valor: perfil.full_name,
      aceptar: "Guardar",
    });
    if (texto === null) return;
    const nombre = texto.trim().replace(/\s+/g, " ");
    if (nombre === perfil.full_name) return;
    if (nombre.length < 2 || nombre.length > 120) {
      avisar("Escribe el nombre completo (de 2 a 120 letras).", { titulo: "Nombre no válido", tipo: "alerta" });
      return;
    }
    try {
      await cambiarNombre(perfil.id, nombre);
      mostrarMensaje("Nombre guardado");
      await pintarAuxiliares();
    } catch (e) {
      avisar(mensajeDe(e), { titulo: "No se pudo guardar", tipo: "error" });
    }
  },

  async celular(perfil) {
    const texto = await pedirTexto(
      `Celular de ${perfil.full_name} para enviarle mensajes por WhatsApp. Déjalo vacío para quitarlo.`,
      { titulo: "Celular del auxiliar", etiqueta: "Celular", valor: mostrarCelular(perfil.celular).replace(/\s/g, ""), aceptar: "Guardar", inputmode: "tel" },
    );
    if (texto === null) return;
    const celular = normalizarCelular(texto);
    if (celular === null) {
      avisar("Escríbelo así: 0991234567 (10 números).", { titulo: "Celular no válido", tipo: "alerta" });
      return;
    }
    try {
      await guardarCelular(perfil.id, celular);
      mostrarMensaje(celular ? "Celular guardado" : "Celular quitado");
      await pintarAuxiliares();
    } catch (e) {
      avisar(mensajeDe(e), { titulo: "No se pudo guardar", tipo: "error" });
    }
  },

  async contrasena(perfil) {
    const si = await confirmar(
      `Se creará una contraseña temporal para ${perfil.full_name} (@${perfil.username}). La anterior deja de funcionar. Al entrar con ella, la app le pedirá crear su contraseña personal.`,
      { titulo: "¿Contraseña temporal nueva?", aceptar: "Generar" },
    );
    if (!si) return;
    try {
      const r = await gestionarAuxiliares("contrasena", { auxiliarId: perfil.id });
      mostrarCredenciales({
        titulo: "Contraseña temporal",
        texto: `Entrégasela a ${perfil.full_name}. Al entrar, la app le pedirá crear su contraseña personal.`,
        usuario: r.usuario,
        contrasena: r.contrasena,
      });
      pintarAuxiliares();
    } catch (e) {
      avisar(mensajeDe(e), { titulo: "No se pudo cambiar", tipo: "error" });
    }
  },

  async quitar(perfil) {
    const motivo = await pedirTexto(
      `${perfil.full_name} saldrá de tu lista y dejarás de ver sus turnos, OT y avisos. Su cuenta NO se borra: puede seguir entrando a su app y ver todo lo que registró. Lo puedes reincorporar después.`,
      { titulo: "Quitar de mi lista", etiqueta: "Motivo (ej: renunció, cambio de equipo)", aceptar: "Quitar" },
    );
    if (motivo === null) return;
    if (motivo.trim().length < 3) {
      avisar("Escribe el motivo (al menos 3 letras).", { titulo: "Falta el motivo", tipo: "alerta" });
      return;
    }
    try {
      await gestionarAuxiliares("quitar", { auxiliarId: perfil.id, motivo: motivo.trim() });
      mostrarMensaje(`${perfil.full_name.split(" ")[0]} salió de tu lista`);
      await pintarAuxiliares();
    } catch (e) {
      avisar(mensajeDe(e), { titulo: "No se pudo quitar", tipo: "error" });
    }
  },
};

/* ---------- 4. Agregar: cuenta nueva o reincorporar ---------- */
const dialogoAgregar = $("#dialogo-agregar-aux");
const formNuevo = $("#form-aux-nuevo");
let usuarioTocado = false; // si la persona escribió el usuario, no se sugiere otro

function errorEn(id, mensaje) {
  $(id).textContent = mensaje || "";
  $(id).hidden = !mensaje;
}

// Sugerencia: primera letra del nombre + segunda palabra ("Ana Pérez" → "aperez")
function sugerirUsuario(nombre) {
  const p = textoBuscable(nombre).replace(/[^a-z\s]/g, "").trim().split(/\s+/).filter(Boolean);
  if (!p.length) return "";
  return ((p[0][0] || "") + (p[1] || p[0].slice(1))).slice(0, 40);
}

function cambiarModo() {
  const reinc = dialogoAgregar.querySelector("[name=modoAgregar]:checked").value === "reincorporar";
  formNuevo.hidden = reinc;
  $("#aux-reincorporar").hidden = !reinc;
  if (reinc) pintarDisponibles();
}

$("#aux-agregar").addEventListener("click", () => {
  formNuevo.reset();
  usuarioTocado = false;
  errorEn("#aux-nuevo-error", "");
  dialogoAgregar.querySelector("[name=modoAgregar][value=nuevo]").checked = true;
  cambiarModo();
  dialogoAgregar.showModal();
  formNuevo.elements.nombre.focus();
});
dialogoAgregar.querySelectorAll("[name=modoAgregar]").forEach((r) => r.addEventListener("change", cambiarModo));
dialogoAgregar.querySelectorAll("[data-cerrar]").forEach((b) => b.addEventListener("click", () => dialogoAgregar.close()));

formNuevo.elements.nombre.addEventListener("input", () => {
  if (!usuarioTocado) formNuevo.elements.usuario.value = sugerirUsuario(formNuevo.elements.nombre.value);
});
formNuevo.elements.usuario.addEventListener("input", () => {
  usuarioTocado = true;
  formNuevo.elements.usuario.value = formNuevo.elements.usuario.value.toLowerCase().replace(/\s/g, "");
});

formNuevo.addEventListener("submit", async (evento) => {
  evento.preventDefault();
  const nombre = formNuevo.elements.nombre.value.trim().replace(/\s+/g, " ");
  const usuario = formNuevo.elements.usuario.value.trim().toLowerCase();
  if (nombre.length < 2) return errorEn("#aux-nuevo-error", "Escribe el nombre completo.");
  if (!/^[a-z0-9._-]{3,40}$/.test(usuario)) {
    return errorEn("#aux-nuevo-error", "El usuario debe tener de 3 a 40 letras minúsculas o números, sin espacios ni tildes.");
  }
  errorEn("#aux-nuevo-error", "");
  const boton = $("#aux-crear");
  boton.disabled = true;
  boton.textContent = "Creando…";
  try {
    const r = await gestionarAuxiliares("crear", { nombre, usuario });
    dialogoAgregar.close();
    mostrarCredenciales({
      titulo: "Cuenta creada",
      texto: `${r.nombre} ya está en tu lista. Entrégale estos datos: la contraseña es temporal y al entrar la app le pedirá crear la suya.`,
      usuario: r.usuario,
      contrasena: r.contrasena,
    });
    pintarAuxiliares();
  } catch (e) {
    errorEn("#aux-nuevo-error", mensajeDe(e));
  } finally {
    boton.disabled = false;
    boton.textContent = "Crear cuenta";
  }
});

async function pintarDisponibles() {
  const lista = $("#aux-disponibles");
  lista.innerHTML = "";
  lista.appendChild(crear("li", "historial-vacio", "Buscando…"));
  errorEn("#aux-reinc-error", "");
  let disponibles = [];
  try {
    disponibles = (await gestionarAuxiliares("disponibles")).auxiliares || [];
  } catch (e) {
    lista.innerHTML = "";
    return errorEn("#aux-reinc-error", mensajeDe(e));
  }
  lista.innerHTML = "";
  if (!disponibles.length) {
    lista.appendChild(crear("li", "historial-vacio", "No hay auxiliares sin coordinador."));
    return;
  }
  for (const a of disponibles) {
    const li = crear("li", "aux-item");
    const textos = crear("div", "aux-textos");
    textos.append(crear("strong", "", a.full_name), crear("small", "", `@${a.username}${a.active ? "" : " · desactivado"}`));
    const boton = crear("button", "boton-secundario", "Reincorporar");
    boton.type = "button";
    boton.addEventListener("click", async () => {
      if (!(await confirmar(`${a.full_name} pasará a tu lista y su cuenta se activa de nuevo.`, { titulo: "¿Reincorporar?", aceptar: "Reincorporar" }))) return;
      boton.disabled = true;
      try {
        await gestionarAuxiliares("reincorporar", { auxiliarId: a.id });
        dialogoAgregar.close();
        mostrarMensaje(`${a.full_name.split(" ")[0]} está de nuevo en tu lista`);
        pintarAuxiliares();
      } catch (e) {
        boton.disabled = false;
        errorEn("#aux-reinc-error", mensajeDe(e));
      }
    });
    const fila = crear("div", "aux-fila");
    fila.append(textos, boton);
    li.appendChild(fila);
    lista.appendChild(li);
  }
}
