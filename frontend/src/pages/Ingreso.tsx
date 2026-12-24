import { useState } from 'react';
import { api, sesion, type Usuario } from '../lib/api';

export function Ingreso() {
  const [error, setError] = useState('');
  const [enviando, setEnviando] = useState(false);
  const [ver, setVer] = useState(false);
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
        <label>Contraseña
          <span className="campo-clave">
            <input name="password" type={ver ? 'text' : 'password'} required autoComplete="current-password" />
            <button type="button" className="ojo" onClick={() => setVer((v) => !v)} aria-label={ver ? 'Ocultar contraseña' : 'Ver contraseña'} aria-pressed={ver}>
              {ver ? (
                <svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true"><path fill="currentColor" d="M12 7a5 5 0 0 1 5 5c0 .65-.13 1.26-.36 1.83l2.92 2.92A11.8 11.8 0 0 0 23 12c-1.73-4.39-6-7.5-11-7.5-1.4 0-2.74.25-3.98.7l2.16 2.16C10.74 7.13 11.35 7 12 7zM2.71 3.16 1.29 4.58l2.3 2.3A11.6 11.6 0 0 0 1 12c1.73 4.39 6 7.5 11 7.5 1.55 0 3.03-.3 4.38-.84l2.9 2.9 1.42-1.42L2.71 3.16zM12 17a5 5 0 0 1-5-5c0-.77.18-1.5.49-2.14l1.57 1.57A3 3 0 0 0 12 15a2.98 2.98 0 0 0 2.14-.9l1.55 1.55c-.64.31-1.37.49-2.14.49l.45.45z"/></svg>
              ) : (
                <svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true"><path fill="currentColor" d="M12 4.5C7 4.5 2.73 7.61 1 12c1.73 4.39 6 7.5 11 7.5s9.27-3.11 11-7.5c-1.73-4.39-6-7.5-11-7.5zM12 17a5 5 0 1 1 0-10 5 5 0 0 1 0 10zm0-8a3 3 0 1 0 0 6 3 3 0 0 0 0-6z"/></svg>
              )}
            </button>
          </span>
        </label>
        {error && <p className="error" role="alert">{error}</p>}
        <button className="boton principal" disabled={enviando}>{enviando ? 'Ingresando…' : 'Ingresar'}</button>
        <p className="nota">¿No tiene cuenta? Pídala al administrador o al asesor que le atiende.</p>
      </form>
    </main>
  );
}
