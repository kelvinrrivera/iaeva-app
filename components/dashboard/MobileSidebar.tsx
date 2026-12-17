"use client";

import { planName } from '@/lib/billing/plans';
import { useState, useEffect } from "react";
import Image from "next/image";
import { usePathname } from "next/navigation";
import { Menu, X } from "lucide-react";
import SidebarNav from "./SidebarNav";
import type { NavGroup } from "./SidebarNav";

interface MobileSidebarProps {
    navGroups: NavGroup[];
    shopName?: string;
    shopTypeBadge?: string;
    planLabel?: string;
    canSwitchShop?: boolean;
}

export default function MobileSidebar({
    navGroups,
    shopName,
    shopTypeBadge,
    planLabel,
    canSwitchShop,
}: MobileSidebarProps) {
    const [open, setOpen] = useState(false);

    // Se cierra al cambiar de página (también con atrás/adelante) y con Escape.
    const pathname = usePathname();
    const [lastPath, setLastPath] = useState(pathname);
    if (lastPath !== pathname) {
        setLastPath(pathname);
        setOpen(false);
    }
    useEffect(() => {
        if (!open) return;
        const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") setOpen(false); };
        window.addEventListener("keydown", onKey);
        return () => window.removeEventListener("keydown", onKey);
    }, [open]);

    // Prevent body scroll when open
    useEffect(() => {
        if (open) {
            document.body.style.overflow = "hidden";
        } else {
            document.body.style.overflow = "";
        }
        return () => { document.body.style.overflow = ""; };
    }, [open]);

    return (
        <>
            {/* Hamburger button — only visible on mobile */}
            <button
                onClick={() => setOpen(true)}
                className="md:hidden p-2 rounded-lg text-gray-400 hover:text-charcoal hover:bg-gray-100 transition-all"
                aria-label="Abrir menú"
            >
                <Menu className="h-5 w-5" />
            </button>

            {/* Overlay */}
            {open && (
                <div
                    className="fixed inset-0 z-50 bg-black/40 backdrop-blur-sm md:hidden"
                    onClick={() => setOpen(false)}
                />
            )}

            {/* Drawer */}
            <aside
                aria-label="Menú"
                aria-hidden={!open}
                inert={!open}
                className={`fixed top-0 left-0 h-full w-72 bg-white z-50 flex flex-col shadow-2xl transition-transform duration-300 md:hidden ${
                    open ? "translate-x-0" : "-translate-x-full"
                }`}
            >
                {/* Header */}
                <div className="px-5 py-5 flex items-center justify-between border-b border-gray-100">
                    <div className="flex items-center gap-3">
                        <div className="w-8 h-8 shrink-0">
                            <Image src="/logo-icon.svg" alt="" width={32} height={32} />
                        </div>
                        <div>
                            <span className="block text-sm font-bold text-charcoal">IAEVA</span>
                            {shopTypeBadge && (
                                <span className="block text-[11px] text-gray-400">
                                    {shopTypeBadge}
                                </span>
                            )}
                        </div>
                    </div>
                    <button
                        onClick={() => setOpen(false)}
                        aria-label="Cerrar menú"
                        className="p-1.5 rounded-lg text-gray-400 hover:text-charcoal hover:bg-gray-100 transition-all"
                    >
                        <X className="h-4 w-4" />
                    </button>
                </div>

                {/* Shop info */}
                {shopName && (
                    <div className="px-5 py-3 border-b border-gray-100">
                        <p className="text-xs font-bold text-charcoal truncate">{shopName}</p>
                        {planLabel && (
                            <p className="text-[11px] text-gray-400 mt-0.5">Plan {planName(planLabel)}</p>
                        )}
                        {canSwitchShop && (
                            <a href="/seleccionar-clinica" className="text-[11px] font-semibold text-primary hover:underline mt-1 inline-block">
                                Cambiar de clínica
                            </a>
                        )}
                    </div>
                )}

                {/* Nav — clicking any item closes the drawer */}
                <SidebarNav groups={navGroups} onNavigate={() => setOpen(false)} />

                {/* Help link */}
                <div className="px-3 pb-4 border-t border-gray-100 pt-2">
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
            </aside>
        </>
    );
}
