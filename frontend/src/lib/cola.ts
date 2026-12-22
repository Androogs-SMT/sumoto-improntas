// Cola sin conexión: las capturas se guardan en el teléfono (IndexedDB) y se envían al volver la señal.
import { api, ErrorApi, sesion, type Impronta, type Tipo } from './api';

export interface Captura { captura_id: string; usuario_id: string; moto_id: string; tipo: Tipo; foto: Blob; contexto?: Blob; tomada_en: string; error?: string }

const abrir = () => new Promise<IDBDatabase>((ok, mal) => {
  const r = indexedDB.open('sumoto', 1);
  r.onupgradeneeded = () => r.result.createObjectStore('cola', { keyPath: 'captura_id' });
  r.onsuccess = () => ok(r.result);
  r.onerror = () => mal(r.error);
});
async function operar<T>(modo: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T>) {
  const db = await abrir();
  return new Promise<T>((ok, mal) => {
    const t = db.transaction('cola', modo);
    const r = fn(t.objectStore('cola'));
    t.oncomplete = () => { db.close(); ok(r.result); };
    t.onerror = t.onabort = () => { db.close(); mal(t.error); };
  });
}
const avisar = () => dispatchEvent(new Event('cola'));

/** Solo las capturas de quien tiene la sesión: nunca se envían a nombre de otra persona. */
export const pendientes = async () =>
  (await operar<Captura[]>('readonly', (s) => s.getAll())).filter((c) => c.usuario_id === sesion.leer()?.usuario.id);
export const encolar = async (c: Captura) => { await operar('readwrite', (s) => s.put(c)); avisar(); };
export const descartar = async (id: string) => { await operar('readwrite', (s) => s.delete(id)); avisar(); };

export function enviar(c: Captura) {
  const f = new FormData();
  f.set('tipo', c.tipo); f.set('captura_id', c.captura_id); f.set('tomada_en', c.tomada_en);
  f.set('foto', c.foto, 'numero.jpg');
  if (c.contexto) f.set('contexto', c.contexto, 'contexto.jpg');
  return api.enviar<Impronta>('POST', `/motos/${c.moto_id}/improntas`, f);
}

let ocupado = false;
let otraVez = false;
export async function sincronizar() {
  if (!navigator.onLine || !sesion.leer()) return;
  if (ocupado) { otraVez = true; return; } // llegó una captura mientras se enviaba otra
  ocupado = true;
  try {
    for (const c of (await pendientes()).filter((x) => !x.error)) {
      try { await enviar(c); await descartar(c.captura_id); }
      catch (e) {
        const { status, message } = e as ErrorApi;
        if (status === 0 || status === 401 || status === 429 || status >= 500) break; // se reintenta luego
        await encolar({ ...c, error: message }); // rechazo definitivo: la persona decide
      }
    }
  } finally { ocupado = false; avisar(); }
  if (otraVez) { otraVez = false; await sincronizar(); }
}
