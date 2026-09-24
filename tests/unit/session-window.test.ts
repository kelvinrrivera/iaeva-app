/**
 * T16 — Ventana de servicio de WhatsApp y selección de plantilla.
 *
 * Meta permite texto libre solo dentro de las 24 h siguientes al último mensaje **del
 * paciente**. Fuera, únicamente plantillas aprobadas.
 *
 * El caso que motiva todo esto: un seguimiento encolado hace 48 horas. El despachador lo
 * enviaba como texto libre sin mirar nada — que es exactamente un envío fuera de ventana.
 *
 * La regla del plan es «si falta plantilla, **bloquear y alertar**», no improvisar: mandar
 * texto libre porque no hay plantilla convierte un problema de configuración en un mensaje
 * rechazado, o en una infracción que arriesga el número de la clínica.
 */

import { describe, it, expect } from 'vitest';
import {
  isWithinServiceWindow,
  decideSendMode,
  normaliseLanguage,
  requiresOperatorAlert,
  SERVICE_WINDOW_HOURS,
  type TemplateCandidate,
} from '@/lib/whatsapp/session-window';

const AHORA = new Date('2026-09-22T12:00:00Z');
const haceHoras = (h: number) => new Date(AHORA.getTime() - h * 3_600_000);

const plantilla = (over: Partial<TemplateCandidate> = {}): TemplateCandidate => ({
  name: 'followup_booking_incomplete',
  language: 'es',
  status: 'APPROVED',
  purpose: 'followup_booking_incomplete',
  category: 'UTILITY',
  ...over,
});

const req = { purpose: 'followup_booking_incomplete', language: 'es' };

describe('ventana de servicio', () => {
  it('dentro de 24 h hay ventana', () => {
    expect(isWithinServiceWindow({ now: AHORA, lastInboundAt: haceHoras(23) })).toBe(true);
  });

  it('a las 24 h exactas ya está fuera', () => {
    // El límite lo fija Meta. Redondear a nuestro favor produce rechazos intermitentes
    // difíciles de diagnosticar.
    expect(isWithinServiceWindow({ now: AHORA, lastInboundAt: haceHoras(24) })).toBe(false);
  });

  it('pasadas 48 h está fuera', () => {
    expect(isWithinServiceWindow({ now: AHORA, lastInboundAt: haceHoras(48) })).toBe(false);
  });

  it('sin mensaje del paciente NO hay ventana', () => {
    // `null` no es «ventana recién abierta»: sin mensaje suyo no hay ventana en absoluto.
    expect(isWithinServiceWindow({ now: AHORA, lastInboundAt: null })).toBe(false);
  });

  it('una fecha futura no abre ventana', () => {
    // Un reloj desajustado no debe autorizar envíos.
    const futuro = new Date(AHORA.getTime() + 3_600_000);
    expect(isWithinServiceWindow({ now: AHORA, lastInboundAt: futuro })).toBe(false);
  });

  it('la ventana son 24 horas', () => {
    expect(SERVICE_WINDOW_HOURS).toBe(24);
  });
});

describe('dentro de ventana: texto libre', () => {
  it('permite texto libre sin exigir plantilla', () => {
    const d = decideSendMode(
      { now: AHORA, lastInboundAt: haceHoras(2) }, req, [],
    );
    expect(d).toEqual({ mode: 'free_text' });
  });
});

describe('fuera de ventana: plantilla aprobada', () => {
  it('elige la plantilla aprobada de esa finalidad', () => {
    const d = decideSendMode(
      { now: AHORA, lastInboundAt: haceHoras(48) }, req, [plantilla()],
    );
    expect(d).toEqual({
      mode: 'template',
      templateName: 'followup_booking_incomplete',
      language: 'es',
    });
  });

  it('sin mensaje previo del paciente también exige plantilla', () => {
    const d = decideSendMode(
      { now: AHORA, lastInboundAt: null }, req, [plantilla()],
    );
    expect(d.mode).toBe('template');
  });

  it('ignora plantillas de otra finalidad', () => {
    const d = decideSendMode(
      { now: AHORA, lastInboundAt: haceHoras(48) },
      req,
      [plantilla({ purpose: 'appointment_reminder', name: 'otra' })],
    );
    expect(d.mode).toBe('blocked');
    if (d.mode === 'blocked') expect(d.reason).toBe('no_template_for_purpose');
  });
});

describe('bloqueo — la regla que evita improvisar', () => {
  it('sin plantilla para la finalidad, bloquea', () => {
    const d = decideSendMode({ now: AHORA, lastInboundAt: haceHoras(48) }, req, []);
    expect(d.mode).toBe('blocked');
    if (d.mode === 'blocked') {
      expect(d.reason).toBe('no_template_for_purpose');
      expect(d.detail).toContain('followup_booking_incomplete');
    }
  });

  it('una plantilla pendiente de aprobación NO autoriza', () => {
    const d = decideSendMode(
      { now: AHORA, lastInboundAt: haceHoras(48) },
      req,
      [plantilla({ status: 'PENDING' })],
    );
    expect(d.mode).toBe('blocked');
    if (d.mode === 'blocked') expect(d.reason).toBe('template_not_approved');
  });

  it('una plantilla rechazada NO autoriza', () => {
    const d = decideSendMode(
      { now: AHORA, lastInboundAt: haceHoras(48) },
      req,
      [plantilla({ status: 'REJECTED' })],
    );
    expect(d.mode).toBe('blocked');
  });

  it('una plantilla pausada NO autoriza', () => {
    // Usar una pausada es lo que hace que Meta suspenda el número.
    const d = decideSendMode(
      { now: AHORA, lastInboundAt: haceHoras(48) },
      req,
      [plantilla({ status: 'PAUSED' })],
    );
    expect(d.mode).toBe('blocked');
    if (d.mode === 'blocked') expect(d.detail).toContain('PAUSED');
  });

  it('el motivo del bloqueo es diagnosticable', () => {
    const d = decideSendMode(
      { now: AHORA, lastInboundAt: haceHoras(48) },
      req,
      [plantilla({ status: 'PENDING' })],
    );
    // Quien lo lea debe poder arreglarlo sin abrir el código.
    if (d.mode === 'blocked') expect(d.detail).toMatch(/no está aprobada/);
  });

  it('todo bloqueo exige alerta al equipo', () => {
    // «Bloquear Y alertar». Un bloqueo silencioso deja al paciente sin respuesta y a la
    // clínica sin saber por qué.
    const bloqueo = decideSendMode({ now: AHORA, lastInboundAt: haceHoras(48) }, req, []);
    expect(requiresOperatorAlert(bloqueo)).toBe(true);
  });

  it('un envío normal no genera alerta', () => {
    const ok = decideSendMode({ now: AHORA, lastInboundAt: haceHoras(1) }, req, []);
    expect(requiresOperatorAlert(ok)).toBe(false);
  });
});

describe('idioma', () => {
  it('no usa una plantilla aprobada en otro idioma', () => {
    // El paciente recibiría un mensaje que no entiende, de una clínica de salud.
    const d = decideSendMode(
      { now: AHORA, lastInboundAt: haceHoras(48) },
      { purpose: 'followup_booking_incomplete', language: 'pt_BR' },
      [plantilla({ language: 'es' })],
    );
    expect(d.mode).toBe('blocked');
    if (d.mode === 'blocked') expect(d.reason).toBe('template_language_missing');
  });

  it('elige la plantilla del idioma pedido entre varias', () => {
    const d = decideSendMode(
      { now: AHORA, lastInboundAt: haceHoras(48) },
      { purpose: 'followup_booking_incomplete', language: 'pt_BR' },
      [
        plantilla({ language: 'es', name: 'es_version' }),
        plantilla({ language: 'pt_BR', name: 'pt_version' }),
      ],
    );
    expect(d.mode).toBe('template');
    if (d.mode === 'template') expect(d.templateName).toBe('pt_version');
  });

  it('guion y guion bajo son el mismo idioma', () => {
    // Bloquear por una diferencia de guion parece un problema de plantillas y no lo es.
    expect(normaliseLanguage('es-ES')).toBe(normaliseLanguage('es_ES'));
    expect(normaliseLanguage('PT-br')).toBe('pt_br');
  });

  it('la comparación de idioma ignora mayúsculas y guiones', () => {
    const d = decideSendMode(
      { now: AHORA, lastInboundAt: haceHoras(48) },
      { purpose: 'followup_booking_incomplete', language: 'ES-es' },
      [plantilla({ language: 'es_ES' })],
    );
    expect(d.mode).toBe('template');
  });
});
