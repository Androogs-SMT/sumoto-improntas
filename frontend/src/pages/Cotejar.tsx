import { useEffect, useMemo, useRef, useState } from 'react';
import { api, sesion, type MotoResumen } from '../lib/api';
import { Estado, ListaPaginada, Paginador, POR_PAGINA } from '../components/Comunes';
import { marcaGrupo } from '../lib/marcas';

interface Reporte {
  archivos: number; filasLeidas: number; enArchivo: number; enSistema: number; coinciden: number;
  documentos: { archivo: string; tipo: '2540' | '2563' | 'family' | 'otro'; filas: number }[];
  faltanEnSistema: { chasis: string; modelo: string; archivo: string }[];
  faltanEnArchivo: { chasis: string; modelo: string; vin: string; operario: string; fecha: string; estado: string }[];
  verificadasSinAnexo: { chasis: string; modelo: string; vin: string; operario: string; fecha: string; estado: string }[];
  noCoinciden: { chasis: string; modeloArchivo: string; modeloSistema: string }[];
  parecidos: { chasisArchivo: string; chasisSistema: string; archivo: string }[];
  vendidas: { chasis: string; factura: string; cliente: string }[];
}

const MAX_ARCHIVOS = 5;

function tamano(bytes: number) {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function IconoExcel() {
  return (
    <svg className="icono-excel" viewBox="0 0 24 24" width="22" height="22" aria-hidden="true">
      <path fill="#1d6f42" d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8l-6-6zm0 2 4 4h-4V4z" />
      <path fill="#ffffff" d="M8.6 13.4l1.7 2.4-1.8 2.6h1.4l1.1-1.7 1.1 1.7h1.4l-1.8-2.6 1.7-2.4h-1.4l-1 1.6-1-1.6H8.6z" />
    </svg>
  );
}

/** Cruce del inventario: los Excel del patio contra lo registrado en el sistema. */
export function Cotejar() {
  const { usuario } = sesion.leer()!;
  const esJefe = usuario.rol === 'admin' || usuario.rol === 'jefe';
  const [archivos, setArchivos] = useState<File[]>([]);
  const [arrastrando, setArrastrando] = useState(false);
  const [reporte, setReporte] = useState<Reporte>();
  const [error, setError] = useState('');
  const [cargando, setCargando] = useState(false);
  const [exportando, setExportando] = useState(false);
  const [todas, setTodas] = useState(false);
  const [recibidas, setRecibidas] = useState<MotoResumen[]>([]);
  const [elegidas, setElegidas] = useState<Set<string>>(new Set());
  const [validando, setValidando] = useState(false);
  const [aviso, setAviso] = useState('');
  const [marcaVerif, setMarcaVerif] = useState('');
  const [marcaCruce, setMarcaCruce] = useState('');
  const selector = useRef<HTMLInputElement>(null);
  const [paginaVerif, setPaginaVerif] = useState(1);
  useEffect(() => setPaginaVerif(1), [marcaVerif, todas]);

  // Las marcas presentes en la lista por verificar: el jefe multimarca recorre un patio a la vez.
  // Las submarcas se agrupan con su madre: en el patio de Auteco hay TVS, Zontes… y es un solo recorrido.
  const marcasVerif = [...new Map(
    recibidas.map((m) => marcaGrupo(m.marca ?? '')).filter(Boolean).map((mc) => [mc.toLowerCase(), mc] as const)
  ).values()].sort((a, b) => a.localeCompare(b, 'es'));
  // Para el cruce las marcas salen de las asignadas al usuario, no de las motos:
  // el primer inventario de una marca se cruza antes de tener ninguna registrada.
  // Se agrupan por la madre por si una asignación vieja aún lista submarcas por separado.
  const marcasCruce = [...new Set((usuario.marcas ?? []).map(marcaGrupo))];
  const porMarca = (m: MotoResumen, sel: string) => !sel || marcaGrupo(m.marca ?? '').toLowerCase() === sel.toLowerCase();

  const cargarRecibidas = () => {
    if (usuario.rol === 'cliente') return;
    api.get<MotoResumen[]>('/motos')
      .then((ms) => setRecibidas(ms))
      .catch(() => {});
  };
  useEffect(cargarRecibidas, [usuario.rol]);

  // Memoizada: la paginación interna depende de que la referencia no cambie en cada render.
  const visiblesLista = useMemo(
    () => (todas ? recibidas : recibidas.filter((m) => m.estado === 'RECIBIDA')).filter((m) => porMarca(m, marcaVerif)),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [todas, recibidas, marcaVerif]);

  const alternar = (id: string) => setElegidas((e) => {
    const n = new Set(e);
    if (n.has(id)) n.delete(id); else n.add(id);
    return n;
  });

  async function validarSeleccion() {
    if (!elegidas.size) return;
    setValidando(true); setError(''); setAviso('');
    try {
      const r = await api.enviar<{ validadas: number }>('POST', '/motos/validar', { ids: [...elegidas] });
      setAviso(`${r.validadas} moto${r.validadas === 1 ? '' : 's'} validada${r.validadas === 1 ? '' : 's'} correctamente.`);
      setElegidas(new Set());
      cargarRecibidas();
    } catch (x) { setError((x as Error).message); }
    finally { setValidando(false); }
  }

  function agregar(nuevos: FileList | File[]) {
    const entrantes = [...nuevos];
    const rechazados = entrantes.filter((a) => !a.name.toLowerCase().endsWith('.xlsx'));
    const validos = entrantes.filter((a) => a.name.toLowerCase().endsWith('.xlsx'));
    if (rechazados.length) {
      setError(`No se aceptan porque no son .xlsx: ${rechazados.map((a) => a.name).join(', ')}`);
    } else setError('');
    setArchivos((actuales) => {
      const vistos = new Set(actuales.map((a) => `${a.name}:${a.size}`));
      const suma = [...actuales, ...validos.filter((a) => !vistos.has(`${a.name}:${a.size}`))];
      if (suma.length > MAX_ARCHIVOS) {
        setError(`Máximo ${MAX_ARCHIVOS} archivos por cotejo. Quite alguno para agregar otro.`);
        return suma.slice(0, MAX_ARCHIVOS);
      }
      return suma;
    });
  }

  function quitar(indice: number) {
    setArchivos((a) => a.filter((_, i) => i !== indice));
    setError('');
  }

  async function cotejar(e: React.FormEvent) {
    e.preventDefault();
    if (!archivos.length) return;
    setCargando(true); setError(''); setReporte(undefined);
    const datos = new FormData();
    for (const a of archivos) datos.append('archivos', a);
    for (const id of elegidas) datos.append('ids', id);
    if (marcaCruce) datos.append('marca', marcaCruce);
    try { setReporte(await api.enviar<Reporte>('POST', '/motos/cotejar', datos)); }
    catch (x) { setError((x as Error).message); }
    finally { setCargando(false); }
  }

  // El cruce en Excel: una hoja por documento (app/2563, app/2540, app/family) con los datos de cada uno.
  async function exportarCotejo() {
    setExportando(true); setError('');
    try {
      const datos = new FormData();
      for (const a of archivos) datos.append('archivos', a);
      for (const id of elegidas) datos.append('ids', id);
      if (marcaCruce) datos.append('marca', marcaCruce);
      const url = URL.createObjectURL(await api.blobPost('/motos/cotejar/exportar.xlsx', datos));
      Object.assign(document.createElement('a'), { href: url, download: `cotejo-${new Date().toISOString().slice(0, 10)}.xlsx` }).click();
      setTimeout(() => URL.revokeObjectURL(url), 10_000);
    } catch (x) { setError((x as Error).message); }
    finally { setExportando(false); }
  }

  return (
    <>
      <header className="cotejo-encabezado">
        <h1>Cotejar inventario</h1>
        <span className="acento" aria-hidden="true" />
        <p>Compare el inventario físico o del proveedor contra lo registrado en el sistema y encuentre las diferencias en segundos.</p>
      </header>

      {usuario.rol !== 'cliente' && (() => {
        const paginasVerif = Math.max(1, Math.ceil(visiblesLista.length / POR_PAGINA));
        const paginaSegura = Math.min(paginaVerif, paginasVerif);
        const enPagina = visiblesLista.slice((paginaSegura - 1) * POR_PAGINA, paginaSegura * POR_PAGINA);
        const visibles = visiblesLista;
        return (
        <section className="tarjeta-cotejo verificacion">
          <div className="verif-cabecera">
            <h2>Motos por verificar ({visibles.length})</h2>
            <div className="chips" role="group" aria-label="Qué motos mostrar">
              <button type="button" className={`chip${!todas ? ' activo' : ''}`} onClick={() => setTodas(false)}>Solo recibidas</button>
              <button type="button" className={`chip${todas ? ' activo' : ''}`} onClick={() => setTodas(true)}>Todas</button>
            </div>
          </div>
          {marcasVerif.length > 1 && (
            <div className="chips" role="group" aria-label="Separar por marca">
              <button type="button" className={`chip${!marcaVerif ? ' activo' : ''}`} onClick={() => setMarcaVerif('')}>Todas las marcas</button>
              {marcasVerif.map((mc) => <button key={mc} type="button" className={`chip${marcaVerif === mc ? ' activo' : ''}`} onClick={() => setMarcaVerif(mc)}>{mc}</button>)}
            </div>
          )}
          <p className="nota">Verifique cada moto físicamente contra su impronta y márquela. Las que valide quedan como <strong>Validadas</strong>; las que tengan la foto rechazada aparecen como <strong>Pendiente</strong> y primero hay que repetir la captura. La selección también define qué motos entran en el cruce con los archivos.</p>
          {aviso && <p className="aviso" role="status">{aviso}</p>}
          {visibles.length === 0 ? (
            <p className="vacio">{todas ? 'No hay motos registradas.' : 'No hay motos recibidas esperando validación.'}</p>
          ) : (
            <>
              <label className="todas">
                <input type="checkbox"
                  checked={visibles.length > 0 && visibles.every((m) => elegidas.has(m.id))}
                  onChange={(e) => setElegidas((prev) => {
                    const n = new Set(prev);
                    for (const m of visibles) {
                      if (e.target.checked) n.add(m.id); else n.delete(m.id);
                    }
                    return n;
                  })} />
                Marcar todas las de la lista
              </label>
              <ul className="archivos">
                {enPagina.map((m) => (
                  <li key={m.id}>
                    <label className="elegir-moto" aria-label={`Elegir ${m.vin} para validar`}>
                      <input type="checkbox" checked={elegidas.has(m.id)} onChange={() => alternar(m.id)} />
                    </label>
                    <div className="archivo-datos">
                      <strong>{[m.marca, m.modelo].filter(Boolean).join(' ') || m.vin}</strong>
                      <span>{m.vin} · {m.operario_nombre}{m.creado_en ? ` · ${new Date(m.creado_en).toLocaleDateString('es-CO', { dateStyle: 'short' })}` : ''}</span>
                    </div>
                    <Estado e={m.estado} />
                  </li>
                ))}
              </ul>
              <Paginador total={visibles.length} pagina={paginaSegura} alCambiar={setPaginaVerif} />
              {esJefe && (
                <button className="boton-cotejar" disabled={validando || !elegidas.size} onClick={validarSeleccion} type="button">
                  {validando && <span className="spinner" aria-hidden="true" />}
                  {validando ? 'Validando…' : `Validar seleccionadas${elegidas.size ? ` (${elegidas.size})` : ''}`}
                </button>
              )}
            </>
          )}
        </section>
        );
      })()}

      <section className="tarjeta-cotejo">
        <form onSubmit={cotejar}>
          <div
            className={`zona-carga${arrastrando ? ' activa' : ''}`}
            role="button"
            tabIndex={0}
            aria-label="Zona de carga de archivos Excel"
            onClick={() => selector.current?.click()}
            onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); selector.current?.click(); } }}
            onDragOver={(e) => { e.preventDefault(); setArrastrando(true); }}
            onDragLeave={() => setArrastrando(false)}
            onDrop={(e) => { e.preventDefault(); setArrastrando(false); agregar(e.dataTransfer.files); }}
          >
            <input
              ref={selector}
              type="file"
              accept=".xlsx"
              multiple
              hidden
              onChange={(e) => { if (e.target.files?.length) agregar(e.target.files); e.target.value = ''; }}
            />
            <svg viewBox="0 0 24 24" width="42" height="42" aria-hidden="true" className="icono-subida">
              <path fill="currentColor" d="M12 4l4.5 4.5h-2.7v5.7h-3.6V8.5H7.5L12 4zM5 18.5h14v2H5v-2z" />
            </svg>
            <p className="zona-texto">Arrastra tus archivos Excel aquí o <strong>haz clic para explorar</strong></p>
            <span className="pildora">Solo .xlsx</span>
          </div>

          {archivos.length > 0 && (
            <>
              <p className="contador" role="status">{archivos.length} {archivos.length === 1 ? 'archivo listo' : 'archivos listos'} para cotejar</p>
              <ul className="archivos">
                {archivos.map((a, i) => (
                  <li key={`${a.name}:${a.size}`}>
                    <IconoExcel />
                    <div className="archivo-datos">
                      <strong title={a.name}>{a.name}</strong>
                      <span>{tamano(a.size)}</span>
                    </div>
                    <button type="button" className="quitar" aria-label={`Quitar ${a.name}`} onClick={() => quitar(i)}>
                      <svg viewBox="0 0 24 24" width="15" height="15" aria-hidden="true"><path fill="currentColor" d="M19 6.4L17.6 5 12 10.6 6.4 5 5 6.4 10.6 12 5 17.6 6.4 19 12 13.4 17.6 19 19 17.6 13.4 12z" /></svg>
                    </button>
                  </li>
                ))}
              </ul>
            </>
          )}

          <div className="tip" role="note">
            <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true"><path fill="currentColor" d="M12 2a10 10 0 1 0 0 20 10 10 0 0 0 0-20zm1 15h-2v-6h2v6zm0-8h-2V7h2v2z" /></svg>
            <p>Los documentos del cruce son el <strong>2540</strong> (inventario de vehículos) y el <strong>2563</strong> (vendidas — las facturas MTE) para todas las marcas, y <strong>la exportación de su ensambladora correspondiente</strong> (como el family de Suzuki, con los despachos). No es obligatorio cargarlos todos — el sistema reconoce cada uno solo. Hasta {MAX_ARCHIVOS} archivos a la vez.</p>
          </div>

          {error && <p className="error" role="alert">{error}</p>}

          {marcasCruce.length > 1 && (
            <div className="cruce-marca">
              <span>¿De qué marca es este inventario? El cruce compara solo contra ella:</span>
              <div className="chips" role="group" aria-label="Marca del inventario a cotejar">
                <button type="button" className={`chip${!marcaCruce ? ' activo' : ''}`} onClick={() => setMarcaCruce('')}>Todas las marcas</button>
                {marcasCruce.map((mc) => <button key={mc} type="button" className={`chip${marcaCruce === mc ? ' activo' : ''}`} onClick={() => setMarcaCruce(mc)}>{mc}</button>)}
              </div>
            </div>
          )}

          <button className="boton-cotejar" disabled={cargando || !archivos.length || !elegidas.size}>
            {cargando && <span className="spinner" aria-hidden="true" />}
            {cargando ? 'Cotejando…' : 'Cotejar inventario'}
          </button>
          {!cargando && (!archivos.length || !elegidas.size) && (
            <p className="nota" role="note">
              {!elegidas.size && !archivos.length
                ? 'Para cotejar, primero marque las motos del inventario en la lista de arriba y cargue los archivos Excel.'
                : !elegidas.size
                  ? 'Falta marcar las motos del inventario en la lista de arriba.'
                  : 'Falta cargar los archivos Excel del cruce.'}
            </p>
          )}
        </form>
      </section>

      {reporte && (
        <>
          <dl className="indicadores">
            <div><dt>Chasis en los archivos</dt><dd>{reporte.enArchivo}</dd></div>
            <div><dt>Motos registradas</dt><dd>{reporte.enSistema}</dd></div>
            <div><dt>Coinciden exacto</dt><dd>{reporte.coinciden}</dd></div>
          </dl>

          {!!reporte.documentos?.length && (
            <ul className="documentos-cotejo" aria-label="Documentos reconocidos">
              {reporte.documentos.map((d) => (
                <li key={d.archivo}>
                  <strong>{d.archivo}</strong>
                  <span>{d.tipo === '2540' ? '2540 — inventario de vehículos' : d.tipo === '2563' ? '2563 — vendidas (facturas MTE)' : d.tipo === 'family' ? 'family — despachos Suzuki' : 'documento genérico'} · {d.filas} filas</span>
                </li>
              ))}
            </ul>
          )}

          <div className="tip" role="note">
            <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true"><path fill="currentColor" d="M12 2a10 10 0 1 0 0 20 10 10 0 0 0 0-20zm1 15h-2v-6h2v6zm0-8h-2V7h2v2z" /></svg>
            <p>Cómo leer el cruce: si una moto aparece en el <strong>2563</strong> es porque <strong>ya fue vendida</strong> (quedó factura MTE). Si aparece en el <strong>family</strong> está en orden; si <strong>no</strong> aparece en el family es porque <strong>aún no se ha hecho el proceso de tarjeta de venta</strong>.</p>
          </div>

          <div className="acciones">
            <button type="button" className="boton principal" onClick={exportarCotejo} disabled={exportando}>
              {exportando && <span className="spinner" aria-hidden="true" />}
              {exportando ? 'Exportando…' : 'Exportar cotejo a Excel'}
            </button>
          </div>

          {!!reporte.vendidas?.length && (
            <section className="impronta ok">
              <header><h2>Marcadas como vendidas ({reporte.vendidas.length})</h2></header>
              <p className="nota">Aparecen en el 2563 con su factura: ya salieron del inventario por verificar y quedaron en estado <strong>Vendida</strong>.</p>
              <ListaPaginada items={reporte.vendidas} render={(f) => <li key={f.chasis}><div><strong>{f.chasis}</strong><span>{[f.factura && `factura ${f.factura}`, f.cliente].filter(Boolean).join(' · ')}</span></div></li>} />
            </section>
          )}

          <section className="impronta mal">
            <header><h2>Sin verificar y ausentes del anexo ({reporte.faltanEnArchivo.length})</h2></header>
            <p className="nota">La máxima prioridad: nadie las ha verificado físicamente en la aplicación y tampoco aparecen en los archivos. Salga a buscarlas primero — o no están en el patio o el registro quedó mal.</p>
            {reporte.faltanEnArchivo.length === 0 ? <p className="aviso">Ninguna: todo lo registrado sin verificar aparece en los archivos.</p> : (
              <ListaPaginada items={reporte.faltanEnArchivo} render={(f) => <li key={f.chasis}><div><strong>{f.chasis}</strong><span>{[f.modelo, `registrada por ${f.operario}`, f.fecha].filter(Boolean).join(' · ')}</span></div></li>} />
            )}
          </section>

          <section className="impronta mal">
            <header><h2>Faltan en el sistema ({reporte.faltanEnSistema.length})</h2></header>
            <p className="nota">Están en los archivos pero no hay registro: o no se han radicado o el número quedó mal escrito.</p>
            {reporte.faltanEnSistema.length === 0 ? <p className="aviso">Ninguno: todo lo del archivo está registrado.</p> : (
              <ListaPaginada items={reporte.faltanEnSistema} render={(f) => <li key={f.chasis}><div><strong>{f.chasis}</strong><span>{[f.modelo, f.archivo].filter(Boolean).join(' · ')}</span></div></li>} />
            )}
          </section>

          {reporte.parecidos.length > 0 && (
            <section className="impronta">
              <header><h2>Parecen el mismo vehículo pero difieren ({reporte.parecidos.length})</h2></header>
              <p className="nota">El chasis del archivo se parece mucho a uno registrado: revise físicamente cuál es el correcto antes de radicar de nuevo.</p>
              <ListaPaginada items={reporte.parecidos} render={(f) => <li key={f.chasisArchivo}><div><strong>{f.chasisArchivo} ↔ {f.chasisSistema}</strong><span>archivo: {f.archivo}</span></div></li>} />
            </section>
          )}

          {reporte.verificadasSinAnexo.length > 0 && (
            <section className="impronta">
              <header><h2>Verificadas en el patio pero ausentes del anexo ({reporte.verificadasSinAnexo.length})</h2></header>
              <p className="nota">Observación leve: estas ya fueron validadas físicamente en la aplicación, así que la moto está — lo que falta es el papel en el anexo. Revíselo después de atender las urgentes.</p>
              <ListaPaginada items={reporte.verificadasSinAnexo} render={(f) => <li key={f.chasis}><div><strong>{f.chasis}</strong><span>{[f.modelo, `registrada por ${f.operario}`, f.fecha].filter(Boolean).join(' · ')}</span></div></li>} />
            </section>
          )}

          {reporte.noCoinciden.length > 0 && (
            <section className="impronta">
              <header><h2>El modelo no coincide ({reporte.noCoinciden.length})</h2></header>
              <ListaPaginada items={reporte.noCoinciden} render={(f) => <li key={f.chasis}><div><strong>{f.chasis}</strong><span>archivo: {f.modeloArchivo} · sistema: {f.modeloSistema}</span></div></li>} />
            </section>
          )}
        </>
      )}
    </>
  );
}
