import { useState } from 'react';
import { MODELOS } from '../lib/modelos';

/** El modelo se elige del menú según la marca; si no está, "Otro…" permite escribirlo a mano.
 *  Las marcas sin catálogo quedan con digitación libre. Se remonta cuando cambia la marca (key). */
export function SelectorModelo({ marca, inicial = '' }: { marca: string; inicial?: string }) {
  const modelos = MODELOS[marca] ?? [];
  const enLista = modelos.includes(inicial);
  const [otro, setOtro] = useState(modelos.length > 0 && !!inicial && !enLista);
  if (!modelos.length) {
    return <label>Modelo (opcional)<input name="modelo" autoComplete="off" defaultValue={inicial} /></label>;
  }
  if (otro) {
    return (
      <label>Modelo (escrito a mano)
        <input name="modelo" autoComplete="off" defaultValue={inicial} placeholder="Escriba el modelo" />
        <button type="button" className="enlace" onClick={() => setOtro(false)}>Elegirlo de la lista</button>
      </label>
    );
  }
  return (
    <label>Modelo (opcional)
      <select name="modelo" defaultValue={enLista ? inicial : ''} onChange={(e) => { if (e.target.value === '__otro') setOtro(true); }}>
        <option value="">Sin especificar</option>
        {modelos.map((m) => <option key={m} value={m}>{m}</option>)}
        <option value="__otro">Otro modelo…</option>
      </select>
    </label>
  );
}
