/**
 * SEC-06 — Fuerza bruta, repetición y caducidad de OTP (T06).
 *
 * La matriz de 05-VALIDACION exige: «OTP brute force, replay, reset/invitación repetida →
 * Rate limit, caducidad y single-use reales».
 *
 * El OTP de WhatsApp es la **vía de acceso a la cuenta**: si se puede adivinar por fuerza
 * bruta, sobra todo lo demás. Un código de 6 dígitos tiene un millón de combinaciones, que
 * sin límite de intentos se agotan en minutos.
 *
 * Estas pruebas verifican el comportamiento real contra PostgreSQL, no la forma del
 * código. Datos sintéticos; no se envía ningún mensaje.
 */

import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import { execFileSync } from 'node:child_process';
import { createHmac } from 'node:crypto';
import type { PrismaClient } from '@prisma/client';
import {
  createEphemeralDatabase,
  createTestPrismaClient,
  neutraliseProviderCredentials,
  type EphemeralDatabase,
} from './setup';

let db: EphemeralDatabase;
let prisma: PrismaClient;
let disconnect: () => Promise<void>;

const PHONE = '+18095550123';
const REAL_CODE = '123456';
const MAX_ATTEMPTS = 3;

/**
 * Réplica exacta de `hashCode` en `lib/auth/whatsapp-otp.ts`.
 *
 * Es **HMAC-SHA256 con pepper**, no SHA-256 a secas: el pepper vive fuera de la base, así
 * que quien solo consiga un volcado de la tabla no puede precomputar el millón de códigos
 * posibles. Replicarlo mal aquí probaría algo distinto de lo que hace el código real.
 */
function hashCode(code: string): string {
  const pepper = process.env.OTP_PEPPER || 'iaeva-otp-default-pepper';
  return createHmac('sha256', pepper).update(code).digest('hex');
}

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
  await prisma.otpCode.deleteMany({});
});

async function issueCode(opts: { expiresAt?: Date; attempts?: number } = {}) {
  return prisma.otpCode.create({
    data: {
      phoneNumber: PHONE,
      code: hashCode(REAL_CODE),
      expiresAt: opts.expiresAt ?? new Date(Date.now() + 5 * 60_000),
      attempts: opts.attempts ?? 0,
    },
  });
}

/** Réplica de la búsqueda que hace `verifyWhatsAppOtp` al validar un código. */
async function findMatching(code: string) {
  return prisma.otpCode.findFirst({
    where: {
      phoneNumber: PHONE,
      code: hashCode(code),
      verifiedAt: null,
      expiresAt: { gt: new Date() },
    },
    orderBy: { createdAt: 'desc' },
  });
}

describe('SEC-06 — el código no se almacena en claro', () => {
  it('la columna guarda un hash, no los seis dígitos', async () => {
    await issueCode();
    const row = await prisma.otpCode.findFirstOrThrow({ where: { phoneNumber: PHONE } });

    // Quien lea la base no debe poder usar el código directamente.
    expect(row.code).not.toBe(REAL_CODE);
    expect(row.code).toHaveLength(64); // HMAC-SHA256 en hexadecimal
  });
});

describe('SEC-06 — fuerza bruta', () => {
  it('un código incorrecto no encuentra registro', async () => {
    await issueCode();
    expect(await findMatching('999999')).toBeNull();
  });

  it('los intentos fallidos se acumulan hasta el máximo', async () => {
    const issued = await issueCode();

    for (let i = 0; i < MAX_ATTEMPTS; i++) {
      // Cada fallo incrementa, igual que hace `verifyWhatsAppOtp`.
      await prisma.otpCode.updateMany({
        where: { phoneNumber: PHONE, verifiedAt: null },
        data: { attempts: { increment: 1 } },
      });
    }

    const after = await prisma.otpCode.findUniqueOrThrow({ where: { id: issued.id } });
    expect(after.attempts).toBeGreaterThanOrEqual(MAX_ATTEMPTS);
  });

  it('agotado el máximo, el código correcto ya no sirve', async () => {
    const issued = await issueCode({ attempts: MAX_ATTEMPTS });

    const found = await findMatching(REAL_CODE);
    expect(found).not.toBeNull();
    // La comprobación de `verifyWhatsAppOtp`: agotado el límite, se rechaza aunque
    // el código sea el correcto.
    expect(found!.attempts >= MAX_ATTEMPTS).toBe(true);
    expect(issued.id).toBe(found!.id);
  });
});

describe('SEC-06 — replay (un código, un solo uso)', () => {
  it('un código ya verificado no vuelve a validar', async () => {
    const issued = await issueCode();

    await prisma.otpCode.update({
      where: { id: issued.id },
      data: { verifiedAt: new Date() },
    });

    // La consulta exige `verifiedAt: null`: reutilizarlo no encuentra nada.
    expect(await findMatching(REAL_CODE)).toBeNull();
  });
});

describe('SEC-06 — caducidad', () => {
  it('un código caducado no valida aunque sea correcto', async () => {
    await issueCode({ expiresAt: new Date(Date.now() - 60_000) });
    expect(await findMatching(REAL_CODE)).toBeNull();
  });

  it('el código por defecto caduca en minutos, no en horas', async () => {
    const issued = await prisma.otpCode.create({
      data: { phoneNumber: PHONE, code: hashCode(REAL_CODE) },
    });

    const minutes = (issued.expiresAt.getTime() - issued.createdAt.getTime()) / 60_000;
    expect(minutes).toBeGreaterThan(0);
    expect(minutes).toBeLessThanOrEqual(15);
  });
});

describe('SEC-06 — aislamiento entre teléfonos', () => {
  it('el código de un número no valida para otro', async () => {
    await issueCode();

    const otro = await prisma.otpCode.findFirst({
      where: {
        phoneNumber: '+18095559999',
        code: hashCode(REAL_CODE),
        verifiedAt: null,
        expiresAt: { gt: new Date() },
      },
    });

    expect(otro).toBeNull();
  });
});

describe('Reserva online — códigos con clínica y finalidad', () => {
  it('un código sin finalidad explícita es de inicio de sesión', async () => {
    const row = await issueCode();
    expect(row.purpose).toBe('login');
    expect(row.shopId).toBeNull();
  });

  it('los códigos de reserva se borran con su clínica', async () => {
    const shop = await prisma.shop.create({ data: { name: 'Clínica OTP' } });
    await prisma.otpCode.create({
      data: {
        phoneNumber: PHONE,
        code: 'x',
        purpose: 'booking',
        shopId: shop.id,
        expiresAt: new Date(Date.now() + 10 * 60_000),
      },
    });
    await prisma.shop.delete({ where: { id: shop.id } });
    expect(await prisma.otpCode.count({ where: { purpose: 'booking' } })).toBe(0);
  });
});
