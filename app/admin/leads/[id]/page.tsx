import Link from 'next/link';
import { notFound } from 'next/navigation';
import { getCountries } from 'libphonenumber-js/max';
import { prisma } from '@/lib/db';
import { requireOwnerPage } from '@/lib/admin-page';
import { ATTENTION_LABEL, countryName, leadAttention, LEAD_STAGES, missingLeadData, todayInLeads, type LeadStage } from '@/lib/leads/demo-lead';
import { formatPhoneDisplay } from '@/lib/phone';
import { Card } from '@/components/admin/prospecting/ui';
import { AttentionTag, fechaHora, leadTitle } from '@/components/admin/leads/ui';
import { DeleteLead, LeadDetails, NextStep, NoteForm, StagePicker } from '@/components/admin/leads/LeadForms';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Lead | IAEVA' };

const SOURCE: Record<string, string> = { web: 'la web', whatsapp: 'WhatsApp', dashboard: 'la agenda', api: 'la API' };
const EVENT: Record<string, string> = { BOOKED: 'Reserva', STAGE: 'Etapa', NEXT_STEP: 'Seguimiento', NOTE: 'Nota' };
const APPT: Record<string, string> = { CANCELLED: 'cancelada', NO_SHOW: 'no se presentó', COMPLETED: 'hecha', CONFIRMED: 'confirmada' };

export default async function LeadPage({ params }: { params: Promise<{ id: string }> }) {
  await requireOwnerPage();
  const { id } = await params;
  if (!/^c[a-z0-9]{24}$/.test(id)) notFound();
  const lead = await prisma.demoLead.findUnique({
    where: { id },
    include: { appointment: { select: { status: true, startTime: true, endTime: true } }, events: { orderBy: { createdAt: 'desc' }, take: 200 } },
  });
  if (!lead) notFound();

  const now = new Date();
  const why = leadAttention(lead, now);
  const missing = missingLeadData(lead);
  const countries = getCountries().map((c) => ({ code: c as string, name: countryName(c) })).sort((a, b) => a.name.localeCompare(b.name, 'es'));
  const appt = lead.appointment;

  return (
    <div className="space-y-6 max-w-5xl">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <Link href="/admin/leads" className="text-sm font-semibold text-gray-500 hover:text-charcoal">Volver a leads</Link>
          <h1 className="text-xl font-black text-charcoal mt-1">{leadTitle(lead)}</h1>
          <p className="text-sm text-gray-600 mt-1">
            {[lead.clinicName ? lead.contactName : null, formatPhoneDisplay(lead.phone), countryName(lead.country)].filter(Boolean).join(', ')}
          </p>
          {why && <p className="mt-2"><AttentionTag why={why}>{ATTENTION_LABEL[why]}</AttentionTag></p>}
        </div>
        <div className="flex flex-wrap gap-2">
          {lead.website && (
            <a href={lead.website} target="_blank" rel="noopener noreferrer" className="px-4 py-2 rounded-xl border border-gray-200 bg-white text-sm font-semibold text-gray-700 hover:border-gray-400">Ver su web</a>
          )}
          <a href={`https://wa.me/${lead.phone}`} target="_blank" rel="noopener noreferrer" className="px-4 py-2 rounded-xl bg-emerald-700 text-white text-sm font-semibold hover:bg-emerald-800">Escribir por WhatsApp</a>
        </div>
      </div>

      <StagePicker id={lead.id} stage={lead.stage as LeadStage} stages={[...LEAD_STAGES]} lostReason={lead.lostReason} />

      <div className="grid lg:grid-cols-2 gap-4 items-start">
        <div className="space-y-4">
          <Card title="Demo">
            <p className="text-sm text-charcoal">
              {appt ? `${fechaHora(appt.startTime)} (hora de Madrid)${APPT[appt.status] ? `, ${APPT[appt.status]}` : ''}` : 'Sin demo reservada.'}
            </p>
            {lead.source && <p className="text-xs text-gray-500 mt-1">Entró por {SOURCE[lead.source] ?? lead.source} el {fechaHora(lead.createdAt)}</p>}
          </Card>
          <Card title="Próximo paso">
            <NextStep key={`${lead.nextStep}|${lead.nextStepAt?.getTime()}`} id={lead.id} nextStep={lead.nextStep} date={lead.nextStepAt?.toISOString().slice(0, 10) ?? null} today={todayInLeads(now)} />
          </Card>
          <Card title="Notas e historial">
            <NoteForm id={lead.id} />
            <ol className="mt-5 space-y-3">
              {lead.events.map((e) => (
                <li key={e.id} className="border-l-2 border-gray-200 pl-3">
                  <p className="text-xs text-gray-500">{EVENT[e.type] ?? e.type}, {fechaHora(e.createdAt)}</p>
                  <p className="text-sm text-charcoal whitespace-pre-wrap break-words">{e.body}</p>
                </li>
              ))}
            </ol>
          </Card>
        </div>

        <Card title="Datos de la clínica" subtitle={missing.length ? `Falta: ${missing.join(', ')}` : undefined}>
          <LeadDetails
            // Se rehace solo si cambian sus datos: añadir una nota no borra lo que se está escribiendo.
            key={[lead.contactName, lead.clinicName, lead.locations, lead.website, lead.noWebsite, lead.currentSystem, lead.country, lead.message].join('|')}
            countries={countries}
            lead={{
              id: lead.id, contactName: lead.contactName ?? '', clinicName: lead.clinicName ?? '', locations: lead.locations, website: lead.website ?? '',
              noWebsite: lead.noWebsite, currentSystem: lead.currentSystem ?? '', country: lead.country ?? '', message: lead.message ?? '',
            }}
          />
        </Card>
      </div>

      <DeleteLead id={lead.id} />
    </div>
  );
}
