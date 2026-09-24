/**
 * T29 — Interruptores de emergencia.
 *
 * El requisito del plan: «separar **detener marketing** de **detener toda atención**».
 *
 * Antes la única forma de parar algo era `whatsappEnabled: false`, que apaga todo. Ante
 * una plantilla promocional defectuosa había que elegir entre dejarla correr o dejar a los
 * pacientes sin poder confirmar su cita de mañana. Ante esa disyuntiva lo normal es
 * esperar — y esperar es la peor de las tres opciones.
 *
 * Dos propiedades que estas pruebas defienden y que van en direcciones opuestas:
 *
 *  1. **Los derechos no se pueden apagar.** Ningún interruptor detiene una supresión ni la
 *     respuesta a un incidente: convertiría una emergencia en dos.
 *  2. **Falla abierto.** Si no se puede leer el estado, se permite. Al revés que el resto
 *     del sistema, y a propósito: estos interruptores existen para parar, no para
 *     autorizar, y un fallo de lectura no puede dejar a todas las clínicas sin servicio
 *     sin que nadie lo haya decidido.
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
  checkKillSwitch,
  activateKillSwitch,
  deactivateKillSwitch,
  listActiveKillSwitches,
  isProtectedFromKillSwitch,
} from '@/lib/monitoring/kill-switch';

let db: EphemeralDatabase;
let prisma: PrismaClient;
let disconnect: () => Promise<void>;

let shopA: string;
let shopB: string;

beforeAll(async () => {
  neutraliseProviderCredentials();
  db = createEphemeralDatabase();
  execFileSync('npx', ['prisma', 'migrate', 'deploy'], {
    env: { ...process.env, DATABASE_URL: db.url, DIRECT_URL: db.url },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  ({ prisma, disconnect } = createTestPrismaClient(db.url));

  shopA = (await prisma.shop.create({ data: { name: 'Clínica A', country: 'DO' } })).id;
  shopB = (await prisma.shop.create({ data: { name: 'Clínica B', country: 'DO' } })).id;
});

afterAll(async () => {
  await disconnect?.();
  db?.drop();
});

beforeEach(async () => {
  await prisma.killSwitch.deleteMany({});
});

describe('T29 — parar marketing sin parar la atención', () => {
  it('detener marketing no detiene los recordatorios', async () => {
    // El caso que motiva toda la tarea.
    await activateKillSwitch(prisma, {
      feature: 'marketing',
      scope: { kind: 'global' },
      reason: 'Plantilla promocional con texto incorrecto',
      activatedBy: 'k.rivera',
    });

    const marketing = await checkKillSwitch(prisma, 'marketing', { shopId: shopA });
    const recordatorios = await checkKillSwitch(prisma, 'reminders', { shopId: shopA });

    expect(marketing.allowed).toBe(false);
    expect(recordatorios.allowed).toBe(true);
  });

  it('detener seguimientos no detiene las ofertas de hueco', async () => {
    await activateKillSwitch(prisma, {
      feature: 'followups', scope: { kind: 'global' },
      reason: 'Revisión de tiempos', activatedBy: 'k.rivera',
    });

    expect((await checkKillSwitch(prisma, 'followups', {})).allowed).toBe(false);
    expect((await checkKillSwitch(prisma, 'slot_offers', {})).allowed).toBe(true);
  });
});

describe('T29 — ámbitos', () => {
  it('parar una clínica no afecta a otra', async () => {
    await activateKillSwitch(prisma, {
      feature: 'whatsapp_send', scope: { kind: 'shop', shopId: shopA },
      reason: 'Credenciales comprometidas en esta clínica', activatedBy: 'k.rivera',
    });

    expect((await checkKillSwitch(prisma, 'whatsapp_send', { shopId: shopA })).allowed).toBe(false);
    expect((await checkKillSwitch(prisma, 'whatsapp_send', { shopId: shopB })).allowed).toBe(true);
  });

  it('parar un mercado afecta a sus clínicas', async () => {
    await activateKillSwitch(prisma, {
      feature: 'whatsapp_send', scope: { kind: 'market', market: 'DO' },
      reason: 'Suspensión regulatoria preventiva', activatedBy: 'k.rivera',
    });

    const r = await checkKillSwitch(prisma, 'whatsapp_send', { shopId: shopA, market: 'DO' });
    expect(r.allowed).toBe(false);
    expect(r.blockedBy?.scope).toBe('market:DO');
  });

  it('un mercado distinto no se ve afectado', async () => {
    await activateKillSwitch(prisma, {
      feature: 'whatsapp_send', scope: { kind: 'market', market: 'MX' },
      reason: 'prueba', activatedBy: 'k.rivera',
    });

    expect((await checkKillSwitch(prisma, 'whatsapp_send', { market: 'DO' })).allowed).toBe(true);
  });

  it('un interruptor global no se anula con uno de clínica', async () => {
    // Cualquier ámbito activo detiene: lo contrario permitiría «reabrir» una clínica
    // durante un apagón global sin que nadie levantara el global.
    await activateKillSwitch(prisma, {
      feature: 'ai_agent', scope: { kind: 'global' },
      reason: 'Fallo del proveedor de modelo', activatedBy: 'k.rivera',
    });

    const r = await checkKillSwitch(prisma, 'ai_agent', { shopId: shopA, market: 'DO' });
    expect(r.allowed).toBe(false);
  });
});

describe('T29 — los derechos no se pueden apagar', () => {
  it('ningún interruptor detiene una solicitud de privacidad', async () => {
    // Convertiría una emergencia en dos.
    // `as never` a propósito: el tipo ya impide pasar una función protegida —esa es la
    // primera defensa— y aquí se fuerza para comprobar la segunda, en tiempo de
    // ejecución. Un tipo se puede sortear con un `any` en código real.
    await activateKillSwitch(prisma, {
      feature: 'privacy_request' as never, scope: { kind: 'global' },
      reason: 'intento de apagado', activatedBy: 'alguien',
    }).catch(() => {});

    expect((await checkKillSwitch(prisma, 'privacy_request', { shopId: shopA })).allowed).toBe(true);
  });

  it('ni la respuesta a incidentes ni la exportación de datos', async () => {
    for (const f of ['incident_response', 'data_export', 'support']) {
      await activateKillSwitch(prisma, {
        feature: f as never, scope: { kind: 'global' },
        reason: 'intento', activatedBy: 'alguien',
      }).catch(() => {});

      expect((await checkKillSwitch(prisma, f, {})).allowed, f).toBe(true);
    }
  });

  it('la lista de protegidas es consultable', async () => {
    expect(isProtectedFromKillSwitch('privacy_request')).toBe(true);
    expect(isProtectedFromKillSwitch('marketing')).toBe(false);
  });
});

describe('T29 — trazabilidad', () => {
  it('un interruptor sin motivo se rechaza', async () => {
    // Sin motivo, nadie sabe cuándo se puede quitar.
    await expect(
      activateKillSwitch(prisma, {
        feature: 'marketing', scope: { kind: 'global' },
        reason: '   ', activatedBy: 'k.rivera',
      }),
    ).rejects.toThrow();
  });

  it('la base también lo impide', async () => {
    await expect(
      prisma.killSwitch.create({
        data: {
          feature: 'marketing', scopeKind: 'global', reason: '',
          activatedBy: 'x', updatedAt: new Date(),
        },
      }),
    ).rejects.toThrow();
  });

  it('el bloqueo dice quién, cuándo y por qué', async () => {
    await activateKillSwitch(prisma, {
      feature: 'marketing', scope: { kind: 'global' },
      reason: 'Plantilla con precio incorrecto', activatedBy: 'k.rivera',
    });

    const r = await checkKillSwitch(prisma, 'marketing', {});
    expect(r.blockedBy?.reason).toContain('precio incorrecto');
    expect(r.blockedBy?.activatedBy).toBe('k.rivera');
    expect(r.blockedBy?.activatedAt).toBeInstanceOf(Date);
  });

  it('reanudar exige motivo', async () => {
    const { id } = await activateKillSwitch(prisma, {
      feature: 'marketing', scope: { kind: 'global' },
      reason: 'incidente', activatedBy: 'k.rivera',
    });

    await expect(deactivateKillSwitch(prisma, id, 'k.rivera', '')).rejects.toThrow();
  });

  it('desactivar deja constancia y reanuda el servicio', async () => {
    const { id } = await activateKillSwitch(prisma, {
      feature: 'marketing', scope: { kind: 'global' },
      reason: 'incidente', activatedBy: 'k.rivera',
    });

    const r = await deactivateKillSwitch(prisma, id, 'k.rivera', 'Plantilla corregida y verificada');
    expect(r.deactivated).toBe(true);
    expect((await checkKillSwitch(prisma, 'marketing', {})).allowed).toBe(true);

    const row = await prisma.killSwitch.findUniqueOrThrow({ where: { id } });
    expect(row.deactivationReason).toContain('corregida');
  });
});

describe('T29 — idempotencia en una emergencia', () => {
  it('activar dos veces no crea dos filas', async () => {
    // En un incidente varias personas pulsan el mismo botón a la vez.
    const a = await activateKillSwitch(prisma, {
      feature: 'marketing', scope: { kind: 'global' },
      reason: 'primera', activatedBy: 'persona_1',
    });
    const b = await activateKillSwitch(prisma, {
      feature: 'marketing', scope: { kind: 'global' },
      reason: 'segunda', activatedBy: 'persona_2',
    });

    expect(b.alreadyActive).toBe(true);
    expect(b.id).toBe(a.id);
    expect(await prisma.killSwitch.count({ where: { active: true } })).toBe(1);
  });

  it('conserva quién lo activó primero', async () => {
    await activateKillSwitch(prisma, {
      feature: 'marketing', scope: { kind: 'global' },
      reason: 'primera', activatedBy: 'persona_1',
    });
    await activateKillSwitch(prisma, {
      feature: 'marketing', scope: { kind: 'global' },
      reason: 'segunda', activatedBy: 'persona_2',
    });

    const r = await checkKillSwitch(prisma, 'marketing', {});
    expect(r.blockedBy?.activatedBy).toBe('persona_1');
  });

  it('el historial se conserva al reactivar', async () => {
    const { id } = await activateKillSwitch(prisma, {
      feature: 'marketing', scope: { kind: 'global' },
      reason: 'incidente 1', activatedBy: 'k.rivera',
    });
    await deactivateKillSwitch(prisma, id, 'k.rivera', 'resuelto');

    // Un segundo incidente de la misma función: el índice parcial lo permite.
    await activateKillSwitch(prisma, {
      feature: 'marketing', scope: { kind: 'global' },
      reason: 'incidente 2', activatedBy: 'k.rivera',
    });

    expect(await prisma.killSwitch.count()).toBe(2);
    expect(await prisma.killSwitch.count({ where: { active: true } })).toBe(1);
  });
});

describe('T29 — sin interruptores, todo pasa', () => {
  it('una función sin interruptor está permitida', async () => {
    expect((await checkKillSwitch(prisma, 'whatsapp_send', { shopId: shopA })).allowed).toBe(true);
  });

  it('listar devuelve solo los activos', async () => {
    const { id } = await activateKillSwitch(prisma, {
      feature: 'marketing', scope: { kind: 'global' },
      reason: 'x', activatedBy: 'k.rivera',
    });
    await activateKillSwitch(prisma, {
      feature: 'followups', scope: { kind: 'shop', shopId: shopA },
      reason: 'y', activatedBy: 'k.rivera',
    });
    await deactivateKillSwitch(prisma, id, 'k.rivera', 'resuelto');

    const activos = await listActiveKillSwitches(prisma);
    expect(activos).toHaveLength(1);
    expect(activos[0].feature).toBe('followups');
  });
});
