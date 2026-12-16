"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import {
    BarChart3,
    BookOpen,
    Calendar,
    Clock,
    Contact,
    CreditCard,
    Globe,
    Inbox,
    LayoutDashboard,
    ListOrdered,
    MapPin,
    Repeat,
    Settings,
    Signal,
    Sparkles,
    Stethoscope,
    Ticket,
    TrendingUp,
    Users,
    Wallet,
} from "lucide-react";

const ICON_MAP: Record<string, React.ElementType> = {
    BarChart3,
    BookOpen,
    Calendar,
    Clock,
    Contact,
    CreditCard,
    Globe,
    Inbox,
    LayoutDashboard,
    ListOrdered,
    MapPin,
    Repeat,
    Settings,
    Signal,
    Sparkles,
    Stethoscope,
    Ticket,
    TrendingUp,
    Users,
    Wallet,
};

export interface NavItem {
    name: string;
    iconName: string;
    href: string;
}

export interface NavGroup {
    label: string | null;
    items: NavItem[];
}

export function isNavItemActive(href: string, pathname: string): boolean {
    if (href === "/dashboard") return pathname === "/dashboard";
    return pathname === href || pathname.startsWith(href + "/");
}

/** El elemento del menú que corresponde a la ruta actual, si hay alguno. */
export function findActiveNavItem(groups: NavGroup[], pathname: string): NavItem | undefined {
    for (const g of groups) {
        for (const item of g.items) {
            if (isNavItemActive(item.href, pathname)) return item;
        }
    }
    return undefined;
}

export default function SidebarNav({ groups, onNavigate }: { groups: NavGroup[]; onNavigate?: () => void }) {
    const pathname = usePathname();

    return (
        <nav aria-label="Menú principal" className="flex-1 min-h-0 px-3 py-3 overflow-y-auto">
            {groups.map((group, gi) => (
                <div key={group.label ?? `g${gi}`} className={gi > 0 ? "mt-4" : ""}>
                    {group.label && (
                        <p className="px-3 mb-1.5 text-[11px] font-semibold text-gray-400">{group.label}</p>
                    )}
                    <ul className="space-y-0.5">
                        {group.items.map((item) => {
                            const isActive = isNavItemActive(item.href, pathname);
                            const Icon = ICON_MAP[item.iconName] ?? LayoutDashboard;
                            return (
                                <li key={item.href}>
                                    <Link
                                        href={item.href}
                                        onClick={onNavigate}
                                        className={`relative flex items-center gap-3 px-3 py-[7px] rounded-lg transition-colors duration-150 group text-[13px] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/40 ${
                                            isActive
                                                ? "bg-primary/8 text-primary font-semibold"
                                                : "text-gray-600 font-medium hover:text-charcoal hover:bg-gray-100"
                                        }`}
                                        aria-current={isActive ? "page" : undefined}
                                    >
                                        {isActive && (
                                            <span aria-hidden="true" className="absolute left-0 top-1/2 -translate-y-1/2 h-4 w-[3px] rounded-r-full bg-primary" />
                                        )}
                                        <Icon
                                            aria-hidden="true"
                                            className={`shrink-0 ${isActive ? "text-primary" : "text-gray-400 group-hover:text-charcoal"}`}
                                            size={16}
                                        />
                                        <span className="flex-1 truncate">{item.name}</span>
                                    </Link>
                                </li>
                            );
                        })}
                    </ul>
                </div>
            ))}
        </nav>
    );
}
