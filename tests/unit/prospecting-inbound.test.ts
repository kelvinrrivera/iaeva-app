import { describe, expect, it, vi } from 'vitest';
import { clinicIdFromRecipients, handleInbound, type InboundDeps } from '@/lib/prospecting/inbound';

const ID = 'cabcdefghijklmnopqrstuvwx';
const clinic = { id: ID, name: 'Clínica Sol', country: 'MX', city: 'Puebla', email: 'info@sol.mx', status: 'IN_SEQUENCE' };

function deps(over: Partial<InboundDeps> = {}) {
  const log: string[] = [];
  const d: InboundDeps = {
    findClinicById: async (id) => (id === ID ? clinic : null),
    findClinicBySender: async () => null,
    saveInbound: async () => ({ id: 'in1', alreadyClassified: false }),
    setClassification: async (_id, cls) => { log.push(`cls:${cls}`); },
    suppressClinic: async () => { log.push('suppressClinic'); },
    suppressEmail: async (e) => { log.push(`suppressEmail:${e}`); },
    markReplied: async () => { log.push('replied'); },
    agentReplies: async () => 0,
    llm: vi.fn().mockResolvedValue('question'),
    founderSlotsLeft: async () => 25,
    agentEnabled: async () => true,
    sendReply: async (r) => { log.push(`send:${r.to}`); return { ok: true, id: 'r1' }; },
    recordReply: async () => { log.push('record'); },
    ...over,
  };
  return { d, log };
}

const mail = (over = {}) => ({
  id: 'e1', from: 'Dr. López <dr.lopez@gmail.com>', to: [`respuestas+${ID}@getiaeva.com`],
  subject: 'Re: Clínica Sol', text: '¿Cuánto cuesta?', headers: {}, messageId: '<m1@x>', ...over,
});

describe('clinicIdFromRecipients', () => {
  it('lee el id de la dirección de respuesta de cada clínica', () => {
    expect(clinicIdFromRecipients([`"IAEVA" <respuestas+${ID}@getiaeva.com>`])).toBe(ID);
    expect(clinicIdFromRecipients(['respuestas@getiaeva.com'])).toBeNull();
  });
});

describe('handleInbound', () => {
  it('reconoce la respuesta desde otra dirección (gmail del doctor) por la dirección de respuesta', async () => {
    const { d, log } = deps();
    const r = await handleInbound(mail(), d);
    expect(r.cls).toBe('question');
    expect(log).toContain('send:dr.lopez@gmail.com');
  });

  it('una baja desde otra dirección suprime la clínica y también a quien escribe', async () => {
    const { d, log } = deps();
    await handleInbound(mail({ text: 'bórrenme por favor' }), d);
    expect(log).toEqual(['cls:unsubscribe', 'suppressClinic', 'suppressEmail:dr.lopez@gmail.com']);
  });

  it('un reintento de Svix con la clasificación pendiente se vuelve a procesar', async () => {
    const { d, log } = deps({ saveInbound: async () => ({ id: 'in1', alreadyClassified: false, duplicate: true }) });
    await handleInbound(mail({ text: 'baja' }), d);
    expect(log).toContain('suppressClinic');
  });

  it('un reintento ya procesado no hace nada', async () => {
    const { d, log } = deps({ saveInbound: async () => ({ id: 'in1', alreadyClassified: true, duplicate: true }) });
    const r = await handleInbound(mail(), d);
    expect(r).toMatchObject({ skipped: 'duplicate' });
    expect(log).toEqual([]);
  });

  it('«ahora no» deja de escribir a esa dirección, como dice la respuesta', async () => {
    const { d, log } = deps({ llm: vi.fn().mockResolvedValueOnce('not_now').mockResolvedValue('Entendido.') });
    await handleInbound(mail({ from: 'info@sol.mx', text: 'Ahora estamos con mucho trabajo, quizá en marzo' }), d);
    expect(log).toContain('suppressEmail:info@sol.mx');
    expect(log).toContain('send:info@sol.mx');
  });

  it('remitente desconocido sin dirección de clínica: se ignora sin romper', async () => {
    const { d } = deps();
    const r = await handleInbound(mail({ to: ['respuestas@getiaeva.com'] }), d);
    expect(r).toMatchObject({ skipped: 'unknown_sender' });
  });

  it('con el motor apagado registra y atiende la baja, pero el agente no contesta', async () => {
    const { d, log } = deps({ agentEnabled: async () => false });
    const r = await handleInbound(mail(), d);
    expect(r).toMatchObject({ cls: 'question', skipped: 'agent_off' });
    expect(log.some((l) => l.startsWith('send:'))).toBe(false);
    const off = deps({ agentEnabled: async () => false });
    await handleInbound(mail({ text: 'baja' }), off.d);
    expect(off.log).toContain('suppressClinic');
  });
});
