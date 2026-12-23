import { useState } from 'react';
import { api } from '../lib/api';

interface Reporte {
  archivos: number; filasLeidas: number; enArchivo: number; enSistema: number; coinciden: number;
  faltanEnSistema: { chasis: string; modelo: string; archivo: string }[];
  faltanEnArchivo: { chasis: string; modelo: string; vin: string; operario: string; fecha: string }[];
  noCoinciden: { chasis: string; modeloArchivo: string; modeloSistema: string }[];
  parecidos: { chasisArchivo: string; chasisSistema: string; archivo: string }[];
}

/** Cruce del inventario: los Excel del patio contra lo registrado en el sistema. */
export function Cotejar() {
  const [archivos, setArchivos] = useState<File[]>([]);
  const [reporte, setReporte] = useState<Reporte>();
  const [error, setError] = useState('');
  const [cargando, setCargando] = useState(false);

  async function cotejar(e: React.FormEvent) {
    e.preventDefault();
    if (!archivos.length) return;
    setCargando(true); setError(''); setReporte(undefined);
    const datos = new FormData();
    for (const a of archivos) datos.append('archivos', a);
    try { setReporte(await api.enviar<Reporte>('POST', '/motos/cotejar', datos)); }
    catch (x) { setError((x as Error).message); }
    finally { setCargando(false); }
  }

  return (
    <>
      <div className="titulo"><h1>Cotejar inventario</h1></div>
      <form className="formulario" onSubmit={cotejar}>
        <fieldset><legend>Archivos a cotejar</legend>
          <p className="nota">Suba uno o más Excel (.xlsx) con los chasis del inventario físico o del proveedor — por ejemplo el mismo archivo que exporta este sistema ya diligenciado a mano. El sistema encuentra solo la columna de chasis; si el archivo tiene columna de modelo, también avisa cuando no coincida.</p>
          <input type="file" accept=".xlsx" multiple required
            onChange={(e) => setArchivos([...(e.target.files ?? [])].slice(0, 5))} />
          {archivos.length > 0 && <p className="nota">{archivos.length} archivo(s): {archivos.map((a) => a.name).join(', ')}</p>}
        </fieldset>
        {error && <p className="error" role="alert">{error}</p>}
        <button className="boton principal" disabled={cargando || !archivos.length}>{cargando ? 'Cotejando…' : 'Cotejar'}</button>
      </form>

      {reporte && (
        <>
          <dl className="indicadores">
            <div><dt>Chasis en los archivos</dt><dd>{reporte.enArchivo}</dd></div>
            <div><dt>Motos registradas</dt><dd>{reporte.enSistema}</dd></div>
            <div><dt>Coinciden exacto</dt><dd>{reporte.coinciden}</dd></div>
          </dl>

          <section className="impronta mal">
            <header><h2>Faltan en el sistema ({reporte.faltanEnSistema.length})</h2></header>
            <p className="nota">Están en los archivos pero no hay registro: o no se han radicado o el número quedó mal escrito.</p>
            {reporte.faltanEnSistema.length === 0 ? <p className="aviso">Ninguno: todo lo del archivo está registrado.</p> : (
              <ul className="lista">
                {reporte.faltanEnSistema.map((f) => <li key={f.chasis}><div><strong>{f.chasis}</strong><span>{[f.modelo, f.archivo].filter(Boolean).join(' · ')}</span></div></li>)}
              </ul>
            )}
          </section>

          {reporte.parecidos.length > 0 && (
            <section className="impronta">
              <header><h2>Parecen el mismo vehículo pero difieren ({reporte.parecidos.length})</h2></header>
              <p className="nota">El chasis del archivo se parece mucho a uno registrado: revise físicamente cuál es el correcto antes de radicar de nuevo.</p>
              <ul className="lista">
                {reporte.parecidos.map((f, i) => <li key={i}><div><strong>{f.chasisArchivo} ↔ {f.chasisSistema}</strong><span>archivo: {f.archivo}</span></div></li>)}
              </ul>
            </section>
          )}

          <section className="impronta">
            <header><h2>Faltan en el archivo ({reporte.faltanEnArchivo.length})</h2></header>
            <p className="nota">Están registradas en el sistema pero no aparecen en los archivos: o no están físicamente o no quedaron anotadas.</p>
            {reporte.faltanEnArchivo.length === 0 ? <p className="aviso">Ninguna: todo lo registrado está en el archivo.</p> : (
              <ul className="lista">
                {reporte.faltanEnArchivo.map((f) => <li key={f.chasis}><div><strong>{f.chasis}</strong><span>{[f.modelo, `registrada por ${f.operario}`, f.fecha].filter(Boolean).join(' · ')}</span></div></li>)}
              </ul>
            )}
          </section>

          {reporte.noCoinciden.length > 0 && (
            <section className="impronta">
              <header><h2>El modelo no coincide ({reporte.noCoinciden.length})</h2></header>
              <ul className="lista">
                {reporte.noCoinciden.map((f) => <li key={f.chasis}><div><strong>{f.chasis}</strong><span>archivo: {f.modeloArchivo} · sistema: {f.modeloSistema}</span></div></li>)}
              </ul>
            </section>
          )}
        </>
      )}
    </>
  );
}
