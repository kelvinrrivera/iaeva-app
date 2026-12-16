import { describe, expect, it } from 'vitest';
import { scanSite, isDirectoryDomain, painSignalsFromTopics, webDomainOf } from '@/lib/prospecting/site-scan';

describe('scanSite', () => {
  it('extrae mailto normalizado y sin parámetros', () => {
    const r = scanSite('<a href="mailto:INFO@Clinica.com.mx?subject=Cita">Escríbenos</a>', 'https://clinica.com.mx');
    expect(r.emails).toEqual(['info@clinica.com.mx']);
  });
  it('extrae emails en texto plano y sin duplicados', () => {
    const r = scanSite('<p>citas@dental.cl · citas@dental.cl</p>', 'https://dental.cl');
    expect(r.emails).toEqual(['citas@dental.cl']);
  });
  it('ignora emails ofuscados sin romper', () => {
    expect(scanSite('<p>info [at] clinica.mx</p>', 'https://clinica.mx').emails).toEqual([]);
  });
  it('ignora falsos emails de imágenes y librerías', () => {
    expect(scanSite('<img src="logo@2x.png"><script>a@b.js</script>', 'https://x.mx').emails).toEqual([]);
  });
  it('detecta enlace de WhatsApp', () => {
    expect(scanSite('<a href="https://wa.me/5215512345678">WhatsApp</a>', 'https://x.mx').hasWhatsappLink).toBe(true);
    expect(scanSite('<a href="https://api.whatsapp.com/send?phone=57300">x</a>', 'https://x.co').hasWhatsappLink).toBe(true);
  });
  it('detecta reserva online por widget o texto', () => {
    expect(scanSite('<iframe src="https://widget.doctoralia.com.mx/x"></iframe>', 'https://x.mx').hasOnlineBooking).toBe(true);
    expect(scanSite('<a href="https://calendly.com/clinica">Agenda</a>', 'https://x.mx').hasOnlineBooking).toBe(true);
    expect(scanSite('<button>Reservar cita online</button>', 'https://x.mx').hasOnlineBooking).toBe(true);
    expect(scanSite('<p>Llámanos para tu cita</p>', 'https://x.mx').hasOnlineBooking).toBe(false);
  });
});

describe('isDirectoryDomain', () => {
  it('reconoce directorios y redes que no son la web de la clínica', () => {
    expect(isDirectoryDomain('www.doctoralia.com.mx')).toBe(true);
    expect(isDirectoryDomain('m.facebook.com')).toBe(true);
    expect(isDirectoryDomain('clinicasonrisa.mx')).toBe(false);
  });
});

describe('webDomainOf', () => {
  it('quita www y protocolo', () => {
    expect(webDomainOf('https://www.Clinica.mx/contacto?x=1')).toBe('clinica.mx');
    expect(webDomainOf('no es url')).toBeNull();
  });
});

describe('painSignalsFromTopics', () => {
  it('cuenta temas de reseñas que hablan de no contestar o de esperar, hasta 3', () => {
    expect(painSignalsFromTopics({ 'no contestan': 4, 'excelente atención': 20 })).toBe(1);
    expect(painSignalsFromTopics({ 'no contestan': 1, 'teléfono': 2, 'espera': 3, 'cita': 1, 'whatsapp': 2 })).toBe(3);
    expect(painSignalsFromTopics(null)).toBe(0);
  });
});

import { isAllowedByRobots } from '@/lib/prospecting/fetch-site';

describe('isAllowedByRobots', () => {
  it('respeta Disallow para todos los agentes y para el nuestro', () => {
    expect(isAllowedByRobots('User-agent: *\nDisallow: /', '/')).toBe(false);
    expect(isAllowedByRobots('User-agent: *\nDisallow: /privado', '/contacto')).toBe(true);
    expect(isAllowedByRobots('User-agent: IAEVA-bot\nDisallow: /\n\nUser-agent: *\nDisallow:', '/')).toBe(false);
    expect(isAllowedByRobots('', '/')).toBe(true);
  });
});
