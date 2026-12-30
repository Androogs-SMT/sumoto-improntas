import { useState } from 'react';
import { MODELOS } from '../lib/modelos';

/** El modelo se elige del menú según la marca y es obligatorio; si no está, "Otro…" permite escribirlo.
 *  Las marcas sin catálogo quedan con digitación libre obligatoria. Se remonta cuando cambia la marca (key). */
export function SelectorModelo({ marca, inicial = '' }: { marca: string; inicial?: string }) {
  // En orden alfabético: buscar el modelo en el menú no debería ser un juego de memoria.
  const modelos = [...(MODELOS[marca] ?? [])].sort((a, b) => a.localeCompare(b, 'es', { sensitivity: 'base' }));
  const enLista = modelos.includes(inicial);
  const [otro, setOtro] = useState(modelos.length > 0 && !!inicial && !enLista);
  if (!modelos.length) {
    return <label>Modelo (obligatorio)<input name="modelo" required autoComplete="off" defaultValue={inicial} /></label>;
  }
  if (otro) {
    return (
      <label>Modelo (escrito a mano)
        <input name="modelo" required autoComplete="off" defaultValue={inicial} placeholder="Escriba el modelo" />
        <button type="button" className="enlace" onClick={() => setOtro(false)}>Elegirlo de la lista</button>
      </label>
    );
  }
  return (
    <label>Modelo (obligatorio)
      <select name="modelo" required defaultValue={enLista ? inicial : ''} onChange={(e) => { if (e.target.value === '__otro') setOtro(true); }}>
        <option value="" disabled>Seleccione el modelo…</option>
        {modelos.map((m) => <option key={m} value={m}>{m}</option>)}
        <option value="__otro">Otro modelo…</option>
      </select>
    </label>
  );
}
