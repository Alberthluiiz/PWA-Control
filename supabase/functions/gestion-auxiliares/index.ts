// =========================================================
// Edge Function "gestion-auxiliares"
// =========================================================
// El coordinador gestiona a SUS auxiliares desde la app:
//   crear        { nombre, usuario }      → { usuario, nombre, contrasena }
//   contrasena   { auxiliarId }           → { usuario, contrasena }  (temporal: al entrar pone la suya)
//   quitar       { auxiliarId, motivo }   → { ok }   (sale de la lista; su cuenta sigue activa)
//   reincorporar { auxiliarId }           → { ok }
//   disponibles  {}                       → { auxiliares: [...] } sin coordinador
//
// Seguridad:
// - La clave de administrador (SUPABASE_SERVICE_ROLE_KEY) la pone Supabase
//   en el servidor: NUNCA viaja a la app ni está en el repositorio.
// - Quién pide se sabe por SU sesión (token), no por lo que mande.
// - Las reglas (coordinador activo, auxiliar a su cargo) las revisan las
//   funciones SQL staff_* (migración 20261211000006), que además anotan
//   todo en la auditoría.
// - Las contraseñas se generan aquí, se devuelven UNA vez y no se guardan.
// =========================================================
import { createClient } from "npm:@supabase/supabase-js@2";

const ORIGENES = new Set([
  "https://pwa-control-gestion-de-transacciones.netlify.app",
  "http://127.0.0.1:8765", // pruebas en la computadora
  "http://localhost:8765",
]);
const DOMINIO = "pwa-control.invalid"; // usuario → usuario@pwa-control.invalid

const admin = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, {
  auth: { persistSession: false, autoRefreshToken: false },
});

function cabeceras(origen: string | null) {
  return {
    "Access-Control-Allow-Origin": origen && ORIGENES.has(origen) ? origen : "https://pwa-control-gestion-de-transacciones.netlify.app",
    "Access-Control-Allow-Headers": "authorization, apikey, content-type",
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    "Vary": "Origin",
    "Content-Type": "application/json",
    "Cache-Control": "no-store",
  };
}

// Contraseña temporal: "Xxxxxx-0000" (sin letras que se confunden: l, o, i)
function generarContrasena(): string {
  const letras = "abcdefghjkmnpqrstuvwxyz";
  const numeros = "23456789";
  const al = (texto: string) => {
    const limite = 256 - (256 % texto.length); // sin sesgo
    const b = new Uint8Array(1);
    do crypto.getRandomValues(b); while (b[0] >= limite);
    return texto[b[0] % texto.length];
  };
  let c = al(letras).toUpperCase();
  for (let i = 0; i < 5; i++) c += al(letras);
  c += "-";
  for (let i = 0; i < 4; i++) c += al(numeros);
  return c;
}

class Problema extends Error {
  constructor(mensaje: string, public estado = 400) {
    super(mensaje);
  }
}

// Las funciones SQL avisan con "raise exception": ese texto es para la persona
async function sql(nombre: string, args: Record<string, unknown>) {
  const { data, error } = await admin.rpc(nombre, args);
  if (error) throw new Problema(error.message || "No se pudo completar");
  return data;
}

const esUuid = (v: unknown) => typeof v === "string" && /^[0-9a-f-]{36}$/i.test(v);

Deno.serve(async (req) => {
  const h = cabeceras(req.headers.get("Origin"));
  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: h });
  const responder = (cuerpo: unknown, estado = 200) => new Response(JSON.stringify(cuerpo), { status: estado, headers: h });
  if (req.method !== "POST") return responder({ error: "Método no permitido" }, 405);

  try {
    // 1. ¿Quién pide? (por su sesión)
    const token = (req.headers.get("Authorization") || "").replace(/^Bearer\s+/i, "");
    if (!token) throw new Problema("Inicia sesión", 401);
    const { data: quien, error: errorSesion } = await admin.auth.getUser(token);
    if (errorSesion || !quien?.user) throw new Problema("Tu sesión venció: vuelve a entrar", 401);
    const actor = quien.user.id;

    const cuerpo = await req.json().catch(() => ({}));
    const accion = String(cuerpo.accion || "");

    // 2. Hacer lo pedido
    if (accion === "disponibles") {
      const auxiliares = await sql("staff_available_auxiliaries", { p_actor: actor });
      return responder({ auxiliares });
    }

    if (accion === "crear") {
      const nombre = String(cuerpo.nombre || "").trim().replace(/\s+/g, " ");
      const usuario = String(cuerpo.usuario || "").trim().toLowerCase();
      if (nombre.length < 2 || nombre.length > 120) throw new Problema("Escribe el nombre completo");
      if (!/^[a-z0-9._-]{3,40}$/.test(usuario)) {
        throw new Problema("El usuario debe tener de 3 a 40 letras o números, sin espacios ni tildes");
      }
      // Revisar el permiso ANTES de crear nada
      await sql("staff_available_auxiliaries", { p_actor: actor });
      const contrasena = generarContrasena();
      const { data: creado, error } = await admin.auth.admin.createUser({
        email: `${usuario}@${DOMINIO}`,
        password: contrasena,
        email_confirm: true,
      });
      if (error || !creado?.user) {
        const repetido = /already|registered|exists/i.test(error?.message || "");
        throw new Problema(repetido ? `El usuario "${usuario}" ya existe: elige otro` : "No se pudo crear la cuenta");
      }
      try {
        await sql("staff_register_auxiliary", { p_actor: actor, p_aux: creado.user.id, p_username: usuario, p_full_name: nombre });
      } catch (e) {
        // Sin perfil la cuenta no sirve: se quita el acceso recién creado
        await admin.auth.admin.deleteUser(creado.user.id).catch(() => {});
        const repetido = /duplicate|unique/i.test((e as Error).message);
        throw new Problema(repetido ? `El usuario "${usuario}" ya existe: elige otro` : (e as Error).message);
      }
      return responder({ usuario, nombre, contrasena });
    }

    if (!esUuid(cuerpo.auxiliarId)) throw new Problema("Falta el auxiliar");
    const aux = cuerpo.auxiliarId as string;

    if (accion === "contrasena") {
      const usuario = await sql("staff_check_password_reset", { p_actor: actor, p_aux: aux });
      const contrasena = generarContrasena();
      const { error } = await admin.auth.admin.updateUserById(aux, { password: contrasena });
      if (error) throw new Problema("No se pudo cambiar la contraseña");
      await sql("staff_log_password_reset", { p_actor: actor, p_aux: aux });
      return responder({ usuario, contrasena });
    }

    if (accion === "quitar") {
      // Sale de la lista del coordinador (que deja de ver sus datos), pero
      // la cuenta sigue activa: el auxiliar entra y ve todo lo suyo
      // (migración 20261212000009).
      await sql("staff_remove_auxiliary", { p_actor: actor, p_aux: aux, p_reason: String(cuerpo.motivo || "") });
      return responder({ ok: true });
    }

    if (accion === "reincorporar") {
      await sql("staff_reinstate_auxiliary", { p_actor: actor, p_aux: aux });
      await admin.auth.admin.updateUserById(aux, { ban_duration: "none" }).catch(() => {});
      return responder({ ok: true });
    }

    throw new Problema("Acción no válida");
  } catch (e) {
    const p = e instanceof Problema ? e : new Problema("Error inesperado", 500);
    return responder({ error: p.message }, p.estado);
  }
});
