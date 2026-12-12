/* =========================================================
   SERVICIO DE DESCUENTOS
   =========================================================
   Calcula cuánto se te va a descontar en un mes, con las reglas del área:
     - Un FALTANTE se descuenta...
     - ...salvo la parte cubierta por una OT VÁLIDA (justificado).
     - La parte cubierta por una OT PENDIENTE está "en revisión".
     - Sin OT, o con OT NO VÁLIDA → a descontar.
     - Un SOBRANTE NUNCA se descuenta (desde 1.5.1). Se suma aparte, solo
       para mostrarlo, y NO compensa (no resta) ningún faltante.
   Además se registran a mano los descuentos que ya te aplicaron en el
   rol de pagos, para saber el SALDO pendiente.

   Un descuento aplicado:
   { id, periodo: "2026-11", fecha, montoCentavos, referencia, usuarioId, ... }
   ========================================================= */
import { datos } from "../datos/index.js";
import { idActivo } from "./usuarios.js";
import { turnosDelMes } from "./turnos.js";
import { misOT } from "./ot.js";
import { esDelMes, periodo } from "../utilidades/fechas.js";
import { mismoId } from "../utilidades/ids.js";

// Suma los montos de una lista de OT (en centavos)
const sumar = (lista) => lista.reduce((suma, ot) => suma + (ot.montoCentavos || 0), 0);

// Reparte el monto de UN turno descuadrado según sus OT.
//   Ej: faltante de 100 con una OT válida de 45:
//     justificado = 45 · revisión = 0 · a descontar = 55
//   Math.min evita justificar más de lo que faltó.
function repartir(monto, susOT) {
  let resto = monto;
  const justificado = Math.min(resto, sumar(susOT.filter((o) => o.estado === "valida")));
  resto -= justificado;
  const revision = Math.min(resto, sumar(susOT.filter((o) => o.estado === "pendiente")));
  resto -= revision;
  return { justificado, revision, descontar: resto };
}

// Un sobrante: nada se descuenta, nada queda en revisión ni justificado.
// Su monto va solo a "sobrante" (para mostrarlo), sea cual sea el estado
// de sus OT.
function montosSobrante(monto) {
  return { justificado: 0, revision: 0, descontar: 0, sobrante: monto, clase: monto ? "sobrante" : "sin-monto" };
}

// Clase que se muestra en la lista de detalle
function clase({ justificado, revision, descontar }) {
  if (descontar > 0) return "descontar";
  if (revision > 0) return "revision";
  if (justificado > 0) return "justificado";
  return "sin-monto";
}

export async function calcularMes(anio, mes) {
  const turnos = await turnosDelMes(anio, mes);
  const todasOT = await misOT();
  const aplicados = await descuentosAplicados(anio, mes);

  const detalle = [];

  // 1. Cada turno NO cuadrado del mes
  turnos
    .filter((t) => t.resultado === "no-cuadrada")
    .forEach((turno) => {
      const susOT = todasOT.filter((o) => mismoId(o.turnoId, turno.id));
      const monto = turno.montoCentavos || 0;
      if (turno.tipoDiferencia === "sobrante") {
        detalle.push({ turno, ot: susOT, monto, ...montosSobrante(monto) });
        return;
      }
      // "Otros" se descuenta como un faltante. Sin monto no hay nada que
      // descontar, y no es un error (con "Otros" el monto es opcional).
      const montos = repartir(monto, susOT);
      const sinMontoOtros = !monto && turno.tipoDiferencia === "otros";
      detalle.push({ turno, ot: susOT, monto, ...montos, sobrante: 0, clase: sinMontoOtros ? "otros-sin-monto" : clase(montos) });
    });

  // 2. OT del mes que NO están ligadas a ningún turno: cuentan solas
  todasOT
    .filter((o) => !o.turnoId && esDelMes(o.fecha, anio, mes))
    .forEach((ot) => {
      if (ot.tipoDiferencia === "sobrante") {
        detalle.push({ turno: null, ot: [ot], monto: ot.montoCentavos, ...montosSobrante(ot.montoCentavos) });
        return;
      }
      const montos = {
        justificado: ot.estado === "valida" ? ot.montoCentavos : 0,
        revision: ot.estado === "pendiente" ? ot.montoCentavos : 0,
        descontar: ot.estado === "no-valida" ? ot.montoCentavos : 0,
      };
      detalle.push({ turno: null, ot: [ot], monto: ot.montoCentavos, ...montos, sobrante: 0, clase: clase(montos) });
    });

  // 3. Totales con reduce(): recorre la lista acumulando una suma
  const total = (campo) => detalle.reduce((suma, d) => suma + d[campo], 0);
  const aDescontar = total("descontar"); // solo faltantes
  const enRevision = total("revision");
  const justificado = total("justificado");
  const sobrantes = total("sobrante"); // informativo: NO se descuenta
  const yaDescontado = aplicados.reduce((suma, d) => suma + d.montoCentavos, 0);
  const saldo = Math.max(0, aDescontar - yaDescontado);

  detalle.sort((a, b) => (b.turno?.fecha || b.ot[0].fecha).localeCompare(a.turno?.fecha || a.ot[0].fecha));

  return {
    detalle,
    aplicados,
    aDescontar,
    enRevision,
    justificado,
    sobrantes,
    yaDescontado,
    saldo,
    // Lo máximo que se podría descontar si las OT pendientes salen no válidas
    maximo: saldo + enRevision,
    sinMonto: detalle.filter((d) => d.turno && !d.turno.montoCentavos && d.turno.tipoDiferencia !== "otros").length,
  };
}

// Descuentos que ya se aplicaron en el rol, de un mes
export async function descuentosAplicados(anio, mes) {
  const todos = await datos.listar("descuentos", { usuarioId: idActivo() });
  return todos.filter((d) => d.periodo === periodo(anio, mes));
}

export function registrarDescuento(anio, mes, campos) {
  return datos.crear("descuentos", { ...campos, periodo: periodo(anio, mes), usuarioId: idActivo() });
}

export const eliminarDescuento = (id) => datos.eliminar("descuentos", id);
