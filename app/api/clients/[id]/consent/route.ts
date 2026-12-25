/**
 * Permiso de mensajes de marketing por WhatsApp (reactivación, promociones).
 *
 * GET  /api/clients/[id]/consent — decisión vigente e historial.
 * POST /api/clients/[id]/consent — { granted: boolean } registra una decisión nueva.
 *
 * Lo registra el personal cuando la persona lo dice (en consulta, por teléfono o por
 * WhatsApp). Es append-only: revocar añade un evento, no borra el anterior.
 */
import { NextResponse } from "next/server";
import { db } from "@/lib/database";
import { withAuth, type AuthenticatedUser } from "@/lib/auth-middleware";
import { clientScope, ownProfessionalIds } from "@/lib/auth/scope";
import { canContact, recordConsent } from "@/lib/privacy/consent";

/** Texto que el personal confirma haber explicado. Cambiarlo exige subir la versión. */
export const MARKETING_NOTICE_VERSION = "staff-marketing-v1";

async function ownClient(user: AuthenticatedUser, id: string) {
    return db.client.findFirst({ where: { id, shopId: user.shopId!, ...clientScope(await ownProfessionalIds(db, user)) }, select: { id: true } });
}

export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
    return withAuth(async (user: AuthenticatedUser) => {
        const { id } = await params;
        if (!user.shopId || !(await ownClient(user, id))) {
            return NextResponse.json({ error: "Not found" }, { status: 404 });
        }
        const [decision, history] = await Promise.all([
            canContact(db as never, { shopId: user.shopId }, id, "marketing", "whatsapp"),
            db.consentEvent.findMany({
                where: { shopId: user.shopId, clientId: id, purpose: "marketing", channel: "whatsapp" },
                orderBy: { createdAt: "desc" },
                take: 10,
                select: { granted: true, source: true, createdAt: true },
            }),
        ]);
        return NextResponse.json({ allowed: decision.allowed, reason: decision.reasonCode, history });
    }, request as never);
}

export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
    return withAuth(async (user: AuthenticatedUser) => {
        const { id } = await params;
        if (!user.shopId || !(await ownClient(user, id))) {
            return NextResponse.json({ error: "Not found" }, { status: 404 });
        }
        const body = await request.json().catch(() => ({}));
        if (typeof body.granted !== "boolean") {
            return NextResponse.json({ error: "granted debe ser true o false" }, { status: 400 });
        }
        await recordConsent(db as never, { shopId: user.shopId }, {
            clientId: id,
            purpose: "marketing",
            channel: "whatsapp",
            granted: body.granted,
            noticeVersion: body.granted ? MARKETING_NOTICE_VERSION : null,
            source: "staff",
        });
        return NextResponse.json({ allowed: body.granted });
    }, request as never);
}
