import { CLINIC_MANAGER_ROLES } from '@/lib/auth/route-roles';
import { NextResponse } from "next/server";
import { checkPersonalityText } from '@/lib/ai/disclosure';
import { db } from "@/lib/database";
import { withAuthAndRole, type AuthenticatedUser } from "@/lib/auth-middleware";
import { getDefaultJerga } from "@/lib/whatsapp/jerga-defaults";

/**
 * GET /api/chatbot/config
 * Get chatbot configuration for the user's shop
 */
export async function GET(request: Request) {
    return withAuthAndRole(async (authUser: AuthenticatedUser) => {
        try {
            const shopId = authUser.shopId;
            if (!shopId) {
                return NextResponse.json(
                    { error: "Shop not found" },
                    { status: 404 }
                );
            }

            const [faqs, shop] = await Promise.all([
                db.fAQ.findMany({
                    where: { shopId },
                    orderBy: { createdAt: 'asc' }
                }),
                db.shop.findUnique({
                    where: { id: shopId },
                    select: { chatbotPersonality: true, chatbotJerga: true, chatbotModelId: true, country: true, assistantSupervised: true, whatsappProvider: true }
                })
            ]);

            const defaultJerga = getDefaultJerga(shop?.country);

            return NextResponse.json({
                personality: shop?.chatbotPersonality || "",
                jerga: shop?.chatbotJerga || defaultJerga,
                chatbotModelId: shop?.chatbotModelId || null,
                defaultJerga,
                country: shop?.country || "DO",
                assistantSupervised: shop?.assistantSupervised ?? false,
                canSupervise: shop?.whatsappProvider === 'META',
                faqs: (faqs || []).map(f => ({ q: f.question, a: f.answer }))
            });
        } catch (error) {
            console.error("Error fetching chatbot config:", error);
            return NextResponse.json(
                { error: "Failed to fetch configuration" },
                { status: 500 }
            );
        }
    }, request as any, CLINIC_MANAGER_ROLES);
}

/**
 * POST /api/chatbot/config
 * Save chatbot configuration
 */
export async function POST(request: Request) {
    // Cambia cómo habla el asistente con los pacientes: dueño o líder (E2E-H1).
    return withAuthAndRole(async (authUser: AuthenticatedUser) => {
        try {
            const { faqs, personality, jerga, chatbotModelId, assistantSupervised } = await request.json();

            // AI Act art. 50.1 (T21): la clínica ajusta el tono, pero no puede pedir que el
            // asistente oculte que es una IA ni que se presente como personal sanitario.
            const personalityCheck = checkPersonalityText(personality);
            if (!personalityCheck.allowed) {
                return NextResponse.json(
                    { error: personalityCheck.violations.join(' ') },
                    { status: 400 }
                );
            }
            const shopId = authUser.shopId;

            if (!shopId) {
                return NextResponse.json(
                    { error: "Shop not found" },
                    { status: 404 }
                );
            }

            // El modo de aprobación solo existe en la conexión directa con Meta. Activarlo en
            // otra haría creer que alguien revisa respuestas que en realidad salen solas.
            if (assistantSupervised === true) {
                const shop = await db.shop.findUnique({ where: { id: shopId }, select: { whatsappProvider: true } });
                if (shop?.whatsappProvider !== 'META') {
                    return NextResponse.json(
                        { error: 'Para aprobar las respuestas antes de enviarlas, conecta primero el WhatsApp de la clínica en Ajustes.' },
                        { status: 400 }
                    );
                }
            }

            // Save personality, jerga and FAQs in parallel
            await Promise.all([
                db.shop.update({
                    where: { id: shopId },
                    data: {
                        chatbotPersonality: personality || null,
                        chatbotJerga: jerga || null,
                        ...(typeof assistantSupervised === 'boolean' && { assistantSupervised }),
                        ...(chatbotModelId !== undefined && { chatbotModelId: chatbotModelId || null }),
                    }
                }),
                db.fAQ.deleteMany({ where: { shopId } }).then(() => {
                    if (faqs && Array.isArray(faqs) && faqs.length > 0) {
                        return db.fAQ.createMany({
                            data: faqs.map((faq: any) => ({
                                shopId,
                                question: faq.q,
                                answer: faq.a
                            }))
                        });
                    }
                })
            ]);

            return NextResponse.json({ success: true });
        } catch (error) {
            console.error("Error saving chatbot config:", error);
            return NextResponse.json(
                { error: "Failed to save configuration" },
                { status: 500 }
            );
        }
    }, request as any, ['ORG_ADMIN', 'TEAM_LEADER']);
}
