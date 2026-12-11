/* =========================================================
   CUMPLIMIENTO DEL MES (tablero del coordinador)
   =========================================================
   Fórmula acordada el 11/12/2026:

     cumplimiento = (turnos cuadrados + descuadres cubiertos) ÷ total de turnos

   - Un descuadre (faltante O sobrante) está "cubierto" si su turno tiene
     OT y TODAS sus OT están VALIDADAS por el coordinador.
   - Descuadre sin OT, con OT pendiente o con alguna OT no validada:
     cuenta EN CONTRA (la pendiente puede pasar a favor cuando se valide).
   - Cumple si llega a la meta (META_EFICIENCIA, 80 %).
   - Sin turnos en el mes: 0 %, "sin registros", no cumple.

   OJO: la pantalla de Inicio del auxiliar todavía usa la fórmula
   anterior (cuadrados ÷ total, en servicios/turnos.js → resumenMes).

   No toca el HTML ni sabe de dónde vienen los datos: recibe listas
   simples, así se puede probar solo.
     turnos: [{ id, cuadrado: true/false }]
     ots:    [{ turnoId, estado: "pendiente" | "valida" | "no-valida" }]
   ========================================================= */
import { META_EFICIENCIA } from "../config.js";

export function cumplimientoMes(turnos, ots, meta = META_EFICIENCIA) {
  const otsPorTurno = new Map();
  for (const ot of ots) {
    if (!ot.turnoId) continue;
    const id = String(ot.turnoId);
    if (!otsPorTurno.has(id)) otsPorTurno.set(id, []);
    otsPorTurno.get(id).push(ot);
  }

  let cuadrados = 0;
  let cubiertos = 0; // descuadres con todas sus OT validadas
  let enEspera = 0; // descuadres con alguna OT pendiente (y ninguna no validada)
  for (const turno of turnos) {
    if (turno.cuadrado) {
      cuadrados++;
      continue;
    }
    const susOT = otsPorTurno.get(String(turno.id)) || [];
    if (susOT.length && susOT.every((ot) => ot.estado === "valida")) cubiertos++;
    else if (susOT.some((ot) => ot.estado === "pendiente") && !susOT.some((ot) => ot.estado === "no-valida")) enEspera++;
  }

  const total = turnos.length;
  const aFavor = cuadrados + cubiertos;
  const porcentaje = total === 0 ? 0 : (aFavor / total) * 100;
  return {
    total,
    cuadrados,
    cubiertos,
    enEspera,
    enContra: total - aFavor, // incluye los que están en espera
    porcentaje,
    sinRegistros: total === 0,
    cumple: total > 0 && porcentaje >= meta,
    // Si se validaran todas las pendientes, ¿llegaría a la meta?
    cumpliriaConPendientes: total > 0 && ((aFavor + enEspera) / total) * 100 >= meta,
  };
}
