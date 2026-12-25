/** Acciones de la consola del propietario sobre un lead. Las llama /api/admin/leads. */
import type { PrismaClient } from '@prisma/client';
import { z } from 'zod';
import { LEAD_STAGES, MAX_LOCATIONS, normalizeWebsite, parseCountry, STAGE_LABEL } from './demo-lead';

const id = z.string().regex(/^c[a-z0-9]{24}$/);
const optional = (max: number) => z.string().trim().max(max).transform((v) => v || null);

export const leadActionSchema = z.discriminatedUnion('action', [
  z.object({ action: z.literal('setStage'), id, stage: z.enum(LEAD_STAGES), lostReason: optional(300).optional() }),
  z.object({
    action: z.literal('setNextStep'), id,
    nextStep: optional(300),
    date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine((d) => !Number.isNaN(Date.parse(`${d}T00:00:00Z`))).nullable(),
  }),
  z.object({ action: z.literal('addNote'), id, body: z.string().trim().min(1).max(4000) }),
  z.object({
    action: z.literal('update'), id,
    contactName: optional(120), clinicName: optional(160), currentSystem: optional(160), message: optional(1000),
    locations: z.number().int().min(1).max(MAX_LOCATIONS).nullable(),
    website: z.string().trim().max(300), noWebsite: z.boolean(),
    country: z.string(),
  }),
  z.object({ action: z.literal('delete'), id }),
]);
export type LeadAction = z.infer<typeof leadActionSchema>;

export type LeadActionResult = { ok: true } | { ok: false; status: number; error: string };
const no = (status: number, error: string): LeadActionResult => ({ ok: false, status, error });

const dayLabel = (d: string) => new Intl.DateTimeFormat('es-ES', { timeZone: 'UTC', day: 'numeric', month: 'long', year: 'numeric' }).format(new Date(`${d}T00:00:00Z`));

export async function runLeadAction(db: PrismaClient, a: LeadAction): Promise<LeadActionResult> {
  const lead = await db.demoLead.findUnique({ where: { id: a.id }, select: { id: true, stage: true } });
  if (!lead) return no(404, 'Ese lead ya no existe.');

  switch (a.action) {
    case 'setStage': {
      const lostReason = a.stage === 'LOST' ? a.lostReason ?? null : null;
      if (lead.stage === a.stage && a.stage !== 'LOST') return { ok: true };
      await db.demoLead.update({
        where: { id: a.id },
        data: {
          stage: a.stage, lostReason,
          // Cerrado, ganado o perdido: ya no hay nada que recordar.
          ...(a.stage === 'WON' || a.stage === 'LOST' ? { nextStep: null, nextStepAt: null } : {}),
          events: { create: { type: 'STAGE', body: `${STAGE_LABEL[a.stage]}${lostReason ? `: ${lostReason}` : ''}` } },
        },
      });
      return { ok: true };
    }

    case 'setNextStep':
      if (a.nextStep && !a.date) return no(400, 'Ponle fecha al próximo paso.');
      if (!a.nextStep && a.date) return no(400, 'Escribe qué vas a hacer ese día.');
      await db.demoLead.update({
        where: { id: a.id },
        data: {
          nextStep: a.nextStep, nextStepAt: a.date ? new Date(`${a.date}T00:00:00Z`) : null,
          events: { create: { type: 'NEXT_STEP', body: a.date ? `Próximo paso para el ${dayLabel(a.date)}: ${a.nextStep}` : 'Próximo paso hecho' } },
        },
      });
      return { ok: true };

    case 'addNote':
      await db.demoLead.update({ where: { id: a.id }, data: { events: { create: { type: 'NOTE', body: a.body } } } });
      return { ok: true };

    case 'update': {
      const website = a.website && !a.noWebsite ? normalizeWebsite(a.website) : null;
      if (a.website && !a.noWebsite && !website) return no(400, 'Esa dirección web no es válida.');
      const country = a.country ? parseCountry(a.country) : null;
      if (a.country && !country) return no(400, 'Ese país no es válido.');
      await db.demoLead.update({
        where: { id: a.id },
        data: {
          contactName: a.contactName, clinicName: a.clinicName, currentSystem: a.currentSystem, message: a.message,
          locations: a.locations, website, noWebsite: a.noWebsite, country,
        },
      });
      return { ok: true };
    }

    case 'delete':
      await db.demoLead.delete({ where: { id: a.id } });
      return { ok: true };
  }
}
