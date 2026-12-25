/**
 * Salud del canal oficial (T43).
 *
 *   GET  /api/whatsapp/health            → incidentes abiertos y si se puede enviar
 *   POST /api/whatsapp/health            → «comprobar ahora»
 *
 * El GET **no** consulta a Meta: lee lo que el cron ya registró. Consultar en cada carga
 * del panel sería una petición a la Graph API por cada refresco de cada operador, que es
 * justo lo que el plan llama verificación no acotada.
 *
 * El POST sí consulta, y por eso exige permiso de administración: es una llamada externa
 * que consume cuota.
 */

import { NextRequest, NextResponse } from 'next/server';
import type { Role } from '@prisma/client';
import { prisma } from '@/lib/db';
import { db } from '@/lib/database';
import { withAuth, type AuthenticatedUser } from '@/lib/auth-middleware';
import { runHealthCheck } from '@/lib/whatsapp/health-check';
import {
  listOpenIncidents,
  canSendOnOfficialChannel,
  openIncident,
  resolveAbsentIncidents,
  causesFromHealthCheck,
  causeFromError,
  shouldRunActiveCheck,
} from '@/lib/whatsapp/connection-health';
import { getChannelOverview } from '@/lib/whatsapp/channel-overview';
import { fetchStatusSnapshot } from '@/lib/whatsapp/status-snapshot';
import { decryptShopSecrets } from '@/lib/security/shop-secrets';
import { getShopUsage } from '@/lib/plan-enforcement';

const META_APP_ID = process.env.META_APP_ID || process.env.NEXT_PUBLIC_APP_ID || null;
const SYSTEM_USER_TOKEN = process.env.WHATSAPP_SYSTEM_USER_TOKEN || process.env.WHATSAPP_ACCESS_TOKEN;

/**
 * Toma la foto de Meta para la página y la guarda. Nunca lanza: si no se puede, la página
 * conserva la foto anterior con su fecha, que es más honesto que borrarla.
 */
async function refreshStatusSnapshot(shopId: string): Promise<void> {
  try {
    const row = await db.shop.findUnique({
      where: { id: shopId },
      select: {
        id: true, metaPhoneNumberId: true, metaBusinessAccountId: true,
        metaAccessToken: true, coexistenceMode: true,
      },
    });
    if (!row?.metaPhoneNumberId || !row.metaBusinessAccountId) return;

    const shop = decryptShopSecrets(row);
    const token = SYSTEM_USER_TOKEN || shop.metaAccessToken;
    if (!token) return;

    const snapshot = await fetchStatusSnapshot({
      phoneNumberId: row.metaPhoneNumberId,
      wabaId: row.metaBusinessAccountId,
      token,
      appId: META_APP_ID,
      coexistence: row.coexistenceMode,
    });

    await db.shop.update({
      where: { id: shopId },
      data: { whatsappStatusSnapshot: snapshot as never },
    });
  } catch (error) {
    console.warn('[whatsapp/health] no se pudo tomar la foto de Meta', {
      shopId, error: error instanceof Error ? error.message : String(error),
    });
  }
}

// El asistente es de toda la clínica: un profesional no lo configura ni ve qué preguntan pacientes de otros.
const STAFF_ROLES: Role[] = ['SUPER_ADMIN', 'ORG_ADMIN', 'TEAM_LEADER'];
const ADMIN_ROLES: Role[] = ['SUPER_ADMIN', 'ORG_ADMIN'];

export async function GET(request: NextRequest) {
  return withAuth(async (user: AuthenticatedUser) => {
    if (!user.shopId) {
      return NextResponse.json({ error: 'TENANT_REQUIRED' }, { status: 403 });
    }
    if (!user.role || !STAFF_ROLES.includes(user.role)) {
      return NextResponse.json({ error: 'FORBIDDEN' }, { status: 403 });
    }

    const ctx = { shopId: user.shopId };
    const [incidents, sending, shop, overview, usage] = await Promise.all([
      listOpenIncidents(prisma, ctx),
      canSendOnOfficialChannel(prisma, ctx),
      db.shop.findUnique({
        where: { id: user.shopId },
        select: { whatsappLastHealthCheckAt: true, whatsappStatusSnapshot: true },
      }),
      getChannelOverview(prisma, user.shopId),
      getShopUsage(user.shopId).catch(() => null),
    ]);

    return NextResponse.json({
      incidents,
      canSend: sending.allowed,
      blockedBy: sending.blockedBy ?? null,
      // **El estado guardado no prueba conectividad**: se devuelve cuándo se comprobó por
      // última vez para que el panel no presente un dato de hace horas como si fuera de
      // ahora.
      lastCheckedAt: shop?.whatsappLastHealthCheckAt ?? null,
      // Datos de Meta de la última comprobación, con su propia fecha (`checkedAt`).
      snapshot: shop?.whatsappStatusSnapshot ?? null,
      overview,
      usage: usage
        ? {
            plan: usage.plan,
            messages: usage.whatsappMessages,
            // `Infinity` no viaja en JSON: se envía `null` para «sin límite».
            maxMessages: Number.isFinite(usage.maxWhatsAppMessages) ? usage.maxWhatsAppMessages : null,
          }
        : null,
      staleCheck: shouldRunActiveCheck(shop?.whatsappLastHealthCheckAt),
    });
  }, request);
}

export async function POST(request: NextRequest) {
  return withAuth(async (user: AuthenticatedUser) => {
    if (!user.shopId) {
      return NextResponse.json({ error: 'TENANT_REQUIRED' }, { status: 403 });
    }
    if (!user.role || !ADMIN_ROLES.includes(user.role)) {
      return NextResponse.json({ error: 'FORBIDDEN' }, { status: 403 });
    }

    const ctx = { shopId: user.shopId };
    const shop = await db.shop.findUnique({
      where: { id: user.shopId },
      select: { whatsappLastHealthCheckAt: true, metaPhoneNumberId: true },
    });

    // `force` existe para cuando alguien acaba de arreglar algo en Meta y está mirando.
    const body = await request.json().catch(() => ({}));
    const force = body?.force === true;

    if (!shouldRunActiveCheck(shop?.whatsappLastHealthCheckAt, { force })) {
      return NextResponse.json(
        {
          error: 'TOO_SOON',
          detail: 'La comprobación se hizo hace menos de cinco minutos.',
          lastCheckedAt: shop?.whatsappLastHealthCheckAt,
        },
        { status: 429 },
      );
    }

    try {
      // La foto va en paralelo con el chequeo: son consultas independientes a Meta.
      const [health] = await Promise.all([
        runHealthCheck(user.shopId),
        refreshStatusSnapshot(user.shopId),
      ]);
      const causas = causesFromHealthCheck(health);

      for (const causa of causas) {
        await openIncident(prisma, ctx, {
          cause: causa,
          phoneNumberId: shop?.metaPhoneNumberId ?? null,
        });
      }

      await resolveAbsentIncidents(
        prisma, ctx, causas,
        `comprobación manual por ${user.id} ${new Date().toISOString()}`,
        { checkSucceeded: true },
      );

      await db.shop.update({
        where: { id: user.shopId },
        data: { whatsappLastHealthCheckAt: new Date() },
      });

      return NextResponse.json({
        checked: true,
        incidents: await listOpenIncidents(prisma, ctx),
        canSend: (await canSendOnOfficialChannel(prisma, ctx)).allowed,
      });
    } catch (err) {
      // No se pudo preguntar. Se registra la causa real y **no se cierra nada**: no saber
      // si Meta responde no es saber que todo está bien.
      const causa = causeFromError(err);
      if (causa) {
        await openIncident(prisma, ctx, {
          cause: causa,
          phoneNumberId: shop?.metaPhoneNumberId ?? null,
          detail: err instanceof Error ? err.message : null,
        }).catch(() => null);
      }

      return NextResponse.json(
        {
          error: 'CHECK_FAILED',
          detail: 'No se pudo comprobar el estado con Meta. Se reintenta automáticamente.',
          incidents: await listOpenIncidents(prisma, ctx),
        },
        { status: 503 },
      );
    }
  }, request);
}
