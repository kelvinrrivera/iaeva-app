/**
 * Health & aesthetics slang dictionaries by country (ISO 3166-1 alpha-2).
 * Pre-loaded for new shops so the chatbot understands local vocabulary.
 * Each shop can customize their own dictionary from Settings.
 */

const JERGA_DO = `- "Sacar cita" = Agendar una cita
- "Un chequeo" = Revisión general / consulta de evaluación
- "Me duele una muela" = Dolor dental — ofrecer el primer horario disponible
- "Pasar consulta" = Ser atendido por el doctor o la doctora
- "El seguro / la ARS" = Seguro médico — preguntar por cobertura si aplica
- "Cambiar la cita" = Reagendar
- "De una vez" = Lo antes posible / primer horario disponible
- "Aótame" = Hazme / ponme (ej: "aótame una cita")
- "Montame en la lista" = Ponme en cola / agéndame
- "Guárdame el puesto" = Reserva mi turno
- "Un espacio / un hueco" = Disponibilidad de horario
- "Caerle" = Visitar sin cita
- "El final" = Algo excelente`;

const JERGA_CO = `- "Sacar cita" = Agendar una cita
- "¿Hay turno?" = ¿Puedo agendar?
- "Un control" = Cita de seguimiento
- "¿A cómo está la consulta?" = ¿Cuánto cuesta la consulta?
- "La EPS" = Aseguradora de salud — preguntar por cobertura si aplica
- "Autorización" = Aprobación del seguro para un procedimiento
- "De una" = De una vez / confirmar
- "Parcero / parce" = Trato informal (amigo)
- "Bacano" = Excelente, genial
- "Más tardecito" = En horas de la tarde`;

const JERGA_PR = `- "¿Pa cuándo tienen?" = ¿Cuándo hay disponibilidad?
- "Cita / turno" = Agendar
- "El plan médico" = Seguro de salud — preguntar por cobertura si aplica
- "Referido" = Referencia a un especialista
- "Chequeo" = Revisión general
- "Chavos" = Dinero (ej: "¿cuántos chavos es?")
- "Brutal" = Excelente
- "Papi / mami" = Trato informal`;

const JERGA_DEFAULT = `- "¿Hay turno?" = ¿Puedo agendar una cita?
- "Chequeo" = Revisión / consulta de evaluación
- "Cambiar la cita" = Reagendar
- "¿A cuánto está la consulta?" = Precio de la consulta
- "Seguro médico" = Cobertura de salud — preguntar si aplica
- "Un hueco / un espacio" = Disponibilidad de horario`;

/** Map of country code → default jerga */
const JERGA_BY_COUNTRY: Record<string, string> = {
  DO: JERGA_DO,
  CO: JERGA_CO,
  PR: JERGA_PR,
};

/**
 * Get the default jerga for a given country code.
 * Falls back to a generic Spanish health-sector dictionary.
 */
export function getDefaultJerga(countryCode?: string | null): string {
  if (countryCode && JERGA_BY_COUNTRY[countryCode.toUpperCase()]) {
    return JERGA_BY_COUNTRY[countryCode.toUpperCase()];
  }
  return JERGA_DEFAULT;
}

/** Backwards-compatible export — defaults to Dominican Republic */
export const DEFAULT_JERGA = JERGA_DO;
