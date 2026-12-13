import { normalizePhone } from '@/lib/phone';
import { invalid, optionalString, type ApiContext } from './http';

/**
 * Campos de paciente que puede escribir un integrador.
 *
 * `assistant_notes` es lo que el asistente de WhatsApp sabe de la persona (preferencias,
 * cómo prefiere que la traten, alergias **no**). La documentación prohíbe datos clínicos
 * aquí: el texto llega al modelo de IA.
 */
export function patientWriteData(ctx: ApiContext, body: Record<string, unknown>, creating: boolean) {
  const data: {
    name?: string | null;
    phoneNumber?: string;
    email?: string | null;
    preferences?: string | null;
    preferredLocale?: string | null;
    externalId?: string | null;
    isActive?: boolean;
  } = {};

  const name = optionalString(body, 'name', 200);
  if (creating && !name) throw invalid('Falta «name».', { field: 'name' });
  if (name !== undefined) data.name = name;

  if (body.phone !== undefined || creating) {
    const raw = optionalString(body, 'phone', 40);
    const n = raw ? normalizePhone(raw, ctx.shop.country) : null;
    if (!n) throw invalid('«phone» no es un teléfono válido. Usa formato internacional, p. ej. +34612345678.', { field: 'phone' });
    data.phoneNumber = n;
  }

  const email = optionalString(body, 'email', 200);
  if (email !== undefined) {
    if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw invalid('«email» no es válido.', { field: 'email' });
    data.email = email;
  }
  const notes = optionalString(body, 'assistant_notes', 2000);
  if (notes !== undefined) data.preferences = notes;
  const lang = optionalString(body, 'language', 10);
  if (lang !== undefined) data.preferredLocale = lang;
  const ext = optionalString(body, 'external_id', 200);
  if (ext !== undefined) data.externalId = ext;
  if (body.active !== undefined) {
    if (typeof body.active !== 'boolean') throw invalid('«active» debe ser true o false.', { field: 'active' });
    data.isActive = body.active;
  }
  return data;
}
