import { useEffect, useState } from 'react';
import { api } from '../lib/api';

export const ESTADOS: Record<string, string> = {
  RECIBIDA: 'Recibida', PENDIENTE: 'Pendiente', VALIDADAS: 'Validadas',
};

/** Los nombres llegan como "Apellidos Nombres": se muestran "Nombres Apellidos".
 *  Los de dos palabras (los maestros) quedan igual. */
export const reordenarNombre = (n: string) => {
  const p = n.trim().split(/\s+/);
  return p.length > 2 ? [...p.slice(2), ...p.slice(0, 2)].join(' ') : n;
};

export const Estado = ({ e }: { e: string }) => <span className={`estado ${e}`}>{ESTADOS[e] ?? e}</span>;

export function Progreso({ estado }: { estado: string }) {
  const pasos = Object.keys(ESTADOS);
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
