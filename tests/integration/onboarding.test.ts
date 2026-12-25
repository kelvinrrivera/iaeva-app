/**
 * T09 — Alta de clínica transaccional y reanudable.
 *
 * El defecto más grave que corrige: **el cliente elegía su propio plan**.
 *
 * ```ts
 * plan: z.enum(['SOLO', 'TEAM', 'BUSINESS']).default('TEAM'),
 * data: { plan: validatedData.plan }
 * ```
 *
 * No hacía falta manipular nada: bastaba con enviar el JSON con `plan: "BUSINESS"` para
 * darse de alta con el plan más caro sin pagar.
 *
 * Y el segundo, más silencioso: `deleteMany` del catálogo. Volver a pasar por el alta
 * borraba todos los servicios y los recreaba, dejando las citas ya agendadas apuntando a
 * servicios que dejaron de existir.
 */

import { SELECTABLE_SHOP_TYPES } from '@/lib/constants/shop-types';
import { defaultServicesFor } from '@/lib/constants/service-catalog';
import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import { execFileSync } from 'node:child_process';
import type { PrismaClient } from '@prisma/client';
import {
  createEphemeralDatabase,
  createTestPrismaClient,
  neutraliseProviderCredentials,
  type EphemeralDatabase,
} from './setup';
import { completeOnboarding, type OnboardingDraft } from '@/lib/onboarding/service';

let db: EphemeralDatabase;
let prisma: PrismaClient;
let disconnect: () => Promise<void>;

beforeAll(async () => {
  neutraliseProviderCredentials();
  db = createEphemeralDatabase();
  execFileSync('npx', ['prisma', 'migrate', 'deploy'], {
    env: { ...process.env, DATABASE_URL: db.url, DIRECT_URL: db.url },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  ({ prisma, disconnect } = createTestPrismaClient(db.url));
});

afterAll(async () => {
  await disconnect?.();
  db?.drop();
});

beforeEach(async () => {
  await prisma.appointment.deleteMany({});
  await prisma.service.deleteMany({});
  await prisma.professional.deleteMany({});
  await prisma.membership.deleteMany({});
  await prisma.shop.deleteMany({});
  await prisma.user.deleteMany({});
});

const ctx = (id = 'user_1') => ({
  userId: id, email: `${id}@ejemplo.test`, phone: null, name: 'Titular',
});

const draft = (over: Partial<OnboardingDraft> = {}): OnboardingDraft => ({
  shopName: 'Clínica Nueva',
  shopType: 'DENTAL_CLINIC',
  country: 'DO',
  currency: 'DOP',
  timezone: 'America/Santo_Domingo',
  services: [
    { name: 'Consulta', type: 'CONSULTATION', price: 60, duration: 30 },
    { name: 'Limpieza', type: 'CLEANING', price: 40, duration: 45 },
  ],
  team: [{ name: 'Dra. Pérez' }],
  ...over,
});

describe('T09 — el cliente NO elige su plan', () => {
  it('un plan enviado en el borrador no se aplica', async () => {
    // El defecto: bastaba con enviar el JSON para darse de alta con BUSINESS.
    const r = await completeOnboarding(prisma, ctx(), draft({
      requestedPlan: 'BUSINESS',
    }));

    const shop = await prisma.shop.findUniqueOrThrow({ where: { id: r.shopId } });
    expect(shop.plan).not.toBe('BUSINESS');
  });

  it('se guarda como intención, no como permiso', async () => {
    const r = await completeOnboarding(prisma, ctx(), draft({
      requestedPlan: 'BUSINESS',
    }));

    const shop = await prisma.shop.findUniqueOrThrow({ where: { id: r.shopId } });
    // El flujo de pago necesita saber qué quería; eso no le da acceso.
    expect(shop.requestedPlan).toBe('BUSINESS');
  });

  it('sin plan solicitado, el efectivo sigue siendo el de por defecto', async () => {
    const r = await completeOnboarding(prisma, ctx(), draft());
    const shop = await prisma.shop.findUniqueOrThrow({ where: { id: r.shopId } });
    expect(shop.requestedPlan).toBeNull();
  });
});

describe('especialidades del alta', () => {
  it.each([...SELECTABLE_SHOP_TYPES])('la base de datos acepta %s con sus servicios sin precio', async (shopType) => {
    const services = defaultServicesFor(shopType, 'EUR').map((s) => ({ ...s, type: s.type! }));
    const r = await completeOnboarding(prisma, ctx(), draft({ shopType, currency: 'EUR', country: 'ES', timezone: 'Europe/Madrid', services }));
    const shop = await prisma.shop.findUniqueOrThrow({ where: { id: r.shopId }, include: { services: true } });
    expect(shop.shopType).toBe(shopType);
    expect(shop.services).toHaveLength(4);
    expect(shop.services.every((s) => s.priceMinor === 0)).toBe(true);
  });
});

describe('T09 — el catálogo no se borra y recrea', () => {
  it('repetir el alta conserva los identificadores de servicio', async () => {
    const r1 = await completeOnboarding(prisma, ctx(), draft());
    const antes = await prisma.service.findMany({
      where: { shopId: r1.shopId }, orderBy: { name: 'asc' },
    });

    await completeOnboarding(prisma, ctx(), draft());
    const despues = await prisma.service.findMany({
      where: { shopId: r1.shopId }, orderBy: { name: 'asc' },
    });

    // Mismos ids: las citas que apunten a ellos siguen siendo válidas.
    expect(despues.map((s) => s.id)).toEqual(antes.map((s) => s.id));
  });

  it('un servicio con citas NUNCA se borra', async () => {
    // El caso que motiva la corrección: borrar dejaría la cita huérfana y con ella el
    // registro económico.
    const r = await completeOnboarding(prisma, ctx(), draft());
    const servicio = await prisma.service.findFirstOrThrow({ where: { shopId: r.shopId } });
    const pro = await prisma.professional.findFirstOrThrow({ where: { shopId: r.shopId } });

    await prisma.appointment.create({
      data: {
        shopId: r.shopId, professionalId: pro.id, serviceId: servicio.id,
        clientName: 'Paciente', clientWhatsApp: '+18095551234',
        startTime: new Date('2026-12-01T10:00:00Z'),
        endTime: new Date('2026-12-01T10:30:00Z'),
        status: 'SCHEDULED',
      },
    });

    // Se vuelve a pasar por el alta sin ese servicio en la lista.
    await completeOnboarding(prisma, ctx(), draft({
      services: [{ name: 'Otro servicio', type: 'CONSULTATION', price: 50, duration: 30 }],
    }));

    const sigue = await prisma.service.findUnique({ where: { id: servicio.id } });
    expect(sigue).not.toBeNull();
    // Retirado del catálogo, pero la cita sigue pudiendo decir qué servicio fue.
    expect(sigue!.isActive).toBe(false);

    const cita = await prisma.appointment.findFirst({ where: { serviceId: servicio.id } });
    expect(cita).not.toBeNull();
  });

  it('un servicio retirado se desactiva, no desaparece', async () => {
    const r = await completeOnboarding(prisma, ctx(), draft());
    const r2 = await completeOnboarding(prisma, ctx(), draft({
      services: [{ name: 'Consulta', type: 'CONSULTATION', price: 60, duration: 30 }],
    }));

    expect(r2.servicesDeactivated).toBe(1);
    expect(await prisma.service.count({ where: { shopId: r.shopId } })).toBe(2);
    expect(await prisma.service.count({
      where: { shopId: r.shopId, isActive: true },
    })).toBe(1);
  });

  it('un servicio nuevo se añade sin tocar los existentes', async () => {
    const r = await completeOnboarding(prisma, ctx(), draft());
    const r2 = await completeOnboarding(prisma, ctx(), draft({
      services: [
        ...draft().services,
        { name: 'Blanqueamiento', type: 'TREATMENT', price: 120, duration: 60 },
      ],
    }));

    expect(r2.servicesCreated).toBe(1);
    expect(r2.servicesUpdated).toBe(2);
    expect(r2.servicesDeactivated).toBe(0);
  });

  it('cambiar el precio actualiza, no duplica', async () => {
    const r = await completeOnboarding(prisma, ctx(), draft());
    await completeOnboarding(prisma, ctx(), draft({
      services: [
        { name: 'Consulta', type: 'CONSULTATION', price: 75, duration: 30 },
        { name: 'Limpieza', type: 'CLEANING', price: 40, duration: 45 },
      ],
    }));

    const consulta = await prisma.service.findFirstOrThrow({
      where: { shopId: r.shopId, name: 'Consulta' },
    });
    expect(consulta.priceMinor).toBe(7500);
    expect(await prisma.service.count({ where: { shopId: r.shopId } })).toBe(2);
  });
});

describe('T09 — doble clic y reanudación', () => {
  it('dos altas seguidas no crean dos clínicas', async () => {
    const r1 = await completeOnboarding(prisma, ctx(), draft());
    const r2 = await completeOnboarding(prisma, ctx(), draft());

    expect(r2.shopId).toBe(r1.shopId);
    expect(r1.created).toBe(true);
    expect(r2.created).toBe(false);
    expect(await prisma.shop.count()).toBe(1);
  });

  it('no duplica el equipo al repetir', async () => {
    const r = await completeOnboarding(prisma, ctx(), draft());
    await completeOnboarding(prisma, ctx(), draft());

    expect(await prisma.professional.count({ where: { shopId: r.shopId } })).toBe(1);
  });

  it('no crea una segunda membresía', async () => {
    await completeOnboarding(prisma, ctx(), draft());
    await completeOnboarding(prisma, ctx(), draft());

    expect(await prisma.membership.count({ where: { userId: 'user_1' } })).toBe(1);
  });
});

describe('T09 — sin teléfono no es cadena vacía', () => {
  it('dos usuarios sin teléfono no colisionan', async () => {
    // `phoneNumber: user.phone || ''` hacía que el segundo chocara con el primero, porque
    // la cadena vacía es un valor y el campo es único.
    await completeOnboarding(prisma, ctx('user_1'), draft());
    await completeOnboarding(prisma, ctx('user_2'), draft({ shopName: 'Clínica Dos' }));

    expect(await prisma.user.count()).toBe(2);
    const telefonos = (await prisma.user.findMany({ select: { phoneNumber: true } }))
      .map((u) => u.phoneNumber);
    // Ninguno es cadena vacía.
    expect(telefonos.filter((t) => t === '')).toHaveLength(0);
  });
});

describe('T09 — todo o nada', () => {
  it('un borrador inválido no deja la clínica a medias', async () => {
    await expect(
      completeOnboarding(prisma, ctx(), draft({
        services: [{ name: 'X', type: 'TIPO_INVENTADO', price: 10, duration: 30 }],
      })),
    ).rejects.toThrow();

    // La transacción revierte: ni clínica, ni membresía, ni usuario huérfano.
    expect(await prisma.shop.count()).toBe(0);
    expect(await prisma.membership.count()).toBe(0);
  });
});

describe('T09 — pasos pendientes', () => {
  it('conectar WhatsApp siempre queda pendiente al terminar', async () => {
    // Exige pasar por Meta: el alta no puede darlo por hecho.
    const r = await completeOnboarding(prisma, ctx(), draft());
    expect(r.pendingSteps).toContain('connect_whatsapp');
  });

  it('sin servicios ni equipo, ambos figuran', async () => {
    const r = await completeOnboarding(prisma, ctx(), draft({ services: [], team: [] }));
    expect(r.pendingSteps).toContain('add_services');
    expect(r.pendingSteps).toContain('add_team');
  });
});
