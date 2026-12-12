/* =========================================================
   CLIENTE DE SUPABASE (sin librerías)
   =========================================================
   Habla con Supabase usando fetch(), igual que el resto de la app usa
   JavaScript puro. Dos partes:
     1. SESIÓN: iniciar sesión con usuario y contraseña, renovarla sola
        antes de que venza y cerrarla.
     2. DATOS: leer, insertar, actualizar y llamar funciones (RPC).
   Cada error se clasifica para que la cola de envíos sepa qué hacer:
     error.tipo = "sin-conexion" | "servidor" → reintentar más tarde
                  "sesion"                    → volver a iniciar sesión
                  "rechazado"                 → la base de datos dijo que no
                                                (regla de negocio o permiso)
   ========================================================= */
import { URL_SUPABASE, CLAVE_PUBLICA_SUPABASE, DOMINIO_USUARIOS } from "../../config.js";

const CLAVE_SESION = "pwa-control-sesion";
const MARGEN_RENOVAR_MS = 60 * 1000; // renovar si vence en menos de 1 minuto

/* ---------- Errores ---------- */
export class ErrorSupabase extends Error {
  constructor(mensaje, tipo, estado = 0, codigo = "") {
    super(mensaje);
    this.tipo = tipo;
    this.estado = estado; // código HTTP (0 = sin respuesta)
    this.codigo = codigo; // código de Postgres, ej "42501" (sin permiso)
  }
  get reintentable() {
    return this.tipo === "sin-conexion" || this.tipo === "servidor";
  }
}

// fetch con manejo de "sin internet": fetch lanza TypeError si no hay red
async function llamar(url, opciones) {
  try {
    return await fetch(url, opciones);
  } catch {
    throw new ErrorSupabase("Sin conexión con el servidor.", "sin-conexion");
  }
}

// Convierte una respuesta con error en un ErrorSupabase con mensaje claro
async function errorDeRespuesta(respuesta) {
  let cuerpo = {};
  try {
    cuerpo = await respuesta.json();
  } catch {
    /* sin cuerpo JSON */
  }
  const mensaje = cuerpo.message || cuerpo.msg || cuerpo.error_description || cuerpo.error || `Error ${respuesta.status}`;
  const estado = respuesta.status;
  let tipo = "rechazado";
  if (estado >= 500 || estado === 429 || estado === 408) tipo = "servidor";
  else if (estado === 401) tipo = "sesion";
  return new ErrorSupabase(mensaje, tipo, estado, String(cuerpo.error_code || cuerpo.code || ""));
}

/* =================== 1. SESIÓN =================== */
// { access_token, refresh_token, expires_at (ms), usuarioId }
let sesion = leerSesion();
let renovando = null; // promesa en curso (evita renovar dos veces a la vez)

function leerSesion() {
  try {
    const texto = localStorage.getItem(CLAVE_SESION);
    return texto ? JSON.parse(texto) : null;
  } catch {
    return null;
  }
}

function guardarSesion(datos) {
  sesion = datos
    ? {
        access_token: datos.access_token,
        refresh_token: datos.refresh_token,
        // expires_in viene en segundos
        expires_at: Date.now() + Number(datos.expires_in || 3600) * 1000,
        usuarioId: datos.user?.id || sesion?.usuarioId || null,
      }
    : null;
  if (sesion) localStorage.setItem(CLAVE_SESION, JSON.stringify(sesion));
  else localStorage.removeItem(CLAVE_SESION);
}

export const haySesion = () => Boolean(sesion?.refresh_token);
export const usuarioDeSesion = () => sesion?.usuarioId || null;

// "  MTorres " → "mtorres@pwa-control.invalid"
export function correoDeUsuario(usuario) {
  return `${String(usuario || "").trim().toLowerCase()}@${DOMINIO_USUARIOS}`;
}

async function pedirToken(tipo, cuerpo) {
  const respuesta = await llamar(`${URL_SUPABASE}/auth/v1/token?grant_type=${tipo}`, {
    method: "POST",
    headers: { apikey: CLAVE_PUBLICA_SUPABASE, "Content-Type": "application/json" },
    body: JSON.stringify(cuerpo),
  });
  if (!respuesta.ok) {
    const error = await errorDeRespuesta(respuesta);
    // 400 en el login = usuario o contraseña incorrectos
    if (respuesta.status === 400) error.tipo = "sesion";
    throw error;
  }
  return respuesta.json();
}

export async function iniciarSesion(usuario, contrasena) {
  try {
    guardarSesion(await pedirToken("password", { email: correoDeUsuario(usuario), password: contrasena }));
  } catch (error) {
    if (error.tipo === "sesion") throw new ErrorSupabase("Usuario o contraseña incorrectos.", "sesion", error.estado);
    throw error;
  }
  return usuarioDeSesion();
}

async function renovarSesion() {
  if (!renovando) {
    renovando = pedirToken("refresh_token", { refresh_token: sesion.refresh_token })
      .then(guardarSesion)
      .catch((error) => {
        // Si el servidor rechaza la renovación, la sesión ya no sirve.
        // Sin internet se conserva: se vuelve a intentar más tarde.
        if (error.tipo === "sesion" || error.tipo === "rechazado") guardarSesion(null);
        throw error;
      })
      .finally(() => (renovando = null));
  }
  return renovando;
}

// Token válido para usar ya (lo renueva si está por vencer)
async function tokenVigente() {
  if (!haySesion()) throw new ErrorSupabase("Inicia sesión para continuar.", "sesion", 401);
  if (Date.now() > sesion.expires_at - MARGEN_RENOVAR_MS) await renovarSesion();
  return sesion.access_token;
}

// Para la conexión en vivo (tiempo-real.js): el token vigente
export const tokenActual = () => tokenVigente();

// Cerrar sesión: se avisa al servidor si hay internet, y se borra la
// sesión de este celular pase lo que pase.
export async function cerrarSesion() {
  const token = sesion?.access_token;
  guardarSesion(null);
  if (!token) return;
  try {
    await fetch(`${URL_SUPABASE}/auth/v1/logout`, {
      method: "POST",
      headers: { apikey: CLAVE_PUBLICA_SUPABASE, Authorization: `Bearer ${token}` },
    });
  } catch {
    /* sin internet: el token vence solo */
  }
}

// Poner una contraseña PERSONAL (la persona con su sesión abierta).
// Los mensajes de Supabase se traducen para la persona.
export async function cambiarContrasena(nueva) {
  const token = await tokenVigente();
  const respuesta = await llamar(`${URL_SUPABASE}/auth/v1/user`, {
    method: "PUT",
    headers: { apikey: CLAVE_PUBLICA_SUPABASE, Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    body: JSON.stringify({ password: nueva }),
  });
  if (respuesta.ok) return;
  const error = await errorDeRespuesta(respuesta);
  if (error.codigo === "same_password" || /different from the old/i.test(error.message)) {
    error.message = "La contraseña nueva tiene que ser distinta a la temporal.";
  } else if (error.codigo === "weak_password" || /at least|weak|characters/i.test(error.message)) {
    error.message = "Esa contraseña es muy débil. Usa al menos 8 caracteres, con letras y números.";
  } else if (error.tipo === "sesion") {
    error.message = "Tu sesión venció: vuelve a entrar con la contraseña temporal.";
  }
  throw error;
}

/* =================== 2. DATOS (API REST) =================== */
// Pedido autenticado. Si el token venció justo ahora (401), se renueva
// una vez y se repite.
async function pedir(metodo, ruta, { cuerpo, preferencias } = {}, repetido = false) {
  const token = await tokenVigente();
  const respuesta = await llamar(`${URL_SUPABASE}${ruta}`, {
    method: metodo,
    headers: {
      apikey: CLAVE_PUBLICA_SUPABASE,
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
      ...(preferencias ? { Prefer: preferencias } : {}),
    },
    body: cuerpo === undefined ? undefined : JSON.stringify(cuerpo),
  });
  if (respuesta.status === 401 && !repetido) {
    await renovarSesion();
    return pedir(metodo, ruta, { cuerpo, preferencias }, true);
  }
  if (!respuesta.ok) throw await errorDeRespuesta(respuesta);
  if (respuesta.status === 204) return null;
  const texto = await respuesta.text();
  return texto ? JSON.parse(texto) : null;
}

// Leer. "consulta" usa la sintaxis de Supabase (PostgREST):
//   leer("shifts", "select=*&shift_date=gte.2026-12-01&order=shift_date.desc")
export function leer(tabla, consulta = "select=*") {
  return pedir("GET", `/rest/v1/${tabla}?${consulta}`);
}

// Insertar UNA fila que ya trae su id (UUID del celular).
// "ignore-duplicates": si la fila ya existe (el envío anterior llegó pero
// se perdió la respuesta) NO se crea otra y no es error → sin duplicados.
// Devuelve la fila creada, o null si ya existía.
export async function insertar(tabla, fila) {
  const filas = await pedir("POST", `/rest/v1/${tabla}?on_conflict=id`, {
    cuerpo: fila,
    preferencias: "return=representation,resolution=ignore-duplicates",
  });
  return filas?.[0] ?? null;
}

// Actualizar con control de versión: solo cambia si la fila sigue en la
// versión que se leyó. Devuelve la fila nueva, o null si hubo CONFLICTO
// (alguien la cambió antes, o ya no es visible para este usuario).
export async function actualizar(tabla, id, versionLeida, cambios) {
  const filas = await pedir(
    "PATCH",
    `/rest/v1/${tabla}?id=eq.${encodeURIComponent(id)}&version=eq.${Number(versionLeida)}`,
    { cuerpo: cambios, preferencias: "return=representation" },
  );
  return filas?.[0] ?? null;
}

// Actualizar SIN control de versión (solo para notificaciones: marcar
// leídas). "consulta" filtra las filas, ej: "id=in.(a,b)"
export function modificar(tabla, consulta, cambios) {
  return pedir("PATCH", `/rest/v1/${tabla}?${consulta}`, { cuerpo: cambios, preferencias: "return=minimal" });
}

// Llamar una función de la base de datos, ej. review_work_order
export function rpc(funcion, argumentos = {}) {
  return pedir("POST", `/rest/v1/rpc/${funcion}`, { cuerpo: argumentos });
}

// Llamar una Edge Function (código que corre en el servidor de Supabase),
// ej. "gestion-auxiliares". Va con la sesión de la persona.
export function funcionServidor(nombre, cuerpo = {}) {
  return pedir("POST", `/functions/v1/${nombre}`, { cuerpo });
}
