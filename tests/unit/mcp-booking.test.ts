import { describe, it, expect, vi } from 'vitest';
import { handleMcpMessage, LATEST_PROTOCOL_VERSION, type McpDeps } from '@/lib/mcp/booking-server';
import type { PublicShop } from '@/lib/public-booking/shop';

const shop: PublicShop = {
  id: 'shop1', slug: 'clinica-sol', name: 'Clínica Sol', description: null, address: 'Calle 1', logoUrl: null,
  website: null, country: 'ES', locale: 'es-ES', timeZone: 'Europe/Madrid', timeZoneLabel: 'Madrid', hour12: false,
  currency: 'EUR', accentColor: null, whatsapp: null, verificationEnabled: true, minNoticeMinutes: 60, horizonDays: 60,
  services: [{ id: 'svc1', name: 'Limpieza', description: null, durationMinutes: 30, priceMinor: 4000, prepInstructions: null, recallDays: 180 }],
  professionals: [{ id: 'pro1', name: 'Dra. Ruiz' }],
};

function deps(over: Partial<McpDeps> = {}): McpDeps {
  return {
    shop,
    now: new Date('2026-12-16T09:00:00Z'),
    availability: vi.fn(async () => ({ '2026-12-17': ['10:00', '10:30'], '2026-12-18': [] })),
    allowPhone: vi.fn(async () => true),
    book: vi.fn(async () => ({
      ok: true as const, appointmentId: 'a1', start: '2026-12-17T09:00:00.000Z', end: '2026-12-17T09:30:00.000Z',
      serviceName: 'Limpieza', professionalName: 'Dra. Ruiz', durationMinutes: 30, priceMinor: 4000, name: 'Ana Pérez',
    } as never)),
    afterBook: vi.fn(async () => {}),
    sendCode: vi.fn(async () => ({ ok: true as const })),
    verifyCode: vi.fn(async () => ({ ok: true as const, proof: 'proof.sig' })),
    checkProof: vi.fn(() => false),
    ...over,
  };
}

const call = (name: string, args: Record<string, unknown>, d = deps()) =>
  handleMcpMessage({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }, d);

describe('conector MCP de reservas', () => {
  it('initialize negocia la versión del protocolo', async () => {
    const r = await handleMcpMessage({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18' } }, deps());
    expect((r!.result as { protocolVersion: string }).protocolVersion).toBe('2025-06-18');
    const r2 = await handleMcpMessage({ jsonrpc: '2.0', id: 2, method: 'initialize', params: { protocolVersion: '1999-01-01' } }, deps());
    const res = r2!.result as { protocolVersion: string; capabilities: object; serverInfo: { name: string } };
    expect(res.protocolVersion).toBe(LATEST_PROTOCOL_VERSION);
    expect(res.capabilities).toHaveProperty('tools');
    expect(res.serverInfo.name).toBe('iaeva-clinica-sol');
  });

  it('las notificaciones no reciben respuesta', async () => {
    expect(await handleMcpMessage({ jsonrpc: '2.0', method: 'notifications/initialized' }, deps())).toBeNull();
  });

  it('rechaza mensajes mal formados y métodos desconocidos', async () => {
    expect((await handleMcpMessage('x', deps()))!.error!.code).toBe(-32600);
    expect((await handleMcpMessage({ jsonrpc: '1.0', id: 3, method: 'ping' }, deps()))!.error!.code).toBe(-32600);
    expect((await handleMcpMessage({ jsonrpc: '2.0', id: 3, method: 'nope' }, deps()))!.error!.code).toBe(-32601);
    expect((await call('nope', {}))!.error!.code).toBe(-32602);
  });

  it('tools/list expone las cuatro herramientas', async () => {
    const r = await handleMcpMessage({ jsonrpc: '2.0', id: 1, method: 'tools/list' }, deps());
    const names = (r!.result as { tools: { name: string }[] }).tools.map((t) => t.name);
    expect(names).toEqual(['list_services', 'get_availability', 'send_verification_code', 'book_appointment']);
  });

  it('list_services devuelve servicios y profesionales', async () => {
    const r = await call('list_services', {});
    const data = (r!.result as { structuredContent: { services: { serviceId: string }[]; professionals: unknown[] } }).structuredContent;
    expect(data.services[0].serviceId).toBe('svc1');
    expect(data.professionals).toHaveLength(1);
  });

  it('get_availability valida y omite días sin horarios', async () => {
    const d = deps();
    const r = await call('get_availability', { serviceId: 'svc1' }, d);
    const data = (r!.result as { structuredContent: { days: Record<string, string[]> } }).structuredContent;
    expect(data.days).toEqual({ '2026-12-17': ['10:00', '10:30'] });
    expect(d.availability).toHaveBeenCalledWith({ serviceId: 'svc1', professionalId: null, from: '2026-12-16', days: 7 });

    for (const args of [{ serviceId: 'x' }, { serviceId: 'svc1', days: 30 }, { serviceId: 'svc1', from: 'mañana' }, { serviceId: 'svc1', professionalId: 'zz' }]) {
      const bad = await call('get_availability', args);
      expect((bad!.result as { isError: boolean }).isError).toBe(true);
    }
  });

  it('book_appointment reserva, avisa y no registra consentimientos', async () => {
    const d = deps();
    const r = await call('book_appointment', { serviceId: 'svc1', date: '2026-12-17', time: '10:00', name: 'Ana Pérez', phone: '+34600111222', verificationCode: '482913' }, d);
    const res = r!.result as { isError: boolean; structuredContent: { booked: boolean } };
    expect(res.isError).toBe(false);
    expect(res.structuredContent.booked).toBe(true);
    expect(d.afterBook).toHaveBeenCalledOnce();
    const req = (d.book as ReturnType<typeof vi.fn>).mock.calls[0][0];
    expect(req.recallOptIn).toBeFalsy();
    expect(req.advanceOptIn).toBeFalsy();
  });

  it('book_appointment respeta el límite por teléfono y los errores de reserva', async () => {
    const limited = deps({ allowPhone: vi.fn(async () => false) });
    const r = await call('book_appointment', { serviceId: 'svc1', date: '2026-12-17', time: '10:00', name: 'Ana Pérez', phone: '+34600111222', verificationCode: '482913' }, limited);
    expect((r!.result as { structuredContent: { error: string } }).structuredContent.error).toBe('rate_limited');
    expect(limited.book).not.toHaveBeenCalled();

    const taken = deps({ book: vi.fn(async () => ({ ok: false as const, status: 409, code: 'slot_unavailable', message: 'Ocupado' })) });
    const r2 = await call('book_appointment', { serviceId: 'svc1', date: '2026-12-17', time: '10:00', name: 'Ana Pérez', phone: '+34600111222', verificationCode: '482913' }, taken);
    expect((r2!.result as { structuredContent: { error: string } }).structuredContent.error).toBe('slot_unavailable');
    expect(taken.afterBook).not.toHaveBeenCalled();

    const invalid = await call('book_appointment', { serviceId: 'svc1' });
    expect((invalid!.result as { isError: boolean }).isError).toBe(true);
  });

  it('un fallo interno se devuelve como error de herramienta', async () => {
    const d = deps({ availability: vi.fn(async () => { throw new Error('db'); }) });
    const r = await call('get_availability', { serviceId: 'svc1' }, d);
    expect((r!.result as { structuredContent: { error: string } }).structuredContent.error).toBe('internal_error');
  });
});

describe('conector MCP — verificación por WhatsApp', () => {
  const booking = { serviceId: 'svc1', date: '2026-12-17', time: '10:00', name: 'Ana Pérez', phone: '+34600111222' };
  const result = (r: Awaited<ReturnType<typeof call>>) =>
    r!.result as { isError: boolean; structuredContent: { error?: string; sent?: boolean; message?: string } };

  it('send_verification_code envía el código al número del paciente', async () => {
    const d = deps();
    const r = result(await call('send_verification_code', { phone: '+34600111222' }, d));
    expect(r.isError).toBe(false);
    expect(r.structuredContent.sent).toBe(true);
    expect(d.sendCode).toHaveBeenCalledWith('+34600111222');
  });

  it('send_verification_code devuelve el error del envío', async () => {
    const d = deps({ sendCode: vi.fn(async () => ({ ok: false as const, code: 'rate_limited', message: 'Espera' })) });
    expect(result(await call('send_verification_code', { phone: '+34600111222' }, d)).structuredContent.error).toBe('rate_limited');
  });

  it('book_appointment sin código no reserva', async () => {
    const d = deps();
    const r = result(await call('book_appointment', booking, d));
    expect(r.structuredContent.error).toBe('verification_required');
    expect(d.verifyCode).not.toHaveBeenCalled();
    expect(d.book).not.toHaveBeenCalled();
  });

  it('book_appointment con un código incorrecto no reserva', async () => {
    const d = deps({ verifyCode: vi.fn(async () => ({ ok: false as const, code: 'invalid_code', message: 'El código no es correcto.' })) });
    const r = result(await call('book_appointment', { ...booking, verificationCode: '000000' }, d));
    expect(r.structuredContent.error).toBe('invalid_code');
    expect(d.verifyCode).toHaveBeenCalledWith('+34600111222', '000000');
    expect(d.book).not.toHaveBeenCalled();
  });

  it('con la clínica en pausa ni envía códigos ni reserva', async () => {
    const d = deps({ shop: { ...shop, verificationEnabled: false, whatsapp: '34600000000' } });
    const sent = result(await call('send_verification_code', { phone: '+34600111222' }, d));
    expect(sent.structuredContent.error).toBe('booking_paused');
    expect(sent.structuredContent.message).toContain('https://wa.me/34600000000');
    const booked = result(await call('book_appointment', { ...booking, verificationCode: '482913' }, d));
    expect(booked.structuredContent.error).toBe('booking_paused');
    expect(d.sendCode).not.toHaveBeenCalled();
    expect(d.book).not.toHaveBeenCalled();
  });

  it('si la reserva falla tras comprobar el código, devuelve un justificante para reintentar', async () => {
    const d = deps({ book: vi.fn(async () => ({ ok: false as const, status: 409, code: 'slot_unavailable', message: 'Ocupado' })) });
    const r = result(await call('book_appointment', { ...booking, verificationCode: '482913' }, d)) as any;
    expect(r.structuredContent.error).toBe('slot_unavailable');
    expect(r.structuredContent.verificationProof).toBe('proof.sig');
  });

  it('con un justificante válido reserva sin pedir otro código', async () => {
    const d = deps({ checkProof: vi.fn(() => true) });
    const r = result(await call('book_appointment', { ...booking, time: '10:30', verificationProof: 'proof.sig' }, d)) as any;
    expect(r.isError).toBe(false);
    expect(d.checkProof).toHaveBeenCalledWith('+34600111222', 'proof.sig');
    expect(d.verifyCode).not.toHaveBeenCalled();
  });

  it('un justificante no válido sin código no reserva', async () => {
    const d = deps();
    const r = result(await call('book_appointment', { ...booking, verificationProof: 'falso' }, d));
    expect(r.structuredContent.error).toBe('verification_required');
    expect(d.book).not.toHaveBeenCalled();
  });
});

describe('demo guiada de IAEVA', () => {
  const demoShop = { ...shop, slug: 'demo-iaeva' };
  const rpc = (d: McpDeps, method: string, params?: unknown) => handleMcpMessage({ jsonrpc: '2.0', id: 1, method, params }, d);
  const args = { serviceId: 'svc1', date: '2026-12-17', time: '13:00', name: 'Ana Pérez', phone: '+18095550100', verificationCode: '123456' };
  const clinic = { clinicName: 'Clínica Sol', clinicLocations: 2, clinicNoWebsite: true, clinicSystem: 'Excel' };

  it('pide los datos de la clínica y no reserva sin ellos', async () => {
    const d = deps({ shop: demoShop });
    const tools = ((await rpc(d, 'tools/list'))!.result as any).tools;
    expect(tools.find((t: any) => t.name === 'book_appointment').inputSchema.required).toContain('clinicSystem');
    const no = await rpc(d, 'tools/call', { name: 'book_appointment', arguments: args });
    expect((no!.result as any).structuredContent).toMatchObject({ field: 'clinicName' });
    expect(d.book).not.toHaveBeenCalled();
    await rpc(d, 'tools/call', { name: 'book_appointment', arguments: { ...args, ...clinic } });
    expect(vi.mocked(d.book).mock.calls[0][0].clinic).toMatchObject({ clinicName: 'Clínica Sol', country: 'DO', noWebsite: true });
    expect(d.afterBook).toHaveBeenCalledWith(expect.objectContaining({ clinicName: 'Clínica Sol' }));
  });

  it('en una clínica normal la herramienta no cambia', async () => {
    const tools = ((await rpc(deps(), 'tools/list'))!.result as any).tools;
    expect(tools.find((t: any) => t.name === 'book_appointment').inputSchema.properties).not.toHaveProperty('clinicName');
  });
});
