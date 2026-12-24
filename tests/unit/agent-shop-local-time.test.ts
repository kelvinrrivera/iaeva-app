import { afterEach, describe, expect, it } from 'vitest';
import { parseShopLocal } from '@/lib/whatsapp/agent/tools';

const original = process.env.TZ;
afterEach(() => { process.env.TZ = original; });

describe('hora de la clínica dicha por el agente', () => {
  // La cita confirmada a las 10:00 se guardaba a las 11:00 si el servidor no estaba en UTC.
  it.each(['UTC', 'Europe/Paris', 'America/Santo_Domingo'])('no depende de la zona del servidor (%s)', (tz) => {
    process.env.TZ = tz;
    expect(parseShopLocal('2026-12-28T10:00:00', 'America/Santo_Domingo').toISOString()).toBe('2026-12-28T14:00:00.000Z');
    expect(parseShopLocal('2026-07-06T09:30:00Z', 'Europe/Madrid').toISOString()).toBe('2026-07-06T07:30:00.000Z');
    expect(parseShopLocal('2026-07-06T09:30', 'Europe/Madrid').toISOString()).toBe('2026-07-06T07:30:00.000Z');
  });
});
