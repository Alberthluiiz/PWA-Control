/* =========================================================
   CELULARES Y ENLACE DE WHATSAPP
   =========================================================
   El celular se guarda en formato internacional (+593...), que es el
   que pide WhatsApp. La gente lo escribe como lo conoce: 0991234567.

   WhatsApp: no hay envío automático (haría falta la API de empresa de
   Meta). Se usa el enlace oficial wa.me, que abre el chat con el texto
   listo; el coordinador solo toca "Enviar".
   ========================================================= */

// "0991234567" | "991234567" | "593991234567" | "+593 99 123 4567"
//   → "+593991234567". Vacío → "". Devuelve null si no parece un celular.
export function normalizarCelular(texto) {
  const limpio = String(texto || "").replace(/[\s\-().]/g, "");
  if (!limpio) return "";
  if (/^\+[1-9]\d{7,14}$/.test(limpio)) return limpio;
  if (/^09\d{8}$/.test(limpio)) return `+593${limpio.slice(1)}`; // celular de Ecuador
  if (/^9\d{8}$/.test(limpio)) return `+593${limpio}`;
  if (/^5939\d{8}$/.test(limpio)) return `+${limpio}`;
  return null;
}

// "+593991234567" → "099 123 4567" (para mostrar, como se escribe en Ecuador)
export function mostrarCelular(celular) {
  if (!celular) return "";
  const m = /^\+593(9\d)(\d{3})(\d{4})$/.exec(celular);
  return m ? `0${m[1]} ${m[2]} ${m[3]}` : celular;
}

// Enlace que abre WhatsApp con el chat y el mensaje escritos
export function enlaceWhatsApp(celular, texto) {
  const numero = String(celular || "").replace(/^\+/, "");
  return `https://wa.me/${numero}?text=${encodeURIComponent(texto)}`;
}
