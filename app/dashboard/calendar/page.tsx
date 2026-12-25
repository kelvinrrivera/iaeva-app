"use client";

/**
 * Agenda de la clínica: vistas día (por profesional), semana y mes sobre una rejilla
 * horaria, panel lateral con las acciones de cada cita y alta desde cualquier hueco.
 */
import { useShopCurrency } from "@/hooks/useShopCurrency";
import { useShopCountry } from "@/hooks/useShopCountry";
import { useIsManager, useRole } from "@/components/dashboard/RoleContext";
import { phoneExample } from "@/lib/phone";
import { formatMinorUnits, formatServicePrice, toMinorUnits, fromMinorUnits } from "@/lib/localization/money";
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { format, isSameDay, isSameMonth, addDays } from "date-fns";
import CalendarLoading from "./loading";
import { es } from "date-fns/locale";
import {
    ChevronLeft,
    ChevronRight,
    Plus,
    Clock,
    User,
    X,
    Check,
    Edit2,
    AlertCircle,
    Banknote,
    CreditCard,
    Smartphone,
    CheckCircle2,
    Loader2,
    RefreshCw,
} from "lucide-react";
import { useToast } from "@/contexts/ToastContext";
import { useTerminology } from "@/contexts/TerminologyContext";
import TimeGrid, { type GridColumn } from "@/components/calendar/TimeGrid";
import MonthGrid from "@/components/calendar/MonthGrid";
import AppointmentPanel from "@/components/calendar/AppointmentPanel";
import type { ApiAppointment, CalendarAppointment } from "@/components/calendar/types";
import { toWall, wallToInstant } from "@/components/calendar/wall-time";
import {
    type CalendarView,
    colorForIndex,
    shiftAnchor,
    STATUS_LABEL,
    viewRange,
    visibleHours,
} from "@/lib/calendar/layout";

interface AvailableMembership {
    id: string;
    plan: { name: string; totalServices: number };
    servicesRemaining: number;
}

const PAYMENT_METHODS = [
    { value: "CASH",     label: "Efectivo",       Icon: Banknote },
    { value: "CARD",     label: "Tarjeta",         Icon: CreditCard },
    { value: "TRANSFER", label: "Transferencia",   Icon: Smartphone },
    { value: "DEBT",     label: "Pendiente de pago",   Icon: AlertCircle },
];

const VIEW_LABEL: Record<CalendarView, string> = { day: "Día", week: "Semana", month: "Mes" };
const VIEW_KEY = "iaeva.calendar.view";

const upperFirst = (t: string) => t.charAt(0).toUpperCase() + t.slice(1);

function rangeTitle(view: CalendarView, from: Date, to: Date, anchor: Date) {
    return upperFirst(rangeTitleRaw(view, from, to, anchor));
}

function rangeTitleRaw(view: CalendarView, from: Date, to: Date, anchor: Date) {
    if (view === "day") return format(anchor, "EEEE d 'de' MMMM yyyy", { locale: es });
    if (view === "month") return format(anchor, "MMMM yyyy", { locale: es });
    const last = addDays(to, -1);
    if (isSameMonth(from, last)) return `${format(from, "d")} – ${format(last, "d 'de' MMMM yyyy", { locale: es })}`;
    return `${format(from, "d MMM", { locale: es })} – ${format(last, "d MMM yyyy", { locale: es })}`;
}

type Appointment = CalendarAppointment;

function CalendarScreen() {
    // T24: la moneda viene de la clínica, no cableada.
    const currency = useShopCurrency();
    const isManager = useIsManager();
    const role = useRole();
    const [unlinked, setUnlinked] = useState(false); // Profesional sin enlazar a la agenda.
    const { country: shopCountry, timezone: shopTz } = useShopCountry();
    const toast = useToast();
    const { terminology } = useTerminology();

    const [view, setView] = useState<CalendarView>("week");
    const [anchor, setAnchor] = useState(() => new Date());
    const [selectedDate, setSelectedDate] = useState(new Date());
    const [raw, setRaw] = useState<ApiAppointment[]>([]);
    const [loading, setLoading] = useState(true);
    const [loadError, setLoadError] = useState(false);
    const [proFilter, setProFilter] = useState<string>("all");
    const [showCancelled, setShowCancelled] = useState(false);
    const [openApt, setOpenApt] = useState<Appointment | null>(null);
    const [busy, setBusy] = useState(false);

    const [isModalOpen, setIsModalOpen] = useState(false);
    const [editingAppointment, setEditingAppointment] = useState<Appointment | null>(null);
    const [saving, setSaving] = useState(false);
    const [formError, setFormError] = useState<string | null>(null);
    const [services, setServices] = useState<any[]>([]);
    const [availableSlots, setAvailableSlots] = useState<string[]>([]);
    const [fetchingSlots, setFetchingSlots] = useState(false);
    const [professionals, setProfessionals] = useState<{ id: string; name: string }[]>([]);
    /** Hora elegida pulsando un hueco de la rejilla: se ofrece aunque no salga en los huecos sugeridos. */
    const [pickedTime, setPickedTime] = useState<string | null>(null);

    // La vista elegida se recuerda entre visitas; en móvil se empieza por el día.
    useEffect(() => {
        // Enlaces directos: /dashboard/calendar?date=2026-09-24&view=day
        const params = new URLSearchParams(window.location.search);
        const qDate = params.get("date");
        if (qDate && /^\d{4}-\d{2}-\d{2}$/.test(qDate)) {
            const [y, m, d] = qDate.split("-").map(Number);
            setAnchor(new Date(y, m - 1, d));
        }
        const qView = params.get("view");
        const saved = qView ?? window.localStorage.getItem(VIEW_KEY);
        const initial: CalendarView = saved === "day" || saved === "week" || saved === "month"
            ? saved
            : window.matchMedia("(max-width: 767px)").matches ? "day" : "week";
        setView(initial);
    }, []);
    const changeView = (v: CalendarView) => {
        setView(v);
        window.localStorage.setItem(VIEW_KEY, v);
    };

    const { from, to } = useMemo(() => viewRange(view, anchor), [view, anchor]);

    // Solo cuenta la respuesta de la última petición: si el usuario cambia de semana
    // rápido, una respuesta lenta del periodo anterior no debe pisar la actual.
    const latestReq = useRef(0);
    const fetchAppointments = useCallback(async () => {
        const req = ++latestReq.current;
        setLoadError(false);
        try {
            const qs = new URLSearchParams({ from: wallToInstant(from, shopTz).toISOString(), to: wallToInstant(to, shopTz).toISOString() });
            const res = await fetch(`/api/appointments?${qs}`, { credentials: "include" });
            const data = await res.json();
            if (req !== latestReq.current) return;
            if (!res.ok || !Array.isArray(data)) {
                setLoadError(true);
                return;
            }
            setRaw(data);
        } catch {
            if (req === latestReq.current) setLoadError(true);
        } finally {
            if (req === latestReq.current) setLoading(false);
        }
    }, [from, to, shopTz]);

    useEffect(() => { fetchAppointments(); }, [fetchAppointments]);

    // Se refresca sola cada minuto mientras la pestaña está visible: las citas que
    // agenda el asistente por WhatsApp aparecen sin recargar.
    useEffect(() => {
        const t = setInterval(() => {
            if (document.visibilityState === "visible") fetchAppointments();
        }, 60_000);
        return () => clearInterval(t);
    }, [fetchAppointments]);

    useEffect(() => {
        (async () => {
            try {
                const [sRes, shopRes] = await Promise.all([
                    fetch("/api/services", { credentials: "include" }),
                    fetch("/api/shop", { credentials: "include" }),
                ]);
                const s = await sRes.json();
                setServices(Array.isArray(s) ? s : []);
                if (shopRes.ok) {
                    const shop = await shopRes.json();
                    setProfessionals((shop.professionals || []).map((p: any) => ({ id: p.id, name: p.name })));
                    setUnlinked(role === "PROFESSIONAL" && !shop.professionals?.length);
                }
            } catch {
                /* la agenda sigue funcionando sin catálogo; el formulario lo avisará */
            }
        })();
    }, [role]);

    const colorByPro = useMemo(() => {
        const m = new Map<string, ReturnType<typeof colorForIndex>>();
        professionals.forEach((p, i) => m.set(p.id, colorForIndex(i)));
        return m;
    }, [professionals]);

    const appointments: Appointment[] = useMemo(() => raw.map((a) => {
        // Hora de la clínica, no del navegador (ver wall-time.ts).
        const start = toWall(new Date(a.startTime), shopTz);
        const end = toWall(new Date(a.endTime), shopTz);
        const proId = a.professionalId ?? a.professional?.id ?? null;
        return {
            ...a,
            start,
            end: end > start ? end : new Date(start.getTime() + 30 * 60000),
            color: (proId && colorByPro.get(proId)) || colorForIndex(0),
            professionalName: a.professional?.name ?? professionals.find((p) => p.id === proId)?.name,
            professionalId: proId,
            statusLabel: STATUS_LABEL[a.status] ?? a.status,
            isRecurringClient: (a.client?.visitCount ?? 0) > 1,
        };
    }), [raw, colorByPro, professionals, shopTz]);

    const visible = useMemo(() => appointments.filter((a) =>
        (proFilter === "all" || a.professionalId === proFilter) &&
        (showCancelled || a.status !== "CANCELLED"),
    ), [appointments, proFilter, showCancelled]);

    // Resumen del periodo visible.
    const summary = useMemo(() => {
        const active = visible.filter((a) => a.status !== "CANCELLED");
        const unconfirmed = active.filter((a) => a.status === "SCHEDULED" && a.start > new Date()).length;
        const toCharge = active.filter((a) => !a.paidAt && a.status !== "NO_SHOW" && a.start < new Date()).length;
        const expected = active.filter((a) => a.status !== "NO_SHOW")
            .reduce((s, a) => s + (a.paidAt ? (a.paidAmountMinor ?? a.service?.priceMinor ?? 0) : (a.service?.priceMinor ?? 0)), 0);
        return { count: active.length, unconfirmed, toCharge, expected };
    }, [visible]);

    const columns: GridColumn[] = useMemo(() => {
        if (view === "day") {
            const pros = proFilter === "all" ? professionals : professionals.filter((p) => p.id === proFilter);
            if (pros.length > 1) {
                return pros.map((p) => ({
                    key: `${anchor.toDateString()}-${p.id}`,
                    date: anchor,
                    title: p.name,
                    subtitle: String(visible.filter((a) => a.professionalId === p.id && isSameDay(a.start, anchor) && a.status !== "CANCELLED").length),
                    professionalId: p.id,
                    accent: colorByPro.get(p.id)?.bar,
                }));
            }
            return [{ key: anchor.toDateString(), date: anchor, title: format(anchor, "EEE", { locale: es }), subtitle: format(anchor, "d"), professionalId: pros[0]?.id ?? null }];
        }
        return Array.from({ length: 7 }).map((_, i) => {
            const d = addDays(from, i);
            return { key: d.toDateString(), date: d, title: format(d, "EEE", { locale: es }).replace(".", ""), subtitle: format(d, "d") };
        });
    }, [view, anchor, from, professionals, proFilter, visible, colorByPro]);

    const byProfessional = view === "day" && columns.length > 1;
    const hours = useMemo(() => visibleHours(visible), [visible]);

    // ── Huecos sugeridos para una cita nueva ─────────────────────────────────
    const [formData, setFormData] = useState({
        clientName: "",
        clientWhatsApp: "",
        serviceId: "",
        professionalId: "",
        startTime: "",
        status: "CONFIRMED",
        advanceOptIn: false,
    });

    useEffect(() => {
        if (!isModalOpen || editingAppointment || !formData.serviceId) return;
        let cancelled = false;
        (async () => {
            setFetchingSlots(true);
            try {
                const dateStr = format(selectedDate, "yyyy-MM-dd");
                const professionalParam = formData.professionalId ? `&professionalId=${formData.professionalId}` : "";
                const res = await fetch(`/api/chatbot/slots-optimized?date=${dateStr}&serviceId=${formData.serviceId}${professionalParam}`, { credentials: "include" });
                const data = await res.json();
                if (!cancelled) setAvailableSlots(Array.isArray(data.slots) ? data.slots.map((s: { time: string }) => s.time) : []);
            } catch {
                if (!cancelled) setAvailableSlots([]);
            } finally {
                if (!cancelled) setFetchingSlots(false);
            }
        })();
        return () => { cancelled = true; };
    }, [selectedDate, formData.serviceId, formData.professionalId, isModalOpen, editingAppointment]);

    const openCreate = (start?: Date, professionalId?: string | null) => {
        const day = start ?? (view === "day" ? anchor : new Date());
        setSelectedDate(day);
        setEditingAppointment(null);
        setFormError(null);
        const time = start ? format(start, "HH:mm") : "";
        setPickedTime(start ? time : null);
        setFormData({
            clientName: "",
            clientWhatsApp: "",
            serviceId: "",
            professionalId: professionalId ?? (proFilter !== "all" ? proFilter : professionals[0]?.id ?? ""),
            startTime: time,
            status: "CONFIRMED",
            advanceOptIn: false,
        });
        setIsModalOpen(true);
    };

    const openEdit = (apt: Appointment) => {
        setOpenApt(null);
        setEditingAppointment(apt);
        setSelectedDate(apt.start);
        setFormError(null);
        setPickedTime(null);
        setFormData({
            clientName: apt.clientName,
            clientWhatsApp: apt.clientWhatsApp,
            serviceId: apt.serviceId,
            professionalId: apt.professionalId ?? "",
            startTime: format(apt.start, "HH:mm"),
            status: apt.status,
            advanceOptIn: apt.advanceOptIn === true,
        });
        setIsModalOpen(true);
    };

    const handleSubmit = async (e: React.FormEvent) => {
        e.preventDefault();
        setFormError(null);
        const start = new Date(selectedDate);
        const [hh, mm] = formData.startTime.split(":");
        start.setHours(parseInt(hh), parseInt(mm), 0, 0);

        const selectedService = services.find((s) => s.id === formData.serviceId);
        const duration = selectedService?.duration || 30;
        const buffer = selectedService?.bufferTime || 0;
        const end = new Date(start.getTime() + (duration + buffer) * 60000);

        const payload = {
            ...formData,
            clientWhatsApp: formData.clientWhatsApp.replace(/[^\d+]/g, ""),
            startTime: wallToInstant(start, shopTz).toISOString(),
            endTime: wallToInstant(end, shopTz).toISOString(),
            professionalId: formData.professionalId || professionals[0]?.id,
        };

        setSaving(true);
        try {
            const url = editingAppointment ? `/api/appointments/${editingAppointment.id}` : "/api/appointments";
            const res = await fetch(url, {
                method: editingAppointment ? "PATCH" : "POST",
                headers: { "Content-Type": "application/json" },
                credentials: "include",
                body: JSON.stringify(payload),
            });
            if (!res.ok) {
                const data = await res.json().catch(() => ({}));
                const detail = Array.isArray(data?.details) ? data.details[0]?.message : null;
                setFormError(data?.error === "Validation failed" && detail ? `Revisa los datos: ${detail}` : (data?.error || "No se pudo guardar la cita."));
                return;
            }
            setIsModalOpen(false);
            toast.success(editingAppointment ? "Cita actualizada" : "Cita agendada");
            if (!editingAppointment && !isSameDay(start, anchor) && (start < from || start >= to)) setAnchor(start);
            fetchAppointments();
        } catch {
            setFormError("Sin conexión. Vuelve a intentarlo.");
        } finally {
            setSaving(false);
        }
    };

    const setStatus = async (apt: Appointment, status: string) => {
        if (status === "CANCELLED" && !confirm(`¿Cancelar la cita de ${apt.clientName}? El horario quedará libre.`)) return;
        setBusy(true);
        try {
            const res = await fetch(`/api/appointments/${apt.id}`, {
                method: "PATCH",
                headers: { "Content-Type": "application/json" },
                credentials: "include",
                body: JSON.stringify({ status }),
            });
            if (!res.ok) {
                toast.error("No se pudo actualizar la cita.");
                return;
            }
            toast.success(STATUS_LABEL[status] ? `Marcada como «${STATUS_LABEL[status].toLowerCase()}»` : "Cita actualizada");
            setOpenApt(null);
            fetchAppointments();
        } finally {
            setBusy(false);
        }
    };

    const handleDelete = async (apt: Appointment) => {
        if (!confirm("¿Eliminar esta cita? Desaparecerá también del historial y de las estadísticas. Si solo no va a venir, usa «Cancelar cita».")) return;
        setBusy(true);
        try {
            const res = await fetch(`/api/appointments/${apt.id}`, { method: "DELETE", credentials: "include" });
            if (res.ok) {
                toast.success("Cita eliminada");
                setOpenApt(null);
                fetchAppointments();
            } else {
                toast.error("No se pudo eliminar la cita.");
            }
        } finally {
            setBusy(false);
        }
    };

    // ── Cobro ───────────────────────────────────────────────────────────────
    const [paymentModal, setPaymentModal] = useState<{ apt: Appointment } | null>(null);
    const [paymentData, setPaymentData] = useState({ amount: "", method: "CASH", membershipId: "" });
    const [paymentLoading, setPaymentLoading] = useState(false);
    const [availableMemberships, setAvailableMemberships] = useState<AvailableMembership[]>([]);

    const openPaymentModal = async (apt: Appointment) => {
        setOpenApt(null);
        setPaymentData({ amount: apt.service ? String(fromMinorUnits(apt.service.priceMinor, currency)) : "", method: "CASH", membershipId: "" });
        setAvailableMemberships([]);
        setPaymentModal({ apt });
        if (apt.clientId) {
            try {
                const res = await fetch(`/api/memberships/assignments?clientId=${apt.clientId}&status=ACTIVE`);
                if (res.ok) {
                    const data = await res.json();
                    setAvailableMemberships(data.assignments || []);
                }
            } catch {
                /* ignore */
            }
        }
    };

    const handleMarkPaid = async () => {
        if (!paymentModal) return;
        setPaymentLoading(true);
        try {
            const usingMembership = paymentData.method === "MEMBERSHIP" && paymentData.membershipId;
            const body: Record<string, unknown> = { paidAt: new Date().toISOString(), status: "COMPLETED" };
            if (usingMembership) {
                body.clientMembershipId = paymentData.membershipId;
            } else {
                body.paymentMethod = paymentData.method;
                // El campo recoge pesos; la API los espera en unidades menores.
                body.paidAmountMinor = toMinorUnits(parseFloat(paymentData.amount), currency) ?? 0;
            }
            const res = await fetch(`/api/appointments/${paymentModal.apt.id}`, {
                method: "PATCH",
                headers: { "Content-Type": "application/json" },
                credentials: "include",
                body: JSON.stringify(body),
            });
            if (res.ok) {
                setPaymentModal(null);
                toast.success("Cobro registrado");
                fetchAppointments();
            } else {
                toast.error("No se pudo registrar el cobro.");
            }
        } finally {
            setPaymentLoading(false);
        }
    };

    const timeOptions = useMemo(() => {
        const opts = [...availableSlots];
        if (pickedTime && !opts.includes(pickedTime)) opts.unshift(pickedTime);
        return opts;
    }, [availableSlots, pickedTime]);

    const inputCls = "w-full bg-white border border-gray-200 rounded-xl px-4 py-2.5 text-sm text-charcoal outline-none focus:ring-2 focus:ring-primary/20 focus:border-primary transition-all disabled:opacity-50";
    const labelCls = "block text-xs font-medium text-gray-600 mb-1.5";

    return (
        <div className="space-y-4 pb-16">
            {/* Cabecera */}
            <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                    <h1 className="text-2xl font-black text-charcoal">Agenda</h1>
                    <p className="text-sm text-gray-500">
                        {loading ? "Cargando…" : summary.count === 0 ? "Sin citas en este periodo" : (
                            <>
                                {summary.count} {summary.count === 1 ? "cita" : "citas"}
                                {summary.unconfirmed > 0 && <> · <span className="text-amber-700">{summary.unconfirmed} sin confirmar</span></>}
                                {summary.toCharge > 0 && <> · <span className="text-primary">{summary.toCharge} por cobrar</span></>}
                                {role !== "RECEPTIONIST" && summary.expected > 0 && <> · {formatMinorUnits(summary.expected, currency)} previstos</>}
                            </>
                        )}
                    </p>
                </div>
                <button
                    id="add-appointment-btn"
                    onClick={() => openCreate()}
                    className="btn-accent-luxury flex items-center gap-2 px-5 py-2.5 rounded-xl font-bold"
                >
                    <Plus className="h-4 w-4" aria-hidden="true" /> Nueva cita
                </button>
            </div>

            <div className="bg-white rounded-2xl border border-gray-200 shadow-sm overflow-hidden">
                {/* Barra de herramientas */}
                <div className="flex flex-wrap items-center gap-2 px-3 sm:px-4 py-3 border-b border-gray-200">
                    <button
                        onClick={() => { setAnchor(new Date()); }}
                        className="px-3 py-1.5 rounded-lg border border-gray-200 text-sm font-medium text-charcoal hover:bg-gray-50"
                    >
                        Hoy
                    </button>
                    <div className="flex items-center">
                        <button onClick={() => setAnchor(shiftAnchor(view, anchor, -1))} aria-label={`${VIEW_LABEL[view]} anterior`} className="p-1.5 rounded-lg text-gray-500 hover:bg-gray-100 hover:text-charcoal">
                            <ChevronLeft className="h-5 w-5" />
                        </button>
                        <button onClick={() => setAnchor(shiftAnchor(view, anchor, 1))} aria-label={`${VIEW_LABEL[view]} siguiente`} className="p-1.5 rounded-lg text-gray-500 hover:bg-gray-100 hover:text-charcoal">
                            <ChevronRight className="h-5 w-5" />
                        </button>
                    </div>
                    <h2 className="text-base sm:text-lg font-bold text-charcoal mr-auto" aria-live="polite">
                        {rangeTitle(view, from, to, anchor)}
                    </h2>

                    {professionals.length > 1 && (
                        <select
                            value={proFilter}
                            onChange={(e) => setProFilter(e.target.value)}
                            className="text-sm border border-gray-200 rounded-lg px-2.5 py-1.5 bg-white text-charcoal focus:outline-none focus:ring-2 focus:ring-primary/20"
                            aria-label={`Filtrar por ${terminology.professional.professional.toLowerCase()}`}
                        >
                            <option value="all">Todos los {terminology.professional.professionals.toLowerCase()}</option>
                            {professionals.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
                        </select>
                    )}
                    <label className="hidden sm:flex items-center gap-1.5 text-sm text-gray-600 select-none">
                        <input type="checkbox" checked={showCancelled} onChange={(e) => setShowCancelled(e.target.checked)} className="rounded border-gray-300 text-primary focus:ring-primary/30" />
                        Canceladas
                    </label>
                    <div className="inline-flex rounded-lg border border-gray-200 p-0.5 bg-gray-50" role="tablist" aria-label="Vista">
                        {(["day", "week", "month"] as CalendarView[]).map((v) => (
                            <button
                                key={v}
                                role="tab"
                                aria-selected={view === v}
                                onClick={() => changeView(v)}
                                className={`px-3 py-1 rounded-md text-sm font-medium transition-colors ${view === v ? "bg-white text-charcoal shadow-sm" : "text-gray-500 hover:text-charcoal"}`}
                            >
                                {VIEW_LABEL[v]}
                            </button>
                        ))}
                    </div>
                </div>

                {/* Leyenda de profesionales */}
                {professionals.length > 1 && view !== "day" && (
                    <div className="flex flex-wrap items-center gap-x-4 gap-y-1 px-4 py-2 border-b border-gray-100 text-xs text-gray-600">
                        {professionals.map((p) => (
                            <button
                                key={p.id}
                                onClick={() => setProFilter(proFilter === p.id ? "all" : p.id)}
                                className={`inline-flex items-center gap-1.5 hover:text-charcoal ${proFilter !== "all" && proFilter !== p.id ? "opacity-40" : ""}`}
                                aria-pressed={proFilter === p.id}
                            >
                                <span className="h-2.5 w-2.5 rounded-full" style={{ background: colorByPro.get(p.id)?.bar }} aria-hidden="true" />
                                {p.name}
                            </button>
                        ))}
                        <span className="ml-auto hidden md:inline text-gray-400">{view === "month" ? "Pulsa un día para verlo en detalle" : "Pulsa un hueco para agendar"}</span>
                    </div>
                )}

                {unlinked && (
                    <p role="status" className="border-b border-amber-100 bg-amber-50 px-4 py-2.5 text-sm text-amber-900">
                        <strong>Tu cuenta no está enlazada a la agenda.</strong> Pide al administrador de la clínica que la enlace para ver tus citas.
                    </p>
                )}

                {loadError && (
                    <div className="flex items-center justify-between gap-3 px-4 py-2.5 bg-red-50 text-sm text-red-800 border-b border-red-100">
                        No se pudieron cargar las citas.
                        <button onClick={fetchAppointments} className="inline-flex items-center gap-1.5 font-semibold hover:underline">
                            <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" /> Reintentar
                        </button>
                    </div>
                )}

                {loading ? (
                    <div className="h-[28rem] flex items-center justify-center text-gray-400">
                        <Loader2 className="h-6 w-6 animate-spin" aria-label="Cargando agenda" />
                    </div>
                ) : view === "month" ? (
                    <MonthGrid
                        from={from}
                        to={to}
                        anchor={anchor}
                        appointments={visible}
                        onDayClick={(d) => { setAnchor(d); changeView("day"); }}
                        onAppointmentClick={setOpenApt}
                    />
                ) : (
                    <TimeGrid
                        columns={columns}
                        appointments={visible}
                        hours={hours}
                        byProfessional={byProfessional}
                        onSlotClick={(start, proId) => openCreate(start, proId)}
                        onAppointmentClick={setOpenApt}
                    />
                )}
            </div>

            {openApt && (
                <AppointmentPanel
                    apt={openApt}
                    busy={busy}
                    professionalWord={terminology.professional.professional}
                    priceLabel={formatMinorUnits(openApt.service?.priceMinor ?? 0, currency)}
                    paidLabel={formatMinorUnits(openApt.paidAmountMinor ?? openApt.service?.priceMinor ?? 0, currency)}
                    onClose={() => setOpenApt(null)}
                    onEdit={() => openEdit(openApt)}
                    onCharge={() => openPaymentModal(openApt)}
                    onStatus={(s) => setStatus(openApt, s)}
                    onDelete={isManager ? () => handleDelete(openApt) : undefined}
                />
            )}

            {/* Payment Modal */}
            {paymentModal && (
                <div className="fixed inset-0 bg-charcoal/40 backdrop-blur-sm z-[110] flex items-center justify-center p-4">
                    <div className="bg-white w-full max-w-sm rounded-2xl shadow-2xl border border-white/20 overflow-hidden animate-in fade-in zoom-in duration-200">
                        <div className="p-6 border-b border-gray-100 flex items-center justify-between">
                            <div>
                                <h2 className="text-lg font-black text-charcoal">Registrar Cobro</h2>
                                <p className="text-xs text-gray-400 font-medium mt-0.5">{paymentModal.apt.clientName} · {paymentModal.apt.service?.name}</p>
                            </div>
                            <button onClick={() => setPaymentModal(null)} className="p-2 hover:bg-gray-50 rounded-full transition-colors">
                                <X className="h-5 w-5 text-gray-400" />
                            </button>
                        </div>
                        <div className="p-6 space-y-5">
                            {/* Membership shortcut */}
                            {availableMemberships.length > 0 && (
                                <div className="space-y-2 p-3 bg-emerald-50 border border-emerald-100 rounded-xl">
                                    <p className="text-[10px] font-black text-emerald-700 uppercase tracking-widest">Bono activo</p>
                                    {availableMemberships.map(m => (
                                        <label key={m.id} className="flex items-center gap-2 cursor-pointer">
                                            <input
                                                type="radio"
                                                name="membership-redeem"
                                                checked={paymentData.method === "MEMBERSHIP" && paymentData.membershipId === m.id}
                                                onChange={() => setPaymentData(d => ({ ...d, method: "MEMBERSHIP", membershipId: m.id, amount: "0" }))}
                                                className="h-3.5 w-3.5 text-emerald-600 focus:ring-emerald-500"
                                            />
                                            <span className="text-xs font-semibold text-emerald-900">
                                                {m.plan.name} — {m.servicesRemaining} de {m.plan.totalServices} restantes
                                            </span>
                                        </label>
                                    ))}
                                    {paymentData.method === "MEMBERSHIP" && (
                                        <p className="text-[10px] text-emerald-700 mt-1">Se descontará 1 servicio del bono. No se cobra dinero.</p>
                                    )}
                                </div>
                            )}

                            {/* Amount */}
                            {paymentData.method !== "MEMBERSHIP" && (
                                <div className="space-y-2">
                                    <label className="text-[10px] font-black text-gray-400 uppercase tracking-widest">Importe cobrado ({currency})</label>
                                    <input
                                        type="number"
                                        min="0"
                                        step="1"
                                        className="w-full bg-gray-50 border border-gray-200 rounded-xl px-4 py-3 text-sm font-bold text-charcoal outline-none focus:ring-4 focus:ring-cyan-500/10 focus:border-cyan-500 transition-all"
                                        value={paymentData.amount}
                                        onChange={e => setPaymentData(d => ({ ...d, amount: e.target.value }))}
                                        placeholder={paymentModal.apt.service ? String(fromMinorUnits(paymentModal.apt.service.priceMinor, currency)) : ""}
                                    />
                                </div>
                            )}
                            {/* Payment method */}
                            <div className="space-y-2">
                                <label className="text-[10px] font-black text-gray-400 uppercase tracking-widest">Método de pago</label>
                                <div className="grid grid-cols-2 gap-2">
                                    {PAYMENT_METHODS.map(({ value, label, Icon }) => (
                                        <button
                                            key={value}
                                            type="button"
                                            onClick={() => setPaymentData(d => ({ ...d, method: value, membershipId: "", amount: d.amount || (paymentModal.apt.service ? String(fromMinorUnits(paymentModal.apt.service.priceMinor, currency)) : "") }))}
                                            className={`flex items-center gap-2 px-3 py-2.5 rounded-xl border text-xs font-bold transition-all ${
                                                paymentData.method === value
                                                    ? "bg-primary text-white border-primary"
                                                    : "bg-gray-50 text-gray-600 border-gray-200 hover:border-primary/40"
                                            }`}
                                        >
                                            <Icon className="h-3.5 w-3.5 shrink-0" />
                                            {label}
                                        </button>
                                    ))}
                                </div>
                                {paymentData.method === "DEBT" && (
                                    <p className="text-[10px] text-amber-600 font-bold mt-1">El importe quedará como saldo pendiente en su ficha.</p>
                                )}
                            </div>
                        </div>
                        <div className="px-6 pb-6 flex gap-3">
                            <button
                                type="button"
                                onClick={() => setPaymentModal(null)}
                                className="flex-1 py-3 text-sm font-black text-gray-400 hover:text-charcoal transition-colors"
                            >
                                Cancelar
                            </button>
                            <button
                                type="button"
                                disabled={paymentLoading || (paymentData.method !== "MEMBERSHIP" && !paymentData.amount) || (paymentData.method === "MEMBERSHIP" && !paymentData.membershipId)}
                                onClick={handleMarkPaid}
                                className="flex-1 btn-accent-luxury py-3 rounded-xl font-black flex items-center justify-center gap-2 disabled:opacity-50"
                            >
                                {paymentLoading ? <Loader2 className="h-4 w-4 animate-spin" /> : <CheckCircle2 className="h-4 w-4" />}
                                Confirmar
                            </button>
                        </div>
                    </div>
                </div>
            )}

            {/* Alta y edición */}
            {isModalOpen && (
                <div className="fixed inset-0 bg-charcoal/40 backdrop-blur-sm z-[100] flex items-center justify-center p-4" onClick={() => setIsModalOpen(false)}>
                    <div
                        role="dialog"
                        aria-modal="true"
                        aria-labelledby="apt-form-title"
                        className="bg-white w-full max-w-lg rounded-2xl shadow-2xl overflow-hidden max-h-[calc(100vh-2rem)] flex flex-col"
                        onClick={(e) => e.stopPropagation()}
                    >
                        <div className="px-6 py-4 border-b border-gray-100 flex items-center justify-between">
                            <div>
                                <h2 id="apt-form-title" className="text-lg font-bold text-charcoal">
                                    {editingAppointment ? "Cambiar cita" : "Nueva cita"}
                                </h2>
                                <p className="text-sm text-gray-500 first-letter:uppercase">
                                    {format(selectedDate, "EEEE d 'de' MMMM", { locale: es })}
                                </p>
                            </div>
                            <button onClick={() => setIsModalOpen(false)} aria-label="Cerrar" className="p-2 rounded-lg text-gray-400 hover:text-charcoal hover:bg-gray-100">
                                <X className="h-5 w-5" />
                            </button>
                        </div>
                        <form onSubmit={handleSubmit} className="p-6 space-y-4 overflow-y-auto">
                            <div className="grid grid-cols-2 gap-3">
                                <div className="col-span-2 sm:col-span-1">
                                    <label htmlFor="f-name" className={labelCls}>{terminology.client.client}</label>
                                    <div className="relative">
                                        <User className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-gray-400" aria-hidden="true" />
                                        <input id="f-name" required minLength={2} className={`${inputCls} pl-9`} placeholder="Nombre y apellido" value={formData.clientName} onChange={(e) => setFormData({ ...formData, clientName: e.target.value })} />
                                    </div>
                                </div>
                                <div className="col-span-2 sm:col-span-1">
                                    <label htmlFor="f-phone" className={labelCls}>WhatsApp</label>
                                    <input id="f-phone" required inputMode="tel" className={inputCls} placeholder={phoneExample(shopCountry)} value={formData.clientWhatsApp} onChange={(e) => setFormData({ ...formData, clientWhatsApp: e.target.value })} />
                                </div>
                            </div>

                            <div>
                                <label htmlFor="f-service" className={labelCls}>Servicio</label>
                                <select id="f-service" required className={inputCls} value={formData.serviceId} onChange={(e) => setFormData({ ...formData, serviceId: e.target.value })}>
                                    <option value="">Elige un servicio…</option>
                                    {services.map((s) => (
                                        <option key={s.id} value={s.id}>{s.name} · {s.duration} min · {formatServicePrice(s.priceMinor, currency)}</option>
                                    ))}
                                </select>
                            </div>

                            <div className="grid grid-cols-2 gap-3">
                                {professionals.length > 1 && (
                                    <div className="col-span-2 sm:col-span-1">
                                        <label htmlFor="f-pro" className={labelCls}>{terminology.professional.professional}</label>
                                        <select id="f-pro" className={inputCls} value={formData.professionalId} onChange={(e) => setFormData({ ...formData, professionalId: e.target.value })}>
                                            {professionals.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
                                        </select>
                                    </div>
                                )}
                                <div className={`col-span-2 ${professionals.length > 1 ? "sm:col-span-1" : ""}`}>
                                    <label htmlFor="f-date" className={labelCls}>Fecha</label>
                                    <input
                                        id="f-date"
                                        type="date"
                                        required
                                        className={inputCls}
                                        value={format(selectedDate, "yyyy-MM-dd")}
                                        onChange={(e) => {
                                            if (!e.target.value) return;
                                            const [y, m, d] = e.target.value.split("-").map(Number);
                                            setSelectedDate(new Date(y, m - 1, d));
                                            setPickedTime(null);
                                        }}
                                    />
                                </div>
                            </div>

                            <div>
                                <label htmlFor="f-time" className={labelCls}>Hora</label>
                                <div className="relative">
                                    <Clock className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-gray-400" aria-hidden="true" />
                                    {editingAppointment ? (
                                        <input id="f-time" required type="time" step={300} className={`${inputCls} pl-9`} value={formData.startTime} onChange={(e) => setFormData({ ...formData, startTime: e.target.value })} />
                                    ) : (
                                        <select id="f-time" required className={`${inputCls} pl-9`} value={formData.startTime} onChange={(e) => setFormData({ ...formData, startTime: e.target.value })} disabled={!formData.serviceId || fetchingSlots}>
                                            <option value="">{!formData.serviceId ? "Elige primero el servicio" : fetchingSlots ? "Buscando huecos libres…" : "Elige una hora…"}</option>
                                            {timeOptions.map((slot) => (
                                                <option key={slot} value={slot}>{slot}{slot === pickedTime && !availableSlots.includes(slot) ? " (elegida en la agenda)" : ""}</option>
                                            ))}
                                        </select>
                                    )}
                                </div>
                                {!editingAppointment && formData.serviceId && !fetchingSlots && availableSlots.length === 0 && (
                                    <p className="mt-1.5 text-xs text-amber-700 flex items-center gap-1">
                                        <AlertCircle className="h-3.5 w-3.5" aria-hidden="true" /> No quedan huecos libres este día para este servicio.
                                    </p>
                                )}
                                {pickedTime && formData.startTime === pickedTime && formData.serviceId && !fetchingSlots && !availableSlots.includes(pickedTime) && (
                                    <p className="mt-1.5 text-xs text-amber-700">Esa hora no está entre los huecos libres: puede coincidir con otra cita.</p>
                                )}
                            </div>

                            {editingAppointment && (
                                <div>
                                    <label htmlFor="f-status" className={labelCls}>Estado</label>
                                    <select id="f-status" className={inputCls} value={formData.status} onChange={(e) => setFormData({ ...formData, status: e.target.value })}>
                                        {["SCHEDULED", "CONFIRMED", "COMPLETED", "NO_SHOW", "CANCELLED"].map((s) => (
                                            <option key={s} value={s}>{STATUS_LABEL[s]}</option>
                                        ))}
                                    </select>
                                </div>
                            )}

                            <label className="flex items-start gap-3 rounded-xl border border-gray-200 px-3 py-2.5 cursor-pointer has-[:checked]:border-sky-300 has-[:checked]:bg-sky-50/60">
                                <input
                                    type="checkbox"
                                    className="mt-0.5 h-4 w-4 accent-sky-700"
                                    checked={formData.advanceOptIn}
                                    onChange={(e) => setFormData({ ...formData, advanceOptIn: e.target.checked })}
                                />
                                <span className="text-sm">
                                    <span className="block font-semibold text-gray-800">Avisar si se libera un horario antes</span>
                                    <span className="block text-gray-500">Si alguien cancela, IAEVA le escribe por WhatsApp para proponerle adelantar la cita. Márcalo solo si el paciente lo ha pedido.</span>
                                </span>
                            </label>

                            {formError && (
                                <p role="alert" className="text-sm text-red-700 bg-red-50 border border-red-100 rounded-lg px-3 py-2">{formError}</p>
                            )}

                            <div className="flex gap-3 pt-2">
                                <button type="button" onClick={() => setIsModalOpen(false)} className="flex-1 py-2.5 rounded-xl border border-gray-200 text-sm font-semibold text-gray-600 hover:bg-gray-50">
                                    Cancelar
                                </button>
                                <button disabled={saving} className="flex-1 btn-accent-luxury py-2.5 rounded-xl font-bold flex items-center justify-center gap-2 disabled:opacity-60">
                                    {saving ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> : editingAppointment ? <Edit2 className="h-4 w-4" aria-hidden="true" /> : <Check className="h-4 w-4" aria-hidden="true" />}
                                    {editingAppointment ? "Guardar cambios" : "Agendar"}
                                </button>
                            </div>
                        </form>
                    </div>
                </div>
            )}
        </div>
    );
}

/**
 * La agenda depende de «hoy» y de la hora local. Pintada en el servidor (UTC en Vercel)
 * no coincide con el navegador de la clínica: por la noche en América el servidor ya está
 * en el día siguiente y React da un error de hidratación. Se pinta solo en el navegador.
 */
const noopSubscribe = () => () => {};

export default function CalendarPage() {
    const mounted = useSyncExternalStore(noopSubscribe, () => true, () => false);
    return mounted ? <CalendarScreen /> : <CalendarLoading />;
}
