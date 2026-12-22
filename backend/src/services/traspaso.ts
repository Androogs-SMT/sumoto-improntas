import { PDFDocument, StandardFonts, degrees } from 'pdf-lib';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

// Rellena el "Formulario de solicitud de trámites del Registro Nacional Automotor" (plano, sin campos):
// los números en la sección 16 y en las casillas de improntas del reverso.
// Coordenadas medidas sobre el PDF oficial; si el organismo actualiza el formato, hay que revisarlas.
//
// Referencia PyMuPDF->pdf-lib: pdf-lib usa origen abajo-izquierda; la página es carta horizontal 792x612.

const ALTO = 612;

interface Datos {
  vin: string;
  numero_chasis: string | null;
  numero_motor: string | null;
}

/** Escribe horizontal en la página 1. yMn es la coordenada medida desde arriba (PyMuPDF). */
function escribir(pagina: any, texto: string, x: number, yMn: number, fuente: any, tam: number) {
  pagina.drawText(texto, { x, y: ALTO - yMn, size: tam, font: fuente });
}

/** Escribe vertical (de abajo hacia arriba, como las etiquetas del reverso) en la página 2.
 *  La casilla es una franja vertical; el texto rota 90° antihorario y queda centrado en ella. */
function escribirVertical(pagina: any, texto: string, xCentro: number, y0Pdf: number, largo: number, fuente: any, tam: number) {
  const ancho = fuente.widthOfTextAtSize(texto, tam);
  const inicio = y0Pdf + Math.max(8, (largo - ancho) / 2);
  pagina.drawText(texto, { x: xCentro - tam * 0.35, y: inicio, size: tam, font: fuente, rotate: degrees(90) });
}

export async function formularioTraspaso(datos: Datos): Promise<Uint8Array> {
  const bytes = await readFile(fileURLToPath(new URL('../../assets/formulario-traspaso.pdf', import.meta.url)));
  const doc = await PDFDocument.load(bytes);
  const fuente = await doc.embedFont(StandardFonts.HelveticaBold);
  const [p1, p2] = doc.getPages();

  // --- Página 1, sección 16: filas de escritura (medidas: rótulo encima, espacio de llenado abajo) ---
  const filas = { motor: 233, chasis: 259, vin: 315 } as const; // centro vertical de cada espacio, medido desde arriba
  const tam16 = 10;
  if (datos.numero_motor) escribir(p1, datos.numero_motor, 573, filas.motor - tam16 * 0.35, fuente, tam16);
  if (datos.numero_chasis) escribir(p1, datos.numero_chasis, 573, filas.chasis - tam16 * 0.35, fuente, tam16);
  escribir(p1, datos.vin, 573, filas.vin - tam16 * 0.35, fuente, tam16);

  // --- Página 2: casillas de improntas (franjas verticales en el borde derecho) ---
  // Medidas: borde útil x 713–761; motor y 30–300 y chasis y 302–574 (desde arriba).
  // En pdf-lib (origen abajo): motor ocupa y 312–582, chasis y 38–308.
  const tamImpronta = 18;
  const xCentro = 713 + 24; // centro de la franja útil de 48 pt
  if (datos.numero_chasis) escribirVertical(p2, datos.numero_chasis, xCentro, 38, 270, fuente, tamImpronta);
  if (datos.numero_motor) escribirVertical(p2, datos.numero_motor, xCentro, 312, 270, fuente, tamImpronta);

  return doc.save();
}
