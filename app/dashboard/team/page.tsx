"use client";

import { useState, useEffect } from "react";
import { formatPhoneDisplay } from "@/lib/phone";
import InviteMemberModal from "@/components/team/InviteMemberModal";
import PendingInvitations from "@/components/team/PendingInvitations";
import { useShopCountry } from "@/hooks/useShopCountry";
import {
    Users,
    UserPlus,
    Shield,
    User,
    Star,
    Trash2,
    Loader2,
    Search,
} from "lucide-react";

type Member = {
    id: string;
    role: string;
    user: {
        id: string;
        name: string | null;
        email: string | null;
        phoneNumber?: string | null;
        avatarUrl: string | null;
    };
    team: {
        id: string;
        name: string;
    } | null;
};

type AgendaProfessional = { id: string; name: string; hasAccess: boolean; hasSchedule: boolean; upcoming: number };

const formatPhone = formatPhoneDisplay;

export default function TeamPage() {
    const { country: shopCountry } = useShopCountry();
    const [members, setMembers] = useState<Member[]>([]);
    const [agenda, setAgenda] = useState<AgendaProfessional[] | null>(null);
    const [loading, setLoading] = useState(true);
    const [searchTerm, setSearchTerm] = useState("");
    const [updatingId, setUpdatingId] = useState<string | null>(null);
    const [showAddModal, setShowAddModal] = useState(false);
    const [addError, setAddError] = useState<string | null>(null);
    const [planName, setPlanName] = useState<string>("TEAM");
    const [maxProfessionals, setMaxProfessionals] = useState<number>(1);

    const [invitesKey, setInvitesKey] = useState(0);
    // E2E-M9: el responsable de equipo ve la lista, pero solo el dueño la gestiona.
    const [canManage, setCanManage] = useState(false);

    const fetchMembers = async () => {
        try {
            const res = await fetch("/api/team/members");
            const data = await res.json();
            if (Array.isArray(data)) setMembers(data);
        } catch (error) {
            console.error("Error fetching team:", error);
        } finally {
            setLoading(false);
        }
    };

    const fetchPlan = async () => {
        try {
            const res = await fetch("/api/billing/usage");
            if (res.ok) {
                const data = await res.json();
                setPlanName(data.plan || "TEAM");
                setMaxProfessionals(
                    data.maxProfessionals === null || data.maxProfessionals === undefined
                        ? 1
                        : data.maxProfessionals
                );
            }
        } catch { /* non-blocking */ }
    };

    useEffect(() => {
        fetchMembers();
        fetchPlan();
        fetch("/api/team/professionals")
            .then((r) => (r.ok ? r.json() : null))
            .then((rows) => Array.isArray(rows) && setAgenda(rows))
            .catch(() => undefined);
        fetch("/api/auth/profile")
            .then((r) => (r.ok ? r.json() : null))
            .then((p) => setCanManage(["ORG_ADMIN", "SUPER_ADMIN"].includes(p?.memberships?.[0]?.role)))
            .catch(() => setCanManage(false));
    }, []);

    const professionalCount = members.filter(
        (m) => m.role === "PROFESSIONAL" // Los demás roles no ocupan plaza (mismo criterio que el servidor).
    ).length;
    const atProfessionalLimit =
        maxProfessionals !== Infinity && professionalCount >= maxProfessionals;
    const solo = planName === "SOLO"; // Consulta: una persona atiende y el resto es recepción.
    const canAdd = !atProfessionalLimit || planName === "BUSINESS";

    const updateRole = async (memberId: string, newRoleVal: string) => {
        setUpdatingId(memberId);
        try {
            const res = await fetch(`/api/team/members/${memberId}`, {
                method: "PATCH",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ role: newRoleVal }),
            });
            setAddError(res.ok ? null : (await res.json().catch(() => ({}))).error || "No se pudo cambiar el rol.");
            await fetchMembers();
        } catch (error) {
            console.error("Error updating role:", error);
        } finally {
            setUpdatingId(null);
        }
    };

    const removeMember = async (memberId: string) => {
        if (!confirm("¿Seguro de que quieres eliminar a este miembro?")) return;
        setUpdatingId(memberId);
        try {
            const res = await fetch(`/api/team/members/${memberId}`, {
                method: "DELETE",
                credentials: "include",
            });
            setAddError(res.ok ? null : (await res.json().catch(() => ({}))).error || "No se pudo eliminar.");
            await fetchMembers();
        } catch (error) {
            console.error("Error removing member:", error);
        } finally {
            setUpdatingId(null);
        }
    };

    const filteredMembers = members.filter(
        (m) =>
            m.user.name?.toLowerCase().includes(searchTerm.toLowerCase()) ||
            (m.user.phoneNumber || "").includes(searchTerm)
    );

    const getRoleBadge = (role: string) => {
        switch (role) {
            case "SUPER_ADMIN":
                return { color: "bg-accent/10 text-accent", label: "Admin Global" };
            case "ORG_ADMIN":
                return { color: "bg-primary/10 text-primary", label: "Dueño" };
            case "TEAM_LEADER":
                return { color: "bg-primary/5 text-primary", label: "Líder" };
            case "RECEPTIONIST":
                return { color: "bg-sky-50 text-sky-800", label: "Recepción" };
            default:
                return { color: "bg-gray-100 text-gray-500", label: "Profesional" };
        }
    };

    return (
        <div className="max-w-7xl space-y-6">
            {/* Header */}
            <div className="flex flex-col md:flex-row md:items-end justify-between gap-6">
                <div>
                    <h1 className="text-2xl font-black text-charcoal">Gestión de equipo</h1>
                    <p className="text-gray-500 mt-2 font-medium">
                        {solo
                            ? "Da acceso a tu secretaría o recepción para que lleve la agenda y las conversaciones. Está incluido en tu plan."
                            : "Invita a tu equipo con un enlace por WhatsApp o email. Cada persona crea su acceso y entra directamente en tu clínica."}
                    </p>
                </div>
                {canManage && <div className="flex flex-col items-end gap-2">
                    <button
                        onClick={() => {
                            setAddError(null);
                            setShowAddModal(true);
                        }}
                        className="flex items-center gap-2 bg-charcoal hover:bg-black text-white px-6 py-3 rounded-xl font-black text-sm transition-all shadow-lg active:scale-95"
                    >
                        <UserPlus className="h-4 w-4" /> {solo ? "Invitar a recepción" : "Invitar al equipo"}
                    </button>
                    {!canAdd && !solo && (
                        <p className="text-xs text-gray-400 font-medium">
                            Límite del plan {planName} ({maxProfessionals} prof.); recepción no cuenta.{" "}
                            <a href="/dashboard/plans" className="text-primary underline">Actualizar</a>
                        </p>
                    )}
                </div>}
            </div>

            {/* Error banner */}
            {addError && !showAddModal && (
                <div className="flex items-start gap-3 p-4 bg-red-50 border border-red-200 rounded-xl">
                    <span className="text-red-500 font-bold text-sm flex-1">{addError}</span>
                    <a href="/dashboard/plans" className="text-xs font-black text-red-600 underline whitespace-nowrap">Ver planes</a>
                    <button onClick={() => setAddError(null)} className="text-red-400 hover:text-red-600 text-lg leading-none ml-2">×</button>
                </div>
            )}

            {/* Stats */}
            <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
                <div className="card-luxury p-6 flex items-center gap-4">
                    <div className="w-12 h-12 bg-primary/10 rounded-xl flex items-center justify-center text-primary">
                        <Users className="h-6 w-6" />
                    </div>
                    <div>
                        <span className="block text-2xl font-black">{members.length}</span>
                        <span className="text-xs font-bold text-gray-400 uppercase tracking-widest">Colaboradores</span>
                    </div>
                </div>
            </div>

            {/* Quién atiende: tenga o no cuenta */}
            {agenda && (
                <section className="card-luxury overflow-hidden">
                    <div className="p-6 border-b border-gray-100">
                        <h2 className="text-lg font-black text-charcoal">Atienden en la agenda</h2>
                        <p className="text-sm text-gray-500 mt-1">Los pacientes pueden reservar con ellos aunque no usen la app.</p>
                    </div>
                    {agenda.length === 0 ? (
                        <p className="px-6 py-8 text-center text-gray-500 font-medium">Todavía no hay profesionales en la agenda.{!solo && " Invita al primero."}</p>
                    ) : (
                        <ul className="divide-y divide-gray-100">
                            {agenda.map((p) => (
                                <li key={p.id} className="flex flex-wrap items-center justify-between gap-x-6 gap-y-1 px-6 py-4">
                                    <div>
                                        <span className="block font-bold text-charcoal">{p.name}</span>
                                        <span className="text-sm text-gray-500">{p.upcoming === 1 ? "1 cita próxima" : `${p.upcoming} citas próximas`}</span>
                                    </div>
                                    <div className="text-sm text-right">
                                        <span className="block text-gray-600">{p.hasAccess ? "Entra en la app" : "Sin cuenta en la app"}</span>
                                        {!p.hasSchedule && <a href="/dashboard/availability" className="font-bold text-primary underline">Usa el horario de la clínica</a>}
                                    </div>
                                </li>
                            ))}
                        </ul>
                    )}
                </section>
            )}

            {/* Members Table */}
            <div className="card-luxury overflow-hidden">
                <div className="px-6 pt-6">
                    <h2 className="text-lg font-black text-charcoal">Con cuenta en la app</h2>
                </div>
                <div className="p-6 border-b border-gray-100 bg-ui/50">
                    <div className="relative w-full md:w-96">
                        <Search className="absolute left-4 top-1/2 -translate-y-1/2 h-4 w-4 text-gray-400" />
                        <input
                            type="text"
                            placeholder="Buscar por nombre o teléfono..."
                            value={searchTerm}
                            onChange={(e) => setSearchTerm(e.target.value)}
                            className="w-full bg-white border-none rounded-xl py-3 pl-11 pr-4 text-sm font-medium shadow-sm focus:ring-2 focus:ring-primary/20 transition-all"
                        />
                    </div>
                </div>

                <div className="overflow-x-auto">
                    <table className="w-full border-collapse">
                        <thead>
                            <tr className="bg-ui/50 text-left">
                                <th className="px-8 py-4 text-[10px] font-black text-gray-400 uppercase tracking-widest">Miembro</th>
                                <th className="px-8 py-4 text-[10px] font-black text-gray-400 uppercase tracking-widest">Teléfono</th>
                                <th className="px-8 py-4 text-[10px] font-black text-gray-400 uppercase tracking-widest">Rol</th>
                                <th className="px-8 py-4 text-[10px] font-black text-gray-400 uppercase tracking-widest text-right">Acciones</th>
                            </tr>
                        </thead>
                        <tbody className="divide-y divide-gray-100">
                            {loading ? (
                                Array(3)
                                    .fill(0)
                                    .map((_, i) => (
                                        <tr key={i} className="animate-pulse">
                                            <td colSpan={4} className="px-8 py-6 h-20 bg-ui/20"></td>
                                        </tr>
                                    ))
                            ) : filteredMembers.length === 0 ? (
                                <tr>
                                    <td colSpan={4} className="px-8 py-12 text-center text-gray-400 font-medium">
                                        {searchTerm ? "No se encontraron miembros" : "Aún no hay miembros en tu equipo"}
                                    </td>
                                </tr>
                            ) : (
                                filteredMembers.map((member) => {
                                    const roleInfo = getRoleBadge(member.role);
                                    return (
                                        <tr key={member.id} className="group hover:bg-ui/30 transition-colors">
                                            <td className="px-8 py-6">
                                                <div className="flex items-center gap-4">
                                                    <div className="w-10 h-10 rounded-full bg-gray-100 flex items-center justify-center overflow-hidden border-2 border-white shadow-sm">
                                                        {member.user.avatarUrl ? (
                                                            <img src={member.user.avatarUrl} alt="" className="w-full h-full object-cover" />
                                                        ) : (
                                                            <User className="h-5 w-5 text-gray-400" />
                                                        )}
                                                    </div>
                                                    <div>
                                                        <span className="block font-bold text-charcoal">{member.user.name || "Sin nombre"}</span>
                                                        {member.user.id.startsWith("pending_") && (
                                                            <span className="text-[10px] font-bold text-amber-500 uppercase">Sin acceso: invítalo de nuevo</span>
                                                        )}
                                                    </div>
                                                </div>
                                            </td>
                                            <td className="px-8 py-6">
                                                <span className="text-sm font-medium text-gray-600">
                                                    {member.user.phoneNumber ? formatPhone(member.user.phoneNumber) : "—"}
                                                </span>
                                            </td>
                                            <td className="px-8 py-6">
                                                <select
                                                    value={member.role}
                                                    onChange={(e) => updateRole(member.id, e.target.value)}
                                                    disabled={!canManage || updatingId === member.id || member.role === "SUPER_ADMIN"}
                                                    className={`text-[10px] font-black uppercase tracking-wider px-3 py-1.5 rounded-full border-none focus:ring-0 ${roleInfo.color} cursor-pointer hover:brightness-95 transition-all`}
                                                >
                                                    {(!solo || member.role === "ORG_ADMIN") && <option value="ORG_ADMIN">Dueño</option>}
                                                    {(!solo || member.role === "TEAM_LEADER") && <option value="TEAM_LEADER">Líder de equipo</option>}
                                                    {(!solo || member.role === "PROFESSIONAL") && <option value="PROFESSIONAL">Profesional</option>}
                                                    <option value="RECEPTIONIST">Recepción</option>
                                                    {member.role === "SUPER_ADMIN" && <option value="SUPER_ADMIN">Admin Global</option>}
                                                </select>
                                            </td>
                                            <td className="px-8 py-6 text-right">
                                                {canManage && <div className="flex items-center justify-end gap-2 opacity-0 group-hover:opacity-100 transition-opacity">
                                                    <button
                                                        onClick={() => removeMember(member.id)}
                                                        disabled={member.role === "ORG_ADMIN" || member.role === "SUPER_ADMIN"}
                                                        className="p-2 text-gray-400 hover:text-red-600 hover:bg-red-50 rounded-lg transition-all disabled:opacity-0"
                                                        title={
                                                            member.role === "ORG_ADMIN" || member.role === "SUPER_ADMIN"
                                                                ? "No puedes eliminar al administrador"
                                                                : "Eliminar miembro"
                                                        }
                                                    >
                                                        <Trash2 className="h-4 w-4" />
                                                    </button>
                                                </div>}
                                            </td>
                                        </tr>
                                    );
                                })
                            )}
                        </tbody>
                    </table>
                </div>
            </div>

            {canManage && <PendingInvitations refreshKey={invitesKey} />}

            {showAddModal && (
                <InviteMemberModal
                    shopCountry={shopCountry}
                    receptionOnly={solo}
                    onClose={(changed) => {
                        setShowAddModal(false);
                        if (changed) setInvitesKey((k) => k + 1);
                    }}
                />
            )}
        </div>
    );
}
