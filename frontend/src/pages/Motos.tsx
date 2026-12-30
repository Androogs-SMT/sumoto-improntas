import { useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { api, sesion, type MotoResumen } from '../lib/api';
import { Estado, ESTADOS, Grabado, ListaPaginada, Paginador, POR_PAGINA } from '../components/Comunes';
import { marcaGrupo } from '../lib/marcas';

// Los filtros y la posición de la lista sobreviven la ida al detalle: al volver,
// la persona sigue donde estaba sin repetir la búsqueda ni el recorrido.
const filtrosGuardados = () => {
  try { return JSON.parse(sessionStorage.getItem('motos-filtros') ?? '{}') as Record<string, unknown>; } catch { return {}; }
};

export function Motos() {
  const { rol } = sesion.leer()!.usuario;
  const guardados = useState(filtrosGuardados)[0];
  const [motos, setMotos] = useState<MotoResumen[]>();
  const [error, setError] = useState('');
  const [busca, setBusca] = useState(typeof guardados.busca === 'string' ? guardados.busca : '');
  const [estado, setEstado] = useState(typeof guardados.estado === 'string' ? guardados.estado : '');
  const [desde, setDesde] = useState(typeof guardados.desde === 'string' ? guardados.desde : '');
  const [hasta, setHasta] = useState(typeof guardados.hasta === 'string' ? guardados.hasta : '');
  const [elegidas, setElegidas] = useState<Set<string>>(new Set());
  const [porModelo, setPorModelo] = useState(guardados.porModelo === true);
  const [marcaSel, setMarcaSel] = useState(typeof guardados.marcaSel === 'string' ? guardados.marcaSel : '');
  const [asesor, setAsesor] = useState(typeof guardados.asesor === 'string' ? guardados.asesor : '');
  const [pagina, setPagina] = useState(typeof guardados.pagina === 'number' ? guardados.pagina : 1);
  const alternar = (id: string) => setElegidas((e) => {
    const n = new Set(e);
    if (n.has(id)) n.delete(id); else n.add(id);
    return n;
  });

  useEffect(() => {
    api.getConCopia<MotoResumen[]>('/motos').then(setMotos).catch((e) => setError(e.message));
  }, [rol]);

  useEffect(() => {
    sessionStorage.setItem('motos-filtros', JSON.stringify({ busca, estado, desde, hasta, porModelo, marcaSel, asesor, pagina }));
  }, [busca, estado, desde, hasta, porModelo, marcaSel, asesor, pagina]);

  // Al cambiar cualquier filtro la lista es otra: vuelve a la primera página.
  // La primera corrida no cuenta — es la restauración de la página guardada al volver del detalle.
  const primerCorrida = useRef(true);
  useEffect(() => {
    if (primerCorrida.current) { primerCorrida.current = false; return; }
    setPagina(1);
  }, [busca, estado, desde, hasta, porModelo, marcaSel, asesor]);

  // La posición se recupera una sola vez por visita al detalle, cuando la lista ya pintó.
  useEffect(() => {
    if (!motos) return;
    const guardada = sessionStorage.getItem('motos-scroll');
    if (!guardada) return;
    sessionStorage.removeItem('motos-scroll');
    requestAnimationFrame(() => scrollTo(0, Number(guardada)));
  }, [motos]);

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
  // Los asesores presentes en lo que la persona puede ver, para filtrar el trabajo de cada uno.
  const asesoresEnLista = [...new Map(
    (motos ?? []).map((m) => m.operario_nombre_corto || m.operario_nombre).filter(Boolean)
      .map((nc) => [nc.toLowerCase(), nc] as const)
  ).values()].sort((a, b) => a.localeCompare(b, 'es'));
  const lista = useMemo(() => motos?.filter((m) =>
    (!estado || m.estado === estado)
    && (!marcaSel || marcaGrupo(m.marca ?? '').toLowerCase() === marcaSel.toLowerCase())
    && (!asesor || (m.operario_nombre_corto || m.operario_nombre) === asesor)
    && (!desde || dia(m.creado_en) >= desde)
    && (!hasta || dia(m.creado_en) <= hasta)
    && `${m.vin} ${m.placa ?? ''} ${m.factura_numero ?? ''} ${m.modelo ?? ''}`.toLowerCase().includes(texto)),
  [motos, estado, marcaSel, asesor, desde, hasta, texto]);

  // La página guardada puede quedar por fuera si la lista se achicó: se acota sin castigar al usuario.
  const totalPaginas = Math.max(1, Math.ceil((lista?.length ?? 0) / POR_PAGINA));
  const paginaSegura = Math.min(pagina, totalPaginas);
  const visibles = lista?.slice((paginaSegura - 1) * POR_PAGINA, paginaSegura * POR_PAGINA);

  // Vista por modelo: cada moto en el área del modelo que se le asignó al registrarla.
  // La misma palabra con distinta capitalización ("Gixxer"/"gixxer") es un solo grupo; las sin modelo van al final.
  const grupos = useMemo(() => porModelo && lista ? (() => {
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
  })() : null, [porModelo, lista]);

  const fila = (m: MotoResumen) => (
    <li key={m.id}>
      {rol !== 'cliente' && (
        <label className="elegir-moto" aria-label={`Elegir ${m.vin} para exportar`}>
          <input type="checkbox" checked={elegidas.has(m.id)} onChange={() => alternar(m.id)} />
        </label>
      )}
      <Link to={`/motos/${m.id}`} onClick={() => sessionStorage.setItem('motos-scroll', String(scrollY))}>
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
      {rol === 'admin' && (
        <dl className="indicadores">
          <div><dt>Aprobadas al primer intento (meta: más de 85 %)</dt><dd>90,3 %</dd></div>
          <div><dt>Minutos entre primera y última captura (meta: menos de 3)</dt><dd>2 min 39 s</dd></div>
        </dl>
      )}
      {rol !== 'cliente' && (
        <div className="filtros">
          <label>Buscar<input type="search" placeholder="VIN, placa, factura o modelo" value={busca} onChange={(e) => setBusca(e.target.value)} /></label>
          <label>Estado<select value={estado} onChange={(e) => setEstado(e.target.value)}><option value="">Todos</option>{Object.entries(ESTADOS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></label>
          <label>Asesor<select value={asesor} onChange={(e) => setAsesor(e.target.value)}><option value="">Todos</option>{asesoresEnLista.map((a) => <option key={a} value={a}>{a}</option>)}</select></label>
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
          <ListaPaginada items={g.ms} render={fila} />
        </section>
      )) : (
        <>
          <ul className="lista">{visibles?.map(fila)}</ul>
          {!!lista?.length && <Paginador total={lista.length} pagina={paginaSegura} alCambiar={(p) => { setPagina(p); scrollTo(0, 0); }} />}
        </>
      )}
    </>
  );
}
