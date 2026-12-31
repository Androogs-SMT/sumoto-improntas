import { useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { api, sesion, type Tipo } from '../lib/api';
import { Camara } from '../components/Camara';
import { SelectorModelo } from '../components/SelectorModelo';
import { expandirMarcas } from '../lib/marcas';

interface Lectura { numero: string; legible: boolean; confianza: number; problemas: string[]; sinServicio?: boolean }
interface Tomada { blob: Blob; lectura: Lectura | null; errorLectura?: string }

// Enunciados cortos de la cámara: el modo activo lo indica este mismo texto y el botón de cambio.
const DATOS: Record<Tipo, { nombre: string; ayuda: string }> = {
  CHASIS: { nombre: 'chasis', ayuda: 'Chasis: estampado en las barras del marco. De frente, a 8–15 cm.' },
  MOTOR: { nombre: 'motor', ayuda: 'Motor: estampado en el block. De frente, evitando el brillo.' },
};

// Catálogo completo del concesionario: lo usa el admin y los operarios sin marcas asignadas.
// Un operario con marcas asignadas solo ve las suyas y no puede escribir otra.
const CATALOGO = ['Suzuki', 'Suzuki Cali', 'Hero', 'Bajaj', 'AKT', 'Honda', 'Auteco', 'TVS', 'Zontes', 'Ceronte', 'Victory', 'Kymco', 'Fratelli'];

export function NuevaMoto() {
  const ir = useNavigate();
  const [clientes, setClientes] = useState<{ id: string; nombre: string; email: string }[]>([]);
  const [error, setError] = useState('');
  const [enviando, setEnviando] = useState(false);
  // inicio → camara → (leyendo) → confirmar → siguiente paso o formulario → listo
  const [paso, setPaso] = useState<'inicio' | 'camara' | 'leyendo' | 'confirmar' | 'formulario' | 'listo'>('inicio');
  const [creada, setCreada] = useState('');
  // La cámara apunta al chasis por defecto; el botón de cambio avisa cuando la foto será del motor.
  const [camaraTipo, setCamaraTipo] = useState<Tipo>('CHASIS');
  const [ultima, setUltima] = useState<Tipo>('CHASIS'); // tipo de la foto que se está leyendo o confirmando
  const [tomadas, setTomadas] = useState<Partial<Record<Tipo, Tomada>>>({});
  const usuarioActual = sesion.leer()?.usuario;
  // Quien tenga marcas asignadas (asesor u jefe comercial) solo registra esas; el maestro no tiene restricción.
  const restringido = !!usuarioActual?.marcas?.length;
  // La asignación puede ser la marca madre (Auteco): al registrar se ofrecen también sus
  // submarcas, porque el catálogo de modelos depende de ella (un Apache se anota como TVS).
  const marcasUso = expandirMarcas(restringido ? usuarioActual!.marcas! : CATALOGO);
  const [marcaSel, setMarcaSel] = useState(marcasUso[0]);
  const [marcaOtra, setMarcaOtra] = useState('');
  // El VIN es casi siempre el mismo número del chasis: se copia solo hasta que el asesor lo edite a mano.
  const vinRef = useRef<HTMLInputElement>(null);
  const vinEditado = useRef(false);
  useEffect(() => { api.get<typeof clientes>('/usuarios').then((u: any[]) => setClientes(u.filter((x) => x.rol === 'cliente' && x.activo))).catch(() => {}); }, []);

  const tomada = tomadas[ultima];
  const urlFoto = useMemo(() => ((paso === 'confirmar' || paso === 'leyendo') && tomada) ? URL.createObjectURL(tomada.blob) : undefined, [paso, tomada]);
  useEffect(() => () => { if (urlFoto) URL.revokeObjectURL(urlFoto); }, [urlFoto]);

  async function alTomar(blob: Blob) {
    // La foto se guarda en el apartado que indica el modo de la cámara (chasis o motor).
    const tipo = camaraTipo;
    setUltima(tipo);
    setTomadas((t) => ({ ...t, [tipo]: { blob, lectura: null } }));
    setPaso('leyendo'); setError('');
    const f = new FormData();
    f.set('tipo', tipo); f.set('foto', blob, 'numero.jpg');
    let lectura: Lectura | null = null, errorLectura: string | undefined;
    try { lectura = await api.enviar<Lectura>('POST', '/motos/lectura', f); }
    catch (e) { errorLectura = (e as Error).message; }
    setTomadas((t) => ({ ...t, [tipo]: { blob, lectura, errorLectura } }));
    setPaso('confirmar');
  }

  function continuar() {
    // Lo que falte manda: primero el chasis (obligatorio), luego el motor; con los dos se pasa al formulario.
    if (!tomadas.CHASIS) { setCamaraTipo('CHASIS'); setPaso('camara'); }
    else if (!tomadas.MOTOR) { setCamaraTipo('MOTOR'); setPaso('camara'); }
    else setPaso('formulario');
  }

  // El motor siempre es opcional, y el chasis también cuando el carenado tapa su estampado:
  // en ambos casos el asesor puede seguir directo al formulario con lo que ya fotografió.
  const omitir = () => setPaso('formulario');

  const repetir = () => { setTomadas((t) => ({ ...t, [ultima]: undefined })); setCamaraTipo(ultima); setPaso('camara'); };

  async function guardar(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault(); setError(''); setEnviando(true);
    const f = new FormData(e.currentTarget);
    f.set('tomada_en', new Date().toISOString());
    if (tomadas.CHASIS) {
      f.set('captura_chasis', crypto.randomUUID());
      f.set('foto_chasis', tomadas.CHASIS.blob, 'chasis.jpg');
    }
    if (tomadas.MOTOR) {
      f.set('captura_motor', crypto.randomUUID());
      f.set('foto_motor', tomadas.MOTOR.blob, 'motor.jpg');
    }
    try {
      const r = await api.enviar<{ id: string }>('POST', '/motos', f);
      setCreada(r.id); setEnviando(false); setPaso('listo');
    }
    catch (x) { setError((x as Error).message); setEnviando(false); }
  }

  // Reinicia el flujo completo para registrar la siguiente moto sin salir de la pantalla.
  // La cámara abre de inmediato: quien registra un lote no debe volver a encenderla por cada moto.
  function otra() {
    setTomadas({}); setCreada(''); setError('');
    setCamaraTipo('CHASIS');
    vinEditado.current = false; setMarcaSel(marcasUso[0]); setMarcaOtra('');
    setPaso('camara');
  }

  const campo = (name: string, etiqueta: string, extra: React.InputHTMLAttributes<HTMLInputElement> = {}) =>
    <label>{etiqueta}<input name={name} autoComplete="off" {...extra} /></label>;

  if (paso === 'camara' || paso === 'leyendo') return (
    <>
      <h1>Registrar moto recibida</h1>
      {paso === 'leyendo' ? (
        <div className="leyendo" role="dialog" aria-label={`Leyendo el número de ${DATOS[ultima].nombre}`}>
          <div className="leyendo-foto">
            {urlFoto && <img src={urlFoto} alt={`Foto del número de ${DATOS[ultima].nombre} en proceso`} />}
            <div className="leyendo-banda" aria-hidden="true" />
          </div>
          <div className="leyendo-caja">
            <span className="leyendo-spinner" aria-hidden="true" />
            <strong>Leyendo el número de {DATOS[ultima].nombre}…</strong>
            <p>La inteligencia artificial está transcribiendo el estampado. Suele tardar unos segundos.</p>
          </div>
        </div>
      ) : (
        <Camara guia="numero" ayuda={DATOS[camaraTipo].ayuda} tipo={camaraTipo} alCambiarTipo={setCamaraTipo} alCerrar={() => setPaso('inicio')} alTomar={alTomar} />
      )}
    </>
  );

  if (paso === 'confirmar' && tomada) {
    // La foto recién tomada ya está en `tomadas`: lo que falte define el siguiente paso.
    const faltaChasis = !tomadas.CHASIS;
    const faltaMotor = !tomadas.MOTOR;
    const puedeOmitirMotor = !faltaChasis && faltaMotor;
    // La carenada: con la foto del motor ya tomada, el chasis deja de ser obligatorio.
    const puedeOmitirChasis = faltaChasis && !faltaMotor;
    return (
      <>
        <h1>Registrar moto recibida</h1>
        <section className="impronta">
          <header><h2>Foto del número de {DATOS[ultima].nombre}</h2></header>
          {urlFoto && <div className="fotos"><a href={urlFoto} target="_blank" rel="noreferrer"><img src={urlFoto} alt={`Número de ${DATOS[ultima].nombre}`} /></a></div>}
          {tomada.lectura?.problemas.length ? <p className="error">{tomada.lectura.problemas.join(' ')} Conviene repetirla.</p> : null}
          {tomada.lectura && !tomada.lectura.problemas.length && (
            tomada.lectura.legible
              ? <p className="aviso">Se leyó: <strong className="mayus">{tomada.lectura.numero}</strong> (confianza {Math.round(tomada.lectura.confianza * 100)} %). En el siguiente paso puede corregirlo.</p>
              : tomada.lectura.sinServicio
                ? <p className="aviso">El lector automático no está disponible en este momento. Continúe y digite el número como lo ve en la moto — repetir la foto no es necesario.</p>
                : <p className="aviso">No se alcanzó a leer un número claro. Puede repetir la foto o continuar y digitarlo a mano.</p>
          )}
          {tomada.errorLectura && <p className="aviso">No se pudo leer en este momento ({tomada.errorLectura}). Puede continuar y digitar el número a mano.</p>}
          <div className="acciones">
            {puedeOmitirMotor && <button className="boton principal" onClick={omitir}>Usarla y omitir el motor</button>}
            {puedeOmitirChasis && <button className="boton" onClick={omitir}>Usarla y continuar sin el chasis</button>}
            <button className={`boton ${puedeOmitirMotor ? '' : 'principal'}`} onClick={continuar}>
              {faltaChasis ? 'Usarla y fotografiar el chasis' : faltaMotor ? 'Usarla y fotografiar el motor' : 'Usarla y continuar'}
            </button>
            <button className="boton" onClick={repetir}>Repetir foto</button>
          </div>
          {puedeOmitirChasis && <p className="nota">Continúe sin el chasis solo cuando el carenado tape su estampado — si la moto lo tiene visible, fotografíelo.</p>}
        </section>
      </>
    );
  }

  if (paso === 'formulario') {
    const leerNumero = (t: Tipo) => tomadas[t]?.lectura?.numero ?? '';
    const chasis = leerNumero('CHASIS');
    const motor = leerNumero('MOTOR');
    // Sin foto del chasis (la carenada) el número que identifica la moto es el del motor:
    // el VIN se copia de él y el campo del chasis queda opcional.
    const numeroPrincipal = tomadas.CHASIS ? chasis : motor;
    return (
      <>
        <h1>Registrar moto recibida</h1>
        <p className="aviso">Revise lo leído en las fotos y corríjalo a mano si hace falta. Los números de las fotos tomadas son obligatorios; lo demás puede completarlo después.</p>
        <form className="formulario" onSubmit={guardar}>
          <fieldset><legend>Números leídos en las improntas</legend>
            {campo('numero_chasis', tomadas.CHASIS ? 'Número de chasis' : 'Número de chasis (opcional, sin foto)', { required: !!tomadas.CHASIS, className: 'mayus', defaultValue: chasis,
              onChange: (e: React.ChangeEvent<HTMLInputElement>) => { if (!vinEditado.current && vinRef.current) vinRef.current.value = e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, ''); } })}
            {campo('numero_motor', tomadas.MOTOR ? 'Número de motor' : 'Número de motor (opcional, sin foto)', { required: !!tomadas.MOTOR, className: 'mayus', defaultValue: motor,
              onChange: !tomadas.CHASIS ? (e: React.ChangeEvent<HTMLInputElement>) => { if (!vinEditado.current && vinRef.current) vinRef.current.value = e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, ''); } : undefined })}
            <label>VIN (opcional; se copia del {tomadas.CHASIS ? 'chasis' : 'motor'}, corríjalo si difiere)
              <input name="vin" autoComplete="off" maxLength={25} autoCapitalize="characters" className="mayus" defaultValue={numeroPrincipal} ref={vinRef}
                onChange={() => { vinEditado.current = true; }} />
            </label>
          </fieldset>
          <fieldset><legend>Vehículo y documentos (todo opcional)</legend>
            <div className="campo-marcas">
              <span>Marca</span>
              <div className="chips" role="group" aria-label="Marca">
                {(restringido ? marcasUso : [...marcasUso, 'Otra']).map((m) => <button key={m} type="button" className={`chip${marcaSel === m ? ' activo' : ''}`} onClick={() => setMarcaSel(m)}>{m}</button>)}
              </div>
              {marcaSel === 'Otra' && <input autoComplete="off" placeholder="Escriba la marca" value={marcaOtra} onChange={(e) => setMarcaOtra(e.target.value)} />}
              <input type="hidden" name="marca" value={marcaSel === 'Otra' ? marcaOtra : marcaSel} />
            </div>
            <SelectorModelo key={marcaSel} marca={marcaSel === 'Otra' ? marcaOtra : marcaSel} />
            {campo('color', 'Color (opcional)')}
            {campo('placa', 'Placa, si ya tiene (opcional)', { maxLength: 8, className: 'mayus' })}
            {campo('factura_numero', 'Número de factura (opcional)')}
            {campo('manifiesto_numero', 'Número de manifiesto (opcional)')}
            <label>Cliente (opcional)<select name="cliente_id"><option value="">Sin asignar</option>{clientes.map((c) => <option key={c.id} value={c.id}>{c.nombre} ({c.email})</option>)}</select></label>
          </fieldset>
          {error && <p className="error" role="alert">{error}</p>}
          <div className="acciones">
            <button className="boton principal" disabled={enviando}>{enviando ? 'Registrando…' : 'Confirmar y registrar'}</button>
            <button type="button" className="boton" onClick={() => { vinEditado.current = false; setCamaraTipo('CHASIS'); setTomadas({}); setPaso('camara'); }}>Volver a tomar las fotos</button>
          </div>
        </form>
      </>
    );
  }

  if (paso === 'listo') {
    return (
      <>
        <h1>Registrar moto recibida</h1>
        <section className="impronta ok">
          <header><h2>Motocicleta registrada</h2></header>
          <p>Quedó como <strong>Recibida</strong>: el jefe comercial la verificará en el cotejo de inventario.</p>
          <div className="acciones">
            <button className="boton principal boton-otra" onClick={otra}>
              <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true"><path fill="currentColor" d="M11 5h2v6h6v2h-6v6h-2v-6H5v-2h6z" /></svg>
              Registrar otra moto
            </button>
            <button className="boton" onClick={() => ir(`/motos/${creada}`, { replace: true })}>Ver la moto registrada</button>
            <button className="boton" onClick={() => ir('/')}>Ir al listado</button>
          </div>
        </section>
      </>
    );
  }

  // inicio
  return (
    <>
      <h1>Registrar moto recibida</h1>
      <section className="impronta">
        <p>El registro se hace con la cámara. La foto principal es la del <strong>número de chasis</strong> — el estampado en las barras del marco.</p>
        <p>Si el carenado de la moto tapa el chasis y no hay forma de fotografiarlo, basta la foto del <strong>número de motor</strong> — cámbiela con el botón de arriba en la cámara. Las dos fotos quedan mejor, pero con una basta.</p>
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
