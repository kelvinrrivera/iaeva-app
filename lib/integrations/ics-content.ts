/**
 * Contenido de los eventos del feed ICS (T18).
 *
 * El plan lo exige: «ICS … **sin datos clínicos** … Verificar que un calendario público no
 * expone nombres/tratamientos por defecto».
 *
 * Antes, cada evento llevaba el nombre del paciente y el servicio:
 *
 *     SUMMARY: "Limpieza dental - María González"
 *     DESCRIPTION: "Servicio: Limpieza dental\nCliente: María González\n…"
 *
 * Por qué es más delicado que un listado en pantalla: una URL ICS se pega en Google
 * Calendar, Apple Calendar u Outlook, y desde ese momento **el contenido queda replicado
 * en la cuenta personal de quien la añadió**, se sincroniza a su teléfono y aparece en
 * notificaciones de pantalla bloqueada. El enlace se reenvía con facilidad y el token no
 * caduca. Que el servicio sea «Limpieza dental» o «Sesión de fisioterapia» ya dice algo
 * sobre la salud de esa persona, aunque no haya diagnóstico.
 *
 * Criterio: **mínimo dato por defecto**. El calendario debe seguir siendo útil —el
 * profesional necesita ver que el hueco está ocupado— pero sin identificar al paciente ni
 * su tratamiento. El modo detallado existe, y exige una decisión explícita de la clínica.
 */

export type IcsDetailLevel = 'minimal' | 'full';

export interface IcsAppointmentInput {
  clientName?: string | null;
  serviceName?: string | null;
  professionalName?: string | null;
  locationName?: string | null;
}

export interface IcsEventFields {
  summary: string;
  description: string;
}

/**
 * Escapa un texto según RFC 5545.
 *
 * Sin esto, un nombre con coma rompe el parseo del calendario y puede desplazar campos,
 * mezclando el contenido de dos eventos.
 */
export function escapeIcsText(value: string): string {
  return value
    .replace(/\\/g, '\\\\')
    .replace(/;/g, '\\;')
    .replace(/,/g, '\\,')
    .replace(/\r?\n/g, '\\n');
}

/** Descarta valores vacíos para que no aparezca "undefined" en el calendario. */
function clean(value: string | null | undefined): string | null {
  const trimmed = value?.trim();
  return trimmed ? trimmed : null;
}

/**
 * Construye los campos visibles de un evento ICS.
 *
 * `detail: 'minimal'` (por defecto) no identifica al paciente ni el tratamiento. El
 * profesional sí aparece: es personal de la clínica, no un paciente, y sin él el
 * calendario compartido pierde su utilidad cuando hay varias agendas.
 */
export function buildIcsEventFields(
  appointment: IcsAppointmentInput,
  options: { detail?: IcsDetailLevel } = {},
): IcsEventFields {
  const detail = options.detail ?? 'minimal';

  const professional = clean(appointment.professionalName);
  const location = clean(appointment.locationName);

  if (detail === 'full') {
    const client = clean(appointment.clientName);
    const service = clean(appointment.serviceName);

    const summaryParts = [service, client].filter(Boolean);
    const summary = summaryParts.length ? summaryParts.join(' - ') : 'Cita';

    const descriptionParts = [
      service ? `Servicio: ${service}` : null,
      client ? `Cliente: ${client}` : null,
      professional ? `Profesional: ${professional}` : null,
      location ? `Sede: ${location}` : null,
    ].filter(Boolean);

    return {
      summary: escapeIcsText(summary),
      description: escapeIcsText(descriptionParts.join('\n')),
    };
  }

  // Mínimo dato: ocupa el hueco sin decir de quién ni de qué.
  const summary = professional ? `Cita — ${professional}` : 'Cita';
  const descriptionParts = [
    professional ? `Profesional: ${professional}` : null,
    location ? `Sede: ${location}` : null,
    'Detalle disponible en el panel de la clínica.',
  ].filter(Boolean);

  return {
    summary: escapeIcsText(summary),
    description: escapeIcsText(descriptionParts.join('\n')),
  };
}
