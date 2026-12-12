/* =========================================================
   DATOS DEL COORDINADOR (Supabase, siempre en línea)
   =========================================================
   El coordinador revisa OT de SUS auxiliares. La base de datos solo le
   deja ver a los auxiliares que tiene asignados (políticas RLS) y solo
   puede cambiar una OT con la función review_work_order, que revisa la
   versión (si el auxiliar la cambió mientras tanto, avisa) y le manda
   la notificación al auxiliar.

   Revisar necesita internet: la respuesta tiene que quedar en el
   servidor al momento para que el auxiliar la vea.
   ========================================================= */
import { leer, rpc, funcionServidor } from "./cliente.js";

export const ESTADO_OT = { pendiente: "pendiente", validada: "valida", no_validada: "no-valida" };

// Cada OT trae su turno ligado en la misma consulta (shifts)
const OT_CON_TURNO =
  "select=*,shifts(id,auxiliary_id,shift_date,station_code,shift_type,result,difference_type,amount_cents,observation,state)";

// Revisadas que se muestran en la bandeja (las más recientes).
// Las POR REVISAR se traen todas.
export const LIMITE_REVISADAS = 300;

// Turno ligado de una OT (solo si sigue activo)
export const turnoDeOT = (ot) => (ot?.shifts?.state === "activo" ? ot.shifts : null);

// Todo lo de la bandeja: auxiliares a cargo, sus OT activas y estaciones.
//   ots: todas las pendientes + las LIMITE_REVISADAS revisadas más recientes
//   revisadasLimitadas: true si hay más revisadas que no se trajeron
export async function cargarBandeja(miId) {
  const [todos, asignados, pendientes, revisadas, estaciones, contactos] = await Promise.all([
    // select=*: incluye must_change_password (¿ya creó su contraseña personal?)
    leer("profiles", `select=*&role=eq.av&id=neq.${miId}&order=full_name`),
    // Mis auxiliares HOY (uno quitado hoy deja de estar en la lista al momento)
    leer("coordinator_auxiliaries", `select=auxiliary_id,valid_from&coordinator_id=eq.${miId}&valid_to=is.null`),
    leer("work_orders", `${OT_CON_TURNO}&state=eq.activo&status=eq.pendiente&order=ot_date.desc,created_at.desc&limit=1000`),
    leer("work_orders", `${OT_CON_TURNO}&state=eq.activo&status=neq.pendiente&order=reviewed_at.desc.nullslast,ot_date.desc&limit=${LIMITE_REVISADAS + 1}`),
    leer("stations", "select=code,name"),
    // Celulares de mis auxiliares (RLS: solo los míos). Si falla, sigue sin ellos.
    leer("auxiliary_contacts", "select=auxiliary_id,phone").catch(() => []),
  ]);
  const desde = new Map(asignados.map((a) => [a.auxiliary_id, a.valid_from]));
  const celular = new Map(contactos.map((c) => [c.auxiliary_id, c.phone]));
  const perfiles = todos
    .filter((p) => desde.has(p.id))
    .map((p) => ({ ...p, desde: desde.get(p.id), celular: celular.get(p.id) || "" }));
  const revisadasLimitadas = revisadas.length > LIMITE_REVISADAS;
  // Solo OT de mis auxiliares de HOY: de uno quitado no queda nada en pantalla
  const mios = new Set(perfiles.map((p) => p.id));
  const ots = [...pendientes, ...revisadas.slice(0, LIMITE_REVISADAS)].filter((ot) => mios.has(ot.auxiliary_id)).sort(
    (a, b) => b.ot_date.localeCompare(a.ot_date) || String(b.created_at).localeCompare(String(a.created_at)),
  );
  return { perfiles, ots, estaciones, revisadasLimitadas };
}

// Turnos (activos) de todos mis auxiliares entre dos fechas, cada uno
// con SUS OT activas (work_orders), sin depender de la bandeja.
// desde incluida, hasta NO incluida. Ej: "2026-12-01" a "2027-01-01"
// (Supabase entrega hasta 1000 filas por consulta: un mes de 15
// auxiliares son unos 450 turnos.)
export function turnosEntre(desde, hasta) {
  return leer(
    "shifts",
    `select=id,auxiliary_id,result,work_orders(status,state)&state=eq.activo&shift_date=gte.${desde}&shift_date=lt.${hasta}&order=shift_date&limit=1000`,
  );
}

// OT (activas) de mis auxiliares con fecha dentro del mes, para el Excel
export function otsEntre(desde, hasta) {
  return leer("work_orders", `select=*&state=eq.activo&ot_date=gte.${desde}&ot_date=lt.${hasta}&order=ot_date&limit=1000`);
}

// Historial de UNA OT (lo más viejo primero)
export function historialDeOT(otId) {
  return leer(
    "audit_log",
    `select=action,old_status,new_status,comment,actor_id,changes,created_at&entity=eq.work_order&entity_id=eq.${otId}&order=id`,
  );
}

// Una sola OT fresca (para revisar con la versión actual)
export async function leerOT(otId) {
  const filas = await leer("work_orders", `${OT_CON_TURNO}&id=eq.${otId}`);
  return filas[0] || null;
}

// estado: "validada" | "no_validada" | "pendiente"
// comentario: texto (null = no cambiar el comentario anterior)
// correcciones: { amount_cents, difference_type, ... } o {}
export function revisarOT(ot, estado, comentario, correcciones = {}) {
  return rpc("review_work_order", {
    p_id: ot.id,
    p_status: estado,
    p_comment: comentario,
    p_expected_version: ot.version,
    p_corrections: correcciones,
  });
}

// Celular de UN auxiliar a mi cargo, en formato internacional (+593...).
// celular vacío = quitarlo. El servidor revisa que sea MI auxiliar.
export const guardarCelular = (auxiliarId, celular) =>
  rpc("set_auxiliary_phone", { p_aux: auxiliarId, p_phone: celular || "" });

// Corregir el nombre de UN auxiliar a mi cargo (queda en la auditoría)
export const cambiarNombre = (auxiliarId, nombre) =>
  rpc("rename_auxiliary", { p_aux: auxiliarId, p_full_name: nombre });

// Mensaje del coordinador: llega como aviso a la campana del auxiliar
export const enviarMensaje = (auxiliarId, texto) =>
  rpc("send_coordinator_message", { p_aux: auxiliarId, p_message: texto });

// Gestión de auxiliares (Edge Function "gestion-auxiliares"): crear cuenta,
// contraseña temporal nueva, quitar (sale de mi lista; su cuenta sigue
// activa y conserva sus datos), reincorporar y ver los
// que no tienen coordinador. El servidor revisa que sea MI auxiliar.
//   gestionarAuxiliares("crear", { nombre, usuario }) → { usuario, nombre, contrasena }
//   gestionarAuxiliares("contrasena", { auxiliarId })  → { usuario, contrasena }
//   gestionarAuxiliares("quitar", { auxiliarId, motivo })
//   gestionarAuxiliares("reincorporar", { auxiliarId })
//   gestionarAuxiliares("disponibles")                 → { auxiliares }
export function gestionarAuxiliares(accion, datos = {}) {
  return funcionServidor("gestion-auxiliares", { accion, ...datos });
}
