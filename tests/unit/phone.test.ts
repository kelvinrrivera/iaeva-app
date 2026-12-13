import { describe, it, expect } from "vitest";
import { normalizePhone, phoneLookupVariants, formatPhoneDisplay } from "@/lib/phone";

describe("normalizePhone", () => {
  it("RD: cualquier forma de teclearlo da el wa_id", () => {
    for (const v of ["809-555-0100", "(809) 555 0100", "8095550100", "+1 809 555 0100", "18095550100"]) {
      expect(normalizePhone(v, "DO")).toBe("18095550100");
    }
  });

  it("España, Chile y Colombia", () => {
    expect(normalizePhone("612 345 678", "ES")).toBe("34612345678");
    expect(normalizePhone("9 8765 4321", "CL")).toBe("56987654321");
    expect(normalizePhone("300 123 4567", "CO")).toBe("573001234567");
  });

  it("México: móvil con el 1 que usa WhatsApp", () => {
    expect(normalizePhone("55 1234 5678", "MX")).toBe("5215512345678");
    expect(normalizePhone("+52 1 55 1234 5678", "MX")).toBe("5215512345678");
    expect(normalizePhone("5215512345678", "MX")).toBe("5215512345678");
  });

  it("Argentina: añade el 9 de móvil aunque no se escriba", () => {
    expect(normalizePhone("11 2345-6789", "AR")).toBe("5491123456789");
    expect(normalizePhone("011 15 2345-6789", "AR")).toBe("5491123456789");
    expect(normalizePhone("+54 9 11 2345 6789", "AR")).toBe("5491123456789");
  });

  it("un paciente extranjero conserva su prefijo", () => {
    expect(normalizePhone("+34 612 345 678", "DO")).toBe("34612345678");
    expect(normalizePhone("0034 612 345 678", "MX")).toBe("34612345678");
  });

  it("rechaza lo que no es un teléfono", () => {
    expect(normalizePhone("123", "DO")).toBeNull();
    expect(normalizePhone("", "ES")).toBeNull();
    expect(normalizePhone("hola", "ES")).toBeNull();
  });
});

describe("phoneLookupVariants", () => {
  it("encuentra fichas antiguas de RD guardadas como se tecleaban", () => {
    const v = phoneLookupVariants("18095550100");
    expect(v).toContain("809-555-0100");
    expect(v).toContain("8095550100");
  });
  it("México y Argentina con y sin el dígito de WhatsApp", () => {
    expect(phoneLookupVariants("5215512345678")).toContain("525512345678");
    expect(phoneLookupVariants("5491123456789")).toContain("541123456789");
  });
});

describe("formatPhoneDisplay", () => {
  it("formatea en internacional", () => {
    expect(formatPhoneDisplay("34612345678")).toBe("+34 612 34 56 78");
    expect(formatPhoneDisplay("5215512345678")).toMatch(/^\+52 55/);
  });
});

import { cleanProfileName } from "@/lib/whatsapp/inbound-processor";
import { contactLabel } from "@/components/inbox/ContactAvatar";

describe("nombre de WhatsApp", () => {
  it("quita caracteres de control y respeta emojis compuestos", () => {
    expect(cleanProfileName("  Ana‮\u0007 ")).toBe("Ana");
    expect(cleanProfileName("Familia 👨‍👩‍👧")).toBe("Familia 👨‍👩‍👧");
    expect(cleanProfileName("")).toBeNull();
    expect(cleanProfileName(undefined)).toBeNull();
  });

  it("la ficha gana al nombre de WhatsApp, y este al teléfono", () => {
    expect(contactLabel({ phoneNumber: "18095550100", clientName: "Ana", whatsappName: "Anita" })).toBe("Ana");
    expect(contactLabel({ phoneNumber: "18095550100", clientName: null, whatsappName: "Anita" })).toBe("Anita");
    expect(contactLabel({ phoneNumber: "18095550100", clientName: null, whatsappName: null })).toBe("+1 809 555 0100");
  });
});
