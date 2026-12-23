import { useEffect, useState, type Dispatch, type SetStateAction } from 'react';
import { api, sesion } from '../lib/api';

interface Fila { id: string; nombre: string; email: string; rol: string; activo: boolean; marcas: string[] }

// Las marcas que el concesionario trabaja: de aquí salen las que se asignan a cada asesor.
const CATALOGO = ['Suzuki', 'Hero', 'Bajaj', 'AKT', 'Honda', 'Auteco', 'TVS', 'Zontes', 'Ceronte', 'Victory', 'Kymco', 'Fratelli'];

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
  const cargar = () => api.get<Fila[]>('/usuarios').then(setFilas).catch((e) => setMsg({ ok: false, texto: e.message }));
  useEffect(() => { cargar(); }, []);

  async function crear(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = e.currentTarget;
    const datos = { ...Object.fromEntries(new FormData(form)), marcas: rolNuevo === 'operario' ? [...marcasNuevo] : [] };
    try {
      await api.enviar('POST', '/usuarios', datos);
      form.reset(); setRolNuevo('cliente'); setMarcasNuevo(new Set());
      setMsg({ ok: true, texto: 'Usuario creado. Entregue la contraseña temporal por un canal seguro.' });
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

  return (
    <>
      <h1>{usuario.rol === 'admin' ? 'Usuarios' : 'Clientes'}</h1>
      {(maestro || usuario.rol === 'operario') && (
      <form className="formulario" onSubmit={crear}>
        <fieldset><legend>Crear cuenta</legend>
          <label>Nombre completo<input name="nombre" required minLength={3} /></label>
          <label>Correo<input name="email" type="email" required /></label>
          <label>Contraseña temporal (10 o más caracteres)<input name="password" type="password" required minLength={10} autoComplete="new-password" /></label>
          <label>Rol<select name="rol" value={rolNuevo} onChange={(e) => setRolNuevo(e.target.value)}><option value="cliente">Cliente</option>{maestro && <><option value="operario">Operario</option><option value="admin">Administrador</option></>}</select></label>
          {rolNuevo === 'operario' && (
            <div className="campo-marcas">
              <span>Marcas que puede registrar (si no elige ninguna, podrá registrar todas)</span>
              <Chips elegidas={marcasNuevo} alternar={alternarEn(setMarcasNuevo)} />
            </div>
          )}
        </fieldset>
        {msg && <p className={msg.ok ? 'aviso' : 'error'} role="status">{msg.texto}</p>}
        <button className="boton principal">Crear usuario</button>
      </form>
      )}
      <ul className="lista usuarios">
        {filas.filter((f) => maestro || usuario.rol !== 'admin' || f.rol !== 'cliente').map((f) => (
          <li key={f.id}><div><strong>{f.nombre}</strong><span>{f.email}, {f.rol}{f.activo ? '' : ', inactivo'}{f.rol === 'operario' ? ` — marcas: ${f.marcas?.length ? f.marcas.join(', ') : 'todas'}` : ''}</span></div>
            {maestro && (
              <div className="acciones-fila">
                {f.rol === 'operario' && (
                  <button className="boton" onClick={() => { setEditando(editando === f.id ? null : f.id); setMarcasEdicion(new Set(f.marcas ?? [])); }}>
                    {editando === f.id ? 'Cerrar' : 'Editar marcas'}
                  </button>
                )}
                {f.id !== usuario.id && <button className="boton" onClick={() => api.enviar('PATCH', `/usuarios/${f.id}`, { activo: !f.activo }).then(cargar)}>{f.activo ? 'Desactivar' : 'Activar'}</button>}
              </div>
            )}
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
