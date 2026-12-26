import { useEffect, useState, type Dispatch, type SetStateAction } from 'react';
import { api, sesion, type MotoResumen } from '../lib/api';
import { Estado } from '../components/Comunes';

interface Fila { id: string; nombre: string; email: string; rol: string; activo: boolean; marcas: string[] }

// Nombre visible del rol: el operario es el asesor del patio y el admin con marcas es el jefe comercial.
const nombreRol = (f: Fila) =>
  f.rol === 'operario' ? 'Asesor' : f.rol === 'admin' ? (f.marcas?.length ? 'Jefe comercial' : 'Administrador') : 'Cliente';

// ¿La ficha muestra línea de marcas? Asesores y jefes sí; clientes y administradores maestros no.
const conMarcas = (f: Fila) => f.rol === 'operario' || (f.rol === 'admin' && !!f.marcas?.length);
const marcasTexto = (f: Fila) => (f.marcas?.length ? f.marcas.join(', ') : 'todas');

// Las marcas que el concesionario trabaja: de aquí salen las que se asignan a cada asesor.
// Las submarcas de Auteco no se asignan por separado: quien tiene Auteco las cubre todas.
// 'Suzuki Cali' es una clasificación aparte de Suzuki: separa el inventario del equipo de Cali
// del resto de la marca — la jefatura va implícita en ella, sin asignaciones manuales.
const CATALOGO = ['Suzuki', 'Suzuki Cali', 'Hero', 'Bajaj', 'AKT', 'Honda', 'Auteco', 'Fratelli'];

function Chips({ elegidas, alternar }: { elegidas: Set<string>; alternar: (m: string) => void }) {
  return (
    <div className="chips" role="group" aria-label="Marcas que puede registrar">
      {CATALOGO.map((m) => <button key={m} type="button" className={`chip${elegidas.has(m) ? ' activo' : ''}`} onClick={() => alternar(m)}>{m}</button>)}
    </div>
  );
}

const alternarEn = (f: Dispatch<SetStateAction<Set<string>>>) => (m: string) =>
  f((e) => {
    const n = new Set(e);
    if (n.has(m)) n.delete(m); else n.add(m);
    return n;
  });

export function Usuarios() {
  const { usuario } = sesion.leer()!;
  // El jefe comercial es admin de sus marcas, pero el personal lo gestiona solo el administrador maestro.
  const maestro = usuario.rol === 'admin' && !usuario.marcas?.length;
  const [filas, setFilas] = useState<Fila[]>([]);
  const [msg, setMsg] = useState<{ ok: boolean; texto: string }>();
  const [rolNuevo, setRolNuevo] = useState('cliente');
  const [marcasNuevo, setMarcasNuevo] = useState<Set<string>>(new Set());
  const [editando, setEditando] = useState<string | null>(null);
  const [marcasEdicion, setMarcasEdicion] = useState<Set<string>>(new Set());
  const [busqueda, setBusqueda] = useState('');
  const [asesorSeleccionado, setAsesorSeleccionado] = useState<{ id: string; nombre: string } | null>(null);
  const [registrosAsesor, setRegistrosAsesor] = useState<MotoResumen[]>([]);
  const cargar = () => api.get<Fila[]>('/usuarios').then(setFilas).catch((e) => setMsg({ ok: false, texto: e.message }));
  useEffect(() => { cargar(); }, []);

  async function crear(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = e.currentTarget;
    const fd = Object.fromEntries(new FormData(form)) as Record<string, string>;
    // La clave de todos es su cédula: no hay contraseñas temporales que entregar.
    const datos = { nombre: fd.nombre, email: fd.email, password: fd.cedula, rol: fd.rol, marcas: fd.rol === 'cliente' ? [] : [...marcasNuevo] };
    try {
      await api.enviar('POST', '/usuarios', datos);
      form.reset(); setRolNuevo('cliente'); setMarcasNuevo(new Set());
      setMsg({ ok: true, texto: 'Usuario creado. Su clave es su cédula.' });
      cargar();
    } catch (x) { setMsg({ ok: false, texto: (x as Error).message }); }
  }

  async function guardarMarcas(id: string) {
    try {
      await api.enviar('PATCH', `/usuarios/${id}`, { marcas: [...marcasEdicion] });
      setEditando(null);
      setMsg({ ok: true, texto: 'Marcas actualizadas.' });
      cargar();
    } catch (x) { setMsg({ ok: false, texto: (x as Error).message }); }
  }

  async function verRegistros(asesor: Fila) {
    setAsesorSeleccionado({ id: asesor.id, nombre: asesor.nombre });
    try {
      const motos = await api.get<MotoResumen[]>(`/motos?operario_id=${asesor.id}`);
      setRegistrosAsesor(motos);
    } catch (x) {
      setMsg({ ok: false, texto: (x as Error).message });
    }
  }

  return (
    <>
      <h1>Usuarios</h1>
      <div className="busqueda-usuarios">
        <input
          type="text"
          placeholder="Buscar asesor por nombre..."
          value={busqueda}
          onChange={(e) => setBusqueda(e.target.value)}
          className="input-busqueda"
        />
      </div>
      {asesorSeleccionado && (
        <div className="modal-registros">
          <div className="modal-contenido">
            <h2>Registros de {asesorSeleccionado.nombre}</h2>
            <button className="boton" onClick={() => setAsesorSeleccionado(null)}>Cerrar</button>
            {registrosAsesor.length === 0 ? (
              <p className="vacio">Este asesor no tiene motos registradas.</p>
            ) : (
              <ul className="lista">
                {registrosAsesor.map((m) => (
                  <li key={m.id}>
                    <div>
                      <strong>{[m.marca, m.modelo].filter(Boolean).join(' ') || m.vin}</strong>
                      <span>{m.vin} · {new Date(m.creado_en).toLocaleDateString('es-CO', { dateStyle: 'short' })}</span>
                    </div>
                    <Estado e={m.estado} />
                  </li>
                ))}
              </ul>
            )}
          </div>
        </div>
      )}
      {maestro && (
      <form className="formulario" onSubmit={crear}>
        <fieldset><legend>Crear cuenta</legend>
          <label>Nombre completo<input name="nombre" required minLength={3} /></label>
          <label>Correo<input name="email" type="email" required /></label>
          <label>Cédula (será su clave)<input name="cedula" required minLength={6} inputMode="numeric" autoComplete="off" /></label>
          <label>Rol<select name="rol" value={rolNuevo} onChange={(e) => setRolNuevo(e.target.value)}><option value="cliente">Cliente</option><option value="operario">Asesor</option><option value="admin">Jefe comercial</option></select></label>
          {rolNuevo !== 'cliente' && (
            <div className="campo-marcas">
              <span>{rolNuevo === 'operario' ? 'Marcas que puede registrar (si no elige ninguna, podrá registrar todas)' : 'Marcas de su jefatura (si no elige ninguna, verá todo)'}</span>
              <Chips elegidas={marcasNuevo} alternar={alternarEn(setMarcasNuevo)} />
            </div>
          )}
        </fieldset>
        {msg && <p className={msg.ok ? 'aviso' : 'error'} role="status">{msg.texto}</p>}
        <button className="boton principal">Crear usuario</button>
      </form>
      )}
      <ul className="lista usuarios">
        {filas
          .filter((f) => maestro || f.rol !== 'cliente')
          .filter((f) => !busqueda || f.nombre.toLowerCase().includes(busqueda.toLowerCase()))
          .map((f) => (
          <li key={f.id}><div><strong>{f.nombre}</strong><span><strong>Usuario:</strong> {nombreRol(f)}{f.activo ? '' : ' · inactivo'}{conMarcas(f) && <><br /><strong>Marcas:</strong> {marcasTexto(f)}</>}</span></div>
            <div className="acciones-fila">
              {f.rol === 'operario' && (
                <button className="boton boton-chico" onClick={() => verRegistros(f)}>Ver registros</button>
              )}
              {maestro && (
                <>
                  {(f.rol === 'operario' || (f.rol === 'admin' && !!f.marcas?.length)) && (
                    <button className="boton" onClick={() => { setEditando(editando === f.id ? null : f.id); setMarcasEdicion(new Set(f.marcas ?? [])); }}>
                      {editando === f.id ? 'Cerrar' : 'Editar marcas'}
                    </button>
                  )}
                  {f.id !== usuario.id && <button className="boton" onClick={() => api.enviar('PATCH', `/usuarios/${f.id}`, { activo: !f.activo }).then(cargar)}>{f.activo ? 'Desactivar' : 'Activar'}</button>}
                </>
              )}
            </div>
            {editando === f.id && (
              <div className="editor-marcas">
                <Chips elegidas={marcasEdicion} alternar={alternarEn(setMarcasEdicion)} />
                <button className="boton principal" onClick={() => guardarMarcas(f.id)}>Guardar marcas</button>
              </div>
            )}
          </li>
        ))}
      </ul>
    </>
  );
}
