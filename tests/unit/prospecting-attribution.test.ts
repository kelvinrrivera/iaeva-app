import { describe, expect, it } from 'vitest';
import { attributeShop, parseRef, REF_COOKIE, REF_COOKIE_MAX_AGE } from '@/lib/prospecting/attribution';

describe('parseRef', () => {
  it('acepta un id cuid de clínica prospectada', () => {
    expect(parseRef('cmuc3wrhf0000y7vdnu0aay65')).toBe('cmuc3wrhf0000y7vdnu0aay65');
  });

  it('rechaza valores que no son un cuid', () => {
    expect(parseRef('../x')).toBeNull();
    expect(parseRef('')).toBeNull();
    expect(parseRef(null)).toBeNull();
    expect(parseRef('a'.repeat(200))).toBeNull();
    expect(parseRef('Cmuc3wrhf0000y7vdnu0aay65')).toBeNull();
  });

  it('guarda la cookie 30 días', () => {
    expect(REF_COOKIE).toBe('iaeva_ref');
    expect(REF_COOKIE_MAX_AGE).toBe(60 * 60 * 24 * 30);
  });
});

describe('attributeShop', () => {
  const fakeDb = (matched: number) => {
    const calls: string[] = [];
    return {
      calls,
      db: {
        shop: { update: async () => { calls.push('shop.update'); return {}; } },
        prospectClinic: {
          updateMany: async () => { calls.push('prospect.updateMany'); return { count: matched }; },
          findUnique: async () => { calls.push('prospect.findUnique'); return { variantId: 'v1' }; },
        },
        prospectVariant: { update: async () => { calls.push('variant.trials+1'); return {}; } },
      },
    };
  };

  it('copia el ref a la clínica cuando la clínica prospectada existe y no tiene alta', async () => {
    const f = fakeDb(1);
    expect(await attributeShop(f.db, 'shop1', 'cmuc3wrhf0000y7vdnu0aay65')).toBe(true);
    expect(f.calls).toEqual(['prospect.updateMany', 'shop.update', 'prospect.findUnique', 'variant.trials+1']);
  });

  it('no toca la clínica si el ref no corresponde a ninguna prospectada', async () => {
    const f = fakeDb(0);
    expect(await attributeShop(f.db, 'shop1', 'cmuc3wrhf0000y7vdnu0aay65')).toBe(false);
    expect(f.calls).toEqual(['prospect.updateMany']);
  });

  it('sin ref no hace nada', async () => {
    const f = fakeDb(1);
    expect(await attributeShop(f.db, 'shop1', null)).toBe(false);
    expect(f.calls).toEqual([]);
  });
});
