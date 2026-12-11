/* =========================================================
   VENTANAS CON EL ESTILO DE LA APP
   =========================================================
   Reemplazan a alert(), confirm() y prompt() del navegador, que se ven
   distintas en cada celular y no siguen los colores de la app.

     await avisar("Texto", { titulo, tipo })                → nada
     await confirmar("Texto", { titulo, aceptar, peligro }) → true / false
     await pedirTexto("Texto", { titulo, etiqueta, valor }) → texto o null

   tipo: "info" (por defecto), "exito", "error", "alerta".
   Los saltos de línea (\n) del texto se respetan.
   Usa un <dialog> nativo: se cierra con "Atrás"/Esc (= Cancelar) y queda
   por encima de cualquier otra ventana abierta.
   ========================================================= */

const ICONOS = {
  info: '<circle cx="12" cy="12" r="10"/><path d="M12 16v-4M12 8h.01"/>',
  exito: '<circle cx="12" cy="12" r="10"/><path d="m8 12 3 3 5-6"/>',
  error: '<circle cx="12" cy="12" r="10"/><path d="m15 9-6 6M9 9l6 6"/>',
  alerta: '<path d="M10.3 3.9 1.8 18a2 2 0 0 0 1.7 3h17a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0z"/><path d="M12 9v4M12 17h.01"/>',
  pregunta: '<circle cx="12" cy="12" r="10"/><path d="M9.1 9a3 3 0 0 1 5.8 1c0 2-3 3-3 3M12 17h.01"/>',
};

let cola = Promise.resolve(); // una ventana a la vez, en orden

function crearVentana({ titulo, texto, tipo, botones, campo }) {
  const dialogo = document.createElement("dialog");
  dialogo.className = `dialogo ventana ventana-${tipo}`;
  dialogo.setAttribute("aria-labelledby", "ventana-titulo");
  dialogo.setAttribute("aria-describedby", "ventana-texto");

  const icono = document.createElement("div");
  icono.className = "ventana-icono";
  icono.setAttribute("aria-hidden", "true");
  // Los iconos son constantes de este archivo (nunca texto de la persona)
  icono.innerHTML = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${ICONOS[tipo] || ICONOS.info}</svg>`;

  const h2 = document.createElement("h2");
  h2.id = "ventana-titulo";
  h2.textContent = titulo;

  const p = document.createElement("p");
  p.id = "ventana-texto";
  p.className = "ventana-texto";
  p.textContent = texto; // textContent: nunca se interpreta como HTML

  dialogo.append(icono, h2, p);

  let entrada = null;
  if (campo) {
    const label = document.createElement("label");
    label.className = "campo";
    const span = document.createElement("span");
    span.textContent = campo.etiqueta || "";
    entrada = document.createElement("input");
    entrada.type = "text";
    entrada.value = campo.valor || "";
    entrada.autocomplete = "off";
    if (campo.inputmode) entrada.inputMode = campo.inputmode;
    label.append(span, entrada);
    dialogo.appendChild(label);
  }

  const fila = document.createElement("div");
  fila.className = botones.length > 1 ? "ventana-botones" : "ventana-botones ventana-botones-uno";
  const creados = botones.map((b) => {
    const boton = document.createElement("button");
    boton.type = "button";
    boton.className = b.clase;
    boton.textContent = b.texto;
    boton.dataset.valor = b.valor;
    fila.appendChild(boton);
    return boton;
  });
  dialogo.appendChild(fila);
  return { dialogo, entrada, creados };
}

function abrir(opciones) {
  const paso = cola.then(
    () =>
      new Promise((resolver) => {
        const { dialogo, entrada, creados } = crearVentana(opciones);
        let respuesta = opciones.alCancelar;
        const cerrar = (valor) => {
          respuesta = valor;
          dialogo.close();
        };
        creados.forEach((boton) =>
          boton.addEventListener("click", () => {
            const aceptar = boton.dataset.valor === "aceptar";
            cerrar(aceptar ? (entrada ? entrada.value : true) : opciones.alCancelar);
          }),
        );
        entrada?.addEventListener("keydown", (e) => {
          if (e.key === "Enter") {
            e.preventDefault();
            cerrar(entrada.value);
          }
        });
        dialogo.addEventListener("close", () => {
          dialogo.remove();
          resolver(respuesta);
        });
        document.body.appendChild(dialogo);
        dialogo.showModal();
        // El foco va al campo, o al botón "seguro" (Cancelar si es peligroso)
        if (entrada) entrada.focus();
        else (opciones.peligro ? creados[0] : creados.at(-1)).focus();
      }),
  );
  cola = paso.catch(() => {});
  return paso;
}

export function avisar(texto, { titulo = "Aviso", tipo = "info", aceptar = "Entendido" } = {}) {
  return abrir({
    titulo,
    texto,
    tipo,
    alCancelar: undefined,
    botones: [{ texto: aceptar, clase: "boton-principal", valor: "aceptar" }],
  }).then(() => undefined);
}

export function confirmar(
  texto,
  { titulo = "¿Confirmas?", aceptar = "Aceptar", cancelar = "Cancelar", peligro = false, tipo } = {},
) {
  return abrir({
    titulo,
    texto,
    tipo: tipo || (peligro ? "alerta" : "pregunta"),
    peligro,
    alCancelar: false,
    botones: [
      { texto: cancelar, clase: "boton-secundario", valor: "cancelar" },
      { texto: aceptar, clase: peligro ? "boton-principal boton-principal-peligro" : "boton-principal", valor: "aceptar" },
    ],
  }).then(Boolean);
}

export function pedirTexto(
  texto,
  { titulo = "Escribe", etiqueta = "", valor = "", aceptar = "Aceptar", cancelar = "Cancelar", inputmode } = {},
) {
  return abrir({
    titulo,
    texto,
    tipo: "pregunta",
    alCancelar: null,
    campo: { etiqueta, valor, inputmode },
    botones: [
      { texto: cancelar, clase: "boton-secundario", valor: "cancelar" },
      { texto: aceptar, clase: "boton-principal", valor: "aceptar" },
    ],
  });
}
