import { NextResponse } from "next/server";
import { db } from "@/lib/database";
import { withAuth, withAuthAndRole, type AuthenticatedUser } from "@/lib/auth-middleware";
import { validateCreateClient, validateClientQuery } from "@/lib/validations";
import { normalizePhone, phoneLookupVariants, phoneExample } from "@/lib/phone";
import { appointmentScope, clientScope, ownProfessionalIds } from "@/lib/auth/scope";
import { receptionClient } from "@/lib/auth/reception-access";
import type { Role } from "@prisma/client";
import { reactivationCadence, segmentForDays } from "@/lib/clients/reactivation";

/**
 * GET /api/clients
 * Get all clients for the authenticated user's shop
 */
export async function GET(request: Request) {
    return withAuth(async (authUser: AuthenticatedUser) => {
        try {
            const { searchParams } = new URL(request.url);
            const queryParams = Object.fromEntries(searchParams);

            // Validate query params
            const queryValidation = validateClientQuery(queryParams);
            if (!queryValidation.success) {
                return NextResponse.json(
                    {
                        error: "Invalid query parameters",
                        details: queryValidation.error.issues
                    },
                    { status: 400 }
                );
            }

            const shopId = authUser.shopId; // 🔒 SECURITY: Filter by user's shop

            if (!shopId) {
                return NextResponse.json(
                    { error: "User has no shop assigned" },
                    { status: 403 }
                );
            }

            const ownIds = await ownProfessionalIds(db, authUser);

            // Build where clause
            const where: any = {
                shopId, // 🔒 SECURITY: Filter by user's shop
                ...clientScope(ownIds), // Un profesional, solo sus pacientes.
            };

            if (queryValidation.data.search) {
                where.OR = [
                    { name: { contains: queryValidation.data.search, mode: 'insensitive' } },
                    { phoneNumber: { contains: queryValidation.data.search } },
                ];
            }

            if (queryValidation.data.isActive !== undefined) {
                where.isActive = queryValidation.data.isActive;
            }

            const limit = queryValidation.data.limit || 50;
            const page = queryValidation.data.page || 1;
            const [clients, shop, total] = await Promise.all([
                db.client.findMany({
                    where,
                    include: {
                        appointments: {
                            // Última VISITA: una cita pasada que no se canceló ni se perdió.
                            // Sin este filtro, una cita futura salía como «hace -14 d» (E2E-M3).
                            where: { shopId, ...appointmentScope(ownIds), startTime: { lte: new Date() }, status: { notIn: ["CANCELLED", "NO_SHOW"] } },
                            orderBy: { startTime: "desc" },
                            take: 1,
                            include: { service: true }
                        }
                    },
                    // Desempate por id: sin él, dos pacientes con el mismo nombre pueden
                    // saltar de página y uno se repite mientras otro desaparece.
                    orderBy: [
                        // `lastVisit` se calcula, no es una columna: ordenar por ella rompía la consulta.
                        queryValidation.data.sortBy && queryValidation.data.sortBy !== 'lastVisit'
                            ? { [queryValidation.data.sortBy]: queryValidation.data.sortOrder || 'asc' }
                            : { name: "asc" },
                        { id: "asc" },
                    ],
                    take: limit,
                    skip: (page - 1) * limit,
                }),
                db.shop.findUnique({ where: { id: shopId }, select: { shopType: true } }),
                db.client.count({ where }),
            ]);

            const cadence = reactivationCadence(shop?.shopType);

            // Permiso de marketing por WhatsApp: vale la decisión más reciente de cada persona.
            const consentEvents = clients.length
                ? await db.consentEvent.findMany({
                    where: { shopId, clientId: { in: clients.map(c => c.id) }, purpose: "marketing", channel: "whatsapp" },
                    orderBy: { createdAt: "desc" },
                    select: { clientId: true, granted: true },
                })
                : [];
            const marketingConsent = new Map<string, boolean>();
            for (const e of consentEvents) {
                if (!marketingConsent.has(e.clientId)) marketingConsent.set(e.clientId, e.granted);
            }

            // Map to include totalSpent, lastVisit and reactivation segment
            const now = Date.now();
            const mappedClients = clients.map(client => {
                const lastApt = client.appointments[0];
                const daysSinceLastVisit = lastApt
                    ? Math.floor((now - new Date(lastApt.startTime).getTime()) / 86_400_000)
                    : null;

                const segment = segmentForDays(daysSinceLastVisit, cadence);

                return {
                    id: client.id,
                    name: client.name || "Sin nombre",
                    phoneNumber: client.phoneNumber,
                    email: client.email,
                    lastVisit: lastApt ? lastApt.startTime : null,
                    daysSinceLastVisit,
                    segment,
                    reactivationSentAt: (client as any).reactivationSentAt ?? null,
                    visitCount: client.visitCount,
                    marketingConsent: marketingConsent.get(client.id) === true,
                    isActive: client.isActive,
                };
            });

            return NextResponse.json({ clients: mappedClients, cadence, total, page, limit });
        } catch (error) {
            console.error('Error fetching clients:', error);
            return NextResponse.json(
                { error: "Failed to fetch clients" },
                { status: 500 }
            );
        }
    }, request as any);
}

/**
 * POST /api/clients
 * Create a new client for the authenticated user's shop
 * Requires: ORG_ADMIN or TEAM_LEADER role
 */
export async function POST(request: Request) {
    return withAuthAndRole(async (authUser: AuthenticatedUser) => {
        try {
            const body = await request.json();

            // ✅ Validate input with Zod
            const validation = validateCreateClient(body);
            if (!validation.success) {
                return NextResponse.json(
                    {
                        error: "Validation failed",
                        details: validation.error.issues
                    },
                    { status: 400 }
                );
            }

            const clientData = validation.data;
            const shopId = authUser.shopId; // 🔒 SECURITY: User's shop ID

            if (!shopId) {
                return NextResponse.json(
                    { error: "User has no shop assigned" },
                    { status: 403 }
                );
            }

            // Se guarda en el formato de WhatsApp (prefijo de país, sin «+») para que
            // coincida con el paciente que luego escribe por WhatsApp.
            const shop = await db.shop.findUnique({ where: { id: shopId }, select: { country: true } });
            const phoneNumber = normalizePhone(clientData.phoneNumber, shop?.country);
            if (!phoneNumber) {
                return NextResponse.json(
                    { error: `Teléfono no válido. Ejemplo: ${phoneExample(shop?.country)}` },
                    { status: 400 }
                );
            }

            // Check if client already exists
            const existingClient = await db.client.findFirst({
                where: {
                    phoneNumber: { in: phoneLookupVariants(phoneNumber, clientData.phoneNumber) },
                    shopId,
                }
            });

            if (existingClient) {
                return NextResponse.json(
                    {
                        error: "Client already exists",
                        client: authUser.role === 'RECEPTIONIST' ? receptionClient(existingClient) : existingClient
                    },
                    { status: 409 }
                );
            }

            // Create client for the user's shop
            const client = await db.client.create({
                data: {
                    name: clientData.name,
                    phoneNumber,
                    email: clientData.email,
                    // Las notas de la ficha no son de recepción: no las lee ni las escribe.
                    notes: authUser.role === 'RECEPTIONIST' ? undefined : clientData.notes,
                    preferredContact: clientData.preferredContact,
                    shopId, // 🔒 SECURITY: Assign to user's shop
                }
            });

            return NextResponse.json(authUser.role === 'RECEPTIONIST' ? receptionClient(client) : client, { status: 201 });
        } catch (error) {
            console.error('Error creating client:', error);
            return NextResponse.json(
                { error: "Failed to create client" },
                { status: 500 }
            );
        }
    }, request as any, ['ORG_ADMIN', 'TEAM_LEADER', 'RECEPTIONIST'] as Role[]);
}
