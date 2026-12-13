import { describe, it, expect } from "vitest";
import {
  applyWaitingRoomAction,
  dayBoundsInTimeZone,
  publicName,
  stageOf,
  minutesBetween,
} from "@/lib/waiting-room";

const NOW = new Date("2026-12-13T15:00:00Z");

describe("stageOf", () => {
  it("distingue por llegar y en sala por la hora de llegada", () => {
    expect(stageOf({ status: "CONFIRMED", arrivedAt: null })).toBe("expected");
    expect(stageOf({ status: "SCHEDULED", arrivedAt: NOW })).toBe("waiting");
    expect(stageOf({ status: "IN_PROGRESS", arrivedAt: NOW })).toBe("in_consult");
    expect(stageOf({ status: "COMPLETED", arrivedAt: NOW })).toBe("done");
    expect(stageOf({ status: "NO_SHOW", arrivedAt: null })).toBe("no_show");
  });
});

describe("applyWaitingRoomAction", () => {
  it("la llegada pone la hora del servidor", () => {
    const r = applyWaitingRoomAction("arrive", { status: "CONFIRMED", arrivedAt: null }, NOW);
    expect(r).toEqual({ ok: true, data: { arrivedAt: NOW } });
  });

  it("no marca dos veces la llegada", () => {
    const r = applyWaitingRoomAction("arrive", { status: "CONFIRMED", arrivedAt: NOW }, NOW);
    expect(r.ok).toBe(false);
  });

  it("marcar llegada a un ausente lo devuelve a la espera", () => {
    const r = applyWaitingRoomAction("arrive", { status: "NO_SHOW", arrivedAt: null }, NOW);
    expect(r).toEqual({ ok: true, data: { arrivedAt: NOW, status: "CONFIRMED" } });
  });

  it("llamar a consulta pasa a En curso y conserva la llegada", () => {
    const arrived = new Date("2026-12-13T14:40:00Z");
    const r = applyWaitingRoomAction("call", { status: "CONFIRMED", arrivedAt: arrived }, NOW);
    expect(r).toEqual({ ok: true, data: { status: "IN_PROGRESS", calledAt: NOW } });
  });

  it("llamar a quien no se marcó como llegado registra también la llegada", () => {
    const r = applyWaitingRoomAction("call", { status: "CONFIRMED", arrivedAt: null }, NOW);
    expect(r).toEqual({ ok: true, data: { status: "IN_PROGRESS", calledAt: NOW, arrivedAt: NOW } });
  });

  it("volver a llamar solo sirve en consulta", () => {
    expect(applyWaitingRoomAction("recall", { status: "CONFIRMED", arrivedAt: NOW }, NOW).ok).toBe(false);
    expect(applyWaitingRoomAction("recall", { status: "IN_PROGRESS", arrivedAt: NOW }, NOW))
      .toEqual({ ok: true, data: { calledAt: NOW } });
  });

  it("no da por ausente a quien ya fue atendido", () => {
    expect(applyWaitingRoomAction("no_show", { status: "IN_PROGRESS", arrivedAt: NOW }, NOW).ok).toBe(false);
    expect(applyWaitingRoomAction("no_show", { status: "CONFIRMED", arrivedAt: null }, NOW))
      .toEqual({ ok: true, data: { status: "NO_SHOW", arrivedAt: null } });
  });

  it("rechaza cualquier acción sobre una cita cancelada", () => {
    expect(applyWaitingRoomAction("arrive", { status: "CANCELLED", arrivedAt: null }, NOW).ok).toBe(false);
  });
});

describe("dayBoundsInTimeZone", () => {
  it("usa el día de la clínica, no el de UTC", () => {
    // 21:00 en Santo Domingo (UTC-4) ya es el día siguiente en UTC.
    const late = new Date("2026-12-14T01:00:00Z");
    const { start, end } = dayBoundsInTimeZone(late, "America/Santo_Domingo");
    expect(start.toISOString()).toBe("2026-12-13T04:00:00.000Z");
    expect(end.toISOString()).toBe("2026-12-14T04:00:00.000Z");
  });

  it("respeta el cambio de hora (Madrid, 29 de marzo de 2026 dura 23 horas)", () => {
    const { start, end } = dayBoundsInTimeZone(new Date("2026-03-29T12:00:00Z"), "Europe/Madrid");
    expect(start.toISOString()).toBe("2026-03-28T23:00:00.000Z");
    expect(end.toISOString()).toBe("2026-03-29T22:00:00.000Z");
  });
});

describe("publicName", () => {
  it("muestra nombre e inicial del apellido", () => {
    expect(publicName("Ana Pérez")).toBe("Ana P.");
    expect(publicName("  ana   pérez ")).toBe("ana P.");
    expect(publicName("Ana María Pérez Gómez")).toBe("Ana P.");
    expect(publicName("Ana María Pérez")).toBe("Ana P.");
    expect(publicName("Ana")).toBe("Ana");
    expect(publicName("")).toBe("Paciente");
  });
});

describe("minutesBetween", () => {
  it("no devuelve negativos", () => {
    expect(minutesBetween(NOW, new Date(NOW.getTime() + 125_000))).toBe(2);
    expect(minutesBetween(NOW, new Date(NOW.getTime() - 60_000))).toBe(0);
  });
});
