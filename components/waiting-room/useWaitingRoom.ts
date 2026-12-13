"use client";

import { useCallback, useEffect, useRef, useState } from "react";

export interface WaitingRoomAppointment {
    id: string;
    clientName: string;
    clientWhatsApp: string;
    startTime: string;
    endTime: string;
    status: string;
    arrivedAt: string | null;
    calledAt: string | null;
    paidAt: string | null;
    notes: string | null;
    professionalId: string;
    service: { name: string; duration: number } | null;
    professional: { name: string } | null;
}

export interface WaitingRoomData {
    shop: { name: string; logoUrl: string | null; timezone: string };
    serverNow: string;
    professionals: { id: string; name: string }[];
    appointments: WaitingRoomAppointment[];
}

/**
 * Carga los turnos de hoy y los refresca cada `intervalMs`. Expone `now`, un reloj
 * que avanza cada 15 s para que los minutos de espera se actualicen solos.
 */
export function useWaitingRoom(intervalMs: number) {
    const [data, setData] = useState<WaitingRoomData | null>(null);
    const [error, setError] = useState<string | null>(null);
    const [now, setNow] = useState(() => Date.now());
    const latest = useRef(0);

    const refresh = useCallback(async () => {
        const req = ++latest.current;
        try {
            const res = await fetch("/api/waiting-room", { credentials: "include", cache: "no-store" });
            if (req !== latest.current) return;
            if (!res.ok) {
                setError(res.status === 401 ? "La sesión ha caducado. Vuelve a iniciar sesión." : "No se pudieron cargar los turnos.");
                return;
            }
            setData(await res.json());
            setError(null);
        } catch {
            if (req === latest.current) setError("Sin conexión. Reintentando…");
        }
    }, []);

    useEffect(() => {
        // eslint-disable-next-line react-hooks/set-state-in-effect -- carga inicial
        refresh();
        const poll = setInterval(refresh, intervalMs);
        const tick = setInterval(() => setNow(Date.now()), 15_000);
        const onVisible = () => { if (document.visibilityState === "visible") refresh(); };
        document.addEventListener("visibilitychange", onVisible);
        return () => {
            clearInterval(poll);
            clearInterval(tick);
            document.removeEventListener("visibilitychange", onVisible);
        };
    }, [refresh, intervalMs]);

    return { data, error, now, refresh, setData };
}
