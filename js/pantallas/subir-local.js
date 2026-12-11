/* =========================================================
   SUBIR LOS REGISTROS DE LA VERSIÓN LOCAL (solo modo en línea)
   =========================================================
   Si el celular tiene turnos, OT o descuentos del modo local (v1.5.1),
   el auxiliar puede pasarlos a SU cuenta:
     1. elige cuál perfil local es el suyo (un celular puede tener varios)
     2. ve cuántos registros hay y confirma
     3. se suben con adaptador-supabase.js → subirRegistrosLocales
        (sin duplicados, OT pendientes, sin fotos, sin borrar nada)

   La ventana se ofrece SOLA una vez por cuenta en este celular. Después
   queda el botón "Subir registros de este celular" en el perfil.
   Lo carga pantallas/sesion.js.
   ========================================================= */
import * as enLinea from "../datos/adaptador-supabase.js";
import { CLAVES, leerJSON } from "../datos/almacen-local.js";
import { usuarioActivo } from "../servicios/usuarios.js";
import { mismoId } from "../utilidades/ids.js";
import { confirmar } from "../utilidades/dialogos.js";

const $ = (selector) => document.querySelector(selector);
const dialogo = $("#dialogo-subir");
const selector = $("#subir-perfil");
const resumen = $("#subir-resumen");
const resultado = $("#subir-resultado");
const listaProblemas = $("#subir-problemas");
const botonSubir = $("#subir-confirmar");
const botonCerrar = $("#subir-cerrar");

const claveVisto = (id) => `pwa-control-subir-ofrecido-${id}`;
const plural = (n, uno, varios) => `${n} ${n === 1 ? uno : varios}`;

// Perfiles del modo local que tienen algo guardado
function datosLocales() {
  const leerLista = (clave) => {
    const valor = leerJSON(clave, []);
    return Array.isArray(valor) ? valor : [];
  };
  const turnos = leerLista(CLAVES.turnos);
  const ot = leerLista(CLAVES.ot);
  const descuentos = leerLista(CLAVES.descuentos);
  const usuarios = leerJSON(CLAVES.usuarios, { lista: [] });
  const perfiles = Array.isArray(usuarios?.lista) ? usuarios.lista : [];
  return perfiles
    .map((p) => {
      const suyo = (r) => mismoId(r.usuarioId, p.id);
      return { id: p.id, nombre: p.nombre || "Sin nombre", turnos: turnos.filter(suyo), ot: ot.filter(suyo), descuentos: descuentos.filter(suyo) };
    })
    .filter((p) => p.turnos.length || p.ot.length || p.descuentos.length);
}

const esAuxiliar = () => usuarioActivo()?.rol === "av";
export const hayDatosLocales = () => esAuxiliar() && datosLocales().length > 0;

function pintarResumen() {
  const p = datosLocales().find((x) => String(x.id) === selector.value);
  resumen.textContent = p
    ? `${p.nombre}: ${plural(p.turnos.length, "turno", "turnos")}, ${plural(p.ot.length, "OT", "OT")} y ${plural(p.descuentos.length, "descuento", "descuentos")}.`
    : "";
}

export function abrirSubida() {
  const perfiles = datosLocales();
  if (!esAuxiliar() || !perfiles.length) return;
  selector.innerHTML = "";
  if (perfiles.length > 1) selector.appendChild(new Option("Elige tu perfil…", ""));
  for (const p of perfiles) selector.appendChild(new Option(p.nombre, String(p.id)));
  pintarResumen();
  resultado.hidden = true;
  listaProblemas.hidden = true;
  listaProblemas.innerHTML = "";
  botonSubir.hidden = false;
  botonSubir.disabled = !selector.value;
  botonCerrar.textContent = "Ahora no";
  if (!dialogo.open) dialogo.showModal();
}

// Ofrecerla sola, una sola vez por cuenta en este celular
export function ofrecerSubida() {
  const perfil = usuarioActivo();
  if (!perfil || !hayDatosLocales() || localStorage.getItem(claveVisto(perfil.id))) return;
  localStorage.setItem(claveVisto(perfil.id), "1");
  abrirSubida();
}

selector.addEventListener("change", () => {
  pintarResumen();
  botonSubir.disabled = !selector.value;
});

botonSubir.addEventListener("click", async () => {
  const p = datosLocales().find((x) => String(x.id) === selector.value);
  if (!p) return;
  if (!(await confirmar(`Los registros de "${p.nombre}" se subirán a tu cuenta (${usuarioActivo().nombre}).\nSolo hazlo si ese perfil es tuyo.`, { titulo: "¿Subir tus registros?", aceptar: "Subir" }))) return;
  botonSubir.disabled = true;
  botonSubir.textContent = "Subiendo…";
  try {
    const r = await enLinea.subirRegistrosLocales(p);
    const s = r.subidos;
    const total = s.turnos + s.ot + s.descuentos;
    resultado.textContent = total
      ? `Listo: ${plural(s.turnos, "turno", "turnos")}, ${plural(s.ot, "OT", "OT")} y ${plural(s.descuentos, "descuento", "descuentos")} se enviarán a tu cuenta${navigator.onLine === false ? " cuando vuelva internet" : ""}.` +
        (r.yaEstaban ? ` ${plural(r.yaEstaban, "ya estaba subido", "ya estaban subidos")}.` : "")
      : r.yaEstaban
        ? "Todo ya estaba subido. No se repitió nada."
        : "No había nada que subir.";
    resultado.hidden = false;
    if (r.problemas.length) {
      listaProblemas.innerHTML = "";
      const titulo = document.createElement("li");
      titulo.className = "aviso-item aviso-item-problema";
      titulo.textContent = `${plural(r.problemas.length, "registro no se pudo subir", "registros no se pudieron subir")} (siguen en este celular):`;
      listaProblemas.appendChild(titulo);
      for (const texto of r.problemas) {
        const li = document.createElement("li");
        li.className = "aviso-item";
        li.textContent = texto;
        listaProblemas.appendChild(li);
      }
      listaProblemas.hidden = false;
    }
    botonSubir.hidden = true;
    botonCerrar.textContent = "Cerrar";
  } catch (error) {
    resultado.textContent = error.message;
    resultado.hidden = false;
    botonSubir.disabled = false;
  } finally {
    botonSubir.textContent = "Subir mis registros";
  }
});

botonCerrar.addEventListener("click", () => dialogo.close());
$("#abrir-subir").addEventListener("click", () => {
  $("#dialogo-perfil").close();
  abrirSubida();
});
