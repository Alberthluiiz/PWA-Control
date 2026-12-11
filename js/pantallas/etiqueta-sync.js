/* =========================================================
   ETIQUETA DE ENVÍO de un registro (solo modo en línea)
   =========================================================
   Los registros del modo en línea traen "_sync" (ver
   datos/adaptador-supabase.js). Si todavía no llegó al servidor, la
   lista lo muestra con una etiqueta. En modo local no hay "_sync" y no
   se muestra nada.
   ========================================================= */
const TEXTOS = {
  pendiente: { texto: "Sin enviar", clase: "etiqueta-sync-espera" },
  error: { texto: "No enviado", clase: "etiqueta-sync-alerta" },
  conflicto: { texto: "Conflicto", clase: "etiqueta-sync-alerta" },
};

export function etiquetaSync(registro) {
  const datos = TEXTOS[registro?._sync];
  if (!datos) return null;
  const etiqueta = document.createElement("span");
  etiqueta.className = `etiqueta etiqueta-sync ${datos.clase}`;
  etiqueta.textContent = datos.texto;
  if (registro._error) etiqueta.title = registro._error;
  return etiqueta;
}

export const textoSync = (registro) => TEXTOS[registro?._sync]?.texto || "";
