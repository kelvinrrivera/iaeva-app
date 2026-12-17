/**
 * Auth Middleware Tests
 *
 * Tests for authorization middleware functionality.
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';

// Mock dependencies before importing
vi.mock('@/lib/db', () => ({
  prisma: {
    membership: {
      findFirst: vi.fn(),
      // `requireAuth` resuelve el tenant vía `resolveTenant`, que usa findMany para
      // considerar TODAS las membresías activas en lugar de "la primera" (ver DEF-004).
      findMany: vi.fn(),
    },
    user: {
      findUnique: vi.fn(),
    },
  },
}));

vi.mock('@/lib/supabase/server', () => ({
  createRouteHandlerClient: vi.fn(() => Promise.resolve({
    auth: {
      getClaims: vi.fn(),
    },
  })),
}));

// requireAuth lee la cookie de la clínica activa (E2E-H5).
vi.mock('next/headers', () => ({ cookies: async () => ({ get: () => undefined, getAll: () => [], set: () => {} }) }));

import { requireAuth, requireRole, requireShopAccess } from '@/lib/auth-middleware';
import { prisma } from '@/lib/db';
import { createRouteHandlerClient } from '@/lib/supabase/server';

describe('requireAuth', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('should return user when valid token is provided', async () => {
    const mockUser = {
      id: 'user_123',
      email: 'test@example.com',
      user_metadata: {
        name: 'Test User',
      },
    };

    const mockCookieStore = {
      get: vi.fn(),
    };

    const mockRequest = {
      cookies: mockCookieStore,
      nextUrl: new URL('http://localhost:3000/api/test'),
    } as any;

    const mockSupabase = {
      auth: {
        getClaims: vi.fn().mockResolvedValue({ data: { claims: { sub: mockUser.id, email: mockUser.email, user_metadata: mockUser.user_metadata } }, error: null }),
      },
    };

    (createRouteHandlerClient as any).mockResolvedValue(mockSupabase);
    (prisma.membership.findMany as any).mockResolvedValue([{
      id: 'membership_test',
      shopId: 'shop_123',
      role: 'PROFESSIONAL',    }]);

    const user = await requireAuth(mockRequest);

    expect(user).toBeDefined();
    expect(user.id).toBe('user_123');
  });

  it('should throw error when no token is provided', async () => {
    const mockCookieStore = {
      get: vi.fn(),
    };

    const mockRequest = {
      cookies: mockCookieStore,
      nextUrl: new URL('http://localhost:3000/api/test'),
    } as any;

    const mockSupabase = {
      auth: {
        getClaims: vi.fn().mockResolvedValue({ data: { claims: null }, error: null }),
      },
    };

    (createRouteHandlerClient as any).mockResolvedValue(mockSupabase);

    await expect(requireAuth(mockRequest)).rejects.toThrow('Unauthorized');
  });
});

describe('requireRole', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('should return user when user has required role', async () => {
    const mockUser = {
      id: 'user_123',
      email: 'test@example.com',
      user_metadata: {
        name: 'Test User',
      },
    };

    const mockCookieStore = {
      get: vi.fn(),
    };

    const mockRequest = {
      cookies: mockCookieStore,
      nextUrl: new URL('http://localhost:3000/api/test'),
    } as any;

    const mockSupabase = {
      auth: {
        getClaims: vi.fn().mockResolvedValue({ data: { claims: { sub: mockUser.id, email: mockUser.email, user_metadata: mockUser.user_metadata } }, error: null }),
      },
    };

    (createRouteHandlerClient as any).mockResolvedValue(mockSupabase);
    (prisma.membership.findMany as any).mockResolvedValue([{
      id: 'membership_test',
      shopId: 'shop_123',
      role: 'ORG_ADMIN',    }]);

    const user = await requireRole(mockRequest, ['ORG_ADMIN']);

    expect(user).toBeDefined();
    expect(user.id).toBe('user_123');
  });

  it('should throw error when user does not have required role', async () => {
    const mockUser = {
      id: 'user_123',
      email: 'test@example.com',
      user_metadata: {
        name: 'Test User',
      },
    };

    const mockCookieStore = {
      get: vi.fn(),
    };

    const mockRequest = {
      cookies: mockCookieStore,
      nextUrl: new URL('http://localhost:3000/api/test'),
    } as any;

    const mockSupabase = {
      auth: {
        getClaims: vi.fn().mockResolvedValue({ data: { claims: { sub: mockUser.id, email: mockUser.email, user_metadata: mockUser.user_metadata } }, error: null }),
      },
    };

    (createRouteHandlerClient as any).mockResolvedValue(mockSupabase);
    (prisma.membership.findMany as any).mockResolvedValue([{
      id: 'membership_test',
      shopId: 'shop_123',
      role: 'PROFESSIONAL',    }]);

    await expect(requireRole(mockRequest, ['ORG_ADMIN'])).rejects.toThrow('Forbidden');
  });
});

describe('requireShopAccess', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('should return user when user has access to shop', async () => {
    const mockUser = {
      id: 'user_123',
      email: 'test@example.com',
      user_metadata: {
        name: 'Test User',
      },
    };

    const mockCookieStore = {
      get: vi.fn(),
    };

    const mockRequest = {
      cookies: mockCookieStore,
      nextUrl: new URL('http://localhost:3000/api/test'),
    } as any;

    const mockSupabase = {
      auth: {
        getClaims: vi.fn().mockResolvedValue({ data: { claims: { sub: mockUser.id, email: mockUser.email, user_metadata: mockUser.user_metadata } }, error: null }),
      },
    };

    (createRouteHandlerClient as any).mockResolvedValue(mockSupabase);
    (prisma.membership.findMany as any).mockResolvedValue([{
      id: 'membership_test',
      userId: 'user_123',
      shopId: 'shop_123',
    }]);
    // `requireShopAccess` comprueba además la membresía ACTIVE del shop solicitado.
    (prisma.membership.findFirst as any).mockResolvedValue({
      id: 'membership_test',
      userId: 'user_123',
      shopId: 'shop_123',
      status: 'ACTIVE',
    });

    const user = await requireShopAccess(mockRequest, 'shop_123');

    expect(user).toBeDefined();
    expect(user.id).toBe('user_123');
  });

  it('should throw error when user does not have access to shop', async () => {
    const mockUser = {
      id: 'user_123',
      email: 'test@example.com',
      user_metadata: {
        name: 'Test User',
      },
    };

    const mockCookieStore = {
      get: vi.fn(),
    };

    const mockRequest = {
      cookies: mockCookieStore,
      nextUrl: new URL('http://localhost:3000/api/test'),
    } as any;

    const mockSupabase = {
      auth: {
        getClaims: vi.fn().mockResolvedValue({ data: { claims: { sub: mockUser.id, email: mockUser.email, user_metadata: mockUser.user_metadata } }, error: null }),
      },
    };

    (createRouteHandlerClient as any).mockResolvedValue(mockSupabase);
    (prisma.membership.findMany as any).mockResolvedValue([]);
    // Sin esto, `findFirst` conservaría el valor del test anterior y la comprobación de
    // acceso pasaría: el test daría verde sin ejercitar el rechazo.
    (prisma.membership.findFirst as any).mockResolvedValue(null);

    await expect(requireShopAccess(mockRequest, 'shop_123')).rejects.toThrow('Forbidden');
  });
});
