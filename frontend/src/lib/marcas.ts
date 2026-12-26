// Auteco es una sola marca con cinco submarcas comerciales: TVS, Zontes, Ceronte, Victory y Kymco.
// El centro Auteco es UN solo inventario: las listas, los chips y los cruces las agrupan como Auteco.
// Al registrar sí se anota la submarca, porque el catálogo de modelos depende de ella.
export const SUBMARCAS: Record<string, string[]> = {
  Auteco: ['TVS', 'Zontes', 'Ceronte', 'Victory', 'Kymco'],
};

const PADRE: Record<string, string> = {};
for (const [madre, subs] of Object.entries(SUBMARCAS)) {
  for (const s of subs) PADRE[s.toLowerCase()] = madre;
}

/** Marca de agrupación de una moto: la submarca se cuenta como su marca madre (TVS → Auteco). */
export const marcaGrupo = (marca: string) => PADRE[marca.trim().toLowerCase()] ?? marca.trim();

/** Marcas elegibles en el registro: quien tiene asignada la madre puede anotar cualquiera
 *  de sus submarcas (van después de la madre, sin duplicados). */
export function expandirMarcas(marcas: string[]): string[] {
  const salida: string[] = [];
  for (const m of marcas) {
    if (!salida.includes(m)) salida.push(m);
    for (const sub of SUBMARCAS[m] ?? []) if (!salida.includes(sub)) salida.push(sub);
  }
  return salida;
}
