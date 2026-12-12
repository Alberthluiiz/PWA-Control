/* =========================================================
   ADAPTADOR SUPABASE (en línea, pero funciona sin internet)
   =========================================================
   Tiene el MISMO contrato que adaptador-local.js (listar, obtener,
   crear, actualizar, eliminar), así los servicios y las pantallas casi
   no cambian. La diferencia está por dentro:

     LEER      → siempre de la COPIA del celular (rápido y sin internet)
     ESCRIBIR  → 1) se guarda en la copia del celular al instante
                 2) se pone en la COLA de envíos (supabase/cola.js)
                 3) la cola lo manda a Supabase cuando hay internet
     REFRESCAR → trae de Supabase lo último (ej: lo que revisó el
                 coordinador) y lo mezcla con la copia, SIN pisar lo que
                 todavía está en la cola.

   Cada registro de la copia lleva su estado de envío:
     _sync: "pendiente" (solo en el celular) | "sincronizado" |
            "error" (el servidor lo rechazó) | "conflicto"

   La copia y la cola son de UNA persona (llevan su id en el nombre):
   otra persona que inicie sesión en el mismo celular no las ve.

   La app usa sus nombres de campos (fecha, estacion, montoCentavos...)
   y Supabase los suyos (shift_date, station_code, amount_cents...).
   "aServidor" y "deServidor" traducen entre los dos.
   ========================================================= */
import * as cliente from "./supabase/cliente.js";
import { crearCola, almacenIndexedDB, sincronizarSolo } from "./supabase/cola.js";
import { nuevoId, mismoId } from "../utilidades/ids.js";
import { ahoraISO, fechaDeHoy, formatearFecha } from "../utilidades/fechas.js";

const TABLA = { turnos: "shifts", ot: "work_orders", descuentos: "discounts_applied" };
const COLECCION_DE_TABLA = Object.fromEntries(Object.entries(TABLA).map(([c, t]) => [t, c]));
const ESTADO_OT = { pendiente: "pendiente", validada: "valida", no_validada: "no-valida" };
const CAMPOS_DEL_COORDINADOR = ["estado", "coordinador", "nota", "fechaRespuesta", "historial", "corregida"];
const MOTIVO_ELIMINAR = "Eliminado por el auxiliar desde la app";

// Error con un mensaje para mostrar a la persona tal cual
function aviso(mensaje) {
  const error = new Error(mensaje);
  error.aviso = true;
  return error;
}

// Estado del adaptador (de la persona con la sesión abierta)
let usuarioId = null;
let copia = null; // { perfil, turnos, ot, descuentos, avisos, estaciones, nombres, refrescado }
let cola = null;
let almacen = null; // la base IndexedDB de la cola (para poder borrarla)
let apagarSincronizacion = null;
let refrescando = null;

const claveCopia = (id) => `pwa-control-cache-${id}`;
const avisar = (nombre, detalle) => document.dispatchEvent(new CustomEvent(nombre, { detail: detalle }));

function copiaVacia() {
  return { perfil: null, turnos: [], ot: [], descuentos: [], avisos: [], estaciones: [], nombres: {}, refrescado: null };
}

function guardarCopia() {
  try {
    localStorage.setItem(claveCopia(usuarioId), JSON.stringify(copia));
  } catch {
    throw aviso("No hay espacio para guardar en este celular.");
  }
}

function lista(coleccion) {
  if (!copia) throw aviso("Inicia sesión para continuar.");
  if (!TABLA[coleccion]) throw new Error(`Colección desconocida: ${coleccion}`);
  return copia[coleccion];
}

/* =================== TRADUCCIÓN app ↔ Supabase =================== */
const codigoDeEstacion = (nombre) => copia.estaciones.find((e) => e.name === nombre)?.code || null;
const nombreDeEstacion = (codigo) => copia.estaciones.find((e) => e.code === codigo)?.name || codigo;
const nombreDe = (id) => (id ? copia.nombres[id] || "" : "");

// Solo los campos que existen en Supabase (fotos, montoRevisar, etc.
// son del celular y no se envían)
function aServidor(coleccion, r) {
  if (coleccion === "turnos") {
    const noCuadro = r.resultado === "no-cuadrada";
    const codigo = codigoDeEstacion(r.estacion);
    if (!codigo) throw aviso(`Estación desconocida: ${r.estacion}. Conéctate a internet y vuelve a intentar.`);
    return {
      shift_date: r.fecha,
      station_code: codigo,
      shift_type: r.turno,
      result: noCuadro ? "no_cuadrada" : "cuadrada",
      difference_type: noCuadro ? r.tipoDiferencia || null : null,
      amount_cents: noCuadro ? r.montoCentavos ?? null : null,
      observation: r.observacion || "",
    };
  }
  if (coleccion === "ot") {
    return {
      number: r.numero,
      ot_date: r.fecha,
      shift_id: r.turnoId || null,
      incident_type: r.tipo,
      difference_type: r.tipoDiferencia,
      amount_cents: r.montoCentavos,
      reason: r.motivo,
      // Solo se manda si lo tiene: así una OT vieja sin nombre no falla
      ...(r.nombreOR ? { operator_name: String(r.nombreOR).trim().slice(0, 80) } : {}),
    };
  }
  return { period: r.periodo, applied_date: r.fecha, amount_cents: r.montoCentavos, reference: r.referencia || "" };
}

const comun = (f) => ({
  id: f.id,
  usuarioId: f.auxiliary_id,
  origen: "manual",
  idExterno: null,
  creado: f.created_at,
  actualizado: f.updated_at,
  _version: f.version,
  _sync: "sincronizado",
});

function turnoDeServidor(f, anterior) {
  const t = {
    ...comun(f),
    fecha: f.shift_date,
    estacion: nombreDeEstacion(f.station_code),
    turno: f.shift_type,
    resultado: f.result === "no_cuadrada" ? "no-cuadrada" : "cuadrada",
    observacion: f.observation || "",
  };
  if (f.difference_type) t.tipoDiferencia = f.difference_type;
  if (f.amount_cents !== null) t.montoCentavos = f.amount_cents;
  if (anterior?.comprobante) t.comprobante = true; // la foto vive solo en el celular
  return t;
}

// Texto de cada paso del historial de una OT
const TEXTO_ACCION = {
  creado: "Creada",
  editado: "Editada por el auxiliar",
  corregida: "Corregida por el coordinador",
  validada: "Validada por el coordinador",
  no_validada: "No validada por el coordinador",
  pendiente: "Volvió a revisión",
  comentario: "Observación del coordinador",
  anulado: "Anulada",
};

function historialDe(f, auditoria) {
  let estado = "pendiente";
  return auditoria
    .filter((a) => a.entity_id === f.id)
    .map((a) => {
      if (a.new_status) estado = ESTADO_OT[a.new_status] || estado;
      return {
        estado,
        fecha: a.created_at,
        coordinador: a.actor_id && a.actor_id !== f.auxiliary_id ? nombreDe(a.actor_id) : "",
        nota: [TEXTO_ACCION[a.action] || a.action, a.comment].filter(Boolean).join(": "),
      };
    });
}

function otDeServidor(f, auditoria) {
  const turno = copia.turnos.find((t) => mismoId(t.id, f.shift_id));
  return {
    ...comun(f),
    numero: f.number,
    fecha: f.ot_date,
    turnoId: f.shift_id,
    estacion: turno?.estacion || "",
    tipo: f.incident_type,
    tipoDiferencia: f.difference_type,
    montoCentavos: f.amount_cents,
    motivo: f.reason,
    nombreOR: f.operator_name || "",
    estado: ESTADO_OT[f.status] || "pendiente",
    corregida: f.corrected,
    coordinador: nombreDe(f.reviewed_by),
    nota: f.coordinator_comment || "",
    fechaRespuesta: f.reviewed_at ? f.reviewed_at.slice(0, 10) : null,
    historial: historialDe(f, auditoria),
  };
}

function descuentoDeServidor(f) {
  return {
    ...comun(f),
    periodo: f.period,
    fecha: f.applied_date,
    montoCentavos: f.amount_cents,
    referencia: f.reference || "",
  };
}

function avisoDeServidor(f) {
  return {
    id: f.id,
    tipo: f.kind,
    mensaje: f.message,
    otId: f.work_order_id,
    turnoId: f.shift_id || null,
    actor: nombreDe(f.actor_id),
    fecha: f.created_at,
    leido: Boolean(f.read_at),
  };
}

/* =================== REGLAS (las mismas que tiene el servidor) ===================
   El servidor las hace cumplir siempre; repetirlas aquí sirve para
   avisar AL MOMENTO, sin esperar a que haya internet. */
const otRevisadaDelTurno = (turnoId) =>
  copia.ot.find((ot) => mismoId(ot.turnoId, turnoId) && ot.estado !== "pendiente");

function revisarPermiso(coleccion, registro, cambiaServidor) {
  if (coleccion === "ot" && registro.estado !== "pendiente" && cambiaServidor) {
    throw aviso("Tu coordinador ya revisó esta OT: ya no se puede modificar.");
  }
  if (coleccion === "turnos" && cambiaServidor && otRevisadaDelTurno(registro.id)) {
    throw aviso("Este turno tiene una OT que tu coordinador ya revisó: ya no se puede modificar.");
  }
}

/* =================== CONTRATO (igual que el adaptador local) =================== */
const copiar = (dato) => structuredClone(dato);
const cumple = (r, filtros) => Object.entries(filtros).every(([campo, valor]) => mismoId(r[campo], valor));

// Sin sesión no hay nada que leer (igual que el modo local sin persona)
export async function listar(coleccion, filtros = {}) {
  if (!copia) return [];
  return copiar(lista(coleccion).filter((r) => cumple(r, filtros)));
}

export async function obtener(coleccion, id) {
  if (!copia) return null;
  const r = lista(coleccion).find((x) => mismoId(x.id, id));
  return r ? copiar(r) : null;
}

export async function crear(coleccion, datos) {
  const ahora = ahoraISO();
  const registro = { id: nuevoId(), origen: "manual", idExterno: null, ...datos, usuarioId, creado: ahora, actualizado: ahora, _version: 1, _sync: "pendiente" };
  for (const [campo, valor] of Object.entries(registro)) if (valor === undefined) delete registro[campo];
  if (coleccion === "ot") {
    // Una OT nueva SIEMPRE empieza pendiente: solo el coordinador la revisa
    Object.assign(registro, {
      estado: "pendiente", corregida: false, coordinador: "", nota: "", fechaRespuesta: null,
      historial: [{ estado: "pendiente", fecha: ahora, coordinador: "", nota: "Creada" }],
    });
  }
  const fila = aServidor(coleccion, registro); // valida (ej. estación) ANTES de guardar
  lista(coleccion).push(registro);
  guardarCopia();
  await cola.insertar(TABLA[coleccion], registro.id, fila);
  empujar();
  return copiar(registro);
}

// Solo se envían los campos que de verdad cambiaron en Supabase. Si el
// cambio es solo del celular (ej. la marca de la foto), no se envía.
export async function actualizar(coleccion, id, cambios) {
  const registro = lista(coleccion).find((r) => mismoId(r.id, id));
  if (!registro) throw aviso("No se encontró el registro.");
  if (coleccion === "ot" && Object.keys(cambios).some((c) => CAMPOS_DEL_COORDINADOR.includes(c))) {
    throw aviso("Solo tu coordinador puede validar o comentar una OT.");
  }
  const antes = aServidor(coleccion, registro);
  const nuevo = { ...registro };
  for (const [campo, valor] of Object.entries(cambios)) {
    if (valor === undefined) delete nuevo[campo];
    else nuevo[campo] = valor;
  }
  const despues = aServidor(coleccion, nuevo);
  const diferencias = Object.fromEntries(Object.entries(despues).filter(([k, v]) => JSON.stringify(v) !== JSON.stringify(antes[k])));
  const cambiaServidor = Object.keys(diferencias).length > 0;
  revisarPermiso(coleccion, registro, cambiaServidor);

  // Recién ahora (todo revisado) se aplica el cambio
  for (const campo of Object.keys(registro)) if (!(campo in nuevo)) delete registro[campo];
  Object.assign(registro, nuevo, { actualizado: ahoraISO() });
  if (cambiaServidor) registro._sync = "pendiente";
  guardarCopia();
  if (cambiaServidor) {
    await cola.actualizar(TABLA[coleccion], registro.id, registro._version, diferencias);
    empujar();
  }
  return copiar(registro);
}

// Nada se borra en Supabase: se ANULA con un motivo y queda en el historial
export async function eliminar(coleccion, id) {
  const registro = lista(coleccion).find((r) => mismoId(r.id, id));
  if (!registro) return;
  if (coleccion === "ot" && registro.estado !== "pendiente") {
    throw aviso("Tu coordinador ya revisó esta OT: no se puede eliminar sola. Si el turno está mal, elimina el turno.");
  }
  copia[coleccion] = lista(coleccion).filter((r) => r !== registro);
  // Un turno se puede eliminar aunque su OT ya esté revisada: en el
  // servidor sus OT se anulan solas (migración 010) y dejan de verse
  // también en el portal del coordinador. Aquí se quitan de la copia.
  if (coleccion === "turnos") copia.ot = copia.ot.filter((ot) => !mismoId(ot.turnoId, registro.id));
  guardarCopia();
  await cola.actualizar(TABLA[coleccion], registro.id, registro._version, { state: "anulado", void_reason: MOTIVO_ELIMINAR });
  empujar();
}

// Restaurar copias y mover datos entre perfiles son solo del modo local
export async function agregarVarios() {
  throw aviso("Esto no está disponible con la sesión en línea.");
}
export async function actualizarVarios() {
  throw aviso("Esto no está disponible con la sesión en línea.");
}

/* =================== SINCRONIZACIÓN =================== */
// Enviar lo pendiente sin esperar (la pantalla no se traba)
function empujar() {
  cola?.sincronizar().catch(() => {});
}

// Qué pasa en la copia cuando la cola envía, falla o choca
function alCambiarCola(evento) {
  if (!copia) return;
  if (evento.tipo === "fin") {
    avisar("sync-estado");
    if (evento.enviadas > 0) refrescar().catch(() => {});
    return;
  }
  const { op } = evento;
  if (!op) return;
  const coleccion = COLECCION_DE_TABLA[op.tabla];
  const registro = coleccion && copia[coleccion].find((r) => mismoId(r.id, op.registroId));
  if (registro) {
    if (evento.tipo === "enviada") {
      if (evento.fila?.version) registro._version = evento.fila.version;
      registro._sync = "sincronizado";
      delete registro._error;
    } else if (evento.tipo === "error" || evento.tipo === "conflicto") {
      registro._sync = evento.tipo;
      registro._error = op.ultimoError;
    }
    guardarCopia();
  }
  avisar("sync-estado");
}

// Traer todo de Supabase y mezclarlo con la copia. Lo que sigue en la
// cola (aún no enviado, con error o en conflicto) NO se pisa.
export function refrescar() {
  if (!cola) return Promise.resolve();
  refrescando ??= (async () => {
    const enCola = new Set((await cola.operaciones()).map((o) => String(o.registroId)));
    const deUsuario = `auxiliary_id=eq.${usuarioId}`;
    const [perfiles, estaciones, nombres, turnos, ots, descuentos, auditoria, avisos, asignacion] = await Promise.all([
      // select=*: trae también must_change_password (contraseña temporal, migración 009)
      cliente.leer("profiles", `select=*&id=eq.${usuarioId}`),
      cliente.leer("stations", "select=code,name&active=is.true"),
      cliente.leer("profiles", "select=id,full_name"),
      cliente.leer("shifts", `select=*&${deUsuario}&state=eq.activo&order=shift_date.desc`),
      cliente.leer("work_orders", `select=*&${deUsuario}&state=eq.activo`),
      cliente.leer("discounts_applied", `select=*&${deUsuario}&state=eq.activo`),
      cliente.leer("audit_log", `select=entity_id,action,new_status,comment,actor_id,created_at&entity=eq.work_order&${deUsuario}&order=id`),
      // Con el estado de su OT: los avisos de una OT eliminada no se muestran
      cliente.leer("notifications", "select=*,work_orders(state)&order=created_at.desc&limit=100"),
      // Su coordinador VIGENTE (1.9.0). La base garantiza uno como máximo
      // (índice único coordinator_auxiliaries_un_vigente) y RLS solo deja
      // ver la asignación propia. El nombre sale de "nombres" (RLS:
      // is_my_coordinator), sin escribir nada a mano en la app.
      cliente.leer("coordinator_auxiliaries", `select=coordinator_id&${deUsuario}&valid_to=is.null`),
    ]);
    if (!copia) return; // se cerró la sesión mientras se leía
    copia.perfil = perfiles[0] || null;
    copia.estaciones = estaciones;
    copia.nombres = Object.fromEntries(nombres.map((p) => [p.id, p.full_name]));
    const idCoordinador = asignacion[0]?.coordinator_id || null;
    copia.coordinador = idCoordinador ? { id: idCoordinador, nombre: copia.nombres[idCoordinador] || "" } : null;

    const mezclar = (coleccion, filas, traducir) => {
      const locales = new Map(copia[coleccion].map((r) => [String(r.id), r]));
      const mezcla = [];
      for (const f of filas) {
        const local = locales.get(f.id);
        if (!enCola.has(f.id)) mezcla.push(traducir(f, local));
        else if (local) mezcla.push(local); // cambio local aún sin enviar
        // en cola y sin copia local = se está anulando: no reaparece
      }
      // Lo creado en el celular que aún no llega al servidor se conserva
      const enServidor = new Set(filas.map((f) => f.id));
      const soloLocales = copia[coleccion].filter((r) => !enServidor.has(String(r.id)) && enCola.has(String(r.id)));
      copia[coleccion] = [...mezcla, ...soloLocales];
    };
    mezclar("turnos", turnos, turnoDeServidor); // primero turnos: las OT toman su estación
    mezclar("ot", ots, (f) => otDeServidor(f, auditoria));
    mezclar("descuentos", descuentos, descuentoDeServidor);
    // El coordinador solo recibe avisos de OT (pedido del 12/12/2026): los
    // avisos viejos de "descuadre sin OT" ya no se muestran (no se borran).
    const esAuxiliar = copia.perfil?.role === "av";
    copia.avisos = avisos
      .filter((f) => (esAuxiliar || f.kind !== "descuadre") && f.work_orders?.state !== "anulado")
      .map(avisoDeServidor);
    copia.refrescado = ahoraISO();
    guardarCopia();
    avisar("datos-actualizados");
    avisar("sync-estado");
  })().finally(() => (refrescando = null));
  return refrescando;
}

/* =================== AVISOS (notificaciones) =================== */
export const avisos = () => copiar(copia?.avisos || []);

export async function marcarAvisosLeidos(ids) {
  if (!ids.length || !copia) return;
  await cliente.modificar("notifications", `id=in.(${ids.join(",")})`, { read_at: new Date().toISOString() });
  copia.avisos.forEach((a) => {
    if (ids.includes(a.id)) a.leido = true;
  });
  guardarCopia();
  avisar("sync-estado");
}

/* =================== ESTADO PARA LA PANTALLA =================== */
export const perfil = () => (copia?.perfil ? copiar(copia.perfil) : null);
// Coordinador vigente del auxiliar: { id, nombre } · null = sin asignar ·
// undefined = todavía no se leyó del servidor (copia vieja, sin internet)
export const miCoordinador = () => (copia && "coordinador" in copia ? copiar(copia.coordinador) : undefined);

export async function estadoSincronizacion() {
  if (!cola) return null;
  const resumen = await cola.resumir();
  return {
    ...resumen,
    enLinea: navigator.onLine !== false,
    conSesion: cliente.haySesion(),
    refrescado: copia?.refrescado || null,
    sinLeer: (copia?.avisos || []).filter((a) => !a.leido).length,
  };
}

// Operaciones que el servidor rechazó o que chocaron, con su registro
export async function operacionesConProblema() {
  if (!cola) return [];
  return (await cola.operaciones()).filter((o) => o.estado !== "pendiente");
}

// La persona decide no enviar una operación trabada: se vuelve a lo
// que tiene el servidor para ese registro
export async function descartarOperacion(opId) {
  await cola.descartar(opId);
  avisar("sync-estado");
  await refrescar().catch(() => {});
}

export function sincronizarAhora() {
  if (!cola) return Promise.resolve();
  return cola.sincronizar({ forzar: true }).then(() => refrescar());
}

/* =================== INICIO Y CIERRE =================== */
export const usuarioIniciado = () => usuarioId;

// Al iniciar sesión, o al abrir la app con una sesión guardada
export function iniciar(id) {
  if (usuarioId === id && cola) return;
  detener();
  usuarioId = id;
  try {
    copia = { ...copiaVacia(), ...JSON.parse(localStorage.getItem(claveCopia(id)) || "{}") };
  } catch {
    copia = copiaVacia();
  }
  almacen = almacenIndexedDB(id);
  cola = crearCola(almacen);
  cola.alCambiar(alCambiarCola);
  apagarSincronizacion = sincronizarSolo(cola);
}

export function detener() {
  apagarSincronizacion?.();
  apagarSincronizacion = null;
  cola = null;
  almacen = null;
  copia = null;
  usuarioId = null;
}

// Cerrar sesión: borrar TODO lo de esta persona en el celular (la copia
// y la cola), para que quien use el celular después no lo vea.
// Devuelve los ids de turnos con foto, para borrar también las fotos.
export async function borrarDatosLocales() {
  const id = usuarioId;
  const base = almacen; // la misma conexión abierta: se cierra y se borra
  const conFoto = (copia?.turnos || []).filter((t) => t.comprobante).map((t) => t.id);
  detener();
  if (id) localStorage.removeItem(claveCopia(id));
  if (base) await base.borrarTodo();
  return conFoto;
}

/* =================== SUBIR LOS DATOS DE LA VERSIÓN LOCAL ===================
   Los turnos, OT y descuentos que la persona guardó en el modo local
   (v1.5.1) se pasan a SU cuenta. Lo usa pantallas/subir-local.js.
   - Sin duplicados: cada registro viejo recibe SIEMPRE el mismo id
     (sale de un SHA-256 de la cuenta + el id viejo). Subir dos veces, o
     reintentar tras un corte, no crea copias: si ya está, se salta.
   - El id viejo queda guardado en legacy_id.
   - Las OT llegan PENDIENTES: solo el coordinador las revisa.
   - Las fotos no se suben (siguen en el celular).
   - Un descuadre sin tipo o sin monto NO se sube (el servidor lo exige).
   - No se borra nada del modo local.
   - Lo que el servidor no aceptaría se devuelve en "problemas". */
const FECHA_VALIDA = /^\d{4}-\d{2}-\d{2}$/;
const TIPOS_DE_OT = ["apertura", "recarga", "cashtoday", "no-autorizada", "anulacion", "otro"];

async function idFijo(coleccion, idViejo) {
  const texto = new TextEncoder().encode(`pwa-control:${usuarioId}:${coleccion}:${idViejo}`);
  const b = new Uint8Array(await crypto.subtle.digest("SHA-256", texto)).slice(0, 16);
  b[6] = (b[6] & 0x0f) | 0x50; // formato UUID (versión 5, basado en un nombre)
  b[8] = (b[8] & 0x3f) | 0x80;
  const h = [...b].map((x) => x.toString(16).padStart(2, "0")).join("");
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}

function problemaDeFecha(fecha) {
  if (!FECHA_VALIDA.test(fecha || "")) return "fecha no válida";
  if (fecha < "2024-01-01") return "fecha anterior a 2024";
  if (fecha > fechaDeHoy()) return "fecha futura";
  return null;
}
const montoValido = (m) => Number.isInteger(m) && m >= 1 && m <= 10000000;

// viejos: { turnos: [...], ot: [...], descuentos: [...] } con los campos
// del modo local. Devuelve { subidos: {turnos, ot, descuentos}, yaEstaban, problemas: [texto] }
export async function subirRegistrosLocales(viejos) {
  if (!copia || !cola) throw aviso("Inicia sesión para subir tus registros.");
  const resultado = { subidos: { turnos: 0, ot: 0, descuentos: 0 }, yaEstaban: 0, problemas: [] };
  const existe = (coleccion, id) => lista(coleccion).some((r) => mismoId(r.id, id));
  const ahora = ahoraISO();
  const nuevos = []; // [coleccion, registro, fila]
  const idDeTurno = new Map(); // id viejo → id nuevo (para ligar las OT)

  const base = (id, idViejo) => ({ id, usuarioId, origen: "importado", idExterno: String(idViejo), creado: ahora, actualizado: ahora, _version: 1, _sync: "pendiente" });

  for (const t of viejos.turnos || []) {
    const id = await idFijo("turnos", t.id);
    const nombre = `Turno del ${formatearFecha(t.fecha)}`;
    if (existe("turnos", id)) {
      idDeTurno.set(String(t.id), id);
      resultado.yaEstaban++;
      continue;
    }
    let problema = problemaDeFecha(t.fecha);
    if (!problema && !codigoDeEstacion(t.estacion)) problema = `estación desconocida (${t.estacion || "vacía"})`;
    if (!problema && !["fijo", "reserva"].includes(t.turno)) problema = "tipo de turno desconocido";
    const noCuadro = t.resultado === "no-cuadrada";
    // Un descuadre siempre lleva tipo y monto (migración 20261211000004)
    if (!problema && noCuadro && !["faltante", "sobrante", "otros"].includes(t.tipoDiferencia)) problema = "descuadre sin indicar faltante o sobrante";
    if (!problema && noCuadro && !montoValido(t.montoCentavos)) problema = "descuadre sin monto";
    if (problema) {
      resultado.problemas.push(`${nombre}: ${problema}`);
      continue;
    }
    const registro = {
      ...base(id, t.id),
      fecha: t.fecha,
      estacion: t.estacion,
      turno: t.turno,
      resultado: noCuadro ? "no-cuadrada" : "cuadrada",
      tipoDiferencia: noCuadro ? t.tipoDiferencia : undefined,
      montoCentavos: noCuadro ? t.montoCentavos : undefined,
      observacion: String(t.observacion || "").slice(0, 500),
    };
    for (const [campo, valor] of Object.entries(registro)) if (valor === undefined) delete registro[campo];
    const fila = aServidor("turnos", registro);
    idDeTurno.set(String(t.id), id);
    nuevos.push(["turnos", registro, fila]);
  }

  for (const o of viejos.ot || []) {
    const id = await idFijo("ot", o.id);
    const numero = `OT-${String(o.numero || "").replace(/^\s*ot[\s-]*/i, "").trim().toUpperCase()}`; // como servicios/ot.js
    const nombre = `OT ${o.numero || "sin número"}`;
    if (existe("ot", id)) {
      resultado.yaEstaban++;
      continue;
    }
    let problema = problemaDeFecha(o.fecha);
    if (!problema && !/^OT-[A-Z0-9]{3,20}$/.test(numero)) problema = "número de OT con formato no válido (debe ser OT- y de 3 a 20 letras o números)";
    if (!problema && !TIPOS_DE_OT.includes(o.tipo)) problema = "tipo de incidencia desconocido";
    if (!problema && !["faltante", "sobrante", "otros"].includes(o.tipoDiferencia)) problema = "falta indicar faltante o sobrante";
    if (!problema && !montoValido(o.montoCentavos)) problema = "monto no válido";
    if (!problema && !String(o.motivo || "").trim()) problema = "falta el motivo";
    if (problema) {
      resultado.problemas.push(`${nombre}: ${problema}`);
      continue;
    }
    const antes = { valida: "Válida", "no-valida": "No válida" }[o.estado];
    const registro = {
      ...base(id, o.id),
      numero,
      fecha: o.fecha,
      turnoId: (o.turnoId !== null && o.turnoId !== undefined && idDeTurno.get(String(o.turnoId))) || null,
      tipo: o.tipo,
      tipoDiferencia: o.tipoDiferencia,
      montoCentavos: o.montoCentavos,
      motivo: String(o.motivo).trim().slice(0, 500),
      // Llega PENDIENTE aunque en el celular dijera otra cosa
      estado: "pendiente", corregida: false, coordinador: "", nota: "", fechaRespuesta: null,
      historial: [{ estado: "pendiente", fecha: ahora, coordinador: "", nota: `Subida desde la versión anterior${antes ? ` (en el celular decía: ${antes})` : ""}` }],
    };
    nuevos.push(["ot", registro, aServidor("ot", registro)]);
  }

  for (const d of viejos.descuentos || []) {
    const id = await idFijo("descuentos", d.id);
    const nombre = `Descuento del ${formatearFecha(d.fecha)}`;
    if (existe("descuentos", id)) {
      resultado.yaEstaban++;
      continue;
    }
    let problema = /^\d{4}-(0[1-9]|1[0-2])$/.test(d.periodo || "") ? FECHA_VALIDA.test(d.fecha || "") ? null : "fecha no válida" : "mes no válido";
    if (!problema && !montoValido(d.montoCentavos)) problema = "monto no válido";
    if (problema) {
      resultado.problemas.push(`${nombre}: ${problema}`);
      continue;
    }
    const registro = { ...base(id, d.id), periodo: d.periodo, fecha: d.fecha, montoCentavos: d.montoCentavos, referencia: String(d.referencia || "").slice(0, 60) };
    nuevos.push(["descuentos", registro, aServidor("descuentos", registro)]);
  }

  // En orden: turnos, OT (que apuntan a turnos) y descuentos
  for (const [coleccion, registro, fila] of nuevos) {
    lista(coleccion).push(registro);
    guardarCopia();
    await cola.insertar(TABLA[coleccion], registro.id, { ...fila, legacy_id: String(registro.idExterno).slice(0, 60) });
    resultado.subidos[coleccion]++;
  }
  avisar("datos-actualizados");
  avisar("sync-estado");
  empujar();
  return resultado;
}
