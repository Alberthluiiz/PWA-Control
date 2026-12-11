/* =========================================================
   PWA: FUNCIONAR SIN INTERNET
   =========================================================
   Registrar el service worker (sw.js): guarda una copia de la app para
   que abra aunque no haya internet.
   1. "serviceWorker" in navigator → solo si el navegador lo soporta
   2. Se registra cuando la página ya cargó ("load", o ya mismo si ya
      pasó) para no hacerla más lenta
   ========================================================= */
if ("serviceWorker" in navigator) {
  // OJO: este archivo lo importa main.js después de varios "await", así que
  // la página puede haber terminado de cargar ya. Si "load" ya pasó,
  // esperarlo no sirve: nunca vuelve a ocurrir y la app quedaba sin service
  // worker (no se podía instalar ni abría sin internet). Arreglado en 1.6.1.
  const registrar = () => {
    navigator.serviceWorker
      .register("sw.js")
      .then((registro) => {
        // La app instalada casi nunca se "recarga": buscar versión nueva
        // cada vez que vuelve a primer plano
        document.addEventListener("visibilitychange", () => {
          if (document.visibilityState === "visible") registro.update().catch(() => {});
        });
      })
      .catch((error) => console.error("No se pudo registrar sw.js:", error));
  };
  if (document.readyState === "complete") registrar();
  else window.addEventListener("load", registrar, { once: true });

  // 3. Llegó una versión nueva (sw.js ya la guardó y tomó el control):
  //    avisar y recargar al aceptar. No se recarga sola para no perder lo
  //    que la persona esté escribiendo. La primera instalación no avisa.
  const habiaVersion = Boolean(navigator.serviceWorker.controller);
  let avisado = false;
  navigator.serviceWorker.addEventListener("controllerchange", async () => {
    if (!habiaVersion || avisado) return;
    avisado = true;
    const { confirmar } = await import("../utilidades/dialogos.js");
    const actualizar = await confirmar("Hay mejoras nuevas listas. Se recarga en un segundo; lo que tengas guardado no se pierde.", {
      titulo: "Nueva versión de la app",
      aceptar: "Actualizar ahora",
      cancelar: "Después",
      tipo: "info",
    });
    if (actualizar) location.reload();
  });
}
