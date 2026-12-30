export type Rol = 'admin' | 'operario' | 'cliente' | 'jefe';
export interface Usuario { id: string; nombre: string; email: string; rol: Rol; marcas?: string[] }
export type Tipo = 'CHASIS' | 'MOTOR';
export interface Impronta {
  id: string; tipo: Tipo; numero_esperado: string | null; numero_extraido: string; calidad: 'APROBADA' | 'RECHAZADA';
  confianza_ocr: number; discrepancia: boolean; motivo_rechazo: string | null; vigente: boolean; simulada: boolean; tomada_en: string; tiene_contexto: boolean; tomada_por: string;
}
export interface MotoResumen { id: string; vin: string; marca: string | null; modelo: string | null; color: string | null; placa: string | null; estado: string; factura_numero: string | null; creado_en: string; operario_nombre: string; operario_nombre_corto?: string | null; aprobadas: number }
export interface Moto extends MotoResumen {
  numero_chasis: string | null; numero_motor: string | null; manifiesto_numero: string | null; cliente_id: string | null; cliente_nombre: string | null; operario_nombre: string;
  improntas: Impronta[]; historial: { id: number; accion: string; detalle: string; fecha: string; usuario: string }[];
}

export const sesion = {
  leer(): { token: string; usuario: Usuario } | null {
    try { return JSON.parse(localStorage.getItem('sesion') || 'null'); } catch { return null; }
  },
  guardar(s: { token: string; usuario: Usuario }) { try { localStorage.setItem('sesion', JSON.stringify(s)); } catch { /* sin almacenamiento */ } },
  cerrar() { try { localStorage.removeItem('sesion'); localStorage.removeItem('cache'); } catch { /* sin almacenamiento */ } location.assign('/'); },
};

export class ErrorApi extends Error { constructor(public status: number, m: string) { super(m); } }

// Vacío = mismo origen (desarrollo y Docker todo-en-uno). En despliegues separados
// (p. ej. frontend en Vercel y API en otro servicio) se define VITE_API_URL.
const API_BASE = ((import.meta.env.VITE_API_URL as string | undefined) ?? '').replace(/\/$/, '');

async function pedir(ruta: string, init: RequestInit = {}) {
  const h = new Headers(init.headers);
  const s = sesion.leer();
  if (s) h.set('Authorization', `Bearer ${s.token}`);
  let r: Response;
  try { r = await fetch(`${API_BASE}/api${ruta}`, { ...init, headers: h }); }
  catch { throw new ErrorApi(0, 'Sin conexión con el servidor.'); }
  if (r.status === 401 && s && !ruta.startsWith('/auth/')) sesion.cerrar();
  if (!r.ok) throw new ErrorApi(r.status, (await r.json().catch(() => null))?.error ?? `Error ${r.status}`);
  return r;
}

export const api = {
  get: async <T>(ruta: string): Promise<T> => (await pedir(ruta)).json(),
  /** GET que conserva la última respuesta para trabajar sin señal en el patio. */
  async getConCopia<T>(ruta: string): Promise<T> {
    const clave = `${sesion.leer()?.usuario.id}:${ruta}`;
    const copias = () => { try { return JSON.parse(localStorage.getItem('cache') || '{}'); } catch { return {}; } };
    try {
      const d = await this.get<T>(ruta);
      try { localStorage.setItem('cache', JSON.stringify({ ...copias(), [clave]: d })); } catch { /* lleno */ }
      return d;
    } catch (e) {
      const c = copias()[clave];
      if ((e as ErrorApi).status === 0 && c) return c as T;
      throw e;
    }
  },
  enviar: async <T = void>(metodo: string, ruta: string, cuerpo?: unknown): Promise<T> => {
    const form = cuerpo instanceof FormData;
    const r = await pedir(ruta, { method: metodo, body: form ? cuerpo : JSON.stringify(cuerpo), headers: form ? {} : { 'Content-Type': 'application/json' } });
    return (r.status === 204 ? undefined : await r.json()) as T;
  },
  blob: async (ruta: string) => (await pedir(ruta)).blob(),
  /** POST que devuelve un archivo (p. ej. el Excel de las motos elegidas o el del cotejo, que va en multipart). */
  blobPost: async (ruta: string, cuerpo: unknown) => {
    const form = cuerpo instanceof FormData;
    return (await pedir(ruta, { method: 'POST', body: form ? cuerpo : JSON.stringify(cuerpo), headers: form ? {} : { 'Content-Type': 'application/json' } })).blob();
  },
};
