"use client";

import { usePathname } from "next/navigation";
import { findActiveNavItem, type NavGroup } from "./SidebarNav";

const EXTRA_TITLES: Record<string, string> = {
    "/dashboard/plans": "Planes",
    "/dashboard/profile": "Mi perfil",
    "/dashboard/vista-paciente": "Vista de paciente",
};

/**
 * Migas de la cabecera: clínica › página actual. Sustituye a «CLÍNICA / ADMIN»,
 * que no decía dónde estaba el usuario.
 */
export default function DashboardHeaderTitle({ groups, shopName }: { groups: NavGroup[]; shopName?: string }) {
    const pathname = usePathname();
    const active = findActiveNavItem(groups, pathname);
    const extra = Object.entries(EXTRA_TITLES).find(([p]) => pathname === p || pathname.startsWith(p + "/"))?.[1];
    const title = active?.name ?? extra;
    const isDetail = active && pathname !== active.href;

    return (
        <nav aria-label="Ubicación" className="flex items-center gap-2 min-w-0 text-sm">
            {shopName && <span className="text-gray-400 truncate hidden sm:block max-w-[14rem]">{shopName}</span>}
            {shopName && title && <span aria-hidden="true" className="text-gray-300 hidden sm:block">/</span>}
            {title && (
                <span className={`truncate ${isDetail ? "text-gray-500" : "font-semibold text-charcoal"}`} aria-current={isDetail ? undefined : "page"}>
                    {title}
                </span>
            )}
            {isDetail && (
                <>
                    <span aria-hidden="true" className="text-gray-300">/</span>
                    <span className="font-semibold text-charcoal truncate" aria-current="page">Detalle</span>
                </>
            )}
        </nav>
    );
}
