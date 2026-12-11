/* =========================================================
   AVISOS AL INSTANTE (Supabase Realtime, sin librerías)
   =========================================================
   Abre una conexión en vivo (WebSocket) con Supabase y escucha SOLO
   los avisos nuevos de la persona con la sesión abierta. La base de
   datos aplica las mismas reglas de seguridad (RLS): nadie recibe
   avisos de otro.

   Cuando llega un aviso se llama a "alLlegar" (la app vuelve a traer
   sus datos). Si la conexión se corta, se reintenta sola con esperas
   cada vez más largas. Es un "extra": si no funciona, la app igual se
   actualiza cada 2 minutos y al volver a la app.

   Protocolo: el de Phoenix (el servidor de Realtime), versión 1.0.0:
   mensajes JSON { topic, event, payload, ref }.
   ========================================================= */
import { URL_SUPABASE, CLAVE_PUBLICA_SUPABASE } from "../../config.js";
import { tokenActual } from "./cliente.js";

const LATIDO_MS = 25 * 1000; // el servidor corta si no recibe señales
const ESPERA_MINIMA_MS = 2 * 1000;
const ESPERA_MAXIMA_MS = 60 * 1000;
const RENOVAR_TOKEN_MS = 10 * 60 * 1000;

export function escucharAvisos(usuarioId, alLlegar) {
  const url = `${URL_SUPABASE.replace(/^http/, "ws")}/realtime/v1/websocket?apikey=${encodeURIComponent(CLAVE_PUBLICA_SUPABASE)}&vsn=1.0.0`;
  const tema = `realtime:avisos-${usuarioId}`;
  let socket = null;
  let referencia = 0;
  let latido = null;
  let renovar = null;
  let reintento = null;
  let intentos = 0;
  let apagado = false;

  const enviar = (topic, event, payload = {}) => {
    if (socket?.readyState === WebSocket.OPEN) {
      socket.send(JSON.stringify({ topic, event, payload, ref: String(++referencia) }));
    }
  };

  function limpiar() {
    clearInterval(latido);
    clearInterval(renovar);
    latido = renovar = null;
  }

  function reconectar() {
    limpiar();
    if (apagado) return;
    const espera = Math.min(ESPERA_MAXIMA_MS, ESPERA_MINIMA_MS * 2 ** intentos++);
    clearTimeout(reintento);
    reintento = setTimeout(conectar, espera);
  }

  async function conectar() {
    if (apagado || navigator.onLine === false) return;
    let token;
    try {
      token = await tokenActual();
    } catch {
      return reconectar(); // sin sesión o sin internet: probar después
    }
    if (apagado) return;
    socket = new WebSocket(url);
    socket.addEventListener("open", () => {
      intentos = 0;
      enviar(tema, "phx_join", {
        config: {
          broadcast: { self: false },
          presence: { key: "" },
          postgres_changes: [{ event: "INSERT", schema: "public", table: "notifications", filter: `recipient_id=eq.${usuarioId}` }],
          private: false,
        },
        access_token: token,
      });
      latido = setInterval(() => enviar("phoenix", "heartbeat"), LATIDO_MS);
      // El token vence cada hora: mandarle el nuevo al servidor
      renovar = setInterval(async () => {
        try {
          enviar(tema, "access_token", { access_token: await tokenActual() });
        } catch {
          /* se reintenta en la próxima vuelta */
        }
      }, RENOVAR_TOKEN_MS);
    });
    socket.addEventListener("message", (evento) => {
      let mensaje;
      try {
        mensaje = JSON.parse(evento.data);
      } catch {
        return;
      }
      if (mensaje.topic === tema && mensaje.event === "postgres_changes") alLlegar();
    });
    socket.addEventListener("close", reconectar);
    socket.addEventListener("error", () => socket?.close());
  }

  // Al volver internet: reconectar ya, sin esperar
  const alVolverInternet = () => {
    if (socket?.readyState === WebSocket.OPEN) return;
    intentos = 0;
    clearTimeout(reintento);
    conectar();
  };
  window.addEventListener("online", alVolverInternet);
  conectar();

  // Devuelve cómo apagarlo (al cerrar sesión)
  return () => {
    apagado = true;
    window.removeEventListener("online", alVolverInternet);
    clearTimeout(reintento);
    limpiar();
    if (socket) {
      socket.removeEventListener("close", reconectar);
      socket.close();
    }
    socket = null;
  };
}
