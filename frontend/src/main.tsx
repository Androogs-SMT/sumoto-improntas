import { StrictMode, useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter, Navigate, NavLink, Route, Routes } from 'react-router-dom';
import { registerSW } from 'virtual:pwa-register';
import '@fontsource/roboto/400.css';
import '@fontsource/roboto/500.css';
import '@fontsource/roboto/700.css';
import '@fontsource/roboto/900.css';
import '@fontsource/roboto-condensed/500.css';
import './styles/app.css';
import { sesion } from './lib/api';
import { pendientes, sincronizar } from './lib/cola';
import { Ingreso } from './pages/Ingreso';
import { Motos } from './pages/Motos';
import { NuevaMoto } from './pages/NuevaMoto';
import { Detalle } from './pages/Detalle';
import { Usuarios } from './pages/Usuarios';
import { Cotejar } from './pages/Cotejar';
import { Cuenta } from './pages/Cuenta';

registerSW({ immediate: true });

function App() {
  const s = sesion.leer();
  const [enCola, setEnCola] = useState(0);
  const [enLinea, setEnLinea] = useState(navigator.onLine);
  useEffect(() => {
    if (!s) return;
    const contar = () => pendientes().then((p) => setEnCola(p.length)).catch(() => {});
    const red = () => { setEnLinea(navigator.onLine); sincronizar(); };
    addEventListener('cola', contar); addEventListener('online', red); addEventListener('offline', red);
    const t = setInterval(sincronizar, 30_000);
    contar(); sincronizar();
    return () => { removeEventListener('cola', contar); removeEventListener('online', red); removeEventListener('offline', red); clearInterval(t); };
  }, []);
  if (!s) return <Ingreso />;
  const interno = s.usuario.rol !== 'cliente';
  return (
    <BrowserRouter>
      <header className="barra">
        <img src="/brand/logo-blanco.png" alt="SUMOTO S.A." />
        <nav>
          <NavLink to="/" end>Motos</NavLink>
          {interno && <NavLink to="/usuarios">{s.usuario.rol === 'admin' && !s.usuario.marcas?.length ? 'Usuarios' : 'Clientes'}</NavLink>}
          <NavLink to="/cuenta">Mi cuenta</NavLink>
          <button onClick={async () => { if ((await pendientes().catch(() => [])).length && !confirm('Hay capturas sin enviar. Quedarán en este teléfono hasta que usted vuelva a ingresar. ¿Salir?')) return; sesion.cerrar(); }}>Salir</button>
        </nav>
      </header>
      {(!enLinea || enCola > 0) && <p className="banda" role="status">{!enLinea ? 'Sin señal. ' : ''}{enCola > 0 ? `${enCola} captura(s) sin enviar.` : 'Las capturas se guardarán en el teléfono.'}</p>}
      <main className="contenido">
        <Routes>
          <Route path="/" element={<Motos />} />
          {interno && <Route path="/motos/nueva" element={<NuevaMoto />} />}
          <Route path="/motos/:id" element={<Detalle />} />
          {interno && <Route path="/usuarios" element={<Usuarios />} />}
          {interno && <Route path="/cotejar" element={<Cotejar />} />}
          <Route path="/cuenta" element={<Cuenta />} />
          <Route path="*" element={<Navigate to="/" />} />
        </Routes>
      </main>
    </BrowserRouter>
  );
}

createRoot(document.getElementById('root')!).render(<StrictMode><App /></StrictMode>);
