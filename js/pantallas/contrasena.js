/* =========================================================
   CONTRASEÑA PERSONAL (solo en línea) · lo usa pantallas/sesion.js
   =========================================================
   El coordinador entrega una contraseña TEMPORAL (cuenta nueva o
   "contraseña temporal nueva"). Al entrar con ella, la base de datos
   marca profiles.must_change_password y aquí se pide crear una personal
   antes de usar la app (no se puede cerrar la ventana).
   También se abre a voluntad desde Perfil → "Cambiar mi contraseña".

   1. Supabase Auth cambia la contraseña (cliente.cambiarContrasena).
   2. La función password_changed() quita la marca.
   La contraseña nunca se guarda en el celular.
   ========================================================= */
import { cambiarContrasena, rpc } from "../datos/supabase/cliente.js";
import { mostrarMensaje } from "../utilidades/mensaje-breve.js";

const $ = (selector) => document.querySelector(selector);
const dialogo = $("#dialogo-contrasena");
const form = $("#form-contrasena");
const error = $("#contrasena-error");

let obligatoria = false;
let alTerminar = null;

// Reglas mínimas (Supabase revisa las suyas además)
export function reglasContrasena(nueva, repetir) {
  return {
    largo: nueva.length >= 8,
    letra: /\p{L}/u.test(nueva),
    numero: /\d/.test(nueva),
    igual: nueva.length > 0 && nueva === repetir,
  };
}

function pintarReglas() {
  const r = reglasContrasena(form.elements.nueva.value, form.elements.repetir.value);
  document.querySelectorAll("#contrasena-reglas [data-regla]").forEach((li) => li.classList.toggle("cumplida", r[li.dataset.regla]));
  return Object.values(r).every(Boolean);
}

function mostrarError(texto) {
  error.textContent = texto || "";
  error.hidden = !texto;
}

// obligatoria = true: entró con contraseña temporal (no se puede cancelar)
// → promesa que se cumple cuando la contraseña quedó cambiada (o se canceló)
export function pedirContrasenaPersonal({ obligatoria: obliga = false, usuario = "" } = {}) {
  obligatoria = obliga;
  form.reset();
  form.elements.usuario.value = usuario;
  form.elements.nueva.type = form.elements.repetir.type = "password";
  $("#contrasena-titulo").textContent = obliga ? "Crea tu contraseña personal" : "Cambiar mi contraseña";
  $("#contrasena-texto").textContent = obliga
    ? "Entraste con una contraseña temporal. Crea una que solo tú conozcas: desde ahora entrarás con ella."
    : "Escribe tu contraseña nueva. Desde ahora entrarás con ella.";
  $("#contrasena-cancelar").hidden = obliga;
  form.querySelector(".ventana-botones").classList.toggle("ventana-botones-uno", obliga);
  mostrarError("");
  pintarReglas();
  if (!dialogo.open) dialogo.showModal();
  form.elements.nueva.focus();
  return new Promise((resolver) => (alTerminar = resolver));
}

function terminar(cambiada) {
  const resolver = alTerminar;
  alTerminar = null; // antes de cerrar: así "close" no la vuelve a abrir
  if (dialogo.open) dialogo.close();
  resolver?.(cambiada);
}

// Esc / "atrás": solo se puede cerrar si no es obligatoria
dialogo.addEventListener("cancel", (evento) => {
  evento.preventDefault();
  if (!obligatoria) terminar(false);
});
$("#contrasena-cancelar").addEventListener("click", () => terminar(false));
// Chrome deja cerrar a la fuerza una ventana si se insiste con Esc/atrás
// (aunque "cancel" esté bloqueado): si era obligatoria, se vuelve a abrir.
dialogo.addEventListener("close", () => {
  if (obligatoria && alTerminar) dialogo.showModal();
});

form.addEventListener("input", () => {
  pintarReglas();
  mostrarError("");
});
form.elements.ver.addEventListener("change", (evento) => {
  const tipo = evento.target.checked ? "text" : "password";
  form.elements.nueva.type = form.elements.repetir.type = tipo;
});

form.addEventListener("submit", async (evento) => {
  evento.preventDefault();
  const nueva = form.elements.nueva.value;
  const r = reglasContrasena(nueva, form.elements.repetir.value);
  if (!r.largo || !r.letra || !r.numero) return mostrarError("Usa al menos 8 caracteres, con letras y números.");
  if (!r.igual) return mostrarError("Las dos contraseñas no coinciden.");
  const boton = $("#contrasena-guardar");
  boton.disabled = true;
  boton.textContent = "Guardando…";
  try {
    await cambiarContrasena(nueva);
    // Si quitar la marca falla, se vuelve a pedir la próxima vez: no es grave
    await rpc("password_changed").catch(() => {});
    form.reset();
    terminar(true);
    mostrarMensaje("Contraseña guardada");
  } catch (e) {
    mostrarError(e.tipo === "sin-conexion" ? "Sin conexión. Para cambiar la contraseña necesitas internet." : e.message);
  } finally {
    boton.disabled = false;
    boton.textContent = "Guardar";
  }
});
