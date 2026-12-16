import { describe, expect, it, vi } from 'vitest';
import { classifyReply, draftReply, visibleReply } from '@/lib/prospecting/reply-agent';
import { KNOWLEDGE, buildKnowledge } from '@/lib/prospecting/knowledge';

const clinic = {
  id: 'c1', name: 'Clínica Sol', country: 'MX', city: 'Guadalajara', category: 'dentist',
  email: 'contacto@clinicasol.mx',
} as never;
const signupUrl = 'https://app.iaeva.com/signup?ref=c1';

describe('classifyReply', () => {
  it('detecta la respuesta automática por cabecera antes de leer el cuerpo (aunque diga «baja»)', async () => {
    const llm = vi.fn();
    const cls = await classifyReply(
      { text: 'Estoy de vacaciones hasta el 5, no responderé. Para darse de baja de nuestra lista…', subject: 'Re: Clínica Sol', headers: { 'Auto-Submitted': 'auto-replied' } },
      llm,
    );
    expect(cls).toBe('auto_reply');
    expect(llm).not.toHaveBeenCalled();
  });

  it('detecta la respuesta automática por asunto', async () => {
    const cls = await classifyReply({ text: 'hola', subject: 'Fuera de la oficina: Re: Clínica Sol', headers: {} }, vi.fn());
    expect(cls).toBe('auto_reply');
  });

  it('«no me interesa, bórrenme» es baja sin preguntar a la IA', async () => {
    const llm = vi.fn();
    expect(await classifyReply({ text: 'no me interesa, bórrenme', subject: 'Re: x', headers: {} }, llm)).toBe('unsubscribe');
    expect(llm).not.toHaveBeenCalled();
  });

  it('solo lee el texto por encima de la cita (el pie citado trae «Si no quieres recibir más mensajes»)', async () => {
    const llm = vi.fn().mockResolvedValue('question');
    const text = '¿Cuánto cuesta?\n\nEl lun, 14 dic 2026, Equipo IAEVA escribió:\n> Si no quieres recibir más mensajes: https://…';
    expect(visibleReply(text)).toBe('¿Cuánto cuesta?');
    expect(await classifyReply({ text, subject: 'Re: x', headers: {} }, llm)).toBe('question');
  });

  it('una etiqueta desconocida de la IA cae en «question»', async () => {
    expect(await classifyReply({ text: 'mmm', subject: 'Re: x', headers: {} }, vi.fn().mockResolvedValue('banana'))).toBe('question');
  });
});

describe('classifyReply sin cabeceras', () => {
  const r = (text: string, subject = 'Re: Clínica Sol') => ({ text, subject, headers: {} });

  it('«la doctora está de baja hasta el lunes» es una respuesta automática, no una baja', async () => {
    expect(await classifyReply(r('Gracias por su mensaje. La doctora está de baja hasta el lunes 12.'), vi.fn())).toBe('auto_reply');
  });

  it('«estaré ausente» / «de vacaciones» en el cuerpo es respuesta automática', async () => {
    expect(await classifyReply(r('Estaré ausente hasta el 5 de enero, sin acceso al correo.'), vi.fn())).toBe('auto_reply');
  });

  it('«¿cuánto baja las ausencias?» es una pregunta, no una baja', async () => {
    const llm = vi.fn().mockResolvedValue('question');
    expect(await classifyReply(r('¿Y cuánto baja las ausencias en una clínica pequeña?'), llm)).toBe('question');
    expect(llm).toHaveBeenCalled();
  });

  it('asunto «BAJA» con el cuerpo vacío es baja sin preguntar a la IA', async () => {
    const llm = vi.fn();
    expect(await classifyReply(r('', 'BAJA'), llm)).toBe('unsubscribe');
    expect(llm).not.toHaveBeenCalled();
  });

  it('«dame de baja» y «baja, por favor» siguen siendo baja', async () => {
    expect(await classifyReply(r('Por favor dame de baja'), vi.fn())).toBe('unsubscribe');
    expect(await classifyReply(r('Baja, por favor.'), vi.fn())).toBe('unsubscribe');
  });
});

describe('draftReply', () => {
  it('no responde a bajas ni a respuestas automáticas', async () => {
    const llm = vi.fn();
    expect(await draftReply({ cls: 'unsubscribe', text: 'baja', clinic, signupUrl }, llm)).toBeNull();
    expect(await draftReply({ cls: 'auto_reply', text: 'vacaciones', clinic, signupUrl }, llm)).toBeNull();
    expect(llm).not.toHaveBeenCalled();
  });

  it('pregunta de precio: respuesta con 39 USD, aviso de IA y enlace al final', async () => {
    const llm = vi.fn().mockResolvedValue('El plan Consulta cuesta 39 USD al mes y tienes 14 días de prueba.');
    const r = await draftReply({ cls: 'question', text: '¿Cuánto cuesta?', clinic, signupUrl }, llm);
    expect(r).toMatch(/^Te responde el asistente con IA de IAEVA\./);
    expect(r).toContain('39 USD');
    expect(r!.trimEnd().endsWith(signupUrl)).toBe(true);
    expect(llm.mock.calls[0][0]).toContain(KNOWLEDGE);
  });

  it('descarta una respuesta con cifras inventadas y usa la respuesta fija', async () => {
    const llm = vi.fn().mockResolvedValue('Tenemos un descuento del 70 % solo hoy.');
    const r = await draftReply({ cls: 'question', text: '¿Hay descuento?', clinic, signupUrl }, llm);
    expect(r).not.toContain('70 %');
    expect(r).toContain('39');
    expect(r!.trimEnd().endsWith(signupUrl)).toBe(true);
  });

  it('acepta el 50 % del programa de fundadores', async () => {
    const llm = vi.fn().mockResolvedValue('Las primeras 25 clínicas tienen un 50 % de descuento de por vida en el plan mensual.');
    const r = await draftReply({ cls: 'question', text: '¿Hay descuento?', clinic, signupUrl }, llm);
    expect(r).toContain('50 %');
  });
});

describe('KNOWLEDGE', () => {
  it('trae los precios reales y la prueba con tarjeta', () => {
    for (const s of ['39', '79', '149', '390', '790', '1.490', '14 días', 'tarjeta']) expect(KNOWLEDGE).toContain(s);
  });
});

describe('programa de fundadores', () => {
  it('sin plazas libres, la base de conocimiento no ofrece el 50 %', () => {
    expect(buildKnowledge(0)).not.toMatch(/50 %/);
    expect(buildKnowledge(3)).toMatch(/quedan 3 plazas/);
  });

  it('sin plazas libres, una respuesta que ofrece el 50 % se descarta', async () => {
    const llm = vi.fn().mockResolvedValue('Las primeras 25 clínicas tienen un 50 % de descuento de por vida.');
    const r = await draftReply({ cls: 'question', text: '¿Hay descuento?', clinic, signupUrl, founderSlotsLeft: 0 }, llm);
    expect(r).not.toContain('50 %');
  });
});
