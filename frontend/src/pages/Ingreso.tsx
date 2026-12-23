import { useState } from 'react';
import { api, sesion, type Usuario } from '../lib/api';

export function Ingreso() {
  const [error, setError] = useState('');
  const [enviando, setEnviando] = useState(false);
  async function entrar(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault(); setError(''); setEnviando(true);
    try {
      sesion.guardar(await api.enviar<{ token: string; usuario: Usuario }>('POST', '/auth/login', Object.fromEntries(new FormData(e.currentTarget))));
      location.assign('/');
    } catch (x) { setError((x as Error).message); setEnviando(false); }
  }
  return (
    <main className="ingreso">
      <section className="ingreso-marca">
        <img src="/brand/logo-blanco.png" alt="SUMOTO S.A." />
        <h1>Improntas digitales</h1>
        <p>Chasis y motor de cada moto, leídos con la cámara, con quién los tomó y cuándo.</p>
      </section>
      <form onSubmit={entrar}>
        <h2>Ingresar</h2>
        <label>Correo o usuario<input name="email" type="text" required autoComplete="username" placeholder="usuario.ejemplo o su correo" /></label>
        <label>Contraseña<input name="password" type="password" required autoComplete="current-password" /></label>
        {error && <p className="error" role="alert">{error}</p>}
        <button className="boton principal" disabled={enviando}>{enviando ? 'Ingresando…' : 'Ingresar'}</button>
        <p className="nota">¿No tiene cuenta? Pídala al administrador o al asesor que le atiende.</p>
      </form>
    </main>
  );
}
