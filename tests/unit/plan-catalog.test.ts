import { describe, it, expect, vi } from "vitest";

// El cliente de Stripe exige una clave al importarse; la prueba no llama a Stripe.
vi.hoisted(() => { process.env.STRIPE_SECRET_KEY ||= "sk_test_unit"; });

import { PLAN_CATALOG, PLAN_IDS, FOUNDER_PROGRAM } from "@/lib/billing/plans";
import { getPlanLimits } from "@/lib/plan-enforcement";
import { getPlanFromPriceId, PLAN_DETAILS } from "@/lib/stripe/client";
import { PLAN_DEFS } from "@/components/ui/PricingPlans";

describe("catálogo de planes", () => {
  it("los precios suben con el plan y los límites también", () => {
    const [a, b, c] = PLAN_IDS.map((id) => PLAN_CATALOG[id]);
    expect(a.usd).toBeLessThan(b.usd);
    expect(b.usd).toBeLessThan(c.usd);
    expect(a.maxWhatsAppMessages).toBeLessThan(b.maxWhatsAppMessages);
    expect(b.maxProfessionals).toBeLessThan(c.maxProfessionals);
  });

  it("límites del servidor, Stripe y tarjetas leen el mismo catálogo", () => {
    for (const id of PLAN_IDS) {
      expect(getPlanLimits(id).maxWhatsAppMessages).toBe(PLAN_CATALOG[id].maxWhatsAppMessages);
      expect(getPlanLimits(id).maxProfessionals).toBe(PLAN_CATALOG[id].maxProfessionals);
      expect(PLAN_DETAILS[id].price).toBe(PLAN_CATALOG[id].usd);
      expect(PLAN_DEFS.find((p) => p.id === id)?.usd).toBe(PLAN_CATALOG[id].usd);
    }
  });

  it("solo el plan Centro tiene varias sedes y solo desde Clínica hay bonos", () => {
    expect(getPlanLimits("SOLO").features).not.toContain("memberships");
    expect(getPlanLimits("TEAM").features).toContain("memberships");
    expect(getPlanLimits("TEAM").features).not.toContain("multi_location");
    expect(getPlanLimits("BUSINESS").features).toContain("multi_location");
  });

  it("no anuncia funciones que no existen", () => {
    const all = PLAN_IDS.flatMap((id) => PLAN_CATALOG[id].features).join(" ");
    expect(all).not.toMatch(/API|walk|ilimitado WhatsApp|gratis para siempre/i);
  });

  it("la oferta de fundadores es la que se anuncia", () => {
    expect(FOUNDER_PROGRAM).toEqual({ totalSlots: 25, discountPct: 50 });
  });
});

describe("getPlanFromPriceId", () => {
  it("reconoce un precio antiguo por sus metadatos", () => {
    expect(getPlanFromPriceId("price_viejo", { plan: "TEAM", interval: "year" })).toEqual({ plan: "TEAM", cycle: "annual" });
    expect(getPlanFromPriceId("price_viejo", { plan: "SOLO", interval: "month" })).toEqual({ plan: "SOLO", cycle: "monthly" });
  });

  it("ignora precios desconocidos y metadatos inventados", () => {
    expect(getPlanFromPriceId("price_desconocido")).toBeNull();
    expect(getPlanFromPriceId("price_x", { plan: "ENTERPRISE" })).toBeNull();
  });
});
