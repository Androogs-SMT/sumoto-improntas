import { sesion } from '../lib/api';

// Las contraseñas las define la administración: aquí no se cambian.
export function Cuenta() {
  const { usuario } = sesion.leer()!;
  return (
    <>
      <h1>Mi cuenta</h1>
      <section className="cuenta">
        <strong className="cuenta-nombre">{usuario.nombre}</strong>
        <span className="badge-activo"><span className="punto" aria-hidden />Activo</span>
      </section>
    </>
  );
}
