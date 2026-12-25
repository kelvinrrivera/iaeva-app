/**
 * Cuándo un paciente deja de estar «activo», según el tipo de centro.
 *
 * Los umbrales venían de DomiCita (30 y 60 días: el ritmo de un corte de pelo). En una
 * clínica dental la revisión es semestral: con esos umbrales casi todos los pacientes
 * salían «perdidos» y la reactivación escribía a gente que no tenía por qué volver aún.
 */
import type { ShopType } from "@prisma/client";

export interface ReactivationCadence {
  /** Hasta estos días desde la última visita, el paciente está activo. */
  activeDays: number;
  /** Hasta estos días está en riesgo; más allá, perdido. */
  atRiskDays: number;
}

const CADENCE: Record<ShopType, ReactivationCadence> = {
  // Revisión y limpieza cada seis meses.
  DENTAL_CLINIC: { activeDays: 210, atRiskDays: 365 },
  // Tratamientos por sesiones con mantenimiento cada uno o dos meses.
  AESTHETIC_CENTER: { activeDays: 75, atRiskDays: 150 },
  // Fisioterapia y terapias: sesiones semanales; seis semanas sin venir es abandonar.
  THERAPY_CENTER: { activeDays: 45, atRiskDays: 120 },
  PHYSIOTHERAPY_CLINIC: { activeDays: 45, atRiskDays: 120 },
  // Sesiones semanales o quincenales, con pausas normales entre etapas.
  PSYCHOLOGY_CLINIC: { activeDays: 60, atRiskDays: 180 },
  // Revisión anual, con margen antes de escribir.
  OPHTHALMOLOGY_CLINIC: { activeDays: 400, atRiskDays: 730 },
  MEDICAL_CENTER: { activeDays: 365, atRiskDays: 545 },
  WELLNESS_CENTER: { activeDays: 60, atRiskDays: 150 },
  OTHER: { activeDays: 90, atRiskDays: 180 },
};

export function reactivationCadence(shopType: ShopType | null | undefined): ReactivationCadence {
  return CADENCE[shopType ?? "OTHER"] ?? CADENCE.OTHER;
}

export type ClientSegment = "active" | "at_risk" | "lost" | "new";

export function segmentForDays(days: number | null, cadence: ReactivationCadence): ClientSegment {
  if (days === null) return "new";
  if (days <= cadence.activeDays) return "active";
  if (days <= cadence.atRiskDays) return "at_risk";
  return "lost";
}
