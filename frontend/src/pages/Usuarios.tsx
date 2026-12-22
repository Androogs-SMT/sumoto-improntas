import { useEffect, useState } from 'react';
import { api, sesion } from '../lib/api';

interface Fila { id: string; nombre: string; email: string; rol: string; activo: boolean }

export function Usuarios() {
  const { usuario } = sesion.leer()!;
  const [filas, setFilas] = useState<Fila[]>([]);
  const [msg, setMsg] = useState<{ ok: boolean; texto: string }>();
  const cargar = () => api.get<Fila[]>('/usuarios').then(setFilas).catch((e) => setMsg({ ok: false, texto: e.message }));
  useEffect(() => { cargar(); }, []);

  async function crear(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = e.currentTarget;
    try { await api.enviar('POST', '/usuarios', Object.fromEntries(new FormData(form))); form.reset(); setMsg({ ok: true, texto: 'Usuario creado. Entregue la contraseña temporal por un canal seguro.' }); cargar(); }
    catch (x) { setMsg({ ok: false, texto: (x as Error).message }); }
  }
  return (
    <>
      <h1>{usuario.rol === 'admin' ? 'Usuarios' : 'Clientes'}</h1>
      <form className="formulario" onSubmit={crear}>
        <fieldset><legend>Crear cuenta</legend>
          <label>Nombre completo<input name="nombre" required minLength={3} /></label>
          <label>Correo<input name="email" type="email" required /></label>
          <label>Contraseña temporal (10 o más caracteres)<input name="password" type="password" required minLength={10} autoComplete="new-password" /></label>
          <label>Rol<select name="rol" defaultValue="cliente"><option value="cliente">Cliente</option>{usuario.rol === 'admin' && <><option value="operario">Operario</option><option value="admin">Administrador</option></>}</select></label>
        </fieldset>
        {msg && <p className={msg.ok ? 'aviso' : 'error'} role="status">{msg.texto}</p>}
        <button className="boton principal">Crear usuario</button>
      </form>
      <ul className="lista usuarios">
        {filas.map((f) => (
          <li key={f.id}><div><strong>{f.nombre}</strong><span>{f.email}, {f.rol}{f.activo ? '' : ', inactivo'}</span></div>
            {usuario.rol === 'admin' && f.id !== usuario.id && <button className="boton" onClick={() => api.enviar('PATCH', `/usuarios/${f.id}`, { activo: !f.activo }).then(cargar)}>{f.activo ? 'Desactivar' : 'Activar'}</button>}
          </li>
        ))}
      </ul>
    </>
  );
}
