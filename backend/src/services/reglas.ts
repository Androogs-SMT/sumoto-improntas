// Reglas de negocio puras: sin base de datos, fáciles de probar y de ajustar.
export const TIPOS = ['CHASIS', 'MOTOR'] as const;
export type Tipo = (typeof TIPOS)[number];
// Para validar la moto solo se exige el chasis; el motor es evidencia opcional que el asesor decide tomar o no.
export const OBLIGATORIOS: Tipo[] = ['CHASIS'];
export type Estado = 'RECIBIDA' | 'PENDIENTE' | 'VALIDADAS' | 'VENDIDA';

/** Quita espacios, guiones y marcas; NO corrige O/0, I/1 ni B/8: esas diferencias deben verse. */
export const normalizar = (s: string) => s.toUpperCase().replace(/[^A-Z0-9]/g, '');

export interface Vigente { tipo: Tipo; calidad: 'APROBADA' | 'RECHAZADA'; discrepancia: boolean }

/** Estado automático según las improntas vigentes: RECIBIDA espera la verificación del jefe en
 *  el cotejo; PENDIENTE tiene evidencia pero toda salió rechazada o con discrepancia y hay que retomar.
 *  Basta UNA evidencia buena de chasis o de motor: hay carenadas cuyo chasis no se puede fotografiar
 *  y el motor es su única prueba, y un chasis malo no hunde a una moto con el motor bien tomado.
 *  VALIDADAS y VENDIDA nunca salen de aquí: las marca el jefe en el cotejo y son estados finales. */
export function estadoSegunImprontas(v: Vigente[]): 'RECIBIDA' | 'PENDIENTE' {
  const buena = (tipo: Tipo) => {
    const i = v.find((x) => x.tipo === tipo);
    return !!i && i.calidad === 'APROBADA' && !i.discrepancia;
  };
  if (buena('CHASIS') || buena('MOTOR')) return 'RECIBIDA';
  if (!v.length) return 'RECIBIDA';
  return 'PENDIENTE';
}


// Auteco es una sola marca con cinco submarcas comerciales: TVS, Zontes, Ceronte, Victory y Kymco.
// Organizacionalmente el centro Auteco es UN solo inventario y una sola jefatura; la submarca solo
// importa al registrar, porque el catálogo de modelos depende de ella (un Apache es TVS, por ejemplo).
// Quien tiene asignada la marca madre puede con todas sus submarcas; quien tuviera solo una submarca
// (asignación vieja) no gana la madre: la expansión es en un solo sentido.
const SUBMARCAS: Record<string, string[]> = {
  auteco: ['tvs', 'zontes', 'ceronte', 'victory', 'kymco'],
};

/** Marcas efectivas de un usuario para permisos y alcance, en minúsculas y sin duplicados:
 *  sus marcas asignadas más las submarcas de cualquier marca madre que tenga. */
export function marcasEfectivas(marcas: string[]): string[] {
  const salida = new Set<string>();
  for (const m of marcas) {
    const k = m.trim().toLowerCase();
    if (!k) continue;
    salida.add(k);
    for (const sub of SUBMARCAS[k] ?? []) salida.add(sub);
  }
  return [...salida];
}
