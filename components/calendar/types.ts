export interface ApiAppointment {
    id: string;
    clientId?: string | null;
    clientName: string;
    clientWhatsApp: string;
    serviceId: string;
    professionalId?: string | null;
    professional?: { id: string; name: string } | null;
    client?: { visitCount?: number | null } | null;
    reminder24hSentAt?: string | null;
    startTime: string;
    endTime: string;
    status: string;
    paidAt?: string | null;
    paidAmountMinor?: number | null;
    paymentMethod?: string | null;
    clientMembershipId?: string | null;
    notes?: string | null;
    /** Cola de adelanto: el paciente quiere que le avisen si se libera un horario antes. */
    advanceOptIn?: boolean;
    /** Riesgo de ausencia (solo citas por venir). Ver lib/noshow/risk.ts. */
    risk?: { score: number; level: "low" | "medium" | "high"; reasons: string[] };
    patientConfirmedAt?: string | null;
    service?: {
        id: string;
        name: string;
        priceMinor: number;
        duration: number;
    } | null;
}

export interface CalendarAppointment extends ApiAppointment {
    start: Date;
    end: Date;
    color: { bar: string; bg: string; text: string };
    professionalName?: string;
    statusLabel: string;
    isRecurringClient: boolean;
}
