import { describe, it, expect } from 'vitest';
import { leadAttention, missingLeadData, normalizeWebsite, parseClinicDetails } from '@/lib/leads/demo-lead';
import { parseBookRequest } from '@/lib/public-booking/book';
import { phoneCountry } from '@/lib/phone';

const details = {
  clinicName: 'Clínica Sol', clinicLocations: 3, clinicWebsite: 'clinicasol.com', clinicSystem: 'Dentalink', clinicCountry: 'DO',
};
const booking = { serviceId: 's', date: '2027-01-12', time: '13:00', name: 'Laura', phone: '+18095550100' };

describe('datos de la clínica al reservar una demo', () => {
  it('en la demo son obligatorios, uno por uno', () => {
    expect(parseBookRequest({ ...booking, ...details }, { demo: true })).toMatchObject({
      clinic: { clinicName: 'Clínica Sol', locations: 3, website: 'https://clinicasol.com', noWebsite: false, currentSystem: 'Dentalink', country: 'DO' },
    });
    for (const field of ['clinicName', 'clinicLocations', 'clinicWebsite', 'clinicSystem']) {
      expect(parseBookRequest({ ...booking, ...details, [field]: '' }, { demo: true })).toMatchObject({ ok: false, status: 422, field });
    }
  });

  it('en una clínica normal ni se piden ni se guardan', () => {
    const r = parseBookRequest({ ...booking, ...details });
    expect(r).toMatchObject({ name: 'Laura' });
    expect(r).not.toHaveProperty('clinic');
  });

  it('sin país escrito, lo saca del prefijo del teléfono', () => {
    const r = parseBookRequest({ ...booking, ...details, clinicCountry: undefined }, { demo: true });
    expect(r).toMatchObject({ clinic: { country: 'DO' } });
  });

  it('sin web se puede reservar si se dice expresamente', () => {
    expect(parseClinicDetails({ ...details, clinicWebsite: '', clinicNoWebsite: true }, 'DO')).toMatchObject({ website: null, noWebsite: true });
  });

  it('las sedes son un número entero razonable', () => {
    for (const bad of [0, -1, 1.5, 'tres', 10_000]) {
      expect(parseClinicDetails({ ...details, clinicLocations: bad }, 'DO')).toMatchObject({ field: 'clinicLocations' });
    }
    expect(parseClinicDetails({ ...details, clinicLocations: '2' }, 'DO')).toMatchObject({ locations: 2 });
  });

  it('un país que no existe se rechaza', () => {
    expect(parseClinicDetails({ ...details, clinicCountry: 'XX' }, null)).toMatchObject({ field: 'clinicCountry' });
  });
});

describe('web de la clínica', () => {
  it('completa la dirección y conserva la ruta', () => {
    expect(normalizeWebsite('www.clinicasol.com')).toBe('https://www.clinicasol.com');
    expect(normalizeWebsite('http://instagram.com/clinicasol')).toBe('http://instagram.com/clinicasol');
  });
  it('rechaza lo que no es una web', () => {
    for (const bad of ['vitaldent:com', 'javascript:alert(1)', 'no tengo', 'clinicasol', 'http://localhost', 'https://a@b.com', '']) {
      expect(normalizeWebsite(bad)).toBeNull();
    }
  });
});

describe('país por el prefijo', () => {
  it('distingue los países que comparten +1 y el 1 de México', () => {
    expect(phoneCountry('+1 809 555 0100', 'ES')).toBe('DO');
    expect(phoneCountry('5215512345678', 'ES')).toBe('MX');
    expect(phoneCountry('+57 300 123 4567', 'ES')).toBe('CO');
    expect(phoneCountry('612 345 678', 'ES')).toBe('ES');
    expect(phoneCountry('+33 6 12 34 56 78', 'ES')).toBe('FR');
    expect(phoneCountry('12', 'ES')).toBeNull();
  });
});

describe('qué lead pide atención', () => {
  const now = new Date('2027-01-12T10:00:00Z');
  const lead = { stage: 'BOOKED', nextStepAt: null, appointment: { status: 'SCHEDULED', endTime: new Date('2027-01-13T13:00:00Z') } };
  it('demo por venir: nada', () => expect(leadAttention(lead, now)).toBeNull());
  it('demo pasada sin apuntar', () => {
    expect(leadAttention({ ...lead, appointment: { status: 'SCHEDULED', endTime: new Date('2027-01-11T13:00:00Z') } }, now)).toBe('demo_past');
  });
  it('demo cancelada', () => {
    expect(leadAttention({ ...lead, appointment: { ...lead.appointment, status: 'CANCELLED' } }, now)).toBe('demo_cancelled');
  });
  it('seguimiento atrasado, de hoy y futuro', () => {
    const d = (s: string) => ({ ...lead, stage: 'DONE', nextStepAt: new Date(`${s}T00:00:00Z`) });
    expect(leadAttention(d('2027-01-10'), now)).toBe('overdue');
    expect(leadAttention(d('2027-01-12'), now)).toBe('today');
    expect(leadAttention(d('2027-01-13'), now)).toBeNull();
  });
  it('abierto, sin demo por delante y sin próximo paso', () => {
    expect(leadAttention({ stage: 'DONE', nextStepAt: null, appointment: null }, now)).toBe('no_next_step');
  });
  it('cliente o perdido no pide nada', () => {
    for (const stage of ['WON', 'LOST']) expect(leadAttention({ ...lead, stage, nextStepAt: new Date('2027-01-01') }, now)).toBeNull();
  });
  it('señala los datos que faltan', () => {
    expect(missingLeadData({ clinicName: 'Sol', locations: null, website: null, noWebsite: true, currentSystem: null, country: 'DO' }))
      .toEqual(['número de sedes', 'sistema de gestión']);
  });
});
