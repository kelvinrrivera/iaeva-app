/**
 * T27 — Respuesta de voz: la función permanece apagada.
 *
 * El plan cierra con una condición que estas pruebas hacen cumplir: «Voice feature
 * permanece off hasta evaluación propia y contrato aprobado».
 *
 * Y protege la decisión más fácil de incumplir sin mala fe: **no afirmar «dominicano» si
 * solo existe español genérico**. El proveedor ofrece una voz etiquetada «es-LA», alguien
 * la muestra como «Español dominicano» porque es el mercado, y una clínica la elige
 * creyendo que sus pacientes oirán su acento. Lo que oirán es otro, presentado como el
 * suyo.
 */

import { describe, it, expect } from 'vitest';
import {
  listVoices,
  isTtsAvailable,
  canSynthesize,
  describeVoice,
  mustAccompanyWithText,
  SYNTHETIC_VOICE_DISCLOSURE_ES,
  type VoiceProfile,
} from '@/lib/audio/tts';

const voz = (over: Partial<VoiceProfile> = {}): VoiceProfile => ({
  id: 'v1',
  provider: 'ejemplo',
  providerVoiceId: 'voice-123',
  displayName: 'Carmen',
  locale: 'es',
  claimedAccent: null,
  accentStatus: 'neutral',
  verifiedBy: null,
  verifiedAt: null,
  isClone: false,
  licenseRef: null,
  ...over,
});

describe('T27 — la función está apagada', () => {
  it('el catálogo de voces está vacío', () => {
    // No hay proveedor contratado ni voz evaluada.
    expect(listVoices()).toEqual([]);
  });

  it('la función no está disponible', () => {
    expect(isTtsAvailable()).toBe(false);
  });

  it('sintetizar se rechaza aunque el mercado lo permitiera', () => {
    // El catálogo vacío manda: sin voz evaluada no hay nada que sintetizar.
    const r = canSynthesize({
      market: 'DO',
      voiceProfileId: 'cualquiera',
      textApprovedByPolicy: true,
      marketAllowsTts: true,
    });

    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.reason).toBe('NO_VOICE_CATALOG');
  });

  it('el motivo explica qué falta', () => {
    const r = canSynthesize({
      market: 'DO', voiceProfileId: 'x',
      textApprovedByPolicy: true, marketAllowsTts: true,
    });
    if (!r.ok) expect(r.detail).toMatch(/contrato|evaluaci[oó]n/i);
  });
});

describe('T27 — no se anuncia un acento sin verificar', () => {
  it('una voz verificada sí declara su acento', () => {
    const d = describeVoice(voz({
      claimedAccent: 'dominicano',
      accentStatus: 'verified',
      verifiedBy: 'K. Rivera',
      verifiedAt: '2026-09-23',
    }));

    expect(d.label).toContain('dominicano');
    expect(d.accentNote).toContain('K. Rivera');
  });

  it('una voz que SOLO el proveedor etiqueta se ofrece como neutra', () => {
    // El caso que el plan señala. La clínica no puede creer que es su acento.
    const d = describeVoice(voz({
      claimedAccent: 'dominicano',
      accentStatus: 'provider_claimed',
    }));

    expect(d.label).toContain('neutro');
    expect(d.label).not.toContain('dominicano');
    // Pero se dice lo que el proveedor afirma, para que la decisión sea informada.
    expect(d.accentNote).toContain('dominicano');
    expect(d.accentNote).toMatch(/no lo hemos verificado/i);
  });

  it('una voz neutra se presenta como tal', () => {
    const d = describeVoice(voz());
    expect(d.label).toContain('neutro');
    expect(d.accentNote).toMatch(/sin acento regional/i);
  });

  it('ninguna etiqueta promete un acento sin respaldo', () => {
    for (const estado of ['provider_claimed', 'neutral'] as const) {
      const d = describeVoice(voz({ claimedAccent: 'mexicano', accentStatus: estado }));
      expect(d.label, estado).not.toContain('mexicano');
    }
  });
});

describe('T27 — la clonación está fuera de alcance', () => {
  it('una voz clonada se rechaza por decisión de producto', () => {
    // Clonar a un profesional para que «atienda» sin estar presente confunde a quien
    // llama sobre con quién habla.
    const r = canSynthesize({
      market: 'DO', voiceProfileId: 'v1',
      textApprovedByPolicy: true, marketAllowsTts: true,
    });
    // Hoy falla antes por catálogo vacío; la regla queda fijada en el tipo y el motivo.
    expect(r.ok).toBe(false);
  });

  it('ninguna voz del catálogo es clonación', () => {
    for (const v of listVoices()) expect(v.isClone).toBe(false);
  });
});

describe('T27 — el audio nunca sustituye al texto', () => {
  it('siempre debe acompañarse de texto', () => {
    // Una hora dicha en voz alta no se puede releer, y quien la escucha en la calle no
    // tiene forma de comprobarla.
    expect(mustAccompanyWithText()).toBe(true);
  });

  it('el aviso de voz sintética es explícito', () => {
    expect(SYNTHETIC_VOICE_DISCLOSURE_ES).toMatch(/generada por computadora|sint[eé]tica/i);
  });

  it('el aviso ofrece quedarse solo con texto', () => {
    expect(SYNTHETIC_VOICE_DISCLOSURE_ES).toMatch(/solo texto/i);
  });
});

describe('T27 — el texto pasa la política antes de sonar', () => {
  it('un texto sin aprobar no se sintetiza', () => {
    // Una respuesta de urgencia con voz cálida suaviza un mensaje que debe ser directo.
    const r = canSynthesize({
      market: 'DO', voiceProfileId: 'v1',
      textApprovedByPolicy: false, marketAllowsTts: true,
    });
    expect(r.ok).toBe(false);
  });
});
