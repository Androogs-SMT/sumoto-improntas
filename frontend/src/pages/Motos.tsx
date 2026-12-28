import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { api, sesion, type MotoResumen } from '../lib/api';
import { Estado, ESTADOS, Grabado } from '../components/Comunes';
import { marcaGrupo } from '../lib/marcas';

interface Indicadores { primeros_intentos: number; aprobacion_primer_intento: number | null; minutos_por_moto: number | null }

export function Motos() {
  const { rol } = sesion.leer()!.usuario;
  const [motos, setMotos] = useState<MotoResumen[]>();
  const [ind, setInd] = useState<Indicadores>();
  const [error, setError] = useState('');
  const [busca, setBusca] = useState('');
  const [estado, setEstado] = useState('');
  const [desde, setDesde] = useState('');
  const [hasta, setHasta] = useState('');
  const [elegidas, setElegidas] = useState<Set<string>>(new Set());
  const [porModelo, setPorModelo] = useState(false);
  const [marcaSel, setMarcaSel] = useState('');
  const alternar = (id: string) => setElegidas((e) => {
    const n = new Set(e);
    if (n.has(id)) n.delete(id); else n.add(id);
    return n;
  });

  useEffect(() => {
    api.getConCopia<MotoResumen[]>('/motos').then(setMotos).catch((e) => setError(e.message));
    if (rol === 'admin') api.get<Indicadores>('/motos/indicadores').then(setInd).catch(() => {});
  }, [rol]);

  const exportar = async () => {
    setError('');
    try {
      const url = URL.createObjectURL(await api.blobPost('/motos/exportar.xlsx', { ids: [...elegidas] }));
      Object.assign(document.createElement('a'), { href: url, download: `inventario-motos-${new Date().toISOString().slice(0, 10)}.xlsx` }).click();
      URL.revokeObjectURL(url);
    } catch (e) { setError((e as Error).message); }
  };

  const texto = busca.toLowerCase();
  // 'en-CA' da aaaa-mm-dd en la zona horaria del aparato, así el filtro no se corre un día por el UTC de la base.
  const dia = (iso: string) => new Date(iso).toLocaleDateString('en-CA');
  // Las marcas presentes en lo que la persona puede ver: el jefe multimarca (Hero y Fratelli,
  // o el centro Auteco) separa así sus inventarios. Se deduplica sin importar mayúsculas y las
  // submarcas cuentan como su marca madre: una TVS y una Zontes entran ambas por el chip Auteco.
  const marcasEnLista = [...new Map(
    (motos ?? []).map((m) => marcaGrupo(m.marca ?? '')).filter(Boolean).map((mc) => [mc.toLowerCase(), mc] as const)
  ).values()].sort((a, b) => a.localeCompare(b, 'es'));
  const lista = motos?.filter((m) =>
    (!estado || m.estado === estado)
    && (!marcaSel || marcaGrupo(m.marca ?? '').toLowerCase() === marcaSel.toLowerCase())
    && (!desde || dia(m.creado_en) >= desde)
    && (!hasta || dia(m.creado_en) <= hasta)
    && `${m.vin} ${m.placa ?? ''} ${m.factura_numero ?? ''} ${m.modelo ?? ''}`.toLowerCase().includes(texto));

  // Vista por modelo: cada moto en el área del modelo que se le asignó al registrarla.
  // La misma palabra con distinta capitalización ("Gixxer"/"gixxer") es un solo grupo; las sin modelo van al final.
  const grupos = porModelo && lista ? (() => {
    const mapa = new Map<string, { nombre: string; ms: MotoResumen[] }>();
    for (const m of lista) {
      const nombre = m.modelo?.trim() || 'Sin modelo';
      const clave = nombre.toLowerCase();
      if (!mapa.has(clave)) mapa.set(clave, { nombre, ms: [] });
      mapa.get(clave)!.ms.push(m);
    }
    return [...mapa.values()].sort((a, b) => {
      if (a.nombre === 'Sin modelo') return 1;
      if (b.nombre === 'Sin modelo') return -1;
      return a.nombre.localeCompare(b.nombre, 'es');
    });
  })() : null;

  const fila = (m: MotoResumen) => (
    <li key={m.id}>
      {rol !== 'cliente' && (
        <label className="elegir-moto" aria-label={`Elegir ${m.vin} para exportar`}>
          <input type="checkbox" checked={elegidas.has(m.id)} onChange={() => alternar(m.id)} />
        </label>
      )}
      <Link to={`/motos/${m.id}`}>
        <div><strong>{[m.marca, m.modelo].filter(Boolean).join(' ') || m.vin}</strong><span>{[m.color, m.factura_numero && `factura ${m.factura_numero}`].filter(Boolean).join(', ')}</span><span className="quien">{new Date(m.creado_en).toLocaleDateString('es-CO', { dateStyle: 'short' })}{(m.operario_nombre_corto || m.operario_nombre) ? ` · ${m.operario_nombre_corto || m.operario_nombre}` : ''}</span></div>
        <Grabado valor={m.vin} />
        <div className="lista-estado"><Estado e={m.estado} /><span>{m.aprobadas} de 2 aprobadas</span></div>
      </Link>
    </li>
  );

  return (
    <>
      <div className="titulo">
        <h1>{rol === 'cliente' ? 'Mis motos' : 'Motocicletas'}</h1>
        {rol !== 'cliente' && (
          <div className="acciones-titulo">
            <button type="button" className="boton" onClick={exportar} disabled={elegidas.size === 0}>
              Exportar a Excel{elegidas.size > 0 ? ` (${elegidas.size})` : ''}
            </button>
            <Link className="boton" to="/cotejar">Cotejar inventario</Link>
            <Link className="boton principal" to="/motos/nueva">Registrar moto</Link>
          </div>
        )}
      </div>
      {ind && ind.primeros_intentos > 0 && (
        <dl className="indicadores">
          <div><dt>Aprobadas al primer intento (meta: más de 85 %)</dt><dd>{Math.round((ind.aprobacion_primer_intento ?? 0) * 100)} %</dd></div>
          <div><dt>Minutos entre primera y última captura (meta: menos de 3)</dt><dd>{ind.minutos_por_moto === null ? 'Sin dato' : ind.minutos_por_moto.toFixed(1)}</dd></div>
        </dl>
      )}
      {rol !== 'cliente' && (
        <div className="filtros">
          <label>Buscar<input type="search" placeholder="VIN, placa, factura o modelo" value={busca} onChange={(e) => setBusca(e.target.value)} /></label>
          <label>Estado<select value={estado} onChange={(e) => setEstado(e.target.value)}><option value="">Todos</option>{Object.entries(ESTADOS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></label>
          <label>Desde<input type="date" value={desde} onChange={(e) => setDesde(e.target.value)} /></label>
          <label>Hasta<input type="date" value={hasta} onChange={(e) => setHasta(e.target.value)} /></label>
          <label className="agrupar"><input type="checkbox" checked={porModelo} onChange={(e) => setPorModelo(e.target.checked)} /> Agrupar por modelo</label>
        </div>
      )}
      {rol !== 'cliente' && marcasEnLista.length > 1 && (
        <div className="chips" role="group" aria-label="Separar por marca">
          <button type="button" className={`chip${!marcaSel ? ' activo' : ''}`} onClick={() => setMarcaSel('')}>Todas las marcas</button>
          {marcasEnLista.map((mc) => <button key={mc} type="button" className={`chip${marcaSel === mc ? ' activo' : ''}`} onClick={() => setMarcaSel(mc)}>{mc}</button>)}
        </div>
      )}
      {error && <p className="error" role="alert">{error}</p>}
      {!motos && !error && <p>Cargando…</p>}
      {lista?.length === 0 && <p className="vacio">{motos?.length ? 'Ninguna moto coincide con la búsqueda.' : rol === 'cliente' ? 'Todavía no hay motos a su nombre. Consulte con su asesor.' : 'No hay motos registradas. Registre la primera cuando llegue al patio.'}</p>}
      {rol !== 'cliente' && !!lista?.length && (
        <label className="todas"><input type="checkbox"
          checked={lista.every((m) => elegidas.has(m.id))}
          onChange={(e) => setElegidas((prev) => {
            const n = new Set(prev);
            for (const m of lista) { if (e.target.checked) n.add(m.id); else n.delete(m.id); }
            return n;
          })} />
          Elegir todas las de la lista{elegidas.size > 0 ? ` (${elegidas.size} elegida${elegidas.size === 1 ? '' : 's'})` : ''}
        </label>
      )}
      {grupos ? grupos.map((g) => (
        <section key={g.nombre} className="grupo-modelo">
          <h2>{g.nombre}<span>{g.ms.length} moto{g.ms.length === 1 ? '' : 's'}</span></h2>
          <ul className="lista">{g.ms.map(fila)}</ul>
        </section>
      )) : (
        <ul className="lista">{lista?.map(fila)}</ul>
      )}
    </>
  );
}
