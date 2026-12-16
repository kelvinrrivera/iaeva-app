import { describe, it, expect } from "vitest";
import { COUNTRIES, SHOP_CURRENCIES, isValidTimezoneFor } from "@/lib/localization/countries";
import { loadMarketRegistry } from "@/lib/compliance/registry";
import { emergencyResourceFor } from "@/lib/ai/emergency-directory";
import { phoneExample, normalizePhone } from "@/lib/phone";
import { CULTURAL_CONTEXTS } from "@/lib/whatsapp/agent/cultural-context";

const registry = loadMarketRegistry();

describe("países ofrecidos en el alta", () => {
  it("solo mercados abiertos en el registro", () => {
    for (const c of COUNTRIES) {
      const m = registry.get(c.code);
      expect(m?.status, `${c.code} no está abierto`).toMatch(/^(pilot|production)_approved$/);
    }
  });

  it("todos con número de emergencias verificado", () => {
    for (const c of COUNTRIES) expect(emergencyResourceFor(c.code), c.code).not.toBeNull();
  });

  it("zonas horarias reales y moneda admitida", () => {
    for (const c of COUNTRIES) {
      expect(SHOP_CURRENCIES).toContain(c.currency);
      for (const tz of c.timezones) {
        expect(() => new Intl.DateTimeFormat("es", { timeZone: tz.id })).not.toThrow();
      }
    }
    expect(isValidTimezoneFor("ES", "Atlantic/Canary")).toBe(true);
    expect(isValidTimezoneFor("ES", "America/Bogota")).toBe(false);
  });

  it("todos con tono y formato de hora del país para el asistente", () => {
    for (const c of COUNTRIES) expect(CULTURAL_CONTEXTS[c.code]?.countryName, c.code).toBe(c.name);
  });

  it("el número de ejemplo de cada país es válido allí", () => {
    for (const c of COUNTRIES) expect(normalizePhone(phoneExample(c.code), c.code), c.code).not.toBeNull();
  });
});

import { resolveShopLocale } from "@/lib/localization/countries";
import { normalizeLoginPhone } from "@/lib/phone";

describe("resolveShopLocale", () => {
  const rd = { country: "DO", timezone: "America/Santo_Domingo", currency: "DOP" };

  it("al cambiar de país propone su zona y su moneda", () => {
    const r = resolveShopLocale({ country: "ES" }, rd);
    expect(r).toEqual({ ok: true, data: { country: "ES", timezone: "Europe/Madrid", currency: "EUR" } });
  });

  it("respeta USD al cambiar de país", () => {
    const r = resolveShopLocale({ country: "CO" }, { ...rd, currency: "USD" });
    expect(r.ok && r.data.currency).toBe("USD");
  });

  it("rechaza un país cerrado, una zona de otro país y una moneda desconocida", () => {
    expect(resolveShopLocale({ country: "BO" }, rd).ok).toBe(false);
    expect(resolveShopLocale({ country: "MX", timezone: "Europe/Madrid" }, rd).ok).toBe(false);
    expect(resolveShopLocale({ currency: "BTC" }, rd).ok).toBe(false);
  });
});

describe("normalizeLoginPhone", () => {
  it("México sin el 1 de WhatsApp; el resto igual", () => {
    expect(normalizeLoginPhone("55 1234 5678", "MX")).toBe("525512345678");
    expect(normalizeLoginPhone("809 555 0100", "DO")).toBe("18095550100");
  });
});
