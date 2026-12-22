import { useState } from 'react';
import { api } from '../lib/api';

export function Cuenta() {
  const [msg, setMsg] = useState<{ ok: boolean; texto: string }>();
  async function cambiar(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = e.currentTarget;
    try { await api.enviar('PUT', '/auth/password', Object.fromEntries(new FormData(form))); form.reset(); setMsg({ ok: true, texto: 'Contraseña cambiada.' }); }
    catch (x) { setMsg({ ok: false, texto: (x as Error).message }); }
  }
  return (
    <>
      <h1>Mi cuenta</h1>
      <form className="formulario" onSubmit={cambiar}>
        <fieldset><legend>Cambiar contraseña</legend>
          <label>Contraseña actual<input name="actual" type="password" required autoComplete="current-password" /></label>
          <label>Contraseña nueva (10 o más caracteres)<input name="nueva" type="password" required minLength={10} autoComplete="new-password" /></label>
        </fieldset>
        {msg && <p className={msg.ok ? 'aviso' : 'error'} role="status">{msg.texto}</p>}
        <button className="boton principal">Cambiar contraseña</button>
      </form>
    </>
  );
}
