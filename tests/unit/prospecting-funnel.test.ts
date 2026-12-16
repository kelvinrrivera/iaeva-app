import { describe, expect, it } from 'vitest';
import { buildFunnel, type FunnelRow } from '@/lib/prospecting/funnel';

const row = (over: Partial<FunnelRow>): FunnelRow => ({
  clinicId: 'a', country: 'MX', category: 'dentist', variant: 'recordatorios-v1', status: 'IN_SEQUENCE',
  direction: null, whatsappConnected: false, ...over,
});

describe('buildFunnel', () => {
  it('suma por país, categoría y variante sin contar dos veces una clínica con varios mensajes', () => {
    const rows: FunnelRow[] = [
      row({ clinicId: 'a', direction: 'OUT' }),
      row({ clinicId: 'a', direction: 'OUT' }),
      row({ clinicId: 'a', direction: 'IN', status: 'REPLIED' }),
      row({ clinicId: 'b', status: 'PAYING', direction: 'OUT', whatsappConnected: true }),
      row({ clinicId: 'c', status: 'INELIGIBLE', variant: null }),
      row({ clinicId: 'd', country: 'CO', status: 'TRIAL', direction: 'OUT' }),
    ];
    const f = buildFunnel(rows);
    const mx = f.find((r) => r.key === 'MX · dentist · recordatorios-v1')!;
    expect(mx).toMatchObject({ discovered: 2, eligible: 2, sent: 2, replied: 1, trials: 1, whatsappConnected: 1, paying: 1 });
    expect(f.find((r) => r.key === 'MX · dentist · sin variante')).toMatchObject({ discovered: 1, eligible: 0, sent: 0 });
    expect(f.find((r) => r.key === 'CO · dentist · recordatorios-v1')).toMatchObject({ discovered: 1, sent: 1, trials: 1, paying: 0 });
  });

  it('una clínica cuya fila de estado llega con status REPLIED cuenta como respondida aunque falte la fila IN', () => {
    const f = buildFunnel([row({ clinicId: 'x', status: 'REPLIED', direction: 'OUT' })]);
    expect(f[0].replied).toBe(1);
  });

  it('ordena por clínicas de pago y después por envíos', () => {
    const f = buildFunnel([
      row({ clinicId: 'a', country: 'AR', direction: 'OUT' }),
      row({ clinicId: 'b', country: 'CL', status: 'PAYING', direction: 'OUT' }),
    ]);
    expect(f.map((r) => r.key.slice(0, 2))).toEqual(['CL', 'AR']);
  });
});
