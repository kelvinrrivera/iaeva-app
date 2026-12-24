/**
 * Invitaciones de equipo contra una base real: aceptación, límites del plan, email
 * vinculado, invitaciones caducadas o anuladas y dos aceptaciones simultáneas.
 */
import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import { execFileSync } from 'node:child_process';
import type { PrismaClient } from '@prisma/client';
import {
  createEphemeralDatabase,
  createTestPrismaClient,
  neutraliseProviderCredentials,
  type EphemeralDatabase,
} from './setup';
import {
  acceptInvitation,
  checkInvitation,
  generateInvitationCode,
  loadShopChannelFlags,
} from '@/lib/team/invitation-service';

let edb: EphemeralDatabase;
let prisma: PrismaClient;
let disconnect: () => Promise<void>;

beforeAll(async () => {
  neutraliseProviderCredentials();
  edb = createEphemeralDatabase();
  execFileSync('npx', ['prisma', 'migrate', 'deploy'], {
    env: { ...process.env, DATABASE_URL: edb.url, DIRECT_URL: edb.url },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  ({ prisma, disconnect } = createTestPrismaClient(edb.url));
});

afterAll(async () => {
  await disconnect?.();
  edb?.drop();
});

let shopId: string;
const NOW = new Date('2026-12-20T12:00:00Z');
const LATER = new Date('2026-12-22T12:00:00Z');

beforeEach(async () => {
  await prisma.professional.deleteMany({});
  await prisma.membership.deleteMany({});
  await prisma.invitation.deleteMany({});
  await prisma.whatsAppTemplate.deleteMany({});
  await prisma.shop.deleteMany({});
  await prisma.user.deleteMany({});
  shopId = (await prisma.shop.create({ data: { name: 'Clínica Sonrisas', plan: 'TEAM' } })).id;
  await prisma.user.createMany({
    data: [
      { id: 'owner', email: 'duena@ejemplo.test', name: 'Dueña' },
      { id: 'ana', email: 'ana@ejemplo.test', name: 'Ana Pérez' },
      { id: 'beto', email: 'beto@ejemplo.test', name: 'Beto' },
    ],
  });
  await prisma.membership.create({ data: { userId: 'owner', shopId, role: 'ORG_ADMIN' } });
});

const invite = (data: Partial<{ role: 'PROFESSIONAL' | 'TEAM_LEADER' | 'ORG_ADMIN'; email: string | null; expiresAt: Date; revokedAt: Date }> = {}) =>
  prisma.invitation.create({
    data: {
      code: generateInvitationCode(),
      shopId,
      role: data.role ?? 'PROFESSIONAL',
      email: data.email ?? null,
      name: 'Ana Pérez',
      expiresAt: data.expiresAt ?? LATER,
      revokedAt: data.revokedAt ?? null,
    },
  });

describe('acceptInvitation', () => {
  it('une al usuario con el rol de la invitación, le crea su ficha de profesional y marca la invitación', async () => {
    const inv = await invite({ role: 'TEAM_LEADER' });
    const r = await acceptInvitation(prisma, { code: inv.code, userId: 'ana', userEmail: 'ana@ejemplo.test', userName: 'Ana Pérez', now: NOW });
    expect(r).toMatchObject({ ok: true, shopId, shopName: 'Clínica Sonrisas', role: 'TEAM_LEADER' });

    const m = await prisma.membership.findFirst({ where: { userId: 'ana', shopId } });
    expect(m?.role).toBe('TEAM_LEADER');
    const prof = await prisma.professional.findFirst({ where: { userId: 'ana', shopId } });
    expect(prof?.name).toBe('Ana Pérez');
    const after = await prisma.invitation.findUnique({ where: { id: inv.id } });
    expect(after).toMatchObject({ isUsed: true, acceptedByUserId: 'ana' });
    // No se crea ninguna clínica nueva.
    expect(await prisma.shop.count()).toBe(1);
  });

  it('un administrador invitado no recibe ficha de profesional', async () => {
    const inv = await invite({ role: 'ORG_ADMIN' });
    const r = await acceptInvitation(prisma, { code: inv.code, userId: 'ana', userEmail: 'ana@ejemplo.test', now: NOW });
    expect(r.ok).toBe(true);
    expect(await prisma.professional.count({ where: { userId: 'ana' } })).toBe(0);
  });

  it('si la invitación tiene email, solo la acepta esa cuenta (sin distinguir mayúsculas)', async () => {
    const inv = await invite({ email: 'Ana@Ejemplo.test' });
    const wrong = await acceptInvitation(prisma, { code: inv.code, userId: 'beto', userEmail: 'beto@ejemplo.test', now: NOW });
    expect(wrong).toMatchObject({ ok: false, httpStatus: 403 });
    expect(await prisma.membership.count({ where: { userId: 'beto' } })).toBe(0);

    const right = await acceptInvitation(prisma, { code: inv.code, userId: 'ana', userEmail: 'ana@ejemplo.test', now: NOW });
    expect(right.ok).toBe(true);
  });

  it('rechaza invitaciones caducadas, anuladas, usadas o inexistentes sin escribir', async () => {
    const expired = await invite({ expiresAt: new Date('2026-12-20T11:00:00Z') });
    const revoked = await invite({ revokedAt: NOW });
    expect(await acceptInvitation(prisma, { code: expired.code, userId: 'ana', userEmail: 'ana@ejemplo.test', now: NOW })).toMatchObject({ ok: false, httpStatus: 410 });
    expect(await acceptInvitation(prisma, { code: revoked.code, userId: 'ana', userEmail: 'ana@ejemplo.test', now: NOW })).toMatchObject({ ok: false, httpStatus: 410 });
    expect(await acceptInvitation(prisma, { code: 'no-existe', userId: 'ana', now: NOW })).toMatchObject({ ok: false, httpStatus: 404 });
    expect(await prisma.membership.count({ where: { userId: 'ana' } })).toBe(0);

    const ok = await invite();
    await acceptInvitation(prisma, { code: ok.code, userId: 'ana', userEmail: 'ana@ejemplo.test', now: NOW });
    expect(await acceptInvitation(prisma, { code: ok.code, userId: 'beto', userEmail: 'beto@ejemplo.test', now: NOW })).toMatchObject({ ok: false, httpStatus: 410 });
  });

  it('quien ya es miembro recibe 409', async () => {
    const inv = await invite();
    expect(await acceptInvitation(prisma, { code: inv.code, userId: 'owner', userEmail: 'duena@ejemplo.test', now: NOW })).toMatchObject({ ok: false, httpStatus: 409 });
    expect((await prisma.invitation.findUnique({ where: { id: inv.id } }))?.isUsed).toBe(false);
  });

  it('respeta el límite de profesionales del plan (Consulta = 1)', async () => {
    await prisma.shop.update({ where: { id: shopId }, data: { plan: 'SOLO' } });
    await prisma.membership.create({ data: { userId: 'beto', shopId, role: 'PROFESSIONAL' } });
    const inv = await invite();
    expect(await acceptInvitation(prisma, { code: inv.code, userId: 'ana', userEmail: 'ana@ejemplo.test', now: NOW })).toMatchObject({ ok: false, httpStatus: 403 });
  });

  it('quien ya está en la agenda sin cuenta se vincula, no se duplica', async () => {
    const prof = await prisma.professional.create({ data: { shopId, name: 'Dra. Ana Perez' } });
    const inv = await invite();
    expect(await acceptInvitation(prisma, { code: inv.code, userId: 'ana', userEmail: 'ana@ejemplo.test', userName: 'Otro Nombre', now: NOW })).toMatchObject({ ok: true });
    expect(await prisma.professional.findMany({ where: { shopId }, select: { id: true, userId: true } })).toEqual([{ id: prof.id, userId: 'ana' }]);
  });

  it('con dos homónimos o uno que ya tiene cuenta no adivina: crea uno nuevo', async () => {
    await prisma.professional.createMany({ data: [{ shopId, name: 'Ana Pérez' }, { shopId, name: 'Dra. Ana Pérez' }] });
    const inv = await invite();
    await acceptInvitation(prisma, { code: inv.code, userId: 'ana', userEmail: 'ana@ejemplo.test', now: NOW });
    expect(await prisma.professional.count({ where: { shopId } })).toBe(3);
    expect(await prisma.professional.count({ where: { shopId, userId: null } })).toBe(2);
  });

  it('dos aceptaciones simultáneas del mismo enlace crean una sola membresía', async () => {
    const inv = await invite();
    const [a, b] = await Promise.all([
      acceptInvitation(prisma, { code: inv.code, userId: 'ana', userEmail: 'ana@ejemplo.test', now: NOW }),
      acceptInvitation(prisma, { code: inv.code, userId: 'beto', userEmail: 'beto@ejemplo.test', now: NOW }),
    ]);
    expect([a.ok, b.ok].filter(Boolean)).toHaveLength(1);
    expect(await prisma.membership.count({ where: { shopId, userId: { in: ['ana', 'beto'] } } })).toBe(1);
  });
});

describe('checkInvitation y canales', () => {
  it('checkInvitation devuelve la clínica de una invitación vigente', async () => {
    const inv = await invite();
    const r = await checkInvitation(prisma, inv.code, NOW);
    expect(r.ok && r.invitation.shop.name).toBe('Clínica Sonrisas');
  });

  it('el envío automático por WhatsApp solo cuenta como disponible con número conectado y plantilla aprobada', async () => {
    expect(await loadShopChannelFlags(prisma, shopId)).toMatchObject({ whatsappConnected: false, templateApproved: false });
    await prisma.shop.update({ where: { id: shopId }, data: { whatsappProvider: 'META', metaPhoneNumberId: '123', metaAccessToken: 'cifrado' } });
    await prisma.whatsAppTemplate.create({
      data: { shopId, name: 'invitacion_equipo_x', language: 'es', category: 'UTILITY', bodyText: 'x', purpose: 'team_invitation', status: 'PENDING', provider: 'META' },
    });
    expect(await loadShopChannelFlags(prisma, shopId)).toMatchObject({ whatsappConnected: true, templateApproved: false });
    await prisma.whatsAppTemplate.updateMany({ where: { shopId }, data: { status: 'APPROVED' } });
    expect(await loadShopChannelFlags(prisma, shopId)).toMatchObject({ whatsappConnected: true, templateApproved: true });
  });
});
