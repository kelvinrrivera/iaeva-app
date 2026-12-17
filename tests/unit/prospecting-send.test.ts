import { describe, expect, it } from 'vitest';
import { runSendCycle, type SendDeps, type DueClinic } from '@/lib/prospecting/send';
import { applyResendEvent } from '@/lib/prospecting/resend-events';

const clinic = (id: string, over: Partial<DueClinic> = {}): DueClinic => ({
  id, name: `Clínica ${id}`, country: 'MX', city: 'Puebla', category: 'dentist', email: `info@${id}.mx`,
  webDomain: `${id}.mx`, hasWhatsappLink: true, hasOnlineBooking: false, rating: 4.5, reviewCount: 90,
  sequenceStep: 0, variantId: null, ...over,
});

function store(clinics: DueClinic[]) {
  const reserved = new Set<string>();
  const sent: string[] = [];
  const suppressed: string[] = [];
  const deps: SendDeps = {
    enabledCountries: ['MX'],
    budgetUsd: 100,
    dailyCapMax: 150,
    onAutoPause: async () => {},
    startedAt: new Date('2026-12-20T00:00:00Z'),
    monthSpend: async () => 0,
    last24h: async () => ({ sent: 0, bounced: 0, complained: 0 }),
    sentToday: async () => sent.length,
    due: async (_now, limit) => clinics.slice(0, limit),
    suppression: async () => ({ emails: new Set(), emailDomains: new Set(), webDomains: new Set() }),
    variants: async () => [{ id: 'v1', key: 'fuera-de-horario-v1', angle: 'fuera-de-horario', subjectTemplate: '{clinica}: hola', sends: 0, trials: 0, paid: 0 }],
    reserve: async (clinicId, step) => {
      const k = `${clinicId}:${step}`;
      if (reserved.has(k)) return null;
      reserved.add(k);
      return `m-${k}`;
    },
    send: async ({ to }) => { await Promise.resolve(); sent.push(to); return { id: `r-${sent.length}` }; },
    markSent: async () => {},
    markFailed: async () => {},
    markSuppressed: async (c) => { suppressed.push(c.id); },
    llm: async () => 'Vi tu ficha en Puebla.',
    signupUrl: 'https://app.iaeva.com/signup',
    unsubscribeUrl: (id) => `https://app.iaeva.com/api/prospect/unsubscribe?t=${id}`,
    rand: () => 0.5,
  };
  return { deps, sent, suppressed };
}

const now = new Date('2026-12-20T15:00:00Z');

describe('runSendCycle', () => {
  it('el primer día envía como máximo 20', async () => {
    const { deps, sent } = store(Array.from({ length: 30 }, (_, i) => clinic(`c${i}`)));
    const r = await runSendCycle(now, deps);
    expect(r.sent).toBe(20);
    expect(sent.length).toBe(20);
  });

  it('dos ciclos a la vez no envían dos veces a la misma clínica', async () => {
    const { deps, sent } = store([clinic('a'), clinic('b')]);
    await Promise.all([runSendCycle(now, deps), runSendCycle(now, deps)]);
    expect(sent.sort()).toEqual(['info@a.mx', 'info@b.mx']);
  });

  it('con la pausa automática no envía nada', async () => {
    const { deps, sent } = store([clinic('a')]);
    deps.last24h = async () => ({ sent: 100, bounced: 9, complained: 0 });
    expect(await runSendCycle(now, deps)).toMatchObject({ sent: 0, paused: 'bounces' });
    expect(sent).toEqual([]);
  });

  it('con el tope de gasto agotado no envía', async () => {
    const { deps, sent } = store([clinic('a')]);
    deps.monthSpend = async () => 100;
    expect((await runSendCycle(now, deps)).paused).toBe('budget');
    expect(sent).toEqual([]);
  });

  it('una clínica dada de baja después de entrar en cola no recibe nada y queda suprimida', async () => {
    const { deps, sent, suppressed } = store([clinic('a')]);
    deps.suppression = async () => ({ emails: new Set(), emailDomains: new Set(), webDomains: new Set(['a.mx']) });
    await runSendCycle(now, deps);
    expect(sent).toEqual([]);
    expect(suppressed).toEqual(['a']);
  });

  it('España nunca recibe, aunque llegue a la cola', async () => {
    const { deps, sent } = store([clinic('a', { country: 'ES' })]);
    deps.enabledCountries = ['ES', 'MX'];
    await runSendCycle(now, deps);
    expect(sent).toEqual([]);
  });

  it('el email lleva la cabecera de baja de un clic', async () => {
    const { deps } = store([clinic('a')]);
    const headers: Array<Record<string, string>> = [];
    deps.send = async (m) => { headers.push(m.headers); return { id: 'r1' }; };
    await runSendCycle(now, deps);
    expect(headers[0]['List-Unsubscribe']).toBe('<https://app.iaeva.com/api/prospect/unsubscribe?t=a>');
    expect(headers[0]['List-Unsubscribe-Post']).toBe('List-Unsubscribe=One-Click');
  });

  it('si el envío falla, marca el mensaje como fallido y sigue con el resto', async () => {
    const { deps, sent } = store([clinic('a'), clinic('b')]);
    const failed: string[] = [];
    const realSend = deps.send;
    deps.send = async (m) => { if (m.to === 'info@a.mx') throw new Error('rechazado'); return realSend(m); };
    deps.markFailed = async (id) => { failed.push(id); };
    const r = await runSendCycle(now, deps);
    expect(failed).toEqual(['m-a:1']);
    expect(sent).toEqual(['info@b.mx']);
    expect(r.failed).toBe(1);
  });

  it('un fallo aplaza la clínica 2 h para reintentar (no la deja bloqueando la cola)', async () => {
    const { deps } = store([clinic('a')]);
    deps.send = async () => { throw new Error('429'); };
    const calls: Array<{ id: string; clinicId: string; retryAt: Date }> = [];
    deps.markFailed = async (id, f) => { calls.push({ id, clinicId: f.clinic.id, retryAt: f.retryAt }); };
    await runSendCycle(now, deps);
    expect(calls).toEqual([{ id: 'm-a:1', clinicId: 'a', retryAt: new Date(now.getTime() + 2 * 3_600_000) }]);
  });

  it('si la configuración no permite firmar la baja, no envía nada y lo dice', async () => {
    const { deps, sent } = store([clinic('a')]);
    deps.unsubscribeUrl = () => { throw new Error('PROSPECTING_SECRET no está configurado'); };
    await expect(runSendCycle(now, deps)).rejects.toThrow('PROSPECTING_SECRET');
    expect(sent).toEqual([]);
  });
});

describe('control desde el panel', () => {
  it('el tope diario del panel limita el calentamiento', async () => {
    const { deps, sent } = store(Array.from({ length: 30 }, (_, i) => clinic(`c${i}`)));
    deps.dailyCapMax = 5;
    await runSendCycle(now, deps);
    expect(sent.length).toBe(5);
  });

  it('la pausa automática por rebotes avisa con el motivo para dejar el motor en pausa', async () => {
    const { deps, sent } = store([clinic('a')]);
    deps.last24h = async () => ({ sent: 100, bounced: 9, complained: 0 });
    const pauses: unknown[] = [];
    deps.onAutoPause = async (reason, stats) => { pauses.push({ reason, stats }); };
    const r = await runSendCycle(now, deps);
    expect(r.paused).toBe('bounces');
    expect(pauses).toEqual([{ reason: 'bounces', stats: { sent: 100, bounced: 9, complained: 0 } }]);
    expect(sent).toEqual([]);
  });
});

describe('applyResendEvent', () => {
  function rec() {
    const calls: string[] = [];
    return {
      calls,
      deps: {
        markStatus: async (resendId: string, status: string) => { calls.push(`${status}:${resendId}`); return { clinicId: 'c1', email: 'info@a.mx', webDomain: 'a.mx' }; },
        suppress: async (kind: string, value: string) => { calls.push(`suppress:${kind}:${value}`); },
        setClinicSuppressed: async (id: string) => { calls.push(`clinic:${id}`); },
      },
    };
  }
  it('un rebote suprime el email', async () => {
    const r = rec();
    await applyResendEvent({ type: 'email.bounced', data: { email_id: 'r1' } }, r.deps);
    expect(r.calls).toEqual(['BOUNCED:r1', 'suppress:EMAIL:info@a.mx', 'clinic:c1']);
  });
  it('una queja suprime email, dominio del email y web', async () => {
    const r = rec();
    await applyResendEvent({ type: 'email.complained', data: { email_id: 'r1' } }, r.deps);
    expect(r.calls).toEqual(['COMPLAINED:r1', 'suppress:EMAIL:info@a.mx', 'suppress:EMAIL_DOMAIN:a.mx', 'suppress:WEB_DOMAIN:a.mx', 'clinic:c1']);
  });
  it('ignora otros eventos', async () => {
    const r = rec();
    await applyResendEvent({ type: 'email.delivered', data: { email_id: 'r1' } }, r.deps);
    expect(r.calls).toEqual([]);
  });
});
