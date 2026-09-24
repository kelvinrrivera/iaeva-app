/**
 * T46 — Tiempo real privado, reconexión y consistencia.
 *
 * El plan pide probar «eventos repetidos/fuera de orden y pérdida de membresía». Los
 * eventos repetidos y desordenados pasan de verdad: Supabase reenvía al reconectar y la
 * red no garantiza orden.
 *
 * Lo que no se puede probar aquí es la política de Realtime: vive en `realtime.messages`,
 * que pertenece a otro rol y no se crea por migración. Eso se comprueba en producción con
 * los pasos de `docs/production/REALTIME-AUTHORIZATION.md`; aquí se prueba el guardia que
 * impide encenderlo sin ella.
 */

import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { execFileSync } from 'node:child_process';
import type { PrismaClient } from '@prisma/client';
import {
  createEphemeralDatabase,
  createTestPrismaClient,
  neutraliseProviderCredentials,
  type EphemeralDatabase,
} from './setup';
import {
  channelForShop,
  buildEvent,
  reconcileEvents,
  leaksContent,
  describeConnection,
  type InboxEvent,
} from '@/lib/inbox/events';
import { checkRealtimeAuthorization } from '@/lib/inbox/realtime-guard';

let db: EphemeralDatabase;
let prisma: PrismaClient;
let disconnect: () => Promise<void>;

const AHORA = new Date('2026-09-24T12:00:00Z');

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

function ev(id: string, offsetMs: number, kind: InboxEvent['kind'] = 'message.created') {
  return buildEvent({
    kind,
    shopId: 'shop_1',
    conversationId: 'conv_1',
    messageId: id,
    occurredAt: new Date(AHORA.getTime() + offsetMs),
    id,
  });
}

describe('T46 — el evento no lleva contenido', () => {
  it('un evento solo tiene ids y cursor', () => {
    // Un evento se queda en memoria del navegador, en registros de red y en
    // herramientas de depuración.
    const e = ev('m1', 0);
    expect(Object.keys(e).sort()).toEqual(
      ['conversationId', 'cursor', 'kind', 'messageId', 'occurredAt', 'shopId'],
    );
  });

  it('no aparece ningún texto de mensaje', () => {
    expect(JSON.stringify(ev('m1', 0))).not.toMatch(/body|text|content|mensaje/i);
  });

  it('el guardia detecta un campo de más', () => {
    // Para que el día que alguien añada un campo lo vea el test antes que un paciente.
    expect(leaksContent({ ...ev('m1', 0), body: 'me duele el pecho' })).toBe(true);
  });

  it('un evento correcto pasa el guardia', () => {
    expect(leaksContent({ ...ev('m1', 0) })).toBe(false);
  });
});

describe('T46 — el canal es privado y por clínica', () => {
  it('el nombre incluye el prefijo privado', () => {
    // Sin `private-`, Supabase no aplica políticas a la suscripción.
    expect(channelForShop('shop_1')).toBe('private-inbox:shop_1');
  });

  it('dos clínicas tienen canales distintos', () => {
    expect(channelForShop('shop_1')).not.toBe(channelForShop('shop_2'));
  });
});

describe('T46 — eventos repetidos', () => {
  it('el mismo evento dos veces no se duplica', () => {
    // Supabase reenvía al reconectar.
    const e = ev('m1', 0);
    const r = reconcileEvents([e], [e]);

    expect(r.events).toHaveLength(1);
    expect(r.duplicates).toBe(1);
  });

  it('un lote entero repetido se absorbe', () => {
    const lote = [ev('m1', 0), ev('m2', 1000), ev('m3', 2000)];
    const r = reconcileEvents(lote, lote);

    expect(r.events).toHaveLength(3);
    expect(r.duplicates).toBe(3);
  });
});

describe('T46 — eventos fuera de orden', () => {
  it('se reordenan por cursor', () => {
    // Dos mensajes en el mismo segundo pueden invertirse por la red. Sin orden, el
    // segundo en llegar sobrescribiría al primero en la interfaz.
    const r = reconcileEvents([], [ev('m3', 2000), ev('m1', 0), ev('m2', 1000)]);

    expect(r.events.map((e) => e.messageId)).toEqual(['m1', 'm2', 'm3']);
  });

  it('un evento antiguo que llega tarde se coloca en su sitio', () => {
    const r = reconcileEvents([ev('m2', 1000), ev('m3', 2000)], [ev('m1', 0)]);
    expect(r.events.map((e) => e.messageId)).toEqual(['m1', 'm2', 'm3']);
  });

  it('el cursor desempata eventos del mismo instante', () => {
    const a = buildEvent({
      kind: 'message.created', shopId: 's', conversationId: 'c',
      messageId: 'aaa', occurredAt: AHORA, id: 'aaa',
    });
    const b = buildEvent({
      kind: 'message.created', shopId: 's', conversationId: 'c',
      messageId: 'bbb', occurredAt: AHORA, id: 'bbb',
    });

    const r = reconcileEvents([], [b, a]);
    expect(r.events.map((e) => e.messageId)).toEqual(['aaa', 'bbb']);
  });
});

describe('T46 — conexión perdida', () => {
  it('en pausa se avisa y se ofrece recargar', () => {
    // Una bandeja que parece actualizada cuando lleva diez minutos congelada es peor que
    // avisar: la recepcionista cree que nadie ha escrito.
    const c = describeConnection('paused');
    expect(c.label).toMatch(/pausa/i);
    expect(c.offerRefetch).toBe(true);
  });

  it('en directo no se ofrece recargar', () => {
    const c = describeConnection('live');
    expect(c.offerRefetch).toBe(false);
  });

  it('el aviso no muestra un código de error', () => {
    // Un código técnico en la bandeja de recepción no ayuda a nadie.
    for (const s of ['live', 'connecting', 'paused'] as const) {
      expect(describeConnection(s).label).not.toMatch(/error|CHANNEL|TIMED_OUT|\d{3}/);
    }
  });
});

describe('T46 — el tiempo real falla cerrado', () => {
  it('sin política de autorización no se habilita', async () => {
    // En la base efímera la política no existe: es exactamente el caso a comprobar.
    const r = await checkRealtimeAuthorization(prisma);
    expect(r.enabled).toBe(false);
  });

  it('la razón explica el riesgo, no el síntoma', async () => {
    const r = await checkRealtimeAuthorization(prisma);
    expect(r.reason).toMatch(/cualquiera con la clave pública/i);
  });

  it('dice qué hacer', async () => {
    const r = await checkRealtimeAuthorization(prisma);
    expect(r.action).toMatch(/REALTIME-AUTHORIZATION/);
  });

  it('avisa de que la bandeja sigue funcionando', async () => {
    // Una bandeja un poco más lenta es un inconveniente; un canal donde una clínica
    // escucha a otra es una brecha.
    const r = await checkRealtimeAuthorization(prisma);
    expect(r.action).toMatch(/funciona mientras tanto/i);
  });
});
