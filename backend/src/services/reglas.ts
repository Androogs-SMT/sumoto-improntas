// Reglas de negocio puras: sin base de datos, fáciles de probar y de ajustar.
export const TIPOS = ['CHASIS', 'MOTOR'] as const;
export type Tipo = (typeof TIPOS)[number];
// Para validar la moto solo se exige el chasis; el motor es evidencia opcional que el asesor decide tomar o no.
export const OBLIGATORIOS: Tipo[] = ['CHASIS'];
export type Estado = 'RECIBIDA' | 'IMPRONTAS_TOMADAS' | 'VALIDADAS' | 'ENVIADAS_TRANSITO' | 'MATRICULADA';

/** Quita espacios, guiones y marcas; NO corrige O/0, I/1 ni B/8: esas diferencias deben verse. */
export const normalizar = (s: string) => s.toUpperCase().replace(/[^A-Z0-9]/g, '');

export interface Vigente { tipo: Tipo; calidad: 'APROBADA' | 'RECHAZADA'; discrepancia: boolean }

/** Estado que corresponde según las improntas vigentes (solo aplica antes de enviar a tránsito). */
export function estadoSegunImprontas(v: Vigente[]): 'RECIBIDA' | 'IMPRONTAS_TOMADAS' | 'VALIDADAS' {
  const porTipo = OBLIGATORIOS.map((t) => v.find((i) => i.tipo === t));
  if (porTipo.some((i) => !i)) return 'RECIBIDA';
  return porTipo.every((i) => i!.calidad === 'APROBADA' && !i!.discrepancia) ? 'VALIDADAS' : 'IMPRONTAS_TOMADAS';
}

export const bloqueada = (e: Estado) => e === 'ENVIADAS_TRANSITO' || e === 'MATRICULADA';
