import { describe, expect, it } from 'vitest';
import { appointmentWord, composeEmail, FOOTER, violatesClaims } from '@/lib/prospecting/compose';

const clinic = {
  id: 'cmuc3wrhf0000y7vdnu0aay65', name: 'Clínica Sonrisa', country: 'MX', city: 'Guadalajara', category: 'dentist',
  hasWhatsappLink: true, hasOnlineBooking: false, rating: 4.7, reviewCount: 180,
};
const variant = { angle: 'fuera-de-horario', subjectTemplate: '{clinica}: los mensajes que llegan de noche' };
const base = { clinic, step: 1 as const, variant, signupUrl: 'https://app.iaeva.com/signup', unsubscribeUrl: 'https://app.iaeva.com/api/prospect/unsubscribe?t=abc' };

describe('appointmentWord', () => {
  it('usa el vocabulario de cada país', () => {
    expect(appointmentWord('AR')).toBe('turno');
    expect(appointmentWord('CL')).toBe('hora');
    expect(appointmentWord('MX')).toBe('cita');
  });
});

describe('violatesClaims', () => {
  it('rechaza cifras sin fuente, clientes inventados, usted, hueco, SMS y urgencias', () => {
    expect(violatesClaims('reduce las ausencias un 60 %')).not.toBeNull();
    expect(violatesClaims('tenemos 200 clientes')).not.toBeNull();
    expect(violatesClaims('casos de éxito en tu ciudad')).not.toBeNull();
    expect(violatesClaims('¿le interesa a usted?')).not.toBeNull();
    expect(violatesClaims('llenamos cada hueco')).not.toBeNull();
    expect(violatesClaims('enviamos SMS')).not.toBeNull();
    expect(violatesClaims('solo hoy')).not.toBeNull();
    expect(violatesClaims('resultados garantizados')).not.toBeNull();
  });
  it('acepta la única cifra con fuente y un texto normal', () => {
    expect(violatesClaims('los recordatorios bajan las ausencias un 34 % de media en 29 estudios')).toBeNull();
    expect(violatesClaims('IAEVA contesta el WhatsApp de tu clínica a cualquier hora.')).toBeNull();
  });
});

describe('composeEmail', () => {
  it('lleva el pie exacto, un solo enlace con ref y el vocabulario del país', async () => {
    const r = await composeEmail(base, async () => 'Vi que en Guadalajara tus pacientes te escriben por WhatsApp y no tienes reserva online.');
    expect(r.text.endsWith(FOOTER.replace('{unsubscribeUrl}', base.unsubscribeUrl))).toBe(true);
    const links = r.text.match(/https:\/\/app\.iaeva\.com\/signup[^\s]*/g) ?? [];
    expect(links).toEqual(['https://app.iaeva.com/signup?ref=cmuc3wrhf0000y7vdnu0aay65']);
    expect(r.text).toContain('cita');
    expect(r.subject).toBe('Clínica Sonrisa: los mensajes que llegan de noche');
  });

  it('usa «turno» para Argentina', async () => {
    const r = await composeEmail({ ...base, clinic: { ...clinic, country: 'AR', city: 'Rosario' } }, async () => 'Párrafo.');
    expect(r.text).toContain('turno');
    expect(r.text).not.toMatch(/\bcita\b/);
  });

  it('si el LLM insiste en una afirmación prohibida, usa el texto fijo sin LLM', async () => {
    let calls = 0;
    const r = await composeEmail(base, async () => { calls++; return 'Reducimos tus ausencias un 60 %.'; });
    expect(calls).toBe(2);
    expect(violatesClaims(r.text)).toBeNull();
    expect(r.text).not.toContain('60');
  });

  it('si el LLM falla, también usa el texto fijo', async () => {
    const r = await composeEmail(base, async () => { throw new Error('caído'); });
    expect(violatesClaims(r.text)).toBeNull();
    expect(r.text).toContain('Clínica Sonrisa');
  });
});

describe('composeEmail: enlaces de la IA', () => {
  it('descarta un párrafo de la IA que mete un enlace propio', async () => {
    const r = await composeEmail(base, async () => 'Mira www.otra-cosa.com para saber más.');
    expect(r.text).not.toContain('otra-cosa');
    expect(r.text.match(/https?:\/\/|www\./g)?.length).toBe(2); // enlace de la prueba y de la baja
  });
});
