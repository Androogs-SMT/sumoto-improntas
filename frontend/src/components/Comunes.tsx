import { useEffect, useState, type ReactNode } from 'react';
import { api } from '../lib/api';

export const ESTADOS: Record<string, string> = {
  RECIBIDA: 'Recibida', PENDIENTE: 'Pendiente', VALIDADAS: 'Validadas', VENDIDA: 'Vendida',
};

export const Estado = ({ e }: { e: string }) => <span className={`estado ${e}`}>{ESTADOS[e] ?? e}</span>;

export function Progreso({ estado }: { estado: string }) {
  // La vendida salió del flujo del patio: no hay progreso que mostrar, la etiqueta lo dice todo.
  if (estado === 'VENDIDA') return null;
  const pasos = ['RECIBIDA', 'PENDIENTE', 'VALIDADAS'];
  const actual = pasos.indexOf(estado);
  return (
    <ol className="progreso" aria-label="Avance del proceso">
      {pasos.map((p, i) => <li key={p} className={i <= actual ? 'hecho' : ''} aria-current={i === actual ? 'step' : undefined}>{ESTADOS[p]}</li>)}
    </ol>
  );
}

/** El número como se ve grabado: una casilla por carácter, resaltando lo que no coincide. */
export function Grabado({ valor, contra }: { valor: string; contra?: string }) {
  const largo = Math.max(valor.length, contra?.length ?? 0);
  return (
    <span className="grabado" role="text" aria-label={valor || 'sin lectura'}>
      {Array.from({ length: largo || 1 }, (_, i) => <i key={i} aria-hidden className={contra !== undefined && valor[i] !== contra[i] ? 'difiere' : ''}>{valor[i] ?? '·'}</i>)}
    </span>
  );
}

export function Foto({ ruta, alt }: { ruta: string; alt: string }) {
  const [url, setUrl] = useState<string>();
  useEffect(() => {
    let u: string;
    api.blob(ruta).then((b) => setUrl((u = URL.createObjectURL(b)))).catch(() => {});
    return () => { if (u) URL.revokeObjectURL(u); };
  }, [ruta]);
  return url ? <a href={url} target="_blank" rel="noreferrer"><img src={url} alt={alt} /></a> : <div className="sin-foto">{alt}: no disponible</div>;
}

/** Las listas del sistema van de a diez: una tabla de cientos de filas en el celular
 *  es imposible de recorrer y de entender. */
export const POR_PAGINA = 10;

export function Paginador({ total, pagina, alCambiar }: { total: number; pagina: number; alCambiar: (p: number) => void }) {
  const paginas = Math.ceil(total / POR_PAGINA);
  if (paginas <= 1) return null;
  return (
    <nav className="paginador" aria-label="Paginación">
      <button type="button" className="boton principal" disabled={pagina <= 1} onClick={() => alCambiar(pagina - 1)}>‹ Anterior</button>
      <span className="paginador-info">Página {pagina} de {paginas} · {total} en total</span>
      <button type="button" className="boton principal" disabled={pagina >= paginas} onClick={() => alCambiar(pagina + 1)}>Siguiente ›</button>
    </nav>
  );
}

/** Lista con su propia paginación interna: al cambiar el contenido (otro cruce, otro filtro)
 *  vuelve sola a la primera página. `items` debe ser una referencia estable (estado o memo). */
export function ListaPaginada<T>({ items, render, clase = 'lista' }: { items: T[]; render: (x: T) => ReactNode; clase?: string }) {
  const [pagina, setPagina] = useState(1);
  useEffect(() => setPagina(1), [items]);
  const paginas = Math.max(1, Math.ceil(items.length / POR_PAGINA));
  const segura = Math.min(pagina, paginas);
  const visibles = items.slice((segura - 1) * POR_PAGINA, segura * POR_PAGINA);
  return (
    <>
      <ul className={clase}>{visibles.map(render)}</ul>
      <Paginador total={items.length} pagina={segura} alCambiar={setPagina} />
    </>
  );
}
