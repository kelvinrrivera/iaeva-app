/**
 * Rutas de invitaciones de equipo: permisos, validación, canales y registro.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';

const h = vi.hoisted(() => ({
  auth: { user: { id: 'owner', email: 'duena@x.test', shopId: 'shop-1', role: 'ORG_ADMIN' } as any },
  rolesSeen: [] as string[][],
  db: {
    invitation: { findMany: vi.fn(), findFirst: vi.fn(), create: vi.fn(), update: vi.fn(), updateMany: vi.fn() },
    shop: { findUnique: vi.fn() },
    membership: { findFirst: vi.fn() },
    user: { findUnique: vi.fn(), create: vi.fn(), deleteMany: vi.fn() },
  },
  flags: { whatsappConnected: false, templateApproved: false, emailConfigured: false },
  sendTemplateByPurpose: vi.fn(),
  sendInvitationEmail: vi.fn(),
  checkInvitation: vi.fn(),
  acceptInvitation: vi.fn(),
  seat: vi.fn(),
  createUser: vi.fn(),
  deleteUser: vi.fn(),
}));

vi.mock('@/lib/auth-middleware', () => ({
  withAuthAndRole: async (handler: (u: any) => Promise<Response>, _req: unknown, roles: string[]) => {
    h.rolesSeen.push(roles);
    if (!roles.includes(h.auth.user.role)) return new Response(JSON.stringify({ error: 'Forbidden' }), { status: 403 });
    return handler(h.auth.user);
  },
  withAuth: async (handler: (u: any) => Promise<Response>) => handler(h.auth.user),
}));
vi.mock('@/lib/database', () => ({ db: h.db }));
vi.mock('@/lib/rate-limit', () => ({
  checkRateLimit: async () => ({ success: true }),
  extractIP: () => '1.1.1.1',
  rateLimitResponse: () => new Response('{}', { status: 429 }),
}));
vi.mock('@/lib/whatsapp/sender', () => ({ sendTemplateByPurpose: h.sendTemplateByPurpose }));
vi.mock('@/lib/email', () => ({ sendInvitationEmail: h.sendInvitationEmail }));
vi.mock('@/lib/team/invitation-service', async (orig) => {
  const real: any = await orig();
  return {
    ...real,
    loadShopChannelFlags: async () => h.flags,
    professionalSeatAvailable: h.seat,
    checkInvitation: h.checkInvitation,
    acceptInvitation: h.acceptInvitation,
  };
});
vi.mock('@supabase/supabase-js', () => ({
  createClient: () => ({ auth: { admin: { createUser: h.createUser, deleteUser: h.deleteUser } } }),
}));

import { GET, POST } from '@/app/api/team/invitations/route';
import { POST as SEND } from '@/app/api/team/invitations/[id]/send/route';
import { DELETE } from '@/app/api/team/invitations/[id]/route';
import { POST as REGISTER } from '@/app/api/team/invitations/register/route';
import { POST as ACCEPT } from '@/app/api/team/invitations/accept/route';

const json = (url: string, body: unknown, method = 'POST') =>
  new Request(`http://app.test${url}`, { method, body: JSON.stringify(body), headers: { 'content-type': 'application/json' } });
const params = (id: string) => ({ params: Promise.resolve({ id }) });

const baseInv = {
  id: 'inv-1', code: 'CODE_abcdefghijklmnopqrstuvwxyz12', shopId: 'shop-1', name: 'Carlos Ruiz', phone: '18095550100', email: null,
  role: 'PROFESSIONAL', isUsed: false, revokedAt: null, expiresAt: new Date(Date.now() + 3600e3), lastChannel: null, lastSentAt: null,
  createdAt: new Date(), shop: { name: 'Clínica Sonrisas' },
};

beforeEach(() => {
  vi.clearAllMocks();
  h.rolesSeen.length = 0;
  h.auth.user = { id: 'owner', email: 'duena@x.test', shopId: 'shop-1', role: 'ORG_ADMIN' };
  h.flags = { whatsappConnected: false, templateApproved: false, emailConfigured: false };
  h.db.shop.findUnique.mockResolvedValue({ name: 'Clínica Sonrisas', plan: 'TEAM', country: 'DO' });
  h.db.membership.findFirst.mockResolvedValue(null);
  h.db.invitation.findFirst.mockResolvedValue(null);
  h.db.invitation.create.mockImplementation(async ({ data }: any) => ({ ...baseInv, ...data, id: 'inv-new' }));
  h.db.invitation.update.mockImplementation(async ({ data }: any) => ({ ...baseInv, ...data }));
  h.seat.mockResolvedValue(true);
  process.env.NEXT_PUBLIC_APP_URL = 'https://app.iaeva.com';
  process.env.NEXT_PUBLIC_SUPABASE_URL = 'https://sb.test';
  process.env.SUPABASE_SERVICE_ROLE_KEY = 'service';
});

describe('crear y listar', () => {
  it('solo el administrador gestiona invitaciones', async () => {
    h.auth.user.role = 'TEAM_LEADER';
    expect((await GET(new Request('http://app.test/api/team/invitations'))).status).toBe(403);
    expect((await POST(json('/api/team/invitations', { name: 'Ana' }))).status).toBe(403);
    expect(h.rolesSeen.every((r) => r.join() === 'SUPER_ADMIN,ORG_ADMIN')).toBe(true);
  });

  it('crea la invitación en la clínica activa con teléfono normalizado, enlace y canales', async () => {
    const r = await POST(json('/api/team/invitations', { name: 'Carlos Ruiz', role: 'TEAM_LEADER', phone: '809 555 0100' }));
    expect(r.status).toBe(201);
    const { invitation, shopName } = await r.json();
    const data = h.db.invitation.create.mock.calls[0][0].data;
    expect(data).toMatchObject({ shopId: 'shop-1', role: 'TEAM_LEADER', phone: '18095550100', invitedById: 'owner' });
    expect(data.code).toMatch(/^[A-Za-z0-9_-]{32}$/);
    expect(shopName).toBe('Clínica Sonrisas');
    expect(invitation.url).toBe(`https://app.iaeva.com/invitacion/${data.code}`);
    expect(invitation.channels.whatsapp_manual.available).toBe(true);
    expect(invitation.channels.whatsapp_auto.available).toBe(false);
  });

  it('valida nombre, teléfono y email', async () => {
    expect((await POST(json('/api/team/invitations', { name: 'A' }))).status).toBe(400);
    expect((await POST(json('/api/team/invitations', { name: 'Ana', phone: '12' }))).status).toBe(400);
    expect((await POST(json('/api/team/invitations', { name: 'Ana', email: 'no-es-email' }))).status).toBe(400);
    expect((await POST(json('/api/team/invitations', { name: 'Ana', role: 'SUPER_ADMIN' }))).status).toBe(400);
    expect(h.db.invitation.create).not.toHaveBeenCalled();
  });

  it('sin plaza de profesional en el plan responde 403', async () => {
    h.seat.mockResolvedValue(false);
    expect((await POST(json('/api/team/invitations', { name: 'Ana' }))).status).toBe(403);
  });

  it('no duplica una invitación pendiente para el mismo contacto', async () => {
    h.db.invitation.findFirst.mockResolvedValue({ id: 'otra' });
    expect((await POST(json('/api/team/invitations', { name: 'Ana', email: 'ana@x.test' }))).status).toBe(409);
  });
});

describe('enviar', () => {
  it('rechaza un canal no disponible sin enviar nada', async () => {
    h.db.invitation.findFirst.mockResolvedValue(baseInv);
    const r = await SEND(json('/x', { channel: 'whatsapp_auto' }), params('inv-1'));
    expect(r.status).toBe(409);
    expect((await r.json()).error).toMatch(/Conecta el WhatsApp/);
    expect(h.sendTemplateByPurpose).not.toHaveBeenCalled();
  });

  it('el envío automático usa la plantilla de invitación sin caer a texto libre y renueva el plazo', async () => {
    h.flags = { whatsappConnected: true, templateApproved: true, emailConfigured: false };
    h.db.invitation.findFirst.mockResolvedValue(baseInv);
    h.sendTemplateByPurpose.mockResolvedValue({ success: true, usedTemplate: true });
    const r = await SEND(json('/x', { channel: 'whatsapp_auto' }), params('inv-1'));
    expect(r.status).toBe(200);
    expect(h.sendTemplateByPurpose).toHaveBeenCalledWith(expect.objectContaining({
      shopId: 'shop-1', to: '18095550100', purpose: 'team_invitation', strictTemplate: true,
      variables: { '1': 'Carlos', '2': `https://app.iaeva.com/invitacion/${baseInv.code}` },
    }));
    const upd = h.db.invitation.update.mock.calls[0][0].data;
    expect(upd.lastChannel).toBe('whatsapp_auto');
    expect(upd.expiresAt.getTime()).toBeGreaterThan(Date.now() + 71 * 3600e3);
  });

  it('si WhatsApp falla responde 502 y no marca la invitación como enviada', async () => {
    h.flags = { whatsappConnected: true, templateApproved: true, emailConfigured: false };
    h.db.invitation.findFirst.mockResolvedValue(baseInv);
    h.sendTemplateByPurpose.mockResolvedValue({ success: false, usedTemplate: false });
    expect((await SEND(json('/x', { channel: 'whatsapp_auto' }), params('inv-1'))).status).toBe(502);
    expect(h.db.invitation.update).not.toHaveBeenCalled();
  });

  it('el email solo sale con el canal activado y la dirección de la persona', async () => {
    h.flags = { whatsappConnected: false, templateApproved: false, emailConfigured: true };
    h.db.invitation.findFirst.mockResolvedValue({ ...baseInv, email: 'carlos@x.test' });
    h.sendInvitationEmail.mockResolvedValue({ ok: true });
    expect((await SEND(json('/x', { channel: 'email' }), params('inv-1'))).status).toBe(200);
    expect(h.sendInvitationEmail).toHaveBeenCalledWith(expect.objectContaining({ to: 'carlos@x.test', shopName: 'Clínica Sonrisas' }));
  });

  it('busca la invitación solo en la clínica activa y no reenvía aceptadas ni anuladas', async () => {
    expect((await SEND(json('/x', { channel: 'link' }), params('ajena'))).status).toBe(404);
    expect(h.db.invitation.findFirst.mock.calls[0][0].where).toEqual({ id: 'ajena', shopId: 'shop-1' });
    h.db.invitation.findFirst.mockResolvedValue({ ...baseInv, isUsed: true });
    expect((await SEND(json('/x', { channel: 'link' }), params('inv-1'))).status).toBe(410);
    h.db.invitation.findFirst.mockResolvedValue({ ...baseInv, revokedAt: new Date() });
    expect((await SEND(json('/x', { channel: 'link' }), params('inv-1'))).status).toBe(410);
  });

  it('anular filtra por clínica', async () => {
    h.db.invitation.updateMany.mockResolvedValue({ count: 0 });
    expect((await DELETE(new Request('http://x', { method: 'DELETE' }), params('ajena'))).status).toBe(404);
    expect(h.db.invitation.updateMany.mock.calls[0][0].where).toMatchObject({ id: 'ajena', shopId: 'shop-1' });
  });
});

describe('registro del invitado', () => {
  const body = { code: baseInv.code, name: 'Carlos Ruiz', email: 'Carlos@X.test', password: 'segura123' };
  const okCheck = { ok: true, invitation: { ...baseInv, email: null, shop: { id: 'shop-1', name: 'Clínica Sonrisas', plan: 'TEAM' } } };

  it('crea la cuenta confirmada, la une a la clínica y deja la clínica activa', async () => {
    h.checkInvitation.mockResolvedValue(okCheck);
    h.db.user.findUnique.mockResolvedValue(null);
    h.createUser.mockResolvedValue({ data: { user: { id: 'uid-1' } }, error: null });
    h.acceptInvitation.mockResolvedValue({ ok: true, shopId: 'shop-1', shopName: 'Clínica Sonrisas', role: 'PROFESSIONAL' });
    const r = await REGISTER(json('/r', body));
    expect(r.status).toBe(201);
    expect(h.createUser).toHaveBeenCalledWith(expect.objectContaining({ email: 'carlos@x.test', email_confirm: true }));
    expect(h.db.user.create).toHaveBeenCalledWith({ data: { id: 'uid-1', email: 'carlos@x.test', name: 'Carlos Ruiz' } });
    expect(r.headers.get('set-cookie')).toContain('iaeva_shop=shop-1');
  });

  it('si la aceptación falla, borra la cuenta recién creada', async () => {
    h.checkInvitation.mockResolvedValue(okCheck);
    h.db.user.findUnique.mockResolvedValue(null);
    h.createUser.mockResolvedValue({ data: { user: { id: 'uid-2' } }, error: null });
    h.acceptInvitation.mockResolvedValue({ ok: false, httpStatus: 410, error: 'ya se usó' });
    const r = await REGISTER(json('/r', body));
    expect(r.status).toBe(410);
    expect(h.deleteUser).toHaveBeenCalledWith('uid-2');
    expect(h.db.user.deleteMany).toHaveBeenCalledWith({ where: { id: 'uid-2' } });
  });

  it('con un email ya registrado pide iniciar sesión, sin crear nada', async () => {
    h.checkInvitation.mockResolvedValue(okCheck);
    h.db.user.findUnique.mockResolvedValue({ id: 'existe' });
    const r = await REGISTER(json('/r', body));
    expect(r.status).toBe(409);
    expect((await r.json()).code).toBe('email_exists');
    expect(h.createUser).not.toHaveBeenCalled();
  });

  it('si la invitación es para otro email, no crea la cuenta', async () => {
    h.checkInvitation.mockResolvedValue({ ...okCheck, invitation: { ...okCheck.invitation, email: 'otra@x.test' } });
    expect((await REGISTER(json('/r', body))).status).toBe(400);
    expect(h.createUser).not.toHaveBeenCalled();
  });

  it('invitación caducada: responde el error y no crea nada', async () => {
    h.checkInvitation.mockResolvedValue({ ok: false, status: 'expired', httpStatus: 410, error: 'caducó' });
    expect((await REGISTER(json('/r', body))).status).toBe(410);
    expect(h.createUser).not.toHaveBeenCalled();
  });

  it('contraseña corta: 400', async () => {
    expect((await REGISTER(json('/r', { ...body, password: '123' }))).status).toBe(400);
  });
});

describe('aceptar con sesión', () => {
  it('crea la fila de usuario si falta, acepta y deja la clínica activa', async () => {
    h.auth.user = { id: 'uid-9', email: 'ana@x.test', name: 'Ana', shopId: null, role: null };
    h.db.user.findUnique.mockResolvedValue(null);
    h.acceptInvitation.mockResolvedValue({ ok: true, shopId: 'shop-1', shopName: 'Clínica Sonrisas', role: 'PROFESSIONAL' });
    const r = await ACCEPT(json('/a', { code: baseInv.code }));
    expect(r.status).toBe(200);
    expect(h.db.user.create).toHaveBeenCalledWith({ data: { id: 'uid-9', email: 'ana@x.test', name: 'Ana' } });
    expect(h.acceptInvitation.mock.calls[0][1]).toMatchObject({ userId: 'uid-9', userEmail: 'ana@x.test' });
    expect(r.headers.get('set-cookie')).toContain('iaeva_shop=shop-1');
  });
});
