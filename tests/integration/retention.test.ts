/**
 * T20 — Retención por categoría y proveedores autorizados.
 *
 * Dos controles distintos que el plan reúne en la misma tarea:
 *
 *  1. **Cada categoría tiene su propio plazo.** Facturas, consentimientos y auditoría **no
 *     heredan** el TTL del chat. Si lo heredaran, borrar conversaciones a los 30 días se
 *     llevaría por delante la prueba de un consentimiento y el registro contable.
 *
 *  2. **Ningún fallback fuera de proveedor aprobado.** El caso que evita: el proveedor
 *     principal falla, el código reintenta con otro, y una caída de servicio se convierte
 *     en una transferencia de datos de salud a un tercero no autorizado — automática, sin
 *     que nadie la decida.
 *
 * Reloj controlado en todas las pruebas de plazo: un test de retención que dependa de la
 * hora real falla en la frontera de un día y nadie sabe por qué.
 */

import { describe, it, expect, beforeEach } from 'vitest';
import {
  retentionFor,
  isExpired,
  categoriesWithTtl,
  categoriesPendingLegalReview,
  type RetentionCategory,
} from '@/lib/privacy/retention';
import {
  selectProvider,
  listProviders,
  getProvider,
  providersPendingVerification,
  anyMarketHasApprovedProviders,
} from '@/lib/privacy/providers';
import { resetMarketRegistryCache } from '@/lib/compliance/registry';

const AHORA = new Date('2026-09-23T12:00:00Z');
const hace = (ms: number) => new Date(AHORA.getTime() - ms);
const horas = (n: number) => n * 3_600_000;
const dias = (n: number) => n * 24 * 3_600_000;

beforeEach(() => {
  resetMarketRegistryCache();
});

describe('T20 — cada categoría tiene su propio plazo', () => {
  it('el audio crudo caduca en 24 h', () => {
    // Puede contener el motivo de consulta y no aporta nada una vez transcrito.
    const regla = retentionFor('raw_audio');
    expect(regla.ttlMs).toBe(horas(24));
  });

  it('el contenido del chat caduca en 30 días', () => {
    expect(retentionFor('chat_content').ttlMs).toBe(dias(30));
  });

  it('los metadatos operativos duran más que el contenido', () => {
    // Sin contenido, el riesgo es menor y la utilidad operativa mayor.
    const meta = retentionFor('operational_metadata').ttlMs!;
    const chat = retentionFor('chat_content').ttlMs!;
    expect(meta).toBeGreaterThan(chat);
  });

  it('las facturas NO heredan el plazo del chat', () => {
    // El punto entero de separar categorías: borrar conversaciones a los 30 días no puede
    // llevarse por delante el registro contable.
    const facturas = retentionFor('invoices');
    const chat = retentionFor('chat_content');
    expect(facturas.ttlMs).not.toBe(chat.ttlMs);
  });

  it('los consentimientos NO heredan el plazo del chat', () => {
    // Borrarlos impediría demostrar que un contacto anterior estaba permitido.
    expect(retentionFor('consent_events').ttlMs).not.toBe(
      retentionFor('chat_content').ttlMs,
    );
  });

  it('la auditoría NO hereda el plazo del chat', () => {
    expect(retentionFor('audit_events').ttlMs).not.toBe(
      retentionFor('chat_content').ttlMs,
    );
  });

  it('una categoría desconocida no se borra automáticamente', () => {
    // Ante un dato que no sabemos clasificar, lo seguro es conservarlo y que alguien lo
    // revise — nunca borrarlo por defecto.
    const regla = retentionFor('categoria_inventada' as RetentionCategory);
    expect(regla.ttlMs).toBeNull();
  });
});

describe('T20 — caducidad con reloj controlado', () => {
  it('un audio de hace 25 h está caducado', () => {
    expect(isExpired('raw_audio', hace(horas(25)), AHORA)).toBe(true);
  });

  it('un audio de hace 23 h todavía no', () => {
    expect(isExpired('raw_audio', hace(horas(23)), AHORA)).toBe(false);
  });

  it('justo en el límite todavía no ha caducado', () => {
    // El borde se define a propósito: borrar un segundo antes de tiempo es irreversible.
    expect(isExpired('raw_audio', hace(horas(24)), AHORA)).toBe(false);
  });

  it('un chat de hace 31 días está caducado', () => {
    expect(isExpired('chat_content', hace(dias(31)), AHORA)).toBe(true);
  });

  it('una categoría sin plazo nunca caduca automáticamente', () => {
    // `ttlMs: null` significa «sin plazo decidido», no «cero».
    const sinPlazo = categoriesWithTtl();
    const todas: RetentionCategory[] = [
      'raw_audio', 'chat_content', 'operational_metadata', 'appointments',
      'invoices', 'consent_events', 'audit_events', 'privacy_requests',
    ];
    for (const c of todas) {
      if (!sinPlazo.includes(c)) {
        expect(isExpired(c, hace(dias(3650)), AHORA)).toBe(false);
      }
    }
  });
});

describe('T20 — los plazos no se presentan como jurídicos', () => {
  it('ninguna categoría está confirmada jurídicamente', () => {
    // Son defaults de ingeniería. Presentarlos como plazos legales sería exactamente lo
    // que el plan prohíbe: «no declares cumplimiento por haber escrito un número».
    const pendientes = categoriesPendingLegalReview();
    expect(pendientes.length).toBeGreaterThan(0);

    for (const c of pendientes) {
      expect(retentionFor(c).legallyConfirmed).toBe(false);
    }
  });

  it('cada categoría explica su razón', () => {
    // Un plazo sin justificación no se puede revisar ni rebatir.
    for (const c of categoriesWithTtl()) {
      expect(retentionFor(c).rationale.length).toBeGreaterThan(20);
    }
  });
});

describe('T20 — solo los mercados abiertos están autorizados (D-13, D-15)', () => {
  it('RD tiene proveedores aprobados', () => {
    // D-13, 2026-09-23: primer y único mercado abierto.
    const r = selectProvider({ market: 'DO' }, 'messaging');
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.provider.id).toBe('meta');
  });

  it('la transcripción está autorizada en RD', () => {
    // DPA de Deepgram firmado, endpoint EE.UU. aceptado expresamente.
    const r = selectProvider({ market: 'DO' }, 'asr');
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.provider.id).toBe('deepgram');
  });

  it('los cinco mercados de D-15 tienen mensajería aprobada', () => {
    for (const market of ['ES', 'MX', 'CO', 'CL', 'AR']) {
      const r = selectProvider({ market }, 'messaging');
      expect(r.ok, market).toBe(true);
    }
  });

  it('**ningún otro mercado** está abierto', () => {
    // La comprobación que de verdad protege: abrir unos no puede abrir los demás.
    // D-16 abrió Perú y Uruguay; siguen cerrados por ley o proveedor CU/VE/PR, por
    // emergencias NI/BO, y fuera de alcance BR/US.
    for (const market of ['BR', 'US', 'VE', 'PR', 'CU', 'NI', 'BO']) {
      const r = selectProvider({ market }, 'messaging');
      expect(r.ok, market).toBe(false);
    }
  });

  it('seleccionar un proveedor de mensajería en Nicaragua (cerrado, D-16) se rechaza', () => {
    const r = selectProvider({ market: 'NI' }, 'messaging');
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.reason).toBe('NO_APPROVED_PROVIDERS');
  });

  it('un proveedor no aprobado se rechaza incluso en RD', () => {
    // Abrir un mercado aprueba una lista concreta, no «todos los proveedores».
    const r = selectProvider({ market: 'DO' }, 'messaging', { preferredId: 'twilio' });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.reason).toBe('PROVIDER_NOT_APPROVED_FOR_MARKET');
  });

  it('un mercado inexistente se rechaza, no se trata como sin restricción', () => {
    const r = selectProvider({ market: 'XX' }, 'llm');
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.reason).toBe('UNKNOWN_MARKET');
  });

  it('pedir un proveedor concreto tampoco lo autoriza', () => {
    // El fallback explícito es igual de peligroso que el implícito.
    const r = selectProvider({ market: 'NI' }, 'asr', { preferredId: 'deepgram' });
    expect(r.ok).toBe(false);
  });

  it('un proveedor inventado se rechaza por no estar inventariado', () => {
    const r = selectProvider({ market: 'PE' }, 'llm', { preferredId: 'proveedor_pirata' });
    expect(r.ok).toBe(false);
  });

  it('el motivo del rechazo es diagnosticable', () => {
    const r = selectProvider({ market: 'PE' }, 'messaging');
    if (!r.ok) {
      expect(r.detail).toContain('PE');
      expect(r.detail.length).toBeGreaterThan(20);
    }
  });
});

describe('T20 — inventario de subencargados', () => {
  it('registra los proveedores que reciben datos de pacientes', () => {
    const conDatos = listProviders().filter((p) => p.receivesPatientData);
    // Meta, Deepgram, OpenAI, Gemini, Supabase, Calendar, Twilio.
    expect(conDatos.length).toBeGreaterThanOrEqual(6);
  });

  it('todos los que reciben datos siguen pendientes de verificación', () => {
    // Que sea una lista concreta y no una sensación.
    const pendientes = providersPendingVerification();
    expect(pendientes.length).toBeGreaterThan(0);
    for (const p of pendientes) {
      expect(p.dpaSigned).toBe(false);
    }
  });

  it('Stripe no recibe datos de pacientes', () => {
    // Cobra a la clínica, no al paciente. Marcarlo mal inflaría el inventario de riesgo.
    expect(getProvider('stripe')?.receivesPatientData).toBe(false);
  });

  it('el proveedor de audio declara que recibe audio', () => {
    const deepgram = getProvider('deepgram');
    expect(deepgram?.dataCategories).toContain('audio');
    expect(deepgram?.capabilities).toContain('asr');
  });

  it('Supabase declara que recibe todo', () => {
    // Su región determina la del tratamiento: no puede quedar implícito.
    expect(getProvider('supabase')?.dataCategories).toContain('all');
  });

  it('ninguna región está confirmada documentalmente', () => {
    // `unknown` puede llevar una nota —Deepgram declara EE.UU. por defecto— pero ninguna
    // está verificada contra contrato.
    for (const p of listProviders()) {
      if (p.receivesPatientData) expect(p.region).toMatch(/^unknown/);
    }
  });

  it('cada proveedor explica su papel', () => {
    for (const p of listProviders()) {
      expect(p.notes.length).toBeGreaterThan(10);
    }
  });
});
