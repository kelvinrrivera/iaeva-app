import { describe, it, expect } from "vitest";
import { reactivationCadence, segmentForDays } from "@/lib/clients/reactivation";
import { reactivationText } from "@/lib/whatsapp/template-seeder";

describe("reactivationCadence", () => {
  it("una clínica dental no da por perdido a quien vino hace 4 meses", () => {
    const c = reactivationCadence("DENTAL_CLINIC");
    expect(segmentForDays(120, c)).toBe("active");
    expect(segmentForDays(300, c)).toBe("at_risk");
    expect(segmentForDays(400, c)).toBe("lost");
  });

  it("un centro de terapia marca riesgo antes que uno dental", () => {
    expect(segmentForDays(60, reactivationCadence("THERAPY_CENTER"))).toBe("at_risk");
    expect(segmentForDays(60, reactivationCadence("DENTAL_CLINIC"))).toBe("active");
  });

  it("sin tipo o sin visitas", () => {
    expect(reactivationCadence(null)).toEqual(reactivationCadence("OTHER"));
    expect(segmentForDays(null, reactivationCadence("OTHER"))).toBe("new");
  });
});

describe("reactivationText", () => {
  it("usa el vocabulario del nicho y no el de barbería", () => {
    for (const t of ["DENTAL_CLINIC", "AESTHETIC_CENTER", "THERAPY_CENTER", "WELLNESS_CENTER", "OTHER"] as const) {
      const text = reactivationText("Centro X", t, "Ana");
      expect(text).toContain("Ana");
      expect(text).toContain("Centro X");
      expect(text).not.toMatch(/corte|barber|💈|✂/i);
    }
  });
});
