import sharp from 'sharp';
import { config } from '../config.js';

/** Revisión local antes de gastar una llamada de IA: tamaño, nitidez (varianza del laplaciano) y reflejo. */
export async function revisarCalidad(foto: Buffer) {
  const meta = await sharp(foto).metadata();
  const problemas: string[] = [];
  if (Math.min(meta.width ?? 0, meta.height ?? 0) < 480) problemas.push('Foto muy pequeña: acérquese y use la cámara principal.');

  const { data, info } = await sharp(foto).rotate().resize({ width: 800, height: 800, fit: 'inside' })
    .greyscale().raw().toBuffer({ resolveWithObject: true });
  const { width: w, height: h } = info;
  let n = 0, suma = 0, suma2 = 0, quemados = 0;
  for (let y = 1; y < h - 1; y++)
    for (let x = 1; x < w - 1; x++) {
      const i = y * w + x;
      const l = 4 * data[i] - data[i - 1] - data[i + 1] - data[i - w] - data[i + w];
      suma += l; suma2 += l * l; n++;
      if (data[i] >= 250) quemados++;
    }
  const nitidez = n ? suma2 / n - (suma / n) ** 2 : 0;
  const reflejo = n ? quemados / n : 0;
  if (nitidez < config.NITIDEZ_MINIMA) problemas.push('Imagen borrosa: enfoque el número y sostenga firme.');
  if (reflejo > config.REFLEJO_MAXIMO) problemas.push('Hay reflejo sobre el metal: use luz lateral o difusa.');
  return { nitidez: Math.round(nitidez), reflejo: Number(reflejo.toFixed(3)), problemas };
}
