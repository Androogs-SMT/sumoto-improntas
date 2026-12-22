import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { api, sesion, type MotoResumen } from '../lib/api';
import { Estado, ESTADOS, Grabado } from '../components/Comunes';

interface Indicadores { primeros_intentos: number; aprobacion_primer_intento: number | null; minutos_por_moto: number | null }

export function Motos() {
  const { rol } = sesion.leer()!.usuario;
  const [motos, setMotos] = useState<MotoResumen[]>();
  const [ind, setInd] = useState<Indicadores>();
  const [error, setError] = useState('');
  const [busca, setBusca] = useState('');
  const [estado, setEstado] = useState('');

  useEffect(() => {
    api.getConCopia<MotoResumen[]>('/motos').then(setMotos).catch((e) => setError(e.message));
    if (rol === 'admin') api.get<Indicadores>('/motos/indicadores').then(setInd).catch(() => {});
  }, [rol]);

  const texto = busca.toLowerCase();
  const lista = motos?.filter((m) => (!estado || m.estado === estado) && `${m.vin} ${m.placa ?? ''} ${m.factura_numero ?? ''} ${m.modelo ?? ''}`.toLowerCase().includes(texto));

  return (
    <>
      <div className="titulo">
        <h1>{rol === 'cliente' ? 'Mis motos' : 'Motocicletas'}</h1>
        {rol !== 'cliente' && <Link className="boton principal" to="/motos/nueva">Registrar moto</Link>}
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
        </div>
      )}
      {error && <p className="error" role="alert">{error}</p>}
      {!motos && !error && <p>Cargando…</p>}
      {lista?.length === 0 && <p className="vacio">{motos?.length ? 'Ninguna moto coincide con la búsqueda.' : rol === 'cliente' ? 'Todavía no hay motos a su nombre. Consulte con su asesor.' : 'No hay motos registradas. Registre la primera cuando llegue al patio.'}</p>}
      <ul className="lista">
        {lista?.map((m) => (
          <li key={m.id}>
            <Link to={`/motos/${m.id}`}>
              <div><strong>{[m.marca, m.modelo].filter(Boolean).join(' ') || m.vin}</strong><span>{[m.color, m.factura_numero && `factura ${m.factura_numero}`].filter(Boolean).join(', ')}</span></div>
              <Grabado valor={m.vin} />
              <div className="lista-estado"><Estado e={m.estado} /><span>{m.aprobadas} de 2 aprobadas</span></div>
            </Link>
          </li>
        ))}
      </ul>
    </>
  );
}
