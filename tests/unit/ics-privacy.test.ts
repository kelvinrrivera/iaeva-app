/**
 * T18 — El feed ICS no expone datos de paciente (DEF-016).
 *
 * El plan es explícito: «ICS con token rotatorio revocable, **sin datos clínicos**…
 * Verificar que un calendario público no expone nombres/tratamientos por defecto».
 *
 * El feed construía cada evento así:
 *
 *     SUMMARY: "Limpieza dental - María González"
 *     DESCRIPTION: "Servicio: Limpieza dental\nCliente: María González\nProfesional: …"
 *
 * Por qué importa más de lo que parece: una URL ICS se pega en Google Calendar, Apple
 * Calendar o Outlook, y a partir de ahí **el contenido queda replicado en la cuenta
 * personal de quien la añadió**, se sincroniza a su teléfono y aparece en notificaciones
 * de pantalla bloqueada. Un enlace reenviado por error, o un móvil compartido, expone la
 * lista de pacientes con su tratamiento.
 *
 * Que el servicio sea «Limpieza dental» o «Sesión de fisioterapia» ya dice algo sobre la
 * salud de esa persona, aunque no haya diagnóstico.
 *
 * Estas pruebas comprueban el generador de eventos de forma pura, sin base de datos.
 */

import { describe, it, expect } from 'vitest';
import { buildIcsEventFields } from '@/lib/integrations/ics-content';

const CITA = {
  clientName: 'María González',
  serviceName: 'Limpieza dental',
  professionalName: 'Dra. Reyes',
  locationName: 'Sede Piantini',
};

describe('modo por defecto: mínimo dato', () => {
  const fields = buildIcsEventFields(CITA, { detail: 'minimal' });

  it('no incluye el nombre del paciente', () => {
    const dump = JSON.stringify(fields);
    expect(dump).not.toContain('María');
    expect(dump).not.toContain('González');
  });

  it('no incluye el nombre del servicio', () => {
    // «Limpieza dental» revela el tipo de atención recibida.
    expect(JSON.stringify(fields)).not.toContain('Limpieza dental');
  });

  it('sigue siendo útil: indica que hay una cita y con quién', () => {
    // Un calendario que no dice nada no sirve para nada. El profesional necesita saber
    // que ese hueco está ocupado.
    expect(fields.summary).toBeTruthy();
    expect(fields.summary.toLowerCase()).toContain('cita');
  });

  it('puede incluir el profesional: es personal de la clínica, no un paciente', () => {
    expect(fields.summary + fields.description).toContain('Dra. Reyes');
  });

  it('no filtra datos de paciente en la descripción', () => {
    expect(fields.description).not.toContain('María');
    expect(fields.description).not.toContain('Cliente:');
  });
});

describe('modo detallado: solo por decisión explícita', () => {
  const fields = buildIcsEventFields(CITA, { detail: 'full' });

  it('incluye paciente y servicio cuando la clínica lo activa', () => {
    // Una clínica puede decidir que su calendario interno lleve el detalle. Debe ser una
    // decisión consciente, no el comportamiento por defecto.
    expect(fields.summary).toContain('María González');
    expect(fields.description).toContain('Limpieza dental');
  });

  it('el modo por defecto NO es el detallado', () => {
    const porDefecto = buildIcsEventFields(CITA);
    expect(porDefecto.summary).not.toContain('María González');
  });
});

describe('escapado del formato ICS', () => {
  it('escapa comas, punto y coma y saltos de línea', () => {
    // Sin escapar, un nombre con coma rompe el parseo del calendario y puede desplazar
    // campos, mezclando el contenido de dos eventos.
    const fields = buildIcsEventFields(
      { clientName: 'Pérez, Ana; la mayor\nsegunda línea', serviceName: 'Consulta', professionalName: null, locationName: null },
      { detail: 'full' },
    );
    expect(fields.summary).not.toMatch(/(?<!\\),/);
    expect(fields.summary).not.toContain('\n');
    expect(fields.summary).toContain('\\,');
  });

  it('tolera campos ausentes sin producir "undefined"', () => {
    const fields = buildIcsEventFields(
      { clientName: null, serviceName: null, professionalName: null, locationName: null },
      { detail: 'full' },
    );
    expect(fields.summary).not.toContain('undefined');
    expect(fields.summary).not.toContain('null');
    expect(fields.summary).toBeTruthy();
  });
});
