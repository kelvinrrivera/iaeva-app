/** Enlace de «Reserva por WhatsApp» cuando la clínica aún no puede enviar códigos. */
import { describe, it, expect } from 'vitest';
import { pausedWhatsAppLink } from '@/components/booking/format';

describe('pausedWhatsAppLink', () => {
  it('abre WhatsApp con la clínica y el mensaje inicial', () => {
    expect(pausedWhatsAppLink('34612345678')).toBe('https://wa.me/34612345678?text=Hola%2C%20quiero%20pedir%20una%20cita');
  });

  it('limpia lo que no son dígitos', () => {
    expect(pausedWhatsAppLink('+34 612 345 678')).toBe('https://wa.me/34612345678?text=Hola%2C%20quiero%20pedir%20una%20cita');
  });

  it('sin número no hay enlace', () => {
    expect(pausedWhatsAppLink(null)).toBeNull();
    expect(pausedWhatsAppLink('')).toBeNull();
  });
});
