import { z } from "zod";
import { NextResponse } from "next/server";
import { db } from "@/lib/database";
import { ownProfessionalIds, ownsProfessional } from "@/lib/auth/scope";
import { withAuth, type AuthenticatedUser } from "@/lib/auth-middleware";

export async function GET(request: Request) {
    return withAuth(async (authUser: AuthenticatedUser) => {
        try {
            const { searchParams } = new URL(request.url);
            const professionalId = searchParams.get("professionalId");

            if (!professionalId) {
                return NextResponse.json({ error: "professionalId is required" }, { status: 400 });
            }

            const shopId = authUser.shopId;

            if (!shopId) {
                return NextResponse.json(
                    { error: "User has no shop assigned" },
                    { status: 403 }
                );
            }

            // 🔒 SECURITY: Verificar que el profesional pertenezca al shop del usuario
            const professional = await db.professional.findFirst({
                where: {
                    id: professionalId,
                    shopId
                }
            });

            if (!professional || !ownsProfessional(await ownProfessionalIds(db, authUser), professional.id)) {
                return NextResponse.json({ error: "Professional not found" }, { status: 404 });
            }

            const blocks = await db.timeBlock.findMany({
                where: { professionalId },
                orderBy: { startTime: "asc" }
            });

            return NextResponse.json(blocks);
        } catch (error) {
            return NextResponse.json({ error: "Failed to fetch time blocks" }, { status: 500 });
        }
    }, request as any);
}

/** E2E-M8: antes `{}` o una fecha inválida daban 500. */
const blockSchema = z.object({
    professionalId: z.string().min(1),
    name: z.string().max(120).optional(),
    reason: z.string().max(120).optional(),
    type: z.string().optional().transform((t) => (t || 'BREAK').toUpperCase())
        .pipe(z.enum(['BREAK', 'VACATION', 'ABSENCE', 'BLOCK', 'EXTERNAL'])),
    startTime: z.coerce.date(),
    endTime: z.coerce.date(),
}).refine((b) => b.endTime > b.startTime, { message: 'El fin debe ser posterior al inicio.', path: ['endTime'] });

export async function POST(request: Request) {
    return withAuth(async (authUser: AuthenticatedUser) => {
        try {
            const parsed = blockSchema.safeParse(await request.json().catch(() => null));
            if (!parsed.success) {
                return NextResponse.json({ error: "Bloqueo no válido", details: parsed.error.flatten() }, { status: 400 });
            }
            const data = parsed.data;

            const shopId = authUser.shopId;

            if (!shopId) {
                return NextResponse.json(
                    { error: "User has no shop assigned" },
                    { status: 403 }
                );
            }

            // 🔒 SECURITY: Verificar que el profesional pertenezca al shop del usuario
            const professional = await db.professional.findFirst({
                where: {
                    id: data.professionalId,
                    shopId
                }
            });

            if (!professional || !ownsProfessional(await ownProfessionalIds(db, authUser), professional.id)) {
                return NextResponse.json({ error: "Professional not found in your shop" }, { status: 404 });
            }

            const block = await db.timeBlock.create({
                data: {
                    name: data.name || data.reason || "Bloqueo Administrativo",
                    type: data.type,
                    startTime: data.startTime,
                    endTime: data.endTime,
                    professionalId: data.professionalId
                }
            });

            return NextResponse.json(block);
        } catch (error: any) {
            console.error("Block Creation Failed:", error);
            return NextResponse.json({
                error: "Failed to create time block"
            }, { status: 500 });
        }
    }, request as any);
}

export async function DELETE(request: Request) {
    return withAuth(async (authUser: AuthenticatedUser) => {
        try {
            const { searchParams } = new URL(request.url);
            const id = searchParams.get("id");

            if (!id) return NextResponse.json({ error: "ID is required" }, { status: 400 });

            const shopId = authUser.shopId;

            if (!shopId) {
                return NextResponse.json(
                    { error: "User has no shop assigned" },
                    { status: 403 }
                );
            }

            // 🔒 SECURITY: Verificar que el block pertenezca a un profesional del shop
            const block = await db.timeBlock.findUnique({
                where: { id },
                include: {
                    professional: true
                }
            });

            if (!block || block.professional.shopId !== shopId || !ownsProfessional(await ownProfessionalIds(db, authUser), block.professionalId)) {
                return NextResponse.json({ error: "Time block not found" }, { status: 404 });
            }

            await db.timeBlock.delete({ where: { id } });
            return NextResponse.json({ success: true });
        } catch (error) {
            return NextResponse.json({ error: "Failed to delete time block" }, { status: 500 });
        }
    }, request as any);
}
