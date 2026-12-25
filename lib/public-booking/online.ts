/**
 * La demo guiada de IAEVA se reserva con el mismo sistema que las clínicas, pero no es una
 * cita presencial: es una videollamada y quien reserva suele estar en otro país. Por eso se
 * enseña en su hora, y los mensajes dicen siempre de qué zona es la hora.
 *
 * Sin dependencias de servidor: lo usa también el navegador.
 */
export const IAEVA_DEMO_SLUG = 'demo-iaeva';

export const isGuidedDemo = (slug: string | null | undefined): boolean => slug === IAEVA_DEMO_SLUG;

/**
 * Cada cuántos minutos se ofrece una hora de inicio. Las clínicas, cada 15; la demo, en
 * punto: dura una hora y con tramos de 15 una sola reserva a las 13:15 gastaba dos.
 */
export const slotStepMinutes = (slug: string | null | undefined): number => (isGuidedDemo(slug) ? 60 : 15);

/** Zona IANA válida, o `null`. Llega del navegador, así que se comprueba. */
export function safeTimeZone(tz: unknown): string | null {
  if (typeof tz !== 'string' || !/^[A-Za-z_]+(?:\/[A-Za-z0-9_+-]+){0,2}$/.test(tz) || tz.length > 60) return null;
  try {
    new Intl.DateTimeFormat('es', { timeZone: tz });
    return tz;
  } catch {
    return null;
  }
}

/** «America/Argentina/Buenos_Aires» → «Buenos Aires». Los nombres con tilde, a mano. */
const CITY: Record<string, string> = {
  Mexico_City: 'Ciudad de México', Bogota: 'Bogotá', Panama: 'Panamá', Asuncion: 'Asunción',
  Cancun: 'Cancún', Merida: 'Mérida', Cordoba: 'Córdoba', Paris: 'París', New_York: 'Nueva York',
};
export function zoneCity(tz: string): string {
  const last = tz.split('/').at(-1)!;
  return CITY[last] ?? last.replace(/_/g, ' ');
}

/** «13:00 (hora de Madrid)»: una hora sin zona no sirve si la persona está en otro país. */
export const withZone = (time: string, tz: string): string => `${time} (hora de ${zoneCity(tz)})`;
