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
