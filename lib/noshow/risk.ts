/**
 * Riesgo de ausencia de una cita.
 *
 * Heurística explicable, no un modelo entrenado: cada punto tiene un motivo que se enseña
 * a la clínica («faltó 2 veces», «reservó con 5 semanas de antelación»). Recepción tiene
 * que poder fiarse y discutirla; una caja negra con un porcentaje no sirve para eso.
 *
 * Señales, de más a menos peso:
 *  - Ausencias anteriores del paciente en esta clínica.
 *  - Cancelaciones de última hora (menos de 24 h antes).
 *  - Antelación: lo reservado con muchas semanas se olvida más.
 *  - Primera visita: sin relación previa con la clínica.
 *  - Tasa de ausencias de la propia clínica, como punto de partida.
 *  - Paciente fiel (3+ visitas sin faltar): resta.
 *  - Confirmó la cita: el riesgo cae a un tercio.
 *
 * Los pesos son un punto de partida razonable, no una medición. Cuando haya volumen
 * suficiente se calibran con las ausencias reales de cada clínica.
 */

export type RiskLevel = 'low' | 'medium' | 'high';

export interface RiskInput {
  startTime: Date;
  createdAt: Date;
  source: string | null;
  patientConfirmedAt: Date | null;
  history: { attended: number; noShows: number; lateCancels: number };
  /** Ausencias / (atendidas + ausencias) en la clínica, 0..1. */
  shopNoShowRate: number;
}

export interface Risk {
  score: number;
  level: RiskLevel;
  reasons: string[];
}

export const HIGH = 50;
export const MEDIUM = 30;

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

export function noShowRisk(i: RiskInput): Risk {
  const reasons: string[] = [];
  let score = 8 + Math.min(12, Math.round(i.shopNoShowRate * 60));

  if (i.history.noShows > 0) {
    score += Math.min(45, i.history.noShows * 22);
    reasons.push(`Ha faltado ${plural(i.history.noShows, 'vez', 'veces')} sin avisar`);
  }
  if (i.history.lateCancels > 0) {
    score += Math.min(16, i.history.lateCancels * 8);
    reasons.push(`${plural(i.history.lateCancels, 'cancelación', 'cancelaciones')} de última hora`);
  }

  const leadDays = (i.startTime.getTime() - i.createdAt.getTime()) / 86_400_000;
  if (leadDays > 30) {
    score += 15;
    reasons.push(`Reservó con ${Math.round(leadDays / 7)} semanas de antelación`);
  } else if (leadDays > 14) {
    score += 9;
    reasons.push(`Reservó con ${Math.round(leadDays)} días de antelación`);
  }

  const visits = i.history.attended;
  if (visits === 0 && i.history.noShows === 0) {
    score += 10;
    reasons.push('Primera visita');
  } else if (visits >= 3 && i.history.noShows === 0) {
    score -= 12;
    reasons.push(`Paciente habitual (${visits} visitas sin faltar)`);
  }

  if (i.source === 'web' && visits === 0) score += 4;

  if (i.patientConfirmedAt) {
    score = Math.round(score / 3);
    reasons.unshift('Ha confirmado la cita');
  }

  score = Math.max(0, Math.min(100, Math.round(score)));
  return { score, level: score >= HIGH ? 'high' : score >= MEDIUM ? 'medium' : 'low', reasons };
}

// ── Carga en lote ───────────────────────────────────────────────────────────────

type Db = {
  appointment: {
    findMany(args: unknown): Promise<Array<{ clientId: string | null; clientWhatsApp: string; status: string; startTime: Date; cancelledAt: Date | null }>>;
    count(args: unknown): Promise<number>;
  };
};

export interface RiskTarget {
  id: string;
  clientId: string | null;
  clientWhatsApp: string;
  startTime: Date;
  createdAt: Date;
  source: string | null;
  patientConfirmedAt: Date | null;
}

/** Riesgo de varias citas con tres consultas en total. */
export async function loadRisks(db: Db, shopId: string, targets: RiskTarget[], now = new Date()): Promise<Map<string, Risk>> {
  const out = new Map<string, Risk>();
  if (!targets.length) return out;

  const since = new Date(now.getTime() - 90 * 86_400_000);
  const clientIds = [...new Set(targets.map((t) => t.clientId).filter((x): x is string => !!x))];
  const phones = [...new Set(targets.map((t) => t.clientWhatsApp).filter(Boolean))];

  const [past, noShows, attended] = await Promise.all([
    db.appointment.findMany({
      where: {
        shopId,
        startTime: { lt: now },
        OR: [{ clientId: { in: clientIds } }, { clientWhatsApp: { in: phones } }],
      },
      select: { clientId: true, clientWhatsApp: true, status: true, startTime: true, cancelledAt: true },
      take: 5000,
    }),
    db.appointment.count({ where: { shopId, status: 'NO_SHOW', startTime: { gte: since, lt: now } } }),
    db.appointment.count({ where: { shopId, status: 'COMPLETED', startTime: { gte: since, lt: now } } }),
  ]);
  const shopNoShowRate = noShows + attended > 0 ? noShows / (noShows + attended) : 0;

  for (const t of targets) {
    const mine = past.filter((p) => (t.clientId && p.clientId === t.clientId) || p.clientWhatsApp === t.clientWhatsApp);
    const history = {
      attended: mine.filter((p) => p.status === 'COMPLETED' || p.status === 'CONFIRMED' || p.status === 'SCHEDULED').length,
      noShows: mine.filter((p) => p.status === 'NO_SHOW').length,
      lateCancels: mine.filter((p) => p.status === 'CANCELLED' && p.cancelledAt
        && p.startTime.getTime() - p.cancelledAt.getTime() < 24 * 3_600_000).length,
    };
    out.set(t.id, noShowRisk({ ...t, history, shopNoShowRate }));
  }
  return out;
}
