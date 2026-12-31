import { readdir, stat, rm } from 'node:fs/promises';
import { join, relative, resolve, sep } from 'node:path';
import { config } from '../config.js';
import { q } from '../db/pool.js';

/** Las fotos se escriben en el almacenamiento antes de que la transacción del registro confirme:
 *  si esta se revierte (un chasis repetido, un corte justo a la mitad), el archivo queda huérfano —
 *  ninguna impronta lo referencia y nadie vuelve a verlo, pero ocupa disco para siempre.
 *  En la crisis del volumen lleno los huérfanos eran casi la mitad del espacio, por los reintentos
 *  de los días de congestión. Esta limpieza los barre comparando el almacenamiento con la base:
 *  solo borra archivos que ninguna impronta referencia y que llevan más de un día quietos
 *  (la gracia protege escrituras cuya transacción sigue en vuelo). Corre al arrancar y una vez al día. */
const GRACIA_MS = 24 * 60 * 60 * 1000;

async function llavesReferenciadas(): Promise<Set<string>> {
  const rows = await q<{ k: string }>(
    `SELECT foto_key AS k FROM improntas
     UNION SELECT foto_contexto_key AS k FROM improntas WHERE foto_contexto_key IS NOT NULL`);
  return new Set(rows.map((r) => r.k));
}

async function* caminar(dir: string): AsyncGenerator<string> {
  // Una carpeta ilegible (el lost+found del volumen es del sistema y no da permiso) no aborta
  // la barrida: se omite y ya — el filtro de forma igual la habría dejado por fuera.
  let entradas;
  try { entradas = await readdir(dir, { withFileTypes: true }); }
  catch { return; }
  for (const e of entradas) {
    const p = join(dir, e.name);
    if (e.isDirectory()) yield* caminar(p);
    else if (e.isFile()) yield p;
  }
}

/** Barre las fotos huérfanas del almacenamiento local. Nunca tumba el servidor:
 *  cualquier error se reporta al registro y la limpieza se reintenta en la próxima corrida. */
export async function limpiarFotosHuerfanas(): Promise<void> {
  if (config.STORAGE_DRIVER !== 'local') return; // en S3 no aplica por ahora: el volumen era el que se llenaba
  try {
    const base = resolve(config.STORAGE_DIR);
    const referenciadas = await llavesReferenciadas();
    const ahora = Date.now();
    let borradas = 0, bytes = 0, revisadas = 0;
    for await (const p of caminar(base)) {
      // La forma esperada es <concesionario>/<moto>/<captura>-tipo.jpg — dos niveles de uuid justos.
      // Algo fuera de esa forma (el lost+found del volumen o cualquier archivo ajeno) no se toca jamás.
      const rel = relative(base, p).split(sep).join('/');
      const partes = rel.split('/');
      const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
      if (partes.length !== 3 || !uuid.test(partes[0]) || !uuid.test(partes[1]) || !/^\S+-(numero|contexto)\.jpg$/.test(partes[2])) continue;
      revisadas++;
      if (referenciadas.has(rel)) continue;
      const s = await stat(p);
      if (ahora - s.mtimeMs < GRACIA_MS) continue;
      await rm(p);
      borradas++;
      bytes += s.size;
    }
    if (borradas) console.log(`Limpieza: ${borradas} fotos huérfanas borradas, ${(bytes / 1048576).toFixed(1)} MB recuperados (de ${revisadas} archivos revisados).`);
    else console.log(`Limpieza: sin fotos huérfanas (${revisadas} archivos revisados).`);
  } catch (e) {
    console.error('Limpieza de fotos huérfanas falló (se reintenta en la próxima corrida):', (e as Error).message);
  }
}

/** Programa la limpieza sin bloquear el arranque ni detener la salida del servidor. */
export function programarLimpieza(): void {
  void limpiarFotosHuerfanas();
  setInterval(() => void limpiarFotosHuerfanas(), 24 * 60 * 60 * 1000).unref();
}
