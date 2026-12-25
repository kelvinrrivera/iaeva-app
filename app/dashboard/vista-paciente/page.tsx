import Link from "next/link";
import { redirect } from "next/navigation";
import { ExternalLink } from "lucide-react";
import { db } from "@/lib/database";
import { getProfileWithMembership } from "@/lib/auth-utils";
import { canViewAs } from "@/lib/auth/view-as";
import { isAcceptingBookings } from "@/lib/public-booking/shop";
import PatientChat from "@/components/dashboard/PatientChat";

export const dynamic = "force-dynamic";

/** La clínica como la ve un paciente: el chat del asistente y la página de reservas. Solo administradores. */
export default async function VistaPacientePage() {
    const membership = (await getProfileWithMembership())?.memberships[0];
    if (!membership || !canViewAs(membership.role)) redirect("/dashboard/calendar");

    const [shop, faqs] = await Promise.all([
        db.shop.findUniqueOrThrow({
            where: { id: membership.shopId },
            select: { name: true, chatbotPersonality: true, chatbotModelId: true, bookingSlug: true, bookingPageEnabled: true, subscriptionStatus: true },
        }),
        db.fAQ.findMany({ where: { shopId: membership.shopId }, select: { question: true, answer: true } }),
    ]);
    const url = shop.bookingSlug && isAcceptingBookings(shop) ? `/c/${shop.bookingSlug}` : null;

    return (
        <div className="mx-auto max-w-5xl space-y-6">
            <div>
                <h1 className="text-2xl font-black text-charcoal">Así te ve un paciente</h1>
                <p className="mt-1 text-gray-500">Escribe al asistente o recorre la reserva como lo haría un paciente.</p>
            </div>
            <div className="grid gap-8 lg:grid-cols-2">
                <section aria-labelledby="vp-chat" className="min-w-0 space-y-4">
                    <div>
                        <h2 id="vp-chat" className="text-lg font-bold text-charcoal">Por WhatsApp</h2>
                        <p className="text-sm text-gray-500">Es un ensayo: no crea citas ni envía mensajes.</p>
                    </div>
                    <PatientChat
                        shopName={shop.name}
                        systemInstruction={shop.chatbotPersonality ?? ""}
                        faqs={faqs.map((f) => ({ q: f.question, a: f.answer }))}
                        savedModelId={shop.chatbotModelId}
                    />
                </section>
                <section aria-labelledby="vp-web" className="min-w-0 space-y-4">
                    <div>
                        <h2 id="vp-web" className="text-lg font-bold text-charcoal">Reservas online</h2>
                        <p className="text-sm text-gray-500">
                            {url ? "Es tu página real: si terminas la reserva, la cita se crea." : "Tu página de reservas no está activa."}
                        </p>
                    </div>
                    {url ? (
                        <>
                            <iframe
                                src={`${url}?embed=1`}
                                title={`Página de reservas de ${shop.name}`}
                                className="mx-auto block h-[660px] w-full max-w-[390px] rounded-3xl border border-gray-200 bg-white"
                            />
                            <a href={url} target="_blank" rel="noopener noreferrer" className="mx-auto flex w-fit items-center gap-1.5 text-sm font-bold text-primary hover:underline">
                                Abrir en otra pestaña <ExternalLink className="h-4 w-4" aria-hidden />
                            </a>
                        </>
                    ) : (
                        <Link href="/dashboard/reservas-online" className="inline-flex rounded-xl bg-primary px-4 py-2 text-sm font-bold text-white">
                            Configurar reservas online
                        </Link>
                    )}
                </section>
            </div>
        </div>
    );
}
