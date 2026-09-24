/**
 * T38 — Reglas de seguimiento administrativo.
 *
 * `evaluateFollowup` es pura, así que cada condición de parada se prueba aquí por separado.
 * Que un caso falle señala la regla, no el fixture.
 *
 * Dos afirmaciones estructurales que estas pruebas defienden:
 *
 *  1. **Las paradas se evalúan antes que los tiempos.** Un seguimiento con el permiso
 *     revocado y la hora cumplida debe parar, no enviar. Si el orden fuera el inverso,
 *     dependería de que quien llama recordase comprobar la revocación después.
 *
 *  2. **Los límites de staging son un techo.** Están además en la base como CHECK, pero
 *     una versión nueva que se pasara debe romper la suite antes de llegar allí.
 */

import { describe, it, expect } from 'vitest';
import {
  evaluateFollowup,
  nextDueAt,
  respectsMinimumGap,
  type EnrollmentState,
  type FollowupSignals,
} from '@/lib/followup/evaluate';
import {
  JOURNEY_VERSIONS,
  getJourneyVersion,
  violatesStagingLimits,
  STAGING_LIMITS,
} from '@/lib/followup/types';

const AHORA = new Date('2026-09-22T12:00:00Z');
const horas = (n: number) => n * 3_600_000;
const hace = (h: number) => new Date(AHORA.getTime() - horas(h));

const v = getJourneyVersion('booking_incomplete');

/** Inscripción lista para enviar: vencida, sin contactos, todo en orden. */
const lista = (over: Partial<EnrollmentState> = {}): EnrollmentState => ({
  journey: 'booking_incomplete',
  journeyVersion: v.version,
  status: 'active',
  contactsSent: 0,
  lastContactAt: null,
  nextContactAt: hace(1),
  createdAt: hace(10),
  ...over,
});

/** Señales en las que nada impide el envío. */
const ok = (over: Partial<FollowupSignals> = {}): FollowupSignals => ({
  now: AHORA,
  caseStillOpen: true,
  clientRepliedToCase: false,
  appointmentBooked: false,
  appointmentCancelled: false,
  contactAllowed: true,
  dataErased: false,
  handoffAccepted: false,
  marketAllowed: true,
  withinAllowedHours: true,
  ...over,
});

describe('caso base', () => {
  it('envía cuando nada lo impide', () => {
    const d = evaluateFollowup(lista(), v, ok());
    expect(d).toEqual({ action: 'send', contactNumber: 1 });
  });

  it('el segundo contacto se numera 2', () => {
    const d = evaluateFollowup(
      lista({ contactsSent: 1, lastContactAt: hace(72) }), v, ok(),
    );
    expect(d).toEqual({ action: 'send', contactNumber: 2 });
  });
});

describe('paradas', () => {
  const casos: Array<[string, Partial<FollowupSignals>, string]> = [
    ['datos borrados', { dataErased: true }, 'data_erased'],
    ['permiso revocado', { contactAllowed: false }, 'consent_revoked'],
    ['el paciente respondió', { clientRepliedToCase: true }, 'client_replied'],
    ['reservó cita', { appointmentBooked: true }, 'appointment_booked'],
    ['canceló la cita', { appointmentCancelled: true }, 'appointment_cancelled'],
    ['el caso se cerró', { caseStillOpen: false }, 'case_resolved'],
    ['una persona lo atiende', { handoffAccepted: true }, 'handoff_accepted'],
    ['mercado bloqueado', { marketAllowed: false }, 'market_blocked'],
  ];

  for (const [nombre, señal, razon] of casos) {
    it(`para por ${nombre}`, () => {
      const d = evaluateFollowup(lista(), v, ok(señal));
      expect(d).toEqual({ action: 'stop', reason: razon });
    });
  }

  it('cancelar una cita no relanza el seguimiento', () => {
    // Perseguir a quien canceló a propósito es lo que convierte un seguimiento
    // administrativo en acoso comercial.
    const d = evaluateFollowup(lista(), v, ok({ appointmentCancelled: true }));
    expect(d.action).toBe('stop');
  });

  it('para al alcanzar el máximo de contactos', () => {
    const d = evaluateFollowup(
      lista({ contactsSent: 2, lastContactAt: hace(100) }), v, ok(),
    );
    expect(d).toEqual({ action: 'stop', reason: 'max_contacts_reached' });
  });

  it('una inscripción ya detenida se ignora', () => {
    const d = evaluateFollowup(lista({ status: 'stopped' }), v, ok());
    expect(d).toEqual({ action: 'skip', reason: 'already_stopped' });
  });
});

describe('orden: las paradas van antes que los tiempos', () => {
  it('permiso revocado para aunque no toque todavía', () => {
    const d = evaluateFollowup(
      lista({ createdAt: AHORA }), // ni siquiera ha vencido
      v,
      ok({ contactAllowed: false }),
    );
    expect(d).toEqual({ action: 'stop', reason: 'consent_revoked' });
  });

  it('permiso revocado para aunque esté fuera de horario', () => {
    const d = evaluateFollowup(lista(), v, ok({
      contactAllowed: false, withinAllowedHours: false,
    }));
    expect(d).toEqual({ action: 'stop', reason: 'consent_revoked' });
  });

  it('el borrado manda sobre todo lo demás', () => {
    // Incluso con varias señales activas, la razón registrada es el borrado.
    const d = evaluateFollowup(lista(), v, ok({
      dataErased: true, contactAllowed: false, appointmentBooked: true,
    }));
    expect(d).toEqual({ action: 'stop', reason: 'data_erased' });
  });
});

describe('tiempos', () => {
  it('espera si no ha llegado la hora', () => {
    const d = evaluateFollowup(lista({ createdAt: AHORA }), v, ok());
    expect(d.action).toBe('wait');
    if (d.action === 'wait') expect(d.reason).toBe('not_due');
  });

  it('el primer contacto cuenta desde la inscripción', () => {
    const due = nextDueAt(lista({ createdAt: AHORA }), v);
    expect(due).toEqual(new Date(AHORA.getTime() + horas(v.firstDelayHours)));
  });

  it('los siguientes cuentan desde el último envío', () => {
    const due = nextDueAt(lista({ contactsSent: 1, lastContactAt: AHORA }), v);
    expect(due).toEqual(new Date(AHORA.getTime() + horas(v.minHoursBetween)));
  });

  it('no envía antes de 48 horas del contacto anterior', () => {
    // 47 horas: todavía no.
    const d = evaluateFollowup(
      lista({ contactsSent: 1, lastContactAt: hace(47) }), v, ok(),
    );
    expect(d.action).toBe('wait');
  });

  it('a las 48 horas exactas sí envía', () => {
    const d = evaluateFollowup(
      lista({ contactsSent: 1, lastContactAt: hace(48) }), v, ok(),
    );
    expect(d.action).toBe('send');
  });

  it('contactos enviados sin fecha: espera, no envía', () => {
    // Estado incoherente. De los dos errores posibles, enviar es el irreversible.
    const d = evaluateFollowup(
      lista({ contactsSent: 1, lastContactAt: null }), v, ok(),
    );
    expect(d.action).toBe('wait');
  });
});

describe('horario autorizado', () => {
  it('fuera de horario espera; no cancela', () => {
    // Cancelar perdería la gestión por haber llegado la hora de noche.
    const d = evaluateFollowup(lista(), v, ok({ withinAllowedHours: false }));
    expect(d.action).toBe('wait');
    if (d.action === 'wait') expect(d.reason).toBe('outside_hours');
  });

  it('el horario se mira después de las paradas', () => {
    const d = evaluateFollowup(lista(), v, ok({
      withinAllowedHours: false, caseStillOpen: false,
    }));
    expect(d).toEqual({ action: 'stop', reason: 'case_resolved' });
  });
});

describe('separación mínima', () => {
  it('sin contacto previo no hay restricción', () => {
    expect(respectsMinimumGap(null, v, AHORA)).toBe(true);
  });

  it('47 horas no bastan', () => {
    expect(respectsMinimumGap(hace(47), v, AHORA)).toBe(false);
  });

  it('48 horas sí', () => {
    expect(respectsMinimumGap(hace(48), v, AHORA)).toBe(true);
  });
});

describe('límites de staging', () => {
  it('los tres recorridos los respetan', () => {
    for (const version of Object.values(JOURNEY_VERSIONS)) {
      expect(violatesStagingLimits(version)).toEqual([]);
    }
  });

  it('ningún recorrido supera dos contactos', () => {
    for (const version of Object.values(JOURNEY_VERSIONS)) {
      expect(version.maxContacts).toBeLessThanOrEqual(STAGING_LIMITS.maxContacts);
    }
  });

  it('ningún recorrido baja de 48 horas', () => {
    for (const version of Object.values(JOURNEY_VERSIONS)) {
      expect(version.minHoursBetween).toBeGreaterThanOrEqual(STAGING_LIMITS.minHoursBetween);
    }
  });

  it('detecta una versión que se pasara del techo', () => {
    // La comprobación sirve de algo: no pasa vacuamente.
    const mala = { ...v, maxContacts: 5, minHoursBetween: 1 };
    expect(violatesStagingLimits(mala)).toHaveLength(2);
  });

  it('solo existen tres recorridos', () => {
    // «No construir un editor visual de flujos general en esta entrega.»
    expect(Object.keys(JOURNEY_VERSIONS)).toHaveLength(3);
  });

  it('los tres son finalidad de servicio, nunca marketing', () => {
    // «No convertir una solicitud de cita en permiso de marketing.»
    for (const version of Object.values(JOURNEY_VERSIONS)) {
      expect(version.purpose).toBe('service');
    }
  });

  it('todos declaran plantilla aprobada para fuera de la ventana', () => {
    for (const version of Object.values(JOURNEY_VERSIONS)) {
      expect(version.templateKey).toBeTruthy();
    }
  });

  it('el seguimiento de ausencia no contacta antes de un día', () => {
    // Contactar a las dos horas de una ausencia se lee como reproche.
    expect(JOURNEY_VERSIONS.no_show_followup.firstDelayHours).toBeGreaterThanOrEqual(24);
  });
});
