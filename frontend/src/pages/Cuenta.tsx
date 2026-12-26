import { sesion } from '../lib/api';

// Las contraseñas las define la administración: aquí no se cambian.
export function Cuenta() {
  const { usuario } = sesion.leer()!;
  // El usuario con el que entra: sin el dominio corporativo; un correo ajeno se muestra completo.
  const sufijo = '@sumoto.com.co';
  const usuarioLogin = usuario.email.endsWith(sufijo) ? usuario.email.slice(0, -sufijo.length) : usuario.email;
  return (
    <>
      <h1>Mi cuenta</h1>
      <section className="cuenta">
        <svg className="cuenta-icono" viewBox="0 0 24 24" width="56" height="56" aria-hidden="true">
          <circle cx="12" cy="8" r="4" fill="currentColor" opacity=".9" />
          <path fill="currentColor" d="M12 14c-4.4 0-8 2.2-8 5v1h16v-1c0-2.8-3.6-5-8-5z" />
        </svg>
        <strong className="cuenta-nombre">{usuario.nombre}</strong>
        <span className="cuenta-usuario"><strong>Usuario:</strong> {usuarioLogin}</span>
        <span className="badge-activo"><span className="punto" aria-hidden />Activo</span>
      </section>
    </>
  );
}
