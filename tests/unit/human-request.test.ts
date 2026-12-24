import { describe, it, expect, vi } from 'vitest';
vi.mock('@/lib/database', () => ({ db: {} }));
import { detectsHumanRequest } from '@/lib/whatsapp/bot-control';

describe('petición de hablar con una persona', () => {
  it.each([
    'Quiero hablar con una persona', 'Pásame con alguien', 'necesito un humano', 'quiero un agente',
    'Me puede atender una persona?', 'comuníqueme con recepción', 'I want to speak to a person, not the bot.',
    'prefiero que me atienda una persona real', 'hablar con un asesor', 'Persona', 'humano por favor',
  ])('«%s» pasa a una persona', (t) => expect(detectsHumanRequest(t)).toBe(true));

  // Antes bastaba con que apareciera «persona» o «agente»: estas citas dejaban al paciente
  // sin asistente durante 24 horas.
  it.each([
    'La cita es para otra persona', 'Somos dos personas', '¿Cuánto cuesta por persona?',
    'Es una limpieza personal', 'Quiero cita para mi madre, es una persona mayor', '¿Tenéis entrenamiento personalizado?',
  ])('«%s» sigue con el asistente', (t) => expect(detectsHumanRequest(t)).toBe(false));

  // La respuesta a esto es obligatoria (AI Act) y la da el agente: escalar la tapaba.
  it.each(['¿Eres un bot?', 'eres un robot?'])('«%s» no escala: se contesta que es una IA', (t) =>
    expect(detectsHumanRequest(t)).toBe(false));
});
