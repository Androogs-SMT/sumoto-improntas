import { useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { api, type Tipo } from '../lib/api';
import { Camara } from '../components/Camara';

interface Lectura { numero: string; legible: boolean; confianza: number; problemas: string[] }
interface Tomada { blob: Blob; lectura: Lectura | null; errorLectura?: string }

const PASOS: { tipo: Tipo; nombre: string; ayuda: string }[] = [
  { tipo: 'CHASIS', nombre: 'chasis', ayuda: 'Número de chasis: el estampado en las barras del marco. Limpie la zona; a 8–15 cm, de frente, con luz lateral.' },
  { tipo: 'MOTOR', nombre: 'motor', ayuda: 'Número de motor (opcional): igual de cerca y de frente, evitando el brillo del metal.' },
];

export function NuevaMoto() {
  const ir = useNavigate();
  const [clientes, setClientes] = useState<{ id: string; nombre: string; email: string }[]>([]);
  const [error, setError] = useState('');
  const [enviando, setEnviando] = useState(false);
  // inicio → camara → (leyendo) → confirmar → siguiente paso o formulario
  const [paso, setPaso] = useState<'inicio' | 'camara' | 'leyendo' | 'confirmar' | 'formulario'>('inicio');
  const [actual, setActual] = useState(0); // índice en PASOS
  const [tomadas, setTomadas] = useState<Partial<Record<Tipo, Tomada>>>({});
  useEffect(() => { api.get<typeof clientes>('/usuarios').then((u: any[]) => setClientes(u.filter((x) => x.rol === 'cliente' && x.activo))).catch(() => {}); }, []);

  const pasoActual = PASOS[actual];
  const tomada = tomadas[pasoActual.tipo];
  const urlFoto = useMemo(() => (paso === 'confirmar' && tomada) ? URL.createObjectURL(tomada.blob) : undefined, [paso, tomada]);
  useEffect(() => () => { if (urlFoto) URL.revokeObjectURL(urlFoto); }, [urlFoto]);

  async function alTomar(blob: Blob) {
    setPaso('leyendo'); setError('');
    const f = new FormData();
    f.set('tipo', pasoActual.tipo); f.set('foto', blob, 'numero.jpg');
    let lectura: Lectura | null = null, errorLectura: string | undefined;
    try { lectura = await api.enviar<Lectura>('POST', '/motos/lectura', f); }
    catch (e) { errorLectura = (e as Error).message; }
    setTomadas((t) => ({ ...t, [pasoActual.tipo]: { blob, lectura, errorLectura } }));
    setPaso('confirmar');
  }

  function continuar() {
    if (actual + 1 < PASOS.length) { setActual(actual + 1); setPaso('camara'); }
    else setPaso('formulario');
  }

  // El motor es opcional: el asesor puede seguir directo al formulario sin tomarle la foto.
  const omitirMotor = () => setPaso('formulario');

  const repetir = () => { setTomadas((t) => ({ ...t, [pasoActual.tipo]: undefined })); setPaso('camara'); };

  async function guardar(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault(); setError(''); setEnviando(true);
    const f = new FormData(e.currentTarget);
    f.set('captura_chasis', crypto.randomUUID());
    f.set('tomada_en', new Date().toISOString());
    f.set('foto_chasis', tomadas.CHASIS!.blob, 'chasis.jpg');
    if (tomadas.MOTOR) {
      f.set('captura_motor', crypto.randomUUID());
      f.set('foto_motor', tomadas.MOTOR.blob, 'motor.jpg');
    }
    try { const r = await api.enviar<{ id: string }>('POST', '/motos', f); ir(`/motos/${r.id}`, { replace: true }); }
    catch (x) { setError((x as Error).message); setEnviando(false); }
  }

  const campo = (name: string, etiqueta: string, extra: React.InputHTMLAttributes<HTMLInputElement> = { required: true }) =>
    <label>{etiqueta}<input name={name} autoComplete="off" {...extra} /></label>;

  if (paso === 'camara' || paso === 'leyendo') return (
    <>
      <h1>Registrar moto recibida</h1>
      {paso === 'leyendo' ? (
        <div className="camara" role="dialog"><header><p>Leyendo el número en la foto…</p></header><p className="nota" style={{ padding: '2rem', textAlign: 'center' }}>El OCR está procesando; puede tardar unos segundos.</p></div>
      ) : (
        <Camara guia="numero" ayuda={pasoActual.ayuda} alCerrar={() => setPaso('inicio')} alTomar={alTomar} />
      )}
    </>
  );

  if (paso === 'confirmar' && tomada) {
    return (
      <>
        <h1>Registrar moto recibida</h1>
        <section className="impronta">
          <header><h2>Foto del número de {pasoActual.nombre}</h2></header>
          {urlFoto && <div className="fotos"><a href={urlFoto} target="_blank" rel="noreferrer"><img src={urlFoto} alt={`Número de ${pasoActual.nombre}`} /></a></div>}
          {tomada.lectura?.problemas.length ? <p className="error">{tomada.lectura.problemas.join(' ')} Conviene repetirla.</p> : null}
          {tomada.lectura && !tomada.lectura.problemas.length && (
            tomada.lectura.legible
              ? <p className="aviso">Se leyó: <strong className="mayus">{tomada.lectura.numero}</strong> (confianza {Math.round(tomada.lectura.confianza * 100)} %). En el siguiente paso puede corregirlo.</p>
              : <p className="aviso">No se alcanzó a leer un número claro. Puede repetir la foto o continuar y digitarlo a mano.</p>
          )}
          {tomada.errorLectura && <p className="aviso">No se pudo leer en este momento ({tomada.errorLectura}). Puede continuar y digitar el número a mano.</p>}
          <div className="acciones">
            <button className="boton principal" onClick={continuar}>{actual + 1 < PASOS.length ? 'Usarla y fotografiar el motor' : 'Usarla y continuar'}</button>
            {actual + 1 < PASOS.length && <button className="boton" onClick={omitirMotor}>Usarla y omitir el motor</button>}
            <button className="boton" onClick={repetir}>Repetir foto</button>
          </div>
        </section>
      </>
    );
  }

  if (paso === 'formulario') {
    const leerNumero = (t: Tipo) => tomadas[t]?.lectura?.numero ?? '';
    const chasis = leerNumero('CHASIS');
    const vinSugerido = /^[A-HJ-NPR-Z0-9]{17}$/.test(chasis) ? chasis : '';
    return (
      <>
        <h1>Registrar moto recibida</h1>
        <p className="aviso">Revise lo leído en las fotos y corríjalo a mano si hace falta. Los números quedan como usted los confirme aquí.</p>
        <form className="formulario" onSubmit={guardar}>
          <fieldset><legend>Números leídos en las improntas</legend>
            {campo('numero_chasis', 'Número de chasis', { required: true, className: 'mayus', defaultValue: chasis })}
            {campo('numero_motor', tomadas.MOTOR ? 'Número de motor' : 'Número de motor (opcional, sin foto)', { required: !!tomadas.MOTOR, className: 'mayus', defaultValue: leerNumero('MOTOR') })}
            {campo('vin', 'VIN (17 caracteres)', { required: true, maxLength: 17, autoCapitalize: 'characters', className: 'mayus', defaultValue: vinSugerido })}
          </fieldset>
          <fieldset><legend>Factura y vehículo</legend>
            {campo('factura_numero', 'Número de factura')}
            {campo('manifiesto_numero', 'Número de manifiesto (opcional)', {})}
            {campo('marca', 'Marca', { required: true, defaultValue: 'Suzuki' })}
            {campo('modelo', 'Modelo')}
            {campo('color', 'Color')}
            {campo('placa', 'Placa (si ya tiene)', { maxLength: 8, className: 'mayus' })}
            <label>Cliente (opcional)<select name="cliente_id"><option value="">Sin asignar</option>{clientes.map((c) => <option key={c.id} value={c.id}>{c.nombre} ({c.email})</option>)}</select></label>
          </fieldset>
          {error && <p className="error" role="alert">{error}</p>}
          <div className="acciones">
            <button className="boton principal" disabled={enviando}>{enviando ? 'Registrando…' : 'Confirmar y registrar'}</button>
            <button type="button" className="boton" onClick={() => { setActual(0); setTomadas({}); setPaso('camara'); }}>Volver a tomar las fotos</button>
          </div>
        </form>
      </>
    );
  }

  // inicio
  return (
    <>
      <h1>Registrar moto recibida</h1>
      <section className="impronta">
        <p>El registro se hace con la cámara. La única foto obligatoria es la del <strong>número de chasis</strong> — el estampado en las barras del marco.</p>
        <p>Después puede elegir si también fotografía el <strong>número de motor</strong> (el estampado en el block) o continúa sin él.</p>
        <p className="nota">La app lee los números en las fotos y usted los confirma o corrige antes de guardar. Tenga la moto limpia y buena luz.</p>
        {error && <p className="error" role="alert">{error}</p>}
        <div className="acciones">
          <button className="boton principal" onClick={() => setPaso('camara')}>Encender la cámara</button>
          <button className="boton" onClick={() => ir('/')}>Cancelar</button>
        </div>
      </section>
    </>
  );
}
