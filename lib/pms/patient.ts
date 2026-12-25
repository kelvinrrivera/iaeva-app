/**
 * Qué ficha del programa corresponde a quien reserva.
 *
 * Un teléfono lo comparten familias, así que no basta: también tiene que cuadrar el nombre.
 * Ante la duda se crea una ficha nueva. Duplicar se arregla fusionando; apuntar la cita en
 * la historia de otra persona, no.
 */
import type { PmsClient, PmsPatient } from './client';

const tokens = (name: string): string[] =>
  name.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().split(/[^a-z0-9]+/).filter((t) => t.length > 1);

export function matchPatient(candidates: PmsPatient[], name: string): PmsPatient | null {
  const [first, ...rest] = tokens(name);
  if (!first) return null;
  const scored = candidates.flatMap((c) => {
    const [cFirst, ...cRest] = tokens(c.fullName);
    if (cFirst !== first) return [];
    const common = rest.filter((t) => cRest.includes(t)).length;
    // «Ana» a secas cuadra con «Ana Vila»; «Ana Gil», no.
    return rest.length && cRest.length && !common ? [] : [{ c, common }];
  }).sort((a, b) => b.common - a.common);
  if (!scored.length || (scored.length > 1 && scored[0].common === scored[1].common)) return null;
  return scored[0].c;
}

export function splitName(name: string): { firstName: string; lastName: string } {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  return { firstName: parts[0] ?? 'Paciente', lastName: parts.slice(1).join(' ') || '(por completar)' };
}

export async function findOrCreatePatient(client: PmsClient, p: { name: string; phone: string }): Promise<number> {
  const match = matchPatient(await client.patientsByPhone(p.phone), p.name);
  return match?.id ?? client.createPatient({ ...splitName(p.name), phone: p.phone.replace(/\D/g, '') });
}
