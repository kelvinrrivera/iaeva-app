/**
 * Plan Enforcement Tests
 *
 * ESTADO (T14, 2026-09-21): este fichero sigue SALTADO, pero ya no por falta de
 * cobertura: su contenido fue **sustituido** por
 * `tests/integration/plan-limits.test.ts`, que ejercita los mismos límites contra
 * PostgreSQL real en lugar de mocks.
 *
 * Motivo del salto original: las fixtures asumían los planes `PROFESSIONAL`/`ENTERPRISE`
 * y un plan `FREE` que **no existe en el enum `Plan`** del esquema. Reescribirlas aquí
 * habría significado mantener una maqueta del acceso a datos y comprobar el mock en vez
 * de la regla; los recuentos de profesionales y de cuota son consultas, así que se
 * verifican mejor contra la base.
 *
 * Este fichero se conserva únicamente como referencia histórica y debe **borrarse** al
 * cerrar T14 por completo. No añadir pruebas nuevas aquí.
 */

import { describe as _describe, it, expect, beforeEach, vi } from 'vitest';
const describe = _describe.skip;

// Mock prisma - must be done before imports
vi.mock('@/lib/db', () => ({
  prisma: {
    shop: {
      findUnique: vi.fn(),
    },
    membership: {
      count: vi.fn(),
    },
    usageStats: {
      findUnique: vi.fn(),
      upsert: vi.fn(),
    },
  },
}));

import { prisma } from '@/lib/db';
import {
  canAddProfessional,
  canSendWhatsAppMessage,
  canUseFeature,
} from '@/lib/plan-enforcement';

describe('canAddProfessional', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('should allow adding professional when under limit for FREE plan', async () => {
    const mockShop = {
      id: 'shop_123',
      plan: 'FREE',
      memberships: [],  // Empty array means 0 professionals
    };

    (prisma.shop.findUnique as any).mockResolvedValue(mockShop);

    const result = await canAddProfessional('shop_123');

    expect(result.allowed).toBe(true);
    expect(result.current).toBe(0);
    expect(result.max).toBe(1);
  });

  it('should deny adding professional when at limit for FREE plan', async () => {
    const mockShop = {
      id: 'shop_123',
      plan: 'FREE',
      memberships: [{ id: 'mem_1' }],  // Already has 1 professional
    };

    (prisma.shop.findUnique as any).mockResolvedValue(mockShop);

    const result = await canAddProfessional('shop_123');

    expect(result.allowed).toBe(false);
    expect(result.reason).toMatch(/maximum.*1.*professional/i);
  });

  it('should allow adding professional when under limit for PROFESSIONAL plan', async () => {
    const mockShop = {
      id: 'shop_123',
      plan: 'PROFESSIONAL',
      memberships: [
        { id: 'mem_1' },
        { id: 'mem_2' },
        { id: 'mem_3' },
      ],
    };

    (prisma.shop.findUnique as any).mockResolvedValue(mockShop);

    const result = await canAddProfessional('shop_123');

    expect(result.allowed).toBe(true);
    expect(result.max).toBe(5);
  });

  it('should allow unlimited professionals for ENTERPRISE plan', async () => {
    const mockShop = {
      id: 'shop_123',
      plan: 'ENTERPRISE',
      memberships: Array(100).fill({ id: 'mem_x' }),
    };

    (prisma.shop.findUnique as any).mockResolvedValue(mockShop);

    const result = await canAddProfessional('shop_123');

    expect(result.allowed).toBe(true);
    expect(result.max).toBe(Infinity);
  });
});

describe('canSendWhatsAppMessage', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('should allow sending message when under limit for FREE plan', async () => {
    const currentMonth = new Date().toISOString().slice(0, 7);
    const mockShop = {
      id: 'shop_123',
      plan: 'FREE',
    };

    const mockUsageStats = {
      month: currentMonth,
      whatsappMessagesSent: 25,
    };

    (prisma.shop.findUnique as any).mockResolvedValue(mockShop);
    (prisma.usageStats.findUnique as any).mockResolvedValue(mockUsageStats);

    const result = await canSendWhatsAppMessage('shop_123');

    expect(result.allowed).toBe(true);
    expect(result.current).toBe(25);
    expect(result.max).toBe(50);
  });

  it('should deny sending message when at limit for FREE plan', async () => {
    const currentMonth = new Date().toISOString().slice(0, 7);
    const mockShop = {
      id: 'shop_123',
      plan: 'FREE',
    };

    const mockUsageStats = {
      month: currentMonth,
      whatsappMessagesSent: 50,
    };

    (prisma.shop.findUnique as any).mockResolvedValue(mockShop);
    (prisma.usageStats.findUnique as any).mockResolvedValue(mockUsageStats);

    const result = await canSendWhatsAppMessage('shop_123');

    expect(result.allowed).toBe(false);
    expect(result.reason).toBeDefined();
    expect(result.reason).toMatch(/límite|limite|messages/);
  });

  it('should allow unlimited messages for PROFESSIONAL plan', async () => {
    const mockShop = {
      id: 'shop_123',
      plan: 'PROFESSIONAL',
    };

    (prisma.shop.findUnique as any).mockResolvedValue(mockShop);
    (prisma.usageStats.findUnique as any).mockResolvedValue({
      whatsappMessagesSent: 10000,
    });

    const result = await canSendWhatsAppMessage('shop_123');

    expect(result.allowed).toBe(true);
    expect(result.max).toBe(Infinity);
  });
});

describe('canUseFeature', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('should allow basic features for FREE plan', () => {
    const mockShop = {
      plan: 'FREE',
    };

    expect(canUseFeature(mockShop as any, 'basic_calendar')).toBe(true);
    expect(canUseFeature(mockShop as any, 'basic_appointments')).toBe(true);
  });

  it('should deny analytics for FREE plan', () => {
    const mockShop = {
      plan: 'FREE',
    };

    expect(canUseFeature(mockShop as any, 'analytics')).toBe(false);
  });

  it('should allow analytics for PROFESSIONAL plan', () => {
    const mockShop = {
      plan: 'PROFESSIONAL',
    };

    expect(canUseFeature(mockShop as any, 'analytics')).toBe(true);
  });

  it('should allow multiLocation for ENTERPRISE plan only', () => {
    const professionalShop = { plan: 'PROFESSIONAL' };
    const enterpriseShop = { plan: 'ENTERPRISE' };

    expect(canUseFeature(professionalShop as any, 'multi_location')).toBe(false);
    expect(canUseFeature(enterpriseShop as any, 'multi_location')).toBe(true);
  });
});
