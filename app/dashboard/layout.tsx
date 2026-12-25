import { planName, TRIAL_DAYS } from '@/lib/billing/plans';
import { hasServiceAccess } from '@/lib/billing/access';
import Link from "next/link";
import Image from "next/image";
import { redirect } from "next/navigation";
import { cookies } from "next/headers";
import { ACTIVE_SHOP_COOKIE, needsShopSelection } from "@/lib/tenancy/active-shop-server";
import {
    Stethoscope as DentalIcon,
    Sparkles as AestheticIcon,
    HeartPulse as TherapyIcon,
} from "lucide-react";
import { getProfileWithMembership } from "@/lib/auth-utils";
import { TerminologyProvider } from "@/contexts/TerminologyContext";
import { getTerminology } from "@/lib/terminology";
import ProfileMenu from "@/components/dashboard/ProfileMenu";
import SidebarNav from "@/components/dashboard/SidebarNav";
import MobileSidebar from "@/components/dashboard/MobileSidebar";
import DashboardHeaderTitle from "@/components/dashboard/DashboardHeaderTitle";
import { ViewAsBanner, ViewAsButton } from "@/components/dashboard/ViewAs";
import { canViewAs, isViewableRole } from "@/lib/auth/view-as";
import { RoleProvider } from "@/components/dashboard/RoleContext";
import { db } from "@/lib/database";
import { DashboardProviders } from "@/components/dashboard/DashboardProviders";

function getShopIcon(shopType?: string) {
    switch (shopType) {
        case "DENTAL_CLINIC": return DentalIcon;
        case "AESTHETIC_CENTER": return AestheticIcon;
        case "THERAPY_CENTER": return TherapyIcon;
        case "WELLNESS_CENTER": return TherapyIcon;
        default: return DentalIcon;
    }
}

function getShopTypeBadge(shopType?: string): string {
    switch (shopType) {
        case "DENTAL_CLINIC": return "Clínica Dental";
        case "AESTHETIC_CENTER": return "Estética";
        case "THERAPY_CENTER": return "Terapia";
        case "WELLNESS_CENTER": return "Bienestar";
        default: return "Negocio";
    }
}

export default async function DashboardLayout({
    children,
}: {
    children: React.ReactNode;
}) {
    const profile = await getProfileWithMembership();

    // E2E-H5: con varias clínicas hay que elegir una; la elegida va primera.
    const cookieStore = await cookies();
    if (profile && needsShopSelection(profile.memberships, cookieStore.get(ACTIVE_SHOP_COOKIE)?.value)) {
        redirect('/seleccionar-clinica');
    }
    const hasSeveralShops = (profile?.memberships.length ?? 0) > 1;

    const membership = profile?.memberships[0];
    const role = membership?.role || "PROFESSIONAL";
    const shop = membership?.shop;
    // «Ver como»: `role` ya es el de la vista; el real decide si se ofrece el botón.
    const mayViewAs = canViewAs(membership?.realRole);
    const viewing = mayViewAs && membership?.realRole !== role && isViewableRole(role) ? role : null;

    // New users with no shop/membership must complete onboarding first
    if (!membership || !shop) {
        redirect('/onboarding');
    }

    // Para elegir de quién es la agenda en la vista de profesional.
    const viewPros = viewing === 'PROFESSIONAL'
        ? await db.professional.findMany({ where: { shopId: shop.id }, select: { id: true, name: true }, orderBy: { name: 'asc' } })
        : [];

    const shopType = shop?.shopType || "DENTAL_CLINIC";
    const plan = shop?.plan || "TEAM";

    const terminology = getTerminology(shopType as any);
    const ShopIcon = getShopIcon(shopType);

    // Helper to check if a feature is available for the current plan
    const canAccessByPlan = (minPlan: "SOLO" | "TEAM" | "BUSINESS"): boolean => {
        const planOrder: Record<string, number> = { SOLO: 1, TEAM: 2, BUSINESS: 3 };
        return planOrder[plan] >= planOrder[minPlan];
    };

    // Menú agrupado por la tarea que resuelve, no por cómo está construido.
    // El permiso fino lo aplica el servidor; este menú solo decide qué se ofrece.
    const ALL = ["SUPER_ADMIN", "ORG_ADMIN", "TEAM_LEADER", "PROFESSIONAL"];
    const DESK = [...ALL, "RECEPTIONIST"]; // El día a día: también recepción (lib/auth/reception-access.ts).
    const LEADS = ["SUPER_ADMIN", "ORG_ADMIN", "TEAM_LEADER"];
    const ADMINS = ["SUPER_ADMIN", "ORG_ADMIN"];
    type Item = { name: string; iconName: string; href: string; roles: string[]; minPlan: "SOLO" | "TEAM" | "BUSINESS" };
    const allNavGroups: { label: string | null; items: Item[] }[] = [
        {
            label: null,
            items: [
                { name: "Resumen", iconName: "LayoutDashboard", href: "/dashboard", roles: LEADS, minPlan: "SOLO" },
                { name: "Agenda", iconName: "Calendar", href: "/dashboard/calendar", roles: DESK, minPlan: "SOLO" },
                // Llenado de huecos: las cancelaciones se ofrecen solas a la lista de espera y a quien pidió adelantar.
                { name: "Llenado de huecos", iconName: "Repeat", href: "/dashboard/huecos", roles: LEADS, minPlan: "SOLO" },
                { name: "Sala de espera", iconName: "ListOrdered", href: "/dashboard/sala-de-espera", roles: DESK, minPlan: "SOLO" },
                // Bandeja (T47). También PROFESSIONAL: quien atiende necesita poder responder.
                { name: "Conversaciones", iconName: "Inbox", href: "/dashboard/inbox", roles: DESK, minPlan: "SOLO" },
            ],
        },
        {
            label: terminology.client.clients,
            items: [
                { name: `Ficha de ${terminology.client.clients.toLowerCase()}`, iconName: "Contact", href: "/dashboard/clients", roles: DESK, minPlan: "SOLO" },
                { name: "Membresías", iconName: "Ticket", href: "/dashboard/memberships", roles: ADMINS, minPlan: "TEAM" },
            ],
        },
        {
            label: "Asistente de WhatsApp",
            items: [
                { name: "Comportamiento", iconName: "Sparkles", href: "/dashboard/chatbot", roles: ADMINS, minPlan: "SOLO" },
                { name: "Respuestas", iconName: "BookOpen", href: "/dashboard/knowledge", roles: LEADS, minPlan: "SOLO" },
                { name: "Estado de la conexión", iconName: "Signal", href: "/dashboard/channel", roles: LEADS, minPlan: "SOLO" },
            ],
        },
        {
            label: "Negocio",
            items: [
                { name: "Finanzas", iconName: "Wallet", href: "/dashboard/finance", roles: ADMINS, minPlan: "SOLO" },
                { name: "Analíticas", iconName: "BarChart3", href: "/dashboard/analytics", roles: LEADS, minPlan: "SOLO" },
                { name: "Impacto del asistente", iconName: "TrendingUp", href: "/dashboard/outcomes", roles: LEADS, minPlan: "SOLO" },
            ],
        },
        {
            label: "Clínica",
            items: [
                { name: "Servicios y precios", iconName: "Stethoscope", href: "/dashboard/services", roles: ADMINS, minPlan: "SOLO" },
                // En Consulta solo sirve para dar acceso a recepción.
                { name: plan === "SOLO" ? "Equipo" : terminology.professional.professionals, iconName: "Users", href: "/dashboard/team", roles: LEADS, minPlan: "SOLO" },
                { name: "Horarios", iconName: "Clock", href: "/dashboard/availability", roles: ALL, minPlan: "SOLO" },
                { name: "Reservas online", iconName: "Globe", href: "/dashboard/reservas-online", roles: ADMINS, minPlan: "SOLO" },
                { name: "Sedes", iconName: "MapPin", href: "/dashboard/locations", roles: ADMINS, minPlan: "BUSINESS" },
                { name: "Plan y facturación", iconName: "CreditCard", href: "/dashboard/billing", roles: ADMINS, minPlan: "SOLO" },
                { name: "Ajustes", iconName: "Settings", href: "/dashboard/settings", roles: ADMINS, minPlan: "SOLO" },
            ],
        },
    ];

    const navGroups = allNavGroups
        .map((g) => ({
            label: g.label,
            items: g.items
                .filter((item) => item.roles.includes(role) && canAccessByPlan(item.minPlan))
                .map(({ name, iconName, href }) => ({ name, iconName, href })),
        }))
        .filter((g) => g.items.length > 0);

    return (
        <TerminologyProvider shopType={shopType as any}>
        <DashboardProviders>
            <a href="#main-content" className="skip-to-content">Saltar al contenido</a>
            <div className="flex h-screen bg-[#F5F7FA] overflow-hidden text-sm">
                {/* ── Sidebar ── */}
                <aside className="hidden md:flex w-60 bg-white border-r border-gray-100 flex-col shrink-0">
                    {/* Logo */}
                    <div className="px-5 py-5 flex items-center gap-3 border-b border-gray-100">
                        <div className="w-8 h-8 shrink-0">
                            <Image src="/logo-icon.svg" alt="IAEVA" width={32} height={32} />
                        </div>
                        <div className="min-w-0">
                            <span className="block text-sm font-bold text-charcoal leading-tight">IAEVA</span>
                            <span className="block text-[11px] text-gray-400">
                                {getShopTypeBadge(shopType)}
                            </span>
                        </div>
                    </div>

                    {/* Shop info */}
                    {shop && (
                        <div className="px-5 py-3 border-b border-gray-100">
                            <p className="text-xs font-bold text-charcoal truncate">{shop.name}</p>
                            <p className="text-[11px] text-gray-400 mt-0.5">Plan {planName(shop.plan)}</p>
                            {hasSeveralShops && (
                                <Link href="/seleccionar-clinica" className="text-[11px] font-semibold text-primary hover:underline mt-1 inline-block">
                                    Cambiar de clínica
                                </Link>
                            )}
                        </div>
                    )}

                    {/* Nav */}
                    <SidebarNav groups={navGroups} />

                    {/* Help link */}
                    <div className="px-3 mt-auto">
                        <a
                            href="/guia"
                            target="_blank"
                            rel="noopener noreferrer"
                            className="flex items-center gap-2.5 px-3 py-2 text-xs font-medium text-gray-400 hover:text-primary hover:bg-primary/5 rounded-lg transition-colors"
                        >
                            <svg className="h-4 w-4" fill="none" viewBox="0 0 24 24" strokeWidth={1.5} stroke="currentColor">
                                <path strokeLinecap="round" strokeLinejoin="round" d="M9.879 7.519c1.171-1.025 3.071-1.025 4.242 0 1.172 1.025 1.172 2.687 0 3.712-.203.179-.43.326-.67.442-.745.361-1.45.999-1.45 1.827v.75M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0Zm-9 5.25h.008v.008H12v-.008Z" />
                            </svg>
                            Guía de uso
                        </a>
                    </div>

                    {/* Profile */}
                    <div className="p-3 border-t border-gray-100">
                        <ProfileMenu
                            profile={profile}
                            role={role}
                            terminology={terminology}
                            shop={shop}
                        />
                    </div>
                </aside>

                {/* ── Main ── */}
                <main className="flex-1 flex flex-col overflow-hidden">
                    {/* Header */}
                    <header className="h-14 shrink-0 border-b border-gray-100 flex items-center px-4 md:px-6 bg-white/90 backdrop-blur-sm sticky top-0 z-40 justify-between gap-3">
                        <div className="flex items-center gap-2 min-w-0">
                            {/* Mobile hamburger */}
                            <MobileSidebar
                                navGroups={navGroups}
                                shopName={shop?.name}
                                shopTypeBadge={getShopTypeBadge(shopType)}
                                planLabel={shop?.plan}
                                canSwitchShop={hasSeveralShops}
                            />
                            <DashboardHeaderTitle groups={navGroups} shopName={shop?.name} />
                        </div>
                        <div className="flex items-center gap-3 shrink-0">
                            <span className="text-xs text-gray-500 hidden sm:block">
                                {role === "ORG_ADMIN" ? "Administrador" : role === "SUPER_ADMIN" ? "Superadministrador" : role === "TEAM_LEADER" ? "Responsable de equipo" : role === "RECEPTIONIST" ? "Recepción" : terminology.professional.professional}
                            </span>
                            {mayViewAs && <ViewAsButton viewing={viewing} />}
                        </div>
                    </header>

                    {viewing && <ViewAsBanner viewing={viewing} professionals={viewPros} professionalId={membership.viewProfessionalId} />}

                    {/* Sin servicio: sin tarjeta, cancelada o impagada. El asistente está parado. */}
                    {shop && !hasServiceAccess(shop as any) && (
                        <div className="bg-amber-50 border-b border-amber-200 px-4 md:px-6 py-3">
                            <div className="max-w-7xl mx-auto flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3">
                                <p className="text-sm text-amber-900">
                                    {(shop as any).subscriptionStatus === 'pending_payment' ? (
                                        <><strong>Tu asistente aún no responde a pacientes.</strong> Elige tu plan y añade tu tarjeta para empezar tus {TRIAL_DAYS} días gratis. No se cobra nada hasta que termine la prueba.</>
                                    ) : (
                                        <><strong>Tu asistente está parado.</strong> Tu suscripción no está activa. Elige un plan para que vuelva a responder.</>
                                    )}
                                </p>
                                {LEADS.includes(role) && <Link
                                    href="/dashboard/plans"
                                    className="inline-flex items-center px-4 py-1.5 bg-amber-600 text-white rounded-lg text-sm font-semibold hover:bg-amber-700 shrink-0"
                                >
                                    {(shop as any).subscriptionStatus === 'pending_payment' ? 'Empezar la prueba' : 'Ver planes'}
                                </Link>}
                            </div>
                        </div>
                    )}

                    {/* Reconnect banner */}
                    {(shop as any)?.needsReconnect && (
                        <div className="bg-red-50 border-b border-red-200 px-4 md:px-6 py-3">
                            <div className="max-w-7xl mx-auto flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3">
                                <p className="text-sm text-red-900">
                                    <strong>Tu WhatsApp necesita reconectarse.</strong> Toma 2 minutos.
                                </p>
                                {LEADS.includes(role) && <Link
                                    href="/dashboard/settings?tab=whatsapp"
                                    className="inline-flex items-center px-4 py-1.5 bg-red-600 text-white rounded-lg text-sm font-semibold hover:bg-red-700 shrink-0"
                                >
                                    Reconectar ahora →
                                </Link>}
                            </div>
                        </div>
                    )}

                    {/* Content */}
                    <div id="main-content" className="flex-1 overflow-y-auto" tabIndex={-1}>
                        <div className="p-6 lg:p-8">
                            <RoleProvider role={role}>{children}</RoleProvider>
                        </div>
                    </div>
                </main>
            </div>
        </DashboardProviders>
        </TerminologyProvider>
    );
}
