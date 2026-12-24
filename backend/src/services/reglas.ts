// Reglas de negocio puras: sin base de datos, fáciles de probar y de ajustar.
export const TIPOS = ['CHASIS', 'MOTOR'] as const;
export type Tipo = (typeof TIPOS)[number];
// Para validar la moto solo se exige el chasis; el motor es evidencia opcional que el asesor decide tomar o no.
export const OBLIGATORIOS: Tipo[] = ['CHASIS'];
export type Estado = 'RECIBIDA' | 'PENDIENTE' | 'VALIDADAS';

/** Quita espacios, guiones y marcas; NO corrige O/0, I/1 ni B/8: esas diferencias deben verse. */
export const normalizar = (s: string) => s.toUpperCase().replace(/[^A-Z0-9]/g, '');

export interface Vigente { tipo: Tipo; calidad: 'APROBADA' | 'RECHAZADA'; discrepancia: boolean }

/** Estado automático según la impronta de chasis vigente: RECIBIDA espera la verificación del
 *  jefe en el cotejo; PENDIENTE tiene la foto pero fue rechazada y hay que retomar.
 *  VALIDADAS nunca sale de aquí: la marca el jefe al verificar la moto físicamente. */
export function estadoSegunImprontas(v: Vigente[]): 'RECIBIDA' | 'PENDIENTE' {
  const chasis = v.find((i) => i.tipo === 'CHASIS');
  if (!chasis) return 'RECIBIDA';
  return chasis.calidad === 'APROBADA' && !chasis.discrepancia ? 'RECIBIDA' : 'PENDIENTE';
}

