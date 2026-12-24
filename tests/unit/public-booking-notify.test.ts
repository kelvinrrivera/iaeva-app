/**
 * E2E-H4 — Quien reserva en la web nunca ha escrito a la clínica: no hay ventana de 24 h y
 * Meta rechaza el texto libre. Sin plantilla aprobada, la confirmación caía a texto libre y
 * se perdía en silencio.
 */
import { describe, it, expect, vi } from 'vitest';

const { send } = vi.hoisted(() => ({ send: vi.fn(async () => ({ success: true })) }));
vi.mock('@/lib/whatsapp/sender', () => ({ sendTemplateByPurpose: send, sanitizeUserText: (t: string) => t }));
vi.mock('@/lib/whatsapp/owner-notifier', () => ({ notifyOwnerNewBooking: vi.fn(async () => {}) }));
vi.mock('@/lib/integrations/google-calendar', () => ({ pushAppointmentToCalendar: vi.fn(async () => {}) }));

import { notifyPublicBooking } from '@/lib/public-booking/notify';

describe('confirmación de reserva online', () => {
  it('exige plantilla aprobada (strictTemplate)', async () => {
    const shop = { id: 's1', name: 'Clínica', locale: 'es-MX', timeZone: 'America/Mexico_City', hour12: true } as any;
    await notifyPublicBooking({} as any, shop, { appointmentId: 'a1', start: '2026-12-20T15:00:00Z', serviceName: 'Limpieza', professionalName: 'Ana', phone: '+525512345678', name: 'Laura' } as any);
    expect(send).toHaveBeenCalled();
    expect((send.mock.calls[0] as any)[0].strictTemplate).toBe(true);
  });
});

describe('demo guiada de IAEVA', () => {
  const shop = { id: 's9', slug: 'demo-iaeva', name: 'IAEVA', locale: 'es-ES', timeZone: 'Europe/Madrid', hour12: false } as any;
  const booked = { appointmentId: 'a9', start: '2027-01-12T13:00:00+01:00', serviceName: 'Demo de IAEVA', professionalName: 'Kelvin', phone: '18095550100', name: 'Laura' };

  it('confirma en la hora de quien reserva y dice de dónde es', async () => {
    send.mockClear();
    await notifyPublicBooking({} as any, shop, { ...booked, visitorTimeZone: 'America/Santo_Domingo' });
    expect((send.mock.calls[0] as any)[0].variables['3']).toBe('8:00 (hora de Santo Domingo)');
  });

  it('sin zona del visitante, la de Madrid, también escrita', async () => {
    send.mockClear();
    await notifyPublicBooking({} as any, shop, booked);
    expect((send.mock.calls[0] as any)[0].variables['3']).toBe('13:00 (hora de Madrid)');
  });

  it('el aviso al equipo lleva el número, para mandar el enlace', async () => {
    const { notifyOwnerNewBooking } = await import('@/lib/whatsapp/owner-notifier');
    vi.mocked(notifyOwnerNewBooking).mockClear();
    await notifyPublicBooking({} as any, shop, booked);
    expect(vi.mocked(notifyOwnerNewBooking).mock.calls[0][0].clientName).toBe('Laura (+18095550100)');
  });

  it('una clínica normal no cambia: hora de la clínica y nombre solo', async () => {
    send.mockClear();
    await notifyPublicBooking({} as any, { ...shop, slug: 'mi-clinica' }, { ...booked, visitorTimeZone: 'America/Bogota' });
    expect((send.mock.calls[0] as any)[0].variables['3']).toBe('13:00');
  });
});
