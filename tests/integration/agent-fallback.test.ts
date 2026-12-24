/**
 * El proveedor principal de IA cae: el paciente sigue atendido y nada se hace dos veces.
 */
import { describe, it, expect, beforeAll, afterAll, beforeEach, vi } from 'vitest';
import { execFileSync } from 'node:child_process';
import type { PrismaClient } from '@prisma/client';
import {
  createEphemeralDatabase, createTestPrismaClient, neutraliseProviderCredentials, type EphemeralDatabase,
} from './setup';

const h = vi.hoisted(() => ({
  db: null as any,
  calls: [] as string[],
  model: (async () => 'hola') as (id: string, tools: any) => Promise<string>,
}));
vi.mock('@/lib/database', () => ({ get db() { return h.db; } }));
vi.mock('ai', async (orig) => ({
  ...(await orig<typeof import('ai')>()),
  generateText: vi.fn(async ({ model, tools }: any) => {
    h.calls.push(model.modelId);
    return { text: await h.model(model.modelId, tools), steps: [] };
  }),
}));

let eph: EphemeralDatabase; let prisma: PrismaClient; let disconnect: () => Promise<void>;
let runAgent: typeof import('@/lib/whatsapp/agent/run')['runAgent'];
let shopId: string; let pro: string; let srv: string;
const phoneNumber = '34600000001';
const say = (extra = {}) => runAgent({ shopId, phoneNumber, clientName: 'Ana', message: 'quiero cita', ...extra });

beforeAll(async () => {
  neutraliseProviderCredentials();
  eph = createEphemeralDatabase();
  execFileSync('npx', ['prisma', 'migrate', 'deploy'], {
    env: { ...process.env, DATABASE_URL: eph.url, DIRECT_URL: eph.url }, stdio: ['ignore', 'pipe', 'pipe'],
  });
  ({ prisma, disconnect } = createTestPrismaClient(eph.url));
  h.db = prisma;
  ({ runAgent } = await import('@/lib/whatsapp/agent/run'));
  shopId = (await prisma.shop.create({ data: { name: 'Clínica Sol', country: 'ES', timezone: 'UTC', subscriptionStatus: 'ACTIVE' } as any })).id;
  pro = (await prisma.professional.create({ data: { shopId, name: 'Dra. Ana' } })).id;
  srv = (await prisma.service.create({ data: { shopId, name: 'Revisión', duration: 30, priceMinor: 5000, serviceType: 'CONSULTATION' } })).id;
  for (let d = 0; d < 7; d++) await prisma.shopAvailability.create({ data: { shopId, dayOfWeek: d, startTime: '00:00', endTime: '23:59' } });
});
afterAll(async () => { await disconnect?.(); eph?.drop(); });
beforeEach(async () => {
  h.calls = [];
  vi.stubEnv('AI_FALLBACK_MODEL', 'claude-haiku-5-5');
  vi.stubEnv('ANTHROPIC_API_KEY', 'clave-de-prueba');
  await prisma.appointment.deleteMany(); await prisma.chatHistory.deleteMany();
  await prisma.channelIncident.deleteMany(); await prisma.whatsAppConversation.deleteMany();
  await prisma.whatsAppConversation.create({ data: { shopId, phoneNumber, stateJson: JSON.stringify({ collected: { serviceId: srv, serviceName: 'Revisión', serviceConfirmedByClient: true, confirmShown: `${srv}|${pro}|${at().toISOString()}` } }) } });
});

const at = () => { const d = new Date(Date.now() + 3 * 86_400_000); d.setUTCHours(10, 0, 0, 0); return d; };
const book = async (tools: any) => {
  const d = at();
  return tools.create_appointment.execute({
    serviceId: srv, professionalId: pro, dateTime: d.toISOString().slice(0, 19), clientName: 'Ana Ruiz',
  });
};

describe('segundo proveedor', () => {
  it('contesta cuando el principal falla', async () => {
    h.model = async (id) => { if (id.startsWith('gpt')) throw new Error('503'); return 'Claro, ¿qué día?'; };
    const r = await say();
    expect(h.calls).toEqual(['gpt-5.4-mini', 'claude-haiku-5-5']);
    expect(r.message).toContain('Claro, ¿qué día?');
    expect(await prisma.channelIncident.count(), 'la clínica no está desatendida').toBe(0);
  });

  it('no se usa si no está activado a propósito, aunque exista la clave', async () => {
    vi.stubEnv('AI_FALLBACK_MODEL', '');
    h.model = async () => { throw new Error('503'); };
    const r = await say();
    expect(h.calls).toEqual(['gpt-5.4-mini']);
    expect(r.message).toMatch(/problema técnico/);
  });

  it('si la cita ya se guardó, no repite el turno: dice que está reservada', async () => {
    h.model = async (_id, tools) => {
      const r = await book(tools);
      expect(r.ok, JSON.stringify(r)).toBe(true);
      throw new Error('timeout');
    };
    const r = await say();
    expect(h.calls).toEqual(['gpt-5.4-mini']);
    expect(await prisma.appointment.count()).toBe(1);
    expect(r.message).toMatch(/ha quedado reservada/);
    expect(r.appointmentId).toBeTruthy();
  });

  it('una reserva rechazada no impide el segundo intento', async () => {
    h.model = async (id, tools) => {
      if (id.startsWith('gpt')) { await tools.create_appointment.execute({ serviceId: 'no-existe', professionalId: pro, dateTime: '2020-01-01T10:00:00', clientName: 'Ana' }); throw new Error('503'); }
      return 'Vamos a ello';
    };
    expect((await say()).message).toContain('Vamos a ello');
  });

  it('en modo de aprobación, el suplente no duplica lo propuesto', async () => {
    h.model = async (id, tools) => { await book(tools); if (id.startsWith('gpt')) throw new Error('503'); return 'Te la dejo lista'; };
    const r = await say({ supervised: { prior: null } });
    expect(r.draft?.actions ?? []).toHaveLength(1);
    expect(await prisma.appointment.count()).toBe(0);
  });
});
