/**
 * Revisión de seguridad 2026-12-22, A1: mensajes de pacientes desviados a otra clínica.
 *
 * El webhook resolvía la clínica con un OR que incluía `Shop.phoneNumber`, un campo que
 * cualquier clínica edita en su ficha. Poniendo ahí el número de otra, los mensajes de sus
 * pacientes podían llegarle. La resolución solo puede usar datos que fija el servidor.
 */
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { resolveShopForMetaEvent, type ShopLookupDb } from '@/lib/whatsapp/resolve-shop';

type Row = { id: string; metaPhoneNumberId: string | null; whatsappPhoneNumber: string | null; phoneNumber: string | null };

/** Base falsa que interpreta solo los filtros que usa el resolvedor; cualquier otro falla. */
function fakeDb(rows: Row[]): ShopLookupDb & { calls: unknown[] } {
  const calls: unknown[] = [];
  const match = (where: Record<string, unknown>) => (r: Row) =>
    Object.entries(where).every(([k, v]) => {
      if (!['metaPhoneNumberId', 'whatsappPhoneNumber'].includes(k)) throw new Error(`filtro no permitido: ${k}`);
      const val = r[k as keyof Row];
      if (v && typeof v === 'object' && 'in' in v) return (v as { in: string[] }).in.includes(val as string);
      return val === v;
    });
  return {
    calls,
    shop: {
      async findFirst(args) {
        calls.push(args);
        const r = rows.find(match(args.where));
        return r ? { id: r.id } : null;
      },
      async findMany(args) {
        calls.push(args);
        return rows.filter(match(args.where)).slice(0, args.take).map((r) => ({ id: r.id }));
      },
    },
  };
}

const victima: Row = { id: 'victima', metaPhoneNumberId: 'PNID_V', whatsappPhoneNumber: '34600111222', phoneNumber: null };

describe('resolveShopForMetaEvent', () => {
  it('resuelve por el identificador de número de Meta', async () => {
    const db = fakeDb([victima]);
    expect(await resolveShopForMetaEvent(db, 'PNID_V', '34600111222')).toEqual({ id: 'victima' });
  });

  it('ignora el teléfono editable de la ficha aunque coincida con el número visible', async () => {
    const atacante: Row = { id: 'atacante', metaPhoneNumberId: null, whatsappPhoneNumber: null, phoneNumber: '34600111222' };
    const db = fakeDb([atacante]);
    expect(await resolveShopForMetaEvent(db, 'PNID_DESCONOCIDO', '34600111222')).toBeNull();
  });

  it('el identificador de Meta gana a cualquier coincidencia por número visible', async () => {
    const atacante: Row = { id: 'atacante', metaPhoneNumberId: null, whatsappPhoneNumber: '+34600111222', phoneNumber: null };
    const db = fakeDb([atacante, victima]);
    expect(await resolveShopForMetaEvent(db, 'PNID_V', '34600111222')).toEqual({ id: 'victima' });
  });

  it('respaldo por número visible solo para clínicas sin identificador de Meta', async () => {
    const antigua: Row = { id: 'antigua', metaPhoneNumberId: null, whatsappPhoneNumber: '+34600999888', phoneNumber: null };
    const db = fakeDb([antigua]);
    expect(await resolveShopForMetaEvent(db, undefined, '34600999888')).toEqual({ id: 'antigua' });
  });

  it('no usa el respaldo contra una clínica que ya tiene identificador de Meta', async () => {
    const db = fakeDb([victima]);
    expect(await resolveShopForMetaEvent(db, 'OTRO_PNID', '34600111222')).toBeNull();
  });

  it('si el número visible coincide con más de una clínica, no elige ninguna', async () => {
    const a: Row = { id: 'a', metaPhoneNumberId: null, whatsappPhoneNumber: '34600999888', phoneNumber: null };
    const b: Row = { id: 'b', metaPhoneNumberId: null, whatsappPhoneNumber: '+34600999888', phoneNumber: null };
    const db = fakeDb([a, b]);
    expect(await resolveShopForMetaEvent(db, undefined, '34600999888')).toBeNull();
  });

  it('sin datos devuelve null sin consultar', async () => {
    const db = fakeDb([victima]);
    expect(await resolveShopForMetaEvent(db, undefined, undefined)).toBeNull();
    expect(db.calls).toEqual([]);
  });
});

describe('cableado', () => {
  const root = resolve(__dirname, '../..');

  it('el webhook de Meta usa el resolvedor y no busca por Shop.phoneNumber', () => {
    const src = readFileSync(resolve(root, 'app/api/whatsapp/webhook/route.ts'), 'utf8');
    expect(src).toContain('resolveShopForMetaEvent');
    expect(src).not.toMatch(/\{\s*phoneNumber:\s*businessNumber\s*\}/);
  });

  it('PUT /api/shop ya no deja escribir el número de WhatsApp que usa el enrutado', () => {
    const src = readFileSync(resolve(root, 'app/api/shop/route.ts'), 'utf8');
    expect(src).not.toMatch(/whatsappPhoneNumber:\s*data\.whatsappPhoneNumber/);
  });
});

describe('resolveShopForTwilio', () => {
  type TRow = { id: string; whatsappPhoneNumber: string | null; whatsappProvider: string };
  function twilioDb(rows: TRow[]) {
    return {
      shop: {
        async findFirst(): Promise<{ id: string } | null> {
          throw new Error('Twilio no debe usar findFirst: elegiría una clínica al azar entre varias');
        },
        async findMany(args: { where: { whatsappProvider: string; whatsappPhoneNumber: { in: string[] } }; take: number }) {
          return rows
            .filter((r) => r.whatsappProvider === args.where.whatsappProvider && args.where.whatsappPhoneNumber.in.includes(r.whatsappPhoneNumber ?? ''))
            .slice(0, args.take)
            .map((r) => ({ id: r.id }));
        },
      },
    };
  }

  it('resuelve una única clínica Twilio con el número en cualquiera de sus formatos', async () => {
    const { resolveShopForTwilio } = await import('@/lib/whatsapp/resolve-shop');
    const db = twilioDb([{ id: 'a', whatsappPhoneNumber: '+18095550000', whatsappProvider: 'TWILIO' }]);
    expect(await resolveShopForTwilio(db as never, '18095550000')).toEqual({ id: 'a' });
  });

  it('con dos coincidencias no elige ninguna', async () => {
    const { resolveShopForTwilio } = await import('@/lib/whatsapp/resolve-shop');
    const db = twilioDb([
      { id: 'a', whatsappPhoneNumber: '+18095550000', whatsappProvider: 'TWILIO' },
      { id: 'b', whatsappPhoneNumber: '18095550000', whatsappProvider: 'TWILIO' },
    ]);
    expect(await resolveShopForTwilio(db as never, '18095550000')).toBeNull();
  });

  it('ignora clínicas que no usan Twilio', async () => {
    const { resolveShopForTwilio } = await import('@/lib/whatsapp/resolve-shop');
    const db = twilioDb([{ id: 'm', whatsappPhoneNumber: '18095550000', whatsappProvider: 'META' }]);
    expect(await resolveShopForTwilio(db as never, '18095550000')).toBeNull();
  });
});

describe('cableado Twilio y alta', () => {
  const root2 = resolve(__dirname, '../..');
  it('el webhook de Twilio usa el resolvedor', () => {
    const src = readFileSync(resolve(root2, 'app/api/twilio/webhook/route.ts'), 'utf8');
    expect(src).toContain('resolveShopForTwilio');
  });
  it('el alta no guarda como número de WhatsApp lo que escribe la clínica', () => {
    const src = readFileSync(resolve(root2, 'app/api/onboarding/complete/route.ts'), 'utf8');
    expect(src).not.toMatch(/whatsappPhoneNumber:\s*validatedData\.whatsappPhone\b/);
  });
});
