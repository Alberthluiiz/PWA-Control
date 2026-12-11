/* =========================================================
   COLA DE ENVÍOS (funcionar sin internet)
   =========================================================
   Todo lo que el auxiliar registra se guarda PRIMERO en el celular, en
   esta cola, y después se envía a Supabase. Si no hay internet, queda
   esperando y se reintenta solo.

   Una operación de la cola:
   {
     id,                 ← id de la operación
     tipo: "insertar" | "actualizar",
     tabla: "shifts" | "work_orders" | "discounts_applied",
     registroId,         ← UUID del registro (lo generó el celular)
     datos,              ← la fila (insertar) o los cambios (actualizar)
     version,            ← versión que se leyó (solo actualizar)
     estado: "pendiente" | "error" | "conflicto",
     intentos, proximoIntento (ms), ultimoError, creado (ms)
   }

   Reglas:
   - Se envían EN ORDEN. Si una operación no puede salir por falta de
     internet, se detiene todo y se reintenta después (con esperas cada
     vez más largas: 5 s, 10 s, 20 s... hasta 5 min).
   - SIN DUPLICADOS: insertar usa el UUID del celular; si el envío ya
     había llegado, el servidor no crea otra fila.
   - CONFLICTO: si al actualizar el registro ya cambió en el servidor,
     la operación queda en "conflicto" para que la persona decida. Nunca
     se pisa en silencio.
   - RECHAZO: si la base de datos dice que no (ej: "tu coordinador ya
     revisó esta OT"), queda en "error" con el mensaje. Las operaciones
     siguientes del MISMO registro esperan; las demás siguen.
   - Cada usuario tiene SU cola (base IndexedDB aparte). Al cerrar sesión
     se puede borrar entera.
   ========================================================= */
import * as clienteReal from "./cliente.js";

const ESPERA_MINIMA_MS = 5 * 1000;
const ESPERA_MAXIMA_MS = 5 * 60 * 1000;
const TABLAS = ["shifts", "work_orders", "discounts_applied"];

/* ---------- Almacenes: dónde se guarda la cola ---------- */

// En el celular: IndexedDB, una base por usuario
export function almacenIndexedDB(usuarioId) {
  const nombre = `pwa-control-cola-${usuarioId}`;
  let base = null;
  const abrir = () =>
    (base ??= new Promise((resolver, rechazar) => {
      const pedido = indexedDB.open(nombre, 1);
      pedido.onupgradeneeded = () => pedido.result.createObjectStore("operaciones", { keyPath: "id" });
      pedido.onsuccess = () => {
        // Si alguien pide borrar la base, cerrar esta conexión para no trabarlo
        pedido.result.onversionchange = () => pedido.result.close();
        resolver(pedido.result);
      };
      pedido.onerror = () => rechazar(pedido.error);
    }));
  async function usar(modo, operacion) {
    const db = await abrir();
    return new Promise((resolver, rechazar) => {
      const tx = db.transaction("operaciones", modo);
      const pedido = operacion(tx.objectStore("operaciones"));
      tx.oncomplete = () => resolver(pedido?.result);
      tx.onerror = () => rechazar(tx.error);
      tx.onabort = () => rechazar(tx.error);
    });
  }
  return {
    todas: async () => ((await usar("readonly", (s) => s.getAll())) || []).sort((a, b) => a.creado - b.creado),
    guardar: (op) => usar("readwrite", (s) => s.put(op)),
    quitar: (id) => usar("readwrite", (s) => s.delete(id)),
    async borrarTodo() {
      if (base) (await base).close();
      base = null;
      await new Promise((resolver) => {
        const pedido = indexedDB.deleteDatabase(nombre);
        pedido.onsuccess = pedido.onerror = pedido.onblocked = () => resolver();
      });
    },
  };
}

// En memoria (para las pruebas)
export function almacenMemoria() {
  const ops = new Map();
  return {
    todas: async () => [...ops.values()].map((o) => structuredClone(o)).sort((a, b) => a.creado - b.creado),
    guardar: async (op) => void ops.set(op.id, structuredClone(op)),
    quitar: async (id) => void ops.delete(id),
    borrarTodo: async () => ops.clear(),
  };
}

/* ---------- La cola ---------- */
// cliente se puede cambiar en las pruebas (por defecto, Supabase real)
export function crearCola(almacen, { cliente = clienteReal, ahora = () => Date.now() } = {}) {
  const oyentes = new Set();
  let enCurso = null;
  let contador = 0;

  const avisar = (evento) => oyentes.forEach((fn) => fn(evento));

  function nuevaOperacion(tipo, tabla, registroId, datos, version) {
    if (!TABLAS.includes(tabla)) throw new Error(`Tabla no permitida en la cola: ${tabla}`);
    return {
      id: `${ahora()}-${++contador}-${Math.random().toString(36).slice(2, 8)}`,
      tipo,
      tabla,
      registroId,
      datos,
      version: version ?? null,
      estado: "pendiente",
      intentos: 0,
      proximoIntento: 0,
      ultimoError: "",
      creado: ahora() + contador / 1000, // mantiene el orden aunque sea el mismo ms
    };
  }

  async function agregar(tipo, tabla, registroId, datos, version) {
    const op = nuevaOperacion(tipo, tabla, registroId, datos, version);
    await almacen.guardar(op);
    avisar({ tipo: "agregada", op });
    return op;
  }

  // Espera antes del próximo intento: 5 s, 10 s, 20 s... máximo 5 min
  const espera = (intentos) => Math.min(ESPERA_MAXIMA_MS, ESPERA_MINIMA_MS * 2 ** Math.max(0, intentos - 1));

  async function enviar(op) {
    if (op.tipo === "insertar") {
      const fila = await cliente.insertar(op.tabla, { ...op.datos, id: op.registroId });
      return { fila, conflicto: false };
    }
    const fila = await cliente.actualizar(op.tabla, op.registroId, op.version, op.datos);
    return { fila, conflicto: fila === null };
  }

  // Después de una actualización exitosa, las siguientes del mismo
  // registro deben usar la versión NUEVA
  async function adelantarVersion(pendientes, desde, registroId, versionVieja, versionNueva) {
    for (const otra of pendientes.slice(desde)) {
      if (otra.registroId === registroId && otra.tipo === "actualizar" && otra.version === versionVieja) {
        otra.version = versionNueva;
        await almacen.guardar(otra);
      }
    }
  }

  async function procesar({ forzar = false } = {}) {
    const pendientes = await almacen.todas();
    const bloqueados = new Set(); // registros con una operación trabada antes
    let enviadas = 0;

    for (let i = 0; i < pendientes.length; i++) {
      const op = pendientes[i];
      if (op.estado === "conflicto" || op.estado === "error") {
        bloqueados.add(op.registroId);
        continue;
      }
      if (bloqueados.has(op.registroId)) continue;
      if (!forzar && op.proximoIntento > ahora()) break; // aún no toca: se respeta el orden

      try {
        const { fila, conflicto } = await enviar(op);
        if (conflicto) {
          op.estado = "conflicto";
          op.ultimoError = "El registro cambió en el servidor (o ya no se puede editar).";
          await almacen.guardar(op);
          bloqueados.add(op.registroId);
          avisar({ tipo: "conflicto", op });
          continue;
        }
        await almacen.quitar(op.id);
        enviadas++;
        if (op.tipo === "actualizar" && fila) {
          await adelantarVersion(pendientes, i + 1, op.registroId, op.version, fila.version);
        }
        avisar({ tipo: "enviada", op, fila });
      } catch (error) {
        op.intentos++;
        op.ultimoError = error.message;
        if (error.reintentable || error.tipo === "sesion") {
          // Sin internet, servidor caído o sesión vencida: esperar y
          // reintentar. Se detiene TODO para no desordenar.
          op.proximoIntento = ahora() + espera(op.intentos);
          await almacen.guardar(op);
          avisar({ tipo: "reintentar", op, error });
          break;
        }
        op.estado = "error";
        await almacen.guardar(op);
        bloqueados.add(op.registroId);
        avisar({ tipo: "error", op, error });
      }
    }
    const resumen = await resumir();
    avisar({ tipo: "fin", enviadas, resumen });
    return { enviadas, resumen };
  }

  // Una sola sincronización a la vez. Si piden otra mientras una está en
  // curso (ej: el turno se está enviando y se guarda su OT), al terminar se
  // da UNA vuelta más para que lo nuevo no espere al siguiente envío.
  let otraVuelta = null;
  function sincronizar(opciones) {
    if (enCurso) {
      otraVuelta = { forzar: Boolean(otraVuelta?.forzar || opciones?.forzar) };
      return enCurso;
    }
    enCurso = (async () => {
      let resultado = await procesar(opciones);
      while (otraVuelta) {
        const siguiente = otraVuelta;
        otraVuelta = null;
        resultado = await procesar(siguiente);
      }
      return resultado;
    })().finally(() => (enCurso = null));
    return enCurso;
  }

  async function resumir() {
    const ops = await almacen.todas();
    const cuenta = (estado) => ops.filter((o) => o.estado === estado).length;
    return { pendientes: cuenta("pendiente"), errores: cuenta("error"), conflictos: cuenta("conflicto"), total: ops.length };
  }

  // Descartar una operación trabada (la persona decidió no enviarla)
  async function descartar(opId) {
    await almacen.quitar(opId);
    avisar({ tipo: "descartada", opId });
  }

  // Volver a intentar una operación en "error" (ej: después de corregirla)
  async function reintentar(opId, nuevosDatos) {
    const op = (await almacen.todas()).find((o) => o.id === opId);
    if (!op) return;
    if (nuevosDatos) op.datos = nuevosDatos;
    Object.assign(op, { estado: "pendiente", intentos: 0, proximoIntento: 0, ultimoError: "" });
    await almacen.guardar(op);
  }

  return {
    insertar: (tabla, registroId, fila) => agregar("insertar", tabla, registroId, fila),
    actualizar: (tabla, registroId, version, cambios) => agregar("actualizar", tabla, registroId, cambios, version),
    sincronizar,
    resumir,
    operaciones: () => almacen.todas(),
    descartar,
    reintentar,
    borrarTodo: () => almacen.borrarTodo(),
    alCambiar: (fn) => (oyentes.add(fn), () => oyentes.delete(fn)),
  };
}

/* ---------- Disparadores automáticos (en el navegador) ----------
   No dependemos de "Background Sync" (no todos los navegadores lo tienen):
   se sincroniza al volver internet, al volver a la app y cada minuto
   mientras haya algo pendiente. */
export function sincronizarSolo(cola, { cadaMs = 60 * 1000 } = {}) {
  // forzar: al volver internet o a la app se envía YA, sin esperar el
  // tiempo de reintento que quedó programado mientras no había conexión
  const intentar = (forzar = false) => {
    if (navigator.onLine !== false) cola.sincronizar({ forzar }).catch(() => {});
  };
  const alVolverInternet = () => intentar(true);
  const alVolver = () => document.visibilityState === "visible" && intentar(true);
  window.addEventListener("online", alVolverInternet);
  document.addEventListener("visibilitychange", alVolver);
  const reloj = setInterval(async () => {
    if ((await cola.resumir()).pendientes > 0) intentar();
  }, cadaMs);
  intentar();
  // Devuelve cómo apagarlo (al cerrar sesión)
  return () => {
    window.removeEventListener("online", alVolverInternet);
    document.removeEventListener("visibilitychange", alVolver);
    clearInterval(reloj);
  };
}
