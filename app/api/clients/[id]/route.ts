import { NextResponse } from 'next/server';
import { db } from '@/lib/database';
import { withAuth, type AuthenticatedUser } from '@/lib/auth-middleware';
import { z } from 'zod';
import { normalizePhone, phoneExample } from '@/lib/phone';
import { INBOX_ROLES } from '@/lib/inbox/permissions';
import { listNotes } from '@/lib/inbox/queries';
import { appointmentScope, clientScope, ownProfessionalIds } from '@/lib/auth/scope';
import { receptionClient } from '@/lib/auth/reception-access';

const patchSchema = z.object({
    name: z.string().max(120).nullable().optional(),
    phoneNumber: z.string().max(30).optional(),
    email: z.string().email().nullable().optional(),
    notes: z.string().max(2000).nullable().optional(),
    isActive: z.boolean().optional(),

    // Preferencia lingüística individual (T41).
    //
    // Gana sobre el default de la clínica y **no cambia la jurisdicción**: atender a
    // alguien en portugués no somete su cita a la ley brasileña.
    //
    // `preferredAddress` es un conjunto cerrado, no texto libre: ese valor acaba en el
    // prompt del modelo, que es superficie de inyección. La base lo vuelve a exigir con
    // un CHECK.
    preferredLocale: z.string().max(20).nullable().optional(),
    preferredAddress: z.enum(['tu', 'usted', 'vos']).nullable().optional(),
});

/**
 * Ficha para recepción: contacto y citas. Sin notas, chat, gasto, deuda ni bonos; no se
 * consultan, para que no haya nada que ocultar después.
 */
async function receptionDetail(id: string, shopId: string) {
    const client = await db.client.findFirst({ where: { id, shopId } });
    if (!client) return NextResponse.json({ error: 'Client not found' }, { status: 404 });
    const [appointments, conversation] = await Promise.all([
        db.appointment.findMany({
            where: { shopId, clientId: id },
            orderBy: { startTime: 'desc' },
            take: 200,
            select: {
                id: true, startTime: true, endTime: true, status: true,
                service: { select: { id: true, name: true } },
                professional: { select: { id: true, name: true } },
            },
        }),
        db.whatsAppConversation.findUnique({
            where: { phoneNumber_shopId: { phoneNumber: client.phoneNumber, shopId } },
            select: { id: true },
        }),
    ]);
    const count = (s: string) => appointments.filter((a) => a.status === s).length;
    const next = appointments.filter((a) => (a.status === 'SCHEDULED' || a.status === 'CONFIRMED') && a.startTime > new Date()).at(-1);
    return NextResponse.json({
        client: receptionClient(client),
        stats: {
            totalAppointments: appointments.length,
            completedCount: count('COMPLETED'),
            cancelledCount: count('CANCELLED'),
            noShowCount: count('NO_SHOW'),
            totalSpent: 0,
            avgDaysBetween: null,
            lastVisitAt: appointments.find((a) => a.status === 'COMPLETED')?.startTime ?? null,
            nextAppointmentAt: next?.startTime ?? null,
            nextAppointmentService: next?.service?.name ?? null,
        },
        favoriteServices: [],
        memberships: [],
        appointments: appointments.map((a) => ({ ...a, paidAmountMinor: null, paymentMethod: null })),
        chatHistory: [],
        conversation,
        conversationNotes: [],
    });
}

/**
 * GET /api/clients/[id]
 * Returns the client with all aggregated data needed for the detail page:
 * memberships (active + history), appointments (history + stats),
 * favorite services, fidelity progress.
 */
export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
    return withAuth(async (authUser: AuthenticatedUser) => {
        const { id } = await params;
        const shopId = authUser.shopId;
        if (!shopId) return NextResponse.json({ error: 'No shop' }, { status: 403 });

        if (authUser.role === 'RECEPTIONIST') return receptionDetail(id, shopId);

        const ownIds = await ownProfessionalIds(db, authUser);
        const client = await db.client.findFirst({
            where: { id, shopId, ...clientScope(ownIds) },
            include: {
                memberships: {
                    include: { plan: true },
                    orderBy: [{ status: 'asc' }, { createdAt: 'desc' }],
                },
                appointments: {
                    where: appointmentScope(ownIds),
                    include: {
                        service: { select: { id: true, name: true, priceMinor: true } },
                        professional: { select: { id: true, name: true } },
                    },
                    orderBy: { startTime: 'desc' },
                    take: 200,
                },
                chatHistory: {
                    orderBy: { createdAt: 'asc' },
                    take: 500,
                    select: { id: true, role: true, content: true, createdAt: true },
                },
            },
        });

        if (!client) {
            return NextResponse.json({ error: 'Client not found' }, { status: 404 });
        }

        // Aggregate stats from appointments
        const completed = client.appointments.filter(a => a.status === 'COMPLETED');
        const cancelled = client.appointments.filter(a => a.status === 'CANCELLED');
        const noShows = client.appointments.filter(a => a.status === 'NO_SHOW');
        const upcoming = client.appointments.filter(
            a => a.status === 'SCHEDULED' || a.status === 'CONFIRMED'
        );

        const totalSpent = completed.reduce((sum, a) => sum + (a.paidAmountMinor || 0), 0);

        // Frequency: average days between completed visits
        let avgDaysBetween: number | null = null;
        if (completed.length >= 2) {
            const sorted = [...completed].sort(
                (a, b) => new Date(a.startTime).getTime() - new Date(b.startTime).getTime()
            );
            let totalDays = 0;
            for (let i = 1; i < sorted.length; i++) {
                totalDays += (new Date(sorted[i].startTime).getTime() - new Date(sorted[i - 1].startTime).getTime()) / 86400000;
            }
            avgDaysBetween = Math.round(totalDays / (sorted.length - 1));
        }

        // Top services by occurrence
        // `revenue` y `priceMinor` van en unidades menores (DEF-002).
        const serviceCounts = new Map<string, { id: string; name: string; priceMinor: number; count: number; revenue: number }>();
        for (const a of completed) {
            if (!a.service) continue;
            const cur = serviceCounts.get(a.service.id) || { ...a.service, count: 0, revenue: 0 };
            cur.count += 1;
            cur.revenue += a.paidAmountMinor || 0;
            serviceCounts.set(a.service.id, cur);
        }
        const favoriteServices = Array.from(serviceCounts.values())
            .sort((a, b) => b.count - a.count)
            .slice(0, 5);

        // Next appointment
        const nextAppointment = upcoming.length > 0
            ? upcoming.reduce((soonest, a) =>
                new Date(a.startTime) < new Date(soonest.startTime) ? a : soonest
            )
            : null;

        // Last visit
        const lastVisit = completed.length > 0 ? completed[0] : null; // appointments are desc-sorted

        // Conversación de WhatsApp del paciente y sus notas internas.
        // Las notas que el equipo escribe en la bandeja se guardan por conversación; la ficha
        // las muestra junto a las notas propias del paciente. Mismo criterio de acceso que la
        // bandeja (INBOX_ROLES): quien no puede abrir la conversación tampoco ve sus notas.
        const conversation = await db.whatsAppConversation.findUnique({
            where: { phoneNumber_shopId: { phoneNumber: client.phoneNumber, shopId } },
            select: { id: true },
        });
        const canUseInbox = !!authUser.role && INBOX_ROLES.includes(authUser.role);
        let conversationNotes: Array<{ id: string; body: string; createdAt: string; authorName: string }> = [];
        if (conversation && canUseInbox) {
            const notes = await listNotes(db, { shopId }, conversation.id);
            const authors = notes.length
                ? await db.user.findMany({
                    where: { id: { in: [...new Set(notes.map((n) => n.authorId))] } },
                    select: { id: true, name: true, email: true },
                })
                : [];
            const nameOf = new Map(authors.map((a) => [a.id, a.name || a.email || 'Equipo']));
            conversationNotes = notes.map((n) => ({
                id: n.id,
                body: n.body,
                createdAt: n.createdAt,
                authorName: nameOf.get(n.authorId) ?? 'Equipo',
            }));
        }

        return NextResponse.json({
            client: {
                id: client.id,
                name: client.name,
                phoneNumber: client.phoneNumber,
                email: client.email,
                notes: client.notes,
                isActive: client.isActive,
                debtAmount: client.debtAmountMinor,
                visitCount: client.visitCount,
                createdAt: client.createdAt,
                preferredContact: client.preferredContact,
            },
            stats: {
                totalAppointments: client.appointments.length,
                completedCount: completed.length,
                cancelledCount: cancelled.length,
                noShowCount: noShows.length,
                totalSpent,
                avgDaysBetween,
                lastVisitAt: lastVisit?.startTime ?? null,
                nextAppointmentAt: nextAppointment?.startTime ?? null,
                nextAppointmentService: nextAppointment?.service?.name ?? null,
            },
            favoriteServices,
            memberships: client.memberships,
            appointments: client.appointments,
            chatHistory: client.chatHistory,
            conversation: conversation && canUseInbox ? { id: conversation.id } : null,
            conversationNotes,
        });
    }, request as any);
}

/**
 * PATCH /api/clients/[id]
 * Update client fields (name, phone, email, notes, isActive).
 */
export async function PATCH(request: Request, { params }: { params: Promise<{ id: string }> }) {
    return withAuth(async (authUser: AuthenticatedUser) => {
        const { id } = await params;
        const shopId = authUser.shopId;
        if (!shopId) return NextResponse.json({ error: 'No shop' }, { status: 403 });

        const existing = await db.client.findFirst({
            where: { id, shopId, ...clientScope(await ownProfessionalIds(db, authUser)) },
            select: { id: true },
        });
        if (!existing) return NextResponse.json({ error: 'Client not found' }, { status: 404 });

        const body = await request.json();
        const parsed = patchSchema.safeParse(body);
        if (!parsed.success) {
            return NextResponse.json({ error: 'Invalid input', details: parsed.error.flatten() }, { status: 400 });
        }

        const data = { ...parsed.data };
        if (authUser.role === 'RECEPTIONIST' && (data.notes !== undefined || data.isActive !== undefined)) {
            return NextResponse.json({ error: 'Recepción no puede cambiar las notas ni el estado de la ficha.' }, { status: 403 });
        }
        if (data.phoneNumber !== undefined) {
            const shop = await db.shop.findUnique({ where: { id: shopId }, select: { country: true } });
            const phone = normalizePhone(data.phoneNumber, shop?.country);
            if (!phone) {
                return NextResponse.json({ error: `Teléfono no válido. Ejemplo: ${phoneExample(shop?.country)}` }, { status: 400 });
            }
            data.phoneNumber = phone;
        }

        try {
            const client = await db.client.update({
                where: { id },
                data,
            });
            return NextResponse.json({ client: authUser.role === 'RECEPTIONIST' ? receptionClient(client) : client });
        } catch (err: any) {
            // P2002 unique constraint (shopId+phoneNumber)
            if (err?.code === 'P2002') {
                return NextResponse.json({ error: 'Ya existe otro cliente con ese número en este negocio.' }, { status: 409 });
            }
            throw err;
        }
    }, request as any);
}
