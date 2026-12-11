/* =========================================================
   MENSAJE BREVE ("Turno registrado")
   =========================================================
   Una cajita que aparece abajo y se va sola a los 2 segundos.
   Usa la caja #mensaje-breve de index.html (role="status": los
   lectores de pantalla también la anuncian).
   ========================================================= */
const DURACION_MS = 2000;
let temporizador = null;

export function mostrarMensaje(texto) {
  const caja = document.querySelector("#mensaje-breve");
  if (!caja) return;
  clearTimeout(temporizador);
  caja.textContent = texto;
  caja.hidden = false;
  // Forzar el reinicio de la animación si ya se estaba mostrando
  caja.classList.remove("visible");
  void caja.offsetWidth;
  caja.classList.add("visible");
  temporizador = setTimeout(() => {
    caja.classList.remove("visible");
    caja.hidden = true;
  }, DURACION_MS);
}
