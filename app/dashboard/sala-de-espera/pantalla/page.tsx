"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { format } from "date-fns";
import { es } from "date-fns/locale";
import { Volume2, VolumeX, Maximize } from "lucide-react";
import { publicName, stageOf } from "@/lib/waiting-room";
import { useWaitingRoom, type WaitingRoomAppointment } from "@/components/waiting-room/useWaitingRoom";

/** Cuánto tiempo se queda una llamada destacada en grande. */
const SPOTLIGHT_MS = 90_000;

interface Call {
    id: string;
    name: string;
    professional: string;
    at: number;
}

function toCall(a: WaitingRoomAppointment): Call {
    return {
        id: a.id,
        name: publicName(a.clientName),
        professional: a.professional?.name ?? "",
        at: +new Date(a.calledAt!),
    };
}

function chime(ctx: AudioContext) {
    const notes = [660, 880];
    notes.forEach((f, i) => {
        const o = ctx.createOscillator();
        const g = ctx.createGain();
        o.type = "sine";
        o.frequency.value = f;
        const t = ctx.currentTime + i * 0.35;
        g.gain.setValueAtTime(0.0001, t);
        g.gain.exponentialRampToValueAtTime(0.35, t + 0.03);
        g.gain.exponentialRampToValueAtTime(0.0001, t + 0.9);
        o.connect(g).connect(ctx.destination);
        o.start(t);
        o.stop(t + 1);
    });
}

function speak(text: string) {
    if (typeof window === "undefined" || !("speechSynthesis" in window)) return;
    const u = new SpeechSynthesisUtterance(text);
    u.lang = "es-ES";
    const voice = window.speechSynthesis.getVoices().find((v) => v.lang.toLowerCase().startsWith("es"));
    if (voice) u.voice = voice;
    u.rate = 0.95;
    window.speechSynthesis.speak(u);
}

export default function WaitingRoomScreen() {
    const { data, error, now } = useWaitingRoom(5_000);
    const [started, setStarted] = useState(false);
    const [sound, setSound] = useState(true);
    const [clock, setClock] = useState<number | null>(null);
    const [flashId, setFlashId] = useState<string | null>(null);
    const audio = useRef<AudioContext | null>(null);
    const seen = useRef<Map<string, number> | null>(null);
    const soundRef = useRef(true);

    useEffect(() => {
        // El reloj solo se pinta en el navegador: en el servidor la hora y la zona son otras.
        const t = setInterval(() => setClock(Date.now()), 1000);
        return () => clearInterval(t);
    }, []);

    // La pantalla de una sala no debe apagarse.
    useEffect(() => {
        if (!started || !("wakeLock" in navigator)) return;
        let lock: { release: () => Promise<void> } | null = null;
        const request = () => {
            (navigator as unknown as { wakeLock: { request: (t: string) => Promise<typeof lock> } })
                .wakeLock.request("screen").then((l) => { lock = l; }).catch(() => {});
        };
        request();
        const onVisible = () => { if (document.visibilityState === "visible") request(); };
        document.addEventListener("visibilitychange", onVisible);
        return () => {
            document.removeEventListener("visibilitychange", onVisible);
            lock?.release().catch(() => {});
        };
    }, [started]);

    const { calls, waiting } = useMemo(() => {
        const list = data?.appointments ?? [];
        return {
            calls: list.filter((a) => stageOf(a) === "in_consult" && a.calledAt).map(toCall).sort((x, y) => y.at - x.at),
            waiting: list.filter((a) => stageOf(a) === "waiting").sort((x, y) => +new Date(x.arrivedAt!) - +new Date(y.arrivedAt!)),
        };
    }, [data]);

    // Anuncia las llamadas nuevas (o repetidas). La primera carga solo memoriza.
    useEffect(() => {
        if (!data) return;
        const prev = seen.current;
        const next = new Map(calls.map((c) => [c.id, c.at]));
        seen.current = next;
        if (!prev || !started) return;
        const fresh = calls.filter((c) => (prev.get(c.id) ?? 0) < c.at && Date.now() - c.at < SPOTLIGHT_MS);
        if (fresh.length === 0) return;
        const latest = fresh[0];
        setFlashId(latest.id);
        const timer = setTimeout(() => setFlashId(null), 4000);
        if (soundRef.current) {
            if (audio.current) chime(audio.current);
            fresh.slice().reverse().forEach((c, i) => {
                setTimeout(() => speak(c.professional ? `${c.name}, pase con ${c.professional}` : `${c.name}, pase a consulta`), 900 + i * 3500);
            });
        }
        return () => clearTimeout(timer);
    }, [calls, data, started]);

    function start() {
        try {
            audio.current = new AudioContext();
        } catch { /* sin audio */ }
        document.documentElement.requestFullscreen?.().catch(() => {});
        setStarted(true);
    }

    const spotlight = calls.find((c) => now - c.at < SPOTLIGHT_MS) ?? null;
    const others = calls.filter((c) => c.id !== spotlight?.id).slice(0, 4);

    return (
        <div className="fixed inset-0 z-[200] flex flex-col overflow-hidden bg-[#0f2a33] text-white">
            <header className="flex items-center justify-between px-[4vw] pt-[3vh]">
                <div className="flex items-center gap-4">
                    {data?.shop.logoUrl && (
                        // eslint-disable-next-line @next/next/no-img-element -- logo subido por la clínica, dominio variable
                        <img src={data.shop.logoUrl} alt="" className="h-[6vh] w-auto rounded-lg bg-white/10 object-contain" />
                    )}
                    <p className="text-[2.6vh] font-bold text-white/85">{data?.shop.name ?? ""}</p>
                </div>
                <p className="text-[4vh] font-black tabular-nums">{clock ? format(clock, "h:mm a", { locale: es }) : ""}</p>
            </header>

            <main className="grid flex-1 grid-cols-1 gap-[3vw] px-[4vw] py-[4vh] lg:grid-cols-[1.6fr_1fr]">
                <section className="flex flex-col">
                    <h2 className="text-[2.4vh] font-bold text-[#8fd3c7]">Turno actual</h2>
                    {spotlight ? (
                        <div
                            key={spotlight.id + spotlight.at}
                            className={`mt-[2vh] flex flex-1 flex-col justify-center rounded-[2vh] px-[3vw] transition-colors duration-700 ${
                                flashId === spotlight.id ? "bg-[#f5c451] text-[#0f2a33]" : "bg-white/[0.06]"
                            }`}
                        >
                            <p className="text-[12vh] font-black leading-none tracking-tight">{spotlight.name}</p>
                            {spotlight.professional && (
                                <p className="mt-[3vh] text-[5vh] font-semibold opacity-90">Pase con {spotlight.professional}</p>
                            )}
                        </div>
                    ) : (
                        <div className="mt-[2vh] flex flex-1 items-center rounded-[2vh] bg-white/[0.04] px-[3vw]">
                            <p className="text-[4vh] text-white/50">Le llamaremos por su nombre en esta pantalla.</p>
                        </div>
                    )}
                    {others.length > 0 && (
                        <ul className="mt-[3vh] space-y-[1.2vh]">
                            {others.map((c) => (
                                <li key={c.id} className="flex items-baseline justify-between text-[3vh] text-white/60">
                                    <span className="font-bold text-white/80">{c.name}</span>
                                    <span>{c.professional}</span>
                                </li>
                            ))}
                        </ul>
                    )}
                </section>

                <section className="flex flex-col rounded-[2vh] bg-white/[0.04] px-[2.5vw] py-[3vh]">
                    <h2 className="text-[2.4vh] font-bold text-[#8fd3c7]">Próximos turnos</h2>
                    {waiting.length === 0 ? (
                        <p className="mt-[3vh] text-[3vh] text-white/40">No hay nadie esperando.</p>
                    ) : (
                        <ol className="mt-[2vh] space-y-[1.6vh]">
                            {waiting.slice(0, 8).map((a, i) => (
                                <li key={a.id} className="flex items-center gap-[1.5vw] text-[3.6vh]">
                                    <span className="w-[4vh] text-right font-black tabular-nums text-white/35">{i + 1}</span>
                                    <span className="font-bold">{publicName(a.clientName)}</span>
                                </li>
                            ))}
                            {waiting.length > 8 && <li className="pl-[5.5vh] text-[2.6vh] text-white/40">y {waiting.length - 8} más</li>}
                        </ol>
                    )}
                </section>
            </main>

            {error && <p className="px-[4vw] pb-[2vh] text-[2vh] text-amber-300">{error}</p>}

            <div className="absolute bottom-3 right-3 flex gap-2 opacity-30 hover:opacity-100">
                <button onClick={() => { soundRef.current = !sound; setSound(!sound); }} aria-label={sound ? "Silenciar avisos" : "Activar avisos"} className="rounded-lg bg-white/10 p-2">
                    {sound ? <Volume2 className="h-4 w-4" /> : <VolumeX className="h-4 w-4" />}
                </button>
                <button onClick={() => document.documentElement.requestFullscreen?.().catch(() => {})} aria-label="Pantalla completa" className="rounded-lg bg-white/10 p-2">
                    <Maximize className="h-4 w-4" />
                </button>
            </div>

            {!started && (
                <button onClick={start} className="absolute inset-0 flex flex-col items-center justify-center gap-4 bg-[#0f2a33]/95 text-center">
                    <span className="text-[5vh] font-black">Pantalla de la sala de espera</span>
                    <span className="max-w-[60vw] text-[2.4vh] text-white/70">
                        Pulsa para empezar. Se pondrá a pantalla completa y avisará con un sonido y por voz cada vez que se llame a un paciente.
                    </span>
                    <span className="mt-4 rounded-xl bg-[#f5c451] px-8 py-3 text-[2.4vh] font-bold text-[#0f2a33]">Empezar</span>
                </button>
            )}
        </div>
    );
}
