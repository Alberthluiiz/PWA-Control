/* =========================================================
   REPORTE EXCEL DEL COORDINADOR (.xlsx)
   =========================================================
   Lo usa el tablero de cumplimiento (pantallas/coordinador.js).
   Un libro con 2 hojas del mes que se está viendo:
     1. "Cumplimiento": una fila por auxiliar (fórmula de
        servicios/cumplimiento.js).
     2. "OT del mes": todas las OT de sus auxiliares de ese mes, con
        su estado, si fue corregida y el comentario del coordinador.

   Mismo método que pantallas/excel.js (XML a mano + utilidades/zip.js,
   sin librerías ni internet). Es un archivo aparte para no tocar el
   reporte del auxiliar, que ya funciona.
   ========================================================= */
import { crearZip } from "../utilidades/zip.js";
import { descargarArchivo } from "../utilidades/descargar.js";
import { fechaDeHoy, formatearFecha } from "../utilidades/fechas.js";
import { ESTADOS_OT, TIPOS_OT } from "../servicios/ot.js";
import { META_EFICIENCIA } from "../config.js";
import { nombreDiferencia } from "../utilidades/dinero.js";

/* ---------- 1. Celdas ---------- */
function textoXML(valor) {
  return String(valor ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, "");
}
const letra = (c) => String.fromCharCode(65 + c);

function celda(fila, columna, valor, estilo) {
  const ref = `${letra(columna)}${fila}`;
  if (valor === null || valor === undefined || valor === "") return `<c r="${ref}" s="${estilo}"/>`;
  if (typeof valor === "number") return `<c r="${ref}" s="${estilo}"><v>${valor}</v></c>`;
  return `<c r="${ref}" s="${estilo}" t="inlineStr"><is><t xml:space="preserve">${textoXML(valor)}</t></is></c>`;
}

/* ---------- 2. Estilos (número = fila de <cellXfs>) ---------- */
const E = { titulo: 1, encabezado: 2, texto: 3, centrado: 4, dinero: 5, porcentaje: 6, verde: 7, rojo: 8, etiqueta: 9 };

function estilos() {
  const borde = '<border><left style="thin"><color rgb="FFBFBFBF"/></left><right style="thin"><color rgb="FFBFBFBF"/></right><top style="thin"><color rgb="FFBFBFBF"/></top><bottom style="thin"><color rgb="FFBFBFBF"/></bottom><diagonal/></border>';
  const relleno = (color) => `<fill><patternFill patternType="solid"><fgColor rgb="FF${color}"/><bgColor indexed="64"/></patternFill></fill>`;
  const xf = (font, fill, alineacion = "", numero = 0) =>
    `<xf numFmtId="${numero}" fontId="${font}" fillId="${fill}" borderId="1" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"${numero ? ' applyNumberFormat="1"' : ""}><alignment vertical="center" wrapText="1"${alineacion}/></xf>`;
  const centro = ' horizontal="center"';
  // numFmtId 2 = "0.00"; 9 = "0%" (formatos que Excel ya trae)
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
<fonts count="5">
<font><sz val="11"/><name val="Calibri"/></font>
<font><b/><sz val="14"/><color rgb="FFFFFFFF"/><name val="Calibri"/></font>
<font><b/><sz val="11"/><name val="Calibri"/></font>
<font><b/><sz val="11"/><color rgb="FF15803D"/><name val="Calibri"/></font>
<font><b/><sz val="11"/><color rgb="FFB91C1C"/><name val="Calibri"/></font>
</fonts>
<fills count="5">
<fill><patternFill patternType="none"/></fill>
<fill><patternFill patternType="gray125"/></fill>
${relleno("EC6608")}${relleno("FDBA74")}${relleno("F3F4F6")}
</fills>
<borders count="2"><border><left/><right/><top/><bottom/><diagonal/></border>${borde}</borders>
<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>
<cellXfs count="10">
<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>
${xf(1, 2, centro)}${xf(2, 3, centro)}${xf(0, 0)}${xf(0, 0, centro)}
${xf(0, 0, ' horizontal="right"', 2)}${xf(2, 0, centro, 9)}${xf(3, 0, centro)}${xf(4, 0, centro)}${xf(2, 4)}
</cellXfs>
<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles>
</styleSheet>`;
}

/* ---------- 3. Una hoja: título, datos del reporte y tabla ---------- */
function hoja({ titulo, datos, encabezados, filas, anchos }) {
  const ultima = letra(encabezados.length - 1);
  const xmlFilas = [];
  const combinadas = [`A1:${ultima}1`];
  xmlFilas.push(`<row r="1" ht="30" customHeight="1">${celda(1, 0, titulo, E.titulo)}</row>`);
  datos.forEach(([etiqueta, valor], i) => {
    const n = 2 + i;
    xmlFilas.push(`<row r="${n}">${celda(n, 0, etiqueta, E.etiqueta)}${celda(n, 1, valor, E.texto)}${celda(n, 2, "", E.texto)}</row>`);
    combinadas.push(`B${n}:C${n}`);
  });
  const cabecera = datos.length + 3;
  xmlFilas.push(`<row r="${cabecera}" ht="22" customHeight="1">${encabezados.map((t, c) => celda(cabecera, c, t, E.encabezado)).join("")}</row>`);
  filas.forEach((columnas, i) => {
    const n = cabecera + 1 + i;
    xmlFilas.push(`<row r="${n}">${columnas.map(([valor, estilo], c) => celda(n, c, valor, estilo)).join("")}</row>`);
  });
  const fin = cabecera + Math.max(filas.length, 1);
  return {
    filtro: `$A$${cabecera}:$${ultima}$${fin}`,
    xml: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
<sheetViews><sheetView workbookViewId="0" showGridLines="0"><pane ySplit="${cabecera}" topLeftCell="A${cabecera + 1}" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews>
<sheetFormatPr defaultRowHeight="18"/>
<cols>${anchos.map((a, c) => `<col min="${c + 1}" max="${c + 1}" width="${a}" customWidth="1"/>`).join("")}</cols>
<sheetData>${xmlFilas.join("")}</sheetData>
<autoFilter ref="A${cabecera}:${ultima}${fin}"/>
<mergeCells count="${combinadas.length}">${combinadas.map((m) => `<mergeCell ref="${m}"/>`).join("")}</mergeCells>
<pageMargins left="0.5" right="0.5" top="0.6" bottom="0.6" header="0.3" footer="0.3"/>
<pageSetup orientation="landscape" fitToWidth="1" fitToHeight="0"/>
</worksheet>`,
  };
}

/* ---------- 4. El libro ----------
   filas:   [{ perfil: {id, full_name, username}, r: resultado de cumplimientoMes }]
   ots:     filas de work_orders de ese mes (Supabase)
   estadoDe(ot) → "pendiente" | "valida" | "no-valida"
   anio, mes (0 a 11), nombreMes ("Diciembre 2026"), coordinador (nombre) */
export function exportarCumplimiento({ filas, ots, estadoDe, anio, mes, nombreMes, coordinador }) {
  const datos = [
    ["Coordinador", coordinador],
    ["Mes", nombreMes],
    ["Generado", formatearFecha(fechaDeHoy())],
  ];
  const grupo = (r) => (r.sinRegistros ? "Sin registros" : r.cumple ? "Cumple" : "No cumple");
  const ordenadas = [...filas].sort((a, b) => a.perfil.full_name.localeCompare(b.perfil.full_name, "es"));

  const h1 = hoja({
    titulo: `CUMPLIMIENTO DEL MES · ${nombreMes.toUpperCase()} · META ${META_EFICIENCIA} %`,
    datos,
    encabezados: ["Auxiliar", "Usuario", "Turnos", "Cuadrados", "Con OT validada", "En contra", "Esperan respuesta", "Cumplimiento", "Estado"],
    anchos: [30, 16, 10, 11, 15, 11, 16, 14, 15],
    filas: ordenadas.map(({ perfil, r }) => [
      [perfil.full_name, E.texto],
      [perfil.username, E.texto],
      [r.total, E.centrado],
      [r.cuadrados, E.centrado],
      [r.cubiertos, E.centrado],
      [r.enContra, E.centrado],
      [r.enEspera, E.centrado],
      [r.sinRegistros ? "" : Math.round(r.porcentaje) / 100, E.porcentaje],
      [grupo(r), r.sinRegistros ? E.centrado : r.cumple ? E.verde : E.rojo],
    ]),
  });

  const nombreDe = new Map(filas.map((f) => [f.perfil.id, f.perfil.full_name]));
  const otsOrdenadas = [...ots].sort(
    (a, b) => (nombreDe.get(a.auxiliary_id) || "").localeCompare(nombreDe.get(b.auxiliary_id) || "", "es") || a.ot_date.localeCompare(b.ot_date),
  );
  const h2 = hoja({
    titulo: `ÓRDENES DE TRABAJO · ${nombreMes.toUpperCase()}`,
    datos,
    encabezados: ["Auxiliar", "N° OT", "Fecha", "Incidencia", "Diferencia", "Monto ($)", "Estado", "Corregida", "OR que la dio", "Motivo", "Comentario del coordinador"],
    anchos: [26, 16, 12, 22, 12, 11, 12, 11, 24, 34, 34],
    filas: otsOrdenadas.map((ot) => {
      const estado = estadoDe(ot);
      return [
        [nombreDe.get(ot.auxiliary_id) || "", E.texto],
        [ot.number, E.centrado],
        [formatearFecha(ot.ot_date), E.centrado],
        [TIPOS_OT[ot.incident_type] || ot.incident_type, E.texto],
        [nombreDiferencia(ot.difference_type), E.centrado],
        [ot.amount_cents / 100, E.dinero],
        [ESTADOS_OT[estado].texto, estado === "valida" ? E.verde : estado === "no-valida" ? E.rojo : E.centrado],
        [ot.corrected ? "Sí" : "", E.centrado],
        [ot.operator_name || "", E.texto],
        [ot.reason, E.texto],
        [ot.coordinator_comment, E.texto],
      ];
    }),
  });

  const REL = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
  const TIPO = "application/vnd.openxmlformats-officedocument.spreadsheetml";
  const archivos = [
    {
      nombre: "[Content_Types].xml",
      datos: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="${TIPO}.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="${TIPO}.worksheet+xml"/><Override PartName="/xl/worksheets/sheet2.xml" ContentType="${TIPO}.worksheet+xml"/><Override PartName="/xl/styles.xml" ContentType="${TIPO}.styles+xml"/></Types>`,
    },
    {
      nombre: "_rels/.rels",
      datos: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="${REL}/officeDocument" Target="xl/workbook.xml"/></Relationships>`,
    },
    {
      nombre: "xl/workbook.xml",
      datos: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="${REL}"><sheets><sheet name="Cumplimiento" sheetId="1" r:id="rId1"/><sheet name="OT del mes" sheetId="2" r:id="rId2"/></sheets><definedNames><definedName name="_xlnm._FilterDatabase" localSheetId="0" hidden="1">Cumplimiento!${h1.filtro}</definedName><definedName name="_xlnm._FilterDatabase" localSheetId="1" hidden="1">'OT del mes'!${h2.filtro}</definedName></definedNames></workbook>`,
    },
    {
      nombre: "xl/_rels/workbook.xml.rels",
      datos: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="${REL}/worksheet" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Type="${REL}/worksheet" Target="worksheets/sheet2.xml"/><Relationship Id="rId3" Type="${REL}/styles" Target="styles.xml"/></Relationships>`,
    },
    { nombre: "xl/styles.xml", datos: estilos() },
    { nombre: "xl/worksheets/sheet1.xml", datos: h1.xml },
    { nombre: "xl/worksheets/sheet2.xml", datos: h2.xml },
  ];
  const libro = crearZip(archivos, `${TIPO}.sheet`);
  descargarArchivo(libro, `cumplimiento-${anio}-${String(mes + 1).padStart(2, "0")}.xlsx`);
}
