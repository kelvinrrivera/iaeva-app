/**
 * Memoria del asistente para los mensajes que IAEVA envía por su cuenta (ofertas de
 * horario, confirmaciones, avisos de revisión).
 *
 * El asistente lee su historial de `ChatHistory`. Sin esta nota, si el paciente responde
 * a una oferta con algo distinto de «sí» o «no» («¿y por la tarde?»), el asistente no
 * sabría de qué le hablan.
 */

import type { PrismaClient } from '@prisma/client';

export async function rememberForAgent(db: PrismaClient, shopId: string, phoneNumber: string, content: string): Promise<void> {
  try {
    await db.chatHistory.create({ data: { shopId, phoneNumber, role: 'assistant', content, source: 'proactive' } });
  } catch {
    /* Perder la nota empeora el contexto, no el envío. */
  }
}
