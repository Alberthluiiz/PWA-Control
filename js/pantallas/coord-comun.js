/* =========================================================
   PANEL DEL COORDINADOR: lo que usan sus dos archivos
   =========================================================
   1.9.4: coordinador.js (bandeja y revisión) y cumplimiento-coord.js
   (tablero del mes) comparten estas dos ayudas.
   ========================================================= */
import { ESTADO_OT } from "../datos/supabase/coordinador.js";

// Estado de Supabase ("no_validada") → el de la app ("no-valida")
export const estadoApp = (ot) => ESTADO_OT[ot.status] || "pendiente";

// Mensaje de error en su cajita (o la esconde si no hay error)
export function mostrarError(caja, error) {
  caja.textContent = error
    ? error.tipo === "sin-conexion"
      ? "Sin conexión. Para revisar OT necesitas internet."
      : error.message
    : "";
  caja.hidden = !error;
}
