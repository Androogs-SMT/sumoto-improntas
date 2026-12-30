import { useCallback, useEffect, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { api, sesion, type Impronta, type Moto, type Tipo } from '../lib/api';
import { descartar, encolar, pendientes, sincronizar, type Captura } from '../lib/cola';
import { Camara } from '../components/Camara';
import { Estado, Foto, Grabado, Progreso } from '../components/Comunes';
import { SelectorModelo } from '../components/SelectorModelo';

const TIPOS: { tipo: Tipo; nombre: string }[] = [{ tipo: 'CHASIS', nombre: 'Chasis' }, { tipo: 'MOTOR', nombre: 'Motor' }];
const CATALOGO = ['Suzuki', 'Suzuki Cali', 'Hero', 'Bajaj', 'AKT', 'Honda', 'Auteco', 'TVS', 'Zontes', 'Ceronte', 'Victory', 'Kymco', 'Fratelli'];

export function Detalle() {
  const { id } = useParams() as { id: string };
  const ir = useNavigate();
  const { usuario } = sesion.leer()!;
  const interno = usuario.rol !== 'cliente';
  const [moto, setMoto] = useState<Moto>();
  const [cola, setCola] = useState<Captura[]>([]);
  const [error, setError] = useState('');
  const [captura, setCaptura] = useState<{ tipo: Tipo }>();
  const [editando, setEditando] = useState(false);
  const [marcaEdicion, setMarcaEdicion] = useState('');
  const [clientes, setClientes] = useState<{ id: string; nombre: string; email: string }[]>([]);

  const cargar = useCallback(() => {
    api.getConCopia<Moto>(`/motos/${id}`).then(setMoto).catch((e) => setError(e.message));
    pendientes().then((p) => setCola(p.filter((c) => c.moto_id === id))).catch(() => {});
  }, [id]);
  useEffect(() => { cargar(); addEventListener('cola', cargar); return () => removeEventListener('cola', cargar); }, [cargar]);
  useEffect(() => {
    if (!interno) return;
    api.get<{ id: string; nombre: string; email: string; rol: string; activo: boolean }[]>('/usuarios')
      .then((u) => setClientes(u.filter((x) => x.rol === 'cliente' && x.activo))).catch(() => {});
  }, [interno]);

  async function terminar(tipo: Tipo, foto: Blob, contexto?: Blob) {
    setCaptura(undefined); setError('');
    try {
      // Primero se guarda en el teléfono; así no se pierde si falla la señal.
      await encolar({ captura_id: crypto.randomUUID(), usuario_id: usuario.id, moto_id: id, tipo, foto, contexto, tomada_en: new Date().toISOString() });
      await sincronizar();
    } catch { setError('No se pudo guardar la captura en este teléfono. Libere espacio e intente de nuevo.'); }
  }
  const accion = async (fn: () => Promise<unknown>) => { setError(''); try { await fn(); cargar(); } catch (e) { setError((e as Error).message); } };
  const descargarPdf = (ruta: string, nombre: string) => accion(async () => {
    const url = URL.createObjectURL(await api.blob(ruta));
    Object.assign(document.createElement('a'), { href: url, download: nombre }).click();
    setTimeout(() => URL.revokeObjectURL(url), 10_000);
  });
  const expediente = () => descargarPdf(`/motos/${id}/expediente.pdf`, `Expediente ${moto!.vin}.pdf`);
  const guardarDatos = (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const datos = Object.fromEntries(new FormData(e.currentTarget)) as Record<string, string>;
    accion(async () => { await api.enviar('PATCH', `/motos/${id}`, datos); setEditando(false); });
  };

  if (!moto) return error ? <p className="error" role="alert">{error}</p> : <p>Cargando…</p>;
  return (
    <>
      <button type="button" className="boton volver" onClick={() => ir(-1)}>
        <svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true"><path fill="currentColor" d="M15.5 4.5L8 12l7.5 7.5 1.8-1.8L11.6 12l5.7-5.7z" /></svg>
        Volver al listado
      </button>
      <div className="titulo"><div><h1>{[moto.marca, moto.modelo].filter(Boolean).join(' ') || moto.vin}</h1><p>{[moto.color, moto.factura_numero && `factura ${moto.factura_numero}`].filter(Boolean).join(', ')}{moto.cliente_nombre ? `, de ${moto.cliente_nombre}` : ''}</p></div><Estado e={moto.estado} /></div>
      <Progreso estado={moto.estado} />
      {error && <p className="error" role="alert">{error}</p>}
      {moto.improntas.some((i) => i.simulada) && <p className="aviso">Modo demostración: la lectura es simulada y no revisa los caracteres de la foto.</p>}

      {TIPOS.map(({ tipo, nombre }) => {
        const vigente = moto.improntas.find((i) => i.tipo === tipo && i.vigente);
        const ultima: Impronta | undefined = moto.improntas.find((i) => i.tipo === tipo);
        const enCola = cola.filter((c) => c.tipo === tipo);
        const ok = vigente?.calidad === 'APROBADA' && !vigente.discrepancia;
        return (
          <section className={`impronta ${ok ? 'ok' : vigente ? 'mal' : ''}`} key={tipo}>
            <header>
              <h2>{nombre}</h2>
              <strong>{ok ? 'Aprobada' : !vigente ? (tipo === 'MOTOR' ? 'Opcional, sin foto' : 'Pendiente') : vigente.discrepancia ? 'No coincide con la factura' : 'Rechazada, repetir'}</strong>
            </header>
            {vigente && <div className="fila"><span>{tipo === 'CHASIS' ? 'Chasis registrado' : 'Motor registrado'}</span><Grabado valor={vigente.numero_extraido} contra={vigente.numero_extraido ? (vigente.numero_esperado ?? undefined) : undefined} /></div>}
            {ultima && ultima !== vigente && <p className="aviso">El último intento no reemplazó la impronta aprobada. {ultima.motivo_rechazo ?? 'La lectura no coincidió.'}</p>}
            {vigente?.motivo_rechazo && <p className="error">{vigente.motivo_rechazo}</p>}
            {vigente && (
              <>
                <div className="fotos">
                  <Foto ruta={`/motos/${id}/improntas/${vigente.id}/numero`} alt={`Número de ${nombre}`} />
                  {vigente.tiene_contexto && <Foto ruta={`/motos/${id}/improntas/${vigente.id}/contexto`} alt={`Ubicación de ${nombre}`} />}
                </div>
                <p className="nota">Tomada por {vigente.tomada_por} el {new Date(vigente.tomada_en).toLocaleString('es-CO', { dateStyle: 'short', timeStyle: 'short' })}, confianza {Math.round(vigente.confianza_ocr * 100)} %.</p>
              </>
            )}
            {enCola.map((c) => (
              <p className="aviso" key={c.captura_id}>{c.error ?? 'Captura guardada en este teléfono, pendiente de envío.'}{' '}
                <button className="enlace" onClick={() => c.error ? descartar(c.captura_id) : sincronizar()}>{c.error ? 'Descartar' : 'Enviar ahora'}</button></p>
            ))}
            <div className="acciones">
              {interno && <button className={`boton ${ok ? '' : 'principal'}`} onClick={() => setCaptura({ tipo })}>{vigente ? 'Repetir captura' : 'Tomar impronta'}</button>}
              {(usuario.rol === 'admin' || usuario.rol === 'jefe') && vigente?.discrepancia && vigente.calidad === 'APROBADA' && (
                <button className="boton" onClick={() => { const motivo = prompt('Verifique la moto físicamente. ¿Por qué se acepta esta lectura? (mínimo 10 caracteres)'); if (motivo) accion(() => api.enviar('POST', `/motos/${id}/improntas/${vigente.id}/resolver`, { motivo })); }}>Aceptar diferencia</button>
              )}
            </div>
          </section>
        );
      })}

      {interno && (
        <div className="acciones">
          <button className="boton" onClick={() => { setMarcaEdicion(moto.marca ?? ''); setEditando((v) => !v); }}>{editando ? 'Cancelar edición' : 'Editar datos'}</button>
          {moto.estado === 'VALIDADAS' && <button className="boton" onClick={expediente}>Descargar expediente PDF</button>}
        </div>
      )}

      {interno && editando && (
        <form className="formulario" onSubmit={guardarDatos}>
          <fieldset><legend>Editar datos del registro</legend>
            <p className="nota">El chasis y el motor no se corrigen aquí: se repite la captura con una foto nueva.</p>
            <label>VIN<input name="vin" defaultValue={moto.vin ?? ''} /></label>
            {usuario.marcas?.length ? (
              <label>Marca<select name="marca" defaultValue={moto.marca ?? ''} onChange={(e) => setMarcaEdicion(e.target.value)}>
                <option value="">Sin marca</option>
                {usuario.marcas.map((x) => <option key={x} value={x}>{x}</option>)}
              </select></label>
            ) : (
              <label>Marca<input name="marca" list="catalogo-marcas" defaultValue={moto.marca ?? ''} onChange={(e) => setMarcaEdicion(e.target.value)} /></label>
            )}
            <datalist id="catalogo-marcas">{CATALOGO.map((x) => <option key={x} value={x} />)}</datalist>
            <SelectorModelo key={marcaEdicion} marca={marcaEdicion} inicial={moto.modelo ?? ''} />
            <label>Color<input name="color" defaultValue={moto.color ?? ''} /></label>
            <label>Placa<input name="placa" defaultValue={moto.placa ?? ''} maxLength={8} /></label>
            <label>Factura de venta<input name="factura_numero" defaultValue={moto.factura_numero ?? ''} /></label>
            <label>Manifiesto<input name="manifiesto_numero" defaultValue={moto.manifiesto_numero ?? ''} /></label>
            <label>Cliente<select name="cliente_id" defaultValue={moto.cliente_id ?? ''}>
              <option value="">Sin asignar</option>
              {clientes.map((x) => <option key={x.id} value={x.id}>{x.nombre} ({x.email})</option>)}
            </select></label>
          </fieldset>
          <button className="boton principal">Guardar cambios</button>
        </form>
      )}

      {interno && moto.historial.length > 0 && (
        <details className="historial"><summary>Historial de auditoría ({moto.historial.length})</summary>
          <ul>{moto.historial.map((h) => <li key={h.id}><time>{new Date(h.fecha).toLocaleString('es-CO')}</time><strong>{h.accion.replaceAll('_', ' ').toLowerCase()}</strong><span>{h.usuario}. {h.detalle}</span></li>)}</ul>
        </details>
      )}

      {captura && (
        <Camara guia="numero"
          ayuda="Foto única: limpie la zona. A 8–15 cm, de frente, con luz lateral."
          alCerrar={() => setCaptura(undefined)}
          alTomar={(b) => terminar(captura.tipo, b)} />
      )}
    </>
  );
}
